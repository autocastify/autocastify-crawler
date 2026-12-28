/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-09
 */
import { gotoPage } from './browser.js';
import type { CrawlerPage } from './browser-port.js';
import type { CollectionConfig, LoginSpec, WebCrawlerSpec } from '../types/web-crawler.type.js';

/** 로그인 키 두 개의 이름이다. 값이 아니라 이름만 설정에 적는다. */
export interface LoginKeyNames {
  usernameKey: string;
  passwordKey: string;
}

/** 로그인 키를 꺼낸 결과다. */
export type LoginCredentials =
  | { status: 'ok'; username: string; password: string; fingerprint: string }
  | { status: 'missing'; missing: string[] }
  /** 이 키 값은 앞서 로그인에 실패했다 — 값이 바뀔 때까지 다시 넣지 않는다. */
  | { status: 'rejected' };

/**
 * 로그인 키를 내주는 쪽이다 — 크롤러 코어는 키가 어디서 오는지 모른다(쓰는 앱이 자기 키 저장소로 꽂는다).
 * 🔴 `fingerprint`는 값을 되돌릴 수 없는 표식이다. 실패를 알릴 때 이것만 돌려준다.
 * `context.host`는 페이지 호스트이고, 기본 포트가 아니면 `:포트`가 붙는다(소문자 — `URL.host`).
 */
export interface LoginKeyProvider {
  credentials(keys: LoginKeyNames, context: { host: string; title: string }): Promise<LoginCredentials>;
  reportFailure(fingerprint: string): void | Promise<void>;
  /**
   * 요청 머리에 적은 `{{key:이름}}`의 값을 내준다(공식 API 키). 없으면 사람에게 청하고 `missing`을 돌려준다.
   * 🔴 값은 요청 머리로만 나간다 — 로그·결과·오류에 싣지 않는다.
   */
  secrets?(names: string[], context: { host: string; title: string }): Promise<SecretValues>;
}

/** API 키 값을 꺼낸 결과다. */
export type SecretValues = { status: 'ok'; values: Record<string, string> } | { status: 'missing'; missing: string[] };

/** 요청 머리의 키가 없다. 🔴 값은 없고 이름만 있다. */
export class ApiKeyMissingError extends Error {
  override readonly name = 'ApiKeyMissingError';
  readonly code = 'KEY_MISSING';
  constructor(readonly missing: string[]) {
    super(`key_missing: 키 관리에 키가 없다 — ${missing.join(', ')}`);
  }
}

/** 로그인이 필요한데 키가 없다. 🔴 값은 없고 이름만 있다. */
export class LoginKeyMissingError extends Error {
  override readonly name = 'LoginKeyMissingError';
  readonly code = 'LOGIN_KEY_MISSING';
  constructor(readonly missing: string[]) {
    super(`로그인이 필요하다 — 로그인 키 없음: ${missing.join(', ')}`);
  }
}

/** 로그인을 시도했지만 로그인 화면에서 벗어나지 못했거나, 앞서 실패한 키라 넣지 않았다. */
export class LoginFailedError extends Error {
  override readonly name = 'LoginFailedError';
  readonly code = 'LOGIN_FAILED';
  constructor(detail: string) {
    super(`로그인이 필요하다 — 로그인 실패: ${detail}`);
  }
}

/** 로그인 화면 판정이 잠깐(이 시간) 유지될 때만 로그인 화면으로 친다. */
export const LOGIN_SETTLE_MS = 400;
/** 로그인 단추를 누른 뒤 로그인 화면을 벗어나길 기다리는 시간의 상한이다(설정 `timeout`이 더 짧으면 그만큼). */
export const LOGIN_WAIT_MS = 15_000;
/** 한 수집에서 풀어 주는 로그인 화면 수 상한이다(SSO 호스트를 거치는 경우를 위해 1보다 크다). */
export const MAX_LOGIN_STEPS = 3;
/** `afterLogin` 규칙 하나를 한 시도에 누르는 횟수 상한이다. */
export const AFTER_LOGIN_MAX_CLICKS = 3;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type DomView = {
  document?: {
    querySelector(selector: string): unknown;
    querySelectorAll(selector: string): ArrayLike<unknown>;
  };
  getComputedStyle?: (element: unknown) => { visibility: string; display: string };
};

