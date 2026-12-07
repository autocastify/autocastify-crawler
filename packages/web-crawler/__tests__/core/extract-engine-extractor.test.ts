/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, beforeAll, afterAll } from '@jest/globals';
import { ANALYZER_VERSION, buildPlan, savePlan, toFingerprint } from '@autocast/extract-engine';
import type { ExtractionPlan, FieldPlan, OutputSchema, PageSnapshot } from '@autocast/extract-engine';
import { ExtractEngineExtractor } from '../../src/core/extract-engine-extractor.class.js';
import type { ExtractionObservation } from '../../src/core/extract-engine-extractor.class.js';
import type { CrawlerPage } from '../../src/core/browser-port.js';
import type { CollectionConfig, ExtractionResult } from '../../src/types/web-crawler.type.js';

const URL_UNDER_TEST = 'https://news.test/list';

/** 행이 3개인 목록. 지문·행 추출이 실제로 돌 만큼의 최소 문서다. */
const LIST_HTML = `<!doctype html><html><head>
  <title>목록</title>
  <meta property="og:title" content="시험 목록">
</head><body><main class="board"><table class="rows"><tbody>
  ${Array.from({ length: 3 }, (_, index) => {
    const padding = `본문을 채우는 문장 ${index}. `.repeat(20);
    return `<tr class="row"><td><a href="/a/${index}">기사 ${index}</a></td><td>2026-09-0${index + 1}</td><td>${padding}</td></tr>`;
  }).join('')}
</tbody></table></main></body></html>`;

function page(html = LIST_HTML, url = URL_UNDER_TEST): CrawlerPage {
  return {
    content: async () => html,
    url: () => url,
    lastResponseStatus: () => 200,
    // 캡처와 같은 표시를 남기려고 어댑터가 부른다. 여기서는 DOM이 없어 아무것도 표시하지 않는다.
    evaluate: async () => 0,
  } as unknown as CrawlerPage;
}

const collection = (): CollectionConfig =>
  ({
    selector: '.rows',
    contentType: 'CONTENT',
    dataName: '목록',
    dataKey: 'list',
    extractionSpecs: [],
  }) as unknown as CollectionConfig;

function snapshotOf(html = LIST_HTML, url = URL_UNDER_TEST): PageSnapshot {
  return {
    id: 'list',
    requestedUrl: url,
    finalUrl: url,
    statusCode: 200,
    redirectChain: [],
    html,
    capturedAt: new Date().toISOString(),
  };
}

function planFor(html: string, fields: readonly FieldPlan[], outputSchema?: OutputSchema): ExtractionPlan {
  return buildPlan({
    fingerprint: toFingerprint(snapshotOf(html)),
    fields,
    createdBy: 'test',
    now: new Date(),
    ...(outputSchema === undefined ? {} : { outputSchema }),
  });
}

const field = (fieldType: FieldPlan['fieldType'], key: string, selector?: string): FieldPlan => ({
  fieldType,
  key,
  chosen: {
    strategy: selector === undefined ? 'STRUCTURAL_HEURISTIC' : 'SELECTOR',
    confidence: 0.9,
    rationale: '시험용',
    ...(selector === undefined ? { instruction: {} } : { instruction: { selector } }),
  },
  alternatives: [],
  runtimeAi: false,
});

