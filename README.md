# autocastify-crawler

autocastify와 하이브가 함께 쓰는 웹수집기 공통 저장소다. 선택자로 웹 페이지의 표 데이터를 모으고, **혼자 설치·실행**되거나 하이브 앱으로 들어간다.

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

Node 22.13 이상, pnpm, Chrome이 필요하다. Chrome은 **설정의 `browserOptions.executablePath` > 환경 변수 `CRAWLER_CHROME_PATH`(또는 puppeteer 표준 `PUPPETEER_EXECUTABLE_PATH`) > puppeteer가 받은 Chrome > OS 표준 설치 경로(맥 `/Applications/Google Chrome.app`, 리눅스 `/usr/bin/google-chrome` 등, 윈도우 `Program Files\Google\Chrome`)** 순으로 찾는다. 직접 준 경로가 틀리면 다른 곳으로 넘어가지 않고 실패하고, 어디서도 못 찾으면 `{ok:false, cause:"error", hint:"Chrome 경로를 …로 준다"}`로 낸다. stdio MCP(`mcp`)에서는 `console.log`·`info`·`debug`가 stderr로 가서 stdout은 JSON-RPC만 나간다.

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
| `CRAWLER_MAX_PARALLEL` | 겹쳐 도는 수집 수 상한(같은 프로필 이름은 상관없이 차례) | `3` |
| `CRAWLER_PROFILE_IDLE_MINUTES` | 로그인 프로필 세션이 안 쓰이면 스스로 닫는 시간(분) | `10` |
| `CRAWLER_SECRET_<이름>` | `profile_act`의 `{key}`·매크로가 푸는 비밀 값(접두어 필수) | 없음 |
| `CRAWLER_PORT` | HTTP 포트 | `HIVE_APP_PORT`, 없으면 `4810` |
| `HIVE_APP_ORIGIN` | 앱 화면을 여는 하이브 로컬 주소. `HIVE_APP_PORT`가 있을 때만 `GET /` 화면(설정 목록·시험 수집)이 뜨고, 이 Origin 밖의 브라우저 요청은 거절한다. 화면은 읽기·시험 수집만 한다(편집은 웹 렌즈) | 없음 |
| `HIVE_APP_API`·`HIVE_APP_TOKEN` | 있으면 수집 끝·실패를 `POST {HIVE_APP_API}/v1/notify`로 알린다(Bearer). 하이브 밖에서는 알림을 생략한다 | 없음 |
| `CRAWLER_SECRET_*` | 설정(매크로)이 이름으로 꺼내 쓰는 비밀값. **이 접두어가 붙은 환경 변수만** 내준다 — 다른 환경 변수는 설정이 읽지 못한다 | 없음 |
| `AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK` | `true`면 사설·루프백 주소 수집을 허용한다(시험 사이트용). 기본은 막는다 | 막음 |
| `PUPPETEER_HEADLESS`·`PUPPETEER_EXECUTABLE_PATH`·`PUPPETEER_USE_STEALTH` | 브라우저 기본 옵션 | headless |

설정에 적힌 `browserOptions.userDataDir`는 경로가 아니라 **프로필 이름**으로만 쓴다(마지막 이름만 취해 데이터 폴더의 `profiles/<이름>`). 로그인 상태를 지키려는 프로필은 같은 이름을 쓰면 된다.

## 수집 흐름 — 찾기 → 수집 → 알림 → 결과 읽기

**저장된 설정으로 수집(`saved`)과 저장 전 시험 수집(`try`)은 다른 동작이다.**

- `try` — 설정 본문을 지금 돌려 결과를 바로 돌려준다. 아무것도 저장하지 않고 상한(후속 쪽 2·행 50·60초)이 걸린다.
- `saved` — 저장된 설정 **이름** + 주소 인자(`args`)·검색어(`query`, 주소 템플릿의 `${query}`)로 수집한다. 60초를 넘길 수 있어 **언제나 작업**으로 돈다 — 작업 id를 바로 돌려주고, 끝·실패는 하이브 알림으로 가며, 결과는 따로 읽는다. 작업은 **프로필 단위로** 돈다 — 같은 로그인 프로필 이름(`browserOptions.userDataDir`)은 차례로, 이름이 다르거나 없는(임시 프로필) 작업은 겹쳐 돈다(아래 「동시 수집」).
- 설정 찾기 — 주소(`url`)·호스트(`host`)·낱말(`word`)로 저장된 설정을 찾는다. 모델을 부르지 않는다. 주소가 설정의 주소 템플릿에 맞으면 3점, 같은 호스트 2점, 낱말이 이름·제목·주소에 있으면 1점이고 높은 순이다. 맞는 것이 없으면 「없음」.

