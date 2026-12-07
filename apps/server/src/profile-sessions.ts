/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { hostOf, type BrowserLauncher, type CrawlerBrowser, type CrawlerPage, type SecretResolver } from '@autocast/browser';
import { isSafeCrawlUrl, PuppeteerBrowserLauncher } from '@autocast/web-crawler';
import { InputError } from './errors.js';
import { resolveProfileDir } from './data-dir.js';

/** 프로필을 열어 두고 안 쓰면 스스로 닫는 기본 시간(분). 근거: 로그인 한 번을 AI가 몇 걸음으로 하는 데는 몇 분이면 되고, 사람이 캡차·인증을 풀어 주는 시간을 넉넉히 줘도 Chrome 하나가 메모리 300~500MB를 쥐므로 오래 두지 않는다. */
export const DEFAULT_PROFILE_IDLE_MINUTES = 10;

/** `read`가 돌려주는 보이는 글의 상한(글자). 작게 — 더 보려면 selector를 좁혀 다시 읽는다. */
const READ_TEXT_MAX = 1500;
/** `read`가 돌려주는 조작 가능한 요소의 상한(개). */
const READ_ELEMENTS_MAX = 30;

const PROFILE_NAME = /^[\w][\w.-]{0,63}$/;

/** `profile_act`의 입력이다. 비밀 값은 값이 아니라 `{key}`(비밀 이름)로 받는다. */
export type ProfileAct =
  | { act: 'click'; selector?: string; text?: string }
  | { act: 'type'; selector: string; text: string | { key: string } }
  | { act: 'key'; key: string }
  | { act: 'goto'; url: string }
  | { act: 'read'; selector?: string };

interface Session {
  id: string;
  profile: string;
  browser: CrawlerBrowser;
  page: CrawlerPage;
  release: () => void;
  timer: NodeJS.Timeout | undefined;
}

export interface ProfileSessionsOptions {
  dataDir: string;
  resolver: SecretResolver;
  env: NodeJS.ProcessEnv;
  /** 같은 프로필을 수집이 쥐고 있으면 `undefined`, 아니면 놓는 함수를 돌려준다(수집 큐와 같은 잠금). */
  acquireProfile: (profile: string) => (() => void) | undefined;
  launcher?: BrowserLauncher;
  /** 안 쓰면 스스로 닫는 시간(밀리초). */
  idleMs?: number;
  log?: (message: string) => void;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `CRAWLER_PROFILE_IDLE_MINUTES` 값을 밀리초로 읽는다 — 양수만 받고 아니면 기본값이다. */
export function parseProfileIdleMs(raw: string | undefined): number {
  const minutes = Number(raw);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_PROFILE_IDLE_MINUTES) * 60_000;
}

/**
 * 로그인 프로필을 열어 둔 브라우저 세션이다 — AI가 `profile_act`로 로그인을 한 걸음씩 풀고 닫으면, 같은 프로필로 도는 수집이 그 로그인을 이어 쓴다.
 *
 * 🔴 프로필은 **이름으로만** 받아 `데이터 폴더/profiles/<이름>`으로 푼다. 경로 문자가 있으면 거절한다.
 * 🔴 수집이 그 프로필을 쓰는 중이면 열지 못하고(`app_busy`), 열려 있는 동안 그 프로필의 수집은 닫을 때까지 기다린다(같은 잠금).
 * 🔴 비밀 값은 비밀 해석기로 풀어 입력에만 쓴다 — 출력·로그·오류 문구에 남기지 않는다.
 * 🔴 로그인이 남는 것은 **만료가 있는 쿠키**(로그인 유지)뿐이다 — 세션 쿠키는 브라우저를 닫으면 프로필에 남지 않는다.
 */
export class ProfileSessions {
  private readonly sessions = new Map<string, Session>();
  private readonly launcher: BrowserLauncher;
  private readonly idleMs: number;

  constructor(private readonly options: ProfileSessionsOptions) {
    this.launcher = options.launcher ?? new PuppeteerBrowserLauncher();
    this.idleMs = options.idleMs ?? parseProfileIdleMs(options.env.CRAWLER_PROFILE_IDLE_MINUTES);
  }

  /** 열려 있는 세션 수(시험·진단용). */
  get size(): number {
    return this.sessions.size;
  }

