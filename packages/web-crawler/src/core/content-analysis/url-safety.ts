/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */
// 🔴 URL 안전 검사는 `@autocast/crawler-kit`(`outbound/url-safety.ts`)가 한 벌만 갖는다 — 요청 관문의 robots.txt 요청도 같은 검사를 쓴다.
export { ALLOW_PRIVATE_NETWORK_ENV, allowsPrivateNetwork, assertSafeCrawlUrl, isSafeCrawlUrl, UnsafeRedirectError } from '@autocast/crawler-kit';
