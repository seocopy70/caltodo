-- Cal2do 보안폴더 지문(WebAuthn) 잠금해제
-- ⚠️ 서버가 첫 호출 때 자동으로 만들어주므로 보통은 실행하지 않아도 됩니다.
--    (수동으로 만들고 싶을 때만, Turso 웹 콘솔에서 한 문장씩 순서대로 실행하세요.)

-- 1) 지문(패스키) 등록 정보: 공개키만 저장. 지문 자체는 기기 밖으로 나오지 않음
CREATE TABLE IF NOT EXISTS secure_folder_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  folder_id TEXT NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  created_at INTEGER NOT NULL
);

-- 2) 지문 인증 중 잠깐 쓰는 일회용 challenge
CREATE TABLE IF NOT EXISTS webauthn_challenges (
  user_id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  purpose TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
