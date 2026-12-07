/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { CorpusEntry } from '../src/corpus/golden.js';
import { selectScorable } from '../src/corpus/golden.js';

const entry = (overrides: Partial<CorpusEntry> & { id: string }): CorpusEntry => ({
  url: 'https://example.test/article',
  pageType: 'ARTICLE',
  expectation: 'EXTRACT',
  goldenSource: 'MANUAL',
  reviewed: true,
  ...overrides,
});

describe('selectScorable', () => {
  it('미검수 표본은 기준선에서 빼되 버리지 않고 따로 돌려준다 — 조용히 빼면 표본이 줄어든 것을 모른다', () => {
    const { scorable, excluded } = selectScorable([
      entry({ id: 'reviewed', goldenSource: 'CRAWLER_REUSE', reviewed: true }),
      entry({ id: 'draft', goldenSource: 'CRAWLER_REUSE', reviewed: false }),
    ]);

    expect(scorable.map((item) => item.id)).toEqual(['reviewed']);
    expect(excluded.map((item) => item.id)).toEqual(['draft']);
  });
});
