/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */
import { describe, expect, it } from '@jest/globals';
import { capturePageSnapshot, compactHtml, retryWhileNavigating } from '../../../src/core/content-analysis/page-snapshot.js';
import type { CrawlerPage } from '../../../src/core/browser-port.js';

describe('compactHtml', () => {
  it('script·style·주석을 제거하고 공백을 축약한다', () => {
    const html = [
      '<html><head><style>body{color:red}</style></head>',
      '<body>  <script>alert(1)</script>',
      '<!-- comment --><p>본문   내용</p></body></html>',
    ].join('');
    const result = compactHtml(html);
    expect(result).not.toContain('<script>');
    expect(result).not.toContain('<style>');
    expect(result).not.toContain('comment');
    expect(result).toContain('<p>본문 내용</p>');
  });

  it('60,000자를 넘으면 잘라낸다', () => {
    const html = `<p>${'a'.repeat(70_000)}</p>`;
    expect(compactHtml(html).length).toBe(60_000);
  });
});

describe('capturePageSnapshot', () => {
  it('page.content()의 compactHtml과 page.evaluate() 결과를 합쳐 반환한다', async () => {
    const canned = {
      documentTitle: '테스트 페이지',
      openGraph: { 'og:title': '테스트' },
      jsonLd: ['{"@type":"Article"}'],
      signals: [{ selector: 'h1', tag: 'h1', role: null, ariaLabel: null, textLength: 2, text: '제목' }],
    };
    const page = {
      content: async () => '<html><body><script>x</script><h1>제목</h1></body></html>',
      evaluate: async () => canned,
    } as unknown as CrawlerPage;

    const snapshot = await capturePageSnapshot(page);

    expect(snapshot.documentTitle).toBe('테스트 페이지');
    expect(snapshot.openGraph).toEqual({ 'og:title': '테스트' });
    expect(snapshot.jsonLd).toEqual(['{"@type":"Article"}']);
    expect(snapshot.signals).toEqual(canned.signals);
    expect(snapshot.compactHtml).not.toContain('<script>');
    expect(snapshot.compactHtml).toContain('<h1>제목</h1>');
  });
});

describe('retryWhileNavigating', () => {
  it('이동 중 끊김(Execution context was destroyed)이면 다시 해서 성공한다', async () => {
    let calls = 0;
    const result = await retryWhileNavigating(async () => {
      calls += 1;
      if (calls < 3) throw new Error('Execution context was destroyed, most likely because of a navigation.');
      return 'ok';
    });
    expect(result).toBe('ok');
    expect(calls).toBe(3);
  });

  it('계속 끊기면 4번째에 오류를 그대로 던지고, 다른 오류는 다시 하지 않는다', async () => {
    let calls = 0;
    await expect(
      retryWhileNavigating(async () => {
        calls += 1;
        throw new Error('Execution context was destroyed');
      }),
    ).rejects.toThrow('Execution context was destroyed');
    expect(calls).toBe(4);
    let other = 0;
    await expect(
      retryWhileNavigating(async () => {
        other += 1;
        throw new Error('selector 오류');
      }),
    ).rejects.toThrow('selector 오류');
    expect(other).toBe(1);
  });
});
