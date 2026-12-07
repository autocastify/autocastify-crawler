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
  /** 끝난 작업의 작은 요약(JSON 문자열) — 행 수 + 앞 몇 행 + 결과 파일 경로. */
  summary: string | null;
}

interface JobRow {
  id: string;
  state: string;
  title: string;
  config_name: string | null;
  created_at: string;
  finished_at: string | null;
  error: string | null;
  summary: string | null;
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
    summary: row.summary,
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
    this.db
      .prepare(`UPDATE jobs SET state='failed', error='서버가 멈춰 작업이 끝나지 못했다', finished_at=? WHERE state IN ('queued','running')`)
      .run(new Date().toISOString());
  }

  /** 설정을 이름으로 저장한다(있으면 덮어쓴다). */
  saveConfig(name: string, config: unknown): void {
    this.db
      .prepare('INSERT INTO configs (name, body, updated_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET body=excluded.body, updated_at=excluded.updated_at')
      .run(name, JSON.stringify(config), new Date().toISOString());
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

  insertJob(job: Pick<JobRecord, 'id' | 'title' | 'configName'>): JobRecord {
    const createdAt = new Date().toISOString();
    this.db.prepare(`INSERT INTO jobs (id, state, title, config_name, created_at) VALUES (?, 'queued', ?, ?, ?)`).run(job.id, job.title, job.configName, createdAt);
    return { ...job, state: 'queued', createdAt, finishedAt: null, error: null, summary: null };
  }

  markRunning(id: string): void {
    this.db.prepare(`UPDATE jobs SET state='running' WHERE id=?`).run(id);
  }

  finishJob(id: string, result: { error: string } | { summary: unknown }): void {
    const finishedAt = new Date().toISOString();
    if ('error' in result) this.db.prepare(`UPDATE jobs SET state='failed', error=?, finished_at=? WHERE id=?`).run(result.error, finishedAt, id);
    else this.db.prepare(`UPDATE jobs SET state='done', summary=?, finished_at=? WHERE id=?`).run(JSON.stringify(result.summary), finishedAt, id);
  }

  getJob(id: string): JobRecord | undefined {
    const row = this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id) as JobRow | undefined;
    return row === undefined ? undefined : toRecord(row);
  }

  listJobs(limit = 20): JobRecord[] {
    return (this.db.prepare('SELECT * FROM jobs ORDER BY created_at DESC, rowid DESC LIMIT ?').all(limit) as unknown as JobRow[]).map(toRecord);
  }

  close(): void {
    this.db.close();
  }
}
