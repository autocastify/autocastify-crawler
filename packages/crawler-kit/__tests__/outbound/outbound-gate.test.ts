/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import { OutboundHostPausedError } from '../../src/outbound/outbound-error.js';
import { isInternalHost, OutboundGate, outboundScopeKey, parseRetryAfter, parseRobots } from '../../src/outbound/outbound-gate.js';
import { OutboundUsageCollector, runWithOutboundUsage } from '../../src/outbound/outbound-stats.js';

const PINNED = { address: '93.184.216.34', family: 4 as const };
const res = (status: number, body = '', headers: Record<string, string> = {}): Response => new Response(body || null, { status, headers });

/** 시계·대기를 가짜로 바꾼 관문. robots.txt는 기본으로 404(정한 간격 없음)다. */
function setup(handler: (url: string) => Response | Promise<Response>, options: ConstructorParameters<typeof OutboundGate>[0] = {}) {
  let clock = 1_000_000;
  const sleeps: number[] = [];
  const calls: string[] = [];
  const fetchImpl = jest.fn(async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (url.endsWith('/robots.txt')) return handler(url);
    return handler(url);
  });
  const gate = new OutboundGate({
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    fetchImpl: fetchImpl as unknown as typeof fetch,
    // robots.txt도 같은 목 핸들러로 받는다(DNS·실제 연결 없이). 검사한 주소는 공개 주소로 가정한다.
    resolveRobotsAddress: async () => PINNED,
    robotsTransport: async (url, _pinned, init) => fetchImpl(url, init as never) as Promise<Response>,
    ...options,
  });
  return { gate, sleeps, calls, advance: (ms: number) => void (clock += ms), fetchImpl };
}

const noRobots = (handler: (url: string) => Response | Promise<Response>) => (url: string) => (url.endsWith('/robots.txt') ? res(404) : handler(url));

