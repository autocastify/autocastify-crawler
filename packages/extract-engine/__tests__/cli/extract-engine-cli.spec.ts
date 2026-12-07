/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { PageSnapshot } from '../../src/engine/snapshot.js';
import { runExtractEngineCli } from '../../src/cli/extract-engine-cli.js';
import { loadCorpus, saveCorpusEntry } from '../../src/store/corpus-store.js';
import { loadSnapshot, saveSnapshot } from '../../src/store/snapshot-store.js';
import { DEFAULT_ACCESS_PLAN, resolveAccessPlan, type AccessPlan } from '../../src/engine/access-plan.js';

class Capture extends Writable {
  text = '';

  override _write(chunk: Buffer, _encoding: string, callback: () => void): void {
    this.text += chunk.toString();
    callback();
  }
}

const snapshot = (id: string, overrides: Partial<PageSnapshot> = {}): PageSnapshot => ({
  id,
  requestedUrl: 'https://news.test/article/1',
  finalUrl: 'https://news.test/article/1',
  statusCode: 200,
  redirectChain: [],
  html: '<main><article class="body">본문</article></main>',
  capturedAt: '2026-09-05T00:00:00Z',
  ...overrides,
});

describe('runExtractEngineCli', () => {
  let root: string;
  let stdout: Capture;
  let stderr: Capture;

  const run = (
    argv: string[],
    capture?: (input: {
      entryId: string;
      url: string;
      accessPlan?: Partial<import('../../src/engine/access-plan.js').AccessPlan>;
    }) => Promise<PageSnapshot>,
  ) =>
    runExtractEngineCli(argv, {
      stdout,
      stderr,
      env: { AUTOCAST_EXTRACT_CORPUS_DIR: root },
      now: () => new Date('2026-09-05T00:00:00Z'),
      capture,
    });

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'extract-engine-'));
    stdout = new Capture();
    stderr = new Capture();
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('알 수 없는 명령은 사용법과 함께 사용자 오류로 끝난다 — 실행 실패(2)와 구분한다', async () => {
    const exitCode = await run(['nonsense']);

    expect(exitCode).toBe(1);
    expect(stderr.text).toContain('알 수 없는 명령');
  });

  describe('snapshot add', () => {
    it('리다이렉트되면 최종 URL과 함께 경고를 남긴다 — 대기열로 튕긴 것을 놓치지 않기 위함이다', async () => {
      const exitCode = await run(
        ['snapshot', 'add', '--id', 'lotto', '--url', 'https://lottery.test/gameResult.do', '--type', 'MACRO_REQUIRED'],
        async () =>
          snapshot('lotto', {
            requestedUrl: 'https://lottery.test/gameResult.do',
            finalUrl: 'https://lottery.test/errorPage',
            redirectChain: ['https://lottery.test/gameResult.do'],
          }),
      );

      expect(exitCode).toBe(0);
      expect(stdout.text).toContain('리다이렉트됨');
      expect(stdout.text).toContain('https://lottery.test/errorPage');
    });

    it('등록한 표본은 미검수 상태이며 그 사실을 알린다 — 검수 전에는 기준선에 못 들어간다', async () => {
      await run(['snapshot', 'add', '--id', 'a', '--url', 'https://news.test/article/1'], async () => snapshot('a'));

      const entries = await loadCorpus(root);

      expect(entries[0]?.reviewed).toBe(false);
      expect(stdout.text).toContain('미검수');
    });

    it('🔴 다시 뜨면 정답·검수 상태를 지키고 스냅샷만 간다 — 코퍼스는 되살릴 수 없다', async () => {
      await saveSnapshot(root, snapshot('a'));
      await saveCorpusEntry(root, {
        id: 'a',
        url: 'https://news.test/article/1',
        pageType: 'ARTICLE',
        expectation: 'EXTRACT',
        goldenSource: 'MANUAL',
        reviewed: true,
        golden: { title: '지켜야 하는 정답' },
      });

      const exitCode = await run(
        ['snapshot', 'add', '--id', 'a', '--url', 'https://news.test/article/1'],
        async () => snapshot('a', { html: '<main><article class="body">새 본문</article></main>' }),
      );

      expect(exitCode).toBe(0);
      const [entry] = await loadCorpus(root);
      expect(entry?.reviewed).toBe(true);
      expect(entry?.golden?.title).toBe('지켜야 하는 정답');
      expect(stdout.text).toContain('기존 표본의 정답·검수 상태를 보존한다');
    });

    it('--force를 주면 정답까지 새로 시작한다', async () => {
      await saveSnapshot(root, snapshot('a'));
      await saveCorpusEntry(root, {
        id: 'a',
        url: 'https://news.test/article/1',
        pageType: 'ARTICLE',
        expectation: 'EXTRACT',
        goldenSource: 'MANUAL',
        reviewed: true,
        golden: { title: '버릴 정답' },
      });

      await run(['snapshot', 'add', '--id', 'a', '--url', 'https://news.test/article/1', '--force'], async () =>
        snapshot('a'),
      );

      const [entry] = await loadCorpus(root);
      expect(entry?.reviewed).toBe(false);
      expect(entry?.golden).toBeUndefined();
    });

    it('🔴 목표 페이지가 아닌 캡처는 멀쩡한 스냅샷을 덮지 않는다 — 차단·대기열이 표본 자리를 차지한다', async () => {
      await saveSnapshot(root, snapshot('a', { html: `<main><article>${'본문 '.repeat(200)}</article></main>` }));
      await saveCorpusEntry(root, {
        id: 'a',
        url: 'https://news.test/article/1',
        pageType: 'ARTICLE',
        expectation: 'EXTRACT',
        goldenSource: 'MANUAL',
        reviewed: true,
      });

      const exitCode = await run(
        ['snapshot', 'add', '--id', 'a', '--url', 'https://news.test/article/1'],
        async () => snapshot('a', { statusCode: 403, html: '<html><body></body></html>' }),
      );

      expect(exitCode).toBe(0);
      expect(stdout.text).toContain('기존 스냅샷을 지켰다');
      const kept = await loadSnapshot(root, 'a');
      expect(kept?.statusCode).toBe(200);
    });

    it('🔴 접근 계획을 스냅샷에 찍고 다시 뜰 때 이어받는다 — 안 물려주면 다른 조건으로 뜬 것이 같은 자리에 앉는다', async () => {
      await saveSnapshot(root, snapshot('a', { accessPlan: { ...DEFAULT_ACCESS_PLAN, timeoutMs: 60_000 } }));
      await saveCorpusEntry(root, {
        id: 'a',
        url: 'https://news.test/article/1',
        pageType: 'ARTICLE',
        expectation: 'EXTRACT',
        goldenSource: 'MANUAL',
        reviewed: false,
      });

      let received: Partial<AccessPlan> | undefined;
      await run(['snapshot', 'add', '--id', 'a', '--url', 'https://news.test/article/1'], async (input) => {
        received = input.accessPlan;
        return snapshot('a', { accessPlan: resolveAccessPlan(input.accessPlan) });
      });

      expect(received?.timeoutMs).toBe(60_000);
      expect(stdout.text).toContain('지난 계획을 이어받음');
    });

    it('--id가 없으면 사용자 오류다', async () => {
      const exitCode = await run(['snapshot', 'add', '--url', 'https://news.test/1'], async () => snapshot('x'));

      expect(exitCode).toBe(1);
      expect(stderr.text).toContain('--id');
    });
  });

  describe('baseline run', () => {
    it('미검수 표본을 제외하고 그 사실을 출력에 남긴다 — 조용히 빼면 표본이 줄어든 것을 모른다', async () => {
      await saveCorpusEntry(root, {
        id: 'draft',
        url: 'https://news.test/article/1',
        pageType: 'ARTICLE',
        expectation: 'EXTRACT',
        goldenSource: 'CRAWLER_REUSE',
        reviewed: false,
        golden: { title: '제목' },
      });
      await saveSnapshot(root, snapshot('draft'));

      const exitCode = await run(['baseline', 'run', '--id', '1']);

      expect(exitCode).toBe(0);
      expect(stdout.text).toContain('미검수라 채점에서 뺀 표본 1건');
    });

    it('스냅샷이 없는 표본을 경고로 남긴다', async () => {
      await saveCorpusEntry(root, {
        id: 'no-snapshot',
        url: 'https://news.test/article/1',
        pageType: 'ARTICLE',
        expectation: 'EXTRACT',
        goldenSource: 'MANUAL',
        reviewed: true,
      });

      await run(['baseline', 'run', '--id', '1']);

      expect(stdout.text).toContain('스냅샷 없는 표본 1건');
    });

    it('코퍼스가 비어 있으면 사용자 오류로 끝난다', async () => {
      const exitCode = await run(['baseline', 'run', '--id', '1']);

      expect(exitCode).toBe(1);
    });
  });

  describe('queue', () => {
    const article = (id: string, expectation: 'EXTRACT' | 'FAIL_CLOSED') => ({
      id,
      url: 'https://news.test/article/1',
      pageType: 'ARTICLE' as const,
      expectation,
      goldenSource: 'MANUAL' as const,
      reviewed: true,
    });

    it('기준선 실행에서 막힌 건을 큐에 넣는다 — 측정만 하면 워커가 소비할 대상이 없다', async () => {
      await saveCorpusEntry(root, article('stuck', 'EXTRACT'));
      await saveSnapshot(root, snapshot('stuck'));

      await run(['baseline', 'run', '--id', '1']);
      stdout.text = '';
      await run(['queue', 'list']);

      expect(stdout.text).toContain('stuck');
      expect(stdout.text).toContain('재분석 대기');
    });

    it('🔴 fail-closed를 기대하는 표본은 큐에 넣지 않는다 — 영원히 해소되지 않는 항목이 쌓인다', async () => {
      await saveCorpusEntry(root, article('failure-case', 'FAIL_CLOSED'));
      await saveSnapshot(root, snapshot('failure-case'));

      await run(['baseline', 'run', '--id', '1']);
      stdout.text = '';
      await run(['queue', 'list']);

      expect(stdout.text).toContain('큐가 비어 있다');
    });

    it('사람이 넣은 건을 상세로 보여주고 해소로 표시할 수 있다', async () => {
      await saveCorpusEntry(root, article('yna', 'EXTRACT'));
      await saveSnapshot(root, snapshot('yna'));

      await run(['queue', 'add', '--entry', 'yna', '--reason', '본문 경계가 애매하다']);
      stdout.text = '';
      await run(['queue', 'show', '--id', 'yna']);
      expect(stdout.text).toContain('HUMAN_REQUEST');
      expect(stdout.text).toContain('본문 경계가 애매하다');

      await run(['queue', 'resolve', '--id', 'yna', '--note', '사람이 계획을 지정했다']);
      stdout.text = '';
      await run(['queue', 'show', '--id', 'yna']);
      expect(stdout.text).toContain('해소');
      expect(stdout.text).toContain('사람이 계획을 지정했다');
    });

    it('코퍼스에 없는 표본을 넣으려 하면 사용자 오류다', async () => {
      const exitCode = await run(['queue', 'add', '--entry', 'nope']);

      expect(exitCode).toBe(1);
      expect(stderr.text).toContain('코퍼스에 nope가 없다');
    });
  });

  describe('baseline compare', () => {
    it('나빠진 건을 먼저 보여준다 — 평균만 보면 특정 표본의 붕괴를 놓친다', async () => {
      await saveCorpusEntry(root, {
        id: 'a',
        url: 'https://news.test/article/1',
        pageType: 'ARTICLE',
        expectation: 'FAIL_CLOSED',
        goldenSource: 'MANUAL',
        reviewed: true,
      });
      await saveSnapshot(root, snapshot('a'));

      await run(['baseline', 'run', '--id', 'first']);
      await run(['baseline', 'run', '--id', 'second']);
      await run(['baseline', 'compare', '--base', 'first', '--head', 'second']);

      expect(stdout.text).toContain('나빠진 건 0');
      expect(stdout.text.indexOf('나빠진 건')).toBeLessThan(stdout.text.indexOf('좋아진 건'));
    });

    it('없는 회차를 비교하면 사용자 오류다', async () => {
      const exitCode = await run(['baseline', 'compare', '--base', 'x', '--head', 'y']);

      expect(exitCode).toBe(1);
    });
  });
});
