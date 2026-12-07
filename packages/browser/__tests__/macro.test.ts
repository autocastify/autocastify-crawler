/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import type { CrawlerPage } from '../src/browser-port.js';
import { BrowserMacroError, DefaultBrowserMacro, type MacroExtension } from '../src/macro.js';
import type { BaseMacro, ClickMacro, TypeMacro } from '../src/macro.type.js';

const createPage = (): jest.Mocked<CrawlerPage> =>
  ({
    click: jest.fn(async () => undefined),
    close: jest.fn(async () => undefined),
    content: jest.fn(async () => ''),
    evaluate: jest.fn(),
    evaluateAll: jest.fn(),
    goto: jest.fn(async () => undefined),
    isClosed: jest.fn(() => false),
    lastResponseStatus: jest.fn(() => 200),
    onConsole: jest.fn(),
    onPageError: jest.fn(),
    press: jest.fn(async () => undefined),
    rawPage: jest.fn(() => ({})),
    setDefaultNavigationTimeout: jest.fn(),
    setDefaultTimeout: jest.fn(),
    setExtraHTTPHeaders: jest.fn(async () => undefined),
    setRequestGuard: jest.fn(async () => undefined),
    setUserAgent: jest.fn(async () => undefined),
    setViewport: jest.fn(async () => undefined),
    type: jest.fn(async () => undefined),
    url: jest.fn(() => 'https://example.com/'),
    waitForSelector: jest.fn(async () => undefined),
  }) as unknown as jest.Mocked<CrawlerPage>;

const click: ClickMacro = { trigger: 'PAGE', action: 'CLICK', selector: '#go' };

describe('DefaultBrowserMacro', () => {
  it('선언적 매크로는 주입 없이 그대로 실행된다', async () => {
    const page = createPage();

    const results = await new DefaultBrowserMacro().invoke(page, 'PAGE', [click]);

    expect(page.click).toHaveBeenCalledWith('#go');
    expect(results).toEqual([expect.objectContaining({ action: 'CLICK', status: 'SUCCEEDED', attempts: 1 })]);
  });

  it('🔴 EXPRESS는 확장을 주입하지 않으면 거절된다 — 추출 엔진이 기대는 방어선이다', async () => {
    const page = createPage();
    const express = { trigger: 'PAGE', action: 'EXPRESS', code: 'await page.evaluate(() => 1);' } as BaseMacro;

    await expect(new DefaultBrowserMacro().invoke(page, 'PAGE', [express])).rejects.toMatchObject({
      code: 'UNSUPPORTED_MACRO_ACTION',
    });
  });

  it('확장을 주입하면 그 동작이 실행되고 결과에 남는다', async () => {
    const page = createPage();
    const execute = jest.fn(async () => ({ ran: true }));
    const extension: MacroExtension = { action: 'EXPRESS', execute };
    const express = { trigger: 'PAGE', action: 'EXPRESS', code: 'noop' } as BaseMacro;

    const results = await new DefaultBrowserMacro({ extensions: [extension] }).invoke(page, 'PAGE', [express]);

    expect(execute).toHaveBeenCalledTimes(1);
    expect(results[0]).toMatchObject({ action: 'EXPRESS', status: 'SUCCEEDED', details: { ran: true } });
  });

  it('🔴 TYPE의 텍스트를 기본값에서 평가하지 않는다 — 템플릿 eval은 주입한 호출자만 갖는다', async () => {
    const page = createPage();
    const type: TypeMacro = { trigger: 'PAGE', action: 'TYPE', selector: '#q', text: '${1 + 1}' };

    await new DefaultBrowserMacro().invoke(page, 'PAGE', [type]);
    expect(page.type).toHaveBeenCalledWith('#q', '${1 + 1}');

    await new DefaultBrowserMacro({ resolveText: () => '2' }).invoke(page, 'PAGE', [type]);
    expect(page.type).toHaveBeenLastCalledWith('#q', '2');
  });

  it('onFailure가 CONTINUE면 실패를 결과로만 남긴다', async () => {
    const page = createPage();
    page.click.mockRejectedValueOnce(new BrowserMacroError('BOOM', '실패'));
    const macro: ClickMacro = { ...click, onFailure: 'CONTINUE' };

    const results = await new DefaultBrowserMacro().invoke(page, 'PAGE', [macro]);

    expect(results[0]).toMatchObject({ status: 'FAILED', reason: 'BOOM' });
  });

  it('when 조건이 맞지 않으면 건너뛴다', async () => {
    const page = createPage();
    const macro: ClickMacro = { ...click, when: { type: 'URL_MATCHES', pattern: 'nowhere' } };

    const results = await new DefaultBrowserMacro().invoke(page, 'PAGE', [macro]);

    expect(page.click).not.toHaveBeenCalled();
    expect(results[0]).toMatchObject({ status: 'SKIPPED', attempts: 0 });
  });
});
