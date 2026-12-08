/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PuppeteerBrowserLauncher } from '../src/puppeteer-adapter.js';
import type { CrawlerBrowser } from '../src/browser-port.js';

/** 요청 수를 세는 시험 서버 — 「닿았는가」는 받는 쪽 요청 수로 판정한다. */
function listen(handler: (url: string) => { type: string; body: string }): Promise<{ server: Server; port: number; hits: string[] }> {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(req.url ?? '');
    const r = handler(req.url ?? '');
    res.writeHead(200, { 'content-type': r.type });
    res.end(r.body);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port, hits })));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('blockPopups — 브라우저 단에서 멈춘 뒤 판정', () => {
  let site: Awaited<ReturnType<typeof listen>>;
  let victim: Awaited<ReturnType<typeof listen>>;
  let browser: CrawlerBrowser;

  beforeAll(async () => {
    victim = await listen(() => ({ type: 'text/html', body: '<h1>victim</h1>' }));
    const victimUrl = `http://127.0.0.1:${victim.port}`;
    site = await listen((url) => {
      if (url.startsWith('/sw.js')) {
        // 서비스 워커가 설치되며 사설 주소로 fetch한다.
        return { type: 'text/javascript', body: `self.addEventListener('install',()=>{fetch('${victimUrl}/sw-fetch').catch(()=>{});self.skipWaiting();});` };
      }
      if (url.startsWith('/open')) {
        // 덮어쓴 window.open을 건너뛰고 원본으로 — 브라우저 단 차단만 시험한다.
        return { type: 'text/html', body: `<script>Window.prototype.open.call(window,'${victimUrl}/popup');</script>` };
      }
      if (url.startsWith('/link')) {
        return { type: 'text/html', body: `<a id="a" href="${victimUrl}/link" target="_blank">x</a><script>document.getElementById('a').click();</script>` };
      }
      if (url.startsWith('/noopener')) {
        return { type: 'text/html', body: `<script>Window.prototype.open.call(window,'${victimUrl}/noopener','_blank','noopener');</script>` };
      }
      if (url.startsWith('/relnoopener')) {
        return { type: 'text/html', body: `<a id="a" href="${victimUrl}/relnoopener" target="_blank" rel="noopener">x</a><script>document.getElementById('a').click();</script>` };
      }
      if (url.startsWith('/loop')) {
        return { type: 'text/html', body: `<script>setInterval(()=>Window.prototype.open.call(window,'${victimUrl}/loop'),3);</script>` };
      }
      if (url.startsWith('/sw')) {
        return {
          type: 'text/html',
          body: `<script>try{Object.getOwnPropertyDescriptor(Navigator.prototype,'serviceWorker').get.call(navigator).register('/sw.js')}catch(e){}</script>`,
        };
      }
      return { type: 'text/html', body: '<p>ok</p>' };
    });
    browser = await new PuppeteerBrowserLauncher().launch({ headless: true, blockPopups: true });
  });

  afterAll(async () => {
    await browser?.close();
    site.server.close();
    victim.server.close();
  });

  const open = async (path: string) => {
    const page = await browser.newPage();
    await page.setRequestGuard(async (url) => new URL(url).port === String(site.port));
    await page.goto(`http://127.0.0.1:${site.port}${path}`, { waitUntil: 'load' });
    return page;
  };

  it.each(['/open', '/link', '/noopener', '/relnoopener'])('페이지가 연 창(%s)은 사설 포트에 요청이 한 건도 닿지 않는다', async (path) => {
    victim.hits.length = 0;
    await open(path);
    await sleep(1500);
    expect(victim.hits).toEqual([]);
  });

  it('newPage를 부르는 동안 열린 창도 닿지 않는다', async () => {
    victim.hits.length = 0;
    await open('/loop');
    for (let i = 0; i < 5; i += 1) {
      const p = await browser.newPage();
      await p.close();
    }
    await sleep(1500);
    expect(victim.hits).toEqual([]);
  });

  it('우리 newPage로 만든 페이지는 정상 이동된다', async () => {
    site.hits.length = 0;
    const page = await open('/plain');
    expect(page.url()).toBe(`http://127.0.0.1:${site.port}/plain`);
    expect(site.hits).toContain('/plain');
  });

  it('🔴 opener가 전혀 없는 page(만든 집합 밖)도 닫혀 사설 포트에 닿지 않는다', async () => {
    victim.hits.length = 0;
    const page = await open('/plain');
    const raw = page.rawPage() as { browser(): { newPage(): Promise<{ goto(u: string): Promise<unknown> }> } };
    // 우리 `newPage()`를 거치지 않고 만든 page — opener가 없다.
    await Promise.race([raw.browser().newPage().then((p) => p.goto(`http://127.0.0.1:${victim.port}/orphan`)), sleep(3000)]).catch(() => undefined);
    await sleep(1000);
    expect(victim.hits).toEqual([]);
  });

  it('서비스 워커가 사설 주소로 fetch해도 닿지 않는다', async () => {
    victim.hits.length = 0;
    await open('/sw');
    await sleep(2500);
    expect(victim.hits).toEqual([]);
  });
});
