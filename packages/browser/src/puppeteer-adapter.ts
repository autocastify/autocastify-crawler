/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import type { Browser, CDPSession, KeyInput, LaunchOptions, Page, PuppeteerLifeCycleEvent } from 'puppeteer';
import { OutboundRequestInterceptor, type InterceptorOptions } from './outbound-interceptor.js';
import { DEFAULT_VIEWPORT_HEIGHT, DEFAULT_VIEWPORT_WIDTH } from './constant.js';
import { resolveChromePath } from './chrome-path.js';
import { browserLaunchEnv, isDisplayLaunchFailure, shouldForceHeadless } from './display.js';
import { startPinningProxy, withoutProxyArgs, type PinningProxy } from './pinning-proxy.js';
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
  connect(options: { browserWSEndpoint: string }): Promise<Browser>;
  use(plugin: unknown): PuppeteerLauncher;
  executablePath?(): string;
}

class PuppeteerPageAdapter implements RecordablePage, HealthObservablePage {
  private responseStatus: number | null = null;

  private readonly interceptor: OutboundRequestInterceptor;

  constructor(
    private readonly page: Page,
    interceptorOptions: InterceptorOptions = {},
    private readonly onGuard?: (guard: RequestGuard) => void,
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
    this.onGuard?.(guard);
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

/** 요청 가드 없이 스스로 요청을 내는 워커 종류 — 브라우저 단에서 멈춰 가드를 붙인다. */
const WORKER_TARGET_TYPES = new Set(['service_worker', 'shared_worker', 'worker']);

class PuppeteerBrowserAdapter implements CrawlerBrowser {
  /**
   * 우리가 만든 page target id 집합 — 🔴 **이 집합에 없는 page는 opener 유무와 상관없이 닫는다**(`noopener`·`target=_blank`로 연 창은 opener가 없다).
   * 시작할 때 이미 떠 있던 빈 탭(about:blank)만 처음에 넣는다(우리가 쓰지도 않고 요청도 없다). 그 밖에 이미 떠 있던 탭(프로필이 복원한 탭)은 닫는다.
   */
  private readonly allowed = new Set<string>();
  /** 진행 중인 `Target.createTarget` — 만든 target의 붙기 이벤트가 응답보다 먼저 올 수 있어, 판정 전에 이것들이 끝나 id가 집합에 들어가길 기다린다. */
  private readonly pendingCreates = new Set<Promise<unknown>>();
  private root: CDPSession | undefined;
  /** 브라우저 전체에 걸 요청 가드 — 워커(페이지 가드 밖)가 쓴다. 마지막으로 등록된 페이지 가드를 따른다. 없으면 워커 요청은 모두 막는다(닫힌 채 시작). */
  private browserGuard: RequestGuard | undefined;

  constructor(
    private readonly browser: Browser,
    private readonly interceptorOptions: InterceptorOptions = {},
    private readonly blockPopups = false,
    /** 원격 Chrome이면 닫을 때 끄지 않고 연결만 끊는다 — Chrome을 끄는 것은 빌려 준 쪽 몫이다. */
    private readonly disconnectOnClose = false,
    /** 브라우저와 함께 닫을 주소 고정 프록시. */
    private readonly proxy?: PinningProxy,
  ) {}

  /**
   * `blockPopups`일 때 브라우저 수준 자동 붙기로 새 target을 **멈춘 채** 받는다(`waitForDebuggerOnStart`).
   * 우리가 만든 것이 아닌 page(팝업·`window.open`·`target=_blank`)는 첫 요청이 나가기 전에 닫고, 워커는 같은 요청 가드를 건 뒤 재개한다.
   * 🔴 사후에 닫는 방식은 닫기 전에 첫 이동이 나갈 수 있어 가드 밖이었다.
   */
  async init(): Promise<void> {
    if (!this.blockPopups) return;
    const root = await this.browser.target().createCDPSession();
    this.root = root;
    const existing = (await root.send('Target.getTargets')) as { targetInfos: { targetId: string; type: string; url: string }[] };
    for (const info of existing.targetInfos) if (info.type === 'page' && info.url === 'about:blank') this.allowed.add(info.targetId);
    root.on('Target.attachedToTarget', (event) => void this.onAttached(root, event));
    await root.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  }

  /** `Target.createTarget`으로 page를 만들고 그 id를 집합에 넣는다 — 붙기 판정이 이 id로 우리 것을 가린다. */
  private async createAllowedPage(): Promise<Page> {
    const root = this.root;
    if (!root) throw new Error('browser not initialized');
    const creating = (root.send('Target.createTarget', { url: 'about:blank' }) as Promise<{ targetId: string }>).then((r) => {
      this.allowed.add(r.targetId);
      return r.targetId;
    });
    this.pendingCreates.add(creating);
    let targetId: string;
    try {
      targetId = await creating;
    } finally {
      this.pendingCreates.delete(creating);
    }
    const target = await this.browser.waitForTarget((t) => (t as unknown as { _targetId: string })._targetId === targetId);
    const page = await target.page();
    if (!page) throw new Error('created target is not a page');
    return page;
  }

  /** 페이지가 새로 등록한 요청 가드를 브라우저 전체 가드로 삼는다. */
  adoptGuard(guard: RequestGuard): void {
    this.browserGuard = guard;
  }

  private async onAttached(
    root: CDPSession,
    event: { sessionId: string; waitingForDebugger: boolean; targetInfo: { targetId: string; type: string; openerId?: string } },
  ): Promise<void> {
    const { sessionId, targetInfo } = event;
    const child = (root.connection() as unknown as { session(id: string): CDPSession | null } | undefined)?.session(sessionId) ?? undefined;
    const resume = async (): Promise<void> => {
      if (event.waitingForDebugger) await child?.send('Runtime.runIfWaitingForDebugger').catch(() => undefined);
    };
    try {
      if (targetInfo.type === 'page') {
        // 진행 중인 만들기가 끝나 id가 집합에 들어간 뒤에 판정한다. 집합에 없으면 opener가 없어도(noopener) 닫는다.
        await Promise.allSettled([...this.pendingCreates]);
        if (!this.allowed.has(targetInfo.targetId)) {
          await root.send('Target.closeTarget', { targetId: targetInfo.targetId }).catch(() => undefined);
          return;
        }
        await resume();
        return;
      }
      if (WORKER_TARGET_TYPES.has(targetInfo.type) && child) {
        await this.guardWorker(child);
      }
    } catch {
      /* 아래 재개로 — 가드는 이미 걸렸거나 target이 사라졌다 */
    }
    await resume();
  }

  /** 워커 세션의 모든 요청에 브라우저 가드를 건다 — 가드가 없거나 거절하면 막는다. */
  private async guardWorker(session: CDPSession): Promise<void> {
    session.on('Fetch.requestPaused', (request: { requestId: string; request: { url: string } }) => {
      void (async () => {
        let allowed = false;
        try {
          allowed = this.browserGuard ? await this.browserGuard(request.request.url, { topLevel: false }) : false;
        } catch {
          allowed = false;
        }
        await session
          .send(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest', allowed ? { requestId: request.requestId } : { requestId: request.requestId, errorReason: 'BlockedByClient' })
          .catch(() => undefined);
      })();
    });
    await session.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  }

  async close(): Promise<void> {
    try {
      if (this.disconnectOnClose) await this.browser.disconnect();
      else await this.browser.close();
    } finally {
      await this.proxy?.close();
    }
  }

  async cookies(): Promise<BrowserCookie[]> {
    const cookies = await this.browser.cookies();
    return cookies.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, secure: c.secure }));
  }

