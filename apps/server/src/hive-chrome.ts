/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-21
 */
import { RemoteBrowserLauncher, type BrowserLauncher, type BrowserOptions, type CrawlerBrowser } from '@autocast/browser';

/** 하이브가 빌려 준 Chrome 하나다 — 앱 API `chrome.borrow`의 답. */
export interface BorrowedChrome {
  id: string;
  /** 붙을 DevTools 주소(`ws://…`). */
  wsUrl: string;
  /** 실제로 Chrome이 뜬 PC. */
  worker: string;
  /** `shared`면 그 PC의 로그인 프로필 한 곳을 쥔 Chrome, `temp`면 빈 임시 프로필(로그인 세션 없음). 모르면 undefined. */
  profileMode?: string;
}

/** 하이브 앱 API `workers.list`의 한 줄이다 — Chrome을 빌릴 수 있는 PC. */
export interface HiveWorker {
  id: string;
  name: string;
  main: boolean;
  connected: boolean;
  hasChrome: boolean;
  /** false면 Chrome 유무를 재지 않은 것(서브 워커) — 띄워 봐야 안다. */
  chromeKnown: boolean;
}

/** Chrome 빌리기·돌려주기를 하는 쪽이다. 시험이 바꿔 끼운다. */
export interface HiveChromeTransport {
  /** 빌릴 수 있는 PC 목록(메인 먼저). 옛 하이브라 못 받으면 던진다 — 부르는 쪽이 입력칸으로 물러난다. */
  listWorkers?(): Promise<HiveWorker[]>;
  /** `worker`가 비면 하이브가 메인 PC로 정한다. 못 빌리면 하이브가 준 까닭 그대로 던진다(워커 끊김·Chrome 없음). */
  borrow(worker: string | undefined): Promise<BorrowedChrome>;
  /** 빌린 Chrome을 돌려준다. 실패해도 던지지 않는다(앱이 서 있지 않으면 하이브가 어차피 닫는다). */
  giveBack(id: string): Promise<void>;
}

/** 하이브 앱 API의 `chrome.borrow`·`chrome.return`으로 통신하는 구현이다. `HIVE_APP_API`가 없으면 undefined. */
export function createHiveChromeTransport(env: NodeJS.ProcessEnv = process.env, log: (message: string) => void = (m) => console.error(m)): HiveChromeTransport | undefined {
  const api = env.HIVE_APP_API?.trim();
  if (!api) return undefined;
  const base = api.replace(/\/+$/, '');
  const token = env.HIVE_APP_TOKEN?.trim();
  const post = async (path: string, body: unknown, timeoutMs: number): Promise<Record<string, unknown>> => {
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // 본문이 JSON이 아니면 아래에서 상태 코드로만 말한다.
    }
    if (!response.ok) {
      const reason = typeof parsed.error === 'string' && parsed.error !== '' ? parsed.error : `하이브 앱 API 오류 (HTTP ${response.status})`;
      throw new Error(reason);
    }
    return parsed;
  };
  return {
    async listWorkers() {
      const body = await post('/v1/workers.list', {}, 10_000);
      if (!Array.isArray(body.workers)) throw new Error('하이브가 워커 목록을 주지 않았다');
      return (body.workers as Record<string, unknown>[]).flatMap((w) =>
        typeof w.id === 'string' && typeof w.name === 'string'
          ? [{ id: w.id, name: w.name, main: w.main === true, connected: w.connected === true, hasChrome: w.has_chrome === true, chromeKnown: w.chrome_known === true }]
          : [],
      );
    },
    async borrow(worker) {
      // Chrome을 띄우는 시간(서브 워커는 원격 기동)이 들어 있어 키 읽기보다 넉넉하다.
      const body = await post('/v1/chrome.borrow', { ...(worker === undefined ? {} : { worker }), headless: true }, 60_000);
      const { id, ws_url: wsUrl, worker: where, profile_mode: profileMode } = body;
      if (typeof id !== 'string' || typeof wsUrl !== 'string' || id === '' || wsUrl === '') throw new Error('하이브가 Chrome 주소를 주지 않았다');
      return { id, wsUrl, worker: typeof where === 'string' ? where : (worker ?? ''), ...(typeof profileMode === 'string' ? { profileMode } : {}) };
    },
    async giveBack(id) {
      try {
        await post('/v1/chrome.return', { id }, 10_000);
      } catch (error) {
        log(`Chrome 돌려주기 실패: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
  };
}

/**
 * 하이브에서 고른 PC의 Chrome을 빌려 붙는 launcher다 — 띄울 때마다 빌리고, 닫을 때 연결을 끊고 돌려준다.
 * 🔴 `userDataDir` 같은 기동 옵션은 그 PC의 것이라 쓰지 않는다(하이브가 띄울 때 정한다). 몰래 메인으로 옮기지도 않는다 — 못 빌리면 그 까닭으로 실패한다.
 */
export class HiveChromeLauncher implements BrowserLauncher {
  constructor(
    private readonly transport: HiveChromeTransport,
    private readonly worker: string | undefined,
    /** 시험이 바꿔 끼운다. 기본은 빌린 주소에 `puppeteer.connect`로 붙는 launcher. */
    private readonly remote: (wsUrl: string) => BrowserLauncher = (wsUrl) => new RemoteBrowserLauncher(wsUrl),
    /** 로그인 세션이 필요한 수집이면 true — 빈 임시 프로필(`temp`)로 뜬 Chrome이면 조용히 로그인 화면을 만나지 않고 여기서 실패한다. */
    private readonly needsLogin = false,
  ) {}

  async launch(options?: BrowserOptions): Promise<CrawlerBrowser> {
    const borrowed = await this.transport.borrow(this.worker);
    if (this.needsLogin && borrowed.profileMode === 'temp') {
      await this.transport.giveBack(borrowed.id);
      throw new Error(`워커 ${borrowed.worker}의 로그인 프로필을 다른 Chrome이 쥐고 있어 빈 임시 프로필로 떴다 — 로그인이 필요한 수집은 할 수 없다`);
    }
    let browser: CrawlerBrowser;
    try {
      browser = await this.remote(borrowed.wsUrl).launch(options);
    } catch (error) {
      await this.transport.giveBack(borrowed.id);
      throw error;
    }
    return {
      newPage: () => browser.newPage(),
      close: async () => {
        try {
          await browser.close();
        } finally {
          await this.transport.giveBack(borrowed.id);
        }
      },
      ...(browser.cookies === undefined ? {} : { cookies: () => browser.cookies!() }),
    };
  }
}
