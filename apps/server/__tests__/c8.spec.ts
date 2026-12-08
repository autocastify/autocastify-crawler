/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { App } from '../src/app.js';
import { CrawlFailure } from '../src/errors.js';
import { createCrawlerMcpServer } from '../src/mcp-server.js';
import { startTestSite } from './helpers/test-site.js';

const config = (url: string, rowSelector = 'li.item', nameSelector = 'a.name', collectionExtra: Record<string, unknown> = {}) => ({
  title: '시험',
  url,
  collectionConfigs: [
    {
      selector: rowSelector,
      contentType: 'CONTENT',
      dataName: '상품',
      dataKey: 'products',
      extractionSpecs: [
        { selector: nameSelector, contentType: 'TEXT', dataName: '이름', dataType: 'STRING', dataKey: 'name' },
        { selector: 'span.price', contentType: 'TEXT', dataName: '가격', dataType: 'STRING', dataKey: 'price' },
      ],
      ...collectionExtra,
    },
  ],
});

describe('C8a 시험 수집(try_collect) 계약 (시험 사이트·실제 Chrome)', () => {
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
    dir = mkdtempSync(join(tmpdir(), 'crawler-c8-'));
    app = new App({ dataDir: dir, env: {}, notify: async () => undefined, log: () => undefined });
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const connect = async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createCrawlerMcpServer(app).connect(serverSide);
    const client = new Client({ name: 't', version: '1' });
    await client.connect(clientSide);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
      return result.isError === true ? { schemaError: result.content[0]!.text } : (JSON.parse(result.content[0]!.text) as Record<string, never>);
    };
    return { client, call };
  };

  it('맞는 설정(timeout·maxConcurrency 없음)은 ok:true에 행 수와 작은 앞 행을 낸다', async () => {
    const { client, call } = await connect();
    const out = await call('try_collect', { config: config(`${site.url}/`) });
    expect(out).toMatchObject({ ok: true, rows_total: 3 });
    const collections = (out as unknown as { collections: { rowCount: number; head: unknown[] }[] }).collections;
    expect(collections[0]!.rowCount).toBe(3);
    expect(collections[0]!.head.length).toBeLessThanOrEqual(5);
    expect(out).toHaveProperty('suggestedValueShapes');
    await client.close();
  }, 60_000);

  it('틀린 칸 선택자·틀린 행 선택자는 structure_changed로 낸다', async () => {
    const { client, call } = await connect();
    expect(await call('try_collect', { config: config(`${site.url}/`, 'li.item', 'p.nope') })).toMatchObject({ ok: false, cause: 'structure_changed' });
    const wrongRow = await call('try_collect', { config: config(`${site.url}/`, 'li.nope') });
    expect(wrongRow).toMatchObject({ ok: false, cause: 'structure_changed' });
    expect((wrongRow as unknown as { message: string }).message).toBeTruthy();
    await client.close();
  }, 120_000);

  it('한 칸이 모든 행에서 비면 try_collect도 structure_changed이고, shapeCheck:false면 ok다', async () => {
    const { client, call } = await connect();
    const bad = config(`${site.url}/`, 'li.item', 'p.nope');
    expect(await call('try_collect', { config: bad })).toMatchObject({ ok: false, cause: 'structure_changed' });
    expect(await call('try_collect', { config: { ...bad, shapeCheck: false } })).toMatchObject({ ok: true, rows_total: 3 });
    await client.close();
  }, 120_000);

  it('quality requiredFields·onViolation:fail을 어기면 structure_changed다', async () => {
    await expect(app.tryCrawl({ config: config(`${site.url}/`, 'li.item', 'a.name', { quality: { requiredFields: ['nope'], onViolation: 'fail' } }) })).rejects.toBeInstanceOf(CrawlFailure);
  }, 60_000);

  it('config_schema는 timeout·maxConcurrency를 필수로 적지 않고, 빠진 설정을 저장할 수 있다', async () => {
    const { client, call } = await connect();
    const schema = (await call('config_schema')) as unknown as { schema: { required: string[] } };
    expect(schema.schema.required).not.toContain('timeout');
    expect(schema.schema.required).not.toContain('maxConcurrency');
    expect(JSON.stringify(schema.schema)).toMatch(/BROWSER/); // paginationSpec 설명
    expect(await call('save_config', { config: config(`${site.url}/`), config_id: 'short' })).toMatchObject({ ok: true });
    await client.close();
  });
});
