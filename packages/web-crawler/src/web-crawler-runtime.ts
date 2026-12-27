/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-18
 */
import { chooseProfile, disposeProfile } from '@autocast/browser';
import { resolveBrowserOptions } from './core/browser.js';
import { isSafeCrawlUrl } from './core/content-analysis/url-safety.js';
import type { BrowserLauncher } from './core/browser-port.js';
import { PuppeteerBrowserLauncher } from './core/puppeteer-browser-adapter.js';
import { analyzePageContent } from './core/content-analysis/page-content-analyzer.js';
import { checkPageHealth } from './core/page-health/page-health.js';
import type { PageHealthResult } from './core/page-health/page-health.js';
import { extractPageValues } from './core/page-extraction/page-extraction.js';
import type { PageExtractionResult } from './core/page-extraction/page-extraction.js';
import { applyArgsToUrl } from './utils/string.util.js';
import type { ExtraExtractionProfileResolver } from './core/web-crawler-extra-collector.class.js';
import type { CrawlRequestGuard } from './core/web-crawler.class.js';
import type { LoginKeyProvider } from './core/login.js';
import { ExtractEngineExtractor } from './core/extract-engine-extractor.class.js';
import type { ExtractionObserver, ExtractorKind } from './core/extract-engine-extractor.class.js';
import type { WebCrawlerExtractor } from './core/web-crawler-extractor.class.js';
import type { StructuredLanguageModelClient } from './ai/structured-model-client.js';
import type { AndroidSourceDriver } from './core/android-source-driver.js';
import type { BrowserOptions, CollectionResult, NavigationObserver, WebCrawlerConfig } from './types/web-crawler.type.js';
import type { PageContentAnalysisResult } from './types/content-analysis.type.js';
import { crawlAndroidSource } from './core/android-source-crawler.js';
import { crawlStaticSource } from './core/static-source-crawler.js';
import { concurrencyCrawlPage } from './web-crawler.js';

/**
 * 브라우저를 띄워 `work`를 돌리고 닫는다. 요청한 프로필을 **살아 있는 다른 브라우저가 쥐고 있으면 빈 임시 프로필로 비켜 뜨고** 끝나면 지운다.
 *
 * 🔴 잠금이 없으면 요청한 프로필 그대로라 로그인 세션이 유지되고, 프로필을 안 정했으면 건드리지 않는다. 사람이 로그인해 둔 프로필을 일부러 여는
 * 녹화 프로필 도구는 이 함수를 거치지 않는다 — 잠겨 있으면 그대로 오류다.
 */
async function withLaunchedBrowser<T>(
  launcher: BrowserLauncher,
  options: BrowserOptions | undefined,
  work: (browser: Awaited<ReturnType<BrowserLauncher['launch']>>) => Promise<T>,
  onLaunchError?: (error: unknown) => T | undefined,
): Promise<T> {
  const profile = chooseProfile(options?.userDataDir);
  const launchOptions = profile.temporaryDir === undefined ? options : { ...options, userDataDir: profile.userDataDir };
  let browser: Awaited<ReturnType<BrowserLauncher['launch']>>;
  try {
    browser = await launcher.launch(launchOptions);
  } catch (error) {
    disposeProfile(profile);
    const handled = onLaunchError?.(error);
    if (handled !== undefined) return handled;
    throw error;
  }
  try {
    return await work(browser);
  } finally {
    await browser.close();
    disposeProfile(profile);
  }
}

/**
 * 요청 가드를 거는 수집의 브라우저 옵션 — 가드는 이름만 보므로 연결 주소까지 고정한다(DNS 리바인딩 차단).
 * 🔴 고정의 선택지는 코드가 준 `browserOptions`만 따른다 — 설정(JSON)이 끄거나 바꾸지 못한다.
 */
const pinned = (options: BrowserOptions | undefined, fromCaller: BrowserOptions | undefined): BrowserOptions => ({
  ...options,
  pinAddresses: fromCaller?.pinAddresses || true,
});

/** 대상 페이지가 고른 링크를 따라가는 설정인가 — 그 후속 수집은 같은 브라우저에서 요청 가드를 건다. */
const followsPageLinks = (config: WebCrawlerConfig): boolean =>
  config.collectionConfigs?.some((collection) =>
    collection.extractionSpecs?.some((spec) => (spec.accept ?? spec.contentType) === 'LINK' && ((spec.extractionSpecs?.length ?? 0) > 0 || spec.discovery?.enabled === true)),
  ) ?? false;

