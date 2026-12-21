/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-21
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { BrowserLauncher, CrawlerBrowser } from '@autocast/browser';
import { createHiveChromeTransport, HiveChromeLauncher, type HiveChromeTransport } from '../src/hive-chrome.js';

const fakeBrowser = (events: string[]): CrawlerBrowser => ({
  newPage: async () => {
    throw new Error('쓰지 않는다');
  },
  close: async () => {
    events.push('disconnect');
  },
  cookies: async () => [{ name: 'sid', value: 'v', domain: 'a.test', path: '/', secure: false }],
});

describe('HiveChromeLauncher', () => {
  it('띄울 때 빌리고, 닫을 때 연결을 끊은 뒤 돌려주며, 워커를 그대로 넘긴다', async () => {
    const events: string[] = [];
    const transport: HiveChromeTransport = {
      borrow: async (worker) => {
        events.push(`borrow:${worker}`);
        return { id: 'b1', wsUrl: 'ws://127.0.0.1:1/x', worker: worker ?? 'main' };
      },
      giveBack: async (id) => {
        events.push(`return:${id}`);
      },
    };
    const remote = (wsUrl: string): BrowserLauncher => ({
      launch: async () => {
        events.push(`connect:${wsUrl}`);
        return fakeBrowser(events);
      },
    });
    const browser = await new HiveChromeLauncher(transport, 'w-sub', remote).launch({ userDataDir: '/무시' });
    expect((await browser.cookies?.())?.[0]?.name).toBe('sid');
    await browser.close();
    expect(events).toEqual(['borrow:w-sub', 'connect:ws://127.0.0.1:1/x', 'disconnect', 'return:b1']);
  });

  it('빌리지 못하면 하이브가 준 까닭 그대로 실패하고 메인으로 옮기지 않는다', async () => {
    const transport: HiveChromeTransport = {
      borrow: async () => {
        throw new Error('워커 w-sub 끊김');
      },
      giveBack: async () => undefined,
    };
    await expect(new HiveChromeLauncher(transport, 'w-sub').launch()).rejects.toThrow('워커 w-sub 끊김');
  });

  it('로그인이 필요한 수집인데 임시 프로필(temp)로 떴으면 돌려주고 실패한다', async () => {
    const returned: string[] = [];
    const transport: HiveChromeTransport = {
      borrow: async () => ({ id: 'b3', wsUrl: 'ws://x', worker: 'w-sub', profileMode: 'temp' }),
      giveBack: async (id) => void returned.push(id),
    };
    await expect(new HiveChromeLauncher(transport, 'w-sub', undefined, true).launch()).rejects.toThrow('임시 프로필');
    expect(returned).toEqual(['b3']);
  });

  it('붙기에 실패하면 빌린 Chrome을 돌려주고 실패한다', async () => {
    const returned: string[] = [];
    const transport: HiveChromeTransport = {
      borrow: async () => ({ id: 'b2', wsUrl: 'ws://x', worker: 'w' }),
      giveBack: async (id) => {
        returned.push(id);
      },
    };
    const remote = (): BrowserLauncher => ({
      launch: async () => {
        throw new Error('connect 실패');
      },
    });
    await expect(new HiveChromeLauncher(transport, 'w', remote).launch()).rejects.toThrow('connect 실패');
    expect(returned).toEqual(['b2']);
  });
});

describe('createHiveChromeTransport', () => {
  let server: Server;
  let api: string;
  const seen: { path: string; auth: string | undefined; body: Record<string, unknown> }[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk: Buffer) => (raw += chunk.toString()));
      req.on('end', () => {
        const body = JSON.parse(raw || '{}') as Record<string, unknown>;
        seen.push({ path: req.url ?? '', auth: req.headers.authorization, body });
        res.setHeader('content-type', 'application/json');
        if (req.url === '/v1/workers.list') {
          res.end(JSON.stringify({ ok: true, workers: [{ id: '', name: 'main', main: true, connected: true, has_chrome: true, chrome_known: true }, { id: 'w2', name: 'sub', main: false, connected: false, has_chrome: false, chrome_known: false }, { bad: 1 }] }));
          return;
        }
        if (req.url === '/v1/chrome.borrow' && body.worker === 'gone') {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: '워커 gone 끊김' }));
          return;
        }
        res.end(JSON.stringify(req.url === '/v1/chrome.borrow' ? { ok: true, id: 'c1', ws_url: 'ws://127.0.0.1:9/devtools/browser/s', worker: 'w1', profile_mode: 'temp' } : { ok: true }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  it('HIVE_APP_API가 없으면 쓸 수 없다', () => {
    expect(createHiveChromeTransport({})).toBeUndefined();
  });

  it('chrome.borrow·chrome.return을 토큰과 함께 부른다', async () => {
    const transport = createHiveChromeTransport({ HIVE_APP_API: `${api}/`, HIVE_APP_TOKEN: 'tok' })!;
    expect(await transport.borrow('w1')).toEqual({ id: 'c1', wsUrl: 'ws://127.0.0.1:9/devtools/browser/s', worker: 'w1', profileMode: 'temp' });
    await transport.giveBack('c1');
    expect(seen.map((s) => s.path)).toEqual(['/v1/chrome.borrow', '/v1/chrome.return']);
    expect(seen[0]).toMatchObject({ auth: 'Bearer tok', body: { worker: 'w1', headless: true } });
    expect(seen[1]!.body).toEqual({ id: 'c1' });
  });

  it('하이브가 거절하면 그 까닭을 오류로 낸다', async () => {
    const transport = createHiveChromeTransport({ HIVE_APP_API: api })!;
    await expect(transport.borrow('gone')).rejects.toThrow('워커 gone 끊김');
  });

  it('workers.list를 읽어 목록으로 준다(모양이 틀린 줄은 버린다)', async () => {
    const transport = createHiveChromeTransport({ HIVE_APP_API: api })!;
    expect(await transport.listWorkers!()).toEqual([
      { id: '', name: 'main', main: true, connected: true, hasChrome: true, chromeKnown: true },
      { id: 'w2', name: 'sub', main: false, connected: false, hasChrome: false, chromeKnown: false },
    ]);
  });

  it('옛 하이브(404)면 목록을 못 받아 던진다 — App이 undefined로 물러난다', async () => {
    const old = createServer((_req, res) => {
      res.statusCode = 404;
      res.end('not found');
    });
    await new Promise<void>((resolve) => old.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(old.address() as AddressInfo).port}`;
    await expect(createHiveChromeTransport({ HIVE_APP_API: url })!.listWorkers!()).rejects.toThrow('404');
    old.close();
  });
});
