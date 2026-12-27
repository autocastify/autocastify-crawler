/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-16
 */
import type { Socket } from 'node:net';

/** 주소 고정 프록시의 선택지다. 전부 생략하면 이 기계의 이름 풀이·환경 변수를 쓴다. */
export interface PinAddressOptions {
  /** 사설망 허용 여부를 읽는 환경 변수 모음. 기본 `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** 이름을 주소 목록으로 푼다. */
  resolveHost?: (hostname: string) => Promise<{ address: string; family: number }[]>;
  /** 검사를 통과한 주소로 TCP 연결을 연다. */
  connect?: (target: { address: string; family: 4 | 6; port: number }) => Socket;
}

/** 브라우저 구현과 무관하게 지원하는 실행 옵션이다. */
export interface BrowserOptions {
  args?: string[];
  executablePath?: string;
  headless?: boolean | 'shell';
  userDataDir?: string;
  /**
   * `headless:false`일 때 창이 꼭 필요하다(사람이 보고 조작하는 프로필 브라우저). 켜면 표시 장치가 없어도 headless로 내리거나 기동 실패 뒤 headless로
   * 다시 띄우지 않고 실패한다. 끄면(기본) 수집용 크롤은 표시 장치가 없을 때 headless로 대신한다.
   */
  requireWindow?: boolean;
  /**
   * 봇 탐지 우회 플러그인을 쓴다.
   *
   * 🔴 **켜고 끄는 것으로 도달 여부가 갈린다.** 끈 채로는 403을 받던 사이트가 켜면 그대로
   * 열리는 것이 실측됐다(kr.investing.com, 2026-09-06).
   */
  useStealth?: boolean;
  /** 광고·추적 호스트의 하위 요청을 막는다(기본 켬). 수집에 필요 없고 시간 초과를 부른다. 최상위 이동은 막지 않는다. */
  blockThirdParty?: boolean;
  /** 기본 차단 목록에 더할 호스트(`host` 또는 `host/경로`). */
  extraBlockHosts?: string[];
  /**
   * 새 창·탭(팝업)을 브라우저 단에서 막는다 — `newPage()`로 만든 페이지 외의 페이지는 만들어지는 즉시 닫고, 서비스 워커는 우회하며,
   * `window.open`은 문서 스크립트보다 먼저 `null`을 돌려주게 한다.
   *
   * 🔴 **요청 가드는 `newPage()`로 만든 페이지에만 걸린다.** 사람이 조작하는 프로필 브라우저는 페이지 스크립트가 새 창을 열어 가드 없는 페이지를 만들 수 있어 켠다. 기본은 끔(수집은 팝업을 쓰는 사이트가 있다).
   */
  blockPopups?: boolean;
  /**
   * 브라우저의 모든 연결을 루프백 프록시로 보내, 프록시가 **검사한 바로 그 주소로** 연결하게 한다(DNS 리바인딩 차단). 요청 가드를 거는 수집이 켠다.
   *
   * 🔴 시스템 프록시를 쓰지 않고, 호출자가 준 프록시 인자(`--proxy-*`)도 버린다. 사람이 로그인하려고 여는 창에는 켜지 않는다.
   * 이미 떠 있는 Chrome에 붙는 `RemoteBrowserLauncher`에는 걸 수 없다(이 기계의 프록시에 닿지 못한다).
   */
  pinAddresses?: boolean | PinAddressOptions;
}

/** 요소 대기에 사용하는 브라우저 중립 옵션이다. */
export interface WaitForSelectorOptions {
  hidden?: boolean;
  timeout?: number;
  visible?: boolean;
}

/** 브라우저 콘솔 메시지의 공개 가능한 최소 계약이다. */
export interface BrowserConsoleMessage {
  type(): string;
  text(): string;
}

/** 응답 관측에 필요한 최소 계약이다. 본문은 담지 않는다. */
export interface BrowserResponse {
  url(): string;
  status(): number;
  /** 페이지 이동 요청에 대한 응답인가. 하위 리소스 응답을 걸러내는 데 쓴다. */
  isNavigation(): boolean;
  /**
   * 최상위 프레임의 응답인가.
   *
   * 🔴 **`isNavigation()`만으로는 부족하다.** iframe의 최초 요청도 이동 요청이라, 광고가
   * 많은 페이지에서 리다이렉트 이력이 광고 네트워크 주소로 뒤덮인다(실측에서 그렇게 됐다).
   */
  isMainFrame(): boolean;
  /** 요청의 리소스 종류(`document`·`image`·`script`…). 구현하지 않는 드라이버는 비워 둔다. */
  resourceType?(): string;
  /** 응답 본문 텍스트. 본문을 못 읽는 응답(리다이렉트·취소)은 거절한다. */
  text(): Promise<string>;
}

