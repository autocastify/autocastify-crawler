/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import type { OutboundPauseReason } from './outbound-error.js';

/** 멈춰 있는 호스트 하나 — 풀리는 시각은 epoch ms다. */
export interface PausedHostEntry {
  until: number;
  reason: OutboundPauseReason;
  detail?: string;
}

const REASONS: readonly OutboundPauseReason[] = ['RATE_LIMITED', 'FORBIDDEN', 'CONSECUTIVE_FAILURES'];

/**
 * 멈춤 상태를 파일 하나(`AUTOCAST_OUTBOUND_PAUSES_FILE`)에 둔다 — pm2 restart로 프로세스 메모리가 사라져도 멈춘 사이트를 바로
 * 다시 두드리지 않고, 파일을 함께 읽는 다른 앱도 같은 호스트를 멈춘다. 쓰기는 임시 파일 뒤 rename(원자적)이다.
 * 파일을 못 읽거나 쓰면 조용히 메모리만으로 동작한다 — 보존이 요청 자체를 막지 않는다.
 */
export class OutboundPauseStore {
  private cache: { mtimeMs: number; size: number; data: Record<string, PausedHostEntry> } | undefined;

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** 아직 풀리지 않은 멈춤만 돌려준다. */
  read(): Record<string, PausedHostEntry> {
    const all = this.load();
    const now = this.now();
    return Object.fromEntries(Object.entries(all).filter(([, entry]) => entry.until > now));
  }

  /** 호스트 하나의 멈춤을 쓴다. 쓰기 직전에 다시 읽어 다른 앱이 쓴 항목을 지우지 않는다. */
  set(host: string, entry: PausedHostEntry): void {
    this.cache = undefined;
    const now = this.now();
    const next = Object.fromEntries(Object.entries(this.load()).filter(([, e]) => e.until > now));
    next[host] = entry;
    try {
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ hosts: next }, null, 2));
      renameSync(tmp, this.file);
      this.cache = undefined;
    } catch {
      // 파일에 못 써도 메모리 멈춤은 그대로 유지된다.
    }
  }

  private load(): Record<string, PausedHostEntry> {
    try {
      const stat = statSync(this.file);
      if (this.cache && this.cache.mtimeMs === stat.mtimeMs && this.cache.size === stat.size) return this.cache.data;
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as { hosts?: Record<string, Partial<PausedHostEntry>> };
      const data: Record<string, PausedHostEntry> = {};
      for (const [host, e] of Object.entries(parsed.hosts ?? {})) {
        if (typeof e.until === 'number' && REASONS.includes(e.reason as OutboundPauseReason)) {
          data[host.toLowerCase()] = { until: e.until, reason: e.reason as OutboundPauseReason, ...(typeof e.detail === 'string' ? { detail: e.detail } : {}) };
        }
      }
      this.cache = { mtimeMs: stat.mtimeMs, size: stat.size, data };
      return data;
    } catch {
      return {};
    }
  }
}

/** 멈춤 상태를 보존할 파일 경로다. `AUTOCAST_OUTBOUND_PAUSES_FILE`이 있을 때만 그 경로를 쓰고, 없으면 `undefined`(보존 없음)다. */
export function defaultPauseFile(): string | undefined {
  return process.env.AUTOCAST_OUTBOUND_PAUSES_FILE || undefined;
}
