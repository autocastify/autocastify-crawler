/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import {
  CollectionSelectorInvalidError,
  CollectionSelectorNotFoundError,
  waitForCollectionSelector,
} from '../../src/core/collection-selector.js';
import type { CollectionConfig } from '../../src/types/web-crawler.type.js';
import type { CrawlerPage } from '../../src/core/browser-port.js';

const COLLECTION = {
  selector: '#없는영역 li.행',
  dataKey: 'data',
  dataName: '데이터',
  contentType: 'CONTENT',
  extractionSpecs: [],
} as unknown as CollectionConfig;

function pageThatFailsWith(error: Error): CrawlerPage {
  return {
    url: () => 'https://example.com/list',
    content: async () => '<html><body>바뀐 페이지</body></html>',
    lastResponseStatus: () => 200,
    waitForSelector: async () => {
      throw error;
    },
  } as unknown as CrawlerPage;
}

/** puppeteer가 대기 시간 초과에 쓰는 모양. 드라이버를 붙이지 않고 이름만 흉내낸다. */
function timeoutError(): Error {
  const error = new Error('Waiting for selector `#없는영역 li.행` failed');
  error.name = 'TimeoutError';
  return error;
}

/** 던져진 오류를 그대로 받는다. `catch`만 쓰면 성공 경로의 `void`가 타입에 섞인다. */
async function thrownBy(run: () => Promise<void>): Promise<CollectionSelectorNotFoundError> {
  try {
    await run();
  } catch (error) {
    return error as CollectionSelectorNotFoundError;
  }
  throw new Error('오류가 나야 하는데 통과했다');
}

describe('수집 selector — 못 찾은 것을 못 찾았다고 말한다', () => {
  it('있으면 아무 일도 일어나지 않는다', async () => {
    const page = { url: () => 'https://example.com/list', waitForSelector: async () => undefined } as unknown as CrawlerPage;

    await expect(waitForCollectionSelector(page, COLLECTION, 'https://example.com/list')).resolves.toBeUndefined();
  });

  it('🔴 대기 시간이 지나면 무엇을 어디서 못 찾았는지 담아 던진다', async () => {
    const page = pageThatFailsWith(timeoutError());

    await expect(
      waitForCollectionSelector(page, COLLECTION, 'https://example.com/list'),
    ).rejects.toBeInstanceOf(CollectionSelectorNotFoundError);

    const error = await thrownBy(() => waitForCollectionSelector(page, COLLECTION, 'https://example.com/list'));
    expect(error.code).toBe('SELECTOR_NOT_FOUND');
    expect(error.selector).toBe('#없는영역 li.행');
    expect(error.dataKey).toBe('data');
    // 🔴 사람이 읽고 무엇을 고칠지 알 수 있어야 한다 — selector·수집 이름·주소가 전부 들어간다.
    expect(error.message).toContain('#없는영역 li.행');
    expect(error.message).toContain('data');
    expect(error.message).toContain('https://example.com/list');
  });

  it('🔴 못 찾은 실패는 그 순간의 페이지를 함께 담는다 — 워커는 스냅샷이 있어야 일한다', async () => {
    const page = pageThatFailsWith(timeoutError());

    const error = await thrownBy(() => waitForCollectionSelector(page, COLLECTION, 'https://example.com/list'));
    expect(error.reanalyzable).toBe(true);
    expect(error.page).toEqual({ html: '<html><body>바뀐 페이지</body></html>', statusCode: 200 });
  });

  it('페이지를 못 떠도 원래 실패는 그대로 알린다 — 부수 작업이 진짜 오류를 가리지 않는다', async () => {
    const page = {
      url: () => 'https://example.com/list',
      content: async () => {
        throw new Error('페이지가 이미 닫혔다');
      },
      lastResponseStatus: () => 200,
      waitForSelector: async () => {
        throw timeoutError();
      },
    } as unknown as CrawlerPage;

    const error = await thrownBy(() => waitForCollectionSelector(page, COLLECTION, 'https://example.com/list'));
    expect(error).toBeInstanceOf(CollectionSelectorNotFoundError);
    expect(error.page).toBeUndefined();
  });

  it('🔴 드라이버가 문법 오류를 시간 초과로 내도 문법 오류로 가른다 — 실측에서 그렇게 왔다', async () => {
    const broken = { ...COLLECTION, selector: 'div:::망가진[' } as CollectionConfig;
    // 문법이 깨졌는데도 puppeteer는 TimeoutError를 낸다. 시간 초과를 먼저 잡으면 전부 "못 찾음"이 된다.
    const page = pageThatFailsWith(timeoutError());

    const error = await thrownBy(() => waitForCollectionSelector(page, broken, 'https://example.com/list'));
    expect(error).toBeInstanceOf(CollectionSelectorInvalidError);
    expect(error.reanalyzable).toBe(false);
  });

  it('🔴 CSS 문법이 틀린 selector는 못 찾은 것과 다르다 — 재분석해도 안 풀린다', async () => {
    const broken = { ...COLLECTION, selector: 'div:::망가진[' } as CollectionConfig;
    const page = pageThatFailsWith(new Error('is not a valid selector'));

    const error = await thrownBy(() => waitForCollectionSelector(page, broken, 'https://example.com/list'));
    expect(error).toBeInstanceOf(CollectionSelectorInvalidError);
    expect(error.code).toBe('SELECTOR_INVALID');
    // 🔴 재분석 큐에 넣으면 워커가 영원히 못 푸는 건이 쌓인다.
    expect(error.reanalyzable).toBe(false);
  });

  it('⚠️ 문법이 멀쩡한데 시간 초과도 아니면 그대로 올려 보낸다 — 서버 결함이 422 뒤에 숨지 않게', async () => {
    const other = new Error('Execution context was destroyed');
    const page = pageThatFailsWith(other);

    await expect(waitForCollectionSelector(page, COLLECTION, 'https://example.com/list')).rejects.toBe(other);
  });

  it('기다린 조건을 메시지에 적는다 — "있는데 숨겨져서" 실패한 것과 구분된다', async () => {
    const visibleOnly = { ...COLLECTION, waitForSelector: { timeout: 3000, visible: true } } as CollectionConfig;
    const page = pageThatFailsWith(timeoutError());

    const error = await thrownBy(() => waitForCollectionSelector(page, visibleOnly, 'https://example.com/list'));
    expect(error.message).toContain('3000ms 대기');
    expect(error.message).toContain('화면에 보이는 요소만');
  });
});
