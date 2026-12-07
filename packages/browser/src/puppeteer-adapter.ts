/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import type { Browser, CDPSession, KeyInput, LaunchOptions, Page, PuppeteerLifeCycleEvent, Target } from 'puppeteer';
import { OutboundRequestInterceptor, type InterceptorOptions } from './outbound-interceptor.js';
import { DEFAULT_VIEWPORT_HEIGHT, DEFAULT_VIEWPORT_WIDTH } from './constant.js';
import { browserLaunchEnv, isDisplayLaunchFailure, shouldForceHeadless } from './display.js';
import type {
  BrowserBox,
  BrowserCookie,
  BrowserFailedRequest,
  BrowserLauncher,
  BrowserOptions,
  BrowserResponse,
  BrowserScreencastFrame,
  BrowserScreencastSession,
  BrowserScreenshotOptions,
  BrowserWaitUntil,
  CrawlerBrowser,
  CrawlerPage,
  HealthObservablePage,
  RecordablePage,
  RequestGuard,
} from './browser-port.js';

interface PuppeteerLauncher {
  launch(options: LaunchOptions): Promise<Browser>;
  use(plugin: unknown): PuppeteerLauncher;
}

class PuppeteerPageAdapter implements RecordablePage, HealthObservablePage {
  private responseStatus: number | null = null;

  private readonly interceptor: OutboundRequestInterceptor;

  constructor(
    private readonly page: Page,
    interceptorOptions: InterceptorOptions = {},
  ) {
    this.interceptor = new OutboundRequestInterceptor(undefined, interceptorOptions);
  }

  /** 모든 페이지의 요청이 바깥 호스트 관문을 지나게 한다 — 페이지를 만들 때 한 번 부른다. */
  async installOutboundGate(): Promise<void> {
    await this.page.setRequestInterception(true);
    this.page.on(
      'request',
      (request) => void this.interceptor.onRequest(request, request.resourceType() === 'document' && request.isNavigationRequest() && request.frame() === this.page.mainFrame()),
    );
    this.page.on('response', (response) => this.interceptor.onResponse(response.request(), response.status(), response.headers()));
    this.page.on('requestfailed', (request) => this.interceptor.onFailed(request));
  }

  async click(selector: string): Promise<void> {
    await this.page.click(selector);
  }

  async clickByText(selector: string, text: string): Promise<void> {
    // puppeteer 전용 텍스트 selector. 이 문법이 이 파일 밖으로 새지 않게 한다.
    const composed = `${selector} ::-p-text(${JSON.stringify(text)})`;
    await this.page.waitForSelector(composed, { visible: true });
    await this.page.click(composed);
  }

  async close(): Promise<void> {
    await this.page.close();
  }

  async content(): Promise<string> {
    return await this.page.content();
  }

  async evaluate<Params extends unknown[], Result>(
    pageFunction: (...args: Params) => Result | Promise<Result>,
    ...args: Params
  ): Promise<Result> {
    return (await this.page.evaluate(pageFunction as never, ...args)) as Result;
  }

  async evaluateAll<Params extends unknown[], Result>(
    selector: string,
    pageFunction: (nodes: Element[], ...args: Params) => Result | Promise<Result>,
    ...args: Params
  ): Promise<Result> {
    return (await this.page.$$eval(selector, pageFunction as never, ...args)) as Result;
  }

  async goto(
    url: string,
    options?: { timeout?: number; waitUntil?: BrowserWaitUntil | BrowserWaitUntil[] },
  ): Promise<void> {
    const waitUntil = Array.isArray(options?.waitUntil)
      ? options.waitUntil.map((event) => (event === 'networkidle' ? 'networkidle2' : event))
      : options?.waitUntil === 'networkidle'
        ? 'networkidle2'
        : options?.waitUntil;
    this.interceptor.reset();
    const response = await this.page
      .goto(url, { ...options, waitUntil } as { timeout?: number; waitUntil?: PuppeteerLifeCycleEvent | PuppeteerLifeCycleEvent[] })
      .catch((error: unknown) => {
        throw this.interceptor.explain(error);
      });
    this.responseStatus = response?.status() ?? null;
  }

