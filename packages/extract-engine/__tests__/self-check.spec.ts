/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { ExtractionOutcome } from '../src/engine/outcome.js';
import type { PlanObservation } from '../src/monitor/self-check.js';
import { observe, selfCheck } from '../src/monitor/self-check.js';

const outcome = (overrides: Partial<ExtractionOutcome> = {}): ExtractionOutcome => ({
  planId: 'news.test/@abc',
  planDigest: 'sha256:aaaa',
  pageState: { verdict: 'ON_TARGET', reason: '정상' },
  failClosed: false,
  values: {
    title: '제목',
    publishedAt: '2026-09-01T09:12:00+09:00',
    body: Array.from({ length: 12 }, (_, i) => ({ text: `문단 ${i} 내용이 충분히 길다.` })),
  },
  fieldConfidences: { body: 0.8 },
  noiseRegions: [],
  runtimeAiCalls: 0,
  ...overrides,
});

const settled = (over: Partial<PlanObservation> = {}): PlanObservation => ({
  planId: 'news.test/@abc',
  runs: 10,
  bodyBlocks: 12,
  bodyChars: 200,
  rows: 0,
  fields: ['title', 'publishedAt', 'body'],
  updatedAt: '2026-09-01T00:00:00Z',
  ...over,
});

describe('selfCheck', () => {
  it('관측이 쌓이기 전에는 비교하지 않는다 — 새 계획이 매번 열화로 잡히면 안 된다', () => {
    const result = selfCheck(outcome({ values: { title: '제목' } }), settled({ runs: 1 }));

    expect(result.healthy).toBe(true);
  });

  it('평소 뽑히던 필드가 사라지면 한 건만으로 열화로 본다 — 사이트 개편의 첫 증상이다', () => {
    const result = selfCheck(outcome({ values: { title: '제목' } }), settled());

    expect(result.healthy).toBe(false);
    expect(result.signals.some((signal) => signal.name === '필드 결측')).toBe(true);
  });

  it('본문이 평소의 절반 아래로 줄면 경고한다', () => {
    const result = selfCheck(
      outcome({ values: { ...outcome().values, body: [{ text: '한 문단만 남았다 아주 길게' }] } }),
      settled(),
    );

    expect(result.signals.some((signal) => signal.name === '본문 급감')).toBe(true);
  });

  it('행이 평소보다 두 배 넘게 늘어도 이상으로 본다 — 추천 목록까지 삼킨 경우다', () => {
    const rows = Array.from({ length: 90 }, () => ({ fields: { title: '행' } }));
    const result = selfCheck(outcome({ values: { ...outcome().values, rows } }), settled({ rows: 30 }));

    expect(result.signals.some((signal) => signal.name === '행 급증')).toBe(true);
  });

  it('날짜가 값으로 안 읽히면 관측과 무관하게 열화다', () => {
    const result = selfCheck(outcome({ values: { ...outcome().values, publishedAt: '작성일 미상' } }));

    expect(result.healthy).toBe(false);
    expect(result.signals[0]?.severity).toBe('CRITICAL');
  });

  it('아무것도 못 뽑았는데 통과시키면 잡는다 — 조용한 실패의 정의다', () => {
    const result = selfCheck(outcome({ values: {}, failClosed: false }));

    expect(result.healthy).toBe(false);
    expect(result.signals.some((signal) => signal.name === '빈 결과 통과')).toBe(true);
  });

  it('경고 하나는 흔들림으로 넘기고 둘이면 열화로 본다', () => {
    const one = selfCheck(
      outcome({ values: { ...outcome().values, body: Array.from({ length: 5 }, () => ({ text: '문단 내용이 충분히 길다.' })) } }),
      settled({ bodyChars: 10 }),
    );

    expect(one.signals.filter((signal) => signal.severity === 'WARNING')).toHaveLength(1);
    expect(one.healthy).toBe(true);
  });
});

describe('observe', () => {
  it('이동평균으로 갱신한다 — 마지막 값만 쓰면 이상치가 평소가 되어 다음부터 못 잡는다', () => {
    const spike = outcome({ values: { ...outcome().values, body: [{ text: '한 블록만 남았다 길게' }] } });

    const next = observe(spike, settled());

    expect(next.bodyBlocks).toBeGreaterThan(1);
    expect(next.bodyBlocks).toBeLessThan(12);
  });

  it('한 번이라도 없던 필드는 평소 있는 것에서 뺀다', () => {
    const next = observe(outcome({ values: { title: '제목' } }), settled());

    expect(next.fields).toEqual(['title']);
  });
});
