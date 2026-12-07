/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-10
 */

/**
 * 모든 바깥 요청(헤드리스 브라우저·`fetch`·파이프라인 스텝)이 보내는 User-Agent의 유일한 정의다.
 *
 * 🔴 **크롤러와 추출 엔진은 같은 UA로 페이지를 받아야 한다.** 값이 갈리면 같은 주소에서 다른 문서를
 * 받아 그 차이가 추출 성능 차이로 잘못 읽힌다. 파이프라인 앱은 `core`만 의존하므로(앱 경계) 브라우저
 * 패키지 대신 여기에 둔다 — `@autocast/browser/constant`는 이 값을 다시 내보낸다.
 *
 * 🔴 puppeteer 기본 UA는 `HeadlessChrome`을 그대로 노출해 곧바로 차단당한다.
 *
 * 버전 근거: Chrome 140은 이미 크롤러·파이프라인 9곳이 차단 없이 쓰던 값이다(브라우저 패키지만 134로 낡아
 * 있었다). Chrome은 UA 축소로 부 버전을 `0.0.0`에 고정하므로 올릴 때는 이 숫자 하나만 바꾼다.
 * 이 파일은 Node 내장만 쓰는 순수 상수라 브라우저 번들에도 안전하다(`@autocast/core/browser-identity`).
 */
export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
