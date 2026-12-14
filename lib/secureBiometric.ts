import { turso } from './turso';

// 보안폴더 지문(WebAuthn) 잠금해제용 테이블. 별도 마이그레이션 없이도 첫 호출 때 자동 생성된다
// (turso-migration-secure-biometric.sql 과 동일한 내용).
let ensured = false;
export async function ensureBiometricTables() {
  if (ensured) return;
  await turso.execute(`CREATE TABLE IF NOT EXISTS secure_folder_credentials (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    folder_id TEXT NOT NULL,
    public_key TEXT NOT NULL,
    counter INTEGER NOT NULL DEFAULT 0,
    transports TEXT,
    created_at INTEGER NOT NULL
  )`);
  await turso.execute(`CREATE TABLE IF NOT EXISTS webauthn_challenges (
    user_id TEXT PRIMARY KEY,
    challenge TEXT NOT NULL,
    purpose TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`);
  ensured = true;
}

/** PIN을 새로 정하거나(재설정) 보안폴더를 해제할 때, 그 폴더에 등록된 지문 정보를 모두 지운다. */
export async function deleteFolderCredentials(folderId: string) {
  await ensureBiometricTables();
  await turso.execute({ sql: 'DELETE FROM secure_folder_credentials WHERE folder_id = ?', args: [folderId] });
}

/** 보안폴더 안의 (삭제되지 않은) 메모 목록 — PIN 검증/지문 검증 성공 시 공통으로 내려준다. */
export async function loadSecureNotes(uid: string, folderId: string) {
  const notesResult = await turso.execute({
    sql: 'SELECT * FROM notes WHERE user_id = ? AND folder_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC',
    args: [uid, folderId],
  });
  return notesResult.rows.map((row: any) => ({
    id: row.id,
    title: row.title,
    content: row.content,
    createdAt: new Date(Number(row.created_at)).toISOString(),
    updatedAt: new Date(Number(row.updated_at)).toISOString(),
    deletedAt: row.deleted_at == null ? null : new Date(Number(row.deleted_at)).toISOString(),
    showToday: Number(row.show_today || 0) === 1,
    folderId: row.folder_id || null,
    format: row.format || 'plain',
  }));
}