### 동시 수집 — 프로필 단위 큐

- 같은 프로필 이름의 수집은 **언제나 차례로** 돈다(Chrome 둘이 한 프로필 폴더를 못 쓴다). 프로필 이름이 다르거나 **이름이 없는(임시 프로필) 수집은 겹쳐** 돈다 — 이름이 없으면 빈 임시 프로필로 뜨므로 로그인은 남지 않는다. 로그인을 지킬 설정은 프로필 이름을 준다.
- 겹쳐 도는 수의 상한은 `CRAWLER_MAX_PARALLEL`이다. **기본 3** — Chrome 하나가 메모리 300~500MB를 쓰므로 일반 PC에서 부담 없는 값이다(근거: 추정, 기기에 맞게 조정).

### 까닭 있는 실패 · 값 꼴 검사

실패한 작업은 `failureKind`로 까닭을 낸다(알림 제목에도 붙는다).

| 까닭 | 뜻 |
|---|---|
| `blocked` | 사이트가 막았다(403·429·봇 차단) |
| `captcha` | 캡차·도전 화면 |
| `login_required` | 로그인이 필요하다(로그인 화면으로 튕긴 것 포함) |
| `structure_changed` | 선택자를 못 찾았다 · **0행** · **값 꼴이 견본과 다르다** |
| `timeout` | 시간 초과 |
| `error` | 그 밖의 오류 |

🔴 **0행·꼴 어긋남은 성공이 아니다.** 꼴 검사는 설정의 `collectionConfigs[].valueShapes`(칸별 종류 text·number·date·url, 글자 수 범위, 빈 값 비율 상한)를 수집마다 대조한다. 값은 **설정을 만들 때 본 견본 행**에서 뽑는다 — 시험 수집(`try_collect`) 응답의 `suggestedValueShapes`를 설정에 넣어 저장한다. 꼴 검사는 기본 켬이고 설정 `shapeCheck: false`로 끈다(0행 실패는 끌 수 없다). 설정의 `timeout`(기본 30000)·`maxConcurrency`(기본 1)는 생략해도 서버가 채운다. `paginationSpec`은 `source.type` BROWSER에서만 쓴다. 값의 30%를 넘게 어긋나야 실패다.

🔴 **어느 PC의 Chrome으로 돌지**는 설정 `worker`(하이브 워커 id)로 정한다. 비우면 앱이 도는 PC(메인)에서 지금처럼 Chrome을 띄운다. 값이 있으면 `HIVE_APP_API`의 `chrome.borrow`로 그 PC의 Chrome을 빌려 `puppeteer.connect`로 붙고, 끝나면 연결만 끊은 뒤 `chrome.return`한다(Chrome을 끄는 것은 하이브 몫). 설정·결과·받은 파일은 `worker`와 무관하게 앱 데이터 폴더에 남고, 프로필 폴더는 그 PC 경로라 이쪽에서 만들지 않는다(하이브가 띄울 때 정한다). 워커 끊김·Chrome 없음은 하이브가 준 문구 그대로 작업 실패 사유가 되고, 몰래 메인으로 옮겨 돌지 않는다. `HIVE_APP_API`가 없으면 `worker`가 있는 수집은 실패한다.

### 사람 브라우저 길

로그인·캡차를 사람이 풀어 둔 브라우저(클로드 크롬 등)에서 쓴다. 설정에 `humanBrowser: true`로 표시한다.

