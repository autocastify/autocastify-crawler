/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyArgsToUrl,
  DefaultWebCrawlerResultTransformer,
  executeWebCrawler,
  PuppeteerBrowserLauncher,
  type BrowserLauncher,
  type BrowserOptions,
  type CollectionResult,
  type WebCrawlerConfig,
} from '@autocast/web-crawler';
import { DATA_LAYOUT, resolveProfileDir } from './data-dir.js';
import { downloadFiles, downloadKeys, type DownloadedFile, type ProfileCookie } from './file-download.js';
import type { Notifier } from './notify.js';
import type { JobRecord, Store } from './store.js';

/** 요약에 싣는 앞 행 수. 결과 전체는 파일에 있다. */
export const SUMMARY_HEAD_ROWS = 5;
/** 요약의 칸 값이 이보다 길면 잘라 싣는다(전체는 파일에 있다). */
const SUMMARY_VALUE_MAX = 200;
/** 저장하되 보존 일수를 안 준 설정의 보존 일수다. 영구는 `resultRetentionDays: 0`으로 따로 준다. */
export const DEFAULT_RETENTION_DAYS = 30;
/** 휘발 결과를 메모리에 두는 시간이다. 지나면 읽을 수 없다. */
export const VOLATILE_TTL_MS = 30 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 수집 하나의 요약이다 — 행 수 + 앞 몇 행. */
export interface CollectionSummary {
  dataKey: string;
  dataName: string;
  rowCount: number;
  headers: string[];
  head: Record<string, unknown>[];
}

/** 끝난 작업의 작은 결과다. 전체는 `file`에 있다(데이터 폴더 아래 절대 경로). 휘발이면 파일이 없다(`file: null`). */
export interface JobSummary {
  totalRowCount: number;
  collections: CollectionSummary[];
  file: string | null;
  /** 받은 파일 수(성공·실패 합). */
  fileCount: number;
  /** 받은 파일이 남아 있는가. 휘발 수집은 수집이 끝나면 지워 `false`다 — 행의 로컬 경로는 그 파일이 있었던 자리일 뿐이다. */
  filesKept: boolean;
}

/** 수집 결과 전체다. 남기는 작업은 `results/<id>.json`에, 휘발 작업은 메모리에만 있다. */
export interface FullResult {
  id: string;
  title: string;
  url: string;
  finishedAt: string;
  collections: { dataKey: string; dataName: string; contentType: string; headers: unknown[]; data: Record<string, unknown>[] }[];
  files: DownloadedFile[];
}

/** 수집을 돌리는 함수다. `launcher`를 주면 그것으로 브라우저를 띄운다(파일 받기가 닫기 전에 쿠키를 읽으려고 감싼 것). */
export type CrawlExecutor = (options: { config: WebCrawlerConfig; browserOptions: BrowserOptions; launcher?: BrowserLauncher }) => Promise<CollectionResult[]>;

/**
 * 브라우저를 닫기 직전에 그 브라우저가 쥔 쿠키를 모아 두는 launcher다.
 * 🔴 프로필 폴더에서 다시 읽지 않는 이유: 세션 쿠키(만료 없음)는 브라우저를 닫으면 프로필에 남지 않아, 수집 중 받은 로그인으로는 파일을 못 받는다.
 */
class CookieCapturingLauncher implements BrowserLauncher {
  readonly cookies: ProfileCookie[] = [];
  private readonly inner = new PuppeteerBrowserLauncher();

  async launch(options?: BrowserOptions): ReturnType<BrowserLauncher['launch']> {
    const browser = await this.inner.launch(options);
    return {
      newPage: () => browser.newPage(),
      close: async () => {
        try {
          this.cookies.push(...((await browser.cookies?.()) ?? []));
        } finally {
          await browser.close();
        }
      },
      ...(browser.cookies === undefined ? {} : { cookies: () => browser.cookies!() }),
    };
  }
}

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
 *
 * 🔴 **기본은 휘발이다.** 결과는 메모리에 {@link VOLATILE_TTL_MS}만 두고 DB·파일에 쓰지 않으며, 받은 파일은 임시 폴더에 받아 수집이 끝나면 지운다.
 * 호출 인자 `save`나 설정 `saveResult`를 켜면 결과 파일·받은 파일을 데이터 폴더에 남기고 `resultRetentionDays`(0=영구, 생략={@link DEFAULT_RETENTION_DAYS}일)를 따른다.
 */
export class JobRunner {
  private tail: Promise<void> = Promise.resolve();
  private readonly execute: CrawlExecutor;
  private readonly log: (message: string) => void;
  private readonly volatile = new Map<string, { full: FullResult; summary: JobSummary; until: number }>();

  constructor(private readonly options: JobRunnerOptions) {
    this.execute = options.execute ?? ((o) => executeWebCrawler(o));
    this.log = options.log ?? ((m) => console.error(m));
    // 지난 실행이 비정상으로 끝나 남긴 임시 파일을 치운다.
    rmSync(join(options.dataDir, DATA_LAYOUT.tmp), { recursive: true, force: true });
  }

  /** 작업을 등록하고 id를 바로 돌려준다. 수집은 뒤에서 돈다. */
  submit(input: { config: WebCrawlerConfig; args?: Record<string, unknown>; configName?: string; save?: boolean }): JobRecord {
    const config: WebCrawlerConfig = { ...input.config, args: { ...input.config.args, ...input.args } };
    const persist = input.save ?? config.saveResult ?? false;
    const job = this.options.store.insertJob({ id: randomUUID(), title: config.title, configName: input.configName ?? null, persist });
    this.tail = this.tail.then(() => this.run(job.id, config, persist)).catch(() => undefined);
    return job;
  }