/** 요청 가드가 받는 요청 정보다. */
export interface RequestGuardContext {
  /**
   * 이 요청이 **최상위 프레임의 문서 이동**(리다이렉트 포함)인가.
   *
   * 🔴 **하위 요청(이미지·스크립트·iframe 문서) 하나가 막힌 것은 문서 이동의 보안 차단이 아니다.** 이 구분 없이
   * "막힌 게 있었으면 이동 실패 = 보안 차단"으로 읽었더니 네이버 기사의 이동 시간 초과가 2주 넘게
   * `UNSAFE_REDIRECT`로 기록돼 진짜 원인이 가려졌다(2026-11).
   */
  readonly topLevel: boolean;
}

/**
 * 이 요청을 보내도 되는지 판정한다. `false`면 요청을 끊는다. 리다이렉트·하위 요청까지 전부 지난다.
 * `request`는 드라이버가 알려 줄 때만 온다 — 테스트 대역 등 모르는 경우는 `undefined`다.
 */
export type RequestGuard = (url: string, request?: RequestGuardContext) => Promise<boolean>;

/** 크롤러가 사용하는 브라우저 페이지의 최소 계약이다. */
export interface CrawlerPage {
  click(selector: string): Promise<void>;
  /**
   * `selector` 범위 안에서 텍스트로 요소를 골라 클릭한다.
   *
   * 🔴 **드라이버 전용 문법을 selector 문자열에 숨기지 않기 위한 자리다.** 어댑터가 자기
   * 방식으로 구현한다 — puppeteer는 `::-p-text()`, playwright는 `getByText()`다.
   */
  clickByText(selector: string, text: string): Promise<void>;
  close(): Promise<void>;
  content(): Promise<string>;
  evaluate<Params extends unknown[], Result>(
    pageFunction: (...args: Params) => Result | Promise<Result>,
    ...args: Params
  ): Promise<Result>;
  evaluateAll<Params extends unknown[], Result>(
    selector: string,
    pageFunction: (nodes: Element[], ...args: Params) => Result | Promise<Result>,
    ...args: Params
  ): Promise<Result>;
  goto(
    url: string,
    options?: { timeout?: number; waitUntil?: BrowserWaitUntil | BrowserWaitUntil[] },
  ): Promise<void>;
  isClosed(): boolean;
  lastResponseStatus(): number | null;
  onConsole(handler: (message: BrowserConsoleMessage) => void): void;
  onPageError(handler: (error: Error) => void): void;
  /**
   * 응답을 관측한다. 리다이렉트 이력을 모으는 데 쓴다.
   *
   * 🔴 **"어디에 도달했는가"는 최종 URL만으로도 알지만 "어디를 거쳐 왔는가"는 이것 없이는
   * 못 남긴다.** 추출 엔진이 스냅샷에 리다이렉트 이력을 찍고 있어 필요하다.
   */
  onResponse(handler: (response: BrowserResponse) => void): void;
  press(key: string): Promise<void>;
  /** 엔진 고유 EXPRESS 호환용 escape hatch다. 공통 크롤링 로직에서는 사용하지 않는다. */
  rawPage(): unknown;
  setDefaultNavigationTimeout(timeout: number): void;
  setDefaultTimeout(timeout: number): void;
  setExtraHTTPHeaders(headers: Record<string, string>): Promise<void>;
  setRequestGuard(guard: RequestGuard): Promise<void>;
  setUserAgent(userAgent: string): Promise<void>;
  setViewport(viewport: { width: number; height: number }): Promise<void>;
  type(selector: string, text: string): Promise<void>;
  url(): string;
  waitForSelector(selector: string, options?: WaitForSelectorOptions): Promise<void>;
}

/** 요소·좌표의 화면 위치다(CSS px, 뷰포트 기준). */
export interface BrowserBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 정지 캡처 옵션이다. `selector`와 `clip`은 함께 쓰지 않는다. */
export interface BrowserScreenshotOptions {
  /** 페이지 전체를 찍는다. */
  fullPage?: boolean;
  /** 이 영역만 찍는다(문서 좌표). */
  clip?: BrowserBox;
}

/** CDP 스크린캐스트 프레임이다. `timestampMs`는 브라우저가 프레임을 만든 시각(밀리초)이다. */
export interface BrowserScreencastFrame {
  /** JPEG 바이트. */
  data: Buffer;
  timestampMs: number;
}

/** 실행 중인 화면 녹화·프레임 스트림이다. */
export interface BrowserScreencastSession {
  /** 멈추고 남은 프레임을 비운다. 여러 번 불러도 안전하다. */
  stop(): Promise<void>;
}

/**
 * 녹화·시나리오 실행에 필요한 동작을 더한 페이지 계약이다.
 *
 * 🔴 **`CrawlerPage`를 바꾸지 않고 넓힌다.** 크롤러·추출 엔진·테스트의 가짜 페이지가 이 메서드를 구현할
 * 이유가 없다 — 녹화기는 {@link isRecordablePage}로 확인하고 쓴다. 드라이버 원본(`rawPage()`)을 꺼내지 않고
 * 포트에 메서드를 두는 것은 드라이버 격리를 지키기 위함이다.
 */