1. `extract_script {config_id, args?}`(HTTP `POST /v1/crawls/extract-script`) → `{job_id, url, script, expect}` — 설정의 선택자로 **페이지 안에서 한 번 돌리면 행 전부를 JSON 글로 내는 읽기 전용 스크립트**를 준다. 사람 브라우저에서 `url`을 연 채 `script`를 평가한다. 매크로·페이지네이션은 돌지 않고, 외부 요청·저장도 없다.
2. `submit_extraction {job_id, rows}`(HTTP `POST /v1/crawls/:jobId/extraction` `{rows}`) — 그 JSON을 받아 서버 수집과 같은 값 꼴 검사·다듬기(`converter`)를 태운다. **휘발만**(결과를 남기지 않는다), 행은 `job_result`로 읽는다. 수집이 하나면 행 배열만 보내도 된다.

이 동작들은 하이브 동작 계약 v0의 이름·꼴을 따른다 — 출력은 `{ok:true,…}` 또는 `{ok:false, cause, message, hint}`(`cause`: `invalid_config`·`not_found`·`structure_changed`·`login_required`·`captcha`·`blocked`·`timeout`). 같은 계약의 `profile_list {}`(이름·`size_mb`만)도 낸다(`profile_open·act·close·delete`는 아직 없다). 수집·설정·작업 동작도 같은 계약 이름이다(아래 「MCP 도구」).

### 제3자 요청 차단

광고·추적 호스트(doubleclick·googletagmanager·analytics 등 목록은 `packages/browser/src/third-party-block.ts`)로 가는 **하위 요청**은 기본으로 막는다 — 수집에 필요 없는데 응답이 늦어 시간 초과를 부른다. 최상위 이동은 막지 않는다. 설정 `browserOptions.blockThirdParty: false`로 끄고, `browserOptions.extraBlockHosts`로 호스트를 더한다.

### 기본 휘발 · 저장 · 보존

`saved` 수집은 **기본이 휘발**이다 — 결과를 DB·디스크에 쓰지 않고 메모리에 1시간만 둔다(서버가 다시 뜨면 없다). MCP의 `collect`가 이것이고, `collect_save`가 남기는 쪽이다. HTTP는 호출 인자 `save: true`나 설정의 `saveResult: true`를 켜면 결과 파일(`results/<작업 id>.json`)을 남긴다. 호출 인자가 설정보다 우선한다.

남긴 결과는 설정의 `resultRetentionDays`를 따른다 — **0이면 영구, 생략하면 30일**. 보존 기간이 지난 결과·받은 파일은 서버가 시작할 때와 한 시간마다 지운다(작업 기록은 `purged`로 남는다). 읽을 수 없는 결과는 `resultGone`에 까닭이 나온다.

결과는 작게 — 수집별 행 수·앞 5행·(남긴 작업이면) 전체가 든 파일 경로다.

### 파일 받기

`FILE`·`IMAGE` 칸(`extractionSpecs`)에 `"download": true`를 주면 그 칸의 주소로 파일을 실제로 받는다. **수집한 브라우저의 로그인(쿠키) 그대로** 받는다(브라우저를 닫기 직전에 쿠키를 읽는다 — 세션 쿠키도 포함. 브라우저 없는 HTML·RSS 소스는 쿠키가 없다). 파일 하나는 50MB까지, 같은 주소는 한 번만 받는다.

- 저장 수집 — `downloads/<작업 id>/`에 받아 두고 보존 기간 뒤 지운다.
- 휘발 수집 — `tmp/<작업 id>/`에 받고 **수집이 끝나면 지운다**(크기·해시 확인용 — 파일이 필요하면 `save`).
- 결과 행에는 원래 주소(절대 주소)가 그 칸에, 로컬 경로가 `<dataKey>_localPath` 칸에, 못 받았으면 `<dataKey>_downloadError` 칸에 사유가 들어간다. 파일을 못 받아도 수집은 실패하지 않는다.

### HTTP

| 요청 | 뜻 |
|---|---|
| `GET /health` | 살아 있음 |
| `PUT /v1/configs/:name` · `GET /v1/configs[/:name]` | 설정 저장·조회 |
| `GET /v1/configs/find?url=&host=&word=` | 설정 찾기 |
| `POST /v1/crawls/try` `{config, args?}` | 저장 전 시험 수집(바로 결과) |
| `POST /v1/crawls/saved` `{configName, args?, query?, save?}` → `202 {id}` | 저장된 설정으로 수집 |
| `GET /v1/crawls` · `GET /v1/crawls/:id` | 작업 목록·상태(+작은 결과) |
| `GET /v1/crawls/:id/result` | 전체 결과(휘발·보존 기간이 지났으면 `410`) |

