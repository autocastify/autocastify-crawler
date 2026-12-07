/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { CorpusEntry } from '../src/corpus/golden.js';
import type { ExtractionOutcome, Extractor } from '../src/engine/outcome.js';
import { NullExtractor } from '../src/engine/outcome.js';
import type { PageSnapshot } from '../src/engine/snapshot.js';
import { runBaseline, scoreEntry } from '../src/harness/evaluate.js';

const entry = (overrides: Partial<CorpusEntry> & { id: string }): CorpusEntry => ({
  url: 'https://news.test/article/1',
  pageType: 'ARTICLE',
  expectation: 'EXTRACT',
  goldenSource: 'MANUAL',
  reviewed: true,
  ...overrides,
});

const snapshot = (id: string): PageSnapshot => ({
  id,
  requestedUrl: 'https://news.test/article/1',
  finalUrl: 'https://news.test/article/1',
  statusCode: 200,
  redirectChain: [],
  html: '<main><article class="body">본문</article></main>',
  capturedAt: '2026-09-05T00:00:00Z',
});

const outcome = (overrides: Partial<ExtractionOutcome> = {}): ExtractionOutcome => ({
  planId: 'plan-1',
  planDigest: 'sha256:aaaa',
  pageState: { verdict: 'ON_TARGET', reason: '정상' },
  failClosed: false,
  values: {},
  fieldConfidences: { body: 0.9 },
  noiseRegions: [],
  runtimeAiCalls: 0,
  ...overrides,
});

describe('scoreEntry', () => {
  it('정답에 없는 필드는 채점하지 않는다 — 첨부 없는 정상 페이지가 매번 감점되면 안 된다', () => {
    const score = scoreEntry(
      entry({ id: 'a', golden: { title: '제목' } }),
      outcome({ values: { title: '제목' } }),
    );

    expect(score.attachments).toBeUndefined();
    expect(score.rows).toBeUndefined();
    expect(score.allCorrect).toBe(true);
  });

  it('본문에 광고 한 블록이 섞이면 부분 점수를 인정하지 않는다 — 계획 적용 건의 목표는 100%다', () => {
    const score = scoreEntry(
      entry({ id: 'a', golden: { body: [{ text: '본문' }] } }),
      outcome({ values: { body: [{ text: '본문' }, { text: '[광고]' }] } }),
    );

    expect(score.body?.recall).toBe(1);
    expect(score.body?.f1).toBeLessThan(1);
    expect(score.allCorrect).toBe(false);
  });

  it('목록형은 행 수가 맞아야 통과다', () => {
    const score = scoreEntry(
      entry({ id: 'a', pageType: 'LIST', golden: { rows: [{ fields: { t: 'A' } }, { fields: { t: 'B' } }] } }),
      outcome({ values: { rows: [{ fields: { t: 'A' } }] } }),
    );

    expect(score.rows?.countMatches).toBe(false);
    expect(score.allCorrect).toBe(false);
  });
});

describe('runBaseline', () => {
  const meta = { id: '#1', engineVersion: '0.1.0', corpusVersion: '1', now: () => new Date('2026-09-05T00:00:00Z') };

  it('미검수 표본은 채점하지 않고 제외 건수로 남긴다 — 틀린 정답이 기준선에 박히면 영구히 남는다', async () => {
    const entries = [
      entry({ id: 'reviewed', golden: { title: 'A' } }),
      entry({ id: 'draft', goldenSource: 'CRAWLER_REUSE', reviewed: false, golden: { title: 'B' } }),
    ];

    const result = await runBaseline({
      ...meta,
      entries,
      snapshots: new Map([['reviewed', snapshot('reviewed')], ['draft', snapshot('draft')]]),
      extractor: new NullExtractor(),
    });

    expect(result.baseline.evaluations.map((item) => item.entryId)).toEqual(['reviewed']);
    expect(result.baseline.excludedCount).toBe(1);
  });

  it('스냅샷이 없는 표본은 조용히 사라지지 않고 따로 보고된다', async () => {
    const result = await runBaseline({
      ...meta,
      entries: [entry({ id: 'has-snapshot' }), entry({ id: 'no-snapshot' })],
      snapshots: new Map([['has-snapshot', snapshot('has-snapshot')]]),
      extractor: new NullExtractor(),
    });

    expect(result.missingSnapshots).toEqual(['no-snapshot']);
  });

  it('NullExtractor로 돌리면 계획 커버리지 0인 진짜 출발점이 나온다 — 전략 기여도를 재려면 이 기준선이 먼저다', async () => {
    const result = await runBaseline({
      ...meta,
      entries: [entry({ id: 'a', golden: { title: 'A' } })],
      snapshots: new Map([['a', snapshot('a')]]),
      extractor: new NullExtractor(),
    });

    expect(result.baseline.summary.planCoverage).toBe(0);
    expect(result.baseline.summary.autoCompletionRate).toBe(0);
    expect(result.baseline.summary.silentFailureRate).toBe(0);
  });

  it('실패 케이스는 fail-closed로 빠져야 통과다 — NullExtractor도 실패 케이스만은 맞힌다', async () => {
    const result = await runBaseline({
      ...meta,
      entries: [entry({ id: 'queue', pageType: 'FAILURE_CASE', expectation: 'FAIL_CLOSED' })],
      snapshots: new Map([['queue', snapshot('queue')]]),
      extractor: new NullExtractor(),
    });

    expect(result.baseline.summary.failClosedDetectionRate).toBe(1);
  });

  it('추출기가 낸 계획 다이제스트를 평가에 그대로 싣는다 — 결과와 계획을 잇는 단서다', async () => {
    const fixed: Extractor = {
      name: 'fixed',
      extract: async () => outcome({ planId: 'plan-9', planDigest: 'sha256:beef' }),
    };

    const result = await runBaseline({
      ...meta,
      entries: [entry({ id: 'a' })],
      snapshots: new Map([['a', snapshot('a')]]),
      extractor: fixed,
    });

    expect(result.baseline.evaluations[0]?.planDigest).toBe('sha256:beef');
  });
});
