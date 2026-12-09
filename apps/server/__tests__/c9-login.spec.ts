/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-09
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  executeWebCrawler,
  LoginFailedError,
  LoginKeyMissingError,
  type LoginCredentials,
  type LoginKeyProvider,
  type WebCrawlerConfig,
} from '@autocast/web-crawler';
import { classifyFailure } from '../src/failure.js';
import { HiveLoginKeys, LOGIN_FAILURES_FILE, type HiveKeysTransport } from '../src/hive-keys.js';
import { SITE_PASS, SITE_USER, startLoginSite } from './helpers/login-site.js';

const LOGIN = {
  usernameSelector: '#u',
  passwordSelector: '#p',
  submitSelector: '#go',
  usernameKey: 'LOGIN_127_0_0_1_USER',
  passwordKey: 'LOGIN_127_0_0_1_PASS',
};

const config = (url: string, extra: Partial<WebCrawlerConfig> = {}): WebCrawlerConfig => ({
  title: '회원 상품',
  url,
  timeout: 4_000,
  maxConcurrency: 1,
  login: LOGIN,
  collectionConfigs: [
    {
      selector: 'li.item',
      contentType: 'CONTENT',
      dataName: '상품',
      dataKey: 'products',
      extractionSpecs: [{ selector: 'a.name', contentType: 'TEXT', dataName: '이름', dataType: 'STRING', dataKey: 'name' }],
    },
  ],
  ...extra,
});

/** 부른 횟수와 실패 보고를 기록하는 가짜 공급자다. */
function fakeKeys(result: LoginCredentials) {
  const calls: { host: string }[] = [];
  const failures: string[] = [];
  const provider: LoginKeyProvider = {
    async credentials(_keys, context) {
      calls.push({ host: context.host });
      return result;
    },
    reportFailure: (fingerprint) => void failures.push(fingerprint),
  };
  return { provider, calls, failures };
}

const good: LoginCredentials = { status: 'ok', username: SITE_USER, password: SITE_PASS, fingerprint: 'good' };
const bad: LoginCredentials = { status: 'ok', username: SITE_USER, password: 'wrong-pass-0001', fingerprint: 'bad' };

