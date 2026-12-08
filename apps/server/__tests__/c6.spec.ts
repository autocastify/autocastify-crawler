/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { PuppeteerBrowserLauncher } from '@autocast/web-crawler';
import { App } from '../src/app.js';
import { classifyFailure } from '../src/failure.js';
import type { CrawlExecutor } from '../src/job-runner.js';
import { startTestSite } from './helpers/test-site.js';

const cell = (key: string, value: string) => ({ contentType: 'TEXT', dataKey: key, dataName: key, dataType: 'STRING', dataValue: value });
const rows = (n: number, price = '1,000원') => Array.from({ length: n }, (_, i) => [cell('name', `상품-${i}`), cell('price', price)]);
const result = (n: number, price?: string) => [{ dataName: '상품', dataKey: 'products', createdAt: new Date(), contentType: 'CONTENT', extractions: rows(n, price) }] as never;

const collection = (extra: Record<string, unknown> = {}) => ({
  selector: 'li.item',
  contentType: 'CONTENT',
  dataName: '상품',
  dataKey: 'products',
  extractionSpecs: [
    { selector: 'a.name', contentType: 'TEXT', dataName: '이름', dataType: 'STRING', dataKey: 'name' },
    { selector: 'span.price', contentType: 'TEXT', dataName: '가격', dataType: 'STRING', dataKey: 'price' },
  ],
  ...extra,
});
const config = (url: string, extra: Record<string, unknown> = {}, collectionExtra: Record<string, unknown> = {}) => ({
  title: '시험',
  url,
  timeout: 20_000,
  maxConcurrency: 1,
  collectionConfigs: [collection(collectionExtra)],
  ...extra,
});
const profile = (name: string) => ({ browserOptions: { userDataDir: name } });

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('C6-1 프로필 단위 큐', () => {
  let dir: string;
  let app: App;
  /** 수집이 돈 구간을 기록하는 대역이다. */
  const spans: { name: string; start: number; end: number }[] = [];
  const slow: CrawlExecutor = async ({ config: c, browserOptions }) => {
    const start = Date.now();
    await sleep(300);
    spans.push({ name: String(c.title), start, end: Date.now() });
    void browserOptions;
    return result(2);
  };
  const overlap = (a: string, b: string) => {
    const x = spans.find((s) => s.name === a)!;
    const y = spans.find((s) => s.name === b)!;
    return x.start < y.end && y.start < x.end;
  };
  const make = (maxParallel?: number) => {
    app = new App({ dataDir: dir, env: {}, execute: slow, notify: async () => undefined, log: () => undefined, ...(maxParallel === undefined ? {} : { maxParallel }) });
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crawler-c6q-'));
    spans.length = 0;
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('프로필이 다른 수집 둘은 겹쳐 돈다', async () => {
    make();
    app.saveConfig('a', { ...config('http://x/'), title: 'A', ...profile('login-a') });
    app.saveConfig('b', { ...config('http://x/'), title: 'B', ...profile('login-b') });
    app.startSaved({ configName: 'a' });
    app.startSaved({ configName: 'b' });
    await app.runner.idle();
    expect(overlap('A', 'B')).toBe(true);
  });

  it('같은 프로필 이름의 수집 둘은 차례로 돈다', async () => {
    make();
    app.saveConfig('a', { ...config('http://x/'), title: 'A', ...profile('login-a') });
    app.saveConfig('b', { ...config('http://x/'), title: 'B', ...profile('login-a') });
    app.startSaved({ configName: 'a' });
    app.startSaved({ configName: 'b' });
    await app.runner.idle();
    expect(overlap('A', 'B')).toBe(false);
    expect(spans.map((s) => s.name)).toEqual(['A', 'B']);
  });

  it('프로필을 정하지 않은(임시 프로필) 수집은 겹쳐 돌고, 임시라 프로필 폴더를 넘기지 않는다', async () => {
    const seen: unknown[] = [];
    app = new App({
      dataDir: dir,
      env: {},
      notify: async () => undefined,
      log: () => undefined,
      execute: async (o) => {
        seen.push(o.browserOptions);
        return slow(o);
      },
    });
    app.saveConfig('a', { ...config('http://x/'), title: 'A' });
    app.saveConfig('b', { ...config('http://x/'), title: 'B' });
    app.startSaved({ configName: 'a' });
    app.startSaved({ configName: 'b' });
    await app.runner.idle();
    expect(overlap('A', 'B')).toBe(true);
    expect(seen).toEqual([{}, {}]);
  });

  it('동시 수 상한을 넘으면 기다린다(상한 1이면 프로필이 달라도 차례로)', async () => {
    make(1);
    app.saveConfig('a', { ...config('http://x/'), title: 'A', ...profile('p1') });
    app.saveConfig('b', { ...config('http://x/'), title: 'B', ...profile('p2') });
    app.startSaved({ configName: 'a' });
    app.startSaved({ configName: 'b' });
    await app.runner.idle();
    expect(overlap('A', 'B')).toBe(false);
  });

  it('환경 변수 CRAWLER_MAX_PARALLEL이 상한을 정한다', async () => {
    app = new App({ dataDir: dir, env: { CRAWLER_MAX_PARALLEL: '1' }, execute: slow, notify: async () => undefined, log: () => undefined });
    app.saveConfig('a', { ...config('http://x/'), title: 'A', ...profile('p1') });
    app.saveConfig('b', { ...config('http://x/'), title: 'B', ...profile('p2') });
    app.startSaved({ configName: 'a' });
    app.startSaved({ configName: 'b' });
    await app.runner.idle();
    expect(overlap('A', 'B')).toBe(false);
  });
});

describe('C6-2 까닭 있는 실패와 꼴 검사', () => {
  let dir: string;
  let app: App;
  const apps: App[] = [];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crawler-c6f-'));
  });
  afterEach(async () => {
    for (const a of apps.splice(0)) await a.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const runWith = async (execute: CrawlExecutor, cfg: Record<string, unknown> = config('http://x/'), notified: string[] = []) => {
    app = new App({ dataDir: dir, env: {}, execute, notify: async (n) => void notified.push(n.title), log: () => undefined });
    apps.push(app);
    app.saveConfig('a', cfg);
    const job = app.startSaved({ configName: 'a' });
    await app.runner.idle();
    return app.getJob(job.id)!;
  };

  it('차단·캡차·로그인 필요·구조 바뀜·시간 초과를 구분해 낸다', async () => {
    const cases: [string, FailureLike][] = [
      ['blocked', new Error('HTTP 403 Forbidden')],
      ['captcha', new Error('Cloudflare Turnstile 캡차가 떴다')],
      ['login_required', new Error('로그인이 필요하다')],
      ['structure_changed', Object.assign(new Error('selector li.item을 못 찾았다'), { code: 'SELECTOR_NOT_FOUND' })],
      ['timeout', new Error('Navigation timeout of 60000 ms exceeded')],
    ];
    for (const [kind, error] of cases) {
      const notified: string[] = [];
      const job = await runWith(async () => Promise.reject(error), config('http://x/'), notified);
      expect(job.state).toBe('failed');
      expect(job.failureKind).toBe(kind);
      expect(notified[0]).toContain(kind);
    }
    expect(classifyFailure(new Error('알 수 없는 오류'))).toBe('error');
  });

  it('도달 지점이 로그인 화면이면 0행이어도 구조 바뀜이 아니라 로그인 필요다', async () => {
    const job = await runWith(async ({ onNavigation }) => {
      onNavigation?.({ dataKey: 'products', requestedUrl: 'http://x/list', finalUrl: 'http://x/login?next=/list', statusCode: 200 });
      return result(0);
    });
    expect(job.failureKind).toBe('login_required');
  });

  it('0행은 성공이 아니다', async () => {
    const job = await runWith(async () => result(0));
    expect(job.state).toBe('failed');
    expect(job.failureKind).toBe('structure_changed');
    expect(job.error).toContain('0건');
  });

  it('견본과 값 꼴이 어긋나면 성공이 아니고, 꼴 검사를 끄면(shapeCheck:false) 통과한다', async () => {
    const shapes = { valueShapes: { price: { kind: 'number', minLength: 2, maxLength: 20, maxEmptyRatio: 0.3 } } };
    const bad = await runWith(async () => result(3, '품절'), config('http://x/', {}, shapes));
    expect(bad.state).toBe('failed');
    expect(bad.failureKind).toBe('structure_changed');
    expect(bad.error).toContain('price');

    const ok = await runWith(async () => result(3, '2,500원'), config('http://x/', {}, shapes));
    expect(ok.state).toBe('done');

    const off = await runWith(async () => result(3, '품절'), config('http://x/', { shapeCheck: false }, shapes));
    expect(off.state).toBe('done');
  });

  it('한 칸이 모든 행에서 비면 structure_changed이고, shapeCheck:false면 통과한다(0행은 그대로 실패)', async () => {
    const emptyPrice = async () => result(3, '');
    const bad = await runWith(emptyPrice);
    expect(bad.state).toBe('failed');
    expect(bad.failureKind).toBe('structure_changed');
    expect(bad.error).toContain('price');
    expect((await runWith(emptyPrice, config('http://x/', { shapeCheck: false }))).state).toBe('done');
    expect((await runWith(async () => result(0), config('http://x/', { shapeCheck: false }))).state).toBe('failed');
  });

  it('시험 수집이 견본 행의 값 꼴을 제안한다(설정에 valueShapes로 남긴다)', async () => {
    const site = await startTestSite();
    const previous = process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
    process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = 'true';
    try {
      app = new App({ dataDir: dir, env: {}, notify: async () => undefined, log: () => undefined });
      apps.push(app);
      const preview = await app.tryCrawl({ config: config(`${site.url}/`) });
      expect(preview.suggestedValueShapes.products.price.kind).toBe('number');
      expect(preview.suggestedValueShapes.products.name.kind).toBe('text');
    } finally {
      if (previous === undefined) delete process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
      else process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = previous;
      await site.close();
    }
  });
});

type FailureLike = Error;

describe('C6-3·4 사람 브라우저 길 · 제3자 요청 차단 (시험 사이트·실제 Chrome)', () => {
  let site: Awaited<ReturnType<typeof startTestSite>>;
  let previous: string | undefined;
  let dir: string;
  let app: App;

  beforeAll(async () => {
    previous = process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
    process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = 'true';
    site = await startTestSite();
  });
  afterAll(async () => {
    if (previous === undefined) delete process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
    else process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = previous;
    await site.close();
  });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crawler-c6h-'));
    app = new App({ dataDir: dir, env: {}, notify: async () => undefined, log: () => undefined });
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** 사람 브라우저 대역 — 페이지를 열어 스크립트를 한 번 돌리고 그 글을 돌려준다. */
  const runScriptInBrowser = async (url: string, script: string): Promise<string> => {
    const browser = await new PuppeteerBrowserLauncher().launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(url, { timeout: 20_000, waitUntil: 'load' });
      return await page.evaluate((code: string) => (0, eval)(code) as string, script);
    } finally {
      await browser.close();
    }
  };

  it('추출 스크립트를 내주고, 그 JSON을 받아 같은 꼴 검사·다듬기를 태운다', async () => {
    const shapes = { valueShapes: { price: { kind: 'number', minLength: 2, maxLength: 20, maxEmptyRatio: 0.3 } } };
    app.saveConfig('shop', config(`${site.url}/`, { humanBrowser: true }, shapes));
    const given = app.extractScript({ configId: 'shop' });
    expect(given.url).toBe(`${site.url}/`);
    expect(given.expect).toMatchObject({ humanBrowser: true, collections: [{ dataKey: 'products', columns: ['name', 'price'], valueShapes: true }] });

    const json = await runScriptInBrowser(given.url, given.script);
    const payload = JSON.parse(json) as { collections: { products: Record<string, string>[] } };
    expect(payload.collections.products).toEqual([
      { name: '사과', price: '1,000원' },
      { name: '배', price: '2,500원' },
      { name: '감', price: '800원' },
    ]);

    const ok = await app.submitExtraction({ jobId: given.job_id, rows: json });
    expect(ok.state).toBe('done');
    expect(ok.persisted).toBe(false); // 휘발만
    expect(ok.summary?.totalRowCount).toBe(3);
    expect(app.readFullResult(ok.id)?.collections[0]?.data).toHaveLength(3);
    // 이미 제출한 작업은 다시 받지 않는다.
    await expect(app.submitExtraction({ jobId: given.job_id, rows: json })).rejects.toMatchObject({ cause: 'not_found' });

    // 꼴 어긋남(가격 칸에 글자) — 서버 수집과 같은 실패다. 수집이 하나면 행 배열만 와도 받는다.
    const second = app.extractScript({ configId: 'shop' });
    const bad = await app.submitExtraction({ jobId: second.job_id, rows: payload.collections.products.map((r) => ({ ...r, price: '품절' })) });
    expect(bad.state).toBe('failed');
    expect(bad.failureKind).toBe('structure_changed');

    // 0행도 실패다.
    const third = app.extractScript({ configId: 'shop' });
    const empty = await app.submitExtraction({ jobId: third.job_id, rows: { collections: { products: [] } } });
    expect(empty.state).toBe('failed');
    expect(empty.error).toContain('0건');

    // 모양이 틀린 입력은 작업을 끝내지 않고 입력 오류(invalid_config)다 — 같은 작업으로 다시 제출할 수 있다.
    const fourth = app.extractScript({ configId: 'shop' });
    await expect(app.submitExtraction({ jobId: fourth.job_id, rows: { nope: 1 } })).rejects.toMatchObject({ cause: 'invalid_config' });
    expect((await app.submitExtraction({ jobId: fourth.job_id, rows: json })).state).toBe('done');
    // 없는 작업·없는 설정은 not_found.
    await expect(app.submitExtraction({ jobId: 'nope', rows: json })).rejects.toMatchObject({ cause: 'not_found' });
    expect(() => app.extractScript({ configId: 'none' })).toThrow('저장된 설정이 없다');
  });

  it('프로필 목록은 이름과 크기만 낸다', async () => {
    mkdirSync(join(dir, 'profiles', 'login-a'), { recursive: true });
    writeFileSync(join(dir, 'profiles', 'login-a', 'Cookies'), 'x'.repeat(2048));
    expect(app.listProfiles()).toEqual([{ profile: 'login-a', size_mb: 0 }]);
  });

  it('제3자(광고) 요청을 막으면 시간 초과 없이 끝나고, 끄면 광고 스크립트에 붙들려 시간 초과로 실패한다', async () => {
    const withAd = (browserOptions: Record<string, unknown>) =>
      config(`${site.url}/with-ad`, { timeout: 3_000, browserOptions: { extraBlockHosts: ['localhost'], ...browserOptions } });

    const hitsBefore = site.adHits();
    app.saveConfig('blocked', withAd({}));
    const fast = app.startSaved({ configName: 'blocked' });
    await app.runner.idle();
    expect(app.getJob(fast.id)?.state).toBe('done');
    expect(site.adHits()).toBe(hitsBefore); // 광고 호스트에 요청이 가지 않았다

    app.saveConfig('open', withAd({ blockThirdParty: false }));
    const slow = app.startSaved({ configName: 'open' });
    await app.runner.idle();
    const failed = app.getJob(slow.id)!;
    expect(failed.state).toBe('failed');
    expect(failed.failureKind).toBe('timeout');
    expect(site.adHits()).toBeGreaterThan(hitsBefore);
  }, 60_000);
});
