/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { resolveChromePath, standardChromePaths } from '@autocast/browser';
import { startTestSite } from './helpers/test-site.js';

const MAIN = join(__dirname, '..', 'dist', 'main.js');

const config = (url: string) => ({
  title: '시험',
  url,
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

/** 빌드된 서버를 stdio MCP로 띄워 try_collect를 부르고 stdout 전 줄과 결과를 돌려준다. */
async function runStdio(env: Record<string, string>, url: string): Promise<{ lines: string[]; result: { ok: boolean; cause?: string; hint?: string; rows_total?: number } }> {
  const dir = mkdtempSync(join(tmpdir(), 'crawler-c8b-'));
  const child = spawn(process.execPath, [MAIN, 'mcp'], { env: { ...process.env, AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK: 'true', CRAWLER_DATA_DIR: dir, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'try_collect', arguments: { config: config(url) } } });
  const deadline = Date.now() + 80_000;
  while (!out.includes('"id":2') && Date.now() < deadline) await new Promise((ok) => setTimeout(ok, 200));
  child.kill();
  rmSync(dir, { recursive: true, force: true });
  const lines = out.split('\n').filter((line) => line.trim() !== '');
  const reply = JSON.parse(lines.find((line) => line.includes('"id":2')) ?? '{}') as { result: { content: { text: string }[] } };
  return { lines, result: JSON.parse(reply.result.content[0]!.text) };
}

describe('C8b Chrome 찾기', () => {
  const only = (...present: string[]) => (path: string) => present.includes(path);

  it('설정 경로 > 환경 변수 > puppeteer 받은 Chrome > OS 표준 경로 순서', () => {
    const env = { CRAWLER_CHROME_PATH: '/env/chrome' };
    expect(resolveChromePath({ executablePath: '/cfg/chrome', env, bundledPath: '/bundled', exists: () => true })).toBe('/cfg/chrome');
    expect(resolveChromePath({ env, bundledPath: '/bundled', exists: () => true })).toBe('/env/chrome');
    expect(resolveChromePath({ env: {}, bundledPath: '/bundled', exists: () => true })).toBe('/bundled');
    expect(resolveChromePath({ env: {}, bundledPath: '/bundled', platform: 'darwin', exists: only('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') })).toBe('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  });

  it('PUPPETEER_EXECUTABLE_PATH도 환경 변수로 받는다', () => {
    expect(resolveChromePath({ env: { PUPPETEER_EXECUTABLE_PATH: '/p/chrome' }, exists: () => true })).toBe('/p/chrome');
  });

  it('OS별 표준 경로 후보를 낸다(맥·리눅스·윈도우)', () => {
    expect(standardChromePaths('darwin', {})[0]).toContain('Google Chrome.app');
    expect(standardChromePaths('linux', {})).toContain('/usr/bin/google-chrome');
    expect(standardChromePaths('win32', { PROGRAMFILES: 'C:\\PF' })[0]).toContain('chrome.exe');
  });

  it('직접 준 경로가 없는 파일이면 다른 후보로 넘어가지 않고 hint와 함께 실패한다', () => {
    expect(() => resolveChromePath({ executablePath: '/nope', bundledPath: '/bundled', exists: only('/bundled') })).toThrow(/직접 준 경로/);
  });

  it('아무 데서도 못 찾으면 시도한 곳과 hint를 낸다', () => {
    try {
      resolveChromePath({ env: {}, platform: 'linux', exists: () => false });
      throw new Error('실패해야 한다');
    } catch (error) {
      expect((error as Error).message).toMatch(/Chrome을 찾지 못했다/);
      expect((error as { hint: string }).hint).toMatch(/CRAWLER_CHROME_PATH/);
    }
  });
});

describe('C8b stdio MCP는 stdout에 JSON만 낸다 (빌드된 서버·실제 Chrome)', () => {
  let site: Awaited<ReturnType<typeof startTestSite>>;
  beforeAll(async () => {
    site = await startTestSite();
  });
  afterAll(async () => {
    await site.close();
  });

  it('BROWSER 소스 try_collect가 결과를 내고 stdout 전 줄이 JSON이다', async () => {
    const { lines, result } = await runStdio({}, `${site.url}/`);
    expect(result).toMatchObject({ ok: true, rows_total: 3 });
    for (const line of lines) expect(() => JSON.parse(line)).not.toThrow();
  }, 120_000);

  it('Chrome 경로가 틀리면 cause:error와 hint로 낸다', async () => {
    const { lines, result } = await runStdio({ CRAWLER_CHROME_PATH: join(tmpdir(), 'no-such-chrome') }, `${site.url}/`);
    expect(result).toMatchObject({ ok: false, cause: 'error' });
    expect(result.hint).toMatch(/Chrome 경로를 .*CRAWLER_CHROME_PATH/);
    for (const line of lines) expect(() => JSON.parse(line)).not.toThrow();
  }, 120_000);
});
