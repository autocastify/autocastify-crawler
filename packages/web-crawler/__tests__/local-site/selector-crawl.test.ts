/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { CollectionConfig, WebCrawlerConfig } from '../../src/types/web-crawler.type.js';
import { executeWebCrawler } from '../../src/web-crawler-runtime.js';

/** 저장소 안에서 띄우는 시험 사이트다 — 남의 페이지에 기대지 않는다. */
const PAGE = `<!doctype html><html><body>
<ul id="products">
  <li class="item"><a class="name" href="/p/1">사과</a><span class="price">1,000원</span></li>
  <li class="item"><a class="name" href="/p/2">배</a><span class="price">2,500원</span></li>
  <li class="item"><a class="name" href="/p/3">감</a><span class="price">800원</span></li>
</ul>
</body></html>`;

const collection: CollectionConfig = {
  selector: 'li.item',
  contentType: 'CONTENT',
  dataName: '상품',
  dataKey: 'products',
  extractionSpecs: [
    { selector: 'a.name', contentType: 'TEXT', dataName: '이름', dataType: 'STRING', dataKey: 'name' },
    { selector: 'span.price', contentType: 'TEXT', dataName: '가격', dataType: 'STRING', dataKey: 'price' },
  ],
};

describe('시험 사이트에서 선택자 수집 — AI·안드로이드 구현 없이', () => {
  let server: Server;
  let origin: string;
  const profileDir = mkdtempSync(join(tmpdir(), 'crawler-profile-'));
  const previousAllow = process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;

  beforeAll(async () => {
    process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = 'true';
    server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(PAGE);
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

  const rowsOf = (results: Awaited<ReturnType<typeof executeWebCrawler>>) =>
    results[0]!.extractions.map((row) => row.map((cell) => cell.dataValue));

  it('HTML 소스는 브라우저 없이 받아 선택자로 행을 뽑는다', async () => {
    const config: WebCrawlerConfig = { title: '시험', url: `${origin}/`, timeout: 5000, source: { type: 'HTML' }, collectionConfigs: [collection] };
    const results = await executeWebCrawler({ config });

    expect(rowsOf(results)).toEqual([
      ['사과', '1,000원'],
      ['배', '2,500원'],
      ['감', '800원'],
    ]);
  });

  it('브라우저 소스도 같은 선택자로 같은 행을 뽑는다', async () => {
    const config: WebCrawlerConfig = { title: '시험', url: `${origin}/`, timeout: 20_000, collectionConfigs: [collection] };
    const results = await executeWebCrawler({ config, browserOptions: { headless: true, userDataDir: profileDir } });

    expect(rowsOf(results)).toEqual([
      ['사과', '1,000원'],
      ['배', '2,500원'],
      ['감', '800원'],
    ]);
  }, 60_000);
});
