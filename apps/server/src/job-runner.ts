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
  isSafeCrawlUrl,
  payloadToCollections,
  PuppeteerBrowserLauncher,
  type BrowserLauncher,
  type BrowserOptions,
  type CollectionResult,
  type ExtractionSpec,
  type LoginKeyProvider,
  type NavigationObservation,
  type WebCrawlerConfig,
} from '@autocast/web-crawler';
import { DATA_LAYOUT, resolveProfileDir } from './data-dir.js';
import { classifyFailure, judgeResults, ShapeMismatchError, type FailureKind } from './failure.js';
import { downloadFiles, downloadKeys, type DownloadedFile, type ProfileCookie } from './file-download.js';
import { HiveChromeLauncher, type HiveChromeTransport } from './hive-chrome.js';
import type { Notifier } from './notify.js';
import type { JobRecord, Store } from './store.js';

/** 요약에 싣는 앞 행 수. 결과 전체는 파일에 있다. */
export const SUMMARY_HEAD_ROWS = 5;
/** 결과를 작게 낼 때의 앞 행 수(계약 — 최대 5행). */
export const HEAD_ROWS = 5;
/** 결과를 작게 낼 때 값 한 칸을 자르는 길이(계약 — 칸당 120자). */
const HEAD_VALUE_MAX = 120;

/** 값 한 칸을 {@link HEAD_VALUE_MAX}자로 자른다. */
export function clipCell(value: unknown): unknown {
  return typeof value === 'string' && value.length > HEAD_VALUE_MAX ? `${value.slice(0, HEAD_VALUE_MAX)}…` : value;
}

/** 요약의 칸 값이 이보다 길면 잘라 싣는다(전체는 파일에 있다). */
const SUMMARY_VALUE_MAX = 200;
/** 저장하되 보존 일수를 안 준 설정의 보존 일수다. 영구는 `resultRetentionDays: 0`으로 따로 준다. */
export const DEFAULT_RETENTION_DAYS = 30;
/** 휘발 결과를 메모리에 두는 시간이다(하이브 동작 계약 v0 값 — 1시간). 지나면 읽을 수 없다. */
export const VOLATILE_TTL_MS = 60 * 60 * 1000;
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
  /** 결과 칸(이름·종류) — 종류는 `text`·`link`·`file`. */
  columns: { name: string; type: 'text' | 'link' | 'file' }[];
  /** 받은 파일 목록(받은 것만). 휘발 수집은 수집이 끝나면 지워 경로가 더는 없다. */
  files: { path: string; bytes: number; column: string }[];
  /** 성공으로 끝난 작업의 품질 점검 — 0행·값 꼴 검사를 통과했다는 뜻이다. */
  quality: { ok: boolean; checks: string[] };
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
export type CrawlExecutor = (options: { config: WebCrawlerConfig; browserOptions: BrowserOptions; launcher?: BrowserLauncher; loginKeys?: LoginKeyProvider; onNavigation?: (observation: NavigationObservation) => void }) => Promise<CollectionResult[]>;

/**
 * 브라우저를 닫기 직전에 그 브라우저가 쥔 쿠키를 모아 두는 launcher다.
 * 🔴 프로필 폴더에서 다시 읽지 않는 이유: 세션 쿠키(만료 없음)는 브라우저를 닫으면 프로필에 남지 않아, 수집 중 받은 로그인으로는 파일을 못 받는다.
 */
export class CookieCapturingLauncher implements BrowserLauncher {
  readonly cookies: ProfileCookie[] = [];

  constructor(private readonly inner: BrowserLauncher = new PuppeteerBrowserLauncher()) {}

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
  /** 로그인 화면을 알아챘을 때 키를 내주는 쪽(하이브 키 관리). 없으면 로그인을 풀지 않는다. */
  loginKeys?: LoginKeyProvider;
  /** 수집 설정의 `worker`가 있을 때 그 PC의 Chrome을 빌리는 쪽(하이브 앱 API). 없으면 `worker`가 있는 수집은 실패한다. */
  chrome?: HiveChromeTransport;
  /** 시험에서 바꿔 끼운다. 기본은 `executeWebCrawler`. */
  execute?: CrawlExecutor;
  /** 동시에 도는 수집 수 상한. 기본 {@link DEFAULT_MAX_PARALLEL}. */
  maxParallel?: number;
  log?: (message: string) => void;
}

/**
 * 동시에 도는 수집 수의 기본 상한이다. Chrome 하나가 메모리 300~500MB를 쓰므로 일반 PC에서 부담 없는 3으로 둔다 — 설정(`CRAWLER_MAX_PARALLEL`)으로 바꾼다.
 * 같은 프로필 이름의 수집은 이 상한과 상관없이 언제나 차례로 돈다(프로필 폴더를 Chrome 둘이 못 쓴다).
 */