describe('C9 웹수집기 자동 로그인 (시험 사이트·실제 Chrome)', () => {
  let site: Awaited<ReturnType<typeof startLoginSite>>;
  const dirs: string[] = [];
  const tmp = () => {
    const dir = mkdtempSync(join(tmpdir(), 'c9-'));
    dirs.push(dir);
    return dir;
  };

  beforeAll(async () => {
    site = await startLoginSite();
  });
  afterAll(async () => {
    await site.close();
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  describe('로그인 화면 판정 넷', () => {
    const cases: [string, string, Partial<WebCrawlerConfig>][] = [
      ['주소 패턴', '/members', { loginUrlPattern: 'signin' }],
      ['허용 호스트 이탈(hostLogins에 적은 호스트)', '/away', { hostLogins: { localhost: LOGIN } }],
      ['loginTarget이 보임', '/target', { loginTarget: '#loginbox' }],
      ['찾던 대상이 없고 비밀번호 칸이 보임', '/gate', {}],
    ];
    it.each(cases)('%s → 로그인 화면으로 잡혀 키를 청한다', async (_name, path, extra) => {
      const keys = fakeKeys({ status: 'missing', missing: [LOGIN.usernameKey, LOGIN.passwordKey] });
      const error = await executeWebCrawler({ config: config(`${site.url}${path}`, extra), loginKeys: keys.provider, browserOptions: { userDataDir: join(tmp(), 'p') } }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(LoginKeyMissingError);
      expect(keys.calls).toHaveLength(1);
      expect(classifyFailure(error)).toBe('login_required');
    }, 60_000);

    it('🔴 리다이렉트로 닿은 낯선 호스트에는 키를 채우지 않는다(hostLogins에 없으면 공급자도 부르지 않는다)', async () => {
      const keys = fakeKeys(good);
      const error = await executeWebCrawler({ config: config(`${site.url}/away`), loginKeys: keys.provider, browserOptions: { userDataDir: join(tmp(), 'p') } }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(LoginFailedError);
      expect(keys.calls).toHaveLength(0);
    }, 60_000);

    it('login 칸이 없으면 로그인을 풀려 하지 않는다(기존 동작 그대로)', async () => {
      const keys = fakeKeys(good);
      const plain = config(`${site.url}/gate`);
      delete plain.login;
      await expect(executeWebCrawler({ config: plain, loginKeys: keys.provider, browserOptions: { userDataDir: join(tmp(), 'p') } })).rejects.toThrow();
      expect(keys.calls).toHaveLength(0);
    }, 60_000);
  });

  it('키로 로그인되면 수집이 이어지고, 다음 수집은 같은 프로필 쿠키로 로그인 화면 없이 지난다', async () => {
    const profile = join(tmp(), 'profile');
    const first = fakeKeys(good);
    const before = site.posts();
    const results = await executeWebCrawler({ config: config(`${site.url}/members`, { loginUrlPattern: 'signin' }), loginKeys: first.provider, browserOptions: { userDataDir: profile } });
    expect(results[0]!.extractions).toHaveLength(1);
    expect(first.calls).toHaveLength(1);
    expect(site.posts()).toBe(before + 1);

    const second = fakeKeys(good);
    const again = await executeWebCrawler({ config: config(`${site.url}/members`, { loginUrlPattern: 'signin' }), loginKeys: second.provider, browserOptions: { userDataDir: profile } });
    expect(again[0]!.extractions).toHaveLength(1);
    expect(second.calls).toHaveLength(0);
    expect(site.posts()).toBe(before + 1);
  }, 90_000);

  it('같은 주소에서 폼이 뜨는 사이트도 로그인 뒤 원래 주소로 돌아와 수집한다', async () => {
    const keys = fakeKeys(good);
    const results = await executeWebCrawler({ config: config(`${site.url}/gate`), loginKeys: keys.provider, browserOptions: { userDataDir: join(tmp(), 'p') } });
    expect(results[0]!.extractions).toHaveLength(1);
  }, 60_000);

  it('afterLogin 규칙은 보이는 단추만 누른다', async () => {
    const keys = fakeKeys(good);
    const results = await executeWebCrawler({
      config: config(`${site.url}/members`, { loginUrlPattern: 'signin', login: { ...LOGIN, afterLogin: [{ when: '#never', click: '#never-click' }] } }),
      loginKeys: keys.provider,
      browserOptions: { userDataDir: join(tmp(), 'p') },
    });
    expect(results[0]!.extractions).toHaveLength(1);
  }, 60_000);

  describe('틀린 키', () => {
    it('한 번만 넣고 멈추며 실패를 보고한다', async () => {
      const keys = fakeKeys(bad);
      const before = site.posts();
      const error = await executeWebCrawler({ config: config(`${site.url}/members`, { loginUrlPattern: 'signin' }), loginKeys: keys.provider, browserOptions: { userDataDir: join(tmp(), 'p') } }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(LoginFailedError);
      expect(keys.calls).toHaveLength(1);
      expect(keys.failures).toEqual(['bad']);
      expect(site.posts()).toBe(before + 1);
    }, 60_000);

    it('실제 공급자는 같은 값이면 다시 넣지 않고 값이 바뀌면 다시 넣는다 — 표식 파일에 값이 없다', async () => {
      const dataDir = tmp();
      let password = 'wrong-pass-0002';
      const requests: { names: string[]; reason: string }[] = [];
      const transport: HiveKeysTransport = {
        read: async (names) => ({ values: Object.fromEntries(names.map((n) => [n, n.endsWith('USER') ? SITE_USER : password])), missing: [] }),
        request: async (names, reason) => void requests.push({ names, reason }),
      };
      const keys = new HiveLoginKeys(dataDir, transport);
      const run = () => executeWebCrawler({ config: config(`${site.url}/members`, { loginUrlPattern: 'signin' }), loginKeys: keys, browserOptions: { userDataDir: join(tmp(), 'p') } });

      const before = site.posts();
      await expect(run()).rejects.toBeInstanceOf(LoginFailedError);
      await expect(run()).rejects.toThrow('앞서 실패한 키');
      expect(site.posts()).toBe(before + 1);

      const file = readFileSync(join(dataDir, LOGIN_FAILURES_FILE), 'utf8');
      expect(file).not.toContain('wrong-pass-0002');
      expect(file).not.toContain(SITE_USER);

      password = SITE_PASS;
      const results = await run();
      expect(results[0]!.extractions).toHaveLength(1);
      expect(site.posts()).toBe(before + 2);
      expect(requests).toHaveLength(0);
    }, 120_000);
  });

  describe('키 없음', () => {
    it('keys.request는 한 번만 청하고(시간 안에는 다시 청하지 않는다) 까닭 있는 실패로 끝난다 — 값이 없다', async () => {
      const requests: { names: string[]; reason: string }[] = [];
      const transport: HiveKeysTransport = { read: async (names) => ({ values: {}, missing: names }), request: async (names, reason) => void requests.push({ names, reason }) };
      const keys = new HiveLoginKeys(tmp(), transport);
      const run = () => executeWebCrawler({ config: config(`${site.url}/gate`), loginKeys: keys, browserOptions: { userDataDir: join(tmp(), 'p') } });

      const first = await run().catch((e: unknown) => e);
      const second = await run().catch((e: unknown) => e);
      expect(first).toBeInstanceOf(LoginKeyMissingError);
      expect(second).toBeInstanceOf(LoginKeyMissingError);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.names).toEqual([LOGIN.usernameKey, LOGIN.passwordKey]);
      expect(classifyFailure(first)).toBe('login_required');
      const text = JSON.stringify([requests, String((first as Error).message)]);
      expect(text).not.toContain(SITE_PASS);
    }, 90_000);

    it('하이브 밖(읽을 곳이 없음)이면 청하지 않고 키 없음으로 실패한다', async () => {
      const keys = new HiveLoginKeys(tmp(), undefined);
      await expect(executeWebCrawler({ config: config(`${site.url}/gate`), loginKeys: keys, browserOptions: { userDataDir: join(tmp(), 'p') } })).rejects.toBeInstanceOf(LoginKeyMissingError);
    }, 60_000);
  });

  it('성공한 수집의 로그·오류 어디에도 비밀번호가 없다', async () => {
    const logs: string[] = [];
    const spies = (['log', 'info', 'warn', 'error'] as const).map((level) => {
      const original = console[level];
      console[level] = (...args: unknown[]) => void logs.push(args.map(String).join(' '));
      return () => (console[level] = original);
    });
    try {
      const keys = fakeKeys(good);
      const results = await executeWebCrawler({ config: config(`${site.url}/members`, { loginUrlPattern: 'signin' }), loginKeys: keys.provider, browserOptions: { userDataDir: join(tmp(), 'p') } });
      expect(JSON.stringify(results)).not.toContain(SITE_PASS);
      expect(logs.join('\n')).not.toContain(SITE_PASS);
    } finally {
      for (const restore of spies) restore();
    }
  }, 60_000);
});
