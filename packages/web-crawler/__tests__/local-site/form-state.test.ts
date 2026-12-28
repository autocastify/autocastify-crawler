/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-28
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { CrawlerPage } from '../../src/core/browser-port.js';
import { DefaultWebCrawlerCollector } from '../../src/core/web-crawler-collector.class.js';
import type { CollectionConfig, WebCrawlerConfig } from '../../src/types/web-crawler.type.js';
import { executeWebCrawler } from '../../src/web-crawler-runtime.js';

const LONG = '가'.repeat(100);

/** HTML에 적힌 첫 값과 스크립트가 바꾼 값을 다르게 둔 조회 화면이다. */
const searchPage = (hour: string) => `<!doctype html><html><body>
<form>
  <label for="from">시작 시각</label>
  <select id="from" name="from"><option value="0" selected>00:00</option><option value="16">16:00</option><option value="17">17:00</option></select>
  <label>날짜 <input type="date" id="day" value="2026-01-01"></label>
  <label>정렬 <select name="sort"><option>이름</option><option>가격</option></select></label>
  <select multiple aria-label="구분" name="kinds"><option selected>국내</option><option selected>국제</option></select>
  <input type="search" name="q" title="검색어" value="">
  <input type="text" name="long" aria-label="${LONG}" value="${LONG}">
  <input type="radio" name="way" id="go" value="go" checked style="display:none"><label for="go">편도</label>
  <input type="checkbox" name="direct" aria-label="직항" checked>
  <input type="checkbox" name="off" aria-label="꺼짐">
  <input type="checkbox" name="gone" checked style="display:none">
  <input type="password" name="pw" value="secret">
  <input type="hidden" name="token" value="abc">
  <input type="email" name="mail" value="a@example.com">
  <input type="tel" name="phone" value="010-0000-0000">
  <input type="text" name="user" autocomplete="username" value="someone">
  <input type="text" name="card" autocomplete="billing cc-number" value="4111">
  <input type="text" name="empty" value="   ">
  <input type="text" name="link" value="https://example.com/x">
  <textarea name="memo">메모</textarea>
  <select name="invisible" style="display:none"><option>안 보임</option></select>
  <select name="clipped" style="position:absolute;left:-9999px"><option>화면 밖</option></select>
</form>
<ul><li class="item"><span class="name">사과</span></li></ul>
<nav><a class="page">2</a></nav>
<script>
  document.getElementById('from').selectedIndex = ${hour === '17' ? 2 : 1};
  document.getElementById('day').value = '2026-12-28';
</script>
</body></html>`;

const manyPage = `<!doctype html><html><body>
${Array.from({ length: 40 }, (_, index) => `<input type="number" name="n${index}" value="${index}">`).join('')}
<ul><li class="item"><span class="name">사과</span></li></ul>
</body></html>`;

const collection: CollectionConfig = {
  selector: 'li.item',
  contentType: 'CONTENT',
  dataName: '상품',
  dataKey: 'products',
  captureFormState: true,
  extractionSpecs: [{ selector: 'span.name', contentType: 'TEXT', dataName: '이름', dataType: 'STRING', dataKey: 'name' }],
};

describe('captureFormState — 화면 조회 조건', () => {
  let server: Server;
  let origin: string;
  const profileDir = mkdtempSync(join(tmpdir(), 'crawler-profile-'));
  const previousAllow = process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
  const browserOptions = { headless: true, userDataDir: profileDir };

  beforeAll(async () => {
    process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = 'true';
    server = createServer((request, response) => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(request.url === '/many' ? manyPage : searchPage(request.url?.includes('page=') ? '17' : '16'));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    if (previousAllow === undefined) delete process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
    else process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = previousAllow;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(profileDir, { recursive: true, force: true });
  });

  const config = (path: string, overrides: Partial<CollectionConfig> = {}): WebCrawlerConfig => ({
    title: '시험',
    url: `${origin}${path}`,
    timeout: 20_000,
    collectionConfigs: [{ ...collection, ...overrides }],
  });

  it('살아 있는 화면의 값을 내고 싣지 않는 칸은 뺀다', async () => {
    const [result] = await executeWebCrawler({ config: config('/'), browserOptions });

    expect(result!.formState).toEqual([
      { name: 'from', label: '시작 시각', type: 'select', value: '16:00' },
      { name: 'day', label: '날짜', type: 'date', value: '2026-12-28' },
      { name: 'sort', label: '정렬', type: 'select', value: '이름' },
      { name: 'kinds', label: '구분', type: 'select', value: '국내, 국제' },
      { name: 'long', label: '가'.repeat(80), type: 'text', value: '가'.repeat(80) },
      { name: 'way', label: '편도', type: 'radio', value: 'go' },
      { name: 'direct', label: '직항', type: 'checkbox', value: 'on' },
    ]);
  }, 60_000);

  it('30칸까지만 싣는다', async () => {
    const [result] = await executeWebCrawler({ config: config('/many'), browserOptions });

    expect(result!.formState).toHaveLength(30);
  }, 60_000);

  it('쪽을 넘기며 모아도 첫 화면의 값이다', async () => {
    const paginationSpec = {
      selector: 'a.page',
      baseUrl: `${origin}/?page=\${page_number}`,
      limit: 1,
      extractionSpec: { selector: '', contentType: 'TEXT' as const, dataName: '쪽', dataType: 'STRING' as const, dataKey: 'page' },
    };
    const [result] = await executeWebCrawler({ config: config('/', { paginationSpec }), browserOptions });

    expect(result!.extractions).toHaveLength(2);
    expect(result!.formState?.[0]?.value).toBe('16:00');
  }, 60_000);

  it('설정을 안 주면 결과에 formState 칸이 없다', async () => {
    const [result] = await executeWebCrawler({ config: config('/', { captureFormState: undefined }), browserOptions });

    expect(result).not.toHaveProperty('formState');
  }, 60_000);

  it('HTML 소스는 내지 않는다', async () => {
    const [result] = await executeWebCrawler({ config: { ...config('/'), source: { type: 'HTML' } } });

    expect(result!.extractions).toHaveLength(1);
    expect(result).not.toHaveProperty('formState');
  });

  it('읽기가 실패해도 행은 그대로 낸다', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const rows = [[{ dataKey: 'name', dataName: '이름', dataValue: '사과' }]];
    const collector = new DefaultWebCrawlerCollector({ process: async () => rows as never });
    const page = {
      url: () => origin,
      waitForSelector: async () => undefined,
      evaluate: async () => {
        throw new Error('읽기 실패');
      },
    } as unknown as CrawlerPage;

    const result = await collector.process(page, collection);

    expect(result.extractions).toEqual(rows);
    expect(result).not.toHaveProperty('formState');
    warn.mockRestore();
  });
});