  async open(input: { profile: string; url?: string; headed?: boolean }): Promise<{ profile_session_id: string; profile: string; url: string; title: string; idle_close_minutes: number }> {
    const profile = input.profile;
    if (!PROFILE_NAME.test(profile)) throw new InputError('프로필은 이름으로만 준다(영문·숫자·_.-, 1~64자, 경로 문자 불가)', 'invalid_config', '데이터 폴더 아래 profiles/<이름>으로 풀린다');
    if (input.url !== undefined) await this.assertUrl(input.url);
    const release = this.options.acquireProfile(profile);
    if (release === undefined) throw new InputError(`프로필 ${profile}을(를) 수집이나 다른 세션이 쓰는 중이다`, 'app_busy', '그 수집이 끝나거나 profile_close 한 뒤 다시 연다');
    let browser: CrawlerBrowser | undefined;
    try {
      const userDataDir = resolveProfileDir(this.options.dataDir, profile);
      mkdirSync(userDataDir, { recursive: true });
      const headed = input.headed === true;
      browser = await this.launcher.launch({ userDataDir, headless: !headed, ...(headed ? { requireWindow: true } : {}) });
      const page = await browser.newPage();
      const session: Session = { id: randomUUID(), profile, browser, page, release, timer: undefined };
      this.sessions.set(session.id, session);
      this.touch(session);
      if (input.url !== undefined) await this.go(page, input.url);
      return { profile_session_id: session.id, profile, ...(await this.snapshot(page)), idle_close_minutes: this.idleMs / 60_000 };
    } catch (error) {
      // 반쯤 열린 세션을 남기지 않는다.
      for (const [id, s] of this.sessions) if (s.browser === browser) this.sessions.delete(id);
      await browser?.close().catch(() => undefined);
      release();
      if (error instanceof InputError) throw error;
      throw new InputError(`프로필 브라우저를 열지 못했다: ${error instanceof Error ? error.message : String(error)}`, 'invalid_config', headedHint(input.headed));
    }
  }

  async act(sessionId: string, act: ProfileAct): Promise<Record<string, unknown>> {
    const session = this.get(sessionId);
    this.touch(session);
    const { page } = session;
    try {
      switch (act.act) {
        case 'click': {
          if (act.text !== undefined) await page.clickByText(act.selector ?? 'body', act.text);
          else if (act.selector !== undefined) await page.click(act.selector);
          else throw new InputError('click에는 selector나 text가 필요하다');
          await this.settle(page);
          return { act: 'click', ...(await this.snapshot(page)) };
        }
        case 'type': {
          const secret = typeof act.text === 'object';
          const value = secret ? await this.resolveSecret((act.text as { key: string }).key, page) : (act.text as string);
          await page.type(act.selector, value);
          // 🔴 입력한 값은 돌려주지 않는다 — 비밀이면 값 자리에 「비밀」만, 아니면 글자 수만 적는다.
          return { act: 'type', typed: secret ? { secret: (act.text as { key: string }).key } : { chars: value.length }, ...(await this.snapshot(page)) };
        }
        case 'key': {
          await page.press(act.key);
          await this.settle(page);
          return { act: 'key', ...(await this.snapshot(page)) };
        }
        case 'goto': {
          await this.assertUrl(act.url);
          await this.go(page, act.url);
          return { act: 'goto', ...(await this.snapshot(page)) };
        }
        case 'read':
          return { act: 'read', ...(await this.read(page, act.selector)) };
      }
    } catch (error) {
      if (error instanceof InputError) throw error;
      throw new InputError(`동작에 실패했다(${act.act}): ${scrub(error)}`, 'invalid_config', '요소 선택자를 read로 다시 확인한다');
    }
  }

  async close(sessionId: string): Promise<{ profile: string; closed: true }> {
    const session = this.get(sessionId);
    await this.shutdown(session);
    return { profile: session.profile, closed: true };
  }

  /** 열린 세션을 모두 닫는다(서버 종료용). */
  async closeAll(): Promise<void> {
    await Promise.all([...this.sessions.values()].map((s) => this.shutdown(s)));
  }

  private get(id: string): Session {
    const session = this.sessions.get(id);
    if (session === undefined) throw new InputError(`열린 프로필 세션이 없다: ${id}`, 'not_found', '오래 안 쓰면 스스로 닫힌다 — profile_open으로 다시 연다');
    return session;
  }