export const DEFAULT_MAX_PARALLEL = 3;

/** 동시 실행 수를 막는 간단한 세마포어다. */
class Semaphore {
  private active = 0;
  private readonly waiters: (() => void)[] = [];
  constructor(private readonly limit: number) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((resolve) => this.waiters.push(resolve));
    else this.active += 1;
    try {
      return await work();
    } finally {
      const next = this.waiters.shift();
      if (next === undefined) this.active -= 1;
      else next();
    }
  }
}

/** 같은 로그인 프로필을 가리키는 이름이다. 프로필을 정하지 않은(임시) 설정은 `null`. */
function profileName(config: WebCrawlerConfig): string | null {
  const requested = config.browserOptions?.userDataDir;
  return requested ? resolveProfileDir('', requested) : null;
}

function clip(value: unknown): unknown {
  return typeof value === 'string' && value.length > SUMMARY_VALUE_MAX ? `${value.slice(0, SUMMARY_VALUE_MAX)}…` : value;
}

/**
 * 수집을 **언제나 작업으로** 돈다 — 60초를 넘길 수 있어 호출자는 작업 id만 받고, 끝·실패는 알림(`notify`)으로 알린다.
 * 🔴 **프로필 단위로 돈다** — 같은 이름의 로그인 프로필(`browserOptions.userDataDir`)을 쓰는 작업은 차례로, 프로필 이름이 다르거나 없는(임시 프로필) 작업은 겹쳐 돈다.
 * 겹쳐 도는 수는 `maxParallel`(기본 {@link DEFAULT_MAX_PARALLEL})까지다.
 *
 * 🔴 **기본은 휘발이다.** 결과는 메모리에 {@link VOLATILE_TTL_MS}만 두고 DB·파일에 쓰지 않으며, 받은 파일은 임시 폴더에 받아 수집이 끝나면 지운다.
 * 호출 인자 `save`나 설정 `saveResult`를 켜면 결과 파일·받은 파일을 데이터 폴더에 남기고 `resultRetentionDays`(0=영구, 생략={@link DEFAULT_RETENTION_DAYS}일)를 따른다.
 */
export class JobRunner {
  /** 프로필 이름 → 그 프로필의 마지막 작업. 같은 프로필의 다음 작업은 이것이 끝난 뒤에 돈다. */
  private readonly chains = new Map<string, Promise<void>>();
  private readonly pending = new Set<Promise<void>>();
  private readonly semaphore: Semaphore;
  private readonly execute: CrawlExecutor;
  private readonly log: (message: string) => void;
  private readonly cancelled = new Set<string>();
  private readonly volatile = new Map<string, { full: FullResult; summary: JobSummary; until: number }>();

  constructor(private readonly options: JobRunnerOptions) {
    this.semaphore = new Semaphore(Math.max(1, options.maxParallel ?? DEFAULT_MAX_PARALLEL));
    // 🔴 설정은 AI 세션이 쓰므로 요청마다 주소를 본다(리다이렉트·하위 요청 포함) — 공개 주소는 그대로 지나고 사설·로컬은 `AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK`가 있어야 열린다.
    this.execute = options.execute ?? ((o) => executeWebCrawler({ ...o, requestGuard: (url) => isSafeCrawlUrl(url) }));
    this.log = options.log ?? ((m) => console.error(m));
    // 지난 실행이 비정상으로 끝나 남긴 임시 파일을 치운다.
    rmSync(join(options.dataDir, DATA_LAYOUT.tmp), { recursive: true, force: true });
  }

  /** 작업을 등록하고 id를 바로 돌려준다. 수집은 뒤에서 돈다. */
  submit(input: { config: WebCrawlerConfig; args?: Record<string, unknown>; configName?: string; save?: boolean; retentionDays?: number; maxPages?: number }): JobRecord {
    const config: WebCrawlerConfig = {
      ...input.config,
      args: { ...input.config.args, ...input.args },
      ...(input.retentionDays === undefined ? {} : { resultRetentionDays: input.retentionDays }),
      // 쪽 수 상한 — 페이지네이션이 있는 수집마다 한도를 이 값 이하로 줄인다.
      ...(input.maxPages === undefined
        ? {}
        : {
            collectionConfigs: input.config.collectionConfigs.map((c) =>
              c.paginationSpec === undefined ? c : { ...c, paginationSpec: { ...c.paginationSpec, limit: Math.min(c.paginationSpec.limit ?? input.maxPages!, input.maxPages!) } },
            ),
          }),
    };
    const persist = input.save ?? config.saveResult ?? false;
    const job = this.options.store.insertJob({ id: randomUUID(), title: config.title, configName: input.configName ?? null, persist });
    const profile = profileName(config);
    // 같은 프로필의 앞 작업이 끝나길 먼저 기다리고, 그다음 동시 실행 자리를 얻는다 — 기다리는 작업이 자리를 쥐지 않게.
    const previous = profile === null ? Promise.resolve() : (this.chains.get(profile) ?? Promise.resolve());
    const task: Promise<void> = previous.then(() => this.semaphore.run(() => this.run(job.id, config, persist))).catch(() => undefined);
    if (profile !== null) {
      this.chains.set(profile, task);
      void task.then(() => this.chains.get(profile) === task && this.chains.delete(profile));
    }
    this.pending.add(task);
    void task.then(() => this.pending.delete(task));
    return job;
  }

