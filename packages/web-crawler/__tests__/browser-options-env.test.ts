/**
 * @author Seok Kyun. Choi.
 * @since 2026-08-31
 */
import { resolveEnvBrowserOptions } from '../src/browser-options-env.js';

describe('resolveEnvBrowserOptions', () => {
  it('설정된 PUPPETEER_* 값만 옵션에 담는다', () => {
    const options = resolveEnvBrowserOptions({ PUPPETEER_HEADLESS: 'false', PUPPETEER_USER_DATA_DIR: '/profile' });

    expect(options).toEqual({ headless: false, userDataDir: '/profile' });
  });

  it('아무 env도 없으면 빈 객체를 반환한다', () => {
    expect(resolveEnvBrowserOptions({})).toEqual({});
  });

  it('PUPPETEER_USE_STEALTH=true를 boolean으로 변환한다', () => {
    expect(resolveEnvBrowserOptions({ PUPPETEER_USE_STEALTH: 'true' })).toEqual({ useStealth: true });
  });

  it('PUPPETEER_EXECUTABLE_PATH를 그대로 담는다', () => {
    expect(resolveEnvBrowserOptions({ PUPPETEER_EXECUTABLE_PATH: '/usr/bin/chromium' })).toEqual({
      executablePath: '/usr/bin/chromium',
    });
  });
});
