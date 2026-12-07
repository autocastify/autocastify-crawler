/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import { existsSync, readFileSync } from 'node:fs';
import { OutboundHostPausedError, type OutboundPauseReason } from './outbound-error.js';
import { defaultPauseFile, OutboundPauseStore } from './outbound-pause-store.js';
import { currentOutboundUsage, OutboundUsageCollector } from './outbound-stats.js';
import { pinnedFetch, type PinnedAddress } from './pinned-fetch.js';
import { resolveSafeCrawlAddress } from './url-safety.js';

/** `config/outbound-hosts.json`의 호스트 항목 — 사이트가 공개한 한도를 출처와 함께 적는다. */
export interface OutboundHostLimit {
  /** 같은 호스트의 요청 시작 사이 최소 간격(ms) */
  minIntervalMs: number;
  /** 한도를 공개한 문서 주소 — 출처 없는 숫자는 넣지 않는다 */
  source: string;
  note?: string;
}

/** 관문이 일으키는 사건이다. 로그·알림 연결용. */
export type OutboundEvent =
  | { type: 'paused'; host: string; reason: OutboundPauseReason; until: Date; detail?: string }
  | { type: 'retry'; host: string; status: number; waitMs: number }
  | { type: 'robots-disallow'; host: string; path: string };

/** {@link OutboundGate} 생성 옵션이다. 테스트가 시계·대기·fetch를 갈아 끼운다. */
export interface OutboundGateOptions {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  fetchImpl?: typeof fetch;
  /** 호스트별 공개 한도. 함수면 처음 필요할 때 한 번 부른다 */
  hostLimits?: Record<string, OutboundHostLimit> | (() => Record<string, OutboundHostLimit>);
  isInternal?: (host: string) => boolean;
  onEvent?: (event: OutboundEvent) => void;
  pauseMs?: number;
  retryAfterCapMs?: number;
  failureThreshold?: number;
  crawlDelayCapMs?: number;
  robotsTtlMs?: number;
  /** 멈춤을 파일에 남겨 재시작·다른 앱과 잇는다. 없으면 메모리만 */
  pauseStore?: OutboundPauseStore;
  /**
   * robots.txt를 받기 전 주소를 한 번 풀어 사설·루프백·링크로컬이 아닌 **연결할 주소**를 돌려준다(없으면 `undefined` — 받지 않는다).
   * 기본은 `resolveSafeCrawlAddress`(DNS 조회)
   */
  resolveRobotsAddress?: (url: string) => Promise<PinnedAddress | undefined>;
  /** robots.txt를 검사한 주소로 고정해 받는 전송. 기본은 `pinnedFetch`(이름을 다시 풀지 않는다) */
  robotsTransport?: (url: string, pinned: PinnedAddress, init: { signal?: AbortSignal }) => Promise<Response>;
}

const DEFAULT_PAUSE_MS = 30 * 60_000;
const DEFAULT_RETRY_AFTER_CAP_MS = 10 * 60_000;
const DEFAULT_RETRY_AFTER_MS = 2_000;

/** 403 응답 본문 앞 300자를 한 줄로 줄여 돌려준다(읽기 실패는 빈 글). 토큰이 실릴 수 있는 자리가 아니라 응답 본문이다. */
async function readExcerpt(response: Response): Promise<string> {
  try {
    return (await response.clone().text()).replace(/\s+/g, ' ').trim().slice(0, 300);
  } catch {
    return '';
  }
}
const DEFAULT_CRAWL_DELAY_CAP_MS = 60_000;
const DEFAULT_ROBOTS_TTL_MS = 60 * 60_000;
const ROBOTS_TIMEOUT_MS = 10_000;

/**
 * 한 호스트에 서비스 여럿을 두고 서비스마다 활용 신청·승인이 따로인 호스트다. 🔴 이런 호스트의 403은 그 서비스(데이터셋)만 승인 전이라는 뜻일 수
 * 있어 호스트 전체가 아니라 서비스 경로 단위로 멈춘다. 429·연속 실패 같은 부하 신호는 여전히 호스트 단위다.
 */
const SERVICE_SCOPED_HOSTS: ReadonlySet<string> = new Set(['apis.data.go.kr']);

