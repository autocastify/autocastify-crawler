/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { BrowserLauncher } from '@autocast/browser';
import { App } from '../src/app.js';
import type { CrawlExecutor } from '../src/job-runner.js';
import { createCrawlerMcpServer } from '../src/mcp-server.js';
import { LOGIN_PASSWORD, startTestSite } from './helpers/test-site.js';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const loginConfig = (url: string, profileName: string) => ({
  title: '회원 상품',
  url,
  timeout: 20_000,
  maxConcurrency: 1,
  browserOptions: { userDataDir: profileName },
  collectionConfigs: [
    {
      selector: 'li.item',
      contentType: 'CONTENT',
      dataName: '상품',
      dataKey: 'products',
      extractionSpecs: [{ selector: 'a.name', contentType: 'TEXT', dataName: '이름', dataType: 'STRING', dataKey: 'name' }],
    },
  ],
});

/** MCP 클라이언트를 붙이고, 도구 호출 결과를 JSON으로 돌려준다. 받은 글 전부를 `transcript`에 모은다(비밀이 새는지 보려고). */
async function connect(app: App) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createCrawlerMcpServer(app).connect(serverSide);
  const client = new Client({ name: 't', version: '1' });
  await client.connect(clientSide);
  const transcript: string[] = [];
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as { content: { text: string }[] };
    const text = result.content[0]!.text;
    transcript.push(text);
    return JSON.parse(text) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  return { client, call, transcript };
}

describe('C7 로그인 프로필 동작 (시험 사이트·실제 Chrome)', () => {
  let site: Awaited<ReturnType<typeof startTestSite>>;
  let previous: string | undefined;
  let dir: string;
  let app: App;
  let logs: string[];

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
    dir = mkdtempSync(join(tmpdir(), 'crawler-c7-'));
    logs = [];
    app = new App({
      dataDir: dir,
      env: { CRAWLER_SECRET_SITE_PW: LOGIN_PASSWORD, AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK: 'true' },
      notify: async () => undefined,
      log: (message) => void logs.push(message),
    });
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('열기 → 아이디 입력 → 비밀 키로 비밀번호 입력 → 누르기 → 읽기로 로그인 뒤 화면이 보이고, 닫은 뒤 같은 프로필의 수집이 로그인을 이어 쓴다', async () => {
    const info = jest.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { client, call, transcript } = await connect(app);
      await call('save_config', { config: loginConfig(`${site.url}/home`, 'member'), config_id: 'member' });
      await call('save_config', { config: loginConfig(`${site.url}/home`, 'stranger'), config_id: 'stranger' });

      const opened = await call('profile_open', { profile: 'member', url: `${site.url}/login` });
      expect(opened).toMatchObject({ ok: true, title: '로그인', idle_close_minutes: 10 });
      const id = opened.profile_session_id as string;

      // 로그인 전 화면 — 폼 요소가 보인다(입력 칸 값은 읽지 않는다).
      const before = await call('profile_act', { profile_session_id: id, act: 'read' });
      expect(before.elements.map((e: { selector: string }) => e.selector)).toEqual(expect.arrayContaining(['#user', '#pass', '#go']));

      await call('profile_act', { profile_session_id: id, act: 'type', selector: '#user', text: 'tester' });
      const typed = await call('profile_act', { profile_session_id: id, act: 'type', selector: '#pass', text: { key: 'CRAWLER_SECRET_SITE_PW' } });
      expect(typed.typed).toEqual({ secret: 'CRAWLER_SECRET_SITE_PW' });
      const clicked = await call('profile_act', { profile_session_id: id, act: 'click', selector: '#go' });
      expect(clicked.url).toBe(`${site.url}/home`);

      const after = await call('profile_act', { profile_session_id: id, act: 'read' });
      expect(after).toMatchObject({ ok: true, title: '홈' });
      expect(after.text).toContain('환영 tester');

      expect(await call('profile_close', { profile_session_id: id })).toMatchObject({ ok: true, profile: 'member', closed: true });
      expect(await call('profile_act', { profile_session_id: id, act: 'read' })).toMatchObject({ ok: false, cause: 'not_found' });

      // 같은 프로필로 수집하면 로그인 상태가 이어진다.
      const kept = await call('collect', { config_id: 'member' });
      await app.runner.idle();
      expect(await call('job_result', { job_id: kept.job_id })).toMatchObject({ ok: true, rows_total: 1, head: [{ name: '회원 전용 상품' }] });
      // 대조: 로그인하지 않은 다른 프로필로는 같은 주소가 0행이라 실패한다.
      const stranger = await call('collect', { config_id: 'stranger' });
      await app.runner.idle();
      expect(await call('job_status', { job_id: stranger.job_id })).toMatchObject({ state: 'failed' });

      // 🔴 비밀 값은 출력·로그·콘솔 어디에도 없다.
      const everything = [...transcript, ...logs, ...[info, warn, error].flatMap((spy) => spy.mock.calls.map((c) => c.join(' ')))].join('\n');
      expect(everything).not.toContain(LOGIN_PASSWORD);
      await client.close();
    } finally {
      info.mockRestore();
      warn.mockRestore();
      error.mockRestore();
    }
  }, 120_000);

  it('틀린 비밀 이름·허용 밖 이름·없는 비밀은 거절하고, 문구에 값이 없다', async () => {
    const { client, call, transcript } = await connect(app);
    const opened = await call('profile_open', { profile: 'member', url: `${site.url}/login` });
    const id = opened.profile_session_id as string;

    expect(await call('profile_act', { profile_session_id: id, act: 'type', selector: '#pass', text: { key: 'PATH' } })).toMatchObject({ ok: false, cause: 'invalid_config' });
    expect(await call('profile_act', { profile_session_id: id, act: 'type', selector: '#pass', text: { key: 'CRAWLER_SECRET_NOPE' } })).toMatchObject({ ok: false, cause: 'invalid_config' });
    expect(await call('profile_act', { profile_session_id: id, act: 'type', selector: '#nothing', text: 'x' })).toMatchObject({ ok: false });
    expect(transcript.join('\n')).not.toContain(process.env.PATH ?? '\u0000');
    await call('profile_close', { profile_session_id: id });
    await client.close();
  }, 60_000);
});