describe('OutboundGate — 차단 신호', () => {
  it('429는 Retry-After만큼 기다려 한 번 재시도하고, 두 번째 429면 호스트를 멈춘다', async () => {
    const { gate, sleeps } = setup(noRobots(() => res(429, '', { 'retry-after': '3' })));
    await expect(gate.fetch('https://a.example.com/x')).rejects.toMatchObject({ code: 'OUTBOUND_HOST_PAUSED', reason: 'RATE_LIMITED', host: 'a.example.com' });
    expect(sleeps).toEqual([3000]);
    await expect(gate.fetch('https://a.example.com/y')).rejects.toBeInstanceOf(OutboundHostPausedError);
  });

  it('429 한 번 뒤 정상 응답이면 그대로 돌려주고 멈추지 않는다', async () => {
    let n = 0;
    const { gate } = setup(noRobots(() => (n++ === 0 ? res(503, '', { 'retry-after': '1' }) : res(200, 'ok'))));
    const r = await gate.fetch('https://a.example.com/x');
    expect(r.status).toBe(200);
    expect(gate.paused()).toEqual({});
  });

  it('Retry-After는 10분을 넘기지 않는다', async () => {
    let n = 0;
    const { gate, sleeps } = setup(noRobots(() => (n++ === 0 ? res(429, '', { 'retry-after': '86400' }) : res(200))));
    await gate.fetch('https://a.example.com/x');
    expect(sleeps).toEqual([600_000]);
  });

  it('403은 재시도 없이 바로 멈춘다', async () => {
    const { gate, calls } = setup(noRobots(() => res(403)));
    await expect(gate.fetch('https://a.example.com/x')).rejects.toMatchObject({ reason: 'FORBIDDEN' });
    expect(calls.filter((u) => !u.endsWith('robots.txt'))).toHaveLength(1);
  });

  it('403 본문 앞부분을 멈춤 이유에 남긴다(구글 SERVICE_DISABLED 같은 원인)', async () => {
    const body = JSON.stringify({ error: { code: 403, message: 'API has not been used', status: 'PERMISSION_DENIED' } });
    const { gate } = setup(noRobots(() => res(403, body)));
    await expect(gate.fetch('https://a.example.com/x')).rejects.toThrow('PERMISSION_DENIED');
  });

  it('봇 차단 챌린지 헤더(cf-mitigated)는 200이어도 멈춘다', async () => {
    const { gate } = setup(noRobots(() => res(200, '<html>', { 'cf-mitigated': 'challenge' })));
    await expect(gate.fetch('https://a.example.com/x')).rejects.toMatchObject({ reason: 'FORBIDDEN' });
  });

  it('같은 호스트에서 연속 3번 실패(5xx·네트워크 오류)하면 멈추고, 성공이 끼면 다시 센다', async () => {
    const results: Array<Response | Error> = [res(500), new Error('ECONNRESET'), res(200), res(502), res(500), res(500)];
    const { gate } = setup(noRobots(() => {
      const next = results.shift() as Response | Error;
      if (next instanceof Error) throw next;
      return next;
    }));
    await gate.fetch('https://a.example.com/1'); // 500 (1)
    await expect(gate.fetch('https://a.example.com/2')).rejects.toThrow('ECONNRESET'); // (2)
    await gate.fetch('https://a.example.com/3'); // 200 → 0
    await gate.fetch('https://a.example.com/4'); // 502 (1)
    await gate.fetch('https://a.example.com/5'); // 500 (2)
    expect(gate.paused()).toEqual({});
    await gate.fetch('https://a.example.com/6'); // 500 (3) → 멈춤
    expect(Object.keys(gate.paused())).toEqual(['a.example.com']);
    await expect(gate.fetch('https://a.example.com/7')).rejects.toMatchObject({ reason: 'CONSECUTIVE_FAILURES' });
  });

  it('네트워크 오류로 멈추면 원인 코드(cause.code)를 detail에 남긴다', async () => {
    const fail = () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) }); };
    const { gate } = setup(noRobots(fail));
    for (const n of [1, 2, 3]) await expect(gate.fetch(`https://a.example.com/${n}`)).rejects.toThrow('fetch failed');
    await expect(gate.fetch('https://a.example.com/4')).rejects.toThrow('3번 연속 네트워크 오류 (ECONNRESET)');
  });

  it('멈춤은 30분 뒤 풀리고, 다른 호스트는 영향받지 않는다', async () => {
    const { gate, advance } = setup(noRobots(() => res(403)), { pauseMs: 30 * 60_000 });
    await expect(gate.fetch('https://a.example.com/x')).rejects.toBeInstanceOf(OutboundHostPausedError);
    await expect(gate.fetch('https://a.example.com/x')).rejects.toBeInstanceOf(OutboundHostPausedError);
    advance(30 * 60_000 + 1);
    await expect(gate.fetch('https://a.example.com/x')).rejects.toMatchObject({ reason: 'FORBIDDEN' }); // 다시 시도 → 또 403
  });

  it('다른 호스트는 멈춘 호스트와 무관하다', async () => {
    const { gate } = setup(noRobots((url) => (url.includes('bad.example.com') ? res(403) : res(200))));
    await expect(gate.fetch('https://bad.example.com/x')).rejects.toBeInstanceOf(OutboundHostPausedError);
    await expect(gate.fetch('https://good.example.com/x')).resolves.toMatchObject({ status: 200 });
  });
});

