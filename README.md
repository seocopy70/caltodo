# Cal2do (caltodo)

> **갤럭시 폰과 PC에서 실시간 동기화되는 나만의 캘린더 & 할 일 & 메모 관리 애플리케이션**

[![Next.js](https://img.shields.io/badge/Next.js-14.2.5-black?style=flat&logo=next.js)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-18-blue?style=flat&logo=react)](https://react.dev/)
[![Firebase](https://img.shields.io/badge/Firebase-Auth-orange?style=flat&logo=firebase)](https://firebase.google.com/)
[![Turso](https://img.shields.io/badge/DB-Turso%20(libSQL)-4FF8D2?style=flat)](https://turso.tech/)
[![TailwindCSS](https://img.shields.io/badge/TailwindCSS-3.4.1-38bdf8?style=flat&logo=tailwind-css)](https://tailwindcss.com/)
[![E2E Tests](https://img.shields.io/badge/E2E%20Tests-PASS-success?style=flat&logo=googlechrome)](./e2e)

---

## 📌 주요 기능

* **오늘 뷰 (Today)**: 오늘의 일정, 실시간 할 일 빠른 등록 및 우선순위 색상 관리
* **일정 뷰 (Calendar)**: 음력 일자 및 공휴일(광복절, 대체공휴일 등)이 포함된 월간/주간 캘린더 그리드
* **할 일 뷰 (Todo)**: 카테고리/폴더별 할 일 관리 및 체크리스트
* **메모 뷰 (Memo)**: 빠른 메모 작성(일반/체크리스트/번호 목록), 폴더 분류 및 삭제된 메모 보관함
* **보안폴더**: 폴더 1개를 PIN(4~6자리)으로 잠그는 기능. 해제 전에는 메모 내용이 서버에서 내려오지 않으며, 5회 틀리면 잠기고 로그인 이메일의 인증코드로 복구
* **보안메모 검색 버튼**: 상단 검색창 옆의 빨간 돋보기(자물쇠) 버튼. 어느 탭에서든 눌러 잠금해제 후 보안메모만 검색 (일반 검색 결과에는 보안메모가 나오지 않음)
* **지문 잠금해제 (폰 전용)**: PIN으로 처음 연 뒤 "지문 사용하기"를 켜면, 이후 지문/화면잠금으로 보안폴더를 해제 (WebAuthn, 지문은 기기 밖으로 나가지 않고 서버에는 공개키만 저장). PIN 재설정·보안폴더 해제 시 등록된 지문은 모두 삭제
* **사이드 드로어**: 이메일 백업, 일정 데이터 관리, 기념일 관리, 다크/라이트 테마 전환
* **반응형 멀티 디바이스**: 데스크톱(PC) 및 모바일 스마트폰(Galaxy/iPhone 등) 완벽 대응

---

## 🧱 기술 구성 및 배포

| 구분 | 사용 기술 |
| :--- | :--- |
| 프론트/서버 | Next.js 14 (App Router, API Routes) — Vercel 배포 (`vercel.json`: 서울 리전, 백업·공휴일 크론) |
| 데이터베이스 | Turso (libSQL) — 스키마는 `turso-schema.sql`, 변경분은 `turso-migration-*.sql` ([TURSO_SETUP.md](./TURSO_SETUP.md) 참고) |
| 로그인 | Firebase Auth (Google), 서버에서 `firebase-admin`으로 토큰 검증 |
| 지문 인증 | `@simplewebauthn/server`, `@simplewebauthn/browser` |

필수 환경변수: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `FIREBASE_SERVICE_ACCOUNT_KEY`

> ℹ️ **지문 잠금해제 참고**: 필요한 테이블(`secure_folder_credentials`, `webauthn_challenges`)은 서버가 첫 호출 때 자동 생성합니다(수동 실행용: `turso-migration-secure-biometric.sql`). 지문은 접속 도메인(https)에 묶이므로 **도메인을 바꾸면 지문을 다시 등록**해야 합니다(PIN·메모는 영향 없음).

---

## 🛠️ 개발 및 실행 방법

### 1. 패키지 설치
```bash
npm install
```

### 2. 로컬 개발 서버 실행
```bash
npm run dev
```
브라우저에서 `http://localhost:3000`으로 접속합니다.

### 3. 프로덕션 빌드
```bash
npm run build
npm run start
```

---

## 🧪 공식 E2E 자동 회귀 테스트 (Automated Regression Test)

Cal2do 프로젝트는 **Chrome DevTools Protocol (CDP)** 기반의 경량화된 브라우저 자동화 회귀 테스트 스위트를 포함하고 있습니다.
추가 무거운 테스트 프레임워크 설치 없이 Node.js 표준 환경(v18+)에서 즉시 동작합니다.

### 1. 테스트 실행 환경 설정
`e2e/.env.test.example`을 복사하여 `.env.test` 또는 `.env.test.local` 파일을 생성합니다.

```bash
# .env.test 파일 생성 (기본 배포본 테스트 시 설정 없이 바로 실행 가능)
cp e2e/.env.test.example .env.test
```

#### 주요 환경 변수 설정
| 환경 변수 | 기본값 | 설명 |
| :--- | :--- | :--- |
| `TEST_BASE_URL` | `https://caltodo-lbbz.vercel.app/` | 테스트 대상 URL (로컬 테스트 시 `http://localhost:3000`) |
| `CHROME_PATH` | (자동 감지) | Chrome / Chromium / Edge 브라우저 실행 파일 경로 |
| `CHROME_DEBUG_PORT` | `9555` | 브라우저 원격 디버깅 포트 |
| `HEADLESS` | `true` | 헤드리스 브라우저 모드 (`false` 시 화면에 브라우저 표시) |
| `TEST_GOOGLE_EMAIL` | `""` | 테스트 계정 이메일 (시크릿 격리) |
| `TEST_GOOGLE_PASSWORD` | `""` | 테스트 계정 비밀번호 (시크릿 격리) |

> 🔒 **보안 안내**: `.env.test`, `.env.test.local` 및 테스트 브라우저 세션/스크린샷은 `.gitignore`에 등록되어 있어 GitHub에 절대 노출되거나 커밋되지 않습니다.

### 2. 자동 회귀 테스트 실행
```bash
npm run test:e2e
```

### 3. 회귀 테스트 검증 항목 (10 Core Items)
1. **첫 화면 (Landing)**: HTTP 200 OK, 번들/스타일/폰트 정상 로드 및 구글 시작하기 렌더링
2. **Google OAuth 인증 연동**: Firebase Auth 및 Google OAuth 핸들러 세션 연동
3. **로그인 메인 대시보드**: 상단 네비게이션, 검색바, 빠른 할 일, 액션 버튼 렌더링
4. **탭 전환 및 서브 뷰**: 오늘 / 일정(월간 달력) / 할일 / 메모 탭 전환 무결성
5. **사이드 드로어 메뉴**: 백업, 일정 관리, 기념일 관리, 로그아웃 항목 노출
6. **데이터 영속성 (Persistence)**: 새로고침 후 세션 및 사용자 데이터 정상 유지
7. **모바일 반응형 UI**: 390×844 모바일 뷰포트에서 가로 스크롤(Overflow) 없음 검증
8. **PC ↔ 모바일 데이터 동기화**: 반응형 뷰포트 간 동일 데이터 실시간 조회
9. **브라우저 콘솔 오류 감사**: Console Error 0건 검증
10. **네트워크 HTTP 오류 감사**: HTTP 4xx/5xx 비정상 응답 0건 검증

---

## 📂 프로젝트 구조

```
Cal2do/
├── app/                  # Next.js App Router 페이지 및 API 라우트
├── components/           # UI 컴포넌트 (캘린더, 할 일, 메모, 모달, 드로어 등)
├── lib/                  # Firebase/Turso 연동, 오프라인 큐(api-client), 지문 인증(biometric)
├── public/               # 파비콘, 매니페스트, 웹폰트, 정적 에셋
├── e2e/                  # 공식 E2E 자동 회귀 테스트 스위트
│   ├── regression.test.mjs # 메인 회귀 테스트 실행기
│   ├── helpers.mjs       # 브라우저 자동 감지 및 CDP 제어 유틸리티
│   └── .env.test.example # 테스트 환경 설정 템플릿
├── README.md             # 프로젝트 안내 및 테스트 가이드 문서
├── package.json
└── tailwind.config.ts
```