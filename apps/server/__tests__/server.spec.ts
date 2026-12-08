/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWebCrawlerConfigRequestSchema } from '@autocast/web-crawler';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { App, PrefixedEnvSecretResolver } from '../src/app.js';
import { applyDataDirEnv, resolveDataDir, resolveProfileDir } from '../src/data-dir.js';
import { startHttpServer, type HttpHandle } from '../src/http-server.js';
import type { CrawlExecutor } from '../src/job-runner.js';
import { CONFIG_EXAMPLES, createCrawlerMcpServer, WRITE_TOOLS } from '../src/mcp-server.js';
import { createNotifier, type Notification } from '../src/notify.js';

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

/** 행 7개를 낸 것처럼 꾸민 수집 결과다. */
const rows = (n: number) => Array.from({ length: n }, (_, i) => [{ dataKey: 'name', dataName: '이름', dataType: 'STRING', dataValue: `상품-${i}-${'x'.repeat(300)}` }]);
const fakeExecutor = (delayMs: number): CrawlExecutor => async () => {
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  return [{ dataName: '상품', dataKey: 'products', createdAt: new Date(), contentType: 'CONTENT', extractions: rows(7) }] as never;
};

describe('데이터 폴더', () => {
  it('CRAWLER_DATA_DIR → HIVE_APP_DATA → OS 폴더 순이다', () => {
    expect(resolveDataDir({ CRAWLER_DATA_DIR: '/d', HIVE_APP_DATA: '/h' }, 'linux', '/home/u')).toBe('/d');
    expect(resolveDataDir({ HIVE_APP_DATA: '/h' }, 'linux', '/home/u')).toBe(join('/h', 'crawler'));
    expect(resolveDataDir({}, 'linux', '/home/u')).toBe(join('/home/u', '.local', 'share', 'autocastify-crawler'));
    expect(resolveDataDir({ XDG_DATA_HOME: '/x' }, 'linux', '/home/u')).toBe(join('/x', 'autocastify-crawler'));
    expect(resolveDataDir({}, 'darwin', '/Users/u')).toBe(join('/Users/u', 'Library', 'Application Support', 'autocastify-crawler'));
    expect(resolveDataDir({ APPDATA: 'C:\\Roaming' }, 'win32', 'C:\\Users\\u')).toBe(join('C:\\Roaming', 'autocastify-crawler'));
  });

  it('추출 계획 폴더·관문 파일 기본 위치를 데이터 폴더 아래로 모으되, 이미 준 값이 이긴다', () => {
    const env: NodeJS.ProcessEnv = { AUTOCAST_OUTBOUND_HOSTS_FILE: '/given/hosts.json' };
    applyDataDirEnv(env, '/d');
    expect(env).toEqual({
      AUTOCAST_EXTRACT_CORPUS_DIR: join('/d', 'extract-corpus'),
      AUTOCAST_OUTBOUND_PAUSES_FILE: join('/d', 'outbound', 'pauses.json'),
      AUTOCAST_OUTBOUND_HOSTS_FILE: '/given/hosts.json',
    });
  });

  it('프로필은 설정이 적은 경로가 아니라 이름만 취해 데이터 폴더 아래에 둔다', () => {
    expect(resolveProfileDir('/d')).toBe(join('/d', 'profiles', 'default'));
    expect(resolveProfileDir('/d', '/etc/passwd/../login-a')).toBe(join('/d', 'profiles', 'login-a'));
    expect(resolveProfileDir('/d', '..\\..\\evil')).toBe(join('/d', 'profiles', 'evil'));
    expect(resolveProfileDir('/d', '..')).toBe(join('/d', 'profiles', 'default'));
  });
});

describe('시크릿 — CRAWLER_SECRET_ 접두어만 내준다', () => {
  it('접두어 없는 이름(HOME·토큰 등)은 거절한다', async () => {
    const resolver = new PrefixedEnvSecretResolver({ HOME: '/home/u', CRAWLER_SECRET_A: 'v' });
    await expect(resolver.resolve('HOME')).rejects.toMatchObject({ code: 'SECRET_NOT_ALLOWED' });
    await expect(resolver.resolve('CRAWLER_SECRET_A')).resolves.toBe('v');
    await expect(resolver.resolve('CRAWLER_SECRET_B')).rejects.toMatchObject({ code: 'SECRET_MISSING' });
  });
});

describe('알림', () => {
  it('HIVE_APP_API가 없으면 아무것도 하지 않는다', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    await createNotifier({})({ title: 't', body: 'b', level: 'info' });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('있으면 /v1/notify로 Bearer와 함께 POST한다', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await createNotifier({ HIVE_APP_API: 'http://127.0.0.1:1/', HIVE_APP_TOKEN: 'tok' })({ title: 't', body: 'b', level: 'error' });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:1/v1/notify');
    expect((init as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok' });
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ title: 't', body: 'b', level: 'error' });
    fetchSpy.mockRestore();
  });
});