  isClosed(): boolean {
    return this.page.isClosed();
  }

  lastResponseStatus(): number | null {
    return this.responseStatus;
  }

  onConsole(handler: (message: { type(): string; text(): string }) => void): void {
    this.page.on('console', handler);
  }

  onPageError(handler: (error: Error) => void): void {
    this.page.on('pageerror', handler);
  }

  onResponse(handler: (response: BrowserResponse) => void): void {
    this.page.on('response', (response) => {
      handler({
        url: () => response.url(),
        status: () => response.status(),
        isNavigation: () => response.request().isNavigationRequest(),
        isMainFrame: () => response.request().frame() === this.page.mainFrame(),
        resourceType: () => response.request().resourceType(),
        text: () => response.text(),
      });
    });
  }

  async setCacheEnabled(enabled: boolean): Promise<void> {
    await this.page.setCacheEnabled(enabled);
  }

  onRequestFailed(handler: (request: BrowserFailedRequest) => void): void {
    this.page.on('requestfailed', (request) => {
      handler({
        url: () => request.url(),
        resourceType: () => request.resourceType(),
        failureText: () => request.failure()?.errorText ?? null,
      });
    });
  }

  async screenshot(options?: BrowserScreenshotOptions): Promise<Uint8Array> {
    return await this.page.screenshot({
      type: 'png',
      ...(options?.fullPage ? { fullPage: true } : {}),
      ...(options?.clip ? { clip: options.clip } : {}),
    });
  }

  async screenshotElement(selector: string): Promise<Uint8Array> {
    const element = await this.page.$(selector);
    if (!element) throw new Error(`캡처할 요소를 찾지 못했습니다: ${selector}`);
    try {
      return await element.screenshot({ type: 'png' });
    } finally {
      await element.dispose();
    }
  }

  async boundingBox(selector: string): Promise<BrowserBox | null> {
    const element = await this.page.$(selector);
    if (!element) return null;
    try {
      return await element.boundingBox();
    } finally {
      await element.dispose();
    }
  }

  async mouseMove(x: number, y: number, options?: { steps?: number }): Promise<void> {
    await this.page.mouse.move(x, y, { steps: options?.steps ?? 1 });
  }

  async mouseClick(options?: { delayMs?: number }): Promise<void> {
    await this.page.mouse.down();
    if (options?.delayMs) await new Promise<void>((resolve) => setTimeout(resolve, options.delayMs));
    await this.page.mouse.up();
  }

  async mouseWheel(deltaY: number): Promise<void> {
    await this.page.mouse.wheel({ deltaY });
  }

  async setDeviceMetrics(metrics: { width: number; height: number; deviceScaleFactor: number }): Promise<void> {
    await this.page.setViewport(metrics);
  }

  async startScreencastFile(options: { path: string; fps: number; ffmpegPath?: string }): Promise<BrowserScreencastSession> {
    const format = options.path.split('.').pop() as 'webm' | 'mp4' | 'gif';
    const recorder = await this.page.screencast({
      path: options.path as `${string}.webm`,
      format,
      fps: options.fps,
      ...(options.ffmpegPath ? { ffmpegPath: options.ffmpegPath } : {}),
    });
    return { stop: () => recorder.stop() };
  }