describe('C7 프로필 잠금·이름·자동 닫기 (브라우저 대역)', () => {
  let dir: string;
  let app: App;
  let closed: number;

  /** 브라우저를 띄우지 않는 대역 — 잠금·이름·시간만 본다. */
  const fakeLauncher: BrowserLauncher = {
    launch: async () => ({
      newPage: async () => ({ evaluate: async () => '', url: () => 'about:blank' }) as never,
      close: async () => void (closed += 1),
    }),
  };
  const slow: CrawlExecutor = async () => {
    await sleep(300);
    return [{ dataName: '상품', dataKey: 'products', createdAt: new Date(), contentType: 'CONTENT', extractions: [[{ contentType: 'TEXT', dataKey: 'name', dataName: 'name', dataType: 'STRING', dataValue: 'a' }]] }] as never;
  };
  const make = (idleMs?: number) => {
    app = new App({ dataDir: dir, env: {}, execute: slow, launcher: fakeLauncher, notify: async () => undefined, log: () => undefined, ...(idleMs === undefined ? {} : { profileIdleMs: idleMs }) });
    app.saveConfig('a', loginConfig('http://x/', 'busy'));
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crawler-c7f-'));
    closed = 0;
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('수집이 쓰는 프로필을 열면 app_busy고, 수집이 끝나면 열린다', async () => {
    make();
    const { client, call } = await connect(app);
    const job = app.startSaved({ configName: 'a' });
    expect(await call('profile_open', { profile: 'busy' })).toMatchObject({ ok: false, cause: 'app_busy', hint: expect.any(String) });
    await app.runner.idle();
    expect(app.getJob(job.id)!.state).toBe('done');
    expect(await call('profile_open', { profile: 'busy' })).toMatchObject({ ok: true });
    await client.close();
  });

  it('열린 세션이 있으면 같은 프로필의 수집은 닫을 때까지 기다리고, 같은 프로필을 또 열면 app_busy다', async () => {
    make();
    const { client, call } = await connect(app);
    const opened = await call('profile_open', { profile: 'busy' });
    expect(await call('profile_open', { profile: 'busy' })).toMatchObject({ ok: false, cause: 'app_busy' });
    expect(await call('profile_open', { profile: 'other' })).toMatchObject({ ok: true }); // 다른 프로필은 열린다

    const job = app.startSaved({ configName: 'a' });
    await sleep(500);
    expect(app.getJob(job.id)!.state).toBe('queued'); // 세션이 쥐고 있다
    await call('profile_close', { profile_session_id: opened.profile_session_id });
    await app.runner.idle();
    expect(app.getJob(job.id)!.state).toBe('done');
    await client.close();
  });

  it('프로필은 이름으로만 받는다 — 경로 문자는 invalid_config', async () => {
    make();
    const { client, call } = await connect(app);
    for (const profile of ['../x', 'a/b', 'a\\b', '.hidden', '', '/etc', 'x'.repeat(65)]) {
      expect(await call('profile_open', { profile })).toMatchObject({ ok: false, cause: 'invalid_config' });
    }
    expect(app.profiles.size).toBe(0);
    expect(await call('profile_open', { profile: 'ok', url: 'file:///etc/passwd' })).toMatchObject({ ok: false, cause: 'invalid_config' });
    expect(await call('profile_close', { profile_session_id: 'nope' })).toMatchObject({ ok: false, cause: 'not_found' });
    await client.close();
  });

  it('열고 오래 안 쓰면 스스로 닫고 잠금을 놓는다', async () => {
    make(150);
    const { client, call } = await connect(app);
    const opened = await call('profile_open', { profile: 'busy' });
    expect(opened.idle_close_minutes).toBeCloseTo(0.0025);
    await sleep(500);
    expect(closed).toBe(1);
    expect(await call('profile_act', { profile_session_id: opened.profile_session_id, act: 'read' })).toMatchObject({ ok: false, cause: 'not_found' });
    expect(await call('profile_open', { profile: 'busy' })).toMatchObject({ ok: true }); // 잠금이 풀렸다
    await client.close();
  });
});
