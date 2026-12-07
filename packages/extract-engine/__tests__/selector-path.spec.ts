/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { load } from 'cheerio';
import { resolvesTo, toSelectorPath } from '../src/strategies/selector-path.js';

describe('toSelectorPath', () => {
  it('🔴 Tailwind 대괄호 클래스를 버린다 — 넣으면 selector 파싱이 깨져 계획이 아예 안 만들어진다', () => {
    const $ = load(
      '<body><div><section class="article-body text-[length:var(--x)]/[1.8] [&_img]:max-w-full"><p>본문</p></section></div></body>',
    );
    const target = $('section').get(0)!;

    const selector = toSelectorPath($, target);

    expect(selector).toContain('section.article-body');
    expect(selector).not.toContain('[');
    expect(resolvesTo($, selector, target)).toBe(true);
  });

  it('id에 CSS 특수문자가 있으면 쓰지 않는다 — 클래스와 같은 이유다', () => {
    const $ = load('<body><div><section id="a[b]" class="body-text"><p>본문</p></section></div></body>');
    const target = $('section').get(0)!;

    const selector = toSelectorPath($, target);

    expect(selector).not.toContain('#a[b]');
    expect(resolvesTo($, selector, target)).toBe(true);
  });

  it('안정적인 id가 있으면 거기서 끊는다', () => {
    const $ = load('<body><div><section id="article-view"><p>본문</p></section></div></body>');
    const target = $('section').get(0)!;

    expect(toSelectorPath($, target)).toBe('#article-view');
  });

  it('난독화된 해시 클래스는 넣지 않는다 — 캡처마다 바뀌어 계획이 곧 깨진다', () => {
    const $ = load('<body><div><section class="hCxR_uNoqfEahHu_"><p>본문</p></section></div></body>');
    const target = $('section').get(0)!;

    const selector = toSelectorPath($, target);

    expect(selector).not.toContain('hCxR');
    expect(resolvesTo($, selector, target)).toBe(true);
  });
});
