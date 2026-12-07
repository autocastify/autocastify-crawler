/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { PageSnapshot } from '../src/engine/snapshot.js';
import { StructuralExtractor } from '../src/strategies/structural-extractor.js';

const snapshot = (html: string, overrides: Partial<PageSnapshot> = {}): PageSnapshot => ({
  id: 'sample',
  requestedUrl: 'https://news.test/article/1',
  finalUrl: 'https://news.test/article/1',
  statusCode: 200,
  redirectChain: [],
  html,
  capturedAt: '2026-09-05T00:00:00Z',
  ...overrides,
});

const article = (body: string, head = ''): string => `
  <html><head><title>기사</title>${head}</head><body>
    <nav class="gnb"><a href="/1">메뉴1</a><a href="/2">메뉴2</a></nav>
    <article class="article-body">${body}</article>
    <aside class="related"><a href="/r1">관련기사 하나</a><a href="/r2">관련기사 둘</a></aside>
  </body></html>`;

/** 목표 상태 판정의 최소 분량(400자)을 넘겨야 한다 — 짧으면 "껍데기만 받았다"로 걸린다. */
const LONG = '정부는 1일 국무회의에서 내년도 예산안을 확정했다. '.repeat(24);

describe('StructuralExtractor', () => {
  const extractor = new StructuralExtractor();

  it('상태 코드가 200이어도 오류 페이지로 리다이렉트됐으면 fail-closed 한다 — 동행복권이 이 경우다', async () => {
    const outcome = await extractor.extract(
      snapshot(article(`<p>${LONG}</p>`), {
        requestedUrl: 'https://lottery.test/gameResult.do',
        finalUrl: 'https://lottery.test/errorPage',
        statusCode: 200,
      }),
    );

    expect(outcome.pageState.verdict).toBe('OFF_TARGET');
    expect(outcome.failClosed).toBe(true);
    expect(outcome.failClosedReason).toBe('OFF_TARGET');
  });

  it('제목이 대기 페이지를 가리키면 fail-closed 한다', async () => {
    const html = `<html><head><title>서비스 접근 대기 중입니다</title></head><body><div>${LONG}</div></body></html>`;

    const outcome = await extractor.extract(snapshot(html));

    expect(outcome.pageState.verdict).toBe('OFF_TARGET');
  });

  it('메타데이터가 있으면 제목·날짜를 높은 신뢰도로 뽑는다', async () => {
    const head = `
      <meta property="og:title" content="내년 예산 확정">
      <meta property="article:published_time" content="2026-09-01T09:12:00+09:00">`;

    const outcome = await extractor.extract(snapshot(article(`<p>${LONG}</p>`, head)));

    expect(outcome.values.title).toBe('내년 예산 확정');
    expect(outcome.values.publishedAt).toBe('2026-09-01T09:12:00+09:00');
    expect(outcome.fieldConfidences['title']).toBeGreaterThan(0.9);
  });

  it('메뉴·관련기사처럼 링크 비중이 높은 영역은 본문으로 고르지 않는다', async () => {
    const outcome = await extractor.extract(snapshot(article(`<p>${LONG}</p>`)));
    const body = (outcome.values.body ?? []).map((block) => block.text).join(' ');

    expect(body).toContain('국무회의');
    expect(body).not.toContain('관련기사');
    expect(body).not.toContain('메뉴1');
  });

  it('실행 경로에서 AI를 부르지 않는다 — 토큰 0이 계약이다', async () => {
    const outcome = await extractor.extract(snapshot(article(`<p>${LONG}</p>`)));

    expect(outcome.runtimeAiCalls).toBe(0);
  });

  it('본문 후보가 없으면 계획을 내지 않고 fail-closed 한다', async () => {
    const html = `<html><head><title>빈 페이지</title></head><body><div>${'가나다 '.repeat(200)}</div></body></html>`;

    const outcome = await extractor.extract(snapshot(html));

    expect(outcome.failClosed).toBe(true);
  });
});
