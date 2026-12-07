/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { OutboundGate } from '@autocast/crawler-kit';
import { OutboundRequestInterceptor, type InterceptedRequest } from '../src/outbound-interceptor.js';
import { isThirdPartyTrackerUrl } from '../src/third-party-block.js';

function req(url: string, resourceType = 'script') {
  const calls: string[] = [];
  const request: InterceptedRequest = {
    url: () => url,
    resourceType: () => resourceType,
    continue: async () => void calls.push('continue'),
    abort: async () => void calls.push('abort'),
  };
  return { request, calls };
}

const gate = () =>
  new OutboundGate({
    fetchImpl: (async () => new Response(null, { status: 404 })) as unknown as typeof fetch,
    sleep: async () => undefined,
    resolveRobotsAddress: async () => ({ address: '93.184.216.34', family: 4 }),
    robotsTransport: async () => new Response(null, { status: 404 }),
  });

describe('제3자 요청 차단', () => {
  it('광고·추적 호스트와 그 하위 호스트만 가려낸다', () => {
    expect(isThirdPartyTrackerUrl('https://www.googletagmanager.com/gtm.js')).toBe(true);
    expect(isThirdPartyTrackerUrl('https://stats.g.doubleclick.net/x')).toBe(true);
    expect(isThirdPartyTrackerUrl('https://notdoubleclick.net/x')).toBe(false);
    expect(isThirdPartyTrackerUrl('https://shop.example.com/x')).toBe(false);
    expect(isThirdPartyTrackerUrl('https://ssl.pstatic.net/adimg/a.js')).toBe(true);
    expect(isThirdPartyTrackerUrl('https://ssl.pstatic.net/static/a.js')).toBe(false);
    expect(isThirdPartyTrackerUrl('http://localhost/x', ['localhost'])).toBe(true);
  });

  it('하위 요청은 끊고, 최상위 이동은 막지 않으며, 끄면 통과시킨다', async () => {
    const on = new OutboundRequestInterceptor(gate);
    const sub = req('https://www.google-analytics.com/a.js');
    await on.onRequest(sub.request, false);
    expect(sub.calls).toEqual(['abort']);
    expect(on.blockedThirdParty).toBe(1);

    const top = req('https://www.google-analytics.com/', 'document');
    await on.onRequest(top.request, true);
    expect(top.calls).toEqual(['continue']);

    const off = new OutboundRequestInterceptor(gate, { blockThirdParty: false });
    const passed = req('https://www.google-analytics.com/a.js');
    await off.onRequest(passed.request, false);
    expect(passed.calls).toEqual(['continue']);
  });
});