export interface RecordablePage extends CrawlerPage {
  /** 정지 화면을 PNG로 찍는다. */
  screenshot(options?: BrowserScreenshotOptions): Promise<Uint8Array>;
  /** 요소를 PNG로 찍는다. 요소가 없으면 오류다. */
  screenshotElement(selector: string): Promise<Uint8Array>;
  /** 요소의 뷰포트 기준 위치다. 없거나 보이지 않으면 `null`이다. */
  boundingBox(selector: string): Promise<BrowserBox | null>;
  /** 마우스를 `steps`단계로 나눠 옮긴다(1이면 한 번에). */
  mouseMove(x: number, y: number, options?: { steps?: number }): Promise<void>;
  /** 현재 마우스 위치에서 누르고 뗀다. */
  mouseClick(options?: { delayMs?: number }): Promise<void>;
  /** 마우스 휠로 `deltaY`만큼 굴린다. */
  mouseWheel(deltaY: number): Promise<void>;
  /** 뷰포트와 배율을 정한다. */
  setDeviceMetrics(metrics: { width: number; height: number; deviceScaleFactor: number }): Promise<void>;
  /**
   * 드라이버 내장 녹화(방식 A)로 `path`에 영상을 쓴다. 확장자가 형식을 정한다(`.webm`·`.mp4`·`.gif`).
   * `ffmpegPath`를 주면 그것을 쓴다.
   */
  startScreencastFile(options: { path: string; fps: number; ffmpegPath?: string }): Promise<BrowserScreencastSession>;
  /** CDP 프레임 스트림(방식 B)을 시작한다. 프레임마다 `handler`가 불린다. */
  startFrameStream(
    handler: (frame: BrowserScreencastFrame) => void,
    options?: { quality?: number; everyNthFrame?: number },
  ): Promise<BrowserScreencastSession>;
}

/** 네트워크 수준에서 실패한 요청(연결 거부·차단·취소 등)의 최소 계약이다. */
export interface BrowserFailedRequest {
  url(): string;
  resourceType(): string;
  /** 드라이버가 준 실패 사유(예: `net::ERR_NAME_NOT_RESOLVED`). 없으면 `null`. */
  failureText(): string | null;
}

/**
 * 화면 건강 검사에 필요한 관측·제어를 더한 페이지 계약이다 — 실패한 요청 관측과 캐시 끄기.
 *
 * 🔴 **`CrawlerPage`를 바꾸지 않고 넓힌다** — 가짜 페이지가 구현할 이유가 없다. 쓰는 쪽은 {@link isHealthObservablePage}로 확인한다.
 */
export interface HealthObservablePage extends CrawlerPage {
  onRequestFailed(handler: (request: BrowserFailedRequest) => void): void;
  /**
   * 브라우저 HTTP 캐시를 켜고 끈다. 검사는 처음 방문자가 보는 화면을 봐야 하므로 끈다 — 캐시에서 나온 문서는 응답 이벤트가 없어 상태를 못 읽는다.
   */
  setCacheEnabled(enabled: boolean): Promise<void>;
}

/** 이 페이지가 실패 요청 관측을 지원하는가. */
export const isHealthObservablePage = (page: CrawlerPage): page is HealthObservablePage =>
  typeof (page as Partial<HealthObservablePage>).onRequestFailed === 'function' &&
  typeof (page as Partial<HealthObservablePage>).setCacheEnabled === 'function';

/** 이 페이지가 녹화·시나리오 동작을 지원하는가. */
export const isRecordablePage = (page: CrawlerPage): page is RecordablePage =>
  typeof (page as Partial<RecordablePage>).screenshot === 'function' &&
  typeof (page as Partial<RecordablePage>).startFrameStream === 'function';

/** 크롤러가 사용하는 브라우저 인스턴스의 최소 계약이다. */
export interface CrawlerBrowser {
  close(): Promise<void>;
  newPage(): Promise<CrawlerPage>;
  /**
   * 이 브라우저가 지금 쥔 쿠키(로그인 세션 포함)를 읽는다. 없는 구현은 이 메서드가 없다.
   * 🔴 세션 쿠키(만료 없음)는 브라우저를 닫으면 프로필에 남지 않는다 — 수집 중 받은 로그인 그대로 파일을 받으려면 닫기 전에 읽어야 한다.
   */
  cookies?(): Promise<BrowserCookie[]>;
}

/** 브라우저 쿠키 하나다(받을 주소에 맞는지 거르는 데 필요한 것만). */
export interface BrowserCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
}

/** 브라우저 실행 구현의 최소 계약이다. */
export interface BrowserLauncher {
  launch(options?: BrowserOptions): Promise<CrawlerBrowser>;
}

/** 페이지 이동 완료 조건의 중립 계약이다. */
export type BrowserWaitUntil = 'load' | 'domcontentloaded' | 'networkidle';