describe('ExtractEngineExtractor — 계획이 없으면 그 자리에서 fail-closed 한다', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'extract-engine-extractor-'));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('🔴 계획이 없으면 값을 내보내지 않고 `NO_PLAN`으로 알린다 — 크롤 도중에 분석하지 않는다', async () => {
    const observations: ExtractionObservation[] = [];
    const extractor = new ExtractEngineExtractor({
      root: join(root, 'empty'),
      requestedUrl: URL_UNDER_TEST,
      onExtraction: (observation) => observations.push(observation),
    });

    const results = await extractor.process(page(), collection());

    expect(results).toEqual([]);
    expect(observations[0]).toMatchObject({
      dataKey: 'list',
      failClosed: true,
      failClosedReason: 'NO_PLAN',
      planId: null,
      planDigest: null,
      rowCount: 0,
      // 🔴 기대값은 0이다. 실행 경로에 AI가 없다는 것이 이 엔진의 전제다.
      runtimeAiCalls: 0,
    });
    // 계획을 못 찾았을 때 **무엇으로 찾았는지**가 남아야 커버리지를 셀 수 있다.
    expect(observations[0]?.fingerprint).toContain('news.test/list');
  });

  it('🔴 분석기 판이 다른 계획은 재사용하지 않는다 — 캐시는 만든 코드가 바뀌면 무효다', async () => {
    const stale = { ...planFor(LIST_HTML, [field('ROW', 'rows', 'tbody > tr.row')]), analyzerVersion: ANALYZER_VERSION - 1 };
    const staleRoot = join(root, 'stale');
    await savePlan(staleRoot, stale);

    const observations: ExtractionObservation[] = [];
    const results = await new ExtractEngineExtractor({
      root: staleRoot,
      requestedUrl: URL_UNDER_TEST,
      onExtraction: (observation) => observations.push(observation),
    }).process(page(), collection());

    expect(results).toEqual([]);
    expect(observations[0]?.failClosedReason).toBe('NO_PLAN');
  });

  it('계획이 있으면 행을 뽑고 신뢰도·다이제스트를 관측으로 낸다', async () => {
    const plan = planFor(LIST_HTML, [field('TITLE', 'title'), field('ROW', 'rows', 'tbody > tr.row')]);
    const planRoot = join(root, 'rows');
    await savePlan(planRoot, plan);

    const observations: ExtractionObservation[] = [];
    const results = await new ExtractEngineExtractor({
      root: planRoot,
      requestedUrl: URL_UNDER_TEST,
      onExtraction: (observation) => observations.push(observation),
    }).process(page(), collection());

    expect(results).toHaveLength(3);
    expect(observations[0]).toMatchObject({ failClosed: false, planDigest: plan.digest, rowCount: 3 });
    expect(observations[0]?.fieldConfidences['rows']).toBe(0.9);
  });

  it('🔴 행마다 열이 달라도 열을 맞춘다 — 첫 행에 없던 값이 표에서 통째로 사라진다', async () => {
    // 두 번째 행에만 링크가 없어 `link` 열이 비는 문서다.
    const html = LIST_HTML.replace('<a href="/a/1">기사 1</a>', '기사 1');
    const plan = planFor(html, [field('TITLE', 'title'), field('ROW', 'rows', 'tbody > tr.row')]);
    const planRoot = join(root, 'ragged');
    await savePlan(planRoot, plan);

    const results = await new ExtractEngineExtractor({ root: planRoot, requestedUrl: URL_UNDER_TEST }).process(
      page(html),
      collection(),
    );

    const keysOf = (row: ExtractionResult[]) => row.map((cell) => cell.dataKey);
    expect(results.length).toBeGreaterThan(1);
    expect(keysOf(results[1]!)).toEqual(keysOf(results[0]!));
  });

  it('🔴 목표 페이지가 아니면 값을 내보내지 않는다 — 대기열을 정확히 분석해 성공을 내는 것이 최대 실패 모드다', async () => {
    const queueHtml = '<!doctype html><html><head><title>접속 대기 중</title></head><body>잠시만 기다려 주세요.</body></html>';
    const plan = planFor(queueHtml, [field('TITLE', 'title'), field('ROW', 'rows', 'tbody > tr.row')]);
    const planRoot = join(root, 'queue');
    await savePlan(planRoot, plan);

    const observations: ExtractionObservation[] = [];
    const results = await new ExtractEngineExtractor({
      root: planRoot,
      requestedUrl: URL_UNDER_TEST,
      onExtraction: (observation) => observations.push(observation),
    }).process(page(queueHtml), collection());

    expect(results).toEqual([]);
    expect(observations[0]?.pageState.verdict).toBe('OFF_TARGET');
    expect(observations[0]?.failClosedReason).toBe('OFF_TARGET');
  });

  it('비교 대상을 넘기면 같은 DOM에서 설정 방식도 함께 돌려 관측에 싣는다', async () => {
    const plan = planFor(LIST_HTML, [field('TITLE', 'title'), field('ROW', 'rows', 'tbody > tr.row')]);
    const planRoot = join(root, 'compare');
    await savePlan(planRoot, plan);

    const observations: ExtractionObservation[] = [];
    const baseline = { process: async () => [[{ dataKey: 'x' } as ExtractionResult]] };

    await new ExtractEngineExtractor({
      root: planRoot,
      requestedUrl: URL_UNDER_TEST,
      baseline,
      onExtraction: (observation) => observations.push(observation),
    }).process(page(), collection());

    expect(observations[0]?.baselineExtractions).toHaveLength(1);
  });

  it('비교 대상을 안 넘기면 설정 방식을 돌리지 않는다 — 기본으로 두 번 일하지 않는다', async () => {
    const observations: ExtractionObservation[] = [];

    await new ExtractEngineExtractor({
      root: join(root, 'empty'),
      requestedUrl: URL_UNDER_TEST,
      onExtraction: (observation) => observations.push(observation),
    }).process(page(), collection());

    expect(observations[0]?.baselineExtractions).toBeUndefined();
  });
});

