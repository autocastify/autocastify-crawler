/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-21
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer';
import { resolveChromePath } from '../src/chrome-path.js';
import { RemoteBrowserLauncher } from '../src/puppeteer-adapter.js';

/** `--remote-debugging-port`로 Chrome을 따로 띄우고 DevTools ws 주소를 읽는다 — 호출자가 다른 PC PC에 띄워 빌려 주는 Chrome과 같은 모양이다. */
function startChrome(): Promise<{ child: ChildProcess; closed: Promise<void>; wsUrl: string; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'remote-launcher-'));
  const child = spawn(resolveChromePath(), ['--headless=new', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  // `exit`는 부모만 끝나도 온다. `close`는 stderr를 물려받은 자식까지 모두 끝나야 온다.
  const closed = new Promise<void>((done) => child.once('close', () => done()));
  return new Promise((resolve, reject) => {
    let log = '';
    const timer = setTimeout(() => reject(new Error(`Chrome이 주소를 안 줬다: ${log}`)), 20_000);
    child.stderr!.on('data', (chunk: Buffer) => {
      log += chunk.toString();
      const found = /DevTools listening on (ws:\/\/\S+)/.exec(log);
      if (found) {
        clearTimeout(timer);
        resolve({ child, closed, wsUrl: found[1]!, dir });
      }
    });
    child.on('exit', () => reject(new Error(`Chrome이 먼저 끝났다: ${log}`)));
  });
}

describe('RemoteBrowserLauncher', () => {
  let site: Server;
  let url: string;
  let chrome: Awaited<ReturnType<typeof startChrome>>;

  beforeAll(async () => {
    site = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'sid=abc; Path=/' });
      res.end('<h1 id="t">원격 Chrome</h1>');
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
    chrome = await startChrome();
  }, 30_000);

  afterAll(async () => {
    // 부모만 죽이면 남은 자식이 프로필에 계속 써 지우기가 ENOTEMPTY로 실패한다 — Chrome에게 스스로 끝내게 한다.
    const force = setTimeout(() => chrome.child.kill('SIGKILL'), 10_000);
    await puppeteer
      .connect({ browserWSEndpoint: chrome.wsUrl })
      .then((browser) => browser.close())
      .catch(() => chrome.child.kill());
    await chrome.closed;
    clearTimeout(force);
    site.close();
    rmSync(chrome.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }, 30_000);

  it('떠 있는 Chrome에 붙어 페이지를 열고 쿠키를 읽고, 닫아도 Chrome은 살아 있다(연결만 끊는다)', async () => {
    const browser = await new RemoteBrowserLauncher(chrome.wsUrl).launch({ userDataDir: '/없는/그-PC의/경로', headless: false });
    const page = await browser.newPage();
    await page.goto(url);
    expect(await page.content()).toContain('원격 Chrome');
    expect((await browser.cookies?.())?.map((c) => c.name)).toContain('sid');
    await browser.close();

    expect(chrome.child.exitCode).toBeNull();
    const again = await new RemoteBrowserLauncher(async () => chrome.wsUrl).launch();
    await again.close();
    expect(chrome.child.exitCode).toBeNull();
  }, 40_000);

  it('주소에 붙지 못하면 그 오류로 실패한다', async () => {
    // 받기만 하고 답이 없는 주소 — 끊긴 워커처럼 무한정 기다리게 되는 경우다.
    // 받아 둔 소켓은 직접 끊어야 한다 — server.close()는 열린 연결을 남겨 jest가 끝나지 않는다.
    const accepted: Socket[] = [];
    const silent = createNetServer((socket) => accepted.push(socket));
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    try {
      const port = (silent.address() as AddressInfo).port;
      await expect(new RemoteBrowserLauncher(`ws://127.0.0.1:${port}/devtools/browser/none`, 500).launch()).rejects.toThrow('붙지 못했다');
    } finally {
      for (const socket of accepted) socket.destroy();
      silent.close();
    }
  }, 20_000);
});
