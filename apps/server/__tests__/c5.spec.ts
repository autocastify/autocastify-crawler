/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { App, type JobView } from '../src/app.js';
import { findConfigs } from '../src/config-find.js';
import { cookieMatches } from '../src/file-download.js';
import type { CrawlExecutor } from '../src/job-runner.js';
import { startTestSite } from './helpers/test-site.js';

const DAY = 24 * 60 * 60 * 1000;

const collection = (extra: unknown[] = []) => ({
  selector: 'li.item',
  contentType: 'CONTENT',
  dataName: '상품',
  dataKey: 'products',
  extractionSpecs: [{ selector: 'a.name', contentType: 'TEXT', dataName: '이름', dataType: 'STRING', dataKey: 'name' }, ...extra],
});
const config = (url: string, extra: Record<string, unknown> = {}, specs: unknown[] = []) => ({
  title: '시험',
  url,
  timeout: 20_000,
  maxConcurrency: 1,
  collectionConfigs: [collection(specs)],
  ...extra,
});
const rows = (n: number) => Array.from({ length: n }, (_, i) => [{ contentType: 'TEXT', dataKey: 'name', dataName: '이름', dataType: 'STRING', dataValue: `상품-${i}` }]);
const fake: CrawlExecutor = async () => [{ dataName: '상품', dataKey: 'products', createdAt: new Date(), contentType: 'CONTENT', extractions: rows(3) }] as never;

/** 디렉터리 안 파일을 모두 센다(없으면 0). */
function countFiles(dir: string): number {
  if (!existsSync(dir)) return 0;
  return readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? countFiles(join(dir, e.name)) : 1), 0);
}

describe('C5-2 설정 찾기 — 모델 없이 주소·호스트·낱말로', () => {
  const configs = [
    { name: 'news', title: '뉴스 목록', url: 'https://news.example.com/list?page=${page}' },
    { name: 'shop', title: '쇼핑', url: 'https://shop.example.com/search?q=${query}' },
    { name: 'shop-detail', title: '상품 상세', url: 'https://shop.example.com/item/${id}' },
  ];

  it('주소가 템플릿에 맞으면 url, 같은 호스트면 host, 낱말이면 word 순이다', () => {
    const byUrl = findConfigs(configs, { url: 'https://shop.example.com/item/42' });
    expect(byUrl.map((m) => [m.name, m.by])).toEqual([['shop-detail', 'url'], ['shop', 'host']]);
    expect(findConfigs(configs, { host: 'NEWS.example.com' }).map((m) => m.name)).toEqual(['news']);
    expect(findConfigs(configs, { word: '쇼핑' }).map((m) => [m.name, m.by])).toEqual([['shop', 'word']]);
  });

  it('맞는 것이 없으면 빈 목록이다(「없음」)', () => {
    expect(findConfigs(configs, { url: 'https://other.example.org/x' })).toEqual([]);
    expect(findConfigs(configs, { word: '없는낱말' })).toEqual([]);
    expect(findConfigs(configs, {})).toEqual([]);
  });
});

describe('쿠키 맞추기', () => {
  it('도메인·경로·secure가 맞을 때만 붙는다', () => {
    const cookie = { name: 'a', value: '1', domain: '.example.com', path: '/app', secure: true };
    expect(cookieMatches(cookie, new URL('https://x.example.com/app/f'))).toBe(true);
    expect(cookieMatches(cookie, new URL('http://x.example.com/app/f'))).toBe(false);
    expect(cookieMatches(cookie, new URL('https://x.example.com/other'))).toBe(false);
    expect(cookieMatches(cookie, new URL('https://example.org/app'))).toBe(false);
  });
});