describe('수집 서버 — 작업 id → 알림 → 결과 읽기', () => {
  let dir: string;
  let app: App;
  let notes: Notification[];
  let http: HttpHandle | undefined;

  /** 설정을 저장하고 저장된 설정으로 수집을 낸다(남기는 쪽 — 기본 휘발은 c5.spec.ts가 본다). */
  const start = (config: unknown = CONFIG, options: { save?: boolean; query?: string } = {}) => (app.saveConfig('a', config), app.startSaved({ configName: 'a', save: true, ...options }));

  const make = (execute: CrawlExecutor) => {
    app = new App({ dataDir: dir, env: {}, execute, notify: async (n) => void notes.push(n), log: () => undefined });
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crawler-server-'));
    notes = [];
  });
  afterEach(async () => {
    await http?.close();
    http = undefined;
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('시작은 작업 id를 바로 돌려주고, 끝나면 알림이 가고, 결과는 작게 + 전체는 파일에 있다', async () => {
    // 벽시계 대신 상태로 판정한다 — start가 돌아온 시점에 실행기가 아직 끝나지 않았어야 「바로 돌려준다」다.
    const inner = fakeExecutor(150);
    let finished = 0;
    make(async (...args) => {
      const out = await inner(...args);
      finished += 1;
      return out;
    });
    const job = start();
    expect(finished).toBe(0);
    expect(job.state).toBe('queued');
    expect(notes).toHaveLength(0);

    await app.runner.idle();
    const done = app.getJob(job.id)!;
    expect(done.state).toBe('done');
    expect(notes).toEqual([{ title: '수집 끝: 시험', body: `7행 — 작업 ${job.id}`, level: 'info' }]);

    const summary = done.summary!;
    expect(summary.totalRowCount).toBe(7);
    expect(summary.collections[0]!.rowCount).toBe(7);
    expect(summary.collections[0]!.head).toHaveLength(5);
    expect(String(summary.collections[0]!.head[0]!.name ?? Object.values(summary.collections[0]!.head[0]!)[0]).length).toBeLessThan(250);
    expect(summary.file!.startsWith(dir)).toBe(true);
    const full = JSON.parse(readFileSync(summary.file!, 'utf8')) as { collections: { data: unknown[] }[] };
    expect(full.collections[0]!.data).toHaveLength(7);
  });

  it('실패하면 failed + 사유 + 오류 알림', async () => {
    make(async () => {
      throw new Error('접속 실패');
    });
    const job = start();
    await app.runner.idle();
    expect(app.getJob(job.id)).toMatchObject({ state: 'failed', error: '접속 실패', failureKind: 'error' });
    expect(notes[0]).toMatchObject({ level: 'error', title: '수집 실패(error): 시험' });
  });

  it('프로필은 데이터 폴더 아래로 고정되어 실행기에 넘어간다', async () => {
    const seen: string[] = [];
    make(async ({ browserOptions }) => (seen.push(browserOptions.userDataDir ?? ''), []));
    start({ ...CONFIG, browserOptions: { userDataDir: '/etc/elsewhere' } });
    await app.runner.idle();
    expect(seen[0]).toBe(join(dir, 'profiles', 'elsewhere'));
  });

  it('틀린 설정·없는 설정 이름은 거절한다', () => {
    make(fakeExecutor(0));
    expect(() => app.saveConfig('a', { title: 'x' })).toThrow('설정이 맞지 않다');
    expect(() => app.startSaved({ configName: 'nope' })).toThrow('저장된 설정이 없다');
    expect(() => app.saveConfig('../x', CONFIG)).toThrow('설정 이름');
  });

  it('HTTP: 127.0.0.1에만 묶고, 설정 저장 → 수집 → 상태 → 결과가 돈다', async () => {
    make(fakeExecutor(50));
    http = await startHttpServer(app, 0, () => undefined);
    const base = `http://127.0.0.1:${http.port}`;
    const call = (path: string, init?: RequestInit) => fetch(`${base}${path}`, init);

    expect((await call('/health')).status).toBe(200);
    expect((await call('/v1/configs/a', { method: 'PUT', body: JSON.stringify(CONFIG) })).status).toBe(200);
    expect(((await (await call('/v1/configs')).json()) as { configs: unknown[] }).configs).toHaveLength(1);

    const started = await call('/v1/crawls/saved', { method: 'POST', body: JSON.stringify({ configName: 'a', save: true }) });
    expect(started.status).toBe(202);
    const { id } = (await started.json()) as { id: string };
    expect(((await (await call(`/v1/crawls/${id}/result`)).json()) as { state: string }).state).toMatch(/queued|running/);
    await app.runner.idle();
    expect(((await (await call(`/v1/crawls/${id}`)).json()) as { state: string }).state).toBe('done');
    const result = (await (await call(`/v1/crawls/${id}/result`)).json()) as { collections: { data: unknown[] }[] };
    expect(result.collections[0]!.data).toHaveLength(7);

    expect((await call('/v1/crawls/saved', { method: 'POST', body: '{' })).status).toBe(400);
    // 브라우저가 보낸 요청(Origin)과 엉뚱한 Host는 거절한다.
    expect((await call('/health', { headers: { origin: 'http://evil.example' } })).status).toBe(403);
    // fetch는 Host를 못 바꾸므로 http.request로 직접 보낸다.
    const hostStatus = await new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: http!.port, path: '/health', headers: { host: 'evil.example' } }, (res) => (res.resume(), resolve(res.statusCode ?? 0)));
      req.on('error', reject);
      req.end();
    });
    expect(hostStatus).toBe(403);
  });

  /** MCP 클라이언트를 붙이고 도구 호출 결과(JSON)를 읽는 도우미. */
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

  it('MCP: 동작 목록이 계약 이름과 같고, 쓰기 동작 표시가 hive-app.json과 같다', async () => {
    make(fakeExecutor(100));
    const { client } = await connect();

    const tools = (await client.listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['collect', 'collect_save', 'config_get', 'config_schema', 'extract_script', 'find_config', 'job_cancel', 'job_result', 'job_status', 'profile_act', 'profile_close', 'profile_list', 'profile_open', 'result_page', 'save_config', 'submit_extraction', 'try_collect'].sort(),
    );
    const writes = tools.filter((t) => t.annotations?.readOnlyHint === false).map((t) => t.name).sort();
    expect(writes).toEqual([...WRITE_TOOLS].sort());
    const manifest = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'hive-app.json'), 'utf8')) as { id: string; actions_write: string[]; version: string; run: unknown };
    expect(manifest.id).toBe('web-crawler');
    // 하이브 계약에서 run은 객체다(배열이면 app install이 거절한다).
    expect(manifest.run).toEqual({ command: 'scripts/hive-app.sh' });
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect([...manifest.actions_write].sort()).toEqual([...WRITE_TOOLS].sort());
    await client.close();
  });

  it('MCP: save_config·config_get·find_config·config_schema', async () => {
    make(fakeExecutor(1));
    const { client, call } = await connect();

    expect(await call('save_config', { config: CONFIG, config_id: 'a' })).toMatchObject({ ok: true, config_id: 'a', version: 1 });
    expect(await call('save_config', { config: CONFIG, config_id: 'a' })).toMatchObject({ ok: true, config_id: 'a', version: 2 });
    expect((await call('save_config', { config: CONFIG })).config_id).toMatch(/^config-[0-9a-f]{10}$/); // 한글 제목 → 해시 id
    expect(await call('save_config', { config: { title: 'x' }, config_id: 'bad' })).toMatchObject({ ok: false, cause: 'invalid_config' });
    expect(await call('save_config', { config: CONFIG, config_id: '못쓰는 이름' })).toMatchObject({ ok: false, cause: 'invalid_config' });

    expect(await call('config_get', { config_id: 'a' })).toMatchObject({ ok: true, config_id: 'a', version: 2, config: { title: '시험' } });
    expect(await call('config_get', { config_id: 'nope' })).toMatchObject({ ok: false, cause: 'not_found' });
    expect((await call('config_get')).configs.map((c: { config_id: string }) => c.config_id)).toContain('a');

    const found = await call('find_config', { url: 'http://127.0.0.1/' });
    expect(found.matches[0]).toEqual({ config_id: 'a', name: '시험', hosts: ['127.0.0.1'], url_template: 'http://127.0.0.1/', args: {}, human_browser: false, last_ok_at: null });
    expect((await call('find_config', { terms: ['시험'] })).matches.map((m: { config_id: string }) => m.config_id)).toContain('a');
    expect(await call('find_config', { host: 'none.example', terms: ['없는말'] })).toEqual({ ok: true, matches: [] });

    const schema = await call('config_schema');
    expect(schema.ok).toBe(true);
    expect(schema.schema.required).toContain('collectionConfigs');
    expect(schema.examples.length).toBeGreaterThan(0);
    expect(JSON.stringify(schema.schema)).not.toMatch(/ANDROID|discovery/); // 이 서버는 안드로이드·AI 구현을 꽂지 않는다
    // examples는 설정 스키마 검사를 통과해야 한다 — AI 세션이 예시를 그대로 save_config에 넣는다.
    const plain = createWebCrawlerConfigRequestSchema({ android: false, ai: false });
    for (const example of schema.examples) expect(plain.safeParse(example)).toMatchObject({ success: true });
    expect(schema.examples).toEqual(CONFIG_EXAMPLES);
    await client.close();
  });

  it('MCP: collect는 결과를 남기지 않고 collect_save만 남긴다 — job_result·result_page 꼴', async () => {
    make(fakeExecutor(50));
    const { client, call } = await connect();
    await call('save_config', { config: CONFIG, config_id: 'a' });

    const volatile = await call('collect', { config_id: 'a' });
    expect(volatile).toMatchObject({ ok: true, state: expect.stringMatching(/queued|running/), saved: false });
    await app.runner.idle();
    expect((await call('job_status', { job_id: volatile.job_id })).state).toBe('done');
    const result = await call('job_result', { job_id: volatile.job_id });
    expect(result).toMatchObject({ ok: true, rows_total: 7, saved: false, rows_file: null, files_dir: null, files: [], quality: { ok: true }, columns: [{ name: 'name', type: 'text' }] });
    expect(result.head).toHaveLength(5);
    expect(result.head[0].name.length).toBeLessThanOrEqual(121); // 120자 + …
    expect(new Date(result.expires_at).getTime() - Date.now()).toBeGreaterThan(59 * 60 * 1000);
    expect(existsSync(join(dir, 'results')) ? readdirSync(join(dir, 'results')).length : 0).toBe(0); // 휘발 수집은 결과 파일을 만들지 않는다

    const page = await call('result_page', { job_id: volatile.job_id, offset: 5, limit: 10 });
    expect(page).toMatchObject({ ok: true, rows_total: 7, offset: 5 });
    expect(page.rows).toHaveLength(2);
    expect((await call('result_page', { job_id: volatile.job_id, offset: 0, limit: 201 })).schemaError).toBeDefined();
    expect(await call('result_page', { job_id: 'nope', offset: 0, limit: 5 })).toMatchObject({ ok: false, cause: 'not_found' });

    const kept = await call('collect_save', { config_id: 'a', retention_days: 7 });
    await app.runner.idle();
    const keptResult = await call('job_result', { job_id: kept.job_id });
    expect(keptResult).toMatchObject({ ok: true, saved: true, rows_total: 7 });
    expect(existsSync(keptResult.rows_file)).toBe(true);
    expect(Math.round((new Date(keptResult.expires_at).getTime() - Date.now()) / (24 * 3600 * 1000))).toBe(7);

    const forever = await call('collect_save', { config_id: 'a', retention_days: 0 });
    await app.runner.idle();
    expect((await call('job_result', { job_id: forever.job_id })).expires_at).toBeNull();
    expect((await call('collect_save', { config_id: 'a' })).schemaError).toBeDefined(); // retention_days는 필수
    expect(await call('collect', { config_id: 'nope' })).toMatchObject({ ok: false, cause: 'not_found' });
    expect((await call('find_config', { url: 'http://127.0.0.1/' })).matches[0].last_ok_at).not.toBeNull();
    await client.close();
  });

  it('MCP: 휘발 결과는 1시간 뒤 사라진다(59분엔 읽힌다)', async () => {
    make(fakeExecutor(1));
    const { client, call } = await connect();
    await call('save_config', { config: CONFIG, config_id: 'a' });
    const { job_id } = await call('collect', { config_id: 'a' });
    await app.runner.idle();

    const real = Date.now();
    const spy = jest.spyOn(Date, 'now');
    try {
      spy.mockReturnValue(real + 59 * 60 * 1000);
      expect((await call('job_result', { job_id })).ok).toBe(true);
      spy.mockReturnValue(real + 61 * 60 * 1000);
      expect(await call('job_result', { job_id })).toMatchObject({ ok: false, cause: 'not_found' });
      expect(await call('result_page', { job_id, offset: 0, limit: 5 })).toMatchObject({ ok: false, cause: 'not_found' });
    } finally {
      spy.mockRestore();
    }
    await client.close();
  });

  it('MCP: 실패는 {ok:false, cause, message, hint}이고, job_cancel은 끝나지 않은 작업만 취소한다', async () => {
    make(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      throw new Error('SELECTOR_NOT_FOUND: li.item');
    });
    const { client, call } = await connect();
    await call('save_config', { config: CONFIG, config_id: 'a' });

    const failing = await call('collect', { config_id: 'a' });
    await app.runner.idle();
    expect(await call('job_result', { job_id: failing.job_id })).toMatchObject({ ok: false, cause: 'structure_changed', hint: expect.any(String), message: expect.any(String) });
    expect(await call('job_status', { job_id: failing.job_id })).toMatchObject({ ok: true, state: 'failed', cause: 'structure_changed' });
    expect(await call('job_cancel', { job_id: failing.job_id })).toMatchObject({ ok: true, cancelled: false });

    const running = await call('collect', { config_id: 'a' });
    expect(await call('job_cancel', { job_id: running.job_id })).toMatchObject({ ok: true, cancelled: true });
    await app.runner.idle();
    expect(await call('job_status', { job_id: running.job_id })).toMatchObject({ state: 'failed', cause: 'cancelled' });
    expect(await call('job_result', { job_id: running.job_id })).toMatchObject({ ok: false, cause: 'cancelled' });
    expect(notes.filter((n) => n.title.includes('취소'))).toHaveLength(0);
    expect(await call('job_cancel', { job_id: 'nope' })).toMatchObject({ ok: false, cause: 'not_found' });
    await client.close();
  });
});
