/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { App, InputError } from './app.js';
import { CrawlFailure } from './errors.js';
import { FAILURE_HINTS } from './failure.js';
import { UI_PAGE } from './ui-page.js';

const BODY_LIMIT = 4 * 1024 * 1024;

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(new InputError('본문이 너무 크다'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(text === '' ? {} : JSON.parse(text));
      } catch {
        reject(new InputError('JSON 본문이 아니다'));
      }
    });
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

/** 수집 서버 HTTP 손잡이다. */
export interface HttpHandle {
  port: number;
  close(): Promise<void>;
}

/** 앱 화면 설정이다. 주면 `GET /`(화면)과 `/ui/*`가 열리고, `origin`의 브라우저 요청만 받는다. */
export interface UiOptions {
  /** 화면이 떠 있는 곳의 Origin(하이브 로컬 주소 `HIVE_APP_ORIGIN`). 이 밖의 `Origin`이 붙은 요청은 거절한다. */
  origin?: string;
}

/**
 * 얇은 HTTP 서버를 `127.0.0.1`에만 묶어 띄운다. 인증은 없다 — 대신 브라우저가 보낸 요청(`Origin` 있음)과
 * 허용 목록 밖의 `Host`(DNS rebinding)는 거절한다. `port`가 0이면 빈 포트를 고른다.
 */