  /** 지금까지 등록된 작업이 모두 끝나길 기다린다(시험·종료용). */
  async idle(): Promise<void> {
    await this.tail;
  }

  /** 휘발 작업의 결과(메모리). 시간이 지났거나 서버가 다시 떴으면 `undefined`. */
  getVolatile(id: string): { full: FullResult; summary: JobSummary } | undefined {
    const held = this.volatile.get(id);
    return held === undefined || held.until <= Date.now() ? undefined : { full: held.full, summary: held.summary };
  }

  /**
   * 지난 결과를 정리한다 — 보존 기간이 지난 저장 결과(결과 파일·받은 파일)와 시간이 지난 휘발 결과(메모리)를 지운다. 지운 작업 수를 돌려준다.
   * 작업 기록은 `purged`로 표시해 남긴다.
   */
  sweep(now: Date = new Date()): number {
    for (const [id, held] of this.volatile) if (held.until <= now.getTime()) this.volatile.delete(id);
    const expired = this.options.store.listExpired(now);
    for (const job of expired) {
      rmSync(join(this.options.dataDir, DATA_LAYOUT.results, `${job.id}.json`), { force: true });
      rmSync(join(this.options.dataDir, DATA_LAYOUT.downloads, job.id), { recursive: true, force: true });
      this.options.store.markPurged(job.id);
    }
    return expired.length;
  }

  private async run(id: string, config: WebCrawlerConfig, persist: boolean): Promise<void> {
    const { store, dataDir, notify } = this.options;
    // 휘발이면 임시 폴더에 받고 끝에 지운다. 저장이면 데이터 폴더 아래 보존 기간 동안 둔다.
    const filesDir = join(dataDir, persist ? DATA_LAYOUT.downloads : DATA_LAYOUT.tmp, id);
    store.markRunning(id);
    try {
      const profileDir = resolveProfileDir(dataDir, config.browserOptions?.userDataDir);
      const capturing = downloadKeys(config).size > 0 ? new CookieCapturingLauncher() : undefined;
      const results = await this.execute({ config, browserOptions: { userDataDir: profileDir }, ...(capturing === undefined ? {} : { launcher: capturing }) });
      const files = await this.download(config, results, filesDir, capturing?.cookies ?? []);
      const full = this.toFull(id, config, results, files);
      const summary = this.summarize(full, persist);
      if (persist) {
        const dir = join(dataDir, DATA_LAYOUT.results);
        mkdirSync(dir, { recursive: true });
        const file = join(dir, `${id}.json`);
        writeFileSync(file, JSON.stringify(full));
        summary.file = file;
        const days = config.resultRetentionDays ?? DEFAULT_RETENTION_DAYS;
        store.finishJob(id, { summary, expiresAt: days === 0 ? null : new Date(Date.now() + days * DAY_MS).toISOString() });
      } else {
        this.volatile.set(id, { full, summary, until: Date.now() + VOLATILE_TTL_MS });
        store.finishJob(id, {});
      }
      await notify({ title: `수집 끝: ${config.title}`, body: `${summary.totalRowCount}행 — 작업 ${id}`, level: 'info' });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log(`수집 실패 ${id}: ${message}`);
      store.finishJob(id, { error: message });
      rmSync(filesDir, { recursive: true, force: true });
      await notify({ title: `수집 실패: ${config.title}`, body: `${message} — 작업 ${id}`, level: 'error' });
    } finally {
      if (!persist) rmSync(filesDir, { recursive: true, force: true });
    }
  }

  private async download(config: WebCrawlerConfig, results: CollectionResult[], dir: string, cookies: ProfileCookie[]): Promise<DownloadedFile[]> {
    if (downloadKeys(config).size === 0) return [];
    return downloadFiles({ config, results, baseUrl: applyArgsToUrl(config.url, config.args), dir, cookies });
  }

  private toFull(id: string, config: WebCrawlerConfig, results: CollectionResult[], files: DownloadedFile[]): FullResult {
    const transformer = new DefaultWebCrawlerResultTransformer();
    return {
      id,
      title: config.title,
      url: config.url,
      finishedAt: new Date().toISOString(),
      files,
      collections: results.map((collection) => {
        const table = transformer.process(collection.extractions) ?? { headers: [], data: [] };
        return { dataKey: collection.dataKey, dataName: collection.dataName, contentType: collection.contentType, headers: table.headers as unknown[], data: table.data as Record<string, unknown>[] };
      }),
    };
  }

  private summarize(full: FullResult, persist: boolean): JobSummary {
    return {
      totalRowCount: full.collections.reduce((sum, c) => sum + c.data.length, 0),
      file: null,
      fileCount: full.files.length,
      filesKept: persist,
      collections: full.collections.map((c) => ({
        dataKey: c.dataKey,
        dataName: c.dataName,
        rowCount: c.data.length,
        headers: c.headers.map((h) => (typeof h === 'string' ? h : String((h as { key?: unknown; name?: unknown }).key ?? (h as { name?: unknown }).name ?? ''))),
        head: c.data.slice(0, SUMMARY_HEAD_ROWS).map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, clip(v)]))),
      })),
    };
  }
}
