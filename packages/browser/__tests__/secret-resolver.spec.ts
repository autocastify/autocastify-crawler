/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-25
 */
import type { CrawlerPage } from '../src/browser-port.js';
import { DefaultBrowserMacro } from '../src/macro.js';
import type { LoginMacro } from '../src/macro.type.js';
import { EnvSecretResolver, hostOf, isHostAllowed, SecretError, type SecretResolver } from '../src/secret-resolver.js';

const login: LoginMacro = {
  trigger: 'PAGE',
  action: 'LOGIN',
  loginUrl: 'https://member.cgv.co.kr/login',
  usernameSelector: '#id',
  usernameSecret: 'T_ID',
  passwordSelector: '#pw',
  passwordSecret: 'T_PW',
  submitSelector: '#go',
};

const createPage = (): jest.Mocked<CrawlerPage> =>
  ({
    click: jest.fn(async () => undefined),
    goto: jest.fn(async () => undefined),
    type: jest.fn(async () => undefined),
    url: jest.fn(() => 'https://member.cgv.co.kr/login'),
    waitForSelector: jest.fn(async () => undefined),
  }) as unknown as jest.Mocked<CrawlerPage>;

describe('isHostAllowed', () => {
  it('같은 도메인과 하위 도메인만 허용하고 비어 있으면 어디서도 못 쓴다', () => {
    expect(isHostAllowed('cgv.co.kr', ['cgv.co.kr'])).toBe(true);
    expect(isHostAllowed('member.CGV.co.kr', ['cgv.co.kr'])).toBe(true);
    expect(isHostAllowed('evilcgv.co.kr', ['cgv.co.kr'])).toBe(false);
    expect(isHostAllowed('cgv.co.kr.evil.com', ['cgv.co.kr'])).toBe(false);
    expect(isHostAllowed('cgv.co.kr', [])).toBe(false);
    expect(hostOf('not a url')).toBe('');
  });
});

describe('EnvSecretResolver', () => {
  afterEach(() => delete process.env.T_ENV_ONLY);

  it('env에 있으면 돌려주고 없으면 값 없는 SECRET_MISSING', async () => {
    process.env.T_ENV_ONLY = 'v';
    await expect(new EnvSecretResolver().resolve('T_ENV_ONLY')).resolves.toBe('v');
    await expect(new EnvSecretResolver().resolve('T_NONE')).rejects.toMatchObject({ code: 'SECRET_MISSING' });
  });
});

describe('LOGIN 매크로의 resolver', () => {
  it('주입한 resolver가 loginUrl의 host로 불리고 값이 입력된다', async () => {
    const resolve = jest.fn(async (name: string) => (name === 'T_ID' ? 'user-1' : 'pw-1'));
    const page = createPage();

    await new DefaultBrowserMacro({ secrets: { resolve } }).invoke(page, 'PAGE', [login]);

    expect(resolve).toHaveBeenCalledWith('T_ID', { kind: 'domain', host: 'member.cgv.co.kr' });
    expect(page.type).toHaveBeenCalledWith('#id', 'user-1');
    expect(page.type).toHaveBeenCalledWith('#pw', 'pw-1');
  });

  it('🔴 허용 범위 밖이면 SECRET_NOT_ALLOWED이고 아무것도 입력하지 않는다', async () => {
    const secrets: SecretResolver = {
      resolve: async (name) => {
        throw new SecretError('SECRET_NOT_ALLOWED', `시크릿 ${name}은(는) 이 도메인에서 쓸 수 없습니다.`);
      },
    };
    const page = createPage();

    await expect(new DefaultBrowserMacro({ secrets }).invoke(page, 'PAGE', [login])).rejects.toMatchObject({
      code: 'SECRET_NOT_ALLOWED',
    });
    expect(page.type).not.toHaveBeenCalled();
  });

  it('없으면 기존 코드 LOGIN_SECRET_MISSING이다', async () => {
    const page = createPage();
    await expect(new DefaultBrowserMacro().invoke(page, 'PAGE', [login])).rejects.toMatchObject({ code: 'LOGIN_SECRET_MISSING' });
  });
});
