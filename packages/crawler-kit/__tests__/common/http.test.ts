/**
 * @author Seok Kyun. Choi.
 * @since 2026-08-10
 */
import { ApiRequestError, fetchJson, runWithCaller } from '../../src/common/http.js';
import { OutboundGate, setOutboundGate } from '../../src/outbound/outbound-gate.js';

describe('fetchJson', () => {
  const originalFetch = globalThis.fetch;

  // 기존 케이스는 요청 모양만 본다 — 관문이 robots.txt를 따로 받지 않게 모든 호스트를 내부로 본다.
  beforeEach(() => setOutboundGate(new OutboundGate({ isInternal: () => true })));

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setOutboundGate(undefined);
  });

  it('바깥 호스트로 가는 요청은 관문을 지난다 — 403이면 호스트를 멈춘다', async () => {
    setOutboundGate(new OutboundGate({ isInternal: () => false }));
    globalThis.fetch = jest.fn(async (input: string | URL | Request) =>
      String(input).endsWith('/robots.txt') ? new Response(null, { status: 404 }) : new Response('{}', { status: 403 }),
    ) as unknown as typeof fetch;

    await expect(fetchJson('http://example.com/x')).rejects.toMatchObject({ code: 'OUTBOUND_HOST_PAUSED', reason: 'FORBIDDEN' });
    await expect(fetchJson('http://example.com/y')).rejects.toMatchObject({ code: 'OUTBOUND_HOST_PAUSED' });
  });

  it('2xx 응답의 JSON 본문을 반환한다', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ id: '1' }), { status: 200 }));

    const result = await fetchJson<{ id: string }>('http://example.com/x');

    expect(result).toEqual({ id: '1' });
  });

  it('body가 있으면 JSON으로 직렬화하고 content-type을 지정한다', async () => {
    const fetchMock = jest.fn().mockResolvedValue(new Response(null, { status: 204 }));
    globalThis.fetch = fetchMock;

    await fetchJson('http://example.com/x', { method: 'POST', body: { text: '안녕' } });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ text: '안녕' }));
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
  });

  it('본문이 없는 204 응답은 undefined를 반환한다', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(new Response(null, { status: 204 }));

    const result = await fetchJson('http://example.com/x');

    expect(result).toBeUndefined();
  });

  it('비-2xx 응답은 상태 코드·본문을 담은 ApiRequestError를 던진다', async () => {
    globalThis.fetch = jest
      .fn()
      .mockImplementation(async () => new Response(JSON.stringify({ message: 'not found' }), { status: 404 }));

    await expect(fetchJson('http://example.com/x')).rejects.toMatchObject({
      status: 404,
      body: { message: 'not found' },
    });
    await expect(fetchJson('http://example.com/x')).rejects.toBeInstanceOf(ApiRequestError);
  });
});

describe('fetchJson 호출자 헤더', () => {
  const originalFetch = globalThis.fetch;
  beforeEach(() => setOutboundGate(new OutboundGate({ isInternal: () => true })));
  afterEach(() => {
    globalThis.fetch = originalFetch;
    setOutboundGate(undefined);
    delete process.env.AUTOCAST_CALLER_ID;
    delete process.env.AUTOCAST_ACTOR;
    delete process.env.AUTOCAST_ACTOR_SIG;
    delete process.env.AUTOCAST_REQUEST_ID;
  });

  it('x-autocastify-caller를 세션 id → cli 순으로 붙인다', async () => {
    const mock = jest.fn().mockImplementation(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = mock as unknown as typeof fetch;
    delete process.env.AUTOCAST_CALLER_ID;
    await fetchJson('http://127.0.0.1:1/a');
    process.env.AUTOCAST_CALLER_ID = 'sess-1';
    await fetchJson('http://127.0.0.1:1/b');
    expect(mock.mock.calls[0][1].headers['x-autocastify-caller']).toBe('cli');
    expect(mock.mock.calls[1][1].headers['x-autocastify-caller']).toBe('sess-1');
  });

  it('runWithCaller 안의 호출은 환경변수보다 그 값을 호출자로 보낸다', async () => {
    const mock = jest.fn().mockImplementation(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = mock as unknown as typeof fetch;
    process.env.AUTOCAST_CALLER_ID = 'env-sess';
    await runWithCaller('req-sess', () => fetchJson('http://127.0.0.1:1/a'));
    await runWithCaller(undefined, () => fetchJson('http://127.0.0.1:1/b'));
    expect(mock.mock.calls[0][1].headers['x-autocastify-caller']).toBe('req-sess');
    expect(mock.mock.calls[1][1].headers['x-autocastify-caller']).toBe('env-sess');
  });

  it('행위자 서명 환경이 셋 다 있을 때만 서명 헤더를 붙인다', async () => {
    const mock = jest.fn().mockImplementation(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = mock as unknown as typeof fetch;
    process.env.AUTOCAST_ACTOR = 'human:tester';
    process.env.AUTOCAST_ACTOR_SIG = 'abc';
    await fetchJson('http://127.0.0.1:1/a');
    process.env.AUTOCAST_REQUEST_ID = 'req-1';
    await fetchJson('http://127.0.0.1:1/b');
    expect(mock.mock.calls[0][1].headers['x-autocastify-actor']).toBeUndefined();
    expect(mock.mock.calls[1][1].headers).toMatchObject({ 'x-autocastify-actor': 'human:tester', 'x-autocastify-actor-sig': 'abc', 'x-request-id': 'req-1' });
  });
});
