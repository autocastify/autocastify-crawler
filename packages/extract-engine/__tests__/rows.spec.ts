/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { load } from 'cheerio';
import { extractRows } from '../src/strategies/rows.js';

const list = (rows: string): string => `<html><body><ul class="list">${rows}</ul></body></html>`;

describe('extractRows', () => {
  it('같은 모양의 형제가 반복되면 행으로 잡는다 — 현행 AI 분석이 못 하던 일이다', () => {
    const html = list(
      Array.from({ length: 8 }, (_, i) => `<li class="item"><a href="/a${i}">기사 제목 번호 ${i}</a><span>${i + 1}</span></li>`).join(''),
    );

    const result = extractRows(load(html));

    expect(result?.rows).toHaveLength(8);
    expect(result?.rows[0]?.fields['title']).toBe('기사 제목 번호 0');
    expect(result?.rows[0]?.fields['link']).toBe('/a0');
  });

  it('클래스에 든 순번은 접어서 같은 모양으로 본다 — item-1과 item-2는 같은 행이다', () => {
    const html = list(
      Array.from({ length: 6 }, (_, i) => `<li class="item-${i}"><a href="/a${i}">제목이 충분히 긴 행 ${i}</a></li>`).join(''),
    );

    expect(extractRows(load(html))?.rows).toHaveLength(6);
  });

  it('반복이 5개 미만이면 목록으로 보지 않는다 — 우연히 닮은 형제다', () => {
    const html = list(
      Array.from({ length: 3 }, (_, i) => `<li class="item"><a href="/a${i}">제목이 충분히 긴 행 ${i}</a></li>`).join(''),
    );

    expect(extractRows(load(html))).toBeNull();
  });

  it('접근성 숨김 텍스트를 제목으로 쓰지 않는다 — 첫 링크를 쓰면 전 행이 같은 값이 된다', () => {
    const html = list(
      Array.from({ length: 6 }, (_, i) =>
        `<li class="item"><a href="/skip"><span>새 창 열림</span></a><a href="/a${i}">실제 기사 제목 ${i}</a></li>`,
      ).join(''),
    );

    const rows = extractRows(load(html))?.rows ?? [];

    expect(rows[0]?.fields['title']).toBe('실제 기사 제목 0');
    expect(rows[0]?.fields['link']).toBe('/a0');
  });

  it('제목보다 긴 요약 링크가 있어도 제목을 고른다 — 길이만 보면 요약이 이긴다', () => {
    const summary = '이 기사는 예산안의 세부 항목과 배경을 길게 설명하는 요약문이며 제목보다 훨씬 길다. '.repeat(2);
    const html = list(
      Array.from({ length: 6 }, (_, i) =>
        `<li class="item"><a href="/a${i}">내년 예산 확정 기사 제목 ${i}</a><a href="/s${i}">${summary}</a></li>`,
      ).join(''),
    );

    expect(extractRows(load(html))?.rows[0]?.fields['title']).toBe('내년 예산 확정 기사 제목 0');
  });
});

describe('extractRows — 셀 경계', () => {
  const table = (rows: string) => load(`<html><body><table><tbody>${rows}</tbody></table></body></html>`);

  it('셀 안이 여러 조각이어도 값 하나로 읽는다 — 쪼개지면 그 뒤 필드가 통째로 밀린다', () => {
    const rows = Array.from(
      { length: 6 },
      (_, index) =>
        `<tr><td>${index + 1}</td><td><a href="/app/${index}">게임 이름 ${index}</a></td>` +
        `<td><span>-30%</span><span>₩ 32,000</span><span>₩ 22,400</span></td><td>116,49${index}</td></tr>`,
    ).join('');

    const result = extractRows(table(rows))!;

    expect(result.rows[0]!.fields['field2']).toBe('-30%₩ 32,000₩ 22,400');
    expect(result.rows[0]!.fields['field3']).toBe('116,490');
  });

  it('셀에 제목이 함께 들어 있으면 제목을 걷어낸다 — 출처를 괄호로 붙이는 서식이 흔하다', () => {
    const rows = Array.from(
      { length: 6 },
      (_, index) =>
        `<tr><td>${index + 1}.</td><td><span><a href="/post/${index}">기사 제목 ${index} 입니다</a>` +
        `<span class="sitebit"> (<a href="/from"><span>news${index}.test</span></a>)</span></span></td></tr>`,
    ).join('');

    const result = extractRows(table(rows))!;

    expect(result.rows[0]!.fields['title']).toBe('기사 제목 0 입니다');
    expect(result.rows[0]!.fields['field2']).toBe('news0.test');
  });
});
