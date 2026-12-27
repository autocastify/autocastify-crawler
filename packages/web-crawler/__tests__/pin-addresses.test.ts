/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-27
 */
import { executePageHealthCheck, executeWebCrawler } from '../src/web-crawler-runtime.js';
import type { BrowserLauncher } from '../src/core/browser-port.js';
import type { BrowserOptions, WebCrawlerConfig } from '../src/types/web-crawler.type.js';

/** 띄울 때 받은 옵션만 남기고 실패하는 launcher. */
function recorder() {
  const seen: (BrowserOptions | undefined)[] = [];
  const launcher: BrowserLauncher = {
    launch: async (options) => {
      seen.push(options);
      throw new Error('여기까지');
    },
  };
  return { launcher, seen };
}

const config = (url: string, spec: Record<string, unknown> = {}, extra: Partial<WebCrawlerConfig> = {}): WebCrawlerConfig =>
  ({
    title: 't',
    url,
    collectionConfigs: [{ dataKey: 'k', selector: 'body', extractionSpecs: [{ selector: 'a', contentType: 'LINK', dataName: 'n', dataType: 'STRING', dataKey: 'l', ...spec }] }],
    ...extra,
  }) as unknown as WebCrawlerConfig;

const launched = async (input: Omit<Parameters<typeof executeWebCrawler>[0], 'launcher'>): Promise<BrowserOptions | undefined> => {
  const { launcher, seen } = recorder();
  await expect(executeWebCrawler({ ...input, launcher })).rejects.toThrow('여기까지');
  return seen[0];
};

const follow = { discovery: { enabled: true } };

describe('요청 가드를 거는 수집은 주소 고정을 켠다', () => {
  it('requestGuard를 넘긴 수집 — 설정이 끄지 못한다', async () => {
    const options = await launched({ config: config('http://8.8.8.8/', {}, { browserOptions: { pinAddresses: { env: { AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK: 'true' } } } }), requestGuard: async () => true });
    expect(options?.pinAddresses).toBe(true);
  });

  it('대상 페이지의 링크를 따라가는 설정은 시작 주소가 공개일 때 켠다', async () => {
    expect((await launched({ config: config('http://8.8.8.8/', follow) }))?.pinAddresses).toBe(true);
    expect((await launched({ config: config('http://127.0.0.1:1/', follow) }))?.pinAddresses).toBeUndefined();
  });

  it('가드가 없는 수집은 그대로다', async () => {
    expect((await launched({ config: config('http://8.8.8.8/') }))?.pinAddresses).toBeUndefined();
  });

  it('화면 건강 검사', async () => {
    const { launcher, seen } = recorder();
    await expect(executePageHealthCheck({ url: 'http://8.8.8.8/', launcher })).rejects.toThrow('여기까지');
    expect(seen[0]?.pinAddresses).toBe(true);
  });
});