  /**
   * 아직 끝나지 않은 작업을 취소한다 — 기다리는 작업은 돌지 않고, 도는 작업은 결과를 버린다(브라우저는 그 수집이 끝나야 닫힌다).
   * 취소했으면 `true`, 이미 끝났거나 없으면 `false`.
   */
  cancel(id: string): boolean {
    if (!this.options.store.cancelJob(id)) return false;
    this.cancelled.add(id);
    return true;
  }

  /**
   * 프로필을 통째로 쥔다(로그인 프로필 세션용) — 수집 큐와 같은 잠금이다. 그 프로필의 수집이 있거나 이미 쥐어져 있으면 `undefined`,
   * 쥐었으면 놓는 함수를 돌려준다. 쥐고 있는 동안 그 프로필의 수집은 놓을 때까지 기다린다.
   */
  acquireProfile(profile: string): (() => void) | undefined {
    const key = resolveProfileDir('', profile);
    if (this.chains.has(key)) return undefined;
    let open!: () => void;
    const held = new Promise<void>((resolve) => (open = resolve));
    this.chains.set(key, held);
    return () => {
      open();
      if (this.chains.get(key) === held) this.chains.delete(key);
    };
  }

  /** 지금까지 등록된 작업이 모두 끝나길 기다린다(시험·종료용). */
  async idle(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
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
    const { store, dataDir } = this.options;
    if (this.cancelled.has(id)) return;
    // 휘발이면 임시 폴더에 받고 끝에 지운다. 저장이면 데이터 폴더 아래 보존 기간 동안 둔다.
    const filesDir = join(dataDir, persist ? DATA_LAYOUT.downloads : DATA_LAYOUT.tmp, id);
    store.markRunning(id);
    const observations: NavigationObservation[] = [];
    try {
      // 프로필 이름이 있으면 데이터 폴더 아래 그 프로필을, 없으면 프로필을 정하지 않아 빈 임시 프로필로 뜬다(다른 수집과 겹쳐 돌 수 있다).
      const requested = config.browserOptions?.userDataDir;
      // 🔴 `worker`가 있으면 Chrome은 그 PC에서 돈다 — 프로필 폴더는 그 PC 경로라 이쪽에서 만들지 않는다(하이브가 띄울 때 정한다).
      const remote = this.remoteLauncher(config);
      const browserOptions: BrowserOptions = remote !== undefined || profileName(config) === null ? {} : { userDataDir: resolveProfileDir(dataDir, requested) };
      const capturing = downloadKeys(config).size > 0 ? new CookieCapturingLauncher(remote) : undefined;
      const launcher = capturing ?? remote;
      const results = await this.execute({ config, browserOptions, ...(this.options.loginKeys === undefined ? {} : { loginKeys: this.options.loginKeys }), onNavigation: (o) => observations.push(o), ...(launcher === undefined ? {} : { launcher }) });
      if (this.cancelled.has(id)) return;
      this.judge(config, results);
      const files = await this.download(config, results, filesDir, capturing?.cookies ?? []);
      if (this.cancelled.has(id)) return;
      await this.complete(id, config, persist, results, files);
    } catch (error) {
      if (this.cancelled.has(id)) return;
      await this.fail(id, config, error, observations);
      rmSync(filesDir, { recursive: true, force: true });
    } finally {
      if (!persist) rmSync(filesDir, { recursive: true, force: true });
    }
  }

  /** 설정이 PC를 골랐으면 그 PC의 Chrome을 빌려 붙는 launcher를, 아니면 undefined(지금 길 그대로)를 돌려준다. */
  private remoteLauncher(config: WebCrawlerConfig): BrowserLauncher | undefined {
    if (config.worker === undefined) return undefined;
    if (this.options.chrome === undefined) throw new Error(`워커 ${config.worker}의 Chrome을 빌릴 하이브 앱 API가 없다(HIVE_APP_API) — 하이브 앱으로 띄워야 PC를 고를 수 있다`);
    return new HiveChromeLauncher(this.options.chrome, config.worker, undefined, profileName(config) !== null);
  }

