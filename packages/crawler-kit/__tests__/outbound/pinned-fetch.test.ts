/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pinnedFetch } from '../../src/outbound/pinned-fetch.js';
import { resolveSafeCrawlAddress } from '../../src/outbound/url-safety.js';

describe('pinnedFetch', () => {
  let server: Server;
  let port: number;
  let lastHost = '';

  beforeAll(async () => {
    server = createServer((req, res) => {
      lastHost = req.headers.host ?? '';
      if (req.url === '/moved') {
        res.writeHead(302, { location: 'http://10.0.0.5/robots.txt' }).end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain' }).end('User-agent: *\nCrawl-delay: 2\n');
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

  it('이름을 풀지 않고 검사한 주소로 연결하며 Host는 원래 이름을 쓴다', async () => {
    // `pin.invalid`는 DNS로 풀리지 않는 이름이다 — 연결이 되면 고정된 주소를 쓴 것이다.
    const response = await pinnedFetch(`http://pin.invalid:${port}/robots.txt`, { address: '127.0.0.1', family: 4 });

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('Crawl-delay: 2');
    expect(lastHost).toBe(`pin.invalid:${port}`);
  });

  it('리다이렉트는 따라가지 않고 3xx 그대로 돌려준다', async () => {
    const response = await pinnedFetch(`http://pin.invalid:${port}/moved`, { address: '127.0.0.1', family: 4 });

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('http://10.0.0.5/robots.txt');
  });
});

describe('resolveSafeCrawlAddress', () => {
  it('사설·루프백·localhost·스킴 위반은 undefined, 공개 IP는 그 주소를 돌려준다', async () => {
    await expect(resolveSafeCrawlAddress('http://127.0.0.1/robots.txt', {})).resolves.toBeUndefined();
    await expect(resolveSafeCrawlAddress('http://10.1.2.3/x', {})).resolves.toBeUndefined();
    await expect(resolveSafeCrawlAddress('http://localhost/x', {})).resolves.toBeUndefined();
    await expect(resolveSafeCrawlAddress('file:///etc/passwd', {})).resolves.toBeUndefined();
    await expect(resolveSafeCrawlAddress('https://93.184.216.34/robots.txt', {})).resolves.toEqual({ address: '93.184.216.34', family: 4 });
  });

  it('사설 허용 환경 변수가 켜져 있으면 루프백도 돌려준다', async () => {
    await expect(resolveSafeCrawlAddress('http://127.0.0.1:8899/x', { AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK: 'true' })).resolves.toEqual({ address: '127.0.0.1', family: 4 });
  });
});