  async newPage(): Promise<CrawlerPage> {
    {
      const raw = this.blockPopups ? await this.createAllowedPage() : await this.browser.newPage();
      const page = new PuppeteerPageAdapter(raw, this.interceptorOptions, this.blockPopups ? (guard) => this.adoptGuard(guard) : undefined);
      await page.installOutboundGate();
      if (this.blockPopups) {
        // 문서 스크립트보다 먼저 건다 — 페이지 스크립트가 먼저 돌아도 새 창을 못 연다. 서비스 워커는 가드 밖에서 요청을 보낼 수 있어 우회한다.
        // `evaluateOnNewDocument`는 최상위·하위 프레임 모두에 건다. 워커 생성자도 막는다(전용 워커는 브라우저 단에서 못 멈춘다).
        await raw.evaluateOnNewDocument(() => {
          const w = window as unknown as Record<string, unknown>;
          w['open'] = () => null;
          const deny = (): never => {
            throw new DOMException('blocked', 'SecurityError');
          };
          w['Worker'] = deny;
          w['SharedWorker'] = deny;
          try {
            Object.defineProperty(navigator, 'serviceWorker', { value: undefined, configurable: true });
          } catch {
            /* 이미 정의됨 */
          }
        });
        await raw.setBypassServiceWorker(true);
      }
      return page;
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

/** puppeteer가 받아 둔 Chrome 경로 — 안 받았거나 못 읽으면 undefined. */
const bundledChromePath = (puppeteer: PuppeteerLauncher): string | undefined => {
  try {
    return puppeteer.executablePath?.();
  } catch {
    return undefined;
  }
};

/** Puppeteer 브라우저를 생성한다. */
const launchPuppeteerBrowser = async (launchOptions?: BrowserOptions): Promise<CrawlerBrowser> => {
  const useStealth = launchOptions?.useStealth ?? false;

  const puppeteer = await getPuppeteer(useStealth);

  const customLaunchOptions = Object.fromEntries(
    Object.entries(launchOptions ?? {}).filter(([key]) => key !== 'useStealth' && key !== 'requireWindow' && key !== 'blockThirdParty' && key !== 'blockPopups' && key !== 'extraBlockHosts' && key !== 'pinAddresses'),
  ) as LaunchOptions;
  const requireWindow = launchOptions?.requireWindow ?? false;
  const forceHeadless = !requireWindow && shouldForceHeadless(customLaunchOptions.headless);
  if (forceHeadless) {
    console.warn(
      '[browser] 쓸 수 있는 표시 장치(X 소켓·Wayland)가 없어 headless:false 요청을 headless로 대체합니다.',
    );
  }
  // 🔴 Chrome을 먼저 찾는다 — 없으면 puppeteer의 긴 오류 대신 까닭과 hint가 있는 ChromeNotFoundError로 끝낸다.
  const executablePath = resolveChromePath({ executablePath: customLaunchOptions.executablePath, bundledPath: bundledChromePath(puppeteer) });
  const pin = launchOptions?.pinAddresses;
  // 🔴 프록시는 Chrome을 찾은 뒤에 연다 — 그 전에 실패하면 닫을 것이 없어야 한다.
  const proxy = pin ? await startPinningProxy(pin === true ? {} : pin) : undefined;
  const args = proxy ? [...withoutProxyArgs(customLaunchOptions.args ?? []), ...proxy.args] : (customLaunchOptions.args ?? []);
  const options: LaunchOptions = {
    headless: true,
    ...customLaunchOptions,
    executablePath,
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

  let browserInstance: Browser | undefined;
  try {
    // headless에는 DISPLAY를 건네지 않는다 — 건네면 Chrome 기동이 1분 가까이 걸린다(`browserLaunchEnv`).
    const launchEnv = options.env ?? browserLaunchEnv(options.headless);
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
    // Chrome이 스스로 죽어도 프록시 포트가 남지 않게 한다.
    if (proxy) browserInstance.once('disconnected', () => void proxy.close());

    console.info('Browser instance created successfully');

    const adapter = new PuppeteerBrowserAdapter(
      browserInstance,
      {
        ...(launchOptions?.blockThirdParty === undefined ? {} : { blockThirdParty: launchOptions.blockThirdParty }),
        ...(launchOptions?.extraBlockHosts === undefined ? {} : { extraBlockHosts: launchOptions.extraBlockHosts }),
      },
      launchOptions?.blockPopups === true,
      false,
      proxy,
    );
    await adapter.init();
    return adapter;
  } catch (error) {
    await browserInstance?.close().catch(() => undefined);
    await proxy?.close();
    throw error;
  }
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

/** {@link RemoteBrowserLauncher}가 붙을 주소를 받는 길 — 문자열이면 그대로, 함수면 붙기 직전에 부른다. */
export type RemoteEndpoint = string | (() => Promise<string>);

/**
 * 이미 떠 있는 Chrome의 DevTools 주소(ws)에 붙는 launcher다(`puppeteer.connect`). 닫을 때는 `disconnect`만 한다.
 *
 * 🔴 **Chrome을 띄우고 끄는 것은 이 launcher의 몫이 아니다**(호출자가 다른 PC에 띄워 빌려 준다). 그래서 `userDataDir`·`executablePath`·
 * `headless`·`args` 같은 기동 옵션은 쓰지 않는다 — 그 PC의 경로라 이쪽 프로세스가 만들 수 없다. 페이지 쪽 옵션(`useStealth`·
 * `blockThirdParty`·`extraBlockHosts`·`blockPopups`)만 따른다. `pinAddresses`도 걸리지 않는다 — 다른 PC의 Chrome은 이 기계의 루프백 프록시에 닿지 못한다.
 */
export class RemoteBrowserLauncher implements BrowserLauncher {
  constructor(
    private readonly endpoint: RemoteEndpoint,
    /** 붙기를 기다리는 시간(밀리초). 응답이 없는 주소(끊긴 워커)에서 무한정 기다리지 않는다. */
    private readonly connectTimeoutMs = 15_000,
  ) {}

  async launch(options?: BrowserOptions): Promise<CrawlerBrowser> {
    const browserWSEndpoint = typeof this.endpoint === 'function' ? await this.endpoint() : this.endpoint;
    const puppeteer = await getPuppeteer(options?.useStealth ?? false);
    const browser = await this.connect(puppeteer, browserWSEndpoint);
    const adapter = new PuppeteerBrowserAdapter(
      browser,
      {
        ...(options?.blockThirdParty === undefined ? {} : { blockThirdParty: options.blockThirdParty }),
        ...(options?.extraBlockHosts === undefined ? {} : { extraBlockHosts: options.extraBlockHosts }),
      },
      options?.blockPopups === true,
      true,
    );
    try {
      await adapter.init();
    } catch (error) {
      await browser.disconnect();
      throw error;
    }
    return adapter;
  }

  /** `puppeteer.connect`를 시간 상한과 함께 부른다 — 상한을 넘어 늦게 붙은 연결은 바로 끊는다. */
  private async connect(puppeteer: PuppeteerLauncher, browserWSEndpoint: string): Promise<Browser> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    const connecting = puppeteer.connect({ browserWSEndpoint });
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error(`원격 Chrome에 ${Math.round(this.connectTimeoutMs / 1000)}초 안에 붙지 못했다(워커가 끊겼거나 Chrome이 내려갔을 수 있다)`));
      }, this.connectTimeoutMs);
    });
    try {
      return await Promise.race([connecting, timeout]);
    } catch (error) {
      void connecting.then((late) => (timedOut ? late.disconnect() : undefined)).catch(() => undefined);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}
