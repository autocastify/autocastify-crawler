/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-16
 */

/**
 * 브라우저 페이지·인스턴스 계약은 `@autocast/browser`가 소유한다.
 *
 * 🔴 **이 파일은 재수출만 한다.** 추출 엔진과 크롤러가 같은 브라우저 계약을 써야 드라이버
 * 교체가 한쪽만 깨뜨리지 않는다 — 여기에 크롤러 전용 계약을 다시 얹지 않는다.
 */
export type {
  BrowserConsoleMessage,
  BrowserLauncher,
  BrowserWaitUntil,
  CrawlerBrowser,
  CrawlerPage,
} from '@autocast/browser';
