/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { EntryEvaluation } from '../src/metrics/engine-metrics.js';
import { isCorrect, summarize } from '../src/metrics/engine-metrics.js';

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

describe('isCorrect', () => {
  it('실패 케이스를 "성공적으로" 추출하면 오답이다 — 이 유형만 성공 판정이 반대다', () => {
    const extracted = evaluation({ entryId: 'queue-page', expectation: 'FAIL_CLOSED', failClosed: false });

    expect(isCorrect(extracted)).toBe(false);
  });

  it('실패 케이스는 fail-closed로 빠져야 정답이다', () => {
    const blocked = evaluation({ entryId: 'queue-page', expectation: 'FAIL_CLOSED', failClosed: true });

    expect(isCorrect(blocked)).toBe(true);
  });
});

describe('summarize', () => {
  it('계획이 있어도 실행에서 fail-closed 되면 계획 커버리지만 오르고 자동 완료율은 오르지 않는다', () => {
    const metrics = summarize([
      evaluation({ entryId: 'a' }),
      evaluation({ entryId: 'b', planned: true, failClosed: true }),
    ]);

    expect(metrics.planCoverage).toBe(1);
    expect(metrics.autoCompletionRate).toBe(0.5);
  });

  it('전부 fail-closed로 넘기면 정확도는 100%가 되고 자동 완료율은 0이 된다 — 한쪽만 보면 속는다', () => {
    const metrics = summarize([
      evaluation({ entryId: 'a', failClosed: true }),
      evaluation({ entryId: 'b', failClosed: true }),
    ]);

    expect(metrics.accuracyOnAutoCompleted).toBe(0);
    expect(metrics.autoCompletionRate).toBe(0);
  });

  it('조용한 실패율의 분모는 전체다 — 자동 완료 대비로 두면 (1 - 정확도)와 같은 값이라 새 정보가 없다', () => {
    const entries: EntryEvaluation[] = [
      ...Array.from({ length: 3 }, (_, index) => evaluation({ entryId: `ok-${index}` })),
      evaluation({ entryId: 'silent', fieldsAllCorrect: false }),
      ...Array.from({ length: 6 }, (_, index) => evaluation({ entryId: `closed-${index}`, failClosed: true })),
    ];

    const metrics = summarize(entries);

    expect(metrics.total).toBe(10);
    expect(metrics.silentFailureRate).toBeCloseTo(0.1);
    expect(1 - metrics.accuracyOnAutoCompleted).toBeCloseTo(0.25);
  });

  it('신뢰도 0.9라고 한 건들이 실제로 절반만 맞으면 보정 표가 그것을 드러낸다', () => {
    const metrics = summarize([
      evaluation({ entryId: 'a', confidence: 0.92 }),
      evaluation({ entryId: 'b', confidence: 0.95, fieldsAllCorrect: false }),
    ]);

    const bucket = metrics.calibration.find((candidate) => candidate.from === 0.9);

    expect(bucket?.count).toBe(2);
    expect(bucket?.observedAccuracy).toBe(0.5);
  });

  it('실패 케이스 탐지율은 추출 표본과 분리해 낸다', () => {
    const metrics = summarize([
      evaluation({ entryId: 'article' }),
      evaluation({ entryId: 'queue', pageType: 'FAILURE_CASE', expectation: 'FAIL_CLOSED', failClosed: true }),
      evaluation({ entryId: 'blocked', pageType: 'FAILURE_CASE', expectation: 'FAIL_CLOSED', failClosed: false }),
    ]);

    expect(metrics.extractTotal).toBe(1);
    expect(metrics.failureCaseTotal).toBe(2);
    expect(metrics.failClosedDetectionRate).toBe(0.5);
  });
});
