import { NextRequest, NextResponse } from 'next/server';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { turso } from '../../../../../../lib/turso';
import { verifyRequestUser } from '../../../../../../lib/auth-server';
import { hashCodeServer } from '../../../../../../lib/serverHash';
import { ensureBiometricTables, loadSecureNotes } from '../../../../../../lib/secureBiometric';

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const RP_NAME = 'Cal2do';
const MAX_CREDENTIALS_PER_FOLDER = 10;

const b64u = (buf: Uint8Array | Buffer) => Buffer.from(buf).toString('base64url');
const fromB64u = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));

// 브라우저가 접속한 주소 기준으로 rpID/origin을 정한다(도메인이 바뀌어도 코드를 고칠 필요 없음).
function rpInfo(req: NextRequest) {
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '').split(',')[0].trim();
  const rpID = host.replace(/:\d+$/, '');
  const isLocal = rpID === 'localhost' || rpID === '127.0.0.1';
  const proto = (req.headers.get('x-forwarded-proto') || (isLocal ? 'http' : 'https')).split(',')[0].trim();
  return { rpID, origin: `${proto}://${host}` };
}

async function getSecureFolder(id: string, uid: string) {
  const result = await turso.execute({ sql: 'SELECT * FROM note_folders WHERE id = ? AND user_id = ? AND is_secure = 1', args: [id, uid] });
  return (result.rows[0] as any) || null;
}

async function saveChallenge(uid: string, challenge: string, purpose: 'register' | 'auth') {
  await turso.execute({
    sql: 'INSERT OR REPLACE INTO webauthn_challenges (user_id, challenge, purpose, expires_at) VALUES (?, ?, ?, ?)',
    args: [uid, challenge, purpose, Date.now() + CHALLENGE_TTL_MS],
  });
}

// challenge는 일회용: 꺼내면서 바로 지운다.
async function takeChallenge(uid: string, purpose: 'register' | 'auth'): Promise<string | null> {
  const r = await turso.execute({ sql: 'SELECT * FROM webauthn_challenges WHERE user_id = ?', args: [uid] });
  await turso.execute({ sql: 'DELETE FROM webauthn_challenges WHERE user_id = ?', args: [uid] });
  const row: any = r.rows[0];
  if (!row || row.purpose !== purpose || Date.now() > Number(row.expires_at)) return null;
  return String(row.challenge);
}

