/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** 작업 상태다. 서버가 죽어 `running`으로 남은 작업은 다음 기동 때 `failed`로 닫는다. */
export type JobState = 'queued' | 'running' | 'done' | 'failed';

/** 수집 작업 한 건의 기록이다. */
export interface JobRecord {
  id: string;
  state: JobState;
  title: string;
  configName: string | null;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
  /** 실패의 까닭(`blocked`·`captcha`·`login-required`·`structure-changed`·`timeout`·`error`). 실패가 아니면 `null`. */
  failureKind: string | null;
  /** 끝난 작업의 작은 요약(JSON 문자열) — 행 수 + 앞 몇 행 + 결과 파일 경로. 휘발 작업은 DB에 남기지 않아 `null`이다. */
  summary: string | null;
  /** 결과를 남기는 작업인가. `false`면 휘발 — 결과·받은 파일이 메모리·임시 폴더에만 있다. */
  persist: boolean;
  /** 보존이 끝나는 시각. 영구(`resultRetentionDays` 0)이거나 휘발이면 `null`. */
  expiresAt: string | null;
  /** 보존 기간이 지나 결과·파일을 지운 작업이다. */
  purged: boolean;
}

interface JobRow {
  id: string;
  state: string;
  title: string;
  config_name: string | null;
  created_at: string;
  finished_at: string | null;
  error: string | null;
  failure_kind: string | null;
  summary: string | null;
  persist: number;
  expires_at: string | null;
  purged: number;
}

function toRecord(row: JobRow): JobRecord {
  return {
    id: row.id,
    state: row.state as JobState,
    title: row.title,
    configName: row.config_name,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
    error: row.error,
    failureKind: row.failure_kind,
    summary: row.summary,
    persist: row.persist === 1,
    expiresAt: row.expires_at,
    purged: row.purged === 1,
  };
}

