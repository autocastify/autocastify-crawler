/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-12
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { PageSnapshot } from '../../src/engine/snapshot.js';
import { runExtractEngineCli } from '../../src/cli/extract-engine-cli.js';
import { toOnDemandEntryId } from '../../src/analyze/analyze-url.js';

class Capture extends Writable {
  text = '';

  override _write(chunk: Buffer, _encoding: string, callback: () => void): void {
    this.text += chunk.toString();
    callback();
  }
}

const FILLER = '기사 본문을 충분히 길게 채워 껍데기 판정을 피한다. '.repeat(30);

const ARTICLE_HTML = `<html><head>
  <title>설정 분석을 엔진으로 갈아끼운다</title>
  <meta property="og:title" content="설정 분석을 엔진으로 갈아끼운다" />
  <meta property="article:published_time" content="2026-09-12T01:02:03+09:00" />
</head><body>
  <nav>메뉴</nav><article><p>${FILLER}</p><p>${FILLER}</p></article><footer>회사</footer>
</body></html>`;

describe('autocast-extract analyze — 크롤러의 온디맨드 AI 분석을 대체한다', () => {
  let root: string;
  let stdout: Capture;
  let stderr: Capture;
  /** 캡처가 실제로 받은 입력. URL 템플릿 치환을 확인하는 자리다. */
  let seen: { entryId: string; url: string } | undefined;

  const run = (argv: string[], html = ARTICLE_HTML) =>
    runExtractEngineCli(argv, {
      stdout,
      stderr,
      env: { AUTOCAST_EXTRACT_CORPUS_DIR: root },
      now: () => new Date('2026-09-12T00:00:00Z'),
      capture: async (input): Promise<PageSnapshot> => {
        seen = { entryId: input.entryId, url: input.url };
        return {
          id: input.entryId,
          requestedUrl: input.url,
          finalUrl: input.url,
          statusCode: 200,
          redirectChain: [],
          html,
          capturedAt: '2026-09-12T00:00:00Z',
        };
      },
    });

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'extract-analyze-'));
    stdout = new Capture();
    stderr = new Capture();
    seen = undefined;
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('--url이 없으면 사용자 오류다 — 실행 실패(2)와 구분한다', async () => {
    const exitCode = await run(['analyze']);

    expect(exitCode).toBe(1);
    expect(stderr.text).toContain('--url');
  });

  it('필드와 근거·값을 함께 낸다 — 🔴 AI 호출이 0회임을 출력이 말한다', async () => {
    const exitCode = await run(['analyze', '--url', 'https://news.test/article/1']);

    expect(exitCode).toBe(0);
    expect(stdout.text).toContain('AI 호출: 0회');
    expect(stdout.text).toContain('근거:');
    expect(stdout.text).toContain('설정 분석을 엔진으로 갈아끼운다');
  });

  it('🔴 저장하지 않았다는 사실을 출력이 말한다 — 코퍼스에 들어간 줄 알면 안 된다', async () => {
    await run(['analyze', '--url', 'https://news.test/article/1']);

    expect(stdout.text).toContain('저장하지 않았다');
    // 실제로도 아무것도 안 남는다.
    expect(await readdir(root)).toEqual([]);
  });

  it('URL 템플릿을 크롤러와 같은 규칙으로 치환한다', async () => {
    await run(['analyze', '--url', 'https://news.test/search?q=${keyword}', '--args', '{"keyword":"엔진"}']);

    expect(seen?.url).toContain('q=');
    expect(seen?.url).not.toContain('${keyword}');
  });

  it('잘못된 --args JSON은 사용자 오류다', async () => {
    const exitCode = await run(['analyze', '--url', 'https://news.test/a', '--args', '{beep']);

    expect(exitCode).toBe(1);
    expect(stderr.text).toContain('--args');
  });

  it('표본 id는 주소에서 결정적으로 나온다 — 두 번 분석해도 같은 id다', async () => {
    await run(['analyze', '--url', 'https://news.test/article/1']);

    expect(seen?.entryId).toBe(toOnDemandEntryId('https://news.test/article/1'));
  });

  it('--json은 기계가 읽을 결과를 그대로 낸다 — 세 표면이 같은 계약을 쓴다', async () => {
    await run(['analyze', '--url', 'https://news.test/article/1', '--json']);

    const parsed = JSON.parse(stdout.text) as { runtimeAiCalls: number; fingerprint: string };
    expect(parsed.runtimeAiCalls).toBe(0);
    expect(parsed.fingerprint.length).toBeGreaterThan(0);
  });

  it('🔴 껍데기 페이지는 판정과 함께 fail-closed로 나온다 — 성공으로 보이지 않는다', async () => {
    const exitCode = await run(['analyze', '--url', 'https://news.test/empty'], '<html><body><p>짧다</p></body></html>');

    // 판정이므로 종료 코드는 0이다 — 실행은 정상이고 결과가 "목표가 아니다"다.
    expect(exitCode).toBe(0);
    expect(stdout.text).toContain('OFF_TARGET');
    expect(stdout.text).toContain('fail-closed');
  });
});
