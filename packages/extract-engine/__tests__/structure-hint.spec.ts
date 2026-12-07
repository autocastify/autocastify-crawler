/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PageSnapshot } from '../src/engine/snapshot.js';
import type { StructureHint } from '../src/engine/structure-hint.js';
import { StructuralExtractor } from '../src/strategies/structural-extractor.js';
import { loadHint, removeHint, saveHint } from '../src/store/hint-store.js';
import { summarize } from '../src/metrics/engine-metrics.js';
import type { EntryEvaluation } from '../src/metrics/engine-metrics.js';

/** 🔴 컨테이너 후보는 300자, 목표 상태 판정은 본문 400자를 요구한다 — 짧으면 후보 자체가 안 된다. */
const LONG = (label: string) =>
  `${label} 문단이며 컨테이너 후보 조건(300자)과 목표 상태 판정(400자)을 둘 다 넘기려고 일부러 길게 적어 둔 문장이다. `.repeat(3);

/**
 * 본문 후보가 둘인 페이지.
 *
 * 🔴 **엔진이 힌트와 다른 것을 고르도록 만들어야 한다.** 처음엔 경쟁자를 `<aside>`로 뒀는데
 * 그 태그는 컨테이너 후보 목록에 없어 애초에 경쟁이 없었고, 힌트 테스트가 무의미하게
 * 통과하고 있었다 — `div.related`를 더 크게 두어 무힌트 엔진이 그쪽을 고르게 한다.
 */
const snapshot: PageSnapshot = {
  id: 'hinted',
  requestedUrl: 'https://news.test/article/1',
  finalUrl: 'https://news.test/article/1',
  statusCode: 200,
  redirectChain: [],
  capturedAt: '2026-09-05T00:00:00.000Z',
  html: `<html><head><title>제목이다</title></head><body>
    <article class="real-body"><p>${LONG('본문 첫')}</p><p>${LONG('본문 둘째')}</p></article>
    <div class="related"><p>${LONG('관련기사 첫')}</p><p>${LONG('관련기사 둘째')}</p><p>${LONG('관련기사 셋째')}</p><p>${LONG('관련기사 넷째')}</p></div>
  </body></html>`,
};

const hint = (over: Partial<StructureHint>): StructureHint => ({
  entryId: 'hinted',
  at: '2026-09-05T00:00:00.000Z',
  ...over,
});

const evaluation = (over: Partial<EntryEvaluation>): EntryEvaluation => ({
  entryId: 'e',
  pageType: 'ARTICLE',
  expectation: 'EXTRACT',
  planned: true,
  failClosed: false,
  fieldsAllCorrect: true,
  confidence: 0.9,
  planDigest: 'sha256:x',
  ...over,
});

