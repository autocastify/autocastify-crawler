/**
 * @author Seok Kyun. Choi.
 * @since 2026-11-08
 */
import { describe, expect, it, jest } from '@jest/globals';
import type { StructuredLanguageModelClient } from '../../../src/ai/structured-model-client.js';
import type { CrawlerBrowser } from '../../../src/core/browser-port.js';
import { collectSiteLinks, extractPageValues, isGroundedValue } from '../../../src/core/page-extraction/page-extraction.js';

interface FakePage {
  title: string;
  text: string;
  links?: Array<{ text: string; href: string }>;
  status?: number;
  /** `load`가 시간 초과로 끝나는 페이지(화면은 이미 그려졌다). */
  slow?: boolean;
}

function createBrowser(pages: Record<string, FakePage>): { browser: CrawlerBrowser; opened: string[] } {
  const opened: string[] = [];
  let current = '';
  const page = {
    setRequestGuard: async () => {},
    setDefaultNavigationTimeout: () => {},
    setDefaultTimeout: () => {},
    goto: async (url: string) => {
      if (!pages[url]) throw new Error(`net::ERR_NAME_NOT_RESOLVED ${url}`);
      current = url;
      opened.push(url);
      if (pages[url].slow) throw new Error('Navigation timeout of 20000 ms exceeded');
    },
    url: () => current,
    lastResponseStatus: () => pages[current]?.status ?? 200,
    evaluate: async () => ({ title: pages[current]!.title, text: pages[current]!.text, links: pages[current]!.links ?? [] }),
    close: async () => {},
  };
  return { browser: { newPage: async () => page, close: async () => {} } as unknown as CrawlerBrowser, opened };
}

/** 첫 호출 종류(링크 순위·값 뽑기)를 프롬프트로 가르는 가짜 모델이다. */
function createAi(handlers: { rank?: number[]; values: (prompt: string) => unknown[] }): { aiClient: StructuredLanguageModelClient; prompts: string[] } {
  const prompts: string[] = [];
  const aiClient: StructuredLanguageModelClient = {
    generate: (async (request: { prompt: string }) => {
      prompts.push(request.prompt);
      if (request.prompt.includes('ranked에 담아라')) return { ranked: handlers.rank ?? [] };
      return { values: handlers.values(request.prompt) };
    }) as StructuredLanguageModelClient['generate'],
  };
  return { aiClient, prompts };
}

const ROAMING = { label: '하루 요금', value: '9,900', unit: '원', quote: '하루 로밍 9,900원' };
const sleep = async () => {};

describe('isGroundedValue', () => {
  it('quote가 페이지 글에 있고 value가 quote 안에 있을 때만 참이다(공백·쉼표 무시)', () => {
    expect(isGroundedValue('요금 안내\n하루 로밍 9,900원', ROAMING)).toBe(true);
    expect(isGroundedValue('요금 안내\n하루 로밍 9, 900 원', { value: '9900', quote: '하루 로밍 9,900원' })).toBe(true);
    expect(isGroundedValue('로밍패스 4GB | 최대 30일 | 29,000원', { value: '29,000', quote: '로밍패스 4GB 최대 30일 29,000원' })).toBe(true);
    expect(isGroundedValue('하루 로밍 8,000원', ROAMING)).toBe(false);
    expect(isGroundedValue('하루 로밍 9,900원', { value: '12,000', quote: '하루 로밍 9,900원' })).toBe(false);
    expect(isGroundedValue('아무 글', { value: '1', quote: '' })).toBe(false);
  });
});

describe('collectSiteLinks', () => {
  it('같은 사이트 http(s) 링크만 해시 제거·중복 제거하고 시작 페이지 자신은 뺀다', () => {
    const links = collectSiteLinks('https://www.kt.com/', [
      { text: '로밍', href: 'https://roaming.kt.com/price#top' },
      { text: '로밍 또', href: 'https://roaming.kt.com/price' },
      { text: '홈', href: 'https://www.kt.com/#main' },
      { text: '다른 곳', href: 'https://example.com/a' },
      { text: '메일', href: 'mailto:a@example.com' },
      { text: 'www 없는', href: 'https://kt.com/plan' },
    ]);
    expect(links.map((l) => l.url)).toEqual(['https://roaming.kt.com/price', 'https://kt.com/plan']);
  });
});

