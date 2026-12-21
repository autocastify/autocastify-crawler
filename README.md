# autocastify-crawler

여러 곳이 함께 쓰는 웹수집 공통 저장소다. 선택자로 웹 페이지의 표 데이터를 모으는 패키지들이며, 서버·화면·앱 껍데기는 쓰는 쪽이 얹는다.

- 계획: autocastify 저장소 `docs/tasks/20261208-crawler-common-repo.md`(할일 #80222a31)

## 구성

| 자리 | 내용 |
|---|---|
| `packages/crawler-kit` | 공통 도우미(outbound 관문·retry·URL 템플릿·MCP 띄우기) |
| `packages/browser` | Chrome 제어(puppeteer)·프로필 잠금·표시 장치 판정(맥·리눅스·윈도우) |
| `packages/extract-engine` | 추출 엔진(구조 분석·계획)과 CLI `autocast-extract`·stdio MCP `autocast-extract-mcp` |
| `packages/web-crawler` | 설정(선택자)으로 수집하는 크롤러. AI·안드로이드는 인터페이스만 — 구현은 쓰는 쪽이 꽂는다 |

## 설치·빌드·시험

Node 22.13 이상, pnpm, Chrome이 필요하다.

```bash
pnpm install
pnpm build
pnpm test
```

## 쓰는 쪽이 꽂는 것

- 로그인 키 공급자(`LoginKeyProvider`)·요청 머리의 `{{key:이름}}` 값.
- 다른 PC의 Chrome을 빌리는 `BrowserLauncher`.
- 분석 워커의 세션 통로 `SessionDriver`(`runExtractEngineCli(argv, {driver})`). 없으면 `worker run --dry-run`만 된다.
- 호출자 id는 `AUTOCAST_CALLER_ID` 환경 변수, MCP HTTP 모드는 `x-caller-id` 머리.

## 릴리스

`v*` 태그를 push하면 `.github/workflows/release.yml`이 패키지 빌드본(`*.tgz`와 `.sha256`)을 그 태그 릴리스에 올린다.

## 맥·윈도우

코드상 OS 전제는 없다 — 표시 장치는 맥·윈도우에서 화면이 있는 것으로 보고(`packages/browser/src/display.ts`), 프로필 잠금은 윈도우 `lockfile`·맥/리눅스 `SingletonLock`으로 판정한다(`profile-lock.ts`). 실기기 실측은 리눅스에서만 했다.
