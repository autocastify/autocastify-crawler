/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-04
 */
import { OutboundGate, setOutboundGate } from '@autocast/crawler-kit';
import { jest } from '@jest/globals';
import { CollectionSelectorNotFoundError } from '../../src/core/collection-selector.js';
import { fetchSourceText, SourceFetchError } from '../../src/core/fetch-source.js';
import { crawlStaticSource, findUnsupportedStaticFeatures, UnsupportedSourceFeatureError } from '../../src/core/static-source-crawler.js';
import type { BrowserLauncher } from '../../src/core/browser-port.js';
import type { CollectionConfig, WebCrawlerConfig } from '../../src/types/web-crawler.type.js';
import { ApiKeyMissingError, type LoginKeyProvider } from '../../src/core/login.js';
import { executeWebCrawler } from '../../src/web-crawler-runtime.js';

const spec = (dataKey: string, selector: string, contentType: 'TEXT' | 'LINK' = 'TEXT') => ({ selector, contentType, dataName: dataKey, dataType: 'STRING' as const, dataKey });
const collection = (selector: string, extractionSpecs: CollectionConfig['extractionSpecs'], extra: Partial<CollectionConfig> = {}): CollectionConfig => ({
  selector,
  contentType: 'CONTENT',
  dataName: '목록',
  dataKey: 'items',
  extractionSpecs,
  ...extra,
});
const configOf = (type: 'HTML' | 'RSS', collections: CollectionConfig[], extra: Partial<WebCrawlerConfig> = {}): WebCrawlerConfig => ({
  title: 't',
  url: 'https://example.com/feed',
  timeout: 1000,
  source: { type },
  collectionConfigs: collections,
  ...extra,
});
const respond = (body: string, status = 200, headers: Record<string, string> = {}) => new Response(body, { status, headers });
const values = (rows: Array<Array<{ dataValue?: string | null }>>) => rows.map((row) => row.map((cell) => cell.dataValue));

const RSS = `<?xml version="1.0"?><rss><channel><title>채널</title>
<item><title>첫째</title><link>https://example.com/a</link><pubDate>Mon, 05 Oct 2026 00:00:00 GMT</pubDate></item>
<item><title>둘째</title><link>https://example.com/b</link></item></channel></rss>`;
const ATOM = `<feed><entry><title>글</title><link href="https://example.com/x"/></entry></feed>`;
const HTML = `<html><body><ul><li><a href="/p/1">하나</a></li><li><a href="/p/2">둘</a></li></ul></body></html>`;

