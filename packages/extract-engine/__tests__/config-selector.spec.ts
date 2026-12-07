/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-13
 */
import { load } from 'cheerio';
import { analyzeSnapshot } from '../src/analyze/analyze-url.js';
import type { PageSnapshot } from '../src/engine/snapshot.js';

const FILLER = '기사 본문을 충분히 길게 채워 껍데기 판정을 피한다. '.repeat(30);

function snapshotOf(html: string): PageSnapshot {
  return {
    id: 'config-selector',
    requestedUrl: 'https://news.test/article/1',
    finalUrl: 'https://news.test/article/1',
    statusCode: 200,
    redirectChain: [],
    html,
    capturedAt: '2026-09-13T00:00:00.000Z',
  };
}

const page = (head: string, body: string) =>
  `<html><head>${head}</head><body>${body}<article><p>${FILLER}</p><p>${FILLER}</p></article></body></html>`;

async function fieldOf(html: string, key: string) {
  const result = await analyzeSnapshot(snapshotOf(html));
  return result.fields.find((field) => field.key === key);
}

describe('설정 저작용 selector 후보 — 메타데이터 필드의 구멍을 메운다', () => {
  it('제목이 메타데이터에서 나와도 같은 값을 가리키는 selector를 준다', async () => {
    const html = page(
      '<meta property="og:title" content="추출 엔진이 설정 분석을 대체한다" />',
      '<header><h1 class="headline">추출 엔진이 설정 분석을 대체한다</h1></header>',
    );

    const title = await fieldOf(html, 'title');

    // 추출은 메타데이터를 쓰므로 `selector`는 없다.
    expect(title?.selector).toBeUndefined();
    expect(title?.configSelector).toBeDefined();

    // 🔴 그 selector가 실제로 그 값을 집어야 한다.
    const $ = load(html);
    expect($(title!.configSelector!).text().trim()).toBe('추출 엔진이 설정 분석을 대체한다');
  });

  it('🔴 `<header>`에 있어도 찾는다 — 추출기는 header를 걷어내지만 크롤러는 걷어내지 않는다', async () => {
    const html = page(
      '<meta property="og:title" content="헤더 안에 있는 제목" />',
      '<header><div class="area"><h1>헤더 안에 있는 제목</h1></div></header>',
    );

    expect((await fieldOf(html, 'title'))?.configSelector).toBeDefined();
  });

  it('🔴 메타 제목에 사이트명이 붙어 있어도 화면의 제목을 찾는다', async () => {
    for (const meta of [
      '트렌딩 주식 - Investing.com',
      '서울특별시 - 위키백과, 우리 모두의 백과사전',
      '예산 996억원 | 연합뉴스',
      '기후변화 : 네이버 뉴스',
    ]) {
      const core = meta.split(/\s[-|:–]\s/u)[0]!;
      const html = page(
        `<meta property="og:title" content="${meta}" />`,
        `<div class="wrap"><h1>${core}</h1></div>`,
      );

      const title = await fieldOf(html, 'title');
      expect(title?.configSelector).toBeDefined();
      expect(load(html)(title!.configSelector!).text().trim()).toBe(core);
    }
  });

  it('🔴 여러 요소에 걸리는 selector는 주지 않는다 — 목록의 다른 항목을 집는다', async () => {
    // 같은 제목 글자가 목록에 여러 번 나오고 구별할 표시가 없는 경우.
    const repeated = Array.from({ length: 6 }, () => '<li class="item"><span class="tit">같은 제목</span></li>').join('');
    const html = page('<meta property="og:title" content="같은 제목" />', `<ul class="list">${repeated}</ul>`);

    const title = await fieldOf(html, 'title');

    if (title?.configSelector !== undefined) {
      // 줬다면 반드시 하나만 집어야 한다.
      expect(load(html)(title.configSelector).length).toBe(1);
    }
  });

  it('발행시각을 `time[datetime]`에서 찾는다', async () => {
    const html = page(
      '<meta property="article:published_time" content="2026-09-04T10:08:46+09:00" />',
      '<div class="info"><time datetime="2026-09-04T10:08:46+09:00">2026.09.04 10:08</time></div>',
    );

    const date = await fieldOf(html, 'publishedAt');
    expect(date?.configSelector).toBeDefined();
  });

  it('🔴 `<time>`이 없고 글자로만 찍혀도 찾는다 — 한국 언론사의 흔한 서식이다', async () => {
    const html = page(
      '<meta property="article:published_time" content="2026-09-04T10:08:46+09:00" />',
      '<div class="date-area"><span class="regdate">입력 2026.09.04 10:08</span></div>',
    );

    const date = await fieldOf(html, 'publishedAt');
    expect(date?.configSelector).toBeDefined();
    expect(load(html)(date!.configSelector!).text()).toContain('2026.09.04 10:08');
  });

  it('🔴 벽시계 숫자로 맞추므로 실행 환경 시간대와 무관하다', async () => {
    const html = page(
      '<meta property="article:published_time" content="2026-09-04T10:08:46+09:00" />',
      '<div><span class="date">2026.09.04 10:08</span></div>',
    );

    // 같은 입력을 시간대만 바꿔 두 번 분석해도 결과가 같아야 한다.
    const before = process.env.TZ;
    try {
      process.env.TZ = 'UTC';
      const utc = await fieldOf(html, 'publishedAt');
      process.env.TZ = 'Asia/Seoul';
      const kst = await fieldOf(html, 'publishedAt');

      expect(utc?.configSelector).toBe(kst?.configSelector);
      expect(kst?.configSelector).toBeDefined();
    } finally {
      process.env.TZ = before;
    }
  });

  it('시각이 다르면 주지 않는다 — 표기가 비슷해도 값이 기준이다', async () => {
    const html = page(
      '<meta property="article:published_time" content="2026-09-04T10:08:46+09:00" />',
      '<div><span class="date">2026.09.05 14:23</span></div>',
    );

    expect((await fieldOf(html, 'publishedAt'))?.configSelector).toBeUndefined();
  });

  it('본문·행은 이미 selector가 있어 후보를 따로 만들지 않는다', async () => {
    const html = page('<meta property="og:title" content="제목" />', '');

    const body = await fieldOf(html, 'body');
    expect(body?.selector).toBeDefined();
    expect(body?.configSelector).toBeUndefined();
  });
});