/**
 * 서비스 단위로 멈출 호스트면 멈춤 키(`호스트/서비스경로`, 소문자)를, 아니면 `undefined`를 돌려준다.
 * 서비스 경로는 마지막 구간(오퍼레이션 이름)을 뺀 경로다 — `/B090041/openapi/service/SpcdeInfoService/getRestDeInfo` → `…/SpcdeInfoService`.
 */
export function outboundScopeKey(url: URL): string | undefined {
  const host = url.hostname.toLowerCase();
  if (!SERVICE_SCOPED_HOSTS.has(host)) return undefined;
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return undefined;
  return `${host}/${segments.slice(0, -1).join('/')}`.toLowerCase();
}

/** 우리 쪽 서비스(로컬·사설망) 호스트인가. 관문은 이런 호스트를 세지도 막지도 않는다. */
export function isInternalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (!h.includes('.') && !h.includes(':')) return true; // 점 없는 이름(compose 서비스 이름 등)
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  }
  return h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80');
}

/** `Retry-After`(초 또는 HTTP 날짜)를 ms로. 없거나 읽을 수 없으면 `undefined`. */
export function parseRetryAfter(value: string | null, now: number): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

interface RobotsInfo {
  crawlDelayMs: number;
  disallow: string[];
  fetchedAt: number;
}

/** robots.txt에서 `User-agent: *` 묶음의 `Crawl-delay`·`Disallow`를 읽는다. */
export function parseRobots(text: string): { crawlDelayMs: number; disallow: string[] } {
  let applies = false;
  let seenAgentLine = false;
  let crawlDelayMs = 0;
  const disallow: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === 'user-agent') {
      if (!seenAgentLine) applies = false;
      seenAgentLine = true;
      if (value === '*') applies = true;
    } else {
      seenAgentLine = false;
      if (!applies) continue;
      if (key === 'crawl-delay') {
        const sec = Number(value);
        if (Number.isFinite(sec) && sec > 0) crawlDelayMs = sec * 1000;
      } else if (key === 'disallow' && value) disallow.push(value);
    }
  }
  return { crawlDelayMs, disallow };
}

/** 브라우저처럼 `fetch`를 거치지 않는 요청의 시작 표지다. 응답(또는 실패)이 오면 {@link OutboundTicket.finish}를 한 번 부른다. */
export interface OutboundTicket {
  host: string;
  /** `status`가 없으면 네트워크 오류다. `challenge`는 `cf-mitigated: challenge` 같은 봇 차단 화면이다. */
  finish(result: { status?: number; challenge?: boolean }): void;
}

/** {@link OutboundGate.begin} 옵션이다. */
export interface OutboundBeginOptions {
  /**
   * 페이지가 다른 호스트로 보낸 XHR·fetch 같은 서브요청인가. 🔴 서브요청의 403은 인증·추적기 차단처럼 흔해 부하 신호가 아니다 —
   * 세기만 하고 그 호스트를 멈추지 않는다(멈추면 공용 CDN 하나로 다른 정의 run까지 실패한다). 429·503은 서브요청이어도 멈춤 신호다.
   */
  subrequest?: boolean;
}

/** 바깥 사이트로 나가는 요청의 관문이다 — 차단 신호면 멈추고, 재시도를 줄이고, 호스트별로 센다. */
export class OutboundGate {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly fetchImpl: typeof fetch;
  private readonly internal: (host: string) => boolean;
  private readonly onEvent?: (event: OutboundEvent) => void;
  private readonly pauseMs: number;
  private readonly retryAfterCapMs: number;
  private readonly failureThreshold: number;
  private readonly crawlDelayCapMs: number;
  private readonly robotsTtlMs: number;
  private limits: Record<string, OutboundHostLimit> | undefined;
  private readonly limitsSource: OutboundGateOptions['hostLimits'];
  private readonly pauseStore?: OutboundPauseStore;
  private readonly resolveRobotsAddress: (url: string) => Promise<PinnedAddress | undefined>;
  private readonly robotsTransport: (url: string, pinned: PinnedAddress, init: { signal?: AbortSignal }) => Promise<Response>;

  private readonly pausedHosts = new Map<string, { until: number; reason: OutboundPauseReason; detail?: string }>();
  private readonly failures = new Map<string, number>();
  private readonly nextSlot = new Map<string, number>();
  private readonly lastStart = new Map<string, number>();
  private readonly robots = new Map<string, Promise<RobotsInfo>>();
  /** 프로세스 전체 집계 — run 범위 집계와 별개로 쌓인다 */
  readonly usage = new OutboundUsageCollector();