describe('crawlStaticSource', () => {
  it('HTML을 브라우저 없이 받아 컬렉션 선택자로 행을 뽑는다', async () => {
    const fetchImpl = jest.fn(async () => respond(HTML)) as unknown as typeof fetch;
    const results = await crawlStaticSource({ config: configOf('HTML', [collection('li', [spec('name', 'a'), spec('href', 'a', 'LINK')])]), fetchImpl });

    expect(values(results[0].extractions)).toEqual([['하나', '/p/1'], ['둘', '/p/2']]);
    expect(results[0]).toMatchObject({ dataKey: 'items', contentType: 'CONTENT' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('RSS는 xml 모드로 item을 읽고 <link> 글자·Atom href를 LINK로 읽는다', async () => {
    const rss = await crawlStaticSource({
      config: configOf('RSS', [collection('item', [spec('title', 'title'), spec('link', 'link', 'LINK'), spec('date', 'pubDate')])]),
      fetchImpl: (async () => respond(RSS)) as unknown as typeof fetch,
    });
    expect(values(rss[0].extractions)).toEqual([['첫째', 'https://example.com/a', 'Mon, 05 Oct 2026 00:00:00 GMT'], ['둘째', 'https://example.com/b', '']]);

    const atom = await crawlStaticSource({ config: configOf('RSS', [collection('entry', [spec('link', 'link', 'LINK')])]), fetchImpl: (async () => respond(ATOM)) as unknown as typeof fetch });
    expect(values(atom[0].extractions)).toEqual([['https://example.com/x']]);
  });

  it('설정 헤더를 요청에 싣고 수집마다 도달 주소·상태를 알린다', async () => {
    const fetchImpl = jest.fn<typeof fetch>(async () => respond(HTML));
    const onNavigation = jest.fn();
    await crawlStaticSource({ config: configOf('HTML', [collection('li', [spec('name', 'a')])], { source: { type: 'HTML', headers: { 'accept-language': 'v' } } }), onNavigation, fetchImpl: fetchImpl as unknown as typeof fetch });

    expect((fetchImpl.mock.calls[0][1]?.headers as Record<string, string>)['accept-language']).toBe('v');
    expect(onNavigation).toHaveBeenCalledWith({ dataKey: 'items', requestedUrl: 'https://example.com/feed', finalUrl: 'https://example.com/feed', statusCode: 200 });
  });

  it('컬렉션 선택자에 맞는 행이 없으면 SELECTOR_NOT_FOUND와 같은 오류다', async () => {
    await expect(
      crawlStaticSource({ config: configOf('HTML', [collection('table tr', [spec('a', 'td')])]), fetchImpl: (async () => respond(HTML)) as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(CollectionSelectorNotFoundError);
  });

  it('매크로·페이지네이션·LINK 후속 수집·JSON은 조용히 무시하지 않고 거절한다', async () => {
    const macro = { trigger: 'PAGE' as const, action: 'CLICK' as const, selector: 'a' };
    const followUp = { ...spec('l', 'a', 'LINK'), extractionSpecs: [spec('body', 'p')] };
    const pagination = { selector: 'a.next', baseUrl: 'https://example.com', extractionSpec: spec('p', 'a', 'LINK') };

    expect(findUnsupportedStaticFeatures(configOf('HTML', [collection('li', [spec('a', 'a')])]))).toEqual([]);
    expect(findUnsupportedStaticFeatures({ collectionConfigs: [collection('li', [spec('a', 'a')], { macroSpecs: [macro] })], source: { type: 'BROWSER' } })).toEqual([]);
    expect(findUnsupportedStaticFeatures(configOf('HTML', [collection('li', [spec('a', 'a')])], { macroSpecs: [macro] }))).toHaveLength(1);
    expect(findUnsupportedStaticFeatures(configOf('RSS', [collection('li', [followUp], { paginationSpec: pagination, macroSpecs: [macro] })]))).toHaveLength(3);
    expect(findUnsupportedStaticFeatures({ ...configOf('HTML', []), source: { type: 'JSON' } })).toEqual([]);

    const fetchImpl = jest.fn();
    await expect(crawlStaticSource({ config: configOf('HTML', [collection('li', [spec('a', 'a')], { macroSpecs: [macro] })]), fetchImpl: fetchImpl as never })).rejects.toBeInstanceOf(UnsupportedSourceFeatureError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('crawlStaticSource JSON', () => {
  const BODY = JSON.stringify({ data: { items: [{ name: '가', price: 10, tags: ['x', 'y'], owner: { id: 7 }, none: null }, { name: '나', price: 0 }] } });
  const jsonConfig = (selector: string, specs: CollectionConfig['extractionSpecs']) => ({ ...configOf('HTML', [collection(selector, specs)]), source: { type: 'JSON' as const } });
  const run = (config: WebCrawlerConfig, body = BODY) => crawlStaticSource({ config, fetchImpl: (async () => respond(body)) as unknown as typeof fetch });

  it('중첩 배열·필드를 경로로 뽑는다(숫자·객체·null 포함)', async () => {
    const results = await run(jsonConfig('$.data.items[*]', [spec('name', 'name'), spec('price', '$.price'), spec('owner', 'owner.id'), spec('tag', 'tags[1]'), spec('none', 'none'), spec('whole', 'owner')]));
    expect(values(results[0].extractions)).toEqual([
      ['가', '10', '7', 'y', '', '{"id":7}'],
      ['나', '0', '', '', '', ''],
    ]);
  });

  it('경로가 배열 하나를 가리키면 그 원소가 항목이고 [숫자]로 하나만 고른다', async () => {
    expect(values((await run(jsonConfig('$.data.items', [spec('name', 'name')])))[0].extractions)).toEqual([['가'], ['나']]);
    expect(values((await run(jsonConfig('$.data.items[1]', [spec('name', 'name')])))[0].extractions)).toEqual([['나']]);
    expect(values((await run(jsonConfig("$['data'].items[0]", [spec('name', "['name']")])))[0].extractions)).toEqual([['가']]);
  });

  it('맞는 항목이 없으면 SELECTOR_NOT_FOUND, 지원하지 않는 경로 문법·JSON이 아닌 응답은 오류다', async () => {
    await expect(run(jsonConfig('$.nope[*]', [spec('a', 'a')]))).rejects.toBeInstanceOf(CollectionSelectorNotFoundError);
    await expect(run(jsonConfig('$..items', [spec('a', 'a')]))).rejects.toThrow('JSON 경로');
    await expect(run(jsonConfig('$.a[?(@.b)]', [spec('a', 'a')]))).rejects.toThrow('JSON 경로');
    await expect(run(jsonConfig('$.a', [spec('a', 'a')]), '<html>')).rejects.toBeInstanceOf(SourceFetchError);
  });

  it('JSON 소스의 필터는 거절한다', () => {
    const config = { ...jsonConfig('$.a', [spec('a', 'a')]) };
    config.collectionConfigs = [{ ...config.collectionConfigs![0], filterSpecs: [{ type: 'INCLUDE' } as never] }];
    expect(findUnsupportedStaticFeatures(config)).toHaveLength(1);
  });
});

describe('executeWebCrawler 소스 종류', () => {
  afterEach(() => jest.restoreAllMocks());

  it('HTML·RSS 소스는 브라우저를 띄우지 않는다', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => respond(RSS));
    const launch = jest.fn();

    const results = await executeWebCrawler({ config: configOf('RSS', [collection('item', [spec('title', 'title')])]), launcher: { launch } as unknown as BrowserLauncher });

    expect(values(results[0].extractions)).toEqual([['첫째'], ['둘째']]);
    expect(launch).not.toHaveBeenCalled();
  });

  it('추출 엔진은 브라우저 소스에서만 쓴다', async () => {
    await expect(executeWebCrawler({ config: configOf('HTML', [collection('li', [spec('a', 'a')])]), extractor: 'engine' })).rejects.toThrow('브라우저 소스');
  });
});

describe('fetchSourceText', () => {
  const opts = { url: 'https://example.com/x', timeoutMs: 1000, retryDelayMs: 1 };

  it('일시 오류(5xx·429·네트워크)는 재시도하고 성공하면 돌려준다', async () => {
    const fetchImpl = jest.fn<typeof fetch>().mockResolvedValueOnce(respond('', 503)).mockRejectedValueOnce(new Error('reset')).mockResolvedValueOnce(respond('ok'));
    await expect(fetchSourceText({ ...opts, fetchImpl })).resolves.toMatchObject({ text: 'ok', status: 200 });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('4xx는 다시 시도하지 않고 바로 실패한다', async () => {
    const fetchImpl = jest.fn<typeof fetch>(async () => respond('', 404));
    await expect(fetchSourceText({ ...opts, fetchImpl })).rejects.toMatchObject({ code: 'SOURCE_FETCH_FAILED', status: 404 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('일시 오류가 계속되면 재시도 횟수만큼 하고 실패한다', async () => {
    const fetchImpl = jest.fn<typeof fetch>(async () => respond('', 500));
    await expect(fetchSourceText({ ...opts, retries: 1, fetchImpl })).rejects.toBeInstanceOf(SourceFetchError);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('리다이렉트를 따라가되 사설 주소로 이동하면 막는다', async () => {
    const ok = jest.fn<typeof fetch>().mockResolvedValueOnce(respond('', 302, { location: 'https://example.org/y' })).mockResolvedValueOnce(respond('done'));
    await expect(fetchSourceText({ ...opts, fetchImpl: ok })).resolves.toMatchObject({ text: 'done', finalUrl: 'https://example.org/y' });

    const bad = jest.fn<typeof fetch>(async () => respond('', 302, { location: 'http://127.0.0.1/admin' }));
    await expect(fetchSourceText({ ...opts, fetchImpl: bad })).rejects.toThrow('안전하지 않은');
    expect(bad).toHaveBeenCalledTimes(1);
  });

  it('최상위 주소가 loopback·사설·http 외 스킴이면 요청하지 않고 재시도 없이 실패한다', async () => {
    for (const url of ['http://127.0.0.1:3000/x', 'http://10.0.0.5/x', 'http://localhost/x', 'http://169.254.169.254/latest', 'file:///etc/passwd']) {
      const fetchImpl = jest.fn<typeof fetch>(async () => respond('secret'));
      await expect(fetchSourceText({ ...opts, url, fetchImpl })).rejects.toThrow('안전하지 않은');
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  describe('바깥 호스트 관문', () => {
    afterEach(() => setOutboundGate(undefined));
    const gateWith = (handler: (url: string) => Response) => {
      const fetchImpl = jest.fn<typeof fetch>(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        return url.endsWith('/robots.txt') ? respond('', 404) : handler(url);
      });
      setOutboundGate(new OutboundGate({ fetchImpl, sleep: async () => undefined }));
      return fetchImpl;
    };
    const pages = (fetchImpl: jest.Mock<typeof fetch>) => fetchImpl.mock.calls.filter(([input]) => !String(input).endsWith('/robots.txt')).length;

    it('fetchImpl을 안 주면 관문을 지난다 — 403이면 재시도 없이 멈추고 호스트·이유가 오류에 남는다', async () => {
      const fetchImpl = gateWith(() => respond('', 403));
      await expect(fetchSourceText({ ...opts, retryDelayMs: 0 })).rejects.toMatchObject({ code: 'SOURCE_FETCH_FAILED', permanent: true, message: expect.stringContaining('FORBIDDEN') });
      expect(pages(fetchImpl)).toBe(1);
    });

    it('멈춘 호스트로는 다시 요청하지 않는다', async () => {
      const fetchImpl = gateWith(() => respond('', 403));
      await expect(fetchSourceText({ ...opts })).rejects.toBeInstanceOf(SourceFetchError);
      await expect(fetchSourceText({ ...opts })).rejects.toThrow('example.com');
      expect(pages(fetchImpl)).toBe(1);
    });
  });

  it('허용 목록 밖의 헤더(Cookie·Authorization·Host)는 버리고 허용 헤더는 보낸다', async () => {
    const fetchImpl = jest.fn<typeof fetch>(async () => respond('ok'));
    await fetchSourceText({ ...opts, headers: { Cookie: 'a=1', Authorization: 'Bearer x', Host: 'evil', 'Accept-Language': 'ko', 'User-Agent': 'ua' }, fetchImpl });
    const sent = (fetchImpl.mock.calls[0][1] as { headers: Record<string, string> }).headers;
    expect(Object.keys(sent).sort()).toEqual(['accept', 'accept-language', 'user-agent']);
    expect(sent['user-agent']).toBe('ua');
    expect(sent['accept-language']).toBe('ko');
  });
});

describe('crawlStaticSource 키 머리', () => {
  const SECRET = 'sekret-value-9981';
  const BODY = JSON.stringify({ items: [{ title: '<b>유시몰</b> 치약 &amp; 칫솔', lprice: '1200' }] });
  const config = (headers: Record<string, string>, url = 'https://example.com/v1/shop.json'): WebCrawlerConfig => ({
    title: 't',
    url,
    timeout: 1000,
    source: { type: 'JSON', headers },
    collectionConfigs: [collection('$.items[*]', [spec('name', 'title'), spec('price', 'lprice')])],
  });
  const provider = (values: Record<string, string>): { keys: LoginKeyProvider; asked: string[][] } => {
    const asked: string[][] = [];
    return {
      asked,
      keys: {
        credentials: async () => ({ status: 'rejected' }),
        reportFailure: () => undefined,
        secrets: async (names) => {
          asked.push(names);
          const missing = names.filter((n) => values[n] === undefined);
          return missing.length > 0 ? { status: 'missing', missing } : { status: 'ok', values };
        },
      },
    };
  };

  it('{{key:이름}}을 실행 때 키 값으로 바꿔 보내고 그 밖 머리 차단은 그대로다', async () => {
    const fetchImpl = jest.fn<typeof fetch>(async () => respond(BODY));
    const { keys } = provider({ API_ID: 'id-1', API_SECRET: SECRET });
    const results = await crawlStaticSource({
      config: config({ 'X-Client-Id': '{{key:API_ID}}', 'X-Client-Secret': '{{key:API_SECRET}}', Cookie: 'a=b', Authorization: 'Bearer x', 'accept-language': 'ko' }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      keys,
    });
    const sent = fetchImpl.mock.calls[0][1]?.headers as Record<string, string>;
    expect(sent['x-client-id']).toBe('id-1');
    expect(sent['x-client-secret']).toBe(SECRET);
    expect(sent['accept-language']).toBe('ko');
    expect(sent.cookie).toBeUndefined();
    expect(sent.authorization).toBeUndefined();
    expect(JSON.stringify(results)).not.toContain(SECRET);
    // 🔴 JSON 글자에 섞인 태그를 걷고 엔티티를 푼다.
    expect(values(results[0].extractions)).toEqual([['유시몰 치약 & 칫솔', '1200']]);
  });

  it('키가 없으면 key_missing(이름만)으로 끝나고 요청을 보내지 않는다', async () => {
    const fetchImpl = jest.fn<typeof fetch>(async () => respond(BODY));
    const { keys } = provider({ API_ID: 'id-1' });
    const error = await crawlStaticSource({ config: config({ a: '{{key:API_ID}}', b: '{{key:API_SECRET}}' }), fetchImpl: fetchImpl as unknown as typeof fetch, keys }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiKeyMissingError);
    expect((error as ApiKeyMissingError).missing).toEqual(['API_SECRET']);
    expect((error as Error).message).not.toContain('id-1');
    expect(fetchImpl).not.toHaveBeenCalled();
    // 공급자가 없어도(키를 주는 쪽 없음) 같은 실패다.
    await expect(crawlStaticSource({ config: config({ a: '{{key:API_ID}}' }), fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toBeInstanceOf(ApiKeyMissingError);
  });

  it('🔴 리다이렉트로 다른 출처에 닿으면 키 머리를 빼고 보낸다', async () => {
    const fetchImpl = jest.fn<typeof fetch>(async (url) =>
      String(url).startsWith('https://example.com') ? new Response(null, { status: 302, headers: { location: 'https://example.org/x' } }) : respond(BODY),
    );
    const { keys } = provider({ API_ID: SECRET });
    await crawlStaticSource({ config: config({ 'X-Client-Id': '{{key:API_ID}}' }), fetchImpl: fetchImpl as unknown as typeof fetch, keys });
    expect((fetchImpl.mock.calls[0][1]?.headers as Record<string, string>)['x-client-id']).toBe(SECRET);
    expect((fetchImpl.mock.calls[1][1]?.headers as Record<string, string>)['x-client-id']).toBeUndefined();
  });

  it('자리표시가 없는 설정은 공급자를 부르지 않는다', async () => {
    const { keys, asked } = provider({});
    await crawlStaticSource({ config: config({ 'accept-language': 'ko' }), fetchImpl: (async () => respond(BODY)) as unknown as typeof fetch, keys });
    expect(asked).toEqual([]);
  });
});