/** 그 선택자의 요소가 하나라도 화면에 보이는가. 선택자가 틀렸으면 `false`. */
async function isVisible(page: CrawlerPage, selector: string): Promise<boolean> {
  try {
    return await page.evaluate((sel: string) => {
      const view = globalThis as unknown as DomView;
      const nodes = Array.from(view.document?.querySelectorAll(sel) ?? []) as { getBoundingClientRect(): { width: number; height: number } }[];
      return nodes.some((node) => {
        const box = node.getBoundingClientRect();
        const style = view.getComputedStyle?.(node);
        return box.width > 0 && box.height > 0 && style?.visibility !== 'hidden' && style?.display !== 'none';
      });
    }, selector);
  } catch {
    return false;
  }
}

async function exists(page: CrawlerPage, selector: string): Promise<boolean> {
  try {
    return await page.evaluate((sel: string) => (globalThis as unknown as DomView).document?.querySelector(sel) != null, selector);
  } catch {
    return false;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** 키를 내줄 곳을 가르는 값이다 — 기본 포트가 아니면 포트까지 든다. */
function keyHostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return '';
  }
}

/** `host`가 `base`이거나 그 하위 도메인인가. */
function sameSite(host: string, base: string): boolean {
  return host !== '' && base !== '' && (host === base || host.endsWith(`.${base}`));
}

/** 이 설정이 로그인을 알아채고 풀 수 있는가 — 풀 로그인 칸(`login`·`hostLogins`)이 있을 때만 켠다. */
export function hasLoginConfig(spec: Pick<WebCrawlerSpec, 'login' | 'hostLogins'>): boolean {
  return spec.login !== undefined || Object.keys(spec.hostLogins ?? {}).length > 0;
}

/** 지금 호스트에서 쓸 로그인 단계다. `hostLogins`가 우선이고, 설정 주소와 같은 호스트일 때만 `login`. */
export function loginSpecFor(spec: Pick<WebCrawlerSpec, 'login' | 'hostLogins'>, host: string, requestedUrl: string): LoginSpec | undefined {
  for (const [name, login] of Object.entries(spec.hostLogins ?? {})) if (sameSite(host, name.toLowerCase())) return login;
  // 🔴 키는 설정 주소의 호스트 또는 `hostLogins`에 적은 호스트에만 채운다 — 리다이렉트로 닿은 낯선 호스트에는 `login`으로 폴백하지 않는다.
  return sameSite(host, hostOf(requestedUrl)) ? spec.login : undefined;
}

/**
 * 로그인 화면인지 가른다(한 번 본 순간의 판정). 까닭을 돌려주고 아니면 `undefined`.
 *  ① `loginUrlPattern`에 주소가 맞음 ② 허용 호스트(설정 주소의 호스트)를 벗어남 ③ `loginTarget`이 보임
 *  ④ 찾던 수집 선택자가 없는데 비밀번호 칸이 보임
 */
export async function detectLoginScreen(page: CrawlerPage, spec: WebCrawlerSpec, requestedUrl: string, collection: Pick<CollectionConfig, 'selector'>): Promise<string | undefined> {
  const url = page.url();
  if (url === '' || url.startsWith('about:') || url.startsWith('chrome-error:')) return undefined;
  if (spec.loginUrlPattern !== undefined) {
    try {
      if (new RegExp(spec.loginUrlPattern).test(url)) return 'loginUrlPattern';
    } catch {
      // 틀린 패턴은 이 판정만 건너뛴다.
    }
  }
  const host = hostOf(url);
  if (host !== '' && !sameSite(host, hostOf(requestedUrl))) return 'outsideHost';
  if (spec.loginTarget !== undefined && (await isVisible(page, spec.loginTarget))) return 'loginTarget';
  if (!(await exists(page, collection.selector)) && (await isVisible(page, 'input[type="password"]'))) return 'passwordField';
  return undefined;
}

/** 로그인 화면 판정이 {@link LOGIN_SETTLE_MS} 뒤에도 유지될 때만 인정한다. */
async function detectSettled(page: CrawlerPage, spec: WebCrawlerSpec, requestedUrl: string, collection: Pick<CollectionConfig, 'selector'>): Promise<string | undefined> {
  const first = await detectLoginScreen(page, spec, requestedUrl, collection);
  if (first === undefined) return undefined;
  await delay(LOGIN_SETTLE_MS);
  return (await detectLoginScreen(page, spec, requestedUrl, collection)) === undefined ? undefined : first;
}

async function fill(page: CrawlerPage, selector: string, text: string): Promise<void> {
  await page.waitForSelector(selector, { visible: true });
  // 이미 들어 있는 값을 지운 뒤 넣는다(type은 덧붙인다).
  await page.evaluate((sel: string) => {
    const el = (globalThis as unknown as DomView).document?.querySelector(sel) as { value?: string } | null;
    if (el && 'value' in el) el.value = '';
  }, selector);
  await page.type(selector, text);
}

