/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import { OutboundGate } from '@autocast/crawler-kit';
import { OutboundRequestInterceptor, type InterceptedRequest } from '../src/outbound-interceptor.js';

const noRobots = (async () => new Response(null, { status: 404 })) as unknown as typeof fetch;

function setup() {
  const gate = new OutboundGate({
    fetchImpl: noRobots,
    sleep: async () => undefined,
    // robots.txt는 DNS·실제 연결 없이 목으로 받는다.
    resolveRobotsAddress: async () => ({ address: '93.184.216.34', family: 4 }),
    robotsTransport: async () => new Response(null, { status: 404 }),
  });
  return { gate, interceptor: new OutboundRequestInterceptor(() => gate) };
}

function req(url: string, resourceType = 'document') {
  const calls: string[] = [];
  const request: InterceptedRequest = {
    url: () => url,
    resourceType: () => resourceType,
    continue: async () => void calls.push('continue'),
    abort: async () => void calls.push('abort'),
  };
  return { request, calls };
}

describe('OutboundRequestInterceptor', () => {
  it('문서·XHR·fetch는 세고 이미지·CSS·글꼴은 세지 않는다', async () => {
    const { gate, interceptor } = setup();
    for (const type of ['document', 'xhr', 'fetch']) {
      const r = req('https://a.example.com/x', type);
      await interceptor.onRequest(r.request);
      interceptor.onResponse(r.request, 200, {});
    }
    for (const type of ['image', 'stylesheet', 'font']) {
      const r = req('https://a.example.com/y', type);
      await interceptor.onRequest(r.request);
      expect(r.calls).toEqual(['continue']);
    }
    expect(gate.usage.snapshot()['a.example.com'].requests).toBe(4); // 세 요청 + robots.txt
    expect(gate.usage.snapshot()['a.example.com'].statuses['2xx']).toBe(3);
  });

  it('서브요청(XHR·fetch) 403은 세기만 하고 호스트를 멈추지 않는다', async () => {
    const { gate, interceptor } = setup();
    for (const type of ['xhr', 'fetch']) {
      const r = req('https://cdn.example.com/x', type);
      await interceptor.onRequest(r.request);
      interceptor.onResponse(r.request, 403, {});
    }
    expect(gate.paused()).toEqual({});
    expect(gate.usage.snapshot()['cdn.example.com'].statuses['403']).toBe(2);
    const next = req('https://cdn.example.com/y', 'xhr');
    await interceptor.onRequest(next.request);
    expect(next.calls).toEqual(['continue']);
  });

  it('제3자 iframe 문서(최상위가 아닌 문서)의 403은 세기만 하고 멈추지 않는다', async () => {
    const { gate, interceptor } = setup();
    const r = req('https://ads.example.com/frame.html', 'document');
    await interceptor.onRequest(r.request, false);
    interceptor.onResponse(r.request, 403, {});

    expect(gate.paused()).toEqual({});
    expect(gate.usage.snapshot()['ads.example.com'].statuses['403']).toBe(1);
  });

  it('최상위 문서의 403은 멈춘다', async () => {
    const { gate, interceptor } = setup();
    const r = req('https://top.example.com/page', 'document');
    await interceptor.onRequest(r.request, true);
    interceptor.onResponse(r.request, 403, {});

    expect(Object.keys(gate.paused())).toEqual(['top.example.com']);
  });

  it('서브요청 429가 두 번이면 멈춘다', async () => {
    const { gate, interceptor } = setup();
    for (let i = 0; i < 2; i++) {
      const r = req('https://api.example.com/x', 'xhr');
      await interceptor.onRequest(r.request);
      interceptor.onResponse(r.request, 429, {});
    }
    expect(Object.keys(gate.paused())).toEqual(['api.example.com']);
  });

  it('403 응답이면 그 호스트를 멈추고 다음 문서 요청과 이미지 요청을 막는다', async () => {
    const { gate, interceptor } = setup();
    const first = req('https://a.example.com/x');
    await interceptor.onRequest(first.request);
    interceptor.onResponse(first.request, 403, {});
    expect(Object.keys(gate.paused())).toEqual(['a.example.com']);

    const doc = req('https://a.example.com/z');
    await interceptor.onRequest(doc.request);
    const img = req('https://a.example.com/i.png', 'image');
    await interceptor.onRequest(img.request);
    expect(doc.calls).toEqual(['abort']);
    expect(img.calls).toEqual(['abort']);
    const other = req('https://b.example.com/z');
    await interceptor.onRequest(other.request);
    expect(other.calls).toEqual(['continue']);
  });

  it('cf-mitigated: challenge 응답도 멈춘다', async () => {
    const { gate, interceptor } = setup();
    const r = req('https://a.example.com/x');
    await interceptor.onRequest(r.request);
    interceptor.onResponse(r.request, 200, { 'cf-mitigated': 'challenge' });
    expect(gate.paused()['a.example.com'].reason).toBe('FORBIDDEN');
  });

  it('429는 첫 번째는 지나가고 두 번째에 멈춘다', async () => {
    const { gate, interceptor } = setup();
    for (let i = 0; i < 2; i++) {
      const r = req(`https://a.example.com/${i}`, 'xhr');
      await interceptor.onRequest(r.request);
      interceptor.onResponse(r.request, 429, {});
      if (i === 0) expect(gate.paused()).toEqual({});
    }
    expect(gate.paused()['a.example.com'].reason).toBe('RATE_LIMITED');
  });

  it('멈춘 호스트로 간 이동이 막혀 실패하면 멈춤 오류로 바꿔 돌려준다', async () => {
    const { interceptor } = setup();
    const a = req('https://a.example.com/x');
    await interceptor.onRequest(a.request);
    interceptor.onResponse(a.request, 403, {});
    interceptor.reset();
    await interceptor.onRequest(req('https://a.example.com/y').request);
    expect(interceptor.explain(new Error('net::ERR_BLOCKED_BY_CLIENT at https://a.example.com/y'))).toMatchObject({ code: 'OUTBOUND_HOST_PAUSED', host: 'a.example.com' });
    expect(interceptor.explain(new Error('Navigation timeout'))).toMatchObject({ message: 'Navigation timeout' });
  });

  it('우리 쪽 호스트는 세지도 막지도 않는다', async () => {
    const { gate, interceptor } = setup();
    const r = req('http://localhost:3310/x');
    await interceptor.onRequest(r.request);
    expect(r.calls).toEqual(['continue']);
    expect(gate.usage.snapshot()).toEqual({});
  });

  it('호출자 가드가 막으면 관문에 닿기 전에 중단한다', async () => {
    const { gate, interceptor } = setup();
    interceptor.setGuard(async () => false);
    const r = req('https://a.example.com/x');
    await interceptor.onRequest(r.request);
    expect(r.calls).toEqual(['abort']);
    expect(gate.usage.snapshot()).toEqual({});
  });

  it('🔴 가드에 문서 이동인지 하위 요청인지 알린다 — 하위 요청 차단을 이동의 보안 차단으로 읽지 않게', async () => {
    const { interceptor } = setup();
    const seen: unknown[] = [];
    interceptor.setGuard(async (url, request) => {
      seen.push([url, request]);
      return false;
    });
    await interceptor.onRequest(req('https://a.example.com/', 'document').request, true);
    await interceptor.onRequest(req('data:image/gif;base64,R0lGOD', 'image').request, false);
    expect(seen).toEqual([
      ['https://a.example.com/', { topLevel: true }],
      ['data:image/gif;base64,R0lGOD', { topLevel: false }],
    ]);
  });

  it('네트워크 오류가 연속 3번이면 멈춘다', async () => {
    const { gate, interceptor } = setup();
    for (let i = 0; i < 3; i++) {
      const r = req(`https://a.example.com/${i}`);
      await interceptor.onRequest(r.request);
      interceptor.onFailed(r.request);
    }
    expect(gate.paused()['a.example.com'].reason).toBe('CONSECUTIVE_FAILURES');
  });
});

describe('OutboundRequestInterceptor — 집계 범위', () => {
  it('페이지를 만든 범위의 집계에 요청이 남는다(드라이버 이벤트가 범위 밖에서 불려도)', async () => {
    const { OutboundUsageCollector, runWithOutboundUsage } = await import('@autocast/crawler-kit');
    const gate = new OutboundGate({
    fetchImpl: noRobots,
    sleep: async () => undefined,
    // robots.txt는 DNS·실제 연결 없이 목으로 받는다.
    resolveRobotsAddress: async () => ({ address: '93.184.216.34', family: 4 }),
    robotsTransport: async () => new Response(null, { status: 404 }),
  });
    const collector = new OutboundUsageCollector();
    const interceptor = await runWithOutboundUsage(collector, async () => new OutboundRequestInterceptor(() => gate));
    const r = req('https://a.example.com/x');
    await interceptor.onRequest(r.request); // 범위 밖에서 부른다
    interceptor.onResponse(r.request, 200, {});
    expect(collector.snapshot()['a.example.com'].requests).toBeGreaterThanOrEqual(1);
    expect(collector.snapshot()['a.example.com'].statuses['2xx']).toBeGreaterThanOrEqual(1);
  });
});
