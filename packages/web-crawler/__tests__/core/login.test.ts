/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-28
 */
import { detectLoginScreen, ensureLoggedIn, LoginFailedError, type LoginKeyProvider } from '../../src/core/login.js';
import type { CrawlerPage } from '../../src/core/browser-port.js';
import type { LoginSpec, WebCrawlerSpec } from '../../src/types/web-crawler.type.js';

const login: LoginSpec = { usernameKey: 'LOGIN_USER', passwordKey: 'LOGIN_PASSWORD', usernameSelector: '#user', passwordSelector: '#password', submitSelector: '#submit' };

const specOf = (extra: Partial<WebCrawlerSpec> = {}) => ({ title: '시험', loginTarget: '#login-form', login, ...extra }) as WebCrawlerSpec;

/** 로그인 화면 주소에서 시작해 단추를 누르면 `after`로 가는 가짜 페이지. */
function fakePage(loginUrl: string, after: string) {
  let url = loginUrl;
  const typed: string[] = [];
  const page = {
    url: () => url,
    evaluate: async (_fn: unknown, selector: string) => selector === '#login-form' && url === loginUrl,
    waitForSelector: async () => null,
    type: async (selector: string) => {
      typed.push(selector);
    },
    click: async () => {
      url = after;
    },
  } as unknown as CrawlerPage;
  return { page, typed, moveTo: (next: string) => (url = next) };
}

/** 키를 청받은 host를 남긴다. `onRequest`는 키를 받는 사이의 일을 흉내낸다. */
function recordingKeys(onRequest?: () => void) {
  const hosts: string[] = [];
  const keys: LoginKeyProvider = {
    credentials: async (_names, context) => {
      hosts.push(context.host);
      onRequest?.();
      return { status: 'ok', username: 'user', password: 'password', fingerprint: 'fp' };
    },
    reportFailure: () => undefined,
  };
  return { keys, hosts };
}

const collection = { selector: '#content' };

describe('ensureLoggedIn — 키를 청하는 host와 포트', () => {
  it.each([
    ['https://example.com:8443/', 'example.com:8443'],
    ['https://Example.com:443/', 'example.com'],
    ['http://example.com:80/', 'example.com'],
  ])('%s 화면에서는 %s로 청한다', async (address, expected) => {
    const requestedUrl = new URL(address).href;
    const { page } = fakePage(`${requestedUrl}login`, requestedUrl);
    const { keys, hosts } = recordingKeys();
    await ensureLoggedIn({ page, spec: specOf(), requestedUrl, collection, keys });
    expect(hosts).toEqual([expected]);
  });

  it('키를 받은 사이 다른 포트로 넘어가면 하나도 채우지 않는다', async () => {
    const requestedUrl = 'https://example.com:8443/';
    const fake = fakePage(`${requestedUrl}login`, requestedUrl);
    const { keys } = recordingKeys(() => fake.moveTo('https://example.com:9443/login'));
    await expect(ensureLoggedIn({ page: fake.page, spec: specOf(), requestedUrl, collection, keys })).rejects.toThrow(LoginFailedError);
    expect(fake.typed).toEqual([]);
  });

  it('포트 없이 적은 hostLogins가 기본이 아닌 포트의 화면에도 맞는다', async () => {
    const requestedUrl = 'https://app.example.com/';
    const { page, typed } = fakePage('https://sso.example.org:8443/login', requestedUrl);
    const { keys, hosts } = recordingKeys();
    await ensureLoggedIn({ page, spec: specOf({ login: undefined, hostLogins: { 'sso.example.org': login } }), requestedUrl, collection, keys });
    expect(hosts).toEqual(['sso.example.org:8443']);
    expect(typed).toEqual(['#user', '#password']);
  });
});

describe('detectLoginScreen — 바깥 호스트 판정', () => {
  it('이름이 같고 포트만 다르면 바깥 호스트가 아니다', async () => {
    const { page } = fakePage('https://example.com/login', 'https://example.com:9443/');
    await page.click('#submit');
    await expect(detectLoginScreen(page, specOf(), 'https://example.com:8443/', collection)).resolves.toBeUndefined();
  });
});