async function runAfterLogin(page: CrawlerPage, login: LoginSpec): Promise<void> {
  for (const rule of login.afterLogin ?? []) {
    for (let i = 0; i < AFTER_LOGIN_MAX_CLICKS; i += 1) {
      if (rule.when !== undefined && !(await isVisible(page, rule.when))) break;
      if (!(await isVisible(page, rule.click))) break;
      await page.click(rule.click);
      await delay(300);
    }
  }
}

/**
 * 페이지가 로그인 화면이면 키로 로그인해 벗어난다. 로그인 화면이 아니면 아무것도 안 한다.
 *
 * 🔴 키가 없으면 {@link LoginKeyMissingError}, 앞서 실패한 키이거나 시도 뒤에도 로그인 화면이면 {@link LoginFailedError}다 — **기다리지 않고 실패한다.**
 * 🔴 한 번 실패한 키는 값이 바뀔 때까지 다시 넣지 않는다(예약 수집이 같은 틀린 비밀번호로 계정을 잠그지 않게). 키 값은 어디에도 남기지 않는다.
 */
export async function ensureLoggedIn(options: { page: CrawlerPage; spec: WebCrawlerSpec; requestedUrl: string; collection: Pick<CollectionConfig, 'selector'>; keys: LoginKeyProvider | undefined; timeout?: number }): Promise<void> {
  const { page, spec, requestedUrl, collection, keys } = options;
  if (!hasLoginConfig(spec) || keys === undefined) return;
  for (let step = 0; step <= MAX_LOGIN_STEPS; step += 1) {
    const reason = await detectSettled(page, spec, requestedUrl, collection);
    if (reason === undefined) return;
    if (step === MAX_LOGIN_STEPS) throw new LoginFailedError(`로그인 화면을 ${MAX_LOGIN_STEPS}번 거치고도 벗어나지 못했다`);
    const host = hostOf(page.url());
    const login = loginSpecFor(spec, host, requestedUrl);
    if (login === undefined) throw new LoginFailedError(`${host || '이 주소'}는 설정 주소의 호스트도 hostLogins에 적은 호스트도 아니라 키를 채우지 않았다`);
    const keyHost = keyHostOf(page.url());
    const credentials = await keys.credentials({ usernameKey: login.usernameKey, passwordKey: login.passwordKey }, { host: keyHost, title: spec.title });
    if (credentials.status === 'missing') throw new LoginKeyMissingError(credentials.missing);
    if (credentials.status === 'rejected') throw new LoginFailedError('앞서 실패한 키라 다시 넣지 않았다 — 키 값을 고친 뒤 다시 한다');
    // 🔴 키를 받아 오는 사이 다른 호스트나 포트로 넘어갔으면 채우지 않는다 — 승인한 호스트에서만 값을 넣는다.
    const assertSameHost = (): void => {
      if (keyHostOf(page.url()) !== keyHost) throw new LoginFailedError(`${keyHost}에서 키를 받은 사이 다른 호스트로 넘어가 채우지 않았다`);
    };
    assertSameHost();
    await fill(page, login.usernameSelector, credentials.username);
    assertSameHost();
    await fill(page, login.passwordSelector, credentials.password);
    assertSameHost();
    await page.waitForSelector(login.submitSelector, { visible: true });
    assertSameHost();
    await page.click(login.submitSelector);
    // 로그인 화면을 벗어날 때까지 기다린다. 못 벗어나면 이 키는 틀린 것으로 본다.
    const deadline = Date.now() + Math.min(LOGIN_WAIT_MS, options.timeout ?? LOGIN_WAIT_MS);
    let left = false;
    while (Date.now() < deadline) {
      await delay(300);
      if ((await detectLoginScreen(page, spec, requestedUrl, collection)) === undefined) {
        left = true;
        break;
      }
    }
    if (!left) {
      await keys.reportFailure(credentials.fingerprint);
      throw new LoginFailedError('로그인 단추를 눌렀지만 로그인 화면을 벗어나지 못했다 — 키 값이 틀렸을 수 있다');
    }
    await runAfterLogin(page, login);
    // 원래 가려던 주소가 아니면 다시 간다 — 다음 판에서 로그인 화면이 또 뜨는지 본다.
    if (page.url() !== requestedUrl) await gotoPage({ page, url: requestedUrl, ...(options.timeout === undefined ? {} : { timeout: options.timeout }) });
  }
}
