/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import type { OutboundHostLimit } from './outbound-gate.js';
import type { OutboundPauseReason } from './outbound-error.js';
import type { OutboundHostUsage } from './outbound-stats.js';

/** 요청을 낸 한 단위(파이프라인 run·크롤 결과·녹화)의 바깥 요청 집계다 — 파이프라인은 `run.context.outboundUsage`, 크롤러는 결과의 `outboundUsage`에서 읽는다. */
export interface RunUsage {
  runId: string;
  /** 묶음 이름 — 파이프라인은 정의 이름, 크롤러는 크롤러 설정 이름 */
  definitionName: string;
  /** run 생성 시각 */
  at: Date;
  usage: Record<string, OutboundHostUsage>;
  /** 스텝 이름별 집계(`context.outboundUsageBySteps`) — 옛 run에는 없다 */
  steps?: Record<string, Record<string, OutboundHostUsage>>;
}

/** 호스트 하나의 기간 집계다. */
export interface HostUsageReport {
  requests: number;
  runs: number;
  /** run 하나가 낸 요청의 최댓값 */
  maxPerRun: number;
  /** 하루(KST) 요청 수의 최댓값 */
  maxPerDay: number;
  maxConcurrent: number;
  maxPerMinute: number;
  /** run별 값 중 큰 쪽이다(run 간에는 합칠 수 없다) */
  responseMs: { p50: number; p95: number; max: number; average: number };
  statuses: Record<string, number>;
  pauses: number;
  robotsDisallows: number;
  crawlDelayViolations: number;
  byDate: Record<string, number>;
  byDefinition: Record<string, number>;
  /** `정의/스텝` 이름별 요청 수 — 스텝별 집계가 있는 run만 센다 */
  byStep: Record<string, number>;
}

export type UsageReport = Record<string, HostUsageReport>;

const KST_OFFSET_MS = 9 * 3_600_000;

