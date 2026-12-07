# autocastify-crawler

autocastify와 하이브가 함께 쓰는 웹 수집기 공통 저장소다. 선택자로 웹 페이지의 표 데이터를 모으고, **혼자 설치·실행**되거나 하이브 앱으로 들어간다.

- 계획: autocastify 저장소 `docs/tasks/20261208-crawler-common-repo.md`(할일 #80222a31)

## 구성

| 자리 | 내용 |
|---|---|
| `packages/crawler-kit` | 공통 도우미(outbound 관문·retry·URL 템플릿·MCP 띄우기) |
| `packages/browser` | Chrome 제어(puppeteer)·프로필 잠금·표시 장치 판정(맥·리눅스·윈도우) |
| `packages/extract-engine` | 추출 엔진(구조 분석·계획) |
| `packages/web-crawler` | 설정(선택자)으로 수집하는 크롤러. AI·안드로이드는 인터페이스만 — 구현은 쓰는 쪽이 꽂는다 |
| `apps/server` | 얇은 서버 — 127.0.0.1 HTTP(인증 없음) + stdio MCP. 설정·작업 기록은 SQLite 하나 |
| `hive-app.json` · `scripts/hive-app.sh` | 하이브 앱 설명·시작 스크립트 |

## 설치·실행

Node 22.13 이상, pnpm, Chrome(puppeteer가 받은 것 또는 `PUPPETEER_EXECUTABLE_PATH`)이 필요하다.

```bash
pnpm install
pnpm build
pnpm start        # http://127.0.0.1:4810 (HTTP만)
```

stdio MCP로 쓰려면(MCP 클라이언트가 자식 프로세스로 띄운다):

```bash
node apps/server/dist/main.js mcp              # stdio MCP만
node apps/server/dist/main.js mcp --with-http  # stdio MCP + HTTP (하이브 앱이 이렇게 띄운다)
```

## 환경 변수

| 이름 | 뜻 | 기본 |
|---|---|---|
| `CRAWLER_DATA_DIR` | 데이터 폴더. SQLite(`crawler.db`)·Chrome 프로필(`profiles/`)·결과 파일(`results/`)·내려받은 파일은 **이 폴더 아래에만** 둔다 | `HIVE_APP_DATA`가 있으면 그 아래 `crawler`, 없으면 OS 사용자 데이터 폴더(리눅스 `~/.local/share/autocastify-crawler`, 맥 `~/Library/Application Support/autocastify-crawler`, 윈도우 `%APPDATA%\autocastify-crawler`) |
| `AUTOCAST_EXTRACT_CORPUS_DIR`·`AUTOCAST_OUTBOUND_PAUSES_FILE`·`AUTOCAST_OUTBOUND_HOSTS_FILE` | 추출 계획 폴더·외부 접속 관문 파일 둘. **서버는 값이 없으면 데이터 폴더 아래(`extract-corpus/`·`outbound/pauses.json`·`outbound/hosts.json`)로 채운다.** 값을 주면 그것이 이긴다(autocastify가 관문 파일을 따로 준다) | 데이터 폴더 아래 |
| `CRAWLER_PORT` | HTTP 포트 | `HIVE_APP_PORT`, 없으면 `4810` |
| `HIVE_APP_API`·`HIVE_APP_TOKEN` | 있으면 수집 끝·실패를 `POST {HIVE_APP_API}/v1/notify`로 알린다(Bearer). 하이브 밖에서는 알림을 생략한다 | 없음 |
| `CRAWLER_SECRET_*` | 설정(매크로)이 이름으로 꺼내 쓰는 비밀값. **이 접두어가 붙은 환경 변수만** 내준다 — 다른 환경 변수는 설정이 읽지 못한다 | 없음 |
| `AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK` | `true`면 사설·루프백 주소 수집을 허용한다(시험 사이트용). 기본은 막는다 | 막음 |
| `PUPPETEER_HEADLESS`·`PUPPETEER_EXECUTABLE_PATH`·`PUPPETEER_USE_STEALTH` | 브라우저 기본 옵션 | headless |

설정에 적힌 `browserOptions.userDataDir`는 경로가 아니라 **프로필 이름**으로만 쓴다(마지막 이름만 취해 데이터 폴더의 `profiles/<이름>`). 로그인 상태를 지키려는 프로필은 같은 이름을 쓰면 된다.

## 수집 흐름 — 작업 id → 알림 → 결과 읽기

수집은 60초를 넘을 수 있어 **언제나 작업**으로 돈다. 시작하면 작업 id를 바로 돌려주고, 끝·실패는 하이브 알림으로 가며, 결과는 따로 읽는다. 결과는 작게 — 수집별 행 수·앞 5행·전체가 든 파일 경로(`results/<id>.json`)다. 작업은 한 번에 하나씩 차례로 돈다(Chrome 프로필을 나눠 쓴다).

HTTP:

| 요청 | 뜻 |
|---|---|
| `GET /health` | 살아 있음 |
| `PUT /v1/configs/:name` · `GET /v1/configs[/:name]` | 설정 저장·조회 |
| `POST /v1/crawls` `{configName \| config, args?}` → `202 {id}` | 수집 시작 |
| `GET /v1/crawls` · `GET /v1/crawls/:id` | 작업 목록·상태(+작은 결과) |
| `GET /v1/crawls/:id/result` | 전체 결과 |

브라우저가 보낸 요청(`Origin` 있음)과 `127.0.0.1`·`localhost` 밖의 `Host`는 거절한다.

MCP 도구: `crawler_config_list` · `crawler_config_save`(쓰기) · `crawler_crawl_start`(쓰기) · `crawler_job_status` · `crawler_job_result` · `crawler_job_list`. `hive-app.json`의 `actions_write`가 쓰기 둘을 표시한다.

## 하이브 앱으로 설치

`pnpm install && pnpm build`를 끝낸 뒤 `hivectl app install "$(pwd)"`. 하이브가 `HIVE_APP_DATA`·`HIVE_APP_PORT`·`HIVE_APP_API`·`HIVE_APP_TOKEN`을 주고 `scripts/hive-app.sh`가 `mcp --with-http`로 띄운다.

## 시험

```bash
pnpm test                                   # 패키지·서버 시험
node apps/server/scripts/test-site.mjs      # 시험 사이트(/ · /slow?ms=N) — 수집기에 AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK=true를 준다
```

## 맥·윈도우

코드상 OS 전제는 없다 — 표시 장치는 맥·윈도우에서 화면이 있는 것으로 보고(`packages/browser/src/display.ts`), 프로필 잠금은 윈도우 `lockfile`·맥/리눅스 `SingletonLock`으로 판정한다(`profile-lock.ts`). 실기기 실측은 리눅스에서만 했다.