  constructor(options: OutboundGateOptions = {}) {
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    this.internal = options.isInternal ?? isInternalHost;
    this.onEvent = options.onEvent;
    this.pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS;
    this.retryAfterCapMs = options.retryAfterCapMs ?? DEFAULT_RETRY_AFTER_CAP_MS;
    this.failureThreshold = options.failureThreshold ?? 3;
    this.crawlDelayCapMs = options.crawlDelayCapMs ?? DEFAULT_CRAWL_DELAY_CAP_MS;
    this.robotsTtlMs = options.robotsTtlMs ?? DEFAULT_ROBOTS_TTL_MS;
    this.limitsSource = options.hostLimits;
    this.pauseStore = options.pauseStore;
    this.resolveRobotsAddress = options.resolveRobotsAddress ?? ((url) => resolveSafeCrawlAddress(url));
    this.robotsTransport = options.robotsTransport ?? pinnedFetch;
  }

  /** 지금 멈춰 있는 호스트와 풀리는 시각이다. */
  paused(): Record<string, { reason: OutboundPauseReason; until: string }> {
    const out: Record<string, { reason: OutboundPauseReason; until: string }> = {};
    for (const [host, p] of this.pausedHosts) if (p.until > this.now()) out[host] = { reason: p.reason, until: new Date(p.until).toISOString() };
    for (const [host, p] of Object.entries(this.pauseStore?.read() ?? {})) {
      if (!out[host] || out[host].until < new Date(p.until).toISOString()) out[host] = { reason: p.reason, until: new Date(p.until).toISOString() };
    }
    return out;
  }

  /** `fetch`와 같은 모양이다. 우리 쪽 호스트는 그대로 통과시킨다. */
  async fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const host = url.hostname.toLowerCase();
    if (this.internal(host)) return this.fetchImpl(input, init);

