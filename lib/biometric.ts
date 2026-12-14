import { startRegistration, startAuthentication } from '@simplewebauthn/browser';
import { auth } from './firebase';
import { api } from './api-client';

// 보안폴더 지문 잠금해제 (WebAuthn 플랫폼 인증기 = 폰의 지문/얼굴/화면잠금).
// - 지문은 폰 밖으로 나오지 않고, 서버에는 공개키만 저장된다.
// - 폰(터치 화면 기기)에서만 제안/사용한다. PC에서는 PIN만.
// - 이 기기에 등록된 credential id는 localStorage에 보관(어느 기기에서 등록했는지 알기 위함).

const storageKey = (folderId: string) => `cal2do-bio-${auth.currentUser?.uid || 'anon'}-${folderId}`;

export function getStoredCredentialId(folderId: string): string | null {
  try { return window.localStorage.getItem(storageKey(folderId)); } catch { return null; }
}
function storeCredentialId(folderId: string, id: string) {
  try { window.localStorage.setItem(storageKey(folderId), id); } catch { /* 저장 불가여도 이번 세션 사용엔 지장 없음 */ }
}
export function clearStoredCredentialId(folderId: string) {
  try { window.localStorage.removeItem(storageKey(folderId)); } catch { /* 무시 */ }
}

/** 폰처럼 터치가 주 입력이고, 기기에 생체/화면잠금 인증기가 있는지. */
export async function isBiometricAvailable(): Promise<boolean> {
  try {
    if (typeof window === 'undefined' || !window.PublicKeyCredential) return false;
    if (!window.matchMedia('(pointer: coarse)').matches) return false; // 폰/태블릿만
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** 사용자가 지문 창을 닫거나 취소한 경우인지(오류 안내를 띄우지 않기 위해). */
export function isUserCancel(err: any) {
  return err?.name === 'NotAllowedError' || err?.name === 'AbortError';
}

/** 이 기기에 지문 등록 (현재 PIN 확인 포함). */
export async function registerBiometric(folderId: string, pin: string) {
  const opt: any = await api.noteFolders.biometric(folderId, { action: 'register-options', code: pin });
  const response = await startRegistration(opt.options);
  const res: any = await api.noteFolders.biometric(folderId, { action: 'register-verify', response });
  storeCredentialId(folderId, res.credentialId);
}

/** 지문으로 보안폴더 열기. 성공하면 { ok:true, notes }, 서버에 등록이 없으면 { noCredential:true }. */
export async function unlockWithBiometric(folderId: string): Promise<any> {
  const opt: any = await api.noteFolders.biometric(folderId, { action: 'auth-options' });
  if (opt.noCredential) { clearStoredCredentialId(folderId); return { ok: false, noCredential: true }; }
  const response = await startAuthentication(opt.options);
  const res: any = await api.noteFolders.biometric(folderId, { action: 'auth-verify', response });
  if (res.noCredential) clearStoredCredentialId(folderId);
  return res;
}

/** 이 기기의 지문 해제 끄기. */
export async function removeBiometric(folderId: string) {
  const id = getStoredCredentialId(folderId);
  if (id) await api.noteFolders.biometric(folderId, { action: 'remove', credentialId: id }).catch(() => {});
  clearStoredCredentialId(folderId);
}
