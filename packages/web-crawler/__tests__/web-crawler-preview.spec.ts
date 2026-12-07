/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { describe, expect, it } from '@jest/globals';
import type { ExtractionObservation } from '../src/core/extract-engine-extractor.class.js';
import type { CollectionConfig, CollectionResult, NavigationObservation, WebCrawlerConfig } from '../src/types/web-crawler.type.js';
import { applyPreviewLimits, isDifferentDestination, PREVIEW_LIMITS, toPreviewResult } from '../src/web-crawler-preview.js';

const collection = (over: Partial<CollectionConfig> = {}): CollectionConfig =>
  ({
    selector: '#list',
    contentType: 'CONTENT',
    dataName: '목록',
    dataKey: 'list',
    extractionSpecs: [],
    ...over,
  }) as CollectionConfig;

const config = (over: Partial<WebCrawlerConfig> = {}): WebCrawlerConfig =>
  ({
    title: '시험 대상',
    url: 'https://news.test/list',
    timeout: 600_000,
    maxConcurrency: 1,
    collectionConfigs: [collection()],
    ...over,
  }) as WebCrawlerConfig;

describe('applyPreviewLimits — 저장은 안 남지만 실제로 외부에 접속한다', () => {
  it('🔴 타임아웃을 상한으로 깎는다 — draft가 몇 분씩 붙잡고 있게 두지 않는다', () => {
    expect(applyPreviewLimits(config()).timeout).toBe(PREVIEW_LIMITS.timeoutMs);
  });

  it('상한보다 작은 타임아웃은 그대로 둔다', () => {
    expect(applyPreviewLimits(config({ timeout: 5_000 })).timeout).toBe(5_000);
  });

  it('🔴 페이지네이션을 상한으로 덮는다 — draft가 무한 페이지를 돌게 두지 않는다', () => {
    const limited = applyPreviewLimits(
      config({
        collectionConfigs: [
          collection({ paginationSpec: { selector: '.page', baseUrl: 'https://news.test', limit: 500, extractionSpec: {} as never } }),
        ],
      }),
    );

    expect(limited.collectionConfigs[0]!.paginationSpec?.limit).toBe(PREVIEW_LIMITS.paginationPages);
  });

  it('페이지네이션 상한을 안 적은 설정에도 상한을 넣는다 — 기본값이 100이라 그냥 두면 다 긁는다', () => {
    const limited = applyPreviewLimits(
      config({
        collectionConfigs: [
          collection({ paginationSpec: { selector: '.page', baseUrl: 'https://news.test', extractionSpec: {} as never } }),
        ],
      }),
    );

    expect(limited.collectionConfigs[0]!.paginationSpec?.limit).toBe(PREVIEW_LIMITS.paginationPages);
  });

  it('페이지네이션이 없는 수집은 건드리지 않는다', () => {
    expect(applyPreviewLimits(config()).collectionConfigs[0]!.paginationSpec).toBeUndefined();
  });

  it('🔴 원본 설정을 고치지 않는다 — 깎은 값이 저장되면 "시험은 됐는데 저장하니 다르게 돈다"가 된다', () => {
    const original = config();

    applyPreviewLimits(original);

    expect(original.timeout).toBe(600_000);
  });
});

