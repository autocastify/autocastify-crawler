/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import {
  structureCoverage,
  toFingerprint,
  toPathTemplate,
  toStructureSignature,
  toStructureTokens,
} from '../src/engine/fingerprint.js';
import type { PageSnapshot } from '../src/engine/snapshot.js';

const snapshot = (overrides: Partial<PageSnapshot> & { finalUrl: string; html: string }): PageSnapshot => ({
  id: 'sample',
  requestedUrl: overrides.finalUrl,
  statusCode: 200,
  redirectChain: [],
  capturedAt: '2026-09-05T00:00:00Z',
  ...overrides,
});

const ARTICLE_LAYOUT = `
  <main id="container">
    <nav class="gnb"></nav>
    <article class="article-body"><p>본문</p></article>
    <aside class="related-news"></aside>
  </main>
`;

describe('toPathTemplate', () => {
  it('기사 번호·날짜처럼 건마다 달라지는 조각을 접는다 — 안 접으면 기사마다 다른 지문이 되어 계획을 영원히 재사용 못 한다', () => {
    expect(toPathTemplate('/politics/2026/0901/12345')).toBe('/politics/#/#/#');
    expect(toPathTemplate('/politics/2026/0902/99999')).toBe('/politics/#/#/#');
  });

  it('의미 있는 경로 조각은 남긴다 — 섹션이 다르면 레이아웃도 다를 수 있다', () => {
    expect(toPathTemplate('/sports/2026/0901/1')).toBe('/sports/#/#/#');
  });
});

describe('toStructureSignature', () => {
  it('본문 텍스트가 달라도 레이아웃 골격이 같으면 같은 시그니처다', () => {
    const a = toStructureSignature('<main id="container"><article class="article-body">기사 A</article></main>');
    const b = toStructureSignature('<main id="container"><article class="article-body">전혀 다른 기사 B</article></main>');

    expect(a).toBe(b);
  });

  it('컨테이너 구조가 다르면 시그니처도 다르다', () => {
    const article = toStructureSignature('<main id="container"><article class="article-body"></article></main>');
    const queue = toStructureSignature('<div class="waiting-room"><section class="queue-status"></section></div>');

    expect(article).not.toBe(queue);
  });
});

describe('toFingerprint', () => {
  it('같은 언론사의 다른 기사는 같은 지문으로 묶인다 — 계획 재사용이 정상 경로다', () => {
    const first = toFingerprint(
      snapshot({ finalUrl: 'https://news.test/politics/2026/0901/12345', html: ARTICLE_LAYOUT }),
    );
    const second = toFingerprint(
      snapshot({ finalUrl: 'https://news.test/politics/2026/0902/67890', html: ARTICLE_LAYOUT }),
    );

    expect(first).toBe(second);
  });

  it('리다이렉트로 대기열에 떨어지면 다른 지문이 된다 — 원래 페이지의 계획이 붙으면 안 된다', () => {
    const target = toFingerprint(
      snapshot({ finalUrl: 'https://lottery.test/gameResult.do', html: ARTICLE_LAYOUT }),
    );
    const queue = toFingerprint(
      snapshot({
        requestedUrl: 'https://lottery.test/gameResult.do',
        finalUrl: 'https://lottery.test/errorPage',
        html: '<div class="waiting-room"><section class="queue-status">대기 중</section></div>',
        redirectChain: ['https://lottery.test/gameResult.do'],
      }),
    );

    expect(target).not.toBe(queue);
  });

  it('도메인이 다르면 레이아웃이 같아도 다른 지문이다', () => {
    const a = toFingerprint(snapshot({ finalUrl: 'https://a.test/news/1', html: ARTICLE_LAYOUT }));
    const b = toFingerprint(snapshot({ finalUrl: 'https://b.test/news/1', html: ARTICLE_LAYOUT }));

    expect(a).not.toBe(b);
  });
});

/**
 * 🔴 **계획 재사용을 막던 것은 이 자리였다.** 운영 대상 실측에서 계획 커버리지가 0%였는데
 * 원인은 계획이 없어서가 아니라 **같은 페이지의 지문이 실행마다 달라서**였다(2026-09-06).
 */
describe('toStructureTokens — 실행마다 새로 만들어지는 이름을 골격에서 뺀다', () => {
  const page = (body: string) => `<html><body>${body}</body></html>`;
  /** 골격으로 인정받으려면 두 번 나와야 한다. */
  const twice = (markup: string) => markup + markup;

  it('🔴 렌더마다 새로 찍히는 컨테이너 id를 뺀다 — 이것 하나로 인베스팅 지문이 통째로 달라졌다', () => {
    const a = toStructureTokens(page('<div id="highcharts-dj2icla-0"></div>' + twice('<div class="board"></div>')));
    const b = toStructureTokens(page('<div id="highcharts-coyibu3-0"></div>' + twice('<div class="board"></div>')));

    expect(a).toEqual(b);
    expect(a).toContain('div.board');
  });

  it('React useId·CSS 모듈 해시·무작위 원자 클래스를 뺀다', () => {
    const tokens = toStructureTokens(
      page(
        twice('<div class="baseinput_size-lg__oceb7 bvkvpn board" id="cmcui-tabs-:r9v:"></div>') +
          twice('<div id="c-ui-02c3-4609"></div>'),
      ),
    );

    expect(tokens).toEqual(['div.board']);
  });

  it('🔴 광고 슬롯을 뺀다 — 이름은 멀쩡한데 있다 없다 한다', () => {
    const withAd = toStructureTokens(page('<div id="homepage-bottom-banner-desktop"></div>' + twice('<div class="board"></div>')));
    const without = toStructureTokens(page(twice('<div class="board"></div>')));

    expect(withAd).toEqual(without);
  });

  it('🔴 한 번만 나오는 class는 골격이 아니다 — 개별 위젯은 있다 없다 한다', () => {
    expect(toStructureTokens(page('<div class="sentiment-bar"></div>'))).toEqual([]);
    expect(toStructureTokens(page(twice('<div class="sentiment-bar"></div>')))).toEqual(['div.sentiment-bar']);
  });

  it('사람이 쓴 이름은 그대로 남긴다 — 너무 걷어내면 서로 다른 레이아웃이 같아진다', () => {
    const tokens = toStructureTokens(page(twice('<main class="article-body"></main><nav class="gnb"></nav>')));

    expect(tokens).toEqual(['main.article-body', 'nav.gnb']);
  });
});

describe('structureCoverage — 묻는 것은 "계획의 골격이 아직 있는가"다', () => {
  it('🔴 페이지가 더 커져도 포함도는 떨어지지 않는다 — 크롤러는 오토스크롤 뒤의 DOM을 넘긴다', () => {
    const plan = ['div.a', 'div.b'];
    const grown = ['div.a', 'div.b', 'div.lazy1', 'div.lazy2', 'div.lazy3'];

    expect(structureCoverage(plan, grown)).toBe(1);
  });

  it('계획의 골격이 사라지면 떨어진다 — 사이트가 개편된 경우다', () => {
    expect(structureCoverage(['div.a', 'div.b', 'div.c', 'div.d'], ['div.a', 'div.b'])).toBe(0.5);
  });

  it('빈 계획은 아무 페이지에도 붙지 않는다', () => {
    expect(structureCoverage([], ['div.a'])).toBe(0);
  });
});