    for (let attempt = 0; ; attempt++) {
      const scope = outboundScopeKey(url);
      this.assertNotPaused(host);
      if (scope) this.assertNotPaused(scope);
      await this.pace(host, url);
      const response = await this.send(host, input, init);
      const status = response.status;

      if (status === 403 || response.headers.get('cf-mitigated') === 'challenge') {
        // 403 본문 앞부분을 이유로 남긴다 — 구글 API의 SERVICE_DISABLED·PERMISSION_DENIED처럼 원인이 본문에만 있다.
        const excerpt = status === 403 ? await readExcerpt(response) : '';
        await response.body?.cancel().catch(() => undefined);
        throw this.pause(scope ?? host, 'FORBIDDEN', status === 403 ? `403${excerpt === '' ? '' : ` ${excerpt}`}` : 'challenge', host);
      }
      if (status === 429 || status === 503) {
        await response.body?.cancel().catch(() => undefined);
        if (attempt >= 1) throw this.pause(host, 'RATE_LIMITED', `${status} 재시도 뒤에도`);
        const waitMs = Math.min(parseRetryAfter(response.headers.get('retry-after'), this.now()) ?? DEFAULT_RETRY_AFTER_MS, this.retryAfterCapMs);
        this.onEvent?.({ type: 'retry', host, status, waitMs });
        await this.sleep(waitMs);
        continue;
      }
      if (status >= 500) this.recordFailure(host, `${status}`);
      else this.failures.delete(host);
      return response;
    }
  }

  /**
   * 브라우저 문서·XHR·fetch 요청을 시작한다 — 멈춘 호스트면 {@link OutboundHostPausedError}를 던지고, 아니면
   * Crawl-delay·공개 한도 간격을 지킨 뒤 센다. 우리 쪽 호스트는 `undefined`(세지도 막지도 않는다).
   * 브라우저는 요청을 되풀이할 수 없어 429·503은 첫 번째를 지나가게 하고 두 번째에 멈춘다.
   */
  async begin(input: string | URL, options: OutboundBeginOptions = {}): Promise<OutboundTicket | undefined> {
    const url = new URL(typeof input === 'string' ? input : input.href);
    const host = url.hostname.toLowerCase();
    if (!/^https?:$/.test(url.protocol) || this.internal(host)) return undefined;
    this.assertNotPaused(host);
    await this.pace(host, url);
    const scope = currentOutboundUsage();
    const began = this.now();
    this.usage.begin(host, began);
    scope?.begin(host, began);
    let done = false;
    return {
      host,
      finish: ({ status, challenge }) => {
        if (done) return;
        done = true;
        const elapsed = this.now() - began;
        this.usage.finish(host, status, elapsed);
        scope?.finish(host, status, elapsed);
        this.judge(host, status, challenge === true, options.subrequest === true);
      },
    };
  }

  /** 세지 않는 자원(이미지·CSS·글꼴) 요청도 멈춘 호스트로는 보내지 않는다. 멈춰 있으면 던진다. */
  check(input: string | URL): void {
    const url = new URL(typeof input === 'string' ? input : input.href);
    const host = url.hostname.toLowerCase();
    if (/^https?:$/.test(url.protocol) && !this.internal(host)) this.assertNotPaused(host);
  }

  private readonly strikes = new Map<string, number>();

  /** 브라우저 응답 하나를 판정한다. 멈추면 그 호스트의 다음 요청부터 막힌다. */
  private judge(host: string, status: number | undefined, challenge: boolean, subrequest: boolean): void {
    if (status === undefined) {
      this.recordFailure(host, '네트워크 오류');
      return;
    }
    if ((status === 403 && !subrequest) || challenge) {
      this.pause(host, 'FORBIDDEN', status === 403 ? '403' : 'challenge');
      return;
    }
    if (status === 429 || status === 503) {
      const n = (this.strikes.get(host) ?? 0) + 1;
      if (n >= 2) {
        this.strikes.delete(host);
        this.pause(host, 'RATE_LIMITED', `${status} 두 번째`);
      } else this.strikes.set(host, n);
      return;
    }
    this.strikes.delete(host);
    if (status === 403) return; // 서브요청 403 — 이미 세었고 멈추지 않는다
    if (status >= 500) this.recordFailure(host, `${status}`);
    else this.failures.delete(host);
  }

  private assertNotPaused(host: string): void {
    // 다른 프로세스(재시작 전 자신 포함·다른 앱)가 파일에 남긴 멈춤을 먼저 이어받는다.
    const stored = this.pauseStore?.read()[host];
    const known = this.pausedHosts.get(host);
    if (stored && (!known || known.until < stored.until)) this.pausedHosts.set(host, { until: stored.until, reason: stored.reason, ...(stored.detail ? { detail: stored.detail } : {}) });
    const p = this.pausedHosts.get(host);
    if (!p) return;
    if (p.until <= this.now()) {
      this.pausedHosts.delete(host);
      return;
    }
    throw new OutboundHostPausedError(host, p.reason, new Date(p.until), p.detail);
  }

  /** `host`는 멈춤 키다 — 서비스 단위 멈춤이면 `호스트/서비스경로`이고, 집계(`usage`)는 실제 호스트(`usageHost`)에 센다. */
  private pause(host: string, reason: OutboundPauseReason, detail?: string, usageHost: string = host): OutboundHostPausedError {
    const until = this.now() + this.pauseMs;
    this.pausedHosts.set(host, { until, reason, ...(detail ? { detail } : {}) });
    this.pauseStore?.set(host, { until, reason, ...(detail ? { detail } : {}) });
    this.failures.delete(host);
    this.usage.paused(usageHost);
    currentOutboundUsage()?.paused(usageHost);
    this.onEvent?.({ type: 'paused', host, reason, until: new Date(until), detail });
    return new OutboundHostPausedError(host, reason, new Date(until), detail);
  }

  /** 연속 실패를 센다. 문턱에 닿으면 멈춰 두기만 한다 — 이번 요청의 결과는 그대로 호출자에게 간다. */
  private recordFailure(host: string, detail: string): void {
    const count = (this.failures.get(host) ?? 0) + 1;
    this.failures.set(host, count);
    if (count >= this.failureThreshold) this.pause(host, 'CONSECUTIVE_FAILURES', `${count}번 연속 ${detail}`);
  }

  private async send(host: string, input: string | URL | Request, init: RequestInit | undefined, countFailure = true, pinned?: PinnedAddress): Promise<Response> {
    const scope = currentOutboundUsage();
    const began = this.now();
    this.usage.begin(host, began);
    scope?.begin(host, began);
    try {
      const response = pinned ? await this.robotsTransport(String(input), pinned, { signal: init?.signal ?? undefined }) : await this.fetchImpl(input, init);
      const elapsed = this.now() - began;
      this.usage.finish(host, response.status, elapsed);
      scope?.finish(host, response.status, elapsed);
      return response;
    } catch (error) {
      const elapsed = this.now() - began;
      this.usage.finish(host, undefined, elapsed);
      scope?.finish(host, undefined, elapsed);
      if (countFailure) this.recordFailure(host, `네트워크 오류${networkErrorCode(error)}`);
      throw error;
    }
  }

  private hostLimit(host: string): OutboundHostLimit | undefined {
    if (this.limits === undefined) {
      const src = this.limitsSource;
      this.limits = (typeof src === 'function' ? src() : src) ?? {};
    }
    return this.limits[host];
  }

  /** Crawl-delay·공개 한도가 정한 간격을 지키도록 요청 시작 시각을 늦춘다. 정한 간격이 없으면 기다리지 않는다. */
  private async pace(host: string, url: URL): Promise<void> {
    const robots = url.pathname === '/robots.txt' ? undefined : await this.robotsFor(url);
    if (robots) {
      const hit = robots.disallow.find((rule) => url.pathname.startsWith(rule));
      if (hit) {
        this.usage.robotsDisallowed(host);
        currentOutboundUsage()?.robotsDisallowed(host);
        this.onEvent?.({ type: 'robots-disallow', host, path: url.pathname });
      }
    }
    const interval = Math.max(Math.min(robots?.crawlDelayMs ?? 0, this.crawlDelayCapMs), this.hostLimit(host)?.minIntervalMs ?? 0);
    const crawlDelayMs = robots?.crawlDelayMs ?? 0;
    if (interval <= 0) {
      this.markStart(host, crawlDelayMs, this.now());
      return;
    }
    const now = this.now();
    const start = Math.max(now, this.nextSlot.get(host) ?? 0);
    this.nextSlot.set(host, start + interval);
    if (start > now) await this.sleep(start - now);
    this.markStart(host, crawlDelayMs, start);
  }

  /** 요청 시작 시각을 적고, 같은 호스트의 앞 요청과 간격이 `Crawl-delay`보다 짧으면 위반으로 센다(상한 `crawlDelayCapMs`로 줄여 보낸 경우 포함). */
  private markStart(host: string, crawlDelayMs: number, start: number): void {
    const last = this.lastStart.get(host);
    this.lastStart.set(host, start);
    if (crawlDelayMs > 0 && last !== undefined && start - last < crawlDelayMs) {
      this.usage.crawlDelayViolation(host);
      currentOutboundUsage()?.crawlDelayViolation(host);
    }
  }

  private async robotsFor(url: URL): Promise<RobotsInfo> {
    const origin = url.origin;
    const cached = this.robots.get(origin);
    if (cached) {
      const info = await cached;
      if (this.now() - info.fetchedAt < this.robotsTtlMs) return info;
    }
    const next = this.loadRobots(url);
    this.robots.set(origin, next);
    return next;
  }

  /** robots.txt를 받는다. 못 받으면 "정한 간격 없음"으로 본다 — 이 요청의 실패는 호스트 연속 실패에 세지 않는다. */
  private async loadRobots(url: URL): Promise<RobotsInfo> {
    const fetchedAt = this.now();
    try {
      // 🔴 공개 이름이 사설 IP로 풀리면(DNS 리바인딩) 사설 주소로 나가므로 받기 전에 **한 번** 풀어 검사하고, 연결은 그 검사한 주소로 고정한다
      // (검사 뒤 이름을 다시 풀면 그 사이에 사설 주소로 바뀔 수 있다). 안전하지 않으면 받지 않고 "정한 간격 없음"으로 본다.
      const pinned = await this.resolveRobotsAddress(`${url.origin}/robots.txt`);
      if (!pinned) return { crawlDelayMs: 0, disallow: [], fetchedAt };
      // 리다이렉트로 사설 주소에 닿지 않도록 따라가지 않는다(3xx는 `ok`가 아니라 빈 값으로 처리된다).
      const response = await this.send(url.hostname.toLowerCase(), `${url.origin}/robots.txt`, { signal: AbortSignal.timeout(ROBOTS_TIMEOUT_MS), redirect: 'manual' }, false, pinned);
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return { crawlDelayMs: 0, disallow: [], fetchedAt };
      }
      return { ...parseRobots(await response.text()), fetchedAt };
    } catch {
      return { crawlDelayMs: 0, disallow: [], fetchedAt };
    }
  }
}