  private touch(session: Session): void {
    if (session.timer !== undefined) clearTimeout(session.timer);
    session.timer = setTimeout(() => {
      this.options.log?.(`프로필 세션 ${session.profile}이(가) 안 쓰여 스스로 닫는다`);
      void this.shutdown(session);
    }, this.idleMs);
    session.timer.unref();
  }

  private async shutdown(session: Session): Promise<void> {
    if (!this.sessions.delete(session.id)) return;
    if (session.timer !== undefined) clearTimeout(session.timer);
    try {
      await session.browser.close();
    } finally {
      session.release();
    }
  }

  private async assertUrl(url: string): Promise<void> {
    if (!(await isSafeCrawlUrl(url, this.options.env))) throw new InputError('열 수 없는 주소다(http·https 공개 주소만)', 'invalid_config', '사설·로컬 주소는 막혀 있다');
  }

  private async go(page: CrawlerPage, url: string): Promise<void> {
    await page.goto(url, { timeout: 30_000, waitUntil: 'domcontentloaded' });
    await this.settle(page);
  }

  private async resolveSecret(name: string, page: CrawlerPage): Promise<string> {
    try {
      return await this.options.resolver.resolve(name, { kind: 'domain', host: hostOf(page.url()) });
    } catch (error) {
      // SecretError 문구는 이름만 담는다 — 값은 어디에도 없다.
      throw new InputError(error instanceof Error ? error.message : '비밀을 풀지 못했다', 'invalid_config', '비밀 이름은 CRAWLER_SECRET_으로 시작하는 환경 변수다');
    }
  }

  /** 클릭·키 입력 뒤 이동이 끝나길 잠깐 기다린다(이동 중 실행 맥락이 사라지면 다시 본다). */
  private async settle(page: CrawlerPage): Promise<void> {
    await sleep(300);
    for (let i = 0; i < 25; i += 1) {
      try {
        if ((await page.evaluate(() => document.readyState)) === 'complete') return;
      } catch {
        // 이동 중이라 맥락이 사라졌다 — 다시 본다.
      }
      await sleep(200);
    }
  }

  private async snapshot(page: CrawlerPage): Promise<{ url: string; title: string }> {
    const title = await page.evaluate(() => document.title).catch(() => '');
    return { url: page.url(), title };
  }

  /** 지금 화면의 제목·주소·보이는 글·조작할 수 있는 요소를 작게 돌려준다. 입력 칸의 값은 읽지 않는다. */
  private async read(page: CrawlerPage, selector?: string): Promise<Record<string, unknown>> {
    const view = await page.evaluate(
      (scope: string | null, textMax: number, elementsMax: number) => {
        const root = (scope === null ? document.body : document.querySelector(scope)) as HTMLElement | null;
        if (root === null) return { missing: true as const };
        const visible = (el: Element): boolean => {
          const r = (el as HTMLElement).getBoundingClientRect();
          const s = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
        };
        const elements = Array.from(root.querySelectorAll('a[href],button,input,select,textarea,[role=button]'))
          .filter(visible)
          .slice(0, elementsMax)
          .map((el) => {
            const input = el as HTMLInputElement;
            const hint = el.id ? `#${el.id}` : input.name ? `${el.tagName.toLowerCase()}[name="${input.name}"]` : el.tagName.toLowerCase();
            return {
              selector: hint,
              tag: el.tagName.toLowerCase(),
              ...(input.type ? { type: input.type } : {}),
              ...(input.placeholder ? { placeholder: input.placeholder } : {}),
              text: (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60),
            };
          });
        const text = (root.innerText ?? '').replace(/\s+/g, ' ').trim();
        return { missing: false as const, text: text.slice(0, textMax), textLength: text.length, elements };
      },
      selector ?? null,
      READ_TEXT_MAX,
      READ_ELEMENTS_MAX,
    );
    if (view.missing) throw new InputError(`요소를 못 찾았다: ${selector}`, 'not_found', 'selector를 빼고 화면 전체를 읽어 본다');
    return { ...(await this.snapshot(page)), text: view.text, text_truncated: view.textLength > READ_TEXT_MAX, elements: view.elements };
  }
}

const headedHint = (headed: boolean | undefined) => (headed === true ? '창을 띄울 표시 장치가 없으면 headed 없이 연다' : 'Chrome이 깔려 있는지 확인한다');

/** 오류 문구에서 입력값이 새지 않게 줄인다 — 줄바꿈 뒤 호출 스택은 버린다. */
function scrub(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0]!.slice(0, 200);
}
