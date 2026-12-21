/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-21
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import type { BrowserLauncher, BrowserOptions, CrawlerBrowser } from '@autocast/browser';
import { App } from '../src/app.js';
import type { HiveChromeTransport } from '../src/hive-chrome.js';
import { HiveChromeLauncher } from '../src/hive-chrome.js';
import { CookieCapturingLauncher, type CrawlExecutor } from '../src/job-runner.js';

const config = (extra: Record<string, unknown> = {}) => ({
  title: '시험',
  url: 'http://x/',
  timeout: 20_000,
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
  ...extra,
});

describe('수집 설정의 worker — 어느 PC의 Chrome으로 돌지', () => {
  let dir: string;
  let app: App | undefined;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crawler-worker-'));
  });
  afterEach(async () => {
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const run = async (cfg: Record<string, unknown>, execute: CrawlExecutor, chrome?: HiveChromeTransport) => {
    app = new App({ dataDir: dir, env: {}, execute, notify: async () => undefined, log: () => undefined, ...(chrome === undefined ? {} : { chrome }) });
    app.saveConfig('a', cfg);
    const job = app.startSaved({ configName: 'a' });
    await app.runner.idle();
    return app.getJob(job.id)!;
  };

  it('화면에서 PC만 바꾸고 지우며, 선택자 등 나머지는 그대로다', () => {
    app = new App({ dataDir: dir, env: {}, notify: async () => undefined, log: () => undefined });
    app.saveConfig('a', config());
    app.setConfigWorker('a', ' w-sub ');
    expect(app.getConfigBody('a')).toMatchObject({ worker: 'w-sub', url: 'http://x/', title: '시험' });
    app.setConfigWorker('a', '');
    expect(app.getConfigBody('a')).not.toHaveProperty('worker');
    expect(() => app!.setConfigWorker('없음', 'w')).toThrow('저장된 설정이 없다');
  });

  it('worker를 안 주면 지금 길 그대로다 — 프로필 폴더를 넘기고 launcher는 안 바꾼다', async () => {
    const seen: { options: BrowserOptions; launcher: unknown }[] = [];
    await run(config({ browserOptions: { userDataDir: 'p1' } }), async (o) => {
      seen.push({ options: o.browserOptions, launcher: o.launcher });
      return [];
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.options.userDataDir).toContain('p1');
    expect(seen[0]!.launcher).toBeUndefined();
  });

  it('worker를 주면 하이브에서 빌리는 launcher를 쓰고 프로필 폴더는 만들지 않는다', async () => {
    const seen: { options: BrowserOptions; launcher: unknown }[] = [];
    const chrome: HiveChromeTransport = { borrow: async () => Promise.reject(new Error('쓰지 않는다')), giveBack: async () => undefined };
    await run(config({ worker: 'w-sub', browserOptions: { userDataDir: 'p1' } }), async (o) => {
      seen.push({ options: o.browserOptions, launcher: o.launcher });
      return [];
    }, chrome);
    expect(seen[0]!.options).toEqual({});
    expect(seen[0]!.launcher).toBeInstanceOf(HiveChromeLauncher);
  });

  it('하이브 앱 API가 없으면 worker가 있는 수집은 까닭과 함께 실패한다(몰래 메인으로 돌지 않는다)', async () => {
    let ran = false;
    const job = await run(config({ worker: 'w-sub' }), async () => {
      ran = true;
      return [];
    });
    expect(ran).toBe(false);
    expect(job.state).toBe('failed');
    expect(job.error).toContain('w-sub');
  });

  it('워커 끊김·Chrome 없음은 하이브가 준 문구 그대로 실패 사유가 된다', async () => {
    const chrome: HiveChromeTransport = { borrow: async () => Promise.reject(new Error('워커 w-sub에 Chrome 없음')), giveBack: async () => undefined };
    const job = await run(config({ worker: 'w-sub' }), async (o) => {
      await o.launcher!.launch(o.browserOptions);
      return [];
    }, chrome);
    expect(job.state).toBe('failed');
    expect(job.error).toContain('워커 w-sub에 Chrome 없음');
  });
});

describe('CookieCapturingLauncher — 원격 Chrome에서도 닫기 전에 쿠키를 잡는다', () => {
  it('빌린 Chrome의 쿠키를 닫기 직전에 모으고, 그 뒤 연결을 끊고 돌려준다', async () => {
    const events: string[] = [];
    const browser: CrawlerBrowser = {
      newPage: async () => Promise.reject(new Error('쓰지 않는다')),
      close: async () => void events.push('disconnect'),
      cookies: async () => [{ name: 'sid', value: 'v', domain: 'a.test', path: '/', secure: false }],
    };
    const transport: HiveChromeTransport = {
      borrow: async () => ({ id: 'b1', wsUrl: 'ws://x', worker: 'w-sub' }),
      giveBack: async (id) => void events.push(`return:${id}`),
    };
    const remote = (): BrowserLauncher => ({ launch: async () => browser });
    const capturing = new CookieCapturingLauncher(new HiveChromeLauncher(transport, 'w-sub', remote));
    const launched = await capturing.launch();
    await launched.close();
    expect(capturing.cookies.map((c) => c.name)).toEqual(['sid']);
    expect(events).toEqual(['disconnect', 'return:b1']);
  });
});