describe('C5-1·3 저장된 설정으로 수집 · 기본 휘발 · 저장+보존', () => {
  let dir: string;
  let app: App;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crawler-c5-'));
    app = new App({ dataDir: dir, env: {}, execute: fake, notify: async () => undefined, log: () => undefined });
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const run = async (input: Parameters<App['startSaved']>[0]): Promise<JobView> => {
    const job = app.startSaved(input);
    await app.runner.idle();
    return app.getJob(job.id)!;
  };

  it('설정 이름 + 주소 인자·검색어로 수집하고 query는 args.query로 들어간다', async () => {
    const seen: unknown[] = [];
    app = new App({ dataDir: dir, env: {}, execute: async ({ config: c }) => (seen.push(c.args), []), notify: async () => undefined, log: () => undefined });
    app.saveConfig('shop', config('https://shop.example.com/search?q=${query}&p=${page}'));
    await run({ configName: 'shop', args: { page: 2 }, query: '사과' });
    expect(seen).toEqual([{ page: 2, query: '사과' }]);
  });

  it('기본은 휘발 — 결과·파일을 DB·디스크에 남기지 않고, 메모리에서 읽히다가 시간이 지나면 사라진다', async () => {
    app.saveConfig('a', config('http://127.0.0.1/'));
    const done = await run({ configName: 'a' });
    expect(done).toMatchObject({ state: 'done', persisted: false, expiresAt: null, resultGone: null });
    expect(done.summary).toMatchObject({ totalRowCount: 3, file: null, filesKept: false });
    expect(app.readFullResult(done.id)?.collections[0]!.data).toHaveLength(3);

    // 디스크: 결과 파일도, 받은 파일도, 임시 파일도 없다.
    expect(countFiles(join(dir, 'results'))).toBe(0);
    expect(countFiles(join(dir, 'downloads'))).toBe(0);
    expect(countFiles(join(dir, 'tmp'))).toBe(0);
    // DB: 요약이 없다(작업 기록만).
    expect(app.store.getJob(done.id)!.summary).toBeNull();

    // 보관 시간이 지나면 읽을 수 없다.
    app.sweep(new Date(Date.now() + DAY));
    const gone = app.getJob(done.id)!;
    expect(gone.summary).toBeNull();
    expect(gone.resultGone).toContain('휘발');
    expect(app.readFullResult(done.id)).toBeUndefined();
  });

  it('호출 인자 save나 설정 saveResult를 켜면 남긴다', async () => {
    app.saveConfig('a', config('http://127.0.0.1/'));
    const byArg = await run({ configName: 'a', save: true });
    expect(byArg.persisted).toBe(true);
    expect(existsSync(byArg.summary!.file!)).toBe(true);

    app.saveConfig('b', config('http://127.0.0.1/', { saveResult: true }));
    expect((await run({ configName: 'b' })).persisted).toBe(true);
    // 호출 인자가 설정보다 우선한다.
    expect((await run({ configName: 'b', save: false })).persisted).toBe(false);
  });

  it('저장 + 보존 1일이면 하루 뒤 정리 대상이 되어 결과 파일이 지워진다', async () => {
    app.saveConfig('a', config('http://127.0.0.1/', { resultRetentionDays: 1 }));
    const done = await run({ configName: 'a', save: true });
    const file = done.summary!.file!;
    expect(existsSync(file)).toBe(true);
    const expires = new Date(done.expiresAt!).getTime();
    expect(expires - Date.now()).toBeGreaterThan(DAY - 60_000);
    expect(expires - Date.now()).toBeLessThanOrEqual(DAY);

    expect(app.sweep(new Date())).toBe(0); // 아직 보존 기간 안
    expect(existsSync(file)).toBe(true);
    expect(app.sweep(new Date(Date.now() + 2 * DAY))).toBe(1);
    expect(existsSync(file)).toBe(false);
    expect(app.getJob(done.id)).toMatchObject({ purged: true, summary: null, resultGone: '보존 기간이 지나 지웠다' });
    expect(app.sweep(new Date(Date.now() + 3 * DAY))).toBe(0);
  });

  it('보존 0은 영구라 정리하지 않고, 생략하면 30일이다', async () => {
    app.saveConfig('forever', config('http://127.0.0.1/', { resultRetentionDays: 0 }));
    app.saveConfig('default', config('http://127.0.0.1/'));
    const forever = await run({ configName: 'forever', save: true });
    const byDefault = await run({ configName: 'default', save: true });
    expect(forever.expiresAt).toBeNull();
    expect(Math.round((new Date(byDefault.expiresAt!).getTime() - Date.now()) / DAY)).toBe(30);
    app.sweep(new Date(Date.now() + 365 * DAY));
    expect(existsSync(forever.summary!.file!)).toBe(true);
    expect(existsSync(byDefault.summary!.file!)).toBe(false);
  });
});