/** 하루 단위는 KST 날짜다. */
export function kstDate(at: Date): string {
  return new Date(at.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** run들의 집계를 호스트별로 모은다. 숫자만 모으며 판정하지 않는다. */
export function aggregateUsage(runs: RunUsage[]): UsageReport {
  const report: UsageReport = {};
  const seenRuns = new Map<string, Set<string>>();
  const timed = new Map<string, number>(); // 응답 시간을 잰 요청 수
  for (const run of runs) {
    for (const [host, usage] of Object.entries(run.usage)) {
      const entry = (report[host] ??= {
        requests: 0,
        runs: 0,
        maxPerRun: 0,
        maxPerDay: 0,
        maxConcurrent: 0,
        maxPerMinute: 0,
        responseMs: { p50: 0, p95: 0, max: 0, average: 0 },
        statuses: {},
        pauses: 0,
        robotsDisallows: 0,
        crawlDelayViolations: 0,
        byDate: {},
        byDefinition: {},
        byStep: {},
      });
      const runsOfHost = seenRuns.get(host) ?? new Set<string>();
      seenRuns.set(host, runsOfHost);
      if (!runsOfHost.has(run.runId)) {
        runsOfHost.add(run.runId);
        entry.runs += 1;
      }
      entry.requests += usage.requests;
      entry.maxPerRun = Math.max(entry.maxPerRun, usage.requests);
      entry.maxConcurrent = Math.max(entry.maxConcurrent, usage.maxConcurrent);
      entry.maxPerMinute = Math.max(entry.maxPerMinute, usage.maxPerMinute);
      entry.responseMs.p50 = Math.max(entry.responseMs.p50, usage.responseMs.p50);
      entry.responseMs.p95 = Math.max(entry.responseMs.p95, usage.responseMs.p95);
      entry.responseMs.max = Math.max(entry.responseMs.max, usage.responseMs.max);
      entry.responseMs.average += usage.responseMs.total;
      timed.set(host, (timed.get(host) ?? 0) + usage.responseMs.count);
      for (const [key, count] of Object.entries(usage.statuses)) entry.statuses[key] = (entry.statuses[key] ?? 0) + count;
      entry.pauses += usage.pauses;
      entry.robotsDisallows += usage.robotsDisallows ?? 0;
      entry.crawlDelayViolations += usage.crawlDelayViolations ?? 0;
      const date = kstDate(run.at);
      entry.byDate[date] = (entry.byDate[date] ?? 0) + usage.requests;
      entry.byDefinition[run.definitionName] = (entry.byDefinition[run.definitionName] ?? 0) + usage.requests;
    }
    for (const [step, hosts] of Object.entries(run.steps ?? {})) {
      for (const [host, usage] of Object.entries(hosts)) {
        const entry = report[host];
        if (!entry) continue;
        const key = `${run.definitionName}/${step}`;
        entry.byStep[key] = (entry.byStep[key] ?? 0) + usage.requests;
      }
    }
  }
  for (const [host, entry] of Object.entries(report)) {
    entry.maxPerDay = Math.max(0, ...Object.values(entry.byDate));
    const count = timed.get(host) ?? 0;
    entry.responseMs.average = count > 0 ? Math.round(entry.responseMs.average / count) : 0;
  }
  return Object.fromEntries(Object.entries(report).sort(([a], [b]) => a.localeCompare(b)));
}

export type HostGrade = '위험' | '주의' | '정상';

/** 기간 안에 실제로 관측한 최댓값("정상 최대")이다 — 상한이 아니다. 여유를 얹은 권장 값은 근거와 함께 사람이 정한다(P3). */
export interface HostObserved {
  concurrent: number;
  perRun: number;
  perDay: number;
  perMinute: number;
  /** 분당 최대 요청 수에서 계산한 최소 평균 간격(ms, `60000 / perMinute` 올림). 요청이 없으면 null — 개별 요청 간격은 따로 재지 않는다 */
  minIntervalMs: number | null;
}

/** 호스트 하나의 평가다. 상한 값은 내지 않는다 — `observed`는 관측일 뿐이고 `publicLimit`은 사이트가 공개한 값이다. */
export interface HostEvaluation {
  grade: HostGrade;
  /** 등급의 근거가 된 객관 신호 */
  reasons: string[];
  /** 기간 안 관측 최댓값("정상 최대") */
  observed: HostObserved;
  /** `config/outbound-hosts.json`에 그 호스트의 공개 한도가 있으면 값과 출처. 없으면 null */
  publicLimit: OutboundHostLimit | null;
  requests: number;
  /** 503 밖의 5xx 응답 수 — 등급에는 쓰지 않는다 */
  serverErrors: number;
  /** 앞 같은 길이 기간의 요청 수 대비 배수 — 숫자만 내고 판정에 쓰지 않는다. 앞 기간이 0이면 null */
  versusPrevious: number | null;
  /** 요청을 많이 낸 정의 순위 */
  topDefinitions: Array<{ definition: string; requests: number }>;
  /** 요청을 많이 낸 스텝 순위(`정의/스텝`) */
  topSteps: Array<{ step: string; requests: number }>;
}

/** 객관 신호로만 등급을 가른다 — 문턱 숫자는 없다. */
export function evaluateHost(current: HostUsageReport, previous: HostUsageReport | undefined, publicLimit: OutboundHostLimit | null = null): HostEvaluation {
  const danger: string[] = [];
  const caution: string[] = [];
  for (const code of ['429', '503', '403']) if (current.statuses[code]) danger.push(`${code} 응답 ${current.statuses[code]}건`);
  if (current.pauses > 0) danger.push(`관문이 요청을 멈춘 횟수 ${current.pauses}`);
  if (current.crawlDelayViolations > 0) caution.push(`Crawl-delay보다 짧은 간격 요청 ${current.crawlDelayViolations}건`);
  // robots Disallow는 판정에 쓰지 않는다 — 이 방어의 기준은 상대 서버 부하뿐이고 `robotsDisallows`는 집계 값으로만 남는다.
  // 503은 따로 세어 위험으로 본다. 503 밖의 5xx는 등급에 쓰지 않고 `serverErrors` 값으로만 낸다.
  const grade: HostGrade = danger.length > 0 ? '위험' : caution.length > 0 ? '주의' : '정상';
  return {
    grade,
    reasons: [...danger, ...caution],
    observed: {
      concurrent: current.maxConcurrent,
      perRun: current.maxPerRun,
      perDay: current.maxPerDay,
      perMinute: current.maxPerMinute,
      minIntervalMs: current.maxPerMinute > 0 ? Math.ceil(60_000 / current.maxPerMinute) : null,
    },
    publicLimit,
    requests: current.requests,
    serverErrors: current.statuses['5xx'] ?? 0,
    versusPrevious: previous && previous.requests > 0 ? Math.round((current.requests / previous.requests) * 100) / 100 : null,
    topDefinitions: Object.entries(current.byDefinition)
      .sort((a, b) => b[1] - a[1])
      .map(([definition, requests]) => ({ definition, requests })),
    topSteps: Object.entries(current.byStep)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([step, requests]) => ({ step, requests })),
  };
}

/** 이번 기간과 앞 기간의 집계로 호스트별 평가를 만든다. 위험 → 주의 → 정상 순, 같은 등급은 요청 많은 순. */
export function evaluateUsage(current: UsageReport, previous: UsageReport, limits: Record<string, OutboundHostLimit> = {}): Record<string, HostEvaluation> {
  const order: Record<HostGrade, number> = { 위험: 0, 주의: 1, 정상: 2 };
  const entries = Object.entries(current).map(([host, report]) => [host, evaluateHost(report, previous[host], limits[host.toLowerCase()] ?? null)] as const);
  entries.sort((a, b) => order[a[1].grade] - order[b[1].grade] || b[1].requests - a[1].requests || a[0].localeCompare(b[0]));
  return Object.fromEntries(entries);
}

/** 사용량 조회 응답이다 — 파이프라인·크롤러 두 앱이 같은 모양을 낸다. */
export interface OutboundUsageResponse {
  from: string;
  to: string;
  runs: number;
  hosts: UsageReport;
}

/** 평가 응답이다. 상한은 내지 않는다 — 관측 최댓값과 공개 한도만 낸다. */
export interface OutboundEvaluationResponse {
  from: string;
  to: string;
  days: number;
  runs: number;
  hosts: Record<string, HostEvaluation>;
}

/** 사용량 응답을 만든다. */
export function buildUsageResponse(from: Date, to: Date, samples: RunUsage[]): OutboundUsageResponse {
  return { from: from.toISOString(), to: to.toISOString(), runs: samples.length, hosts: aggregateUsage(samples) };
}

/** 이번 기간과 앞 같은 길이 기간의 표본으로 평가 응답을 만든다. */
export function buildEvaluationResponse(
  from: Date,
  to: Date,
  days: number,
  current: RunUsage[],
  previous: RunUsage[],
  limits: Record<string, OutboundHostLimit> = {},
): OutboundEvaluationResponse {
  return { from: from.toISOString(), to: to.toISOString(), days, runs: current.length, hosts: evaluateUsage(aggregateUsage(current), aggregateUsage(previous), limits) };
}

/** 지금 멈춘 호스트 하나다. */
export interface OutboundPause {
  host: string;
  reason: OutboundPauseReason;
  /** 풀리는 시각(ISO) */
  until: string;
}

/** 지금 멈춤 조회 응답이다 — 멈춘 호스트가 없으면 빈 목록. */
export interface OutboundPausesResponse {
  /** 조회 시각(ISO) */
  at: string;
  pauses: OutboundPause[];
}

/** 관문의 `paused()` 결과를 풀리는 시각 순 목록으로 만든다. */
export function buildPausesResponse(paused: Record<string, { reason: OutboundPauseReason; until: string }>, now: Date = new Date()): OutboundPausesResponse {
  const pauses = Object.entries(paused)
    .map(([host, p]) => ({ host, reason: p.reason, until: p.until }))
    .sort((a, b) => a.until.localeCompare(b.until) || a.host.localeCompare(b.host));
  return { at: now.toISOString(), pauses };
}
