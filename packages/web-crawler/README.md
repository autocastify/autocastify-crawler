# Autocast Web Crawler

설정 기반 웹 크롤링을 수행하는 공유 패키지다. 크롤링 실행과 브라우저 생명주기, Puppeteer adapter, URL 인자, 매크로, 필터, 페이지네이션, 값 변환, 기사 프로필 발견·검증, 콘텐츠 분석과 테이블 변환을 제공한다.

## 사용

Node.js 런타임에서는 기본 엔트리를 사용한다.

```ts
import { executePageContentAnalysis, executeWebCrawler } from '@autocast/web-crawler';
```

브라우저 조건에서는 패키지 exports의 `browser` 엔트리가 선택되며 상수·타입·순수 유틸리티만 노출한다. 내부 core 파일은 브라우저 배럴을 역참조하지 않는다.

주요 설정 계약은 다음과 같다.

- `WebCrawlerConfig`: URL, 동시성, 매크로와 Collection 목록
- `CollectionConfig`: Collection 선택자, 필터, 추출 및 페이지네이션 설정
- `ExtractionSpec`: 데이터 키·타입·콘텐츠 타입·Converter·후속 추출
- `ExtractionResult`: 원본 값, 변환 값과 후속 처리 관계

`resultRetentionDays`는 결과를 영속화하는 소비 애플리케이션을 위한 선택 정책이다. 생략하면 소비 애플리케이션 기본값을 사용하고 `0`이면 자동 삭제하지 않는다. 패키지는 이 값을 보존만 하며 실제 만료 계산과 삭제를 수행하지 않는다.

`executeWebCrawler()`는 `BrowserLauncher`를 선택적으로 주입받고 기본 `PuppeteerBrowserLauncher`로 실행한 뒤 성공·실패와 무관하게 브라우저를 닫는다. API와 향후 CLI는 같은 실행 진입점을 사용하고 결과의 전송·영속화만 각 소비 계층에서 담당한다.

URL의 `${query}` 같은 템플릿 변수는 실행 설정의 `args`로 치환한 뒤 브라우저에 전달한다. 원본 설정 객체는 변경하지 않는다.

`CollectionConfig.captureFormState: true`를 주면 행을 뽑은 때의 화면 조회 조건을 결과 `formState: [{ name, label, type, value }]`로 함께 낸다. HTML에 적힌 첫 값이 아니라 살아 있는 화면의 값이다. 보이는 `select`, `date`·`time`·`datetime-local`·`month`·`week`·`number`·`search`·`text` 칸, 켜진 `radio`·`checkbox`를 최대 30칸(이름표·값 80자) 싣고, 비밀번호·숨은 칸·이메일·전화·계정/카드 `autocomplete`·빈 값·`http` 값은 뺀다. 빈 배열은 조건 칸 없음, 칸 자체가 없으면 읽지 못한 것이다. `BROWSER` 소스 전용이며 iframe·shadow DOM 안은 읽지 않는다. 쪽을 넘기며 모으면 첫 화면의 값이다.

`LINK` 타입 `ExtractionSpec.discovery`가 활성화되면 애플리케이션이 제공한 `ExtraExtractionProfileResolver`로 후속 페이지의 영속 프로필을 해결한다. 신규 `WEB_PAGE_CONTENT`는 AI가 찾은 범용 본문을 `TEXT | HTML` 한 항목으로 수집하며, 고정 중첩 `extractionSpecs`보다 우선하므로 수동 설정을 보존한 채 mode를 전환할 수 있다. 기존 `NEWS_ARTICLE`은 고정 설정 우선 계약을 그대로 유지한다. URL 정규화·AI selector 발견과 DOM 검증은 패키지가 제공하며, 프로필 저장·버전·복구 정책은 소비 애플리케이션이 담당한다.

범용 본문 프로필이 품질 오류를 보고해 새 프로필을 반환하면 같은 후속 링크를 새 selector로 한 번 다시 수집한다. 접근·네트워크 오류는 재탐색을 유발하지 않는다.

동적 후속 수집은 기본적으로 도메인당 최대 20개 링크와 동시 실행 2개를 허용한다. `discovery.maxLinksPerDomain`과 `discovery.maxConcurrencyPerDomain`으로 각각 조정할 수 있으며 제한을 넘은 링크는 원본 결과에 남고 후속 수집만 생략된다.

브라우저 실행 설정은 신규 `browserOptions`를 사용한다. 지원 필드는 `args`, `executablePath`, `headless`, `userDataDir`, `useStealth`다. 기존 저장 데이터의 `puppeteerOptions`도 계속 읽으며 두 필드가 함께 있으면 `browserOptions`가 우선한다.

크롤러 내부는 `BrowserLauncher`·`CrawlerBrowser`·`CrawlerPage` 최소 계약에 의존한다. 공통 페이지 helper는 `core/browser.ts`, Puppeteer 객체 변환과 기본 launcher는 `core/puppeteer-browser-adapter.ts`가 담당한다. 공통 대기 조건 `networkidle`은 Puppeteer adapter에서 `networkidle2`로 변환한다. Playwright 같은 엔진은 같은 최소 계약을 구현해 추가할 수 있으며 전체 브라우저 API를 공통 계약으로 복제하지 않는다. `EXPRESS` 매크로에는 하위 호환을 위해 엔진 원본 page가 escape hatch로 전달되므로 엔진 간 이식성을 보장하지 않는다.

