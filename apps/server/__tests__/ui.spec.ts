/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-09
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { App } from '../src/app.js';
import { startHttpServer, type HttpHandle } from '../src/http-server.js';
import type { CrawlExecutor } from '../src/job-runner.js';
import { UI_PAGE } from '../src/ui-page.js';

const MAIN = join(__dirname, '..', 'dist', 'main.js');
const ORIGIN = 'http://127.0.0.1:3399';

const CONFIG = {
  title: '시험',
  url: 'http://127.0.0.1/',
  timeout: 5000,
  maxConcurrency: 1,
  collectionConfigs: [
    {
      selector: 'li.item',
      contentType: 'CONTENT',
      dataName: '상품',
      dataKey: 'products',
      extractionSpecs: [{ selector: 'a.name', contentType: 'TEXT', dataName: '이름', dataType: 'STRING', dataKey: 'name' }],
    },
  ],
};

const okExecutor: CrawlExecutor = async () =>
  [{ dataName: '상품', dataKey: 'products', createdAt: new Date(), contentType: 'CONTENT', extractions: [0, 1, 2].map((i) => [{ dataKey: 'name', dataName: '이름', dataType: 'STRING', dataValue: `상품-${i}` }]) }] as never;

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });

describe('앱 화면', () => {
  let dir: string;
  let app: App;
  let http: HttpHandle | undefined;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crawler-ui-'));
    app = new App({ dataDir: dir, env: {}, execute: okExecutor, notify: async () => undefined, log: () => undefined });
  });
  afterEach(async () => {
    await http?.close();
    http = undefined;
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('화면이 쓰는 주소는 전부 상대 경로다(하이브가 접두를 뗀다)', () => {
    const urls = [...UI_PAGE.matchAll(/\bj\((['"])([^'"]*)\1/g)].map((m) => m[2]!);
    expect(urls.length).toBeGreaterThan(3);
    for (const url of urls) expect(url.startsWith('/') || /^[a-z]+:/.test(url)).toBe(false);
    expect(UI_PAGE).not.toMatch(/(src|href|action)=["']\//);
  });

  it('화면 모드면 /와 목록·상세가 열리고, 시험 수집은 저장된 설정으로 돈다', async () => {
    app.saveConfig('a', CONFIG);
    http = await startHttpServer(app, 0, () => undefined, { origin: ORIGIN });
    const base = `http://127.0.0.1:${http.port}`;

    const page = await fetch(`${base}/`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');

    const list = (await (await fetch(`${base}/ui/overview`)).json()) as { configs: { name: string; rowCount: number | null; lastFailure: unknown }[] };
    expect(list.configs).toMatchObject([{ name: 'a', rowCount: null, lastFailure: null }]);

    const started = await fetch(`${base}/v1/crawls/saved`, { method: 'POST', headers: { origin: ORIGIN }, body: JSON.stringify({ configName: 'a' }) });
    expect(started.status).toBe(202);
    await app.runner.idle();

    const after = (await (await fetch(`${base}/ui/overview`)).json()) as { configs: { rowCount: number; lastRunAt: string }[] };
    expect(after.configs[0]!.rowCount).toBe(3);
    const detail = (await (await fetch(`${base}/ui/configs/a`)).json()) as { config: { url: string }; lastResult: { summary: { collections: { head: unknown[] }[] } } };
    expect(detail.config.url).toBe('http://127.0.0.1/');
    expect(detail.lastResult.summary.collections[0]!.head).toHaveLength(3);
    expect((await fetch(`${base}/ui/configs/none`)).status).toBe(404);
  });

  it('HIVE_APP_ORIGIN 밖 Origin의 쓰기(와 읽기)는 거절하고, 안쪽 Origin·프록시가 넘긴 Host는 받는다', async () => {
    app.saveConfig('a', CONFIG);
    http = await startHttpServer(app, 0, () => undefined, { origin: ORIGIN });
    const base = `http://127.0.0.1:${http.port}`;
    const post = (origin: string) => fetch(`${base}/v1/crawls/saved`, { method: 'POST', headers: { origin }, body: JSON.stringify({ configName: 'a' }) });

    expect((await post('http://evil.example')).status).toBe(403);
    expect((await post('http://127.0.0.1:1')).status).toBe(403);
    expect((await fetch(`${base}/ui/overview`, { headers: { origin: 'http://evil.example' } })).status).toBe(403);
    expect((await post(ORIGIN)).status).toBe(202);
    await app.runner.idle();

    const proxied = await new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: http!.port, path: '/health', headers: { host: '127.0.0.1:3399', origin: ORIGIN } }, (res) => (res.resume(), resolve(res.statusCode ?? 0)));
      req.on('error', reject);
      req.end();
    });
    expect(proxied).toBe(200);
    const evilHost = await new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: http!.port, path: '/health', headers: { host: 'evil.example' } }, (res) => (res.resume(), resolve(res.statusCode ?? 0)));
      req.on('error', reject);
      req.end();
    });
    expect(evilHost).toBe(403);
  });

  it('화면 모드가 아니면 /와 /ui가 없고, 어떤 Origin도 거절한다(기존 동작)', async () => {
    http = await startHttpServer(app, 0, () => undefined);
    const base = `http://127.0.0.1:${http.port}`;
    expect((await fetch(`${base}/`)).status).toBe(404);
    expect((await fetch(`${base}/ui/overview`)).status).toBe(404);
    expect((await fetch(`${base}/health`, { headers: { origin: ORIGIN } })).status).toBe(403);
  });

  it('프로세스: HIVE_APP_PORT가 있으면 화면 서버가 뜨고, 없으면 안 뜬다', async () => {
    const run = async (env: Record<string, string>, port: number): Promise<{ root: number; health: number }> => {
      const data = mkdtempSync(join(tmpdir(), 'crawler-ui-proc-'));
      const child = spawn(process.execPath, [MAIN, 'mcp', '--with-http'], { env: { ...process.env, CRAWLER_DATA_DIR: data, ...env }, stdio: ['pipe', 'ignore', 'ignore'] });
      try {
        const deadline = Date.now() + 15_000;
        let health = 0;
        while (Date.now() < deadline && health !== 200) {
          health = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.status, () => 0);
          if (health !== 200) await new Promise((ok) => setTimeout(ok, 150));
        }
        const root = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.status, () => 0);
        return { root, health };
      } finally {
        child.kill('SIGTERM');
        await new Promise((ok) => child.once('exit', ok));
        rmSync(data, { recursive: true, force: true });
      }
    };
    const withUi = await freePort();
    expect(await run({ HIVE_APP_PORT: String(withUi), HIVE_APP_ORIGIN: ORIGIN }, withUi)).toEqual({ root: 200, health: 200 });
    const without = await freePort();
    expect(await run({ CRAWLER_PORT: String(without) }, without)).toEqual({ root: 404, health: 200 });
  }, 60_000);
});
