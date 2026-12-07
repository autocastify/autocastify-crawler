/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 *
 * 5단계 보강 계층에서 넣은 규칙들. 코퍼스 확장이 드러낸 결함에 하나씩 대응한다.
 */
import { load } from 'cheerio';
import type { PageSnapshot } from '../src/engine/snapshot.js';
import { StructuralExtractor } from '../src/strategies/structural-extractor.js';
import { extractRows, findRowGroup, toRowGroupSelector, rowsFromSelector } from '../src/strategies/rows.js';
import { toSelectorPath } from '../src/strategies/selector-path.js';
import { toBlocks } from '../src/strategies/blocks.js';

const snapshot = (html: string): PageSnapshot => ({
  id: 'sample',
  requestedUrl: 'https://doc.test/page/1',
  finalUrl: 'https://doc.test/page/1',
  statusCode: 200,
  redirectChain: [],
  html,
  capturedAt: '2026-09-05T00:00:00Z',
});

const prose = (count: number, seed = '문단') =>
  Array.from({ length: count }, (_, index) => `<p>${seed} ${index}. 본문 판정에 쓰기 충분한 길이의 서술을 담는다.</p>`).join('');

describe('행 — 값이 아닌 셀', () => {
  it('🔴 글자도 숫자도 없는 셀은 값이 아니다 — 길이로는 못 가른다(순위 `1`은 값이고 `▲`는 아니다)', () => {
    const rows = Array.from(
      { length: 6 },
      (_, index) =>
        `<div class="row"><div class="num">${index + 1}</div><div class="vote">▲</div>` +
        `<div class="t"><a href="/p/${index}">토픽 제목 ${index} 입니다</a></div><div class="d">요약 문장이 여기에 온다</div></div>`,
    ).join('');
    const result = extractRows(load(`<html><body><div class="list">${rows}</div></body></html>`))!;

    expect(result.rows[0]!.fields['field1']).toBe('1');

    // 🔴 **`▲`는 값이 아니지만 자리는 차지한다.** 처음에는 자리째 건너뛰었는데, 그러면
    // **어떤 행에서만 비는 열이 있을 때 그 행만 뒤가 당겨져** 같은 이름이 다른 열을 가리킨다
    // (인베스팅 스크리너에서 PER이 빈 종목의 `field8`은 현재가, 다른 종목은 베타였다).
    // `null`은 채점에서 세지 않으므로(`scoreRows`의 `flatten`) 정답은 영향받지 않는다.
    expect(result.rows[0]!.fields['field2']).toBeNull();
    expect(result.rows[0]!.fields['field3']).toBe('요약 문장이 여기에 온다');
  });
});

describe('메타데이터 — 노이즈 제거보다 먼저 읽는다', () => {
  it('🔴 JSON-LD로만 선언한 제목·날짜를 잃지 않는다 — `stripNoise`가 `<script>`를 지운다', async () => {
    const ld = JSON.stringify({ headline: '문서 제목', datePublished: '2026-09-01T09:00:00Z' });
    const out = await new StructuralExtractor().extract(
      snapshot(
        `<html><head><script type="application/ld+json">${ld}</script></head>` +
          `<body><div class="body">${prose(14)}</div></body></html>`,
      ),
    );

    expect(out.values.title).toBe('문서 제목');
    expect(out.values.publishedAt).toBe('2026-09-01T09:00:00Z');
  });
});