describe('OutboundGate — 내부 호스트·간격', () => {
  it('내부 호스트는 그대로 통과시키고 세지도 멈추지도 않는다', async () => {
    const { gate, calls } = setup(() => res(403));
    for (const url of ['http://127.0.0.1:3350/x', 'http://localhost:3300/y', 'http://pipeline-api/z', 'http://192.168.0.5/a']) {
      await expect(gate.fetch(url)).resolves.toMatchObject({ status: 403 });
    }
    expect(calls).toHaveLength(4);
    expect(gate.usage.snapshot()).toEqual({});
    expect(gate.paused()).toEqual({});
  });

  it('robots.txt의 Crawl-delay만큼 같은 호스트 요청 시작 사이를 띄운다', async () => {
    const { gate, sleeps } = setup((url) => (url.endsWith('/robots.txt') ? res(200, 'User-agent: *\nCrawl-delay: 2\nDisallow: /private') : res(200)));
    await gate.fetch('https://a.example.com/1');
    await gate.fetch('https://a.example.com/2');
    await gate.fetch('https://a.example.com/3');
    expect(sleeps).toEqual([2000, 2000]);
  });

  it('robots Disallow에 걸린 요청과 Crawl-delay보다 짧게 보낸 요청을 센다(503은 5xx와 따로)', async () => {
    const robots = 'User-agent: *\nCrawl-delay: 100\nDisallow: /private';
    const { gate } = setup((url) => (url.endsWith('/robots.txt') ? res(200, robots) : res(200)), { crawlDelayCapMs: 1000 });
    await gate.fetch('https://a.example.com/private/x');
    await gate.fetch('https://a.example.com/ok'); // 상한 1초로 줄여 보내 100초 Crawl-delay보다 짧다
    const a = gate.usage.snapshot()['a.example.com'];
    expect(a.robotsDisallows).toBe(1);
    expect(a.crawlDelayViolations).toBe(1);
  });

  it('Crawl-delay를 그대로 지키면 위반으로 세지 않는다', async () => {
    const { gate } = setup((url) => (url.endsWith('/robots.txt') ? res(200, 'User-agent: *\nCrawl-delay: 2') : res(200)));
    await gate.fetch('https://a.example.com/1');
    await gate.fetch('https://a.example.com/2');
    expect(gate.usage.snapshot()['a.example.com'].crawlDelayViolations).toBe(0);
  });

  it('503은 `503`으로만 세고 5xx에는 세지 않는다', async () => {
    const { gate } = setup(noRobots(() => res(502)));
    await gate.fetch('https://a.example.com/1');
    const c = new OutboundUsageCollector();
    c.begin('h', 0);
    c.finish('h', 503, 1);
    c.begin('h', 0);
    c.finish('h', 502, 1);
    expect(c.snapshot().h.statuses).toEqual({ '503': 1, '5xx': 1 });
    expect(gate.usage.snapshot()['a.example.com'].statuses['5xx']).toBe(1);
  });

  it('사설 주소로 풀리는 호스트는 robots.txt를 받지 않고 요청은 그대로 간다', async () => {
    const { gate, calls } = setup(() => res(200), { resolveRobotsAddress: async () => undefined });
    await expect(gate.fetch('https://rebind.example.com/page')).resolves.toMatchObject({ status: 200 });
    expect(calls).toEqual(['https://rebind.example.com/page']);
  });

  it('robots.txt가 3xx로 돌려보내도 따라가지 않고 정한 간격 없음으로 본다', async () => {
    const urls: string[] = [];
    const { gate, calls } = setup(() => res(200), {
      robotsTransport: async (url) => {
        urls.push(url);
        return res(302, '', { location: 'http://10.0.0.5/robots.txt' });
      },
    });
    await expect(gate.fetch('https://a.example.com/page')).resolves.toMatchObject({ status: 200 });
    expect(urls).toEqual(['https://a.example.com/robots.txt']);
    expect(calls).toEqual(['https://a.example.com/page']);
  });

  it('robots.txt는 검사에서 얻은 주소로 연결을 고정해 받는다(이름을 다시 풀지 않는다)', async () => {
    const seen: { url: string; address: string }[] = [];
    const { gate } = setup(() => res(200), {
      resolveRobotsAddress: async () => ({ address: '203.0.113.7', family: 4 }),
      robotsTransport: async (url, pinned) => {
        seen.push({ url, address: pinned.address });
        return res(404);
      },
    });
    await gate.fetch('https://pin.example.com/page');
    expect(seen).toEqual([{ url: 'https://pin.example.com/robots.txt', address: '203.0.113.7' }]);
  });

  it('robots.txt는 호스트당 한 번만 받는다', async () => {
    const { gate, calls } = setup(noRobots(() => res(200)));
    await gate.fetch('https://a.example.com/1');
    await gate.fetch('https://a.example.com/2');
    expect(calls.filter((u) => u.endsWith('/robots.txt'))).toHaveLength(1);
  });

  it('config 공개 한도(minIntervalMs)를 지킨다', async () => {
    const { gate, sleeps } = setup(noRobots(() => res(200)), { hostLimits: { 'a.example.com': { minIntervalMs: 1500, source: 'https://a.example.com/docs/limits' } } });
    await gate.fetch('https://a.example.com/1');
    await gate.fetch('https://a.example.com/2');
    expect(sleeps).toEqual([1500]);
  });

  it('정한 간격이 없으면 기다리지 않는다(상한 없음)', async () => {
    const { gate, sleeps } = setup(noRobots(() => res(200)));
    await Promise.all([1, 2, 3, 4, 5].map((i) => gate.fetch(`https://a.example.com/${i}`)));
    expect(sleeps).toEqual([]);
  });

  it('robots.txt를 못 받아도 요청은 간다', async () => {
    const { gate } = setup((url) => {
      if (url.endsWith('/robots.txt')) throw new Error('timeout');
      return res(200);
    });
    await expect(gate.fetch('https://a.example.com/1')).resolves.toMatchObject({ status: 200 });
    expect(gate.paused()).toEqual({});
  });
});