describe('extractPageValues', () => {
  it('시작 페이지에서 바로 값이 나오면 링크를 순위 매기지 않고 found로 끝낸다', async () => {
    const { browser, opened } = createBrowser({ 'https://a.com/': { title: '홈', text: '하루 로밍 9,900원' } });
    const { aiClient, prompts } = createAi({ values: () => [ROAMING] });
    const result = await extractPageValues(browser, 'https://a.com/', { goal: '로밍 요금', aiClient, model: 'm', sleep });
    expect(result.status).toBe('found');
    expect(result.values).toEqual([{ ...ROAMING, url: 'https://a.com/' }]);
    expect(result.pages).toEqual([{ url: 'https://a.com/', title: '홈', used: true }]);
    expect(opened).toEqual(['https://a.com/']);
    expect(prompts).toHaveLength(1);
    expect(Date.parse(result.checkedAt)).not.toBeNaN();
  });

  it('원문에 없는 값은 버리고, 링크는 순위대로 한 장씩 열어 값이 나오면 멈춘다', async () => {
    const { browser, opened } = createBrowser({
      'https://a.com/': {
        title: '홈',
        text: '메인',
        links: [
          { text: '채용', href: 'https://a.com/jobs' },
          { text: '로밍 요금', href: 'https://a.com/roaming' },
          { text: '요금제', href: 'https://a.com/plans' },
        ],
      },
      'https://a.com/roaming': { title: '로밍', text: '하루 로밍 9,900원' },
      'https://a.com/plans': { title: '요금제', text: '하루 로밍 9,900원' },
    });
    const { aiClient } = createAi({
      rank: [2, 3],
      values: (prompt) => (prompt.includes('a.com/roaming') ? [ROAMING, { label: '지어낸', value: '1,000', unit: '원', quote: '없는 문장 1,000원' }] : []),
    });
    const waits: number[] = [];
    const result = await extractPageValues(browser, 'https://a.com/', {
      goal: '로밍 요금',
      aiClient,
      model: 'm',
      sleep: async (ms) => void waits.push(ms),
    });
    expect(result.status).toBe('found');
    expect(result.values).toHaveLength(1);
    expect(result.values[0]).toMatchObject({ value: '9,900', url: 'https://a.com/roaming' });
    expect(opened).toEqual(['https://a.com/', 'https://a.com/roaming']);
    expect(waits).toEqual([1500]);
    expect(result.pages.map((p) => p.used)).toEqual([false, true]);
  });

  it('관련 링크를 다 열어도 값이 없으면 notFound, 못 연 링크는 건너뛴다', async () => {
    const { browser } = createBrowser({
      'https://a.com/': { title: '홈', text: '메인', links: [{ text: '가', href: 'https://a.com/x' }, { text: '나', href: 'https://a.com/y' }] },
      'https://a.com/y': { title: 'y', text: '없음' },
    });
    const { aiClient } = createAi({ rank: [1, 2], values: () => [] });
    const result = await extractPageValues(browser, 'https://a.com/', { goal: 'g', aiClient, model: 'm', sleep });
    expect(result.status).toBe('notFound');
    expect(result.pages.map((p) => [p.url, p.used])).toEqual([['https://a.com/', false], ['https://a.com/x', false], ['https://a.com/y', false]]);
  });

  it('언어 모델이 관련 없음으로 버려 링크가 하나도 없으면 페이지를 더 열지 않고 notFound다', async () => {
    const { browser, opened } = createBrowser({
      'https://a.com/': { title: '홈', text: '메인', links: [{ text: '채용', href: 'https://a.com/jobs' }] },
    });
    const { aiClient } = createAi({ rank: [], values: () => [] });
    const result = await extractPageValues(browser, 'https://a.com/', { goal: 'g', aiClient, model: 'm', sleep });
    expect(result.status).toBe('notFound');
    expect(opened).toEqual(['https://a.com/']);
  });

  it('시작 페이지 응답이 403이면 blocked다', async () => {
    const { browser } = createBrowser({ 'https://a.com/': { title: 'Access Denied', text: 'denied', status: 403 } });
    const generate = jest.fn();
    const result = await extractPageValues(browser, 'https://a.com/', { goal: 'g', aiClient: { generate } as unknown as StructuredLanguageModelClient, model: 'm', sleep });
    expect(result.status).toBe('blocked');
    expect(result.reason).toContain('403');
    expect(generate).not.toHaveBeenCalled();
  });

  it('quote에 값이 없어 거절되면 이유를 알려 한 번 다시 인용하게 한다', async () => {
    const { browser } = createBrowser({ 'https://a.com/': { title: '홈', text: '로밍패스 4GB | 최대 30일\n29,000원' } });
    const { aiClient, prompts } = createAi({
      values: (prompt) =>
        prompt.includes('거절됐다')
          ? [{ label: '4GB', value: '29,000', unit: '원', quote: '로밍패스 4GB | 최대 30일\n29,000원' }]
          : [{ label: '4GB', value: '29,000', unit: '원', quote: '로밍패스 4GB | 최대 30일' }],
    });
    const result = await extractPageValues(browser, 'https://a.com/', { goal: 'g', aiClient, model: 'm', sleep });
    expect(result.status).toBe('found');
    expect(result.values).toHaveLength(1);
    expect(prompts).toHaveLength(2);
  });

  it('load 시간 초과여도 이미 그려진 화면은 읽어 값을 뽑는다', async () => {
    const { browser } = createBrowser({ 'https://a.com/': { title: '홈', text: '하루 로밍 9,900원', slow: true } });
    const { aiClient } = createAi({ values: () => [ROAMING] });
    const result = await extractPageValues(browser, 'https://a.com/', { goal: 'g', aiClient, model: 'm', sleep });
    expect(result.status).toBe('found');
  });

  it('시작 페이지를 열지 못하면 notFound와 이유를 낸다', async () => {
    const { browser } = createBrowser({});
    const { aiClient } = createAi({ values: () => [] });
    const result = await extractPageValues(browser, 'https://a.com/', { goal: 'g', aiClient, model: 'm', sleep });
    expect(result.status).toBe('notFound');
    expect(result.reason).toContain('시작 페이지를 열지 못했다');
  });
  describe('공개 주소가 아니면 열지 않는다', () => {
    const ai = () => createAi({ values: () => [ROAMING] });

    it.each(['http://127.0.0.1:3350/pipeline/apis/runs', 'http://localhost/x', 'http://10.0.0.5/', 'http://[::1]/', 'http://169.254.169.254/latest', 'http://user:pw@a.com/'])(
      '시작 주소 %s는 열지 않고 blocked와 이유를 낸다',
      async (url) => {
        const { browser, opened } = createBrowser({ [url]: { title: 't', text: '하루 로밍 9,900원' } });
        const result = await extractPageValues(browser, url, { goal: 'g', aiClient: ai().aiClient, model: 'm', sleep });
        expect(result.status).toBe('blocked');
        expect(result.reason).toContain('blocked: private-network');
        expect(opened).toEqual([]);
      },
    );

    it('공개 주소에서 사설 주소로 리다이렉트돼 끝나면 blocked다', async () => {
      const browser = createBrowser({}).browser;
      const page = await browser.newPage();
      (page as unknown as { goto: () => Promise<void> }).goto = async () => {
        (page as unknown as { url: () => string }).url = () => 'http://127.0.0.1:3350/secret';
      };
      const result = await extractPageValues(browser, 'https://a.com/', { goal: 'g', aiClient: ai().aiClient, model: 'm', sleep });
      expect(result.status).toBe('blocked');
      expect(result.reason).toContain('blocked: private-network');
    });

    it('요청 관문이 이동을 끊으면(ERR_BLOCKED_BY_CLIENT) blocked다', async () => {
      const browser = createBrowser({}).browser;
      const page = await browser.newPage();
      (page as unknown as { goto: () => Promise<void> }).goto = async () => {
        throw new Error('net::ERR_BLOCKED_BY_CLIENT at https://a.com/');
      };
      const result = await extractPageValues(browser, 'https://a.com/', { goal: 'g', aiClient: ai().aiClient, model: 'm', sleep });
      expect(result.status).toBe('blocked');
    });

    it('따라가는 링크가 사설 주소로 보내면 그 페이지는 건너뛰고 다음 링크를 연다', async () => {
      const { browser, opened } = createBrowser({
        'https://a.com/': { title: '홈', text: '없음', links: [{ text: 'a', href: 'https://a.com/evil' }, { text: 'b', href: 'https://a.com/ok' }] },
        'http://127.0.0.1:3350/x': { title: 'x', text: '비밀' },
        'https://a.com/ok': { title: 'ok', text: '하루 로밍 9,900원' },
      });
      const page = await browser.newPage();
      const goto = (page as unknown as { goto: (u: string) => Promise<void> }).goto;
      (page as unknown as { goto: (u: string) => Promise<void> }).goto = async (u: string) => {
        if (u === 'https://a.com/evil') {
          await goto('http://127.0.0.1:3350/x');
          return;
        }
        await goto(u);
      };
      const { aiClient } = createAi({ rank: [1, 2], values: (prompt) => (prompt.includes('하루 로밍 9,900원') ? [ROAMING] : []) });
      const result = await extractPageValues(browser, 'https://a.com/', { goal: 'g', aiClient, model: 'm', sleep });
      expect(result.status).toBe('found');
      expect(result.pages.find((p) => p.url.includes('evil'))?.used).toBe(false);
      expect(opened).toContain('https://a.com/ok');
    });
  });
});