describe('toPreviewResult — 결함을 눈에 띄게 하는 것이 목적이다', () => {
  const rows = (count: number): CollectionResult[] => [
    {
      dataKey: 'list',
      dataName: '목록',
      contentType: 'CONTENT',
      createdAt: new Date('2026-09-06T00:00:00Z'),
      extractions: Array.from({ length: count }, (_, index) => [
        { dataKey: 'title', dataName: '제목', contentType: 'TEXT', value: `제목 ${index}` },
      ]),
    } as unknown as CollectionResult,
  ];

  const navigation = (finalUrl: string): ReadonlyMap<string, NavigationObservation> =>
    new Map([['list', { dataKey: 'list', requestedUrl: 'https://news.test/list', finalUrl, statusCode: 200 }]]);

  const assemble = (count: number, finalUrl = 'https://news.test/list') =>
    toPreviewResult({
      draft: config(),
      collections: rows(count),
      navigations: navigation(finalUrl),
      elapsedMs: 12,
    });

  it('🔴 행 수를 명시적으로 낸다 — 30행이 1행으로 뭉개져도 값만 보면 정상으로 보인다', () => {
    const result = assemble(30);

    expect(result.collections[0]!.rowCount).toBe(30);
    expect(result.totalRowCount).toBe(30);
  });

  it('🔴 상한을 넘으면 잘라내고 그 사실을 알린다 — 안 알리면 행 수가 거짓말이 된다', () => {
    const result = assemble(PREVIEW_LIMITS.rows + 10);

    expect(result.collections[0]!.rowCount).toBe(PREVIEW_LIMITS.rows + 10);
    expect(result.collections[0]!.truncated).toBe(true);
    expect(result.collections[0]!.data).toHaveLength(PREVIEW_LIMITS.rows);
  });

  it('🔴 요청한 곳과 다른 데 도달하면 드러낸다 — 대기열로 튕겨도 추출은 "성공"으로 끝난다', () => {
    expect(assemble(1, 'https://news.test/queue').collections[0]).toMatchObject({
      requestedUrl: 'https://news.test/list',
      finalUrl: 'https://news.test/queue',
      redirected: true,
      statusCode: 200,
    });
  });

  it('같은 곳에 도달하면 redirected가 거짓이다', () => {
    expect(assemble(1).collections[0]!.redirected).toBe(false);
  });

  it('🔴 결과 id가 없다 — 아무것도 저장하지 않기 때문이다', () => {
    const result = assemble(1);

    expect(result).not.toHaveProperty('webCrawlerResultId');
    expect(result).not.toHaveProperty('id');
  });

  it('상한을 응답에 함께 실어 호출자가 "왜 여기까지만 나왔나"를 설명할 수 있게 한다', () => {
    expect(assemble(1).limits).toEqual(PREVIEW_LIMITS);
  });

  it('관측이 없는 수집은 도달 정보를 비운다 — 없는 값을 지어내지 않는다', () => {
    const result = toPreviewResult({
      draft: config(),
      collections: rows(1),
      navigations: new Map(),
      elapsedMs: 1,
    });

    expect(result.collections[0]!.finalUrl).toBeUndefined();
    expect(result.collections[0]!.redirected).toBeUndefined();
  });
});

describe('isDifferentDestination — 우는 늑대가 되면 진짜 리다이렉트를 놓친다', () => {
  it('🔴 끝 슬래시 정규화는 리다이렉트가 아니다 — 이것 때문에 경고가 매번 울렸다', () => {
    expect(isDifferentDestination('https://example.com', 'https://example.com/')).toBe(false);
  });

  it('같은 주소는 리다이렉트가 아니다', () => {
    expect(isDifferentDestination('https://news.test/list', 'https://news.test/list')).toBe(false);
  });

  it('조각(#)만 다른 것은 서버 리다이렉트가 아니다', () => {
    expect(isDifferentDestination('https://news.test/list', 'https://news.test/list#top')).toBe(false);
  });

  it('🔴 경로가 바뀌면 리다이렉트다 — 대기열·오류 페이지가 여기 걸린다', () => {
    expect(isDifferentDestination('https://lottery.test/game', 'https://lottery.test/errorPage')).toBe(true);
  });

  it('호스트가 바뀌면 리다이렉트다', () => {
    expect(isDifferentDestination('https://news.test/list', 'https://queue.news.test/list')).toBe(true);
  });

  it('스킴이 바뀌면 리다이렉트다', () => {
    expect(isDifferentDestination('http://news.test/list', 'https://news.test/list')).toBe(true);
  });

  it('질의가 바뀌면 리다이렉트다 — 검색어가 날아간 것을 놓치면 안 된다', () => {
    expect(isDifferentDestination('https://news.test/s?q=예산', 'https://news.test/s')).toBe(true);
  });

  it('파싱할 수 없는 주소는 판단을 지어내지 않고 원문으로 비교한다', () => {
    expect(isDifferentDestination('about:blank', 'about:blank')).toBe(false);
    expect(isDifferentDestination('about:blank', 'https://news.test/')).toBe(true);
  });
});

