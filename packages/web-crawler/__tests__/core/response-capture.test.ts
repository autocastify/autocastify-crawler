/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-25
 */
import { startResponseCapture } from '../../src/core/response-capture.js';
import type { BrowserResponse, CrawlerPage } from '../../src/core/browser-port.js';

function fakePage() {
  let handler: (response: BrowserResponse) => void = () => undefined;
  const page = { onResponse: (h: (response: BrowserResponse) => void) => (handler = h) } as unknown as CrawlerPage;
  const emit = (url: string, text: () => Promise<string>) =>
    handler({ url: () => url, status: () => 200, isNavigation: () => false, isMainFrame: () => true, text });
  return { page, emit };
}

describe('startResponseCapture', () => {
  it('주소가 맞는 JSON 응답만 모은다', async () => {
    const { page, emit } = fakePage();
    const capture = startResponseCapture(page, { urlPattern: 'time-line-v2' });
    emit('https://a.com/gravity/time-line-v2?x=1', async () => '{"data":[1,2]}');
    emit('https://a.com/other', async () => '{"no":1}');
    await expect(capture.collect()).resolves.toEqual([
      { url: 'https://a.com/gravity/time-line-v2?x=1', status: 200, body: { data: [1, 2] } },
    ]);
  });

  it('JSON이 아니거나 못 읽는 본문은 버리고, maxCount를 넘기면 더 받지 않는다', async () => {
    const { page, emit } = fakePage();
    const capture = startResponseCapture(page, { urlPattern: 'api', maxCount: 2 });
    emit('https://a.com/api/1', async () => '<html>');
    emit('https://a.com/api/2', async () => Promise.reject(new Error('gone')));
    emit('https://a.com/api/3', async () => '{"ok":true}');
    await expect(capture.collect()).resolves.toEqual([]);
  });
});