  async startFrameStream(
    handler: (frame: BrowserScreencastFrame) => void,
    options?: { quality?: number; everyNthFrame?: number },
  ): Promise<BrowserScreencastSession> {
    const client: CDPSession = await this.page.createCDPSession();
    client.on('Page.screencastFrame', (event) => {
      void client.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => undefined);
      handler({ data: Buffer.from(event.data, 'base64'), timestampMs: (event.metadata.timestamp ?? Date.now() / 1000) * 1000 });
    });
    await client.send('Page.startScreencast', { format: 'jpeg', quality: options?.quality ?? 80, everyNthFrame: options?.everyNthFrame ?? 1 });
    let stopped = false;
    return {
      stop: async () => {
        if (stopped) return;
        stopped = true;
        await client.send('Page.stopScreencast').catch(() => undefined);
        await client.detach().catch(() => undefined);
      },
    };
  }

  async press(key: string): Promise<void> {
    await this.page.keyboard.press(key as KeyInput);
  }

  rawPage(): unknown {
    return this.page;
  }

  setDefaultNavigationTimeout(timeout: number): void {
    this.page.setDefaultNavigationTimeout(timeout);
  }

  setDefaultTimeout(timeout: number): void {
    this.page.setDefaultTimeout(timeout);
  }

  async setExtraHTTPHeaders(headers: Record<string, string>): Promise<void> {
    await this.page.setExtraHTTPHeaders(headers);
  }

  async setRequestGuard(guard: RequestGuard): Promise<void> {
    this.interceptor.setGuard(guard);
  }

  async setUserAgent(userAgent: string): Promise<void> {
    await this.page.setUserAgent(userAgent);
  }

  async setViewport(viewport: { width: number; height: number }): Promise<void> {
    await this.page.setViewport(viewport);
  }

  async type(selector: string, text: string): Promise<void> {
    await this.page.type(selector, text);
  }

  url(): string {
    return this.page.url();
  }

  async waitForSelector(
    selector: string,
    options?: { hidden?: boolean; timeout?: number; visible?: boolean },
  ): Promise<void> {
    await this.page.waitForSelector(selector, options);
  }
}

class PuppeteerBrowserAdapter implements CrawlerBrowser {
  /** `newPage()`가 페이지를 만드는 중인 횟수 — 그동안 생기는 타깃은 우리가 만든 것이다. */
  private creating = 0;
  private readonly managed = new WeakSet<Target>();

  constructor(
    private readonly browser: Browser,
    private readonly interceptorOptions: InterceptorOptions = {},
    private readonly blockPopups = false,
  ) {
    if (blockPopups) {
      // 🔴 우리가 만들지 않은 페이지(팝업·`window.open`·`target=_blank`)는 곧바로 닫는다 — 요청 가드가 안 걸린 페이지가 사설 주소에 닿지 못하게.
      browser.on('targetcreated', (target) => {
        if (target.type() !== 'page' || this.creating > 0 || this.managed.has(target)) return;
        void target
          .page()
          .then((page) => page?.close())
          .catch(() => undefined);
      });
    }
  }

  async close(): Promise<void> {
    await this.browser.close();
  }

  async cookies(): Promise<BrowserCookie[]> {
    const cookies = await this.browser.cookies();
    return cookies.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, secure: c.secure }));
  }

  async newPage(): Promise<CrawlerPage> {
    this.creating += 1;
    try {
      const raw = await this.browser.newPage();
      this.managed.add(raw.target());
      const page = new PuppeteerPageAdapter(raw, this.interceptorOptions);
      await page.installOutboundGate();
      if (this.blockPopups) {
        // 문서 스크립트보다 먼저 건다 — 페이지 스크립트가 먼저 돌아도 새 창을 못 연다. 서비스 워커는 가드 밖에서 요청을 보낼 수 있어 우회한다.
        await raw.evaluateOnNewDocument(() => {
          (window as unknown as { open: unknown }).open = () => null;
        });
        await raw.setBypassServiceWorker(true);
      }
      return page;
    } finally {
      this.creating -= 1;
    }
  }
}

async function getPuppeteer(useStealth: boolean): Promise<PuppeteerLauncher> {
  if (useStealth) {
    const puppeteerExtraModule = await import('puppeteer-extra');
    const stealthPluginModule = await import('puppeteer-extra-plugin-stealth');

    const puppeteer = puppeteerExtraModule.default as unknown as PuppeteerLauncher;
    const StealthPlugin = stealthPluginModule.default;

    puppeteer.use(StealthPlugin());
    console.info('Stealth plugin enabled');

    return puppeteer;
  }

  const puppeteerModule = await import('puppeteer');
  return puppeteerModule.default as unknown as PuppeteerLauncher;
}