describe('구조 힌트', () => {
  describe('분석 제약', () => {
    it('🔴 사람이 지목한 컨테이너를 본문으로 쓴다 — 엔진의 판단을 덮는다', async () => {
      // 먼저 엔진이 다른 것을 고르는지 확인한다. 같은 것을 골랐으면 이 테스트는 아무것도 안 잰다.
      const unaided = await new StructuralExtractor().extract(snapshot);
      expect(unaided.values.body?.map((block) => block.text).join(' ')).toContain('관련기사');

      const outcome = await new StructuralExtractor(undefined, hint({ body: 'article.real-body' })).extract(snapshot);
      const body = outcome.plan?.fields.find((field) => field.fieldType === 'BODY');

      expect(body?.chosen.strategy).toBe('HUMAN_HINT');
      expect(outcome.values.body?.map((block) => block.text).join(' ')).toContain('본문 첫');
      expect(outcome.values.body?.map((block) => block.text).join(' ')).not.toContain('관련기사');
    });

    it('🔴 사람이 찍은 것은 전략으로 드러난다 — 안 드러내면 사람이 메운 것이 엔진 성능으로 집계된다', async () => {
      const unaided = await new StructuralExtractor().extract(snapshot);
      const aided = await new StructuralExtractor(undefined, hint({ body: 'article.real-body' })).extract(snapshot);

      expect(unaided.plan?.fields.every((field) => field.chosen.strategy !== 'HUMAN_HINT')).toBe(true);
      expect(aided.plan?.fields.some((field) => field.chosen.strategy === 'HUMAN_HINT')).toBe(true);
    });

    it('🔴 사람이 채우는 것은 한두 칸뿐이다 — 제목은 그대로 엔진이 만든다', async () => {
      const outcome = await new StructuralExtractor(undefined, hint({ body: 'article.real-body' })).extract(snapshot);
      const title = outcome.plan?.fields.find((field) => field.fieldType === 'TITLE');

      expect(title?.chosen.strategy).toBe('STRUCTURAL_HEURISTIC');
      expect(outcome.values.title).toBe('제목이다');
    });

    it('엔진의 순위는 대안으로 남는다 — 사람도 틀리므로 되돌릴 길이 있어야 한다', async () => {
      const outcome = await new StructuralExtractor(undefined, hint({ body: 'article.real-body' })).extract(snapshot);
      const body = outcome.plan?.fields.find((field) => field.fieldType === 'BODY');

      expect(body?.alternatives.length).toBeGreaterThan(0);
    });

    it('신뢰도를 1.0으로 박지 않는다 — 사람도 틀리며 맞았는지는 관문의 채점이 판정한다', async () => {
      const outcome = await new StructuralExtractor(undefined, hint({ body: 'article.real-body' })).extract(snapshot);
      const body = outcome.plan?.fields.find((field) => field.fieldType === 'BODY');

      expect(body?.chosen.confidence).toBeLessThan(1);
      expect(body?.chosen.confidence).toBeGreaterThan(0.6);
    });

    it('🔴 못 찾는 본문 힌트는 조용히 엔진 판단으로 되돌아가지 않는다 — 사람이 적용된 줄 착각한다', async () => {
      // 실제로 그렇게 동작했고 API 테스트가 잡았다. 되돌아가면 사람은 "채택"을 보고 자기
      // 힌트가 반영된 줄 알게 되며, 그 착각 위에서 다음 판단이 쌓인다.
      const outcome = await new StructuralExtractor(undefined, hint({ body: '.nowhere-at-all' })).extract(snapshot);

      expect(outcome.values.body).toBeUndefined();
      expect(outcome.plan?.fields.some((field) => field.fieldType === 'BODY')).toBeFalsy();
    });

    it('🔴 못 찾는 행 힌트는 조용히 전체 탐색으로 되돌아가지 않는다 — 사람이 적용된 줄 착각한다', async () => {
      const outcome = await new StructuralExtractor(undefined, hint({ rows: '.nowhere' })).extract(snapshot);

      expect(outcome.plan?.fields.some((field) => field.fieldType === 'ROW')).toBe(false);
      expect(outcome.values.rows).toBeUndefined();
    });

    it('힌트가 없으면 판단이 그대로다 — 빈 힌트가 분석을 바꾸지 않는다', async () => {
      const unaided = await new StructuralExtractor().extract(snapshot);
      const empty = await new StructuralExtractor(undefined, hint({})).extract(snapshot);

      expect(empty.plan?.digest).toBe(unaided.plan?.digest);
    });
  });

  describe('지표 분리', () => {
    it('🔴 커버리지를 엔진 자력과 사람 지정으로 가른다 — 합계만 보면 엔진이 좋아진 줄 착각한다', () => {
      const metrics = summarize([
        evaluation({ entryId: 'a' }),
        evaluation({ entryId: 'b', humanAssisted: true }),
        evaluation({ entryId: 'c', humanAssisted: true }),
        evaluation({ entryId: 'd', planned: false }),
      ]);

      expect(metrics.planCoverage).toBe(0.75);
      expect(metrics.planCoverageUnaided).toBe(0.25);
      expect(metrics.planCoverageHumanAssisted).toBe(0.5);
    });
  });

  describe('저장소', () => {
    let root: string;

    beforeEach(async () => {
      root = await mkdtemp(join(tmpdir(), 'extract-hint-'));
    });

    afterEach(async () => {
      await rm(root, { recursive: true, force: true });
    });

    it('저장한 힌트를 그대로 읽고 지울 수 있다 — 지우면 엔진 자력으로 돌아간다', async () => {
      await saveHint(root, hint({ body: 'article.real-body', note: '관련기사가 본문을 이겼다' }));

      expect(await loadHint(root, 'hinted')).toMatchObject({ body: 'article.real-body' });
      expect(await removeHint(root, 'hinted')).toBe(true);
      expect(await loadHint(root, 'hinted')).toBeUndefined();
    });
  });
});