날짜 Converter는 입력을 `Asia/Seoul` 기준으로 해석하고 UTC ISO 8601 문자열로 반환한다.

매크로는 실행 조건(`when`)과 성공 조건(`successCondition`)을 지원한다. `AUTO-SCROLL-DOWN`은 문서 또는 지정 컨테이너의 위치·높이·항목 수를 측정하고 구조화된 종료 결과를 남긴다. `LOGIN`은 설정에 저장한 Secret 이름으로 환경 변수를 조회하며, `DISMISS-OVERLAY`는 클릭·Escape·DOM 제거·스크롤 잠금 복원 전략을 제공한다. Collection 매크로는 `BEFORE_WAIT`와 `AFTER_WAIT` 시점에 실행할 수 있다.

## CLI

`autocast-crawler`는 3표면 표준(HTTP·CLI·MCP)의 참조 구현이다. `run`은 **저장 전 시험 수집**이다 — 패키지를 직접 호출하는 상태 없는 실행이라 서버가 꺼진 상태에서도 동작하고, 🔴 **아무것도 저장하지 않아** 설정을 반복 교정해도 DB가 더러워지지 않는다. 출력에 수집별 **행 수**와 **실제로 도달한 주소**가 실려 *"30행이 1행으로 뭉갰다"* 와 *"대기열로 튕겼다"* 를 그 자리에서 볼 수 있다. 시험 수집이라 타임아웃·페이지네이션·행 수에 상한이 걸리며 적용된 상한이 출력에 함께 온다. `config`·`result`는 상태 접근이라 `AUTOCAST_WEB_CRAWLER_API_ORIGIN`(기본 `http://127.0.0.1:3310`)으로 `autocast-web-crawler-api`를 HTTP로 호출한다 — CLI가 SQLite를 직접 열지 않는다.

```bash
# 저장 전 시험 수집 — 설정 파일을 패키지에 직접 전달, 서버 미기동에도 동작, 아무것도 저장하지 않는다
autocast-crawler run --config-file ./config.json --args '{"query":"로또"}' --json

# 상태 접근 — 저장 설정 CRUD, HTTP 경유
autocast-crawler config list --json
autocast-crawler config get --id <id> --json
autocast-crawler config create --file ./config.json
autocast-crawler config update --id <id> --file ./config.json

# 저장된 크롤 결과 조회
autocast-crawler result list --limit 20 --json        # 설정과 무관한 최근 목록
autocast-crawler result get --config-id <configId> --id <id> --json
```

기본은 사람이 읽는 pretty-print 출력이며 `--json`은 기계 판독용 compact 출력이다. 삭제 명령은 없다 — 저장 설정 이력은 재생성 불가 자산으로 분류해 콘솔에서만 삭제한다 (`docs/design.md` 공유 표준 절).

MCP 서버(`autocast-crawler-mcp`, stdio)는 같은 경계를 `crawler_run`·`crawler_config_list/get/create/update`·`crawler_result_list/get`·`crawler_settings_list/get/set/reset` 도구로 노출한다. CLI는 `autocast-crawler settings list|get|set|reset`(웹 크롤러 API `/settings`). 저장소 루트 `.mcp.json`에 등록되어 있으며 AI 클라이언트가 stdio로 직접 spawn한다 — pm2 관리 대상이 아니다.

## 테스트 구분

일반 테스트는 fixture·data URL만 사용하며 외부 사이트에 접근하지 않는다.

```bash
pnpm --filter @autocast/web-crawler test
```

실제 Chrome과 외부 네트워크가 필요한 검증은 명시적으로 실행한다.

```bash
pnpm --filter @autocast/web-crawler test:integration
```

실제 사이트와 로컬 Ollama 모델을 함께 검증할 때는 별도 명령을 실행한다.

```bash
pnpm --filter @autocast/web-crawler test:ai-integration
```

AI 검증은 기본적으로 `http://localhost:11434`의 `qwen3:8b`와 실제 기사 URL을 사용한다. `OLLAMA_BASE_URL`, `WEB_CRAWLER_AI_TEST_MODEL`, `WEB_CRAWLER_AI_TEST_URL`로 대상을 바꿀 수 있다. 통합 테스트는 외부 사이트 DOM 변경, 네트워크, Chrome 실행 권한과 AI 모델 품질에 따라 실패할 수 있다.

AI 입력은 모델 context를 넘는 전체 HTML 대신 주변 UI를 제외한 실제 DOM selector 후보와 4,000자 이하 compact HTML을 사용한다. 첫 selector가 실제 DOM에서 0건이면 실패 근거를 포함해 AI에 한 번 재질문한다.

## 검증

```bash
pnpm --filter @autocast/web-crawler typecheck
pnpm --filter @autocast/web-crawler lint
pnpm --filter @autocast/web-crawler build
```

상세 설정 구조는 [웹 크롤러 설계](../../docs/design-web-crawler.md)를 참고한다.
