/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DefaultWebCrawlerResultTransformer,
  executeWebCrawler,
  type BrowserOptions,
  type CollectionResult,
  type WebCrawlerConfig,
} from '@autocast/web-crawler';
import { DATA_LAYOUT, resolveProfileDir } from './data-dir.js';
import type { Notifier } from './notify.js';
import type { JobRecord, Store } from './store.js';

/** 요약에 싣는 앞 행 수. 결과 전체는 파일에 있다. */
export const SUMMARY_HEAD_ROWS = 5;
/** 요약의 칸 값이 이보다 길면 잘라 싣는다(전체는 파일에 있다). */
const SUMMARY_VALUE_MAX = 200;

/** 수집 하나의 요약이다 — 행 수 + 앞 몇 행. */
export interface CollectionSummary {
  dataKey: string;
  dataName: string;
  rowCount: number;
  headers: string[];
  head: Record<string, unknown>[];
}

/** 끝난 작업의 작은 결과다. 전체는 `file`에 있다(데이터 폴더 아래 절대 경로). */
export interface JobSummary {
  totalRowCount: number;
  collections: CollectionSummary[];
  file: string;
}

export type CrawlExecutor = (options: { config: WebCrawlerConfig; browserOptions: BrowserOptions }) => Promise<CollectionResult[]>;

export interface JobRunnerOptions {
  store: Store;
  dataDir: string;
  notify: Notifier;
  /** 시험에서 바꿔 끼운다. 기본은 `executeWebCrawler`. */
  execute?: CrawlExecutor;
  log?: (message: string) => void;
}

function clip(value: unknown): unknown {
  return typeof value === 'string' && value.length > SUMMARY_VALUE_MAX ? `${value.slice(0, SUMMARY_VALUE_MAX)}…` : value;
}

/**
 * 수집을 **언제나 작업으로** 돈다 — 60초를 넘길 수 있어 호출자는 작업 id만 받고, 끝·실패는 알림(`notify`)으로 알린다.
 * 같은 Chrome 프로필을 나눠 쓰므로 작업은 한 번에 하나씩 차례로 돈다.
 */
export class JobRunner {
  private tail: Promise<void> = Promise.resolve();
  private readonly execute: CrawlExecutor;
  private readonly log: (message: string) => void;

  constructor(private readonly options: JobRunnerOptions) {
    this.execute = options.execute ?? ((o) => executeWebCrawler(o));
    this.log = options.log ?? ((m) => console.error(m));
  }

  /** 작업을 등록하고 id를 바로 돌려준다. 수집은 뒤에서 돈다. */
  submit(input: { config: WebCrawlerConfig; args?: Record<string, unknown>; configName?: string }): JobRecord {
    const config: WebCrawlerConfig = { ...input.config, args: { ...input.config.args, ...input.args } };
    const job = this.options.store.insertJob({ id: randomUUID(), title: config.title, configName: input.configName ?? null });
    this.tail = this.tail.then(() => this.run(job.id, config)).catch(() => undefined);
    return job;
  }

  /** 지금까지 등록된 작업이 모두 끝나길 기다린다(시험·종료용). */
  async idle(): Promise<void> {
    await this.tail;
  }

  private async run(id: string, config: WebCrawlerConfig): Promise<void> {
    const { store, dataDir, notify } = this.options;
    store.markRunning(id);
    try {
      const browserOptions: BrowserOptions = { userDataDir: resolveProfileDir(dataDir, config.browserOptions?.userDataDir) };
      const results = await this.execute({ config, browserOptions });
      const summary = this.save(id, config, results);
      store.finishJob(id, { summary });
      await notify({ title: `수집 끝: ${config.title}`, body: `${summary.totalRowCount}행 — 작업 ${id}`, level: 'info' });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log(`수집 실패 ${id}: ${message}`);
      store.finishJob(id, { error: message });
      await notify({ title: `수집 실패: ${config.title}`, body: `${message} — 작업 ${id}`, level: 'error' });
    }
  }

  /** 전체 결과를 데이터 폴더 아래 파일로 쓰고 작은 요약을 돌려준다. */
  private save(id: string, config: WebCrawlerConfig, results: CollectionResult[]): JobSummary {
    const transformer = new DefaultWebCrawlerResultTransformer();
    const collections = results.map((collection) => {
      const table = transformer.process(collection.extractions) ?? { headers: [], data: [] };
      return { dataKey: collection.dataKey, dataName: collection.dataName, contentType: collection.contentType, headers: table.headers, data: table.data };
    });
    const dir = join(this.options.dataDir, DATA_LAYOUT.results);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${id}.json`);
    writeFileSync(file, JSON.stringify({ id, title: config.title, url: config.url, finishedAt: new Date().toISOString(), collections }));
    return {
      totalRowCount: collections.reduce((sum, c) => sum + c.data.length, 0),
      file,
      collections: collections.map((c) => ({
        dataKey: c.dataKey,
        dataName: c.dataName,
        rowCount: c.data.length,
        headers: c.headers.map((h) => (typeof h === 'string' ? h : String((h as { key?: unknown; name?: unknown }).key ?? (h as { name?: unknown }).name ?? ''))),
        head: c.data.slice(0, SUMMARY_HEAD_ROWS).map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, clip(v)]))),
      })),
    };
  }
}