/** 사이트별 한도 파일(`file` 인자, 없으면 `AUTOCAST_OUTBOUND_HOSTS_FILE`)을 읽는다. 경로가 없거나 파일이 없거나 깨졌으면 빈 값 — 한도를 못 읽는다고 요청을 막지 않는다. */
export function loadOutboundHostLimits(file?: string): Record<string, OutboundHostLimit> {
  const path = file ?? process.env.AUTOCAST_OUTBOUND_HOSTS_FILE;
  if (!path || !existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { hosts?: Record<string, Partial<OutboundHostLimit>> };
    const out: Record<string, OutboundHostLimit> = {};
    for (const [host, limit] of Object.entries(parsed.hosts ?? {})) {
      if (typeof limit.minIntervalMs === 'number' && limit.minIntervalMs >= 0 && typeof limit.source === 'string' && limit.source) {
        out[host.toLowerCase()] = { minIntervalMs: limit.minIntervalMs, source: limit.source, note: limit.note };
      }
    }
    return out;
  } catch {
    return {};
  }
}

let defaultGate: OutboundGate | undefined;

const eventListeners = new Set<(event: OutboundEvent) => void>();

/**
 * 프로세스 관문의 사건(`paused`·`retry`·`robots-disallow`)을 구독한다 — 앱이 알림 같은 바깥 연결을 로그 옆에 더 붙일 때 쓴다.
 * 구독자가 던져도 요청은 영향을 받지 않는다. 반환값은 구독 해제 함수다.
 */
