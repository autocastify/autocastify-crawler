/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OutboundHostPausedError } from '../../src/outbound/outbound-error.js';
import { OutboundGate } from '../../src/outbound/outbound-gate.js';
import { OutboundPauseStore } from '../../src/outbound/outbound-pause-store.js';

describe('OutboundPauseStore', () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pause-store-'));
    file = join(dir, 'outbound-pauses.json');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('쓴 멈춤을 다른 인스턴스가 읽는다 — 두 앱이 파일 하나를 함께 쓴다', () => {
    const a = new OutboundPauseStore(file, () => 1000);
    const b = new OutboundPauseStore(file, () => 1000);
    a.set('a.example.com', { until: 5000, reason: 'FORBIDDEN', detail: '403' });
    b.set('b.example.com', { until: 6000, reason: 'RATE_LIMITED' });
    expect(Object.keys(a.read()).sort()).toEqual(['a.example.com', 'b.example.com']);
    expect(b.read()['a.example.com']).toEqual({ until: 5000, reason: 'FORBIDDEN', detail: '403' });
  });

  it('풀린 멈춤은 읽지 않고 쓸 때 파일에서도 지운다', () => {
    let now = 1000;
    const store = new OutboundPauseStore(file, () => now);
    store.set('old.example.com', { until: 2000, reason: 'FORBIDDEN' });
    now = 3000;
    expect(store.read()).toEqual({});
    store.set('new.example.com', { until: 9000, reason: 'RATE_LIMITED' });
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8')).hosts)).toEqual(['new.example.com']);
  });

  it('파일이 없거나 깨졌으면 빈 값이고 임시 파일이 남지 않는다', () => {
    const store = new OutboundPauseStore(file, () => 1000);
    expect(store.read()).toEqual({});
    writeFileSync(file, '{깨짐');
    expect(store.read()).toEqual({});
    store.set('x.example.com', { until: 5000, reason: 'FORBIDDEN' });
    expect(store.read()['x.example.com']).toBeDefined();
  });
});

describe('OutboundGate 멈춤 보존', () => {
  it('403으로 멈춘 뒤 새 관문(재시작)이 같은 파일을 읽어 그 호스트를 바로 막는다 — 가짜 fetch만 쓴다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pause-gate-'));
    try {
      const file = join(dir, 'outbound-pauses.json');
      let clock = 1_000_000;
      const make = (fetchImpl: typeof fetch) =>
        new OutboundGate({ now: () => clock, sleep: async () => undefined, fetchImpl, pauseStore: new OutboundPauseStore(file, () => clock) });
      const first = make((async (input: string | URL | Request) => ((typeof input === 'string' ? input : '').endsWith('/robots.txt') ? new Response(null, { status: 404 }) : new Response(null, { status: 403 }))) as typeof fetch);
      await expect(first.fetch('https://blocked.example.com/x')).rejects.toBeInstanceOf(OutboundHostPausedError);

      const fetchAfterRestart = jest.fn(async () => new Response('ok'));
      const second = make(fetchAfterRestart as unknown as typeof fetch);
      await expect(second.fetch('https://blocked.example.com/y')).rejects.toMatchObject({ code: 'OUTBOUND_HOST_PAUSED', reason: 'FORBIDDEN' });
      expect(fetchAfterRestart).not.toHaveBeenCalled();
      expect(Object.keys(second.paused())).toEqual(['blocked.example.com']);
      await second.fetch('https://other.example.com/z'); // 다른 호스트는 막지 않는다

      clock += 31 * 60_000; // 30분 뒤 풀린다
      await expect(second.fetch('https://blocked.example.com/y')).resolves.toBeInstanceOf(Response);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
