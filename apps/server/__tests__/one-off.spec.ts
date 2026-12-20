/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-20
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { App } from '../src/app.js';
import type { CrawlExecutor } from '../src/job-runner.js';
import { createCrawlerMcpServer } from '../src/mcp-server.js';

const config = (extra: Record<string, unknown> = {}) => ({
  title: '일회용',
  url: 'http://127.0.0.1/fixed',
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
const rows = (n: number) => Array.from({ length: n }, (_, i) => [{ contentType: 'TEXT', dataKey: 'name', dataName: '이름', dataType: 'STRING', dataValue: `상품-${i}` }]);
const fake: CrawlExecutor = async () => [{ dataName: '상품', dataKey: 'products', createdAt: new Date(), contentType: 'CONTENT', extractions: rows(3) }] as never;

describe('일회용 수집 — 저장하지 않은 설정 본문으로 collect', () => {
  let dir: string;
  let app: App;
  let call: (name: string, args?: Record<string, unknown>) => Promise<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'crawler-oneoff-'));
    app = new App({ dataDir: dir, env: {}, execute: fake, notify: async () => undefined, log: () => undefined });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createCrawlerMcpServer(app).connect(serverSide);
    const client = new Client({ name: 't', version: '1' });
    await client.connect(clientSide);
    call = async (name, args = {}) => JSON.parse(((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0]!.text);
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('config 본문으로 연 collect가 설정을 저장하지 않고 done까지 가며 job_result로 행을 읽는다', async () => {
    const started = await call('collect', { config: config() });
    expect(started).toMatchObject({ state: 'queued', saved: false, one_off: true });
    await app.runner.idle();
    expect(await call('job_status', { job_id: started.job_id })).toMatchObject({ state: 'done' });
    expect(await call('job_result', { job_id: started.job_id })).toMatchObject({ ok: true, rows_total: 3 });
    expect(app.store.listConfigs()).toEqual([]);
  });

  it('설정의 saveResult가 켜져 있어도 결과를 남기지 않는다', async () => {
    const started = await call('collect', { config: config({ saveResult: true }) });
    expect(started.saved).toBe(false);
    await app.runner.idle();
  });

  it('저장된 설정 collect(config_id)는 그대로 돈다', async () => {
    app.saveConfig('a', config());
    const started = await call('collect', { config_id: 'a' });
    expect(started.one_off).toBeUndefined();
    await app.runner.idle();
    expect(await call('job_status', { job_id: started.job_id })).toMatchObject({ state: 'done' });
  });

  it('config_id와 config 둘 다·둘 다 없음·틀린 본문은 입력 오류다', async () => {
    app.saveConfig('a', config());
    expect(await call('collect', { config_id: 'a', config: config() })).toMatchObject({ ok: false });
    expect(await call('collect', {})).toMatchObject({ ok: false });
    expect(await call('collect', { config: { title: 'x' } })).toMatchObject({ ok: false });
  });
});