describe('toPreviewResult — 추출 방식과 엔진 판정', () => {
  const collections: CollectionResult[] = [
    {
      dataKey: 'list',
      dataName: '목록',
      contentType: 'CONTENT',
      createdAt: new Date(),
      extractions: [
        [{ contentType: 'TEXT', dataName: '제목', dataType: 'STRING', dataKey: 'title', dataValue: '기사 1' }],
      ],
    },
  ];

  const observation = (over: Partial<ExtractionObservation> = {}): ExtractionObservation => ({
    dataKey: 'list',
    fingerprint: 'news.test/list@abc123',
    planId: 'news.test/list@abc123',
    planDigest: 'sha256:deadbeefdeadbeef',
    failClosed: false,
    pageState: { verdict: 'ON_TARGET', reason: '200 · 8123자' },
    fieldConfidences: { title: 0.95, rows: 0.71 },
    runtimeAiCalls: 0,
    rowCount: 1,
    ...over,
  });

  it('🔴 무엇이 뽑았는지를 응답에 싣는다 — 안 실으면 방식이 안 바뀐 것과 결과가 같은 것을 못 가른다', () => {
    const result = toPreviewResult({ draft: config(), collections, navigations: new Map(), elapsedMs: 1 });

    expect(result.extractor).toBe('config');
    expect(result.collections[0]!.extraction).toBeUndefined();
  });

  it('🔴 최저 신뢰도를 낸다 — 평균을 내면 무너진 필드 하나가 묻힌다', () => {
    const result = toPreviewResult({
      draft: config(),
      collections,
      navigations: new Map(),
      extractions: new Map([['list', observation()]]),
      extractor: 'engine',
      elapsedMs: 1,
    });

    expect(result.extractor).toBe('engine');
    expect(result.collections[0]!.extraction).toMatchObject({
      planDigest: 'sha256:deadbeefdeadbeef',
      lowestConfidence: 0.71,
      failClosed: false,
    });
  });

  it('fail-closed 이유를 그대로 싣는다 — 계획이 없어 0행인 것과 못 뽑아 0행인 것은 다른 사건이다', () => {
    const result = toPreviewResult({
      draft: config(),
      collections: [{ ...collections[0]!, extractions: [] }],
      navigations: new Map(),
      extractions: new Map([
        ['list', observation({ failClosed: true, failClosedReason: 'NO_PLAN', fieldConfidences: {}, rowCount: 0 })],
      ]),
      extractor: 'engine',
      elapsedMs: 1,
    });

    expect(result.collections[0]!.extraction).toMatchObject({ failClosedReason: 'NO_PLAN', lowestConfidence: null });
  });

  it('설정 방식 결과를 같은 표 구조로 나란히 낸다', () => {
    const result = toPreviewResult({
      draft: config(),
      collections,
      navigations: new Map(),
      extractions: new Map([
        [
          'list',
          observation({
            baselineExtractions: [
              [{ contentType: 'TEXT', dataName: '제목', dataType: 'STRING', dataKey: 'title', dataValue: '설정이 뽑은 값' }],
            ],
          }),
        ],
      ]),
      extractor: 'engine',
      elapsedMs: 1,
    });

    expect(result.collections[0]!.comparison).toMatchObject({
      rowCount: 1,
      data: [{ title: '설정이 뽑은 값' }],
    });
  });
});