브라우저가 보낸 요청(`Origin` 있음)과 `127.0.0.1`·`localhost` 밖의 `Host`는 거절한다.

### MCP 도구

하이브 동작 계약 v0의 이름·꼴이다. 앱 id는 `web-crawler`. 출력은 `{ok:true,…}` 또는 `{ok:false, cause, message, hint}`다.

| 동작 | 종류 | 뜻 |
|---|---|---|
| `config_schema {}` | 읽기 | 설정 꼴(줄인 JSON Schema)과 예시 `{schema, examples[]}` |
| `config_get {config_id?}` | 읽기 | 설정 본문, `config_id`가 없으면 목록 |
| `save_config {config, config_id?}` | **쓰기** | 설정 저장 → `{config_id, version}`(덮어쓸 때마다 버전이 오른다). 삭제 동작은 없다 |
| `find_config {url?\|host?\|terms?[]}` | 읽기 | `{matches:[{config_id,name,hosts,url_template,args,human_browser,last_ok_at}]}`, 없으면 `[]` |
| `try_collect {config, args?}` | 읽기 | 저장 전 시험 수집(저장 없음·상한). 수집 작업과 같은 판정 — 0행·칸 전부 빔·값 꼴·`quality`를 어기면 `{ok:false,cause:"structure_changed"}`. 결과는 `rows_total` + 앞 5행(칸당 120자) + `suggestedValueShapes` |
| `collect {config_id \| config, args?, max_pages?}` | 읽기 | 휘발 수집 — 작업 id만 바로 돌려준다. 결과는 메모리에 **1시간**. 🔴 **일회용**: `config_id` 대신 설정 본문 `config`를 넘기면 저장하지 않고 한 번 정식 수집한다(상한 없음·HTTP `POST /v1/crawls/oneoff`). 둘 다/둘 다 없음은 입력 오류 |
| `collect_save {config_id, args?, max_pages?, retention_days}` | **쓰기** | 결과·받은 파일을 남기는 수집(`retention_days` N일, 0=영구) |
| `job_status {job_id}` | 읽기 | 상태와 실패 까닭 |
| `job_result {job_id}` | 읽기 | `{rows_total, pages, columns, head(5행·칸당 120자), rows_file, files_dir, files, quality, expires_at, saved}` + 기존 `summary` |
| `result_page {job_id, offset, limit≤200}` | 읽기 | 행을 쪽으로 읽는다 |
| `job_cancel {job_id}` | 읽기 | 끝나지 않은 작업 취소(도는 작업은 결과를 버린다) |
| `extract_script`·`submit_extraction` | 읽기 | 사람 브라우저 길 |
| `profile_list {}` | 읽기 | 프로필 이름·크기 |
| `profile_open {profile, url?, headed?}` | **쓰기** | 로그인 프로필 브라우저를 연다 → `{profile_session_id}` |
| `profile_act {profile_session_id, act, …}` | **쓰기** | `click`·`type`·`key`·`goto`·`read` 한 걸음 |
| `profile_close {profile_session_id}` | **쓰기** | 닫는다 — 닫아야 로그인이 프로필에 남는다 |

`cause`는 `invalid_config`·`structure_changed`·`login_required`·`captcha`·`blocked`·`timeout`·`cancelled`·`not_found`와 그 밖의 오류 `error`다(`app_busy`는 아직 안 낸다). `job_result`의 `pages`는 수집기가 쪽 수를 돌려주지 않아 `null`이다. `hive-app.json`의 `actions_write`가 쓰기 다섯(`save_config`·`collect_save`·`profile_open`·`profile_act`·`profile_close`)을 표시한다. `cause`에 `app_busy`도 낸다(프로필 잠금).

### 로그인 프로필 동작

막힐 때 AI가 로그인을 한 걸음씩 풀고, 평소에는 설정의 매크로로 푼다. 프로필은 Chrome 로그인 상태가 든 폴더다.

