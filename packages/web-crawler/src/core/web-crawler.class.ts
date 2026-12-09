/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import pLimit from 'p-limit';
import { CollectionConfig, CollectionResult, NavigationObserver, RequiredWebCrawlerSpec } from '../types/web-crawler.type.js';
import { AbstractWebCrawlerProcessor } from './abstract-web-crawler-processor.class.js';
import { closePage, gotoPage, newPage } from './browser.js';
import type { CrawlerBrowser, CrawlerPage } from './browser-port.js';
import type { ExtraExtractionProfileResolver } from './web-crawler-extra-collector.class.js';
import type { WebCrawlerExtractor } from './web-crawler-extractor.class.js';
import { waitForCollectionSelector } from './collection-selector.js';
import { startResponseCapture } from './response-capture.js';
import { UnsafeRedirectError } from './content-analysis/url-safety.js';
import { ensureLoggedIn, type LoginKeyProvider } from './login.js';

/**
 * 이 요청을 보내도 되는지 판정한다. 리다이렉트·하위 자원 요청까지 전부 지난다.
 *
 * 🔴 **크롤러 코어는 무엇이 위험한지 모른다.** 정책을 함수로 받아, 최상위 설정 주소처럼
 * 사람이 직접 넣은 대상에는 안 걸고 **남의 페이지가 주소를 고르는 후속 수집에만** 건다.
 */
export type CrawlRequestGuard = (url: string) => Promise<boolean>;

/** WebCrawler 구현을 제공한다. */
export class WebCrawler extends AbstractWebCrawlerProcessor {
  constructor(
    browser: CrawlerBrowser,
    webCrawlerSpec: RequiredWebCrawlerSpec,
    limiter: ReturnType<typeof pLimit>,
    extraExtractionProfileResolver?: ExtraExtractionProfileResolver,
    private readonly onNavigation?: NavigationObserver,
    webCrawlerExtractor?: WebCrawlerExtractor,
    private readonly requestGuard?: CrawlRequestGuard,
    private readonly loginKeys?: LoginKeyProvider,
  ) {
    super(
      browser,
      webCrawlerSpec,
      limiter,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      // 🔴 추출기 하나만 갈아 끼운다. 후속 수집·페이지네이션은 그대로 기본값이 들어간다.
      webCrawlerExtractor,
      undefined,
      extraExtractionProfileResolver,
    );
  }

  public override async process(collectionConfig: CollectionConfig): Promise<CollectionResult> {
    let page: CrawlerPage | undefined;
    try {
      const { title, url, timeout, maxConcurrency } = this._webCrawlerSpec;

      console.info(
        `🔧 WebCrawler - title: ${title}, url: ${url}, timeout: ${timeout}, maxConcurrency: ${maxConcurrency}`,
      );

      page = await newPage({ browser: this._browser, timeout });

      /**
       * 🔴 **최초 주소가 안전해도 리다이렉트로 사설 주소에 닿을 수 있다.** 사전 검사는 검사
       * 시점의 이름만 보므로 DNS 리바인딩도 여기서만 막힌다.
       *
       * 🔴 **막힌 사실을 기록해 두었다가 드라이버 오류를 우리 오류로 바꿔 던진다.** 안 그러면
       * `net::ERR_BLOCKED_BY_CLIENT`만 남아 사람이 원인을 네트워크 장애로 읽는다.
       *
       * 🔴 **문서 이동(최상위 프레임) 요청이 막혔을 때만 기록한다.** 하위 요청(이미지·스크립트·iframe)은
       * 똑같이 끊되 분류는 덮지 않는다 — 덮었더니 네이버 기사의 이동 시간 초과가 2주 넘게
       * `UNSAFE_REDIRECT`로 남아 진짜 원인이 가려졌다(2026-11). 하위 요청 차단은 경고로만 남긴다.
       */
      let blockedUrl: string | undefined;
      let blockedSubrequestUrl: string | undefined;
      if (this.requestGuard !== undefined) {
        const guard = this.requestGuard;
        await page.setRequestGuard(async (requestUrl: string, request?: { readonly topLevel: boolean }) => {
          const allowed = await guard(requestUrl);
          if (!allowed) {
            // 드라이버가 종류를 안 알려 주면(테스트 대역) 예전처럼 문서 이동으로 본다.
            if (request?.topLevel ?? true) {
              blockedUrl ??= requestUrl;
            } else {
              blockedSubrequestUrl ??= requestUrl;
            }
          }
          return allowed;
        });
      }

      const capture = collectionConfig.captureResponses ? startResponseCapture(page, collectionConfig.captureResponses) : undefined;

      try {
        await gotoPage({ page, url, timeout });
      } catch (error) {
        if (blockedUrl !== undefined) {
          throw new UnsafeRedirectError(blockedUrl);
        }
        if (blockedSubrequestUrl !== undefined) {
          console.warn(`⚠️ WebCrawler - 이동 실패(${url}). 안전하지 않은 하위 요청을 막았으나 원인으로 보지 않는다: ${blockedSubrequestUrl}`);
        }
        throw error;
      }

      await ensureLoggedIn({ page, spec: this._webCrawlerSpec, requestedUrl: url, collection: collectionConfig, keys: this.loginKeys, timeout });

      await this.macro(page, 'PAGE');

      await this.macro(page, 'COLLECTION', collectionConfig.macroSpecs, 'BEFORE_WAIT');
      await waitForCollectionSelector(page, collectionConfig, page.url());
      await this.macro(page, 'COLLECTION', collectionConfig.macroSpecs, 'AFTER_WAIT');

      // 🔴 **매크로가 끝난 뒤에 읽는다.** 로그인·팝업 매크로가 페이지를 옮기므로, 이동 직후에
      // 읽으면 추출이 실제로 본 주소가 아니다 — 대기열로 튕긴 것을 놓치는 자리가 정확히 여기다.
      let pageText = '';
      try {
        pageText = await page.evaluate(() => (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 500));
      } catch {
        // 화면 글은 까닭 판정의 보조 단서다 — 못 읽어도 수집은 계속한다.
      }
      this.onNavigation?.({
        dataKey: collectionConfig.dataKey,
        requestedUrl: url,
        finalUrl: page.url(),
        statusCode: page.lastResponseStatus(),
        ...(pageText === '' ? {} : { pageText }),
      });

      const collected = await this.collect(page, collectionConfig);
      return capture ? { ...collected, capturedResponses: await capture.collect() } : collected;
    } finally {
      await closePage(page);
    }
  }
}
