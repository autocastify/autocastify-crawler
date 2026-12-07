/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-16
 */
import { resolveBrowserOptions } from '../../src/core/browser.js';
import type { WebCrawlerConfig } from '../../src/types/web-crawler.type.js';

describe('resolveBrowserOptions', () => {
  it('기존 puppeteerOptions를 browserOptions로 변환한다', () => {
    expect(
      resolveBrowserOptions({
        puppeteerOptions: {
          args: ['--no-sandbox'],
          headless: false,
          userDataDir: '/tmp/legacy-profile',
        },
      }),
    ).toEqual({
      args: ['--no-sandbox'],
      headless: false,
      userDataDir: '/tmp/legacy-profile',
    });
  });

  it('browserOptions가 기존 puppeteerOptions보다 우선한다', () => {
    expect(
      resolveBrowserOptions({
        browserOptions: {
          headless: true,
          useStealth: true,
        },
        puppeteerOptions: {
          args: ['--legacy'],
          headless: false,
        },
      }),
    ).toEqual({
      args: ['--legacy'],
      headless: true,
      useStealth: true,
    });
  });

  it('옵션이 없으면 undefined를 반환한다', () => {
    expect(resolveBrowserOptions({})).toBeUndefined();
  });

  it('기존 설정 JSON을 변경 없이 왕복하고 실행 옵션을 해석한다', () => {
    const storedJson = JSON.stringify({
      title: 'legacy crawler',
      url: 'https://example.com',
      puppeteerOptions: {
        args: ['--legacy-flag'],
        headless: false,
      },
      collectionConfigs: [],
    });
    const config = JSON.parse(storedJson) as WebCrawlerConfig;

    expect(JSON.stringify(config)).toBe(storedJson);
    expect(resolveBrowserOptions(config)).toEqual({
      args: ['--legacy-flag'],
      headless: false,
    });
  });
});
