/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-09
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from '@jest/globals';
import { ApiKeyMissingError } from '@autocast/web-crawler';
import { classifyFailure, FAILURE_HINTS } from '../src/failure.js';
import { HiveLoginKeys, type HiveKeysTransport } from '../src/hive-keys.js';

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const fake = (values: Record<string, string>) => {
  const requested: string[][] = [];
  const transport: HiveKeysTransport = {
    read: async (names) => {
      const out: Record<string, string> = {};
      for (const n of names) if (values[n] !== undefined) out[n] = values[n]!;
      return { values: out, missing: names.filter((n) => out[n] === undefined) };
    },
    request: async (names) => {
      requested.push(names);
    },
  };
  const dir = mkdtempSync(join(tmpdir(), 'ak-'));
  dirs.push(dir);
  return { keys: new HiveLoginKeys(dir, transport), requested };
};

describe('API 키 머리(공식 API 키)', () => {
  it('키가 있으면 값을 내주고, 없으면 사람에게 청하고 missing을 돌려준다(한 시간에 한 번)', async () => {
    const { keys, requested } = fake({ API_A: 'v1' });
    expect(await keys.secrets(['API_A'], { host: 'h', title: 't' })).toEqual({ status: 'ok', values: { API_A: 'v1' } });
    expect(await keys.secrets(['API_A', 'API_B'], { host: 'h', title: 't' })).toEqual({ status: 'missing', missing: ['API_B'] });
    await keys.secrets(['API_B'], { host: 'h', title: 't' });
    expect(requested).toEqual([['API_B']]);
  });

  it('🔴 API_ 아닌 키(LOGIN_ 등)는 머리로 내주지 않는다', async () => {
    const { keys, requested } = fake({ LOGIN_X_PASS: 'pw' });
    expect(await keys.secrets(['LOGIN_X_PASS'], { host: 'evil.test', title: 't' })).toEqual({ status: 'missing', missing: ['LOGIN_X_PASS'] });
    expect(requested).toEqual([]);
  });

  it('하이브 밖(전송 없음)이면 전부 missing이다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ak-'));
    dirs.push(dir);
    expect(await new HiveLoginKeys(dir, undefined).secrets(['API_A'], { host: 'h', title: 't' })).toEqual({ status: 'missing', missing: ['API_A'] });
  });

  it('ApiKeyMissingError는 key_missing 실패로 가려지고 힌트가 있다', () => {
    const error = new ApiKeyMissingError(['API_NAVER_ID']);
    expect(classifyFailure(error)).toBe('key_missing');
    expect(error.message).toContain('API_NAVER_ID');
    expect(FAILURE_HINTS.key_missing).toBeTruthy();
  });

  it('hive-app.json keys 범위에 API_*가 있다', () => {
    const manifest = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'hive-app.json'), 'utf8')) as { keys: string[] };
    expect(manifest.keys).toEqual(expect.arrayContaining(['LOGIN_*', 'API_*']));
  });
});