/** Puppeteer 브라우저를 생성한다. */
const launchPuppeteerBrowser = async (launchOptions?: BrowserOptions): Promise<CrawlerBrowser> => {
  const useStealth = launchOptions?.useStealth ?? false;

  const puppeteer = await getPuppeteer(useStealth);

  const customLaunchOptions = Object.fromEntries(
    Object.entries(launchOptions ?? {}).filter(([key]) => key !== 'useStealth' && key !== 'requireWindow' && key !== 'blockThirdParty' && key !== 'blockPopups' && key !== 'extraBlockHosts'),
  ) as LaunchOptions;
  const args = customLaunchOptions.args ?? [];
  const requireWindow = launchOptions?.requireWindow ?? false;
  const forceHeadless = !requireWindow && shouldForceHeadless(customLaunchOptions.headless);
  if (forceHeadless) {
    console.warn(
      '[browser] 쓸 수 있는 표시 장치(X 소켓·Wayland)가 없어 headless:false 요청을 headless로 대체합니다.',
    );
  }
  const options: LaunchOptions = {
    headless: true,
    ...customLaunchOptions,
    ...(forceHeadless ? { headless: true } : {}),
    args: [
      `--window-size=${DEFAULT_VIEWPORT_WIDTH},${DEFAULT_VIEWPORT_HEIGHT}`,
      '--disable-web-security', // CORS 비활성화
      '--disable-features=IsolateOrigins,site-per-process',
      '--disable-features=BlockThirdPartyCookies', // 서드 파티 쿠키 활성화
      // '--disable-site-isolation-trials',
      '--no-sandbox', // 샌드박스 비활성화
      '--disable-setuid-sandbox', // (SUID 샌드박스만 비활성화)
      // '--disable-dev-shm-usage',
      // '--single-process',
      // '--no-zygote',
      ...args,
    ],
  };

  // console.info('Browser options > ', JSON.stringify(options, null, 2));

  // headless에는 DISPLAY를 건네지 않는다 — 건네면 Chrome 기동이 1분 가까이 걸린다(`browserLaunchEnv`).
  const launchEnv = options.env ?? browserLaunchEnv(options.headless);
  let browserInstance;
  try {
    browserInstance = await puppeteer.launch(launchEnv ? { ...options, env: launchEnv } : options);
  } catch (error) {
    // 소켓이 있어도 X 서버가 죽어 있을 수 있다(WSLg 재기동) — 창 브라우저가 표시 장치 때문에 못 떴으면 같은 요청을 headless로 한 번 더 띄운다.
    if (requireWindow || options.headless !== false || !isDisplayLaunchFailure(error)) throw error;
    console.warn('[browser] 창 브라우저 기동이 표시 장치 문제로 실패해 headless로 다시 띄웁니다.', error instanceof Error ? error.message : error);
    const headlessOptions: LaunchOptions = { ...options, headless: true };
    const headlessEnv = options.env ?? browserLaunchEnv(true);
    browserInstance = await puppeteer.launch(headlessEnv ? { ...headlessOptions, env: headlessEnv } : headlessOptions);
  }

  if (!browserInstance) {
    throw new Error('Failed to create browser instance');
  }

  console.info('Browser instance created successfully');

  return new PuppeteerBrowserAdapter(
    browserInstance,
    {
      ...(launchOptions?.blockThirdParty === undefined ? {} : { blockThirdParty: launchOptions.blockThirdParty }),
      ...(launchOptions?.extraBlockHosts === undefined ? {} : { extraBlockHosts: launchOptions.extraBlockHosts }),
    },
    launchOptions?.blockPopups === true,
  );
};

/** Puppeteer 구현을 브라우저 중립 실행 계약에 연결한다. */
export class PuppeteerBrowserLauncher implements BrowserLauncher {
  launch(options?: BrowserOptions): Promise<CrawlerBrowser> {
    return launchPuppeteerBrowser(options);
  }
}

/** 기본 Puppeteer launcher로 브라우저를 초기화한다. */
export const initializeBrowser = async (launchOptions?: BrowserOptions): Promise<CrawlerBrowser> =>
  new PuppeteerBrowserLauncher().launch(launchOptions);
