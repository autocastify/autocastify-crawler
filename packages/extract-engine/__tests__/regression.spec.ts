/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { Baseline } from '../src/baseline/regression.js';
import { compareBaselines } from '../src/baseline/regression.js';
import type { EntryEvaluation } from '../src/metrics/engine-metrics.js';
import { summarize } from '../src/metrics/engine-metrics.js';

const evaluation = (overrides: Partial<EntryEvaluation> & { entryId: string }): EntryEvaluation => ({
  pageType: 'ARTICLE',
  expectation: 'EXTRACT',
  planned: true,
  failClosed: false,
  fieldsAllCorrect: true,
  confidence: 0.9,
  planDigest: 'sha256:aaaa',
  ...overrides,
});

const baseline = (id: string, evaluations: EntryEvaluation[]): Baseline => ({
  id,
  runAt: '2026-09-05T00:00:00Z',
  engineVersion: '0.1.0',
  corpusVersion: '1',
  excludedCount: 0,
  evaluations,
  summary: summarize(evaluations),
});

describe('compareBaselines', () => {
  it('전체 평균이 올라도 기사형만 무너진 것을 유형별 변화가 드러낸다', () => {
    const before = baseline('#11', [
      evaluation({ entryId: 'article-1', pageType: 'ARTICLE' }),
      evaluation({ entryId: 'list-1', pageType: 'LIST', fieldsAllCorrect: false }),
      evaluation({ entryId: 'list-2', pageType: 'LIST', fieldsAllCorrect: false }),
    ]);
    const after = baseline('#12', [
      evaluation({ entryId: 'article-1', pageType: 'ARTICLE', fieldsAllCorrect: false }),
      evaluation({ entryId: 'list-1', pageType: 'LIST' }),
      evaluation({ entryId: 'list-2', pageType: 'LIST' }),
    ]);

    const report = compareBaselines(before, after);
    const article = report.byPageType.find((delta) => delta.pageType === 'ARTICLE');

    expect(after.summary.accuracyOnAutoCompleted).toBeGreaterThan(before.summary.accuracyOnAutoCompleted);
    expect(article?.before).toBe(1);
    expect(article?.after).toBe(0);
    expect(report.regressed.map((delta) => delta.entryId)).toEqual(['article-1']);
  });

  it('계획이 바뀌어 결과가 달라지면 다이제스트 변화를 함께 남긴다 — 원인을 잇는 유일한 단서다', () => {
    const before = baseline('#11', [evaluation({ entryId: 'chosun', planDigest: 'sha256:4a91' })]);
    const after = baseline('#12', [
      evaluation({ entryId: 'chosun', planDigest: 'sha256:7c02', fieldsAllCorrect: false }),
    ]);

    const report = compareBaselines(before, after);

    expect(report.regressed).toHaveLength(1);
    expect(report.regressed[0]?.planDigestChange).toBe('sha256:4a91 → sha256:7c02');
  });

  it('한쪽 회차에만 있는 표본은 개선·퇴행에 섞지 않고 따로 낸다 — 코퍼스가 바뀌면 수치 비교가 왜곡된다', () => {
    const before = baseline('#11', [evaluation({ entryId: 'kept' }), evaluation({ entryId: 'removed' })]);
    const after = baseline('#12', [evaluation({ entryId: 'kept' }), evaluation({ entryId: 'added' })]);

    const report = compareBaselines(before, after);

    expect(report.onlyInBase).toEqual(['removed']);
    expect(report.onlyInHead).toEqual(['added']);
    expect(report.regressed).toHaveLength(0);
    expect(report.improved).toHaveLength(0);
  });
});
