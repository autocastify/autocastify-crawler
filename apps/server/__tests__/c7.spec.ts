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
import { PuppeteerBrowserLauncher } from '@autocast/web-crawler';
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
      newPage: async () => ({ evaluate: async () => '', url: () => 'about:blank', setRequestGuard: async () => undefined }) as never,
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

describe('C7 프로필 세션 요청 가드 — 사설·로컬 주소로 가는 클릭·리다이렉트·하위 요청 (시험 사이트 둘·실제 Chrome, 허용 환경 변수 끔)', () => {
  let open: Awaited<ReturnType<typeof startTestSite>>; // 공개 사이트 흉내 — 판정이 이 사이트만 연다
  let internal: Awaited<ReturnType<typeof startTestSite>>; // 내부 서비스 흉내
  let previous: string | undefined;
  let dir: string;
  let app: App;

  beforeAll(async () => {
    previous = process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
    delete process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
    open = await startTestSite();
    internal = await startTestSite();
  });
  afterAll(async () => {
    if (previous !== undefined) process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = previous;
    await Promise.all([open.close(), internal.close()]);
  });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crawler-c7g-'));
    const openPort = new URL(open.url).port;
    app = new App({ dataDir: dir, env: {}, notify: async () => undefined, log: () => undefined, profileIsSafe: async (url) => /^https?:$/.test(new URL(url).protocol) && new URL(url).port === openPort });
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const pageUrl = () => `${open.url}/links?to=${encodeURIComponent(internal.url)}`;

  it('클릭한 링크·302 리다이렉트·새 탭이 내부 주소에 닿지 못하고 blocked로 알린다 — 내부 서비스는 한 번도 불리지 않는다', async () => {
    const { client, call } = await connect(app);
    const opened = await call('profile_open', { profile: 'guard', url: pageUrl() });
    expect(opened.ok).toBe(true);
    const id = opened.profile_session_id as string;

    const link = await call('profile_act', { profile_session_id: id, act: 'click', selector: '#to-other' });
    expect(link).toMatchObject({ ok: false, cause: 'blocked' });
    expect(link.message).toContain(new URL(internal.url).origin);
    expect(link.hint).toContain('사설·로컬 주소는 막혀 있다');

    // 막힌 뒤에도 세션은 산다 — 되돌아와 다음 동작을 한다.
    await call('profile_act', { profile_session_id: id, act: 'goto', url: pageUrl() });
    expect(await call('profile_act', { profile_session_id: id, act: 'click', selector: '#to-redirect' })).toMatchObject({ ok: false, cause: 'blocked' });

    await call('profile_act', { profile_session_id: id, act: 'goto', url: pageUrl() });
    expect(await call('profile_act', { profile_session_id: id, act: 'click', selector: '#newtab' })).toMatchObject({ ok: false, cause: 'blocked' }); // 새 탭 링크도 같은 탭으로 가서 막힌다
    await sleep(500);
    expect(internal.secretHits()).toBe(0);
    await call('profile_close', { profile_session_id: id });
    await client.close();
  }, 90_000);

  it('페이지 스크립트가 window.open으로 새 창을 열어도, 브라우저가 만들지 않은 페이지를 만들어도 내부 서비스는 불리지 않는다', async () => {
    const { client, call } = await connect(app);
    const id = (await call('profile_open', { profile: 'guard3', url: pageUrl() })).profile_session_id as string;
    await call('profile_act', { profile_session_id: id, act: 'click', selector: '#open-popup' });
    await sleep(800);
    expect(internal.secretHits()).toBe(0);

    // 문서 스크립트가 아니라 브라우저가 직접 만든 새 페이지(우리가 만들지 않은 타깃)는 곧바로 닫힌다.
    const browser = await new PuppeteerBrowserLauncher().launch({ headless: true, blockPopups: true });
    try {
      const page = (await browser.newPage()).rawPage() as { browser(): { newPage(): Promise<{ isClosed(): boolean; goto(url: string): Promise<unknown> }>; pages(): Promise<unknown[]> } };
      const stray = await page.browser().newPage();
      await stray.goto(`${internal.url}/secret`).catch(() => undefined);
      await sleep(500);
      expect(stray.isClosed()).toBe(true);
    } finally {
      await browser.close();
    }
    await call('profile_close', { profile_session_id: id });
    await client.close();
  }, 90_000);

  it('페이지 안 fetch는 막힌다(제목 fetch-blocked) — 내부 서비스는 불리지 않는다', async () => {
    const { client, call } = await connect(app);
    const id = (await call('profile_open', { profile: 'guard2', url: pageUrl() })).profile_session_id as string;

    const fetched = await call('profile_act', { profile_session_id: id, act: 'click', selector: '#do-fetch' });
    expect(fetched.ok).toBe(true);
    await sleep(500);
    const read = await call('profile_act', { profile_session_id: id, act: 'read' });
    expect(read.title).toBe('fetch-blocked');
    expect(internal.secretHits()).toBe(0);
    await call('profile_close', { profile_session_id: id });
    await client.close();
  }, 60_000);

  it('처음 주소가 내부 주소면 열리지 않는다', async () => {
    const { client, call } = await connect(app);
    expect(await call('profile_open', { profile: 'guard3', url: `${internal.url}/secret` })).toMatchObject({ ok: false });
    expect(internal.secretHits()).toBe(0);
    await client.close();
  });
});

describe('수집 작업 요청 가드 — 허용 환경 변수를 끄면 사설·로컬 주소 수집이 막힌다 (실제 Chrome)', () => {
  let site: Awaited<ReturnType<typeof startTestSite>>;
  let previous: string | undefined;
  let dir: string;
  let app: App;

  beforeAll(async () => {
    previous = process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
    delete process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
    site = await startTestSite();
  });
  afterAll(async () => {
    if (previous !== undefined) process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = previous;
    await site.close();
  });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crawler-c7h-'));
    app = new App({ dataDir: dir, env: {}, notify: async () => undefined, log: () => undefined });
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('collect가 사설 주소로 못 간다 — blocked로 실패하고 사이트는 한 번도 불리지 않는다', async () => {
    app.saveConfig('a', { ...loginConfig(`${site.url}/`, 'guardc'), timeout: 10_000 });
    const job = app.startSaved({ configName: 'a' });
    await app.runner.idle();
    expect(app.getJob(job.id)).toMatchObject({ state: 'failed', failureKind: 'blocked' });
    expect(site.secretHits()).toBe(0);
  }, 60_000);
});
