# Cheese Stick Dock Todo

- [x] **1. 인증 구현 (OAuth 2.0 방식)**
  - [x] 사용자를 인증 페이지로 보내 `Authorization Code` 받기.
  - [x] `Authorization Code`를 사용하여 `Access Token` 발급받기.
  - [x] 인증 요청에서 만료 직전 또는 401 발생 시 서버에서 토큰 갱신.

- [x] **2. 설정 변경 기능 구현**
  - [x] 발급받은 `Access Token`을 사용하여 `PATCH /open/v1/lives/setting` API 호출.
  - [x] API 요청 본문에 변경할 `liveTitle`, `categoryType`, `categoryId`, `tags` 등을 포함하여 전송.

- [x] **3. 보안 강화 (완료)**
  - [x] XSS, CSRF(state), SSRF(channelId) 방어 로직 적용.
  - [x] CSP, HSTS, X-Frame-Options 등 보안 헤더 설정.
  - [x] 토큰 무효화(Revoke) 기능 구현.
  - [x] 공개 API 남용 완화: `GET /api/live-status`, `GET /api/categories/search`에 IP 기준 rate limiting(`checkRateLimit`, 분당 상한은 각 함수 파일 상단 상수).

- [x] **3-1. 운영·UI (선택, 반영됨)**
  - [x] 메인 페이지 하단 푸터에 운영 안내·디스코드 커뮤니티 링크(`index.html`). Fork 시 본인 커뮤니티 URL로 `href` 수정.
  - [x] README에 트래픽 제한·커뮤니티 링크 안내 반영.

- [x] **3-2. OAuth 팝업 로그인 안정화 (v0.4.1)**
  - [x] 인증 성공 시 메인 창에서 팝업 자동 닫기 (`js/auth.js`).
  - [x] COOP `same-origin-allow-popups` 적용 (`_headers`, `functions/_lib/security.js`).
  - [x] README·릴리스 노트 반영.

- [x] **4. 독 개선**
  - [x] 채널별 관측 통계, 장애 시 기록 유지, 그래프와 최근 리포트 CSV
  - [x] 프리셋, 최근 카테고리, 초안 충돌 안내와 오류 메시지
  - [x] 통계 가리기, 화면 설정과 드래그 정렬
  - [x] 숨겨진 탭의 설정 조회 중지 및 운영자용 방송 상태 API 표본 집계

- [ ] **5. 배포 환경 검증**
  - [ ] 실제 OBS 독과 치지직 계정의 장시간 연동 및 갱신 확인
  - [ ] 여러 Worker 인스턴스의 동시 갱신과 KV 전파 지연 확인
