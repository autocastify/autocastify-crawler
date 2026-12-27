/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { retryAsync } from '@autocast/crawler-kit';
import { DEFAULT_HTTP_HEADERS, DEFAULT_USER_AGENT, DEFAULT_VIEWPORT, PAGE_DEFAULT_TIMEOUT } from './constant.js';
import type { BrowserWaitUntil, CrawlerBrowser, CrawlerPage } from './browser-port.js';

/** 공통 설정을 적용한 페이지를 만든다. */
export const newPage = async ({
  browser,
  timeout = PAGE_DEFAULT_TIMEOUT,
  userAgent = DEFAULT_USER_AGENT,
  debug,
}: {
  browser: CrawlerBrowser;
  timeout?: number;
  userAgent?: string;
  debug?: boolean;
}): Promise<CrawlerPage> => {
  const page = await browser.newPage();
  await initializePage({ page, timeout, userAgent, debug });
  return page;
};

/**
 * 페이지에 공통 옵션을 적용한다.
 *
 * 🔴 **UA와 기본 헤더를 여기서 세운다.** 이것이 빠진 채로 뜨면 봇으로 판정돼 403을 받거나
 * 지역 리다이렉트로 다른 문서를 받는다 — 매크로 이전에 도달 자체가 갈리는 자리다.
 */
export const initializePage = async ({
  page,
  timeout = PAGE_DEFAULT_TIMEOUT,
  userAgent = DEFAULT_USER_AGENT,
  debug = false,
}: {
  page: CrawlerPage;
  timeout?: number;
  userAgent?: string;
  debug?: boolean;
}): Promise<void> => {
  await page.setViewport(DEFAULT_VIEWPORT);
  await page.setUserAgent(userAgent);
  await page.setExtraHTTPHeaders({ ...DEFAULT_HTTP_HEADERS });

  if (debug) {
    page.onPageError((error) => console.error(`browser page error ==> ${error.message}`));
    page.onConsole((message) => console.info(`browser console log ==> ${message.type()} - ${message.text()}`));
  }

  page.setDefaultNavigationTimeout(timeout);
  page.setDefaultTimeout(timeout);
};

/** 일시적 네트워크 오류 — 잠시 뒤 다시 하면 되는 것만 모았다. `ERR_NAME_NOT_RESOLVED`·4xx 같은 영구 오류는 넣지 않는다. */
const TRANSIENT_NAVIGATION_ERRORS = /net::ERR_(CONNECTION_\w+|TUNNEL_CONNECTION_FAILED|TIMED_OUT|NETWORK_CHANGED|EMPTY_RESPONSE)/;

/** 페이지 이동을 다시 시도할 오류인지 판단한다 — 시간 초과와 일시적 네트워크 오류만 true다. */
export const isRetryableNavigationError = (error: Error): boolean =>
  error.message.includes('TimeoutError') || error.message.includes('Navigation timeout') || TRANSIENT_NAVIGATION_ERRORS.test(error.message);

/** 재시도 정책을 적용해 페이지로 이동한다(시도 사이 1초·2초 백오프). */
export const gotoPage = async ({
  page,
  url,
  timeout = PAGE_DEFAULT_TIMEOUT,
  waitUntil = 'networkidle',
}: {
  page: CrawlerPage;
  url: string;
  timeout?: number;
  waitUntil?: BrowserWaitUntil | BrowserWaitUntil[];
}): Promise<CrawlerPage> =>
  retryAsync(
    async () => {
      const urlObj = new URL(url);
      await page.setExtraHTTPHeaders({ Referer: `${urlObj.protocol}//${urlObj.hostname}/` });
      await page.goto(url, { timeout, waitUntil });
      return page;
    },
    {
      maxRetries: 3,
      retryDelay: 1000,
      exponentialBackoff: true,
      shouldRetry: isRetryableNavigationError,
      onRetry: (error, attempt) => {
        console.warn(`페이지 로드 재시도 ${attempt}/3: ${url} - ${error.message}`);
      },
    },
  );

/** 열린 페이지를 닫는다. */
export const closePage = async (page: CrawlerPage | null | undefined): Promise<void> => {
  if (page && !page.isClosed()) await page.close();
};

/** 브라우저를 닫는다. */
export const closeBrowser = async (browser: CrawlerBrowser | null | undefined): Promise<void> => {
  if (browser) await browser.close();
};