  /**
   * 🔴 0행이거나 값 꼴이 견본과 어긋난 수집은 성공이 아니다 — {@link ShapeMismatchError}로 실패시킨다.
   * 값 꼴 검사는 기본 켬이고 설정 `shapeCheck: false`로 끈다(0행은 끌 수 없다).
   */
  private judge(config: WebCrawlerConfig, results: CollectionResult[]): void {
    const problems = judgeResults(results, config.collectionConfigs, config.shapeCheck ?? true);
    if (problems.length > 0) throw new ShapeMismatchError(problems);
  }

  /** 끝난 수집의 결과를 만들어 남기거나(저장) 메모리에 두고(휘발) 알린다. */
  private async complete(id: string, config: WebCrawlerConfig, persist: boolean, results: CollectionResult[], files: DownloadedFile[]): Promise<void> {
    const { store, dataDir } = this.options;
    const full = this.toFull(id, config, results, files);
    const summary = this.summarize(full, persist, config);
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
    await this.options.notify({ title: `수집 끝: ${config.title}`, body: `${summary.totalRowCount}행 — 작업 ${id}`, level: 'info' });
  }

  /** 실패를 까닭과 함께 남기고 알린다. */
  private async fail(id: string, config: WebCrawlerConfig, error: unknown, observations: readonly NavigationObservation[] = []): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    const kind: FailureKind = classifyFailure(error, observations);
    this.log(`수집 실패 ${id} [${kind}]: ${message}`);
    this.options.store.finishJob(id, { error: message, failureKind: kind });
    await this.options.notify({ title: `수집 실패(${kind}): ${config.title}`, body: `${message} — 작업 ${id}`, level: 'error' });
  }

  /** 사람 브라우저 길에서 스크립트를 내줄 때 작업을 하나 열어 둔다(대기). 제출({@link ingest})이 오면 그 작업이 끝난다. */
  openExtraction(input: { config: WebCrawlerConfig; configName: string }): JobRecord {
    return this.options.store.insertJob({ id: randomUUID(), title: input.config.title, configName: input.configName, persist: false });
  }

  /**
   * 🔴 사람 브라우저 길 — 사람 브라우저에서 추출 스크립트로 모은 JSON(`payload`)을 받아 서버 수집과 **같은 꼴 검사·다듬기·결과 만들기**를 태운다.
   * 브라우저를 띄우지 않으므로 바로 끝나고(done·failed) 작업 기록을 돌려준다. 휘발만 — 결과를 남기지 않는다. 0행·꼴 어긋남은 서버 수집처럼 실패다.
   */
  async ingest(input: { jobId: string; config: WebCrawlerConfig; payload: unknown }): Promise<JobRecord> {
    const { config, jobId } = input;
    // 모양이 틀린 JSON은 작업을 끝내기 전에 던진다(호출자가 입력 오류로 읽고 다시 제출할 수 있다).
    const results = payloadToCollections(config, input.payload);
    this.options.store.markRunning(jobId);
    try {
      this.judge(config, results);
      await this.complete(jobId, config, false, results, []);
    } catch (error) {
      await this.fail(jobId, config, error);
    }
    return this.options.store.getJob(jobId)!;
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

  private summarize(full: FullResult, persist: boolean, config: WebCrawlerConfig): JobSummary {
    const linkKeys = new Set<string>();
    const fileKeys = downloadKeys(config);
    const walk = (specs: ExtractionSpec[] | undefined): void => {
      for (const spec of specs ?? []) {
        if (spec.contentType === 'LINK') linkKeys.add(spec.dataKey);
        walk(spec.extractionSpecs);
      }
    };
    const hasShapes = config.collectionConfigs.some((c) => c.valueShapes !== undefined);
    for (const c of config.collectionConfigs) walk(c.extractionSpecs);
    const columnNames = [...new Set(full.collections.flatMap((c) => c.headers.map((h) => (typeof h === 'string' ? h : String((h as { key?: unknown; name?: unknown }).key ?? (h as { name?: unknown }).name ?? '')))))];
    return {
      columns: columnNames.map((name) => ({ name, type: fileKeys.has(name) ? ('file' as const) : linkKeys.has(name) ? ('link' as const) : ('text' as const) })),
      files: full.files.filter((f) => f.localPath !== '').map((f) => ({ path: f.localPath, bytes: f.bytes, column: f.column ?? '' })),
      quality: { ok: true, checks: ['rows>0', ...(hasShapes && (config.shapeCheck ?? true) ? ['value_shapes'] : [])] },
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