/** 설정과 작업 기록을 담는 SQLite 하나다(`node:sqlite` 내장 — 네이티브 의존 없음). */
export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS configs (name TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY, state TEXT NOT NULL, title TEXT NOT NULL, config_name TEXT,
        created_at TEXT NOT NULL, finished_at TEXT, error TEXT, summary TEXT
      );
    `);
    // 먼저 만든 데이터 폴더도 열리게 새 칸을 덧붙인다.
    const columns = (this.db.prepare('PRAGMA table_info(jobs)').all() as { name: string }[]).map((c) => c.name);
    const configColumns = (this.db.prepare('PRAGMA table_info(configs)').all() as { name: string }[]).map((c) => c.name);
    if (!configColumns.includes('version')) this.db.exec('ALTER TABLE configs ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
    if (!columns.includes('failure_kind')) this.db.exec('ALTER TABLE jobs ADD COLUMN failure_kind TEXT');
    if (!columns.includes('persist')) this.db.exec('ALTER TABLE jobs ADD COLUMN persist INTEGER NOT NULL DEFAULT 1');
    if (!columns.includes('expires_at')) this.db.exec('ALTER TABLE jobs ADD COLUMN expires_at TEXT');
    if (!columns.includes('purged')) this.db.exec('ALTER TABLE jobs ADD COLUMN purged INTEGER NOT NULL DEFAULT 0');
    this.db
      .prepare(`UPDATE jobs SET state='failed', error='서버가 멈춰 작업이 끝나지 못했다', finished_at=? WHERE state IN ('queued','running')`)
      .run(new Date().toISOString());
  }

  /** 설정을 이름으로 저장한다(있으면 덮어쓴다). 저장할 때마다 1씩 오르는 버전을 돌려준다. */
  saveConfig(name: string, config: unknown): number {
    this.db
      .prepare('INSERT INTO configs (name, body, updated_at, version) VALUES (?, ?, ?, 1) ON CONFLICT(name) DO UPDATE SET body=excluded.body, updated_at=excluded.updated_at, version=configs.version+1')
      .run(name, JSON.stringify(config), new Date().toISOString());
    return this.getConfigVersion(name) ?? 1;
  }

  getConfigVersion(name: string): number | undefined {
    const row = this.db.prepare('SELECT version FROM configs WHERE name=?').get(name) as { version: number } | undefined;
    return row?.version;
  }

  /** 이 설정으로 마지막에 성공한 작업이 끝난 시각. 없으면 `null`. */
  lastOkAt(configName: string): string | null {
    const row = this.db.prepare(`SELECT MAX(finished_at) AS at FROM jobs WHERE config_name=? AND state='done'`).get(configName) as { at: string | null };
    return row.at;
  }

  /** 작업을 취소로 끝낸다. 아직 끝나지 않은 작업만 바꾸고 바꿨는지 돌려준다. */
  cancelJob(id: string): boolean {
    const result = this.db
      .prepare(`UPDATE jobs SET state='failed', error='취소했다', failure_kind='cancelled', finished_at=? WHERE id=? AND state IN ('queued','running')`)
      .run(new Date().toISOString(), id);
    return Number(result.changes) > 0;
  }

  getConfig(name: string): unknown | undefined {
    const row = this.db.prepare('SELECT body FROM configs WHERE name=?').get(name) as { body: string } | undefined;
    return row === undefined ? undefined : JSON.parse(row.body);
  }

  listConfigs(): { name: string; title: string; url: string; updatedAt: string }[] {
    const rows = this.db.prepare('SELECT name, body, updated_at FROM configs ORDER BY name').all() as { name: string; body: string; updated_at: string }[];
    return rows.map((row) => {
      const body = JSON.parse(row.body) as { title?: string; url?: string };
      return { name: row.name, title: body.title ?? '', url: body.url ?? '', updatedAt: row.updated_at };
    });
  }

  insertJob(job: Pick<JobRecord, 'id' | 'title' | 'configName' | 'persist'>): JobRecord {
    const createdAt = new Date().toISOString();
    this.db
      .prepare(`INSERT INTO jobs (id, state, title, config_name, created_at, persist) VALUES (?, 'queued', ?, ?, ?, ?)`)
      .run(job.id, job.title, job.configName, createdAt, job.persist ? 1 : 0);
    return { ...job, state: 'queued', createdAt, finishedAt: null, error: null, failureKind: null, summary: null, expiresAt: null, purged: false };
  }

  markRunning(id: string): void {
    this.db.prepare(`UPDATE jobs SET state='running' WHERE id=?`).run(id);
  }

  /** 작업을 끝낸다. `summary`는 남기는 작업만 준다(휘발이면 `undefined` — DB에 결과를 쓰지 않는다). */
  finishJob(id: string, result: { error: string; failureKind?: string } | { summary?: unknown; expiresAt?: string | null }): void {
    const finishedAt = new Date().toISOString();
    if ('error' in result) this.db.prepare(`UPDATE jobs SET state='failed', error=?, failure_kind=?, finished_at=? WHERE id=?`).run(result.error, result.failureKind ?? 'error', finishedAt, id);
    else
      this.db
        .prepare(`UPDATE jobs SET state='done', summary=?, expires_at=?, finished_at=? WHERE id=?`)
        .run(result.summary === undefined ? null : JSON.stringify(result.summary), result.expiresAt ?? null, finishedAt, id);
  }

  /** 보존 기간이 지난, 아직 안 지운 작업이다. */
  listExpired(now: Date): JobRecord[] {
    const rows = this.db.prepare(`SELECT * FROM jobs WHERE persist=1 AND purged=0 AND expires_at IS NOT NULL AND expires_at <= ?`).all(now.toISOString()) as unknown as JobRow[];
    return rows.map(toRecord);
  }

  /** 결과를 지웠다고 표시한다(작업 기록은 남는다). */
  markPurged(id: string): void {
    this.db.prepare(`UPDATE jobs SET summary=NULL, purged=1 WHERE id=?`).run(id);
  }

  getJob(id: string): JobRecord | undefined {
    const row = this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id) as JobRow | undefined;
    return row === undefined ? undefined : toRecord(row);
  }

  listJobs(limit = 20): JobRecord[] {
    return (this.db.prepare('SELECT * FROM jobs ORDER BY created_at DESC, rowid DESC LIMIT ?').all(limit) as unknown as JobRow[]).map(toRecord);
  }

  /** 설정 하나로 낸 작업을 최근 것부터 돌려준다. */
  listJobsFor(configName: string, limit = 10): JobRecord[] {
    return (this.db.prepare('SELECT * FROM jobs WHERE config_name=? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(configName, limit) as unknown as JobRow[]).map(toRecord);
  }

  close(): void {
    this.db.close();
  }
}
