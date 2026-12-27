# @autocast/browser

브라우저를 띄우고 페이지에 **도달**하기까지를 소유하는 패키지다. 무엇을 뽑을지는 모른다 — 그것은 `@autocast/web-crawler`와 `@autocast/extract-engine`이 각자 한다.

## 왜 따로 있나

크롤러와 추출 엔진이 **같은 조건으로 페이지를 띄워야** 한다. 갈리면 같은 주소에서 서로 다른 문서를 받고, 그 차이가 추출 성능 차이로 잘못 읽힌다.

| 모듈 | 역할 |
|---|---|
| `browser-port.ts` | `CrawlerPage`·`CrawlerBrowser`·`BrowserLauncher` — 드라이버 중립 계약 |
| `puppeteer-adapter.ts` | puppeteer 어댑터. `useStealth`로 stealth 플러그인을 붙인다 |
| `pinning-proxy.ts` | 주소 고정 루프백 프록시(`pinAddresses`) — 검사한 주소로만 연결한다 |
| `page.ts` | 페이지 수명주기 — 뷰포트·UA·기본 헤더·타임아웃·이동 재시도 |
| `condition.ts` | `ConditionSpec` 평가 (URL·selector·텍스트·HTTP 상태, `any`/`all` 재귀) |
| `macro.ts` | 선언적 매크로 실행기 |
| `auto-scroll.ts` | 무한 스크롤 종료 판정 |
| `constant.ts` | 뷰포트·UA·타임아웃·기본 헤더 기본값 |

## 알아둘 것

- 🔴 **`useStealth`가 도달 여부를 가른다.** 끈 채로는 403을 받던 사이트가 켜면 그대로 열리는 것이 실측됐다(kr.investing.com: plain 403·0행 → stealth 200·51행, 2026-09-06). headful(`headless: false`)은 같은 실측에서 추가 이득이 없었다.
- 🔴 **UA와 `Accept-Language`를 기본값으로 세운다.** puppeteer 기본 UA는 `HeadlessChrome`을 그대로 노출해 곧바로 차단당하고, 언어 헤더가 없으면 지역 리다이렉트로 **다른 문서를 조용히 받는다.**
- 🔴 **임의 코드 실행(`EXPRESS`)은 이 패키지에 없다.** `rawPage()`로 드라이버 원본을 꺼내야 해서 드라이버 격리가 깨진다 — 필요한 호출자가 `MacroExtension`으로 주입하고(웹 크롤러가 그렇게 한다), 주입하지 않으면 `UNSUPPORTED_MACRO_ACTION`으로 거절된다. **추출 엔진은 주입하지 않는다.**
- 🔴 **`TYPE`의 텍스트를 여기서 평가하지 않는다.** 웹 크롤러의 `${...}` 템플릿은 `eval`로 평가되므로, 그것을 공용 코드에 두면 모든 호출자가 임의 코드 실행 경로를 갖게 된다 — `resolveText`로 주입한다.
- 🔴 **텍스트로 고르는 클릭은 `ClickMacro.text`로 드러낸다.** 운영 설정이 쓰던 puppeteer 전용 `::-p-text("확장형")`을 selector에 숨기면 드라이버를 바꾸는 순간 조용히 안 맞는다 — 포트의 `clickByText`가 받고 어댑터가 자기 문법으로 구현한다.
- 🔴 **응답 관측(`onResponse`)은 `isNavigation()`만으로 부족하다.** iframe의 최초 요청도 이동 요청이라 광고가 많은 페이지에서 리다이렉트 이력이 광고 네트워크 주소로 뒤덮인다 — `isMainFrame()`을 함께 본다(실측에서 그렇게 됐다).
- **`@autocast/browser/constant`는 puppeteer를 끌지 않는 하위 경로다.** 브라우저 번들(콘솔)로 들어가는 코드는 배럴 대신 이 경로를 쓴다 — 배럴을 쓰면 puppeteer가 딸려 들어와 빌드가 깨진다.
- **오토스크롤의 끝 판정은 하나가 아니다.** 높이·행 수·바닥 도달을 함께 보고 `reason`(`BOTTOM`/`STABLE`/`BLOCKED`/`TIMEOUT`/`MAX_SCROLLS`)으로 이유를 남긴다 — 막힌 것과 다 내려간 것을 구분하지 못하면 부분 수집이 성공으로 끝난다.
- 🔴 **요청 가드는 이름만 본다.** 가드를 거는 수집은 `pinAddresses`를 켠다 — Chrome이 같은 이름을 다시 풀어 내부 주소에 닿는 것(DNS 리바인딩)을 프록시가 막는다. `web-crawler`의 수집 함수와 `extract-engine`의 `publicTargetsOnly`는 스스로 켠다. 브라우저를 직접 띄워 `newPage()`에 가드를 거는 호출자(`ArticleProfileDiscoveryService` 등)는 `launch({ pinAddresses: true })`를 준다.
  - 켠 브라우저는 **시스템 프록시를 쓰지 않는다** — 바깥에 프록시로만 나가는 망에서는 가드를 거는 수집이 연결되지 않는다.
  - `RemoteBrowserLauncher`(다른 PC의 Chrome)에는 걸리지 않는다.