describe('C5-4 파일 받기 — 로컬 시험 사이트, 실제 Chrome(로그인 쿠키는 프로필에서)', () => {
  let dir: string;
  let app: App;
  let site: Awaited<ReturnType<typeof startTestSite>>;
  const previous = process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;

  const fileSpec = { selector: 'a.file', contentType: 'FILE', dataName: '첨부', dataType: 'STRING', dataKey: 'attach', download: true };

  beforeAll(async () => {
    process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = 'true';
    site = await startTestSite();
  });
  afterAll(async () => {
    if (previous === undefined) delete process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
    else process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = previous;
    await site.close();
  });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crawler-c5dl-'));
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const run = async (input: Parameters<App['startSaved']>[0]) => {
    const job = app.startSaved(input);
    await app.runner.idle();
    return app.getJob(job.id)!;
  };

  it('저장: 그 프로필의 로그인(쿠키) 그대로 받아 데이터 폴더 아래에 두고, 행에 원래 주소와 로컬 경로를 함께 싣는다', async () => {
    app = new App({ dataDir: dir, env: {}, notify: async () => undefined, log: () => undefined });
    app.saveConfig('a', config(`${site.url}/`, {}, [fileSpec]));
    const done = await run({ configName: 'a', save: true });
    expect(done.state).toBe('done');

    const full = app.readFullResult(done.id)!;
    const data = full.collections[0]!.data;
    expect(data).toHaveLength(3);
    for (const row of data) {
      expect(String(row.attach)).toMatch(new RegExp(`^${site.url}/files/[ab]\\.txt$`)); // 원래 주소(절대)
      const local = String(row.attach_localPath);
      expect(local.startsWith(join(dir, 'downloads', done.id))).toBe(true);
      expect(readFileSync(local, 'utf8')).toBe(String(row.attach).endsWith('a.txt') ? 'file-a' : 'file-b');
      expect(row.attach_downloadError).toBeUndefined();
    }
    // 같은 주소는 한 번만 받는다(a.txt 두 번 나오지만 파일은 둘).
    expect(full.files).toHaveLength(2);
    expect(done.summary).toMatchObject({ fileCount: 2, filesKept: true });

    // 보존 기간(기본 30일)이 지나면 받은 파일도 지워진다.
    app.sweep(new Date(Date.now() + 31 * DAY));
    expect(countFiles(join(dir, 'downloads'))).toBe(0);
  });

  it('휘발: 임시 폴더에 받고 수집이 끝나면 지운다 — 결과·파일이 하나도 남지 않는다', async () => {
    app = new App({ dataDir: dir, env: {}, notify: async () => undefined, log: () => undefined });
    app.saveConfig('a', config(`${site.url}/`, {}, [fileSpec]));
    const done = await run({ configName: 'a' });
    expect(done.state).toBe('done');
    const data = app.readFullResult(done.id)!.collections[0]!.data;
    expect(data.every((row) => String(row.attach_localPath) !== '' && row.attach_downloadError === undefined)).toBe(true); // 받아졌지만
    expect(done.summary).toMatchObject({ fileCount: 2, filesKept: false });
    expect(countFiles(join(dir, 'tmp'))).toBe(0); // 끝에 지웠다
    expect(countFiles(join(dir, 'downloads'))).toBe(0);
    expect(countFiles(join(dir, 'results'))).toBe(0);
  });

  it('로그인이 없으면(브라우저가 없는 HTML 소스라 쿠키가 없다) 파일 칸에 사유만 남고 수집은 성공한다', async () => {
    app = new App({ dataDir: dir, env: {}, notify: async () => undefined, log: () => undefined });
    app.saveConfig('a', config(`${site.url}/`, { source: { type: 'HTML' } }, [fileSpec]));
    const done = await run({ configName: 'a', save: true });
    expect(done.state).toBe('done');
    const data = app.readFullResult(done.id)!.collections[0]!.data;
    expect(data[0]).toMatchObject({ attach_localPath: null, attach_downloadError: 'HTTP 401' });
    expect(countFiles(join(dir, 'downloads'))).toBe(0);
  });

  it('download를 켜지 않은 FILE 칸은 받지 않는다', async () => {
    app = new App({ dataDir: dir, env: {}, notify: async () => undefined, log: () => undefined });
    app.saveConfig('a', config(`${site.url}/`, {}, [{ ...fileSpec, download: undefined }]));
    const done = await run({ configName: 'a', save: true });
    const row = app.readFullResult(done.id)!.collections[0]!.data[0]!;
    expect(row.attach).toBe('/files/a.txt');
    expect(row.attach_localPath).toBeUndefined();
    expect(done.summary!.fileCount).toBe(0);
  });
});