- **이름으로만** 받는다 — `데이터 폴더/profiles/<이름>`(영문·숫자·`_.-`, 1~64자, 경로 문자·앞 점 불가 → `invalid_config`). 설정의 `browserOptions.userDataDir`도 같은 이름이다.
- **잠금**은 수집 큐와 같다. 수집이 그 프로필을 쓰는 중이거나 이미 열린 세션이 있으면 `profile_open`은 `app_busy`다. 열려 있는 동안 그 프로필의 수집은 `profile_close`(또는 자동 닫기)까지 기다린다.
- `profile_act`의 `type`은 비밀 값을 **값이 아니라 `{key:"CRAWLER_SECRET_…"}`**(환경 변수 이름)로 받는다. 서버가 풀어 입력에만 쓰고 출력·로그·오류 문구에 남기지 않는다(`typed:{secret:<이름>}`만 돌려준다). 접두어 `CRAWLER_SECRET_`가 없는 이름은 거절한다.
- `read`는 지금 화면의 제목·주소·보이는 글(앞 1500자)·조작할 수 있는 요소 30개(선택자 힌트·종류·글)만 낸다. 입력 칸에 든 값은 읽지 않는다. `goto`·`open`의 주소는 수집과 같은 안전 검사를 거친다(사설·로컬 주소는 막힘).
- **자동 닫기** — 열고 안 쓰면 닫는다. 기본 **10분**, 환경 변수 `CRAWLER_PROFILE_IDLE_MINUTES`(분)로 바꾼다. 근거(추정): AI가 로그인을 몇 걸음으로 푸는 데는 몇 분이면 되고 사람이 캡차를 풀어 주는 시간을 넉넉히 줘도, Chrome 하나가 메모리 300~500MB를 쥐므로 오래 두지 않는다.
- 🔴 **로그인이 이어지는 것은 만료가 있는 쿠키(로그인 유지)뿐이다.** 세션 쿠키(만료 없음)는 브라우저를 닫으면 프로필에 남지 않는다.
- **프로필 삭제 동작은 없다**(지우면 되돌릴 수 없다). 지우려면 사람이 데이터 폴더의 `profiles/<이름>` 폴더를 직접 지운다(위치는 위 「설정」의 `CRAWLER_DATA_DIR`).

## 하이브 앱으로 설치

- **릴리스 설치(일반 사용)**: `hivectl app install --from github:autocastify/autocastify-crawler[@태그]`. `v*` 태그를 push하면 `.github/workflows/release.yml`이 OS·아키텍처별 `web-crawler-<darwin|linux|windows>-<arm64|amd64>.zip`과 `.sha256`을 그 태그 릴리스에 올린다. 묶음은 서버를 한 파일(`server.mjs`)로 번들한 것이라 node만 있으면 돌고, Chrome은 담지 않는다(`hive-app.json`의 `requires: ["node","chrome"]`, 찾는 순서는 위 「설치·실행」).
- **폴더 설치(개발 모드)**: `pnpm install && pnpm build`를 끝낸 뒤 `hivectl app install "$(pwd)"`. 하이브가 `HIVE_APP_DATA`·`HIVE_APP_PORT`·`HIVE_APP_API`·`HIVE_APP_TOKEN`을 주고 `scripts/hive-app.sh`가 `mcp --with-http`로 띄운다.
- **묶음 만들기**: `pnpm pack:hive-app [--version 1.2.3]` — 빌드 뒤 `dist/release/`에 zip 6개와 `.sha256`이 나온다(`--skip-build`로 빌드 생략). 버전은 `--version` → `RELEASE_VERSION` → 태그 이름(`GITHUB_REF_NAME`, `v1.2.3`→`1.2.3`) → 루트 `hive-app.json` 순으로 정한다. 저장소의 `hive-app.json` 값은 바뀌지 않는다.

## 시험

```bash
pnpm test      # 패키지·서버 시험 — 서버 시험은 시험 사이트를 스스로 띄운다(apps/server/__tests__/helpers/test-site.ts)
```

시험 사이트는 사설 주소라 수집기가 막는다 — 시험은 `AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK=true`를 준다.

## 맥·윈도우

코드상 OS 전제는 없다 — 표시 장치는 맥·윈도우에서 화면이 있는 것으로 보고(`packages/browser/src/display.ts`), 프로필 잠금은 윈도우 `lockfile`·맥/리눅스 `SingletonLock`으로 판정한다(`profile-lock.ts`). 실기기 실측은 리눅스에서만 했다.
