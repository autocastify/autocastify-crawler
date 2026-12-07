/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/** 호스트 하나의 바깥 요청 집계다. 상한을 정하기 위한 실측 재료이며 상한 자체는 아니다. */
export interface OutboundHostUsage {
  requests: number;
  /** 같은 순간 진행 중이던 요청의 최댓값 */
  maxConcurrent: number;
  /** 요청 시작 시각이 속한 분(分) 하나에서 본 요청 수의 최댓값 */
  maxPerMinute: number;
  /**
   * 상태 코드 분포 — 키는 `2xx`·`3xx`·`4xx`·`5xx`·`429`·`403`·`503`·`error`(응답 없음).
   * `429`·`403`은 `4xx`에도 함께 센다. 🔴 `503`은 `5xx`에 세지 않고 따로만 센다(`5xx`는 503 밖의 5xx).
   */
  statuses: Record<string, number>;
  responseMs: { count: number; total: number; max: number; p50: number; p95: number };
  /** 관문이 멈춘 횟수 */
  pauses: number;
  /** robots.txt `Disallow`에 걸린 요청 수(경고만 하고 보낸 것) — 없으면 0 */
  robotsDisallows?: number;
  /** 호스트 `Crawl-delay`보다 짧은 간격으로 시작한 요청 수 — 없으면 0 */
  crawlDelayViolations?: number;
}

const SAMPLE_CAP = 2000;

interface HostAccumulator {
  requests: number;
  inflight: number;
  maxConcurrent: number;
  minutes: Map<number, number>;
  statuses: Record<string, number>;
  samples: number[];
  total: number;
  max: number;
  pauses: number;
  robotsDisallows: number;
  crawlDelayViolations: number;
}

const percentile = (sorted: number[], q: number): number => (sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]);

/** 호스트별 집계 수집기다. 전체 프로세스용 하나와 run 스텝용 범위(scope)가 같은 클래스를 쓴다. */
export class OutboundUsageCollector {
  private readonly hosts = new Map<string, HostAccumulator>();

  private of(host: string): HostAccumulator {
    let acc = this.hosts.get(host);
    if (!acc) {
      acc = { requests: 0, inflight: 0, maxConcurrent: 0, minutes: new Map(), statuses: {}, samples: [], total: 0, max: 0, pauses: 0, robotsDisallows: 0, crawlDelayViolations: 0 };
      this.hosts.set(host, acc);
    }
    return acc;
  }

  /** 요청을 시작한다. 끝나면 {@link finish}에 이 값을 넘긴다. */
  begin(host: string, now: number): void {
    const acc = this.of(host);
    acc.requests += 1;
    acc.inflight += 1;
    acc.maxConcurrent = Math.max(acc.maxConcurrent, acc.inflight);
    const minute = Math.floor(now / 60_000);
    acc.minutes.set(minute, (acc.minutes.get(minute) ?? 0) + 1);
  }

  /** 응답(또는 응답 없음)을 기록한다. `status`가 없으면 네트워크 오류다. */
  finish(host: string, status: number | undefined, elapsedMs: number): void {
    const acc = this.of(host);
    acc.inflight = Math.max(0, acc.inflight - 1);
    const keys = status === undefined ? ['error'] : status === 503 ? ['503'] : [`${Math.floor(status / 100)}xx`, ...(status === 429 || status === 403 ? [String(status)] : [])];
    for (const key of keys) acc.statuses[key] = (acc.statuses[key] ?? 0) + 1;
    acc.total += elapsedMs;
    acc.max = Math.max(acc.max, elapsedMs);
    if (acc.samples.length < SAMPLE_CAP) acc.samples.push(elapsedMs);
  }

  /** 멈춤 한 번을 센다. */
  paused(host: string): void {
    this.of(host).pauses += 1;
  }

  /** robots `Disallow`에 걸린 요청 한 건을 센다. */
  robotsDisallowed(host: string): void {
    this.of(host).robotsDisallows += 1;
  }

  /** `Crawl-delay`보다 짧은 간격의 요청 한 건을 센다. */
  crawlDelayViolation(host: string): void {
    this.of(host).crawlDelayViolations += 1;
  }

  /** 지금까지의 집계다. 호스트 이름순. */
  snapshot(): Record<string, OutboundHostUsage> {
    const out: Record<string, OutboundHostUsage> = {};
    for (const host of [...this.hosts.keys()].sort()) {
      const acc = this.hosts.get(host) as HostAccumulator;
      const sorted = [...acc.samples].sort((a, b) => a - b);
      out[host] = {
        requests: acc.requests,
        maxConcurrent: acc.maxConcurrent,
        maxPerMinute: Math.max(0, ...acc.minutes.values()),
        statuses: { ...acc.statuses },
        responseMs: { count: sorted.length, total: Math.round(acc.total), max: Math.round(acc.max), p50: Math.round(percentile(sorted, 0.5)), p95: Math.round(percentile(sorted, 0.95)) },
        pauses: acc.pauses,
        robotsDisallows: acc.robotsDisallows,
        crawlDelayViolations: acc.crawlDelayViolations,
      };
    }
    return out;
  }
}

const scopeStorage = new AsyncLocalStorage<OutboundUsageCollector>();

/** 이 안에서 일어난 바깥 요청을 `collector`에도 센다(전체 프로세스 집계와 별개로). 파이프라인 스텝 하나를 감싼다. */
export function runWithOutboundUsage<T>(collector: OutboundUsageCollector, fn: () => Promise<T>): Promise<T> {
  return scopeStorage.run(collector, fn);
}

/** 지금 실행 중인 범위의 수집기다. 없으면 `undefined`. */
export function currentOutboundUsage(): OutboundUsageCollector | undefined {
  return scopeStorage.getStore();
}

/** 호스트별 집계 두 개를 합친다(요청 수·분포는 더하고 최댓값은 큰 쪽). p50·p95는 합칠 수 없어 큰 쪽을 둔다. */
export function mergeOutboundUsage(a: Record<string, OutboundHostUsage> | undefined, b: Record<string, OutboundHostUsage>): Record<string, OutboundHostUsage> {
  const out: Record<string, OutboundHostUsage> = { ...(a ?? {}) };
  for (const [host, u] of Object.entries(b)) {
    const prev = out[host];
    if (!prev) {
      out[host] = u;
      continue;
    }
    const statuses = { ...prev.statuses };
    for (const [k, v] of Object.entries(u.statuses)) statuses[k] = (statuses[k] ?? 0) + v;
    out[host] = {
      requests: prev.requests + u.requests,
      maxConcurrent: Math.max(prev.maxConcurrent, u.maxConcurrent),
      maxPerMinute: Math.max(prev.maxPerMinute, u.maxPerMinute),
      statuses,
      responseMs: {
        count: prev.responseMs.count + u.responseMs.count,
        total: prev.responseMs.total + u.responseMs.total,
        max: Math.max(prev.responseMs.max, u.responseMs.max),
        p50: Math.max(prev.responseMs.p50, u.responseMs.p50),
        p95: Math.max(prev.responseMs.p95, u.responseMs.p95),
      },
      pauses: prev.pauses + u.pauses,
      robotsDisallows: (prev.robotsDisallows ?? 0) + (u.robotsDisallows ?? 0),
      crawlDelayViolations: (prev.crawlDelayViolations ?? 0) + (u.crawlDelayViolations ?? 0),
    };
  }
  return out;
}
