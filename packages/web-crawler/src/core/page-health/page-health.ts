/**
 * @author Seok Kyun. Choi.
 * @since 2026-11-07
 */
import { isHealthObservablePage, newPage, PAGE_DEFAULT_TIMEOUT } from '@autocast/browser';
import type { CrawlerBrowser } from '../browser-port.js';
import { assertSafeCrawlUrl, isSafeCrawlUrl } from '../content-analysis/url-safety.js';

/** 로드 중 실패한 요청 한 건 — 네트워크 실패이거나 HTTP 4xx/5xx 응답이다. */
export interface PageHealthFailedRequest {
  url: string;
  /** `document`·`image`·`script`·`stylesheet`·`fetch` 등. 드라이버가 알려주지 않으면 `unknown`. */
  resourceType: string;
  /** 네트워크 실패면 드라이버 사유(`net::ERR_…`), 응답이면 `HTTP <status>`. */
  reason: string;
}

/** 응답은 왔지만 그려지지 않은 그림 — 로드가 끝났는데 `naturalWidth`가 0이다(디코드 실패·빈 본문). */
export interface PageHealthBrokenImage {
  src: string;
  reason: string;
}

/** 페이지 건강 검사 결과. 저장하지 않는 온디맨드 결과다. */
export interface PageHealthResult {
  url: string;
  finalUrl: string;
  /** 최상위 문서 응답 상태. 응답을 못 받았으면 `null`. */
  status: number | null;
  /** 잡히지 않은 자바스크립트 예외(메시지 + 스택 첫 줄). */
  pageErrors: string[];
  /** 콘솔 `error` 메시지. */
  consoleErrors: string[];
  failedRequests: PageHealthFailedRequest[];
  /** HTTP 200이어도 디코드에 실패한 그림. 지연 로딩 그림은 화면 안에 들어온 것만 본다(스크롤하지 않는다). */
  brokenImages: PageHealthBrokenImage[];
  durationMs: number;
}

/** {@link checkPageHealth} 옵션. */
export interface CheckPageHealthOptions {
  /** 이동·대기 상한. 생략하면 `@autocast/browser`의 페이지 기본 타임아웃을 따른다. */
  timeoutMs?: number;
}

const ABORTED_BY_PAGE = 'net::ERR_ABORTED';

/** 로드가 끝난 `img` 중 그려지지 않은 것을 모은다. 브라우저 안에서 실행되므로 외부 값을 참조하지 않는다. */
const collectBrokenImages = (): PageHealthBrokenImage[] => {
  const broken: PageHealthBrokenImage[] = [];
  for (const img of Array.from(document.images)) {
    const src = img.currentSrc || img.getAttribute('src') || '';
    if (!src || !img.complete || img.naturalWidth > 0) continue;
    if (img.loading === 'lazy') {
      const rect = img.getBoundingClientRect();
      const inView = rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth;
      if (!inView) continue;
    }
    broken.push({ src, reason: 'naturalWidth 0' });
  }
  return broken;
};

const firstStackLine = (error: Error): string => {
  const line = (error.stack ?? '').split('\n').find((candidate) => candidate.trim().startsWith('at '));
  return line ? `${error.message} — ${line.trim()}` : error.message;
};

/**
 * 주소 한 건을 브라우저로 열어 화면 고장 신호(페이지 예외·콘솔 오류·실패 요청·깨진 그림)를 모은다.
 *
 * 무엇을 오류로 보는가는 여기가 정한다 — `@autocast/browser`는 이벤트만 넘긴다. 기준: pageerror 전부, console `error` 전부,
 * 네트워크 실패(`requestfailed`, 단 페이지가 스스로 취소한 `net::ERR_ABORTED` 제외), 응답 상태 ≥400 전부. 대기는 `networkidle`(요청이 잦아들 때까지)이다.
 */
export const checkPageHealth = async (
  browser: CrawlerBrowser,
  url: string,
  options: CheckPageHealthOptions = {},
): Promise<PageHealthResult> => {
  await assertSafeCrawlUrl(url, process.env, { allowUnresolved: true });
  const timeout = options.timeoutMs ?? PAGE_DEFAULT_TIMEOUT;
  const startedAt = Date.now();
  const page = await newPage({ browser, timeout });
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const failedRequests: PageHealthFailedRequest[] = [];
  let documentStatus: number | null = null;
  try {
    await page.setRequestGuard(async (requestUrl) => await isSafeCrawlUrl(requestUrl));
    page.onPageError((error) => pageErrors.push(firstStackLine(error)));
    page.onConsole((message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.onResponse((response) => {
      // goto()가 응답을 못 돌려주는 경우(스텔스 등)에도 최상위 문서의 마지막 응답 상태를 남긴다.
      if (response.isNavigation() && response.isMainFrame()) documentStatus = response.status();
      if (response.status() >= 400) {
        failedRequests.push({
          url: response.url(),
          resourceType: response.resourceType?.() ?? 'unknown',
          reason: `HTTP ${response.status()}`,
        });
      }
    });
    if (isHealthObservablePage(page)) {
      await page.setCacheEnabled(false);
      page.onRequestFailed((request) => {
        const reason = request.failureText() ?? 'unknown';
        // ERR_ABORTED는 페이지 스스로 취소한 요청(비컨·이동 중 끊김·검사 종료)이라 사이트 고장이 아니다.
        if (reason === ABORTED_BY_PAGE) return;
        failedRequests.push({ url: request.url(), resourceType: request.resourceType(), reason });
      });
    }
    await page.goto(url, { timeout, waitUntil: 'networkidle' });
    const finalUrl = page.url();
    let status = page.lastResponseStatus() ?? documentStatus;
    // 응답 이벤트가 안 오는 문서(프리렌더·캐시 경유)는 브라우저가 기록한 이동 타이밍에서 읽는다.
    if (status === null) {
      status = await page
        .evaluate(() => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.responseStatus || null)
        .catch(() => null);
    }
    // 이미 HTTP 오류로 잡힌 그림은 failedRequests가 갖는다 — 같은 그림을 두 번 알리지 않는다.
    const failedUrls = new Set(failedRequests.map((request) => request.url));
    const brokenImages = (await page.evaluate(collectBrokenImages).catch(() => [] as PageHealthBrokenImage[])).filter(
      (image) => !failedUrls.has(image.src),
    );
    return {
      url,
      finalUrl,
      status,
      pageErrors,
      consoleErrors,
      failedRequests,
      brokenImages,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    await page.close();
  }
};
