/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import type { BrowserOptions, WebCrawlerSpec } from '../types/web-crawler.type.js';

/**
 * 페이지 수명주기는 `@autocast/browser`가 소유한다.
 *
 * 🔴 **UA·기본 헤더·타임아웃이 거기 있다.** 그것이 빠진 채로 페이지를 띄우면 봇으로 판정되거나
 * 지역 리다이렉트로 다른 문서를 받는다 — 크롤러와 추출 엔진이 같은 조건으로 떠야 한다.
 */
export { closeBrowser, closePage, gotoPage, initializePage, newPage } from '@autocast/browser';

/**
 * 프로필 경로 해석도 공용 패키지가 소유한다.
 *
 * 🔴 **크롤러와 추출 엔진이 같은 폴더를 봐야 사람이 로그인해 둔 세션이 공유된다.** 상대 경로를
 * 각자 `cwd` 기준으로 풀던 탓에 실제로는 서로 다른 폴더를 만들고 있었다(2026-09-13 실측).
 */
export { DEFAULT_USER_DATA_DIR, findWorkspaceRoot, isProfileLockedByLiveBrowser, resolveUserDataDir } from '@autocast/browser';

/**
 * 중립 브라우저 옵션을 우선해 기존 Puppeteer 옵션과 병합한다.
 *
 * `WebCrawlerSpec`에 의존하므로 공용 패키지로 옮기지 않는다 — 옮기면 크롤러 설정 계약이
 * 브라우저 패키지로 새어 들어간다.
 */
export const resolveBrowserOptions = ({
  browserOptions,
  puppeteerOptions,
}: Pick<WebCrawlerSpec, 'browserOptions' | 'puppeteerOptions'>): BrowserOptions | undefined => {
  if (!browserOptions && !puppeteerOptions) return undefined;

  return {
    ...(puppeteerOptions as BrowserOptions | null | undefined),
    ...browserOptions,
  };
};