export async function startHttpServer(app: App, port: number, log: (message: string) => void = (m) => console.error(m), ui?: UiOptions): Promise<HttpHandle> {
  let actualPort = port;
  const server: Server = createServer((req, res) => {
    handle(app, () => actualPort, req, res, ui).catch((error: unknown) => {
      if (error instanceof InputError) return send(res, error.cause === 'not_found' ? 404 : 400, { ok: false, cause: error.cause, message: error.message, hint: error.hint ?? '', error: error.message });
      if (error instanceof CrawlFailure) return send(res, 422, { ok: false, cause: error.kind, message: error.message, hint: FAILURE_HINTS[error.kind] ?? '', error: error.message });
      log(`요청 처리 실패: ${error instanceof Error ? error.message : String(error)}`);
      send(res, 500, { error: 'internal error' });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address !== null && typeof address === 'object') actualPort = address.port;
  log(`HTTP 서버 시작 http://127.0.0.1:${actualPort}`);
  return {
    port: actualPort,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

function normalizeOrigin(origin: string | undefined): string | undefined {
  if (origin === undefined || origin === '') return undefined;
  try {
    return new URL(origin).origin;
  } catch {
    return undefined;
  }
}

/** 화면을 여는 쪽이 정한 Origin의 host 부분. 잘못된 값이면 `undefined`. */
function originHost(origin: string | undefined): string | undefined {
  if (origin === undefined || origin === '') return undefined;
  try {
    return new URL(origin).host;
  } catch {
    return undefined;
  }
}

async function handle(app: App, port: () => number, req: IncomingMessage, res: ServerResponse, ui?: UiOptions): Promise<void> {
  // 🔴 화면 모드에서도 정한 Origin 밖의 브라우저 요청(쓰기든 읽기든)과 허용 목록 밖의 Host는 거절한다.
  const allowedOrigin = normalizeOrigin(ui?.origin);
  const hosts = [`127.0.0.1:${port()}`, `localhost:${port()}`, ...(ui === undefined ? [] : [originHost(ui.origin)].filter((h): h is string => h !== undefined))];
  const origin = req.headers.origin;
  if ((origin !== undefined && origin !== allowedOrigin) || !hosts.includes(req.headers.host ?? '')) {
    return send(res, 403, { error: 'forbidden' });
  }
  const path = (req.url ?? '').split('?')[0].replace(/\/+$/, '') || '/';
  const method = req.method ?? 'GET';

  if (path === '/health' && method === 'GET') return send(res, 200, { ok: true });
  if (ui !== undefined) {
    if (path === '/' && method === 'GET') {
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return void res.end(UI_PAGE);
    }
    if (path === '/ui/overview' && method === 'GET') return send(res, 200, { configs: app.uiOverview() });
    if (path === '/ui/workers' && method === 'GET') return send(res, 200, { workers: (await app.listWorkers()) ?? null });
    const uiConfig = /^\/ui\/configs\/([^/]+)$/.exec(path);
    const uiWorker = /^\/ui\/configs\/([^/]+)\/worker$/.exec(path);
    if (uiWorker && method === 'POST') {
      const body = (await readBody(req)) as { worker?: unknown };
      if (body.worker !== null && body.worker !== undefined && typeof body.worker !== 'string') throw new InputError('worker는 글이어야 한다');
      app.setConfigWorker(decodeURIComponent(uiWorker[1]), (body.worker as string | null | undefined) ?? null);
      return send(res, 200, { ok: true });
    }
    if (uiConfig && method === 'GET') return send(res, 200, app.uiDetail(decodeURIComponent(uiConfig[1])));
  }
  if (path === '/v1/configs' && method === 'GET') return send(res, 200, { configs: app.store.listConfigs() });
  if (path === '/v1/configs/find' && method === 'GET') {
    const q = new URL(req.url ?? '', 'http://x').searchParams;
    const matches = app.findConfigs({ url: q.get('url') ?? undefined, host: q.get('host') ?? undefined, word: q.get('word') ?? undefined });
    return send(res, 200, matches.length === 0 ? { result: '없음', matches } : { matches });
  }

  const config = /^\/v1\/configs\/([^/]+)$/.exec(path);
  if (config) {
    const name = decodeURIComponent(config[1]);
    if (method === 'GET') {
      const found = app.store.getConfig(name);
      return found === undefined ? send(res, 404, { error: 'not found' }) : send(res, 200, { name, config: found });
    }
    if (method === 'PUT') {
      app.saveConfig(name, await readBody(req));
      return send(res, 200, { name });
    }
  }

  if (path === '/v1/crawls' && method === 'GET') return send(res, 200, { jobs: app.listJobs() });
  // 🔴 시험 수집(`try`)과 저장된 설정 수집(`saved`)은 다른 동작이다 — 이름을 가른다.
  if (path === '/v1/crawls/try' && method === 'POST') {
    const body = (await readBody(req)) as { config?: unknown; args?: Record<string, unknown> };
    return send(res, 200, await app.tryCrawl({ config: body.config, ...(body.args === undefined ? {} : { args: body.args }) }));
  }
  // 일회용 수집 — 저장하지 않은 설정 본문으로 정식 수집을 한 번 돈다(상한 없음·결과 휘발).
  if (path === '/v1/crawls/oneoff' && method === 'POST') {
    const body = (await readBody(req)) as { config?: unknown; args?: Record<string, unknown>; query?: string; maxPages?: number };
    if (body.config === undefined) throw new InputError('config가 필요하다');
    return send(res, 202, { id: app.startOneOff({ config: body.config, ...(body.args === undefined ? {} : { args: body.args }), ...(body.query === undefined ? {} : { query: body.query }), ...(body.maxPages === undefined ? {} : { maxPages: body.maxPages }) }).id });
  }
  if (path === '/v1/crawls/saved' && method === 'POST') {
    const body = (await readBody(req)) as { configName?: string; args?: Record<string, unknown>; query?: string; save?: boolean };
    if (typeof body.configName !== 'string') throw new InputError('configName이 필요하다');
    return send(res, 202, { id: app.startSaved({ ...body, configName: body.configName }).id });
  }

  // 사람 브라우저 길 — 추출 스크립트(작업을 열어 둔다)를 내주고, 그 JSON을 같은 작업 id로 받아 같은 검사를 태운다.
  if (path === '/v1/crawls/extract-script' && method === 'POST') {
    const body = (await readBody(req)) as { config_id?: string; args?: Record<string, unknown> };
    if (typeof body.config_id !== 'string') throw new InputError('config_id가 필요하다');
    return send(res, 200, { ok: true, ...app.extractScript({ configId: body.config_id, ...(body.args === undefined ? {} : { args: body.args }) }) });
  }
  const submit = /^\/v1\/crawls\/([^/]+)\/extraction$/.exec(path);
  if (submit && method === 'POST') {
    const body = (await readBody(req)) as { rows?: unknown };
    const view = await app.submitExtraction({ jobId: decodeURIComponent(submit[1]), rows: body.rows });
    if (view.state === 'done') return send(res, 200, { ok: true, job_id: view.id, state: view.state, summary: view.summary });
    return send(res, 422, { ok: false, cause: view.failureKind ?? 'error', message: view.error, job_id: view.id });
  }
  if (path === '/v1/profiles' && method === 'GET') return send(res, 200, { ok: true, profiles: app.listProfiles() });

  const job = /^\/v1\/crawls\/([^/]+)(\/result)?$/.exec(path);
  if (job && method === 'GET') {
    const view = app.getJob(decodeURIComponent(job[1]));
    if (view === undefined) return send(res, 404, { error: 'not found' });
    if (job[2] === undefined) return send(res, 200, view);
    if (view.resultGone !== null) return send(res, 410, { error: view.resultGone, state: view.state });
    const full = app.readFullResult(view.id);
    if (full === undefined) return send(res, 409, { error: `결과가 아직 없다(상태: ${view.state})`, state: view.state });
    return send(res, 200, full);
  }

  send(res, 404, { error: 'not found' });
}
