/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-09
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createHiveKeysTransport, HiveLoginKeys } from '../src/hive-keys.js';

const USER_KEY = 'LOGIN_X_USER';
const PASS_KEY = 'LOGIN_X_PASS';
const ALLOWED = [USER_KEY, PASS_KEY];

/** 하이브 앱 API 계약(`POST /app-api/v1/{method}`, 점 구분 메서드)만 받는 가짜 서버다. */
describe('하이브 앱 API 키 경로(가짜 하이브 서버)', () => {
  let server: Server;
  let origin: string;
  const hits: string[] = [];
  const dirs: string[] = [];
  let mode: 'ok' | 'forbidden' | 'unauthorized' | 'limited' = 'ok';

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        hits.push(`${req.method} ${req.url}`);
        const send = (status: number, body: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(body));
        };
        if (req.method !== 'POST' || (req.url !== '/app-api/v1/keys.read' && req.url !== '/app-api/v1/keys.request')) return send(404, {});
        if (mode === 'unauthorized') return send(401, {});
        if (mode === 'limited') return send(429, {});
        const names = (JSON.parse(Buffer.concat(chunks).toString('utf8')) as { names?: string[] }).names ?? [];
        if (mode === 'forbidden' || names.some((n) => !ALLOWED.includes(n))) return send(403, {});
        if (req.url === '/app-api/v1/keys.read') return send(200, { values: { [USER_KEY]: 'u1', [PASS_KEY]: 'secret-pass-77' }, missing: [] });
        return send(200, { ok: true, missing: [] });
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  const transport = (logs: string[]) => createHiveKeysTransport({ HIVE_APP_API: `${origin}/app-api` }, (m) => logs.push(m))!;

  it('keys.read·keys.request가 점 경로(/app-api/v1/keys.read)로 가서 키로 로그인 자격이 나온다', async () => {
    mode = 'ok';
    hits.length = 0;
    const dir = mkdtempSync(join(tmpdir(), 'hk-'));
    dirs.push(dir);
    const keys = new HiveLoginKeys(dir, transport([]));
    const credentials = await keys.credentials({ usernameKey: USER_KEY, passwordKey: PASS_KEY }, { host: 'x', title: 't' });
    expect(credentials).toMatchObject({ status: 'ok', username: 'u1', password: 'secret-pass-77' });
    await transport([]).request([USER_KEY], '이유');
    expect(hits).toEqual(['POST /app-api/v1/keys.read', 'POST /app-api/v1/keys.request']);
  });

  it.each([
    ['forbidden', '설명 파일 keys에 없는 이름', 'HTTP 403'],
    ['unauthorized', '인증 거절', 'HTTP 401'],
    ['limited', '요청이 너무 잦음', 'HTTP 429'],
  ] as const)('%s → 「키 없음」으로 돌려주되 까닭을 로그에 남기고 값은 남기지 않는다', async (next, reason, status) => {
    mode = next;
    const logs: string[] = [];
    const result = await transport(logs).read([USER_KEY, PASS_KEY]);
    expect(result.missing).toEqual([USER_KEY, PASS_KEY]);
    expect(logs.join('\n')).toContain(reason);
    expect(logs.join('\n')).toContain(status);
    expect(logs.join('\n')).not.toContain('secret-pass-77');
  });
});