// body.action: 'register-options' | 'register-verify' | 'auth-options' | 'auth-verify' | 'remove'
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const uid = await verifyRequestUser(req);
  if (!uid) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  try {
    await ensureBiometricTables();
    const folder = await getSecureFolder(params.id, uid);
    if (!folder) return NextResponse.json({ error: 'not found' }, { status: 404 });

    const body = await req.json();
    const action = String(body.action || '');
    const { rpID, origin } = rpInfo(req);

    // 5회 실패로 잠긴 폴더는 지문으로도 못 풀고, 이메일 복구를 거쳐야 한다.
    if (Number(folder.is_locked || 0) === 1 && action !== 'remove') {
      return NextResponse.json({ ok: false, locked: true, error: '폴더가 잠겨 있어요. 이메일로 복구해주세요.' }, { status: 403 });
    }

    // ── 지문 등록 1단계: 현재 PIN을 한 번 더 확인한 뒤 등록용 옵션 발급 ──
    if (action === 'register-options') {
      if (folder.lock_type === 'pattern') return NextResponse.json({ error: '패턴 보안폴더는 지문을 지원하지 않아요.' }, { status: 400 });
      const code = String(body.code || '');
      if (hashCodeServer(code) !== folder.lock_hash) return NextResponse.json({ error: 'PIN이 맞지 않아요.' }, { status: 403 });

      const existing = await turso.execute({ sql: 'SELECT id, transports FROM secure_folder_credentials WHERE user_id = ? AND folder_id = ?', args: [uid, params.id] });
      if (existing.rows.length >= MAX_CREDENTIALS_PER_FOLDER) return NextResponse.json({ error: '등록할 수 있는 기기 수를 넘었어요. 기존 기기의 지문 해제를 끈 뒤 다시 시도하세요.' }, { status: 400 });

      const options = await generateRegistrationOptions({
        rpName: RP_NAME,
        rpID,
        userName: uid,
        userID: new TextEncoder().encode(uid),
        attestationType: 'none',
        excludeCredentials: existing.rows.map((r: any) => ({ id: String(r.id), transports: r.transports ? JSON.parse(String(r.transports)) : undefined })),
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      });
      await saveChallenge(uid, options.challenge, 'register');
      return NextResponse.json({ ok: true, options });
    }

    // ── 지문 등록 2단계: 기기가 만든 응답을 검증하고 공개키 저장 ──
    if (action === 'register-verify') {
      const expectedChallenge = await takeChallenge(uid, 'register');
      if (!expectedChallenge) return NextResponse.json({ error: '등록 시간이 지났어요. 다시 시도해주세요.' }, { status: 400 });
      const verification = await verifyRegistrationResponse({
        response: body.response,
        expectedChallenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
      if (!verification.verified || !verification.registrationInfo) return NextResponse.json({ error: '지문 등록을 확인하지 못했어요.' }, { status: 400 });
      const { credentialID, credentialPublicKey, counter } = verification.registrationInfo;
      const credId = credentialID; // v10: 이미 base64url 문자열
      await turso.execute({
        sql: 'INSERT OR REPLACE INTO secure_folder_credentials (id, user_id, folder_id, public_key, counter, transports, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [credId, uid, params.id, b64u(credentialPublicKey), counter, JSON.stringify(body.response?.response?.transports || []), Date.now()],
      });
      return NextResponse.json({ ok: true, credentialId: credId });
    }

    // ── 지문 인증 1단계 ──
    if (action === 'auth-options') {
      const creds = await turso.execute({ sql: 'SELECT id, transports FROM secure_folder_credentials WHERE user_id = ? AND folder_id = ?', args: [uid, params.id] });
      if (creds.rows.length === 0) return NextResponse.json({ ok: false, noCredential: true });
      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: 'required',
        allowCredentials: creds.rows.map((r: any) => ({ id: String(r.id), transports: r.transports ? JSON.parse(String(r.transports)) : undefined })),
      });
      await saveChallenge(uid, options.challenge, 'auth');
      return NextResponse.json({ ok: true, options });
    }

    // ── 지문 인증 2단계: 서명 검증 → 성공하면 PIN 검증과 똑같이 메모를 내려준다 ──
    if (action === 'auth-verify') {
      const expectedChallenge = await takeChallenge(uid, 'auth');
      if (!expectedChallenge) return NextResponse.json({ ok: false, error: '시간이 지났어요. 다시 시도해주세요.' }, { status: 400 });
      const credId = String(body.response?.id || '');
      const credResult = await turso.execute({ sql: 'SELECT * FROM secure_folder_credentials WHERE id = ? AND user_id = ? AND folder_id = ?', args: [credId, uid, params.id] });
      const cred: any = credResult.rows[0];
      if (!cred) return NextResponse.json({ ok: false, noCredential: true, error: '등록된 지문 정보를 찾지 못했어요. PIN으로 해제해주세요.' }, { status: 404 });

      const verification = await verifyAuthenticationResponse({
        response: body.response,
        expectedChallenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        authenticator: {
          credentialID: String(cred.id),
          credentialPublicKey: fromB64u(String(cred.public_key)),
          counter: Number(cred.counter || 0),
          transports: cred.transports ? JSON.parse(String(cred.transports)) : undefined,
        },
      });
      if (!verification.verified) return NextResponse.json({ ok: false, error: '지문 확인에 실패했어요. PIN으로 해제해주세요.' }, { status: 403 });

      await turso.execute({ sql: 'UPDATE secure_folder_credentials SET counter = ? WHERE id = ?', args: [verification.authenticationInfo.newCounter, credId] });
      await turso.execute({ sql: 'UPDATE note_folders SET failed_attempts = 0 WHERE id = ?', args: [params.id] });
      const notes = await loadSecureNotes(uid, params.id);
      return NextResponse.json({ ok: true, notes });
    }

    // ── 이 기기의 지문 해제 끄기 ──
    if (action === 'remove') {
      const credId = String(body.credentialId || '');
      if (!credId) return NextResponse.json({ error: 'credentialId 필요' }, { status: 400 });
      await turso.execute({ sql: 'DELETE FROM secure_folder_credentials WHERE id = ? AND user_id = ? AND folder_id = ?', args: [credId, uid, params.id] });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'unknown action' }, { status: 400 });
  } catch (err: any) {
    console.error('[secure/biometric]', err);
    return NextResponse.json({ error: err?.message || '지문 처리 중 오류가 났어요.' }, { status: 500 });
  }
}
