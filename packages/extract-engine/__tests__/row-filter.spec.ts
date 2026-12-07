/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { buildPlan } from '../src/engine/extraction-plan.js';
import type { FieldPlan } from '../src/engine/extraction-plan.js';
import type { PageSnapshot } from '../src/engine/snapshot.js';
import { PlanExtractor } from '../src/strategies/plan-extractor.js';

const fields: readonly FieldPlan[] = [
  {
    fieldType: 'TITLE',
    key: 'title',
    chosen: { strategy: 'STRUCTURAL_HEURISTIC', confidence: 0.95, rationale: '메타데이터', instruction: { source: 'metadata' } },
    alternatives: [],
    runtimeAi: false,
  },
  {
    fieldType: 'ROW',
    key: 'rows',
    chosen: { strategy: 'SELECTOR', confidence: 0.9, rationale: '반복 시그니처', instruction: { selector: 'tbody > tr' } },
    alternatives: [],
    runtimeAi: false,
  },
];

const plan = buildPlan({ fingerprint: 'test@0', fields, createdBy: 'test', now: new Date(0) });

function snapshotOf(rows: readonly string[]): PageSnapshot {
  const body = rows.map((label) => `<tr><td>${label}</td><td>${'설명을 충분히 길게 채워 껍데기 판정을 피한다. '.repeat(4)}</td></tr>`).join('');
  return {
    id: 'row-filter',
    requestedUrl: 'https://example.test/calendar',
    finalUrl: 'https://example.test/calendar',
    statusCode: 200,
    redirectChain: [],
    html: `<html><head><meta property="og:title" content="경제 캘린더"></head><body>
      <table><tbody>${body}</tbody></table></body></html>`,
    capturedAt: '2026-09-06T00:00:00.000Z',
  };
}

const labels = ['미국 휴일', '고용지표 발표', 'OPEC 회의', '한국 휴일', '금리 결정', '무역수지'];

describe('행 선별 — 소비자 정책', () => {
  it('선별을 안 넘기면 나온 행을 전부 낸다 — 기본 동작을 바꾸지 않는다', async () => {
    const outcome = await new PlanExtractor(plan).extract(snapshotOf(labels));

    expect(outcome.values.rows).toHaveLength(6);
    expect(outcome.failClosed).toBe(false);
  });

  it('설정이 건 조건으로 행을 고른다 — 인베스팅 캘린더의 `휴일`이 이 모양이다', async () => {
    const outcome = await new PlanExtractor(plan, (row) => row.outerHtml.includes('휴일')).extract(snapshotOf(labels));

    expect(outcome.values.rows).toHaveLength(2);
    expect(outcome.failClosed).toBe(false);
  });

  it('🔴 조건에 맞는 행이 하나도 없어도 fail-closed가 아니다 — 정상 결과와 계획 붕괴는 다르다', async () => {
    const outcome = await new PlanExtractor(plan, () => false).extract(snapshotOf(labels));

    expect(outcome.values.rows).toHaveLength(0);
    expect(outcome.failClosed).toBe(false);
  });

  it('🔴 selector가 아무것도 못 잡으면 fail-closed다 — 계획이 깨진 것이다', async () => {
    const outcome = await new PlanExtractor(plan, () => true).extract(snapshotOf([]));

    expect(outcome.failClosed).toBe(true);
  });
});