describe('이름 계약과 행 선별 — 소비 계약을 잇는 두 가지', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'extract-engine-contract-'));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('🔴 이름 계약이 있으면 소비자 열 이름으로 낸다 — 값이 아니라 이름이 대체를 막는다', async () => {
    const schema: OutputSchema = {
      rationale: '기존 설정의 열 계약',
      columns: [
        { key: 'headline', name: '제목', from: 'title' },
        { key: 'articleUrl', name: '기사주소', from: 'link' },
        { key: 'publishedOn', name: '작성일', from: 'field1' },
      ],
    };
    const planRoot = join(root, 'schema');
    await savePlan(planRoot, planFor(LIST_HTML, [field('TITLE', 'title'), field('ROW', 'rows', 'tbody > tr.row')], schema));

    const results = await new ExtractEngineExtractor({ root: planRoot, requestedUrl: URL_UNDER_TEST }).process(
      page(),
      collection(),
    );

    expect(results[0]?.map((cell) => cell.dataKey)).toEqual(['headline', 'articleUrl', 'publishedOn', 'field2']);
    expect(results[0]?.map((cell) => cell.dataName)).toEqual(['제목', '기사주소', '작성일', 'field2']);
    // 🔴 이름을 바꿔도 역할은 출처가 갖는다 — 안 그러면 `LINK` 후속 수집이 그 칸을 못 알아본다.
    expect(results[0]?.find((cell) => cell.dataKey === 'articleUrl')?.contentType).toBe('LINK');
  });

  it('🔴 계약에 없는 열을 버리지 않는다 — 엔진이 더 낸 값이 영영 사라진다', async () => {
    const planRoot = join(root, 'keep');
    await savePlan(
      planRoot,
      planFor(LIST_HTML, [field('TITLE', 'title'), field('ROW', 'rows', 'tbody > tr.row')], {
        rationale: '제목만 이름을 준다',
        columns: [{ key: 'headline', from: 'title' }],
      }),
    );

    const results = await new ExtractEngineExtractor({ root: planRoot, requestedUrl: URL_UNDER_TEST }).process(
      page(),
      collection(),
    );

    expect(results[0]?.map((cell) => cell.dataKey)).toEqual(['headline', 'link', 'field1', 'field2']);
  });

  it('설정의 `filterSpecs`가 엔진 방식에도 그대로 걸린다 — 선별은 설정이 소유한다', async () => {
    const planRoot = join(root, 'filter');
    await savePlan(planRoot, planFor(LIST_HTML, [field('TITLE', 'title'), field('ROW', 'rows', 'tbody > tr.row')]));

    const filtered = {
      ...collection(),
      filterSpecs: [{ type: 'CONTAINS', text: '기사 1' }],
    } as unknown as CollectionConfig;

    const results = await new ExtractEngineExtractor({ root: planRoot, requestedUrl: URL_UNDER_TEST }).process(
      page(),
      filtered,
    );

    expect(results).toHaveLength(1);
    expect(results[0]?.find((cell) => cell.dataKey === 'title')?.dataValue).toBe('기사 1');
  });

  it('🔴 조건에 맞는 행이 없어도 fail-closed가 아니다 — 정상 결과와 계획 붕괴는 다르다', async () => {
    const planRoot = join(root, 'filter-empty');
    await savePlan(planRoot, planFor(LIST_HTML, [field('TITLE', 'title'), field('ROW', 'rows', 'tbody > tr.row')]));

    const observations: ExtractionObservation[] = [];
    const none = {
      ...collection(),
      filterSpecs: [{ type: 'CONTAINS', text: '있을 수 없는 문구' }],
    } as unknown as CollectionConfig;

    const results = await new ExtractEngineExtractor({
      root: planRoot,
      requestedUrl: URL_UNDER_TEST,
      onExtraction: (observation) => observations.push(observation),
    }).process(page(), none);

    expect(results).toEqual([]);
    expect(observations[0]?.failClosed).toBe(false);
  });
});
