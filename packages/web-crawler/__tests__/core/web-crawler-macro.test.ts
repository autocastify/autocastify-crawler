/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-16
 */
import type { CrawlerPage } from '../../src/core/browser-port.js';
import { DefaultWebCrawlerMacro } from '../../src/core/web-crawler-macro.class.js';

describe('DefaultWebCrawlerMacro', () => {
  const createPage = (rawPage: Record<string, unknown>): CrawlerPage => {
    return {
      click: jest.fn(async () => undefined),
      clickByText: jest.fn(async () => undefined),
      close: jest.fn(async () => undefined),
      content: jest.fn(async () => ''),
      evaluate: jest.fn(),
      evaluateAll: jest.fn(),
      goto: jest.fn(async () => undefined),
      isClosed: jest.fn(() => false),
      lastResponseStatus: jest.fn(() => 200),
      onConsole: jest.fn(),
      onPageError: jest.fn(),
      onResponse: jest.fn(),
      press: jest.fn(async () => undefined),
      rawPage: () => rawPage,
      setDefaultNavigationTimeout: jest.fn(),
      setDefaultTimeout: jest.fn(),
      setExtraHTTPHeaders: jest.fn(async () => undefined),
      setRequestGuard: jest.fn(async () => undefined),
      setUserAgent: jest.fn(async () => undefined),
      setViewport: jest.fn(async () => undefined),
      type: jest.fn(async () => undefined),
      url: jest.fn(() => 'https://example.com'),
      waitForSelector: jest.fn(async () => undefined),
    };
  };

  it('CLICK과 TYPE은 대기 후 기존 순서로 실행한다', async () => {
    const page = createPage({});
    const macro = new DefaultWebCrawlerMacro();

    await macro.invoke(page, 'PAGE', [
      { action: 'CLICK', trigger: 'PAGE', selector: '#submit' },
      { action: 'TYPE', trigger: 'PAGE', selector: '#query', text: '검색어' },
    ]);

    expect(page.waitForSelector).toHaveBeenNthCalledWith(1, '#submit', { visible: true });
    expect(page.click).toHaveBeenCalledWith('#submit');
    expect(page.waitForSelector).toHaveBeenNthCalledWith(2, '#query', { visible: true });
    expect(page.type).toHaveBeenCalledWith('#query', '검색어');
  });

  it('EXPRESS에는 어댑터가 아닌 기존 raw Page 객체를 전달한다', async () => {
    const rawPage = { invoked: false };
    const page = createPage(rawPage);
    const macro = new DefaultWebCrawlerMacro();

    await macro.invoke(page, 'PAGE', [
      { action: 'EXPRESS', trigger: 'PAGE', code: 'page.invoked = true;' },
    ]);

    expect(rawPage.invoked).toBe(true);
  });

  it('조건이 일치하지 않으면 매크로를 건너뛴다', async () => {
    const page = createPage({});
    const macro = new DefaultWebCrawlerMacro({ matches: jest.fn(async () => false) });

    const results = await macro.invoke(page, 'PAGE', [
      { action: 'CLICK', trigger: 'PAGE', selector: '#submit', when: { type: 'SELECTOR_EXISTS', selector: '#login' } },
    ]);

    expect(results).toEqual([expect.objectContaining({ action: 'CLICK', status: 'SKIPPED', attempts: 0 })]);
    expect(page.click).not.toHaveBeenCalled();
  });

  it('오토스크롤 최소 수집 조건이 부족하면 실패한다', async () => {
    const page = createPage({});
    jest.mocked(page.evaluate).mockResolvedValue({
      reason: 'BOTTOM',
      scrollCount: 3,
      initialItemCount: 2,
      finalItemCount: 4,
      initialHeight: 100,
      finalHeight: 200,
      finalScrollTop: 100,
      elapsedMs: 10,
    });
    const macro = new DefaultWebCrawlerMacro();

    await expect(
      macro.invoke(page, 'PAGE', [
        { action: 'AUTO-SCROLL-DOWN', trigger: 'PAGE', minimumItemCount: 5 },
      ]),
    ).rejects.toMatchObject({ code: 'AUTO_SCROLL_INCOMPLETE' });
  });

  it('로그인 Secret이 없으면 입력하지 않고 명시적인 오류를 반환한다', async () => {
    const page = createPage({});
    const macro = new DefaultWebCrawlerMacro();

    await expect(
      macro.invoke(page, 'PAGE', [
        {
          action: 'LOGIN',
          trigger: 'PAGE',
          loginUrl: 'https://example.com/login',
          usernameSelector: '#username',
          usernameSecret: 'MISSING_CRAWLER_USERNAME',
          passwordSelector: '#password',
          passwordSecret: 'MISSING_CRAWLER_PASSWORD',
          submitSelector: '#submit',
        },
      ]),
    ).rejects.toMatchObject({ code: 'LOGIN_SECRET_MISSING' });
    expect(page.type).not.toHaveBeenCalled();
  });

  it('모달 제거 전략과 Collection phase를 지킨다', async () => {
    const page = createPage({});
    const macro = new DefaultWebCrawlerMacro();
    const spec = {
      action: 'DISMISS-OVERLAY' as const,
      trigger: 'COLLECTION' as const,
      phase: 'AFTER_WAIT' as const,
      strategies: ['ESCAPE', 'REMOVE', 'RESTORE_SCROLL'] as Array<'ESCAPE' | 'REMOVE' | 'RESTORE_SCROLL'>,
      selector: '.modal',
      backdropSelector: '.backdrop',
    };

    expect(await macro.invoke(page, 'COLLECTION', [spec], 'BEFORE_WAIT')).toEqual([]);
    const results = await macro.invoke(page, 'COLLECTION', [spec], 'AFTER_WAIT');

    expect(page.press).toHaveBeenCalledWith('Escape');
    expect(page.evaluate).toHaveBeenCalledTimes(2);
    expect(results).toEqual([expect.objectContaining({ status: 'SUCCEEDED' })]);
  });
});