/** 웹 크롤러 실행에 필요한 전송 계층 중립 입력이다. */
export interface ExecuteWebCrawlerOptions {
  config: WebCrawlerConfig;
  launcher?: BrowserLauncher;
  browserOptions?: BrowserOptions;
  extraExtractionProfileResolver?: ExtraExtractionProfileResolver;
  /**
   * 수집마다 실제로 도달한 주소를 알려받는다.
   *
   * 반환 계약(`CollectionResult[]`)을 그대로 두는 이유: 기존 호출자와 CLI를 깨지 않으면서
   * 필요한 쪽(저장 전 시험 수집)만 구독하게 하려는 것이다.
   */
  onNavigation?: NavigationObserver;
  /**
   * 추출을 무엇이 하는가.
   *
   * 🔴 **기본은 `config`다 — 안 넘기면 지금과 완전히 같게 돈다.** 운영 설정이 쓰는 경로이므로
   * 기본값 전환은 이 자리에서 하지 않는다.
   */
  extractor?: ExtractorKind;
  /**
   * 엔진 방식일 때만 불린다. 신뢰도·판정·근거·계획 다이제스트가 여기로 나온다.
   *
   * `ExtractionResult`에 그 넷을 담을 자리가 없어 계약 밖으로 뺀 것이며, 구독하지 않는
   * 호출자는 아무것도 안 바뀐다.
   */
  onExtraction?: ExtractionObserver;
  /**
   * 엔진 방식에서 같은 DOM에 나란히 돌릴 설정 방식 추출기.
   *
   * 실측(설정 vs 엔진)이 **같은 페이지 로드**에서 나와야 성립하기 때문에 둔 자리다.
   * 안 넘기면 엔진만 돈다.
   */
  baselineExtractor?: WebCrawlerExtractor;
  /** `ANDROID` 소스를 수집하는 구현. 없으면 `안드로이드 구현 없음`으로 실패한다. */
  androidDriver?: AndroidSourceDriver;
  /**
   * 브라우저 소스의 **요청마다** 주소를 보는 가드(리다이렉트·하위 요청 포함). 안 넘기면 지금과 같다(최상위 주소를 거르지 않는다).
   * 🔴 설정을 AI가 쓰는 서버처럼 주소를 사람이 고르지 않는 쪽만 넘긴다 — 로컬 fixture 설정은 `AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK`로 연다.
   */
  requestGuard?: CrawlRequestGuard;
  /** 로그인 화면을 알아챘을 때 키를 내주는 쪽. 설정에 `login`·`hostLogins`가 있고 이것도 있을 때만 로그인을 푼다. */
  loginKeys?: LoginKeyProvider;
}

/** 콘텐츠 분석 실행에 필요한 전송 계층 중립 입력이다. */
export interface ExecutePageContentAnalysisOptions {
  url: string;
  args?: Record<string, unknown>;
  /** AI 구현. 없으면 `AI 구현 없음`으로 실패한다. */
  aiClient?: StructuredLanguageModelClient;
  model?: string;
  launcher?: BrowserLauncher;
  browserOptions?: BrowserOptions;
}

/** 값 뽑기 실행에 필요한 전송 계층 중립 입력이다. */
export interface ExecutePageExtractionOptions {
  url: string;
  goal: string;
  fields?: string[];
  /** AI 구현. 없으면 `AI 구현 없음`으로 실패한다. */
  aiClient?: StructuredLanguageModelClient;
  model?: string;
  timeoutMs?: number;
  launcher?: BrowserLauncher;
  browserOptions?: BrowserOptions;
}

/** 브라우저를 못 띄운 오류 메시지 — 사이트가 막은 것이 아니라 기계 자원 문제다. */
const BROWSER_LAUNCH_FAILURE = /WS endpoint|Failed to launch|Missing X server|\$DISPLAY|browser has disconnected|ENOMEM|Cannot allocate memory/i;

/**
 * 브라우저 생명주기를 관리하며 출처 사이트에서 `goal`에 맞는 페이지를 찾아 값을 뽑는다. 저장하지 않고 크롤 설정을 만들지 않는다.
 * 브라우저를 못 띄우면 던지지 않고 `launchFailed` 결과를 돌려준다 — 막힘(`blocked`)과 갈라 읽기 위해서다.
 */
export async function executePageExtraction({
  url,
  goal,
  fields,
  aiClient,
  model = 'qwen3:8b',
  timeoutMs,
  launcher = new PuppeteerBrowserLauncher(),
  browserOptions,
}: ExecutePageExtractionOptions): Promise<PageExtractionResult> {
  return withLaunchedBrowser(
    launcher,
    pinned(browserOptions, browserOptions),
    (browser) => extractPageValues(browser, url, { goal, ...(aiClient === undefined ? {} : { aiClient }), model, ...(fields === undefined ? {} : { fields }), ...(timeoutMs === undefined ? {} : { timeoutMs }) }),
    (error): PageExtractionResult | undefined => {
      const message = error instanceof Error ? error.message : String(error);
      if (!BROWSER_LAUNCH_FAILURE.test(message)) return undefined;
      return {
        url,
        goal,
        status: 'launchFailed',
        reason: `브라우저를 띄우지 못했다(기계 자원 부족일 수 있음) — 사이트가 막은 것이 아니다: ${message}`,
        checkedAt: new Date().toISOString(),
        pages: [],
        values: [],
      };
    },
  );
}