export function addOutboundEventListener(listener: (event: OutboundEvent) => void): () => void {
  eventListeners.add(listener);
  return () => eventListeners.delete(listener);
}

/** 프로세스가 함께 쓰는 관문이다. 처음 부를 때 만든다. */
export function getOutboundGate(): OutboundGate {
  const pauseFile = defaultPauseFile();
  defaultGate ??= new OutboundGate({
    hostLimits: () => loadOutboundHostLimits(),
    pauseStore: pauseFile ? new OutboundPauseStore(pauseFile) : undefined,
    onEvent: (event) => {
      if (event.type === 'paused') console.warn(`[outbound] ${event.host} 요청 멈춤: ${event.reason}${event.detail ? ` (${event.detail})` : ''} → ${event.until.toISOString()}까지`);
      else if (event.type === 'retry') console.warn(`[outbound] ${event.host} ${event.status} — ${event.waitMs}ms 뒤 한 번 재시도`);
      else console.warn(`[outbound] ${event.host} robots.txt가 막은 경로를 요청합니다: ${event.path} (경고만)`);
      for (const listener of eventListeners) {
        try {
          listener(event);
        } catch (error) {
          console.warn(`[outbound] 사건 구독자 오류: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    },
  });
  return defaultGate;
}

/** 테스트용: 프로세스 관문을 갈아 끼운다(`undefined`면 다음에 새로 만든다). */
export function setOutboundGate(gate: OutboundGate | undefined): void {
  defaultGate = gate;
}

/** `fetch` 대신 쓴다 — 바깥 사이트로 나가는 요청은 이 함수를 지난다. */
export function outboundFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  return getOutboundGate().fetch(input, init);
}

/** 네트워크 오류의 원인 코드를 ` (ECONNRESET)` 꼴로 돌려준다 — 멈춤 detail에 남겨 왜 멈췄는지 알 수 있게 한다. undici `fetch failed`는 원인을 `cause`에 담는다. */
function networkErrorCode(error: unknown): string {
  const cause = error instanceof Error ? (error.cause as { code?: unknown; message?: unknown } | undefined) : undefined;
  const code = typeof cause?.code === 'string' ? cause.code : typeof (error as { code?: unknown } | null)?.code === 'string' ? (error as { code: string }).code : undefined;
  return code ? ` (${code})` : '';
}