describe('본문 — 후보를 대부분 품은 컨테이너를 고른다', () => {
  it('🔴 작고 링크 없는 표 절이 크고 링크 많은 본문을 이기지 못한다', async () => {
    // 문서형 골격: 본문 루트가 여러 절을 품고, 그중 한 절은 표가 대부분이다.
    const table = `<table>${Array.from({ length: 40 }, (_, i) => `<tr><td>항목 ${i}</td><td>${1000 + i}</td></tr>`).join('')}</table>`;
    const sections = Array.from({ length: 6 }, (_, i) => `<section class="s">${prose(6, `${i}절 문단`)}</section>`).join('');
    const out = await new StructuralExtractor().extract(
      snapshot(
        `<html><head><meta property="og:title" content="문서"></head><body><main><div class="root">` +
          `<section class="stats">${prose(3, '통계 설명')}${table}</section>${sections}` +
          `</div></main></body></html>`,
      ),
    );

    const body = out.values.body ?? [];
    // 통계 절만 잡으면 블록이 3개 안팎이다. 본문 루트를 골라야 여섯 절이 다 들어온다.
    expect(body.length).toBeGreaterThan(20);
  });
});

describe('블록 분할 — 잘게 나뉜 경로를 믿는 조건', () => {
  it('🔴 표가 큰 문서에서 볼륨 규칙이 문단 분할을 뒤집지 않는다', () => {
    const table = `<table>${Array.from({ length: 60 }, (_, i) => `<tr><td>표 항목 ${i} 값 ${1000 + i} 추가 텍스트</td></tr>`).join('')}</table>`;
    const $ = load(`<html><body><div id="c">${prose(30)}${table}</div></body></html>`);
    const container = $('#c').get(0)!;

    // 문단 30개를 믿어야 한다 — 표까지 합친 통짜 경로로 뒤집히면 1블록이 된다.
    expect(toBlocks($, container).length).toBe(30);
  });
});

describe('각주·편집 표식', () => {
  it('🔴 본문 문장에 눌어붙은 대괄호 표식을 뗀다 — 같은 문장이 다른 문장이 된다', async () => {
    const out = await new StructuralExtractor().extract(
      snapshot(
        `<html><head><meta property="og:title" content="문서"></head><body><div class="body">` +
          `${prose(13)}<p>참고 문헌<sup>[10]</sup>과 검증 필요<sup>[출처 필요]</sup> 표기가 붙은 문장이다.</p>` +
          `</div></body></html>`,
      ),
    );

    const joined = (out.values.body ?? []).map((block) => block.text).join('\n');
    expect(joined).toContain('참고 문헌과 검증 필요 표기가 붙은 문장이다.');
    expect(joined).not.toContain('[10]');
  });
});

describe('행 그룹 selector', () => {
  const html = (rows: string) => `<html><body><table><tbody>${rows}</tbody></table></body></html>`;

  it('🔴 행 하나가 아니라 형제 전체를 가리킨다 — 계획으로 목록을 못 뽑던 결함', () => {
    const rows = Array.from({ length: 8 }, (_, i) => `<tr class="item"><td>${i + 1}</td><td>항목 이름 ${i} 입니다</td><td>${1000 + i}</td></tr>`).join('');
    const $ = load(html(rows));
    const group = findRowGroup($, undefined)!;
    const selector = toRowGroupSelector($, group, toSelectorPath($, group.parent))!;

    // 부모 경로에 위치가 들어가는 것은 정상이다. **마지막 조각**이 행 하나를 집으면 안 된다.
    expect(selector.split(' > ').at(-1)).not.toContain('nth-of-type');
    expect(rowsFromSelector($, selector)).toHaveLength(8);
  });

  it('🔴 형제에 다른 성격의 행이 섞이면 시그니처를 담아 가른다 — Hacker News가 그렇다', () => {
    const rows = Array.from(
      { length: 8 },
      (_, i) => `<tr class="athing"><td>${i + 1}</td><td>기사 제목 ${i} 입니다</td></tr><tr class="subtext"><td>점수 ${i} 댓글 ${i}개</td></tr>`,
    ).join('');
    const $ = load(html(rows));
    const group = findRowGroup($, undefined)!;
    const selector = toRowGroupSelector($, group, toSelectorPath($, group.parent))!;

    expect(selector).toContain('.athing');
    expect(rowsFromSelector($, selector)).toHaveLength(8);
  });
});
