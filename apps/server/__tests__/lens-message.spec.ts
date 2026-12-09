/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-09
 */
import { describe, expect, it } from '@jest/globals';
import { LENS_JS, LENS_LIMITS } from '../src/lens-message.js';
import { UI_PAGE } from '../src/ui-page.js';

type Highlight = { selector: string; label?: string; kind?: string };
type Message = { type: string; url: string; context: string; highlights: Highlight[] };

// 화면에 들어가는 것과 같은 글을 돌려 계약을 본다(고정 상수 글이라 외부 입력이 섞이지 않는다).
const build = new Function(`${LENS_JS}; return buildLensMessage;`)() as (name: string, config: unknown) => Message | null;

const spec = (i: number, selector = `span.f${i}`) => ({ selector, contentType: 'TEXT', dataName: `칸${i}`, dataType: 'STRING', dataKey: `k${i}` });

describe('웹 렌즈 보정 메시지', () => {
  it('행·다음 쪽·칸을 계약 꼴로 싣고 context에 설정 id·이름을 넣는다', () => {
    const m = build('a', {
      title: '상품',
      url: 'https://shop.example/list',
      collectionConfigs: [{ selector: 'li.item', dataName: '상품', dataKey: 'p', paginationSpec: { selector: 'a.next' }, extractionSpecs: [spec(1), { ...spec(2), extractionSpecs: [spec(3)] }] }],
    })!;
    expect(m.type).toBe('hive.open-web-lens');
    expect(m.url).toBe('https://shop.example/list');
    expect(m.context).toBe('웹수집기 설정 a «상품»을 고친다 — 고친 뒤 save_config로 저장하고 시험 수집으로 확인');
    expect(m.highlights).toEqual([
      { selector: 'li.item', label: '상품', kind: 'row' },
      { selector: 'a.next', label: '다음 쪽', kind: 'next' },
      { selector: 'span.f1', label: '칸1', kind: 'field' },
      { selector: 'span.f2', label: '칸2', kind: 'field' },
      { selector: 'span.f3', label: '칸3', kind: 'field' },
    ]);
  });

  it('30개를 넘으면 행·다음 쪽을 먼저 두고 칸은 앞에서부터 자른다', () => {
    const m = build('a', { url: 'http://x/', collectionConfigs: [{ selector: 'li', dataKey: 'p', paginationSpec: { selector: 'a.n' }, extractionSpecs: Array.from({ length: 40 }, (_, i) => spec(i)) }] })!;
    expect(m.highlights).toHaveLength(LENS_LIMITS.highlights);
    expect(m.highlights.slice(0, 2).map((h) => h.kind)).toEqual(['row', 'next']);
    expect(m.highlights[2]!.selector).toBe('span.f0');
    expect(m.highlights[29]!.selector).toBe('span.f27');
  });

  it('200자를 넘는 선택자·빈 선택자는 버리고, label·context는 상한으로 자른다', () => {
    const m = build('a', { title: '가'.repeat(500), url: 'http://x/', collectionConfigs: [{ selector: 'li', dataKey: 'p', extractionSpecs: [spec(1, 'a'.repeat(201)), spec(2, '   '), spec(3, 'THIS'), { ...spec(4), dataName: '라'.repeat(100) }] }] })!;
    expect(m.highlights.map((h) => h.selector)).toEqual(['li', 'span.f4']);
    expect(m.highlights[1]!.label).toHaveLength(LENS_LIMITS.label);
    expect(m.context.length).toBeLessThanOrEqual(LENS_LIMITS.context);
    expect(m.context.startsWith('웹수집기 설정 a «')).toBe(true);
    expect(m.context.endsWith('save_config로 저장하고 시험 수집으로 확인')).toBe(true);
  });

  it('http(s)가 아닌 주소면 메시지를 만들지 않는다', () => {
    expect(build('a', { url: 'javascript:alert(1)', collectionConfigs: [] })).toBeNull();
    expect(build('a', { url: 'file:///etc/passwd' })).toBeNull();
  });

  it('앱 화면에 단추와 postMessage가 들어 있다(설정 상세·시험 수집 실패 화면)', () => {
    expect(UI_PAGE).toContain('웹 렌즈로 보정');
    expect(UI_PAGE).toContain('window.parent.postMessage(m,');
    expect(UI_PAGE.match(/lensButton\(/g)!.length).toBeGreaterThanOrEqual(3);
  });
});