/** 페이지 건강 검사 실행에 필요한 전송 계층 중립 입력이다. */
export interface ExecutePageHealthCheckOptions {
  url: string;
  timeoutMs?: number;
  launcher?: BrowserLauncher;
  browserOptions?: BrowserOptions;
}

/** 브라우저 생명주기를 관리하며 주소 한 건의 화면 고장 신호(페이지 예외·콘솔 오류·실패 요청)를 모은다. 저장하지 않는다. */
export async function executePageHealthCheck({
  url,
  timeoutMs,
  launcher = new PuppeteerBrowserLauncher(),
  browserOptions,
}: ExecutePageHealthCheckOptions): Promise<PageHealthResult> {
  return withLaunchedBrowser(launcher, pinned(browserOptions, browserOptions), (browser) => checkPageHealth(browser, url, timeoutMs === undefined ? {} : { timeoutMs }));
}

/** 실행 인자를 URL 템플릿에 적용한 크롤러 설정을 생성한다. */
export function resolveWebCrawlerExecutionConfig(config: WebCrawlerConfig): WebCrawlerConfig {
  return { ...config, url: applyArgsToUrl(config.url, config.args) };
}

/** 브라우저 생명주기를 관리하며 임의 웹페이지의 콘텐츠를 분석한다. */
export async function executePageContentAnalysis({
  url,
  args,
  aiClient,
  model = 'qwen3:8b',
  launcher = new PuppeteerBrowserLauncher(),
  browserOptions,
}: ExecutePageContentAnalysisOptions): Promise<PageContentAnalysisResult> {
  return withLaunchedBrowser(launcher, pinned(browserOptions, browserOptions), (browser) => analyzePageContent(browser, applyArgsToUrl(url, args), { ...(aiClient === undefined ? {} : { aiClient }), model }));
}

/** 브라우저 생명주기를 관리하며 설정 한 건을 크롤링한다. */
export async function executeWebCrawler({
  config,
  launcher = new PuppeteerBrowserLauncher(),
  browserOptions,
  extraExtractionProfileResolver,
  onNavigation,
  extractor = 'config',
  onExtraction,
  baselineExtractor,
  androidDriver,
  requestGuard,
  loginKeys,
}: ExecuteWebCrawlerOptions): Promise<CollectionResult[]> {
  const resolvedConfig = resolveWebCrawlerExecutionConfig(config);

  // 🔴 브라우저 없는 소스(`HTML`·`RSS`)는 브라우저를 띄우지 않고 여기서 갈라진다. `source` 생략 = BROWSER라 기존 설정은 아래 그대로다.
  if ((resolvedConfig.source?.type ?? 'BROWSER') !== 'BROWSER') {
    if (extractor === 'engine') throw new Error('추출 엔진은 브라우저 소스에서만 쓸 수 있습니다');
    if (resolvedConfig.source?.type === 'ANDROID') return crawlAndroidSource({ config: resolvedConfig, ...(androidDriver === undefined ? {} : { driver: androidDriver }), ...(onNavigation === undefined ? {} : { onNavigation }) });
    return crawlStaticSource({ config: resolvedConfig, ...(onNavigation === undefined ? {} : { onNavigation }), ...(loginKeys === undefined ? {} : { keys: loginKeys }) });
  }

  const resolvedOptions = {
    ...resolveBrowserOptions(resolvedConfig),
    ...browserOptions,
  };

  // 🔴 `config`면 추출기를 안 넘긴다 — 기본값(`CheerioWebCrawlerExtractor`)이 그대로 들어간다.
  const webCrawlerExtractor =
    extractor === 'engine'
      ? new ExtractEngineExtractor({
          requestedUrl: resolvedConfig.url,
          ...(onExtraction === undefined ? {} : { onExtraction }),
          ...(baselineExtractor === undefined ? {} : { baseline: baselineExtractor }),
        })
      : undefined;

  // 시작 주소가 내부(로컬 fixture)인 설정은 가드 없이는 고정하지 않는다 — 고정하면 시작 페이지부터 못 연다.
  const guarded = requestGuard !== undefined || (followsPageLinks(resolvedConfig) && (await isSafeCrawlUrl(resolvedConfig.url)));
  const plainOptions = Object.keys(resolvedOptions).length > 0 ? resolvedOptions : undefined;

  return withLaunchedBrowser(launcher, guarded ? pinned(resolvedOptions, browserOptions) : plainOptions, (browser) =>
    concurrencyCrawlPage(browser, resolvedConfig, extraExtractionProfileResolver, onNavigation, webCrawlerExtractor, requestGuard, loginKeys),
  );
}