describe('OutboundGate — 호스트별 집계', () => {
  it('호스트별 요청 수·상태 코드·응답 시간·동시 최대를 센다', async () => {
    const { gate } = setup(noRobots((url) => (url.endsWith('/bad') ? res(404) : res(200))));
    await Promise.all([gate.fetch('https://a.example.com/1'), gate.fetch('https://a.example.com/2'), gate.fetch('https://b.example.com/1')]);
    await gate.fetch('https://a.example.com/bad');
    const snap = gate.usage.snapshot();
    // a: robots.txt 1 + 요청 3, b: robots.txt 1 + 요청 1
    expect(snap['a.example.com'].requests).toBe(4);
    expect(snap['a.example.com'].statuses).toMatchObject({ '2xx': 2, '4xx': 2 });
    expect(snap['a.example.com'].maxConcurrent).toBeGreaterThanOrEqual(1);
    expect(snap['b.example.com'].requests).toBe(2);
    expect(snap['a.example.com'].responseMs.count).toBe(4);
  });

  it('run 범위 수집기에도 따로 센다', async () => {
    const { gate } = setup(noRobots(() => res(200)));
    await gate.fetch('https://a.example.com/outside');
    const scope = new OutboundUsageCollector();
    await runWithOutboundUsage(scope, async () => {
      await gate.fetch('https://a.example.com/in1');
      await gate.fetch('https://a.example.com/in2');
    });
    expect(scope.snapshot()['a.example.com'].requests).toBe(2);
    expect(gate.usage.snapshot()['a.example.com'].requests).toBe(4); // robots 1 + 3
  });

  it('멈춤 횟수도 센다', async () => {
    const { gate } = setup(noRobots(() => res(403)));
    await expect(gate.fetch('https://a.example.com/x')).rejects.toBeInstanceOf(OutboundHostPausedError);
    expect(gate.usage.snapshot()['a.example.com'].pauses).toBe(1);
  });
});

describe('보조 함수', () => {
  it('parseRetryAfter — 초·날짜·없음', () => {
    expect(parseRetryAfter('5', 0)).toBe(5000);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6000);
    expect(parseRetryAfter(null, 0)).toBeUndefined();
    expect(parseRetryAfter('soon', 0)).toBeUndefined();
  });

  it('parseRobots — * 묶음의 Crawl-delay·Disallow만 읽는다', () => {
    const r = parseRobots('User-agent: Googlebot\nCrawl-delay: 9\n\nUser-agent: *\nCrawl-delay: 4 # 주석\nDisallow: /a\nDisallow:\n');
    expect(r).toEqual({ crawlDelayMs: 4000, disallow: ['/a'] });
  });

  it('isInternalHost', () => {
    for (const h of ['localhost', '127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', 'pipeline-api', 'x.local', '[::1]']) expect(isInternalHost(h)).toBe(true);
    for (const h of ['api.example.com', '8.8.8.8', '172.32.0.1', 'store.steampowered.com']) expect(isInternalHost(h)).toBe(false);
  });
});

describe('OutboundGate — 서비스 단위 403 멈춤(apis.data.go.kr)', () => {
  const A = 'https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo';
  const B = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getUltraSrtNcst';

  it('서비스 경로는 마지막 구간을 뺀 소문자 경로다', () => {
    expect(outboundScopeKey(new URL(A))).toBe('apis.data.go.kr/b090041/openapi/service/spcdeinfoservice');
    expect(outboundScopeKey(new URL('https://other.example.com/a/b'))).toBeUndefined();
  });

  it('데이터셋 A가 403이어도 같은 호스트의 데이터셋 B는 계속 나간다', async () => {
    const { gate } = setup(noRobots((url) => (url.includes('SpcdeInfoService') ? res(403) : res(200, 'ok'))));
    await expect(gate.fetch(A)).rejects.toMatchObject({ code: 'OUTBOUND_HOST_PAUSED', reason: 'FORBIDDEN' });
    await expect(gate.fetch(`${A}?x=1`)).rejects.toBeInstanceOf(OutboundHostPausedError); // A의 다른 호출은 막힌다
    expect((await gate.fetch(B)).status).toBe(200);
    expect(Object.keys(gate.paused())).toEqual(['apis.data.go.kr/b090041/openapi/service/spcdeinfoservice']);
  });

  it('429는 이 호스트에서도 호스트 전체를 멈춘다', async () => {
    const { gate } = setup(noRobots(() => res(429)));
    await expect(gate.fetch(A)).rejects.toMatchObject({ reason: 'RATE_LIMITED', host: 'apis.data.go.kr' });
    await expect(gate.fetch(B)).rejects.toBeInstanceOf(OutboundHostPausedError);
  });
});
