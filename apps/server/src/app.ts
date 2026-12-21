/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ChromeNotFoundError, SecretError, setDefaultSecretResolver, type SecretResolver } from '@autocast/browser';
import { applyArgsToUrl, buildExtractionScript, HumanBrowserPayloadError, inferValueShapesFromTable, isSafeCrawlUrl, previewWebCrawler, webCrawlerConfigRequestSchema, type CollectionResult, type LoginKeyProvider, type NavigationObservation, type WebCrawlerConfig } from '@autocast/web-crawler';
import { applyDataDirEnv, DATA_LAYOUT, resolveDataDir, resolveProfileDir } from './data-dir.js';
import { clipCell, DEFAULT_MAX_PARALLEL, HEAD_ROWS, JobRunner, type CrawlExecutor, type FullResult, type JobSummary } from './job-runner.js';
import { findConfigs, type ConfigMatch } from './config-find.js';
import { CrawlFailure, InputError } from './errors.js';
import { classifyFailure, FAILURE_HINTS, judgeResults, ShapeMismatchError } from './failure.js';
import { ProfileSessions, type ProfileAct } from './profile-sessions.js';
import type { BrowserLauncher } from '@autocast/browser';
import { createHiveKeysTransport, HiveLoginKeys } from './hive-keys.js';
import { createHiveChromeTransport, type HiveChromeTransport, type HiveWorker } from './hive-chrome.js';
import { createNotifier, type Notifier } from './notify.js';
import { Store, type JobRecord } from './store.js';

export { InputError };

/** 시크릿 이름의 접두어다. 설정(매크로)이 `process.env` 아무 변수나 읽어 가지 못하게 이 접두어가 붙은 것만 준다. */
export const SECRET_ENV_PREFIX = 'CRAWLER_SECRET_';

/** `CRAWLER_SECRET_` 접두어 환경 변수만 내주는 시크릿 해석기다. 접두어가 없는 이름은 거절한다. */
export class PrefixedEnvSecretResolver implements SecretResolver {
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  async resolve(name: string): Promise<string> {
    if (!name.startsWith(SECRET_ENV_PREFIX)) throw new SecretError('SECRET_NOT_ALLOWED', `시크릿 ${name}은(는) 이 자리에서 쓸 수 없습니다(이름은 ${SECRET_ENV_PREFIX}로 시작해야 한다).`);
    const value = this.env[name];
    if (!value) throw new SecretError('SECRET_MISSING', `시크릿 ${name}이(가) 없습니다.`);
    return value;
  }
}

/** 폴더 크기(바이트). 읽을 수 없는 것은 건너뛴다. */
function dirSize(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    try {
      total += entry.isDirectory() ? dirSize(path) : entry.isFile() ? statSync(path).size : 0;
    } catch {
      // 사라졌거나 읽을 수 없다.
    }
  }
  return total;
}

/** `CRAWLER_MAX_PARALLEL` 값을 읽는다 — 양의 정수만 받고 아니면 기본값이다. */
function parseMaxParallel(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_MAX_PARALLEL;
}

/** 설정이 안 적으면 쓰는 값 — 수집기는 둘 다 없어도 돈다. 설정이 짧아지도록 파싱 전에 채운다(`config_schema`도 필수로 적지 않는다). */
export const CONFIG_DEFAULTS = { timeout: 30000, maxConcurrency: 1 } as const;

/** 설정 본문이 객체이면 {@link CONFIG_DEFAULTS}를 채운 사본을 낸다. 객체가 아니면 그대로(스키마가 거절한다). */
function withDefaults(config: unknown): unknown {
  return typeof config === 'object' && config !== null && !Array.isArray(config) ? { ...CONFIG_DEFAULTS, ...(config as object) } : config;
}

/** 시험 수집 결과다 — 행 수 + 앞 몇 행만 낸다(시험은 저장하지 않으므로 전 행·파일 경로는 없다). */
export interface TryResult {
  title: string;
  url: string;
  elapsedMs: number;
  rows_total: number;
  collections: { dataKey: string; dataName: string; rowCount: number; headers: unknown[]; head: Record<string, unknown>[] }[];
  suggestedValueShapes: Record<string, ReturnType<typeof inferValueShapesFromTable>>;
}

/** 화면의 설정 목록 한 줄이다. */
export interface UiConfigRow {
  name: string;
  title: string;
  url: string;
  updatedAt: string;
  lastRunAt: string | null;
  lastOkAt: string | null;
  rowCount: number | null;
  lastFailure: { kind: string; message: string; hint: string } | null;
  running: boolean;
}

/** 작업 상태 응답이다 — 요약은 JSON으로 풀어 싣는다. */
export interface JobView {
  id: string;
  state: JobRecord['state'];
  title: string;
  configName: string | null;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
  /** 실패의 까닭 — `blocked`·`captcha`·`login-required`·`structure-changed`·`timeout`·`error`. 실패가 아니면 `null`. */
  failureKind: string | null;
  summary: JobSummary | null;
  /** 결과를 남기는 작업인가. `false`면 휘발 — 결과는 메모리에 잠깐만 있다. */
  persisted: boolean;
  expiresAt: string | null;
  /** 보존 기간이 지나 결과·파일을 지운 작업이다. */
  purged: boolean;
  /** 끝났는데 결과를 읽을 수 없는 까닭(휘발 시간이 지남·보존 기간이 지남). 읽을 수 있거나 아직 안 끝났으면 `null`. */
  resultGone: string | null;
}

function toView(job: JobRecord, volatile?: { summary: JobSummary }): JobView {
  const summary = job.summary === null ? (volatile?.summary ?? null) : (JSON.parse(job.summary) as JobSummary);
  const { persist, ...rest } = job;
  let resultGone: string | null = null;
  if (job.state === 'done' && summary === null) resultGone = job.purged ? '보존 기간이 지나 지웠다' : '휘발 결과의 보관 시간(1시간)이 지났다(저장하려면 collect_save를 쓴다)';
  return { ...rest, persisted: persist, summary, resultGone };
}

export interface AppOptions {
  env?: NodeJS.ProcessEnv;
  dataDir?: string;
  notify?: Notifier;
  execute?: CrawlExecutor;
  /** 로그인 키 공급자. 기본은 하이브 키 관리(`HIVE_APP_API`)에서 읽는 {@link HiveLoginKeys}(시험이 바꿔 끼운다). */
  loginKeys?: LoginKeyProvider;
  /** 다른 PC의 Chrome을 빌리는 쪽. 기본은 하이브 앱 API(`HIVE_APP_API`)의 `chrome.borrow`(시험이 바꿔 끼운다). */
  chrome?: HiveChromeTransport;
  /** 동시에 도는 수집 수 상한. 기본은 환경 변수 `CRAWLER_MAX_PARALLEL`, 없으면 3. */
  maxParallel?: number;
  /** 로그인 프로필 세션이 브라우저를 띄우는 방법. 기본은 Puppeteer(시험에서 바꿔 끼운다). */
  launcher?: BrowserLauncher;
  /** 프로필 세션이 안 쓰이면 스스로 닫는 시간(밀리초). 기본은 환경 변수 `CRAWLER_PROFILE_IDLE_MINUTES`, 없으면 10분. */
  profileIdleMs?: number;
  /** 프로필 세션의 요청마다 주소를 거르는 판정. 기본은 `isSafeCrawlUrl`(시험이 바꿔 끼운다). */
  profileIsSafe?: (url: string) => Promise<boolean>;
  log?: (message: string) => void;
}

/** HTTP와 MCP가 함께 쓰는 서비스 계층이다. */
export class App {
  readonly dataDir: string;
  readonly store: Store;
  readonly runner: JobRunner;
  readonly profiles: ProfileSessions;
  private readonly loginKeys: LoginKeyProvider;
  private readonly chrome: HiveChromeTransport | undefined;

  constructor(options: AppOptions = {}) {
    const env = options.env ?? process.env;
    this.dataDir = options.dataDir ?? resolveDataDir(env);
    applyDataDirEnv(env, this.dataDir);
    this.store = new Store(join(this.dataDir, DATA_LAYOUT.db));
    this.loginKeys = options.loginKeys ?? new HiveLoginKeys(this.dataDir, createHiveKeysTransport(env, options.log));
    const chrome = options.chrome ?? createHiveChromeTransport(env, options.log);
    this.chrome = chrome;
    this.runner = new JobRunner({
      store: this.store,
      dataDir: this.dataDir,
      notify: options.notify ?? createNotifier(env, options.log),
      loginKeys: this.loginKeys,
      ...(chrome === undefined ? {} : { chrome }),
      ...(options.execute === undefined ? {} : { execute: options.execute }),
      maxParallel: options.maxParallel ?? parseMaxParallel(env.CRAWLER_MAX_PARALLEL),
      ...(options.log === undefined ? {} : { log: options.log }),
    });
    const resolver = new PrefixedEnvSecretResolver(env);
    setDefaultSecretResolver(resolver);
    this.profiles = new ProfileSessions({
      dataDir: this.dataDir,
      resolver,
      env,
      acquireProfile: (profile) => this.runner.acquireProfile(profile),
      ...(options.launcher === undefined ? {} : { launcher: options.launcher }),
      ...(options.profileIdleMs === undefined ? {} : { idleMs: options.profileIdleMs }),
      ...(options.profileIsSafe === undefined ? {} : { isSafe: options.profileIsSafe }),
      ...(options.log === undefined ? {} : { log: options.log }),
    });
  }

  /** 설정을 검사해 이름으로 저장한다. 모양이 틀리면 {@link InputError}. */
  saveConfig(name: string, config: unknown): number {
    if (!/^[\w.-]{1,64}$/.test(name)) throw new InputError('설정 이름은 영문·숫자·_.- 1~64자여야 한다');
    const parsed = webCrawlerConfigRequestSchema.safeParse(withDefaults(config));
    if (!parsed.success) throw new InputError(`설정이 맞지 않다: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    return this.store.saveConfig(name, parsed.data);
  }

  private parse(config: unknown): WebCrawlerConfig {
    const parsed = webCrawlerConfigRequestSchema.safeParse(withDefaults(config));
    if (!parsed.success) throw new InputError(`설정이 맞지 않다: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    return parsed.data as WebCrawlerConfig;
  }

  /**
   * 🔴 저장된 설정으로 수집한다(`crawl_saved`) — 설정 이름 + 주소 인자(`args`)·검색어(`query`, 주소 템플릿의 `${query}`)로 작업을 낸다. 작업 id를 바로 돌려준다.
   * 기본은 결과를 남기지 않는다(휘발). `save`를 켜거나 설정의 `saveResult`가 켜져 있으면 남기고 `resultRetentionDays`를 따른다.
   */
  startSaved(input: { configName: string; args?: Record<string, unknown>; query?: string; save?: boolean; retentionDays?: number; maxPages?: number }): JobView {
    const stored = this.store.getConfig(input.configName);
    if (stored === undefined) throw new InputError(`저장된 설정이 없다: ${input.configName}`, 'not_found');
    const args = { ...input.args, ...(input.query === undefined ? {} : { query: input.query }) };
    return toView(
      this.runner.submit({
        config: this.parse(stored),
        args,
        configName: input.configName,
        ...(input.save === undefined ? {} : { save: input.save }),
        ...(input.retentionDays === undefined ? {} : { retentionDays: input.retentionDays }),
        ...(input.maxPages === undefined ? {} : { maxPages: input.maxPages }),
      }),
    );
  }

  /**
   * 🔴 일회용 수집 — 저장하지 않은 설정 본문(`config`)으로 정식 수집을 한 번 돈다. 작업 경로·상한·결과 휘발은 {@link startSaved}와 같고 설정 저장소에는 아무것도 남기지 않는다.
   * 상한이 걸리는 시험 수집({@link tryCrawl})과 다르다. 본문 검증은 시험·저장과 같다. 설정의 `saveResult`가 켜져 있어도 남기지 않는다(남기려면 저장해 `collect_save`).
   */
  startOneOff(input: { config: unknown; args?: Record<string, unknown>; query?: string; maxPages?: number }): JobView {
    const args = { ...input.args, ...(input.query === undefined ? {} : { query: input.query }) };
    return toView(
      this.runner.submit({
        config: this.parse(input.config),
        args,
        save: false,
        ...(input.maxPages === undefined ? {} : { maxPages: input.maxPages }),
      }),
    );
  }

  /**
   * 🔴 저장 전 시험 수집(`crawl_try`) — 설정 본문으로 지금 돌려 결과를 바로 돌려준다. 아무것도 저장하지 않고 상한이 걸린다(첫 몇 쪽·50행·60초).
   * 저장된 설정으로 수집하는 {@link startSaved}와 다른 동작이다.
   * 🔴 수집 작업과 **같은 성공 판정**({@link judgeResults})을 태운다 — 0행·칸 전부 빔·값 꼴·`quality`를 어기면 {@link CrawlFailure}(`structure_changed`)다.
   * 결과는 작게 낸다 — 행 수 + 앞 {@link HEAD_ROWS}행(칸당 120자).
   */
  async tryCrawl(input: { config: unknown; args?: Record<string, unknown> }): Promise<TryResult> {
    const config = this.parse(input.config);
    let raw: CollectionResult[] = [];
    let preview;
    try {
      preview = await previewWebCrawler({
        config,
        ...(input.args === undefined ? {} : { args: input.args }),
        browserOptions: { userDataDir: resolveProfileDir(this.dataDir, 'try') },
        requestGuard: (url) => isSafeCrawlUrl(url),
        loginKeys: this.loginKeys,
        onCollections: (collections) => (raw = collections),
      });
    } catch (error) {
      throw new CrawlFailure(error instanceof Error ? error.message : String(error), classifyFailure(error), error instanceof ChromeNotFoundError ? error.hint : undefined);
    }
    const problems = judgeResults(raw, config.collectionConfigs, config.shapeCheck ?? true);
    if (problems.length > 0) {
      const observations: NavigationObservation[] = preview.collections.flatMap((c) => (c.requestedUrl === undefined || c.finalUrl === undefined ? [] : [{ dataKey: c.dataKey, requestedUrl: c.requestedUrl, finalUrl: c.finalUrl, statusCode: c.statusCode ?? null, ...(c.pageText === undefined ? {} : { pageText: c.pageText }) }]));
      const error = new ShapeMismatchError(problems);
      throw new CrawlFailure(error.message, classifyFailure(error, observations));
    }
    return {
      title: preview.title,
      url: preview.url,
      elapsedMs: preview.elapsedMs,
      rows_total: preview.totalRowCount,
      collections: preview.collections.map((c) => ({
        dataKey: c.dataKey,
        dataName: c.dataName,
        rowCount: c.rowCount,
        headers: c.headers as unknown[],
        head: c.data.slice(0, HEAD_ROWS).map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, clipCell(v)]))),
      })),
      // 견본 행에서 뽑은 값 꼴 — 설정의 collectionConfigs[].valueShapes에 넣어 저장하면 수집마다 대조한다.
      suggestedValueShapes: Object.fromEntries(preview.collections.map((c) => [c.dataKey, inferValueShapesFromTable(c.data)])),
    };
  }

  /**
   * 🔴 사람 브라우저 길 1(`extract_script`) — 저장된 설정의 선택자로, 페이지 안에서 한 번 돌리면 행 전부를 JSON 글로 내는 읽기 전용 스크립트를 만든다.
   * 작업(`job_id`)을 하나 열어 둔다 — 사람 브라우저가 그 페이지에서 script를 평가한 결과를 {@link submitExtraction}에 이 `job_id`로 돌려보낸다.
   */
  extractScript(input: { configId: string; args?: Record<string, unknown> }): { job_id: string; url: string; script: string; expect: { collections: { dataKey: string; columns: string[]; valueShapes: boolean }[]; humanBrowser: boolean; note: string } } {
    const config = this.configFor(input.configId);
    const job = this.runner.openExtraction({ config, configName: input.configId });
    return {
      job_id: job.id,
      url: applyArgsToUrl(config.url, { ...config.args, ...input.args }),
      script: buildExtractionScript(config),
      expect: {
        collections: config.collectionConfigs.map((c) => ({ dataKey: c.dataKey, columns: c.extractionSpecs.map((spec) => spec.dataKey), valueShapes: c.valueShapes !== undefined })),
        humanBrowser: config.humanBrowser === true,
        note: '스크립트는 JSON 글을 돌려준다 — 그 글(또는 파싱한 객체)을 submit_extraction의 rows로 넘긴다. 매크로·페이지네이션은 돌지 않는다.',
      },
    };
  }

  /**
   * 🔴 사람 브라우저 길 2(`submit_extraction`) — 추출 스크립트가 낸 JSON(`rows`)을 받아 서버 수집과 같은 값 꼴 검사·다듬기를 태운다. 휘발만(결과를 남기지 않는다).
   * 0행·값 꼴 어긋남은 실패(`structure_changed`)다. 끝난 작업을 돌려준다(done·failed).
   */
  async submitExtraction(input: { jobId: string; rows: unknown }): Promise<JobView> {
    const job = this.store.getJob(input.jobId);
    if (job === undefined) throw new InputError(`작업이 없다: ${input.jobId}`, 'not_found');
    if (job.state !== 'queued' || job.configName === null) throw new InputError('이미 제출했거나 끝난 작업이다', 'not_found', 'extract_script로 새 작업을 받아 다시 제출한다');
    let payload = input.rows;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload) as unknown;
      } catch {
        throw new InputError('추출 JSON을 읽을 수 없다(JSON 글이 아니다)', 'invalid_config', '스크립트가 돌려준 글을 그대로 rows에 넣는다');
      }
    }
    if (Array.isArray(payload)) {
      // 수집이 하나뿐이면 행 목록만 와도 받는다.
      const config = this.configFor(job.configName);
      if (config.collectionConfigs.length === 1) payload = { collections: { [config.collectionConfigs[0]!.dataKey]: payload } };
    }
    try {
      const done = await this.runner.ingest({ jobId: job.id, config: this.configFor(job.configName), payload });
      return toView(done, this.runner.getVolatile(done.id));
    } catch (error) {
      if (error instanceof HumanBrowserPayloadError) throw new InputError(error.message, 'invalid_config', '스크립트가 돌려준 {"collections":{…}} 꼴을 그대로 넘긴다');
      throw error;
    }
  }

  /** 로그인 프로필 브라우저를 연다. 수집이 그 프로필을 쓰는 중이면 `app_busy`. */
  profileOpen(input: { profile: string; url?: string; headed?: boolean }): ReturnType<ProfileSessions['open']> {
    return this.profiles.open(input);
  }

  /** 열린 프로필 세션에서 한 동작을 한다(click·type·key·goto·read). */
  profileAct(sessionId: string, act: ProfileAct): ReturnType<ProfileSessions['act']> {
    return this.profiles.act(sessionId, act);
  }

  /** 프로필 세션을 닫는다 — 닫아야 로그인이 프로필에 남고 그 프로필의 수집이 이어진다. */
  profileClose(sessionId: string): ReturnType<ProfileSessions['close']> {
    return this.profiles.close(sessionId);
  }

  /** 데이터 폴더 아래 프로필의 이름과 크기(MB)만 낸다 — 내용은 보이지 않는다. */
  listProfiles(): { profile: string; size_mb: number }[] {
    const root = join(this.dataDir, DATA_LAYOUT.profiles);
    if (!existsSync(root)) return [];
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => ({ profile: entry.name, size_mb: Math.round((dirSize(join(root, entry.name)) / 1024 / 1024) * 10) / 10 }))
      .sort((a, b) => a.profile.localeCompare(b.profile));
  }

  /** 저장된 설정(이름 = `config_id`)을 읽어 검사한다. */
  private configFor(configName: string): WebCrawlerConfig {
    const stored = this.store.getConfig(configName);
    if (stored === undefined) throw new InputError(`저장된 설정이 없다: ${configName}`, 'not_found', 'find_config나 config_get으로 이름을 찾는다');
    return this.parse(stored);
  }

  /** 주소·호스트·낱말로 맞는 저장 설정을 찾는다. 모델을 부르지 않는다. 없으면 빈 목록. */
  findConfigs(query: { url?: string; host?: string; word?: string; terms?: string[] }): ConfigMatch[] {
    const { terms, ...rest } = query;
    const all = this.store.listConfigs();
    if (terms === undefined || terms.length === 0) return findConfigs(all, rest);
    // 낱말이 여럿이면 낱말마다 찾아 설정별로 가장 높은 점수를 남긴다.
    const best = new Map<string, ConfigMatch>();
    for (const term of [...(rest.word === undefined ? [] : [rest.word]), ...terms])
      for (const match of findConfigs(all, { ...rest, word: term })) if ((best.get(match.name)?.score ?? 0) < match.score) best.set(match.name, match);
    return [...best.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }

  /** 저장된 설정 본문(이름 = `config_id`). 없으면 {@link InputError}. */
  getConfigBody(configId: string): unknown {
    const stored = this.store.getConfig(configId);
    if (stored === undefined) throw new InputError(`저장된 설정이 없다: ${configId}`, 'not_found', 'find_config로 이름을 찾는다');
    return stored;
  }

  /** 끝나지 않은 작업을 취소한다. 작업이 없으면 {@link InputError}, 이미 끝났으면 `false`. */
  cancelJob(id: string): boolean {
    if (this.store.getJob(id) === undefined) throw new InputError(`작업이 없다: ${id}`, 'not_found');
    return this.runner.cancel(id);
  }

  /** 끝난 작업의 결과 전체. 남긴 작업은 파일에서, 휘발 작업은 메모리에서 읽는다. 읽을 수 없으면 `undefined`. */
  readFullResult(id: string): FullResult | undefined {
    const job = this.store.getJob(id);
    if (job === undefined) return undefined;
    if (job.persist) {
      const summary = job.summary === null ? null : (JSON.parse(job.summary) as JobSummary);
      return summary?.file ? (JSON.parse(readFileSync(summary.file, 'utf8')) as FullResult) : undefined;
    }
    return this.runner.getVolatile(id)?.full;
  }

  /** 지난 결과를 정리한다(보존 기간·휘발 시간). 지운 작업 수. */
  sweep(now?: Date): number {
    return this.runner.sweep(now);
  }

  getJob(id: string): JobView | undefined {
    const job = this.store.getJob(id);
    return job === undefined ? undefined : toView(job, this.runner.getVolatile(id));
  }

  listJobs(): JobView[] {
    return this.store.listJobs().map((job) => toView(job, this.runner.getVolatile(job.id)));
  }

  /** 화면의 설정 목록 — 이름·대상 주소·마지막 수집 시각·행 수·마지막 실패 까닭. */
  uiOverview(): UiConfigRow[] {
    return this.store.listConfigs().map((c) => {
      const jobs = this.store.listJobsFor(c.name, 10).map((j) => toView(j, this.runner.getVolatile(j.id)));
      const finished = jobs.find((j) => j.state === 'done' || j.state === 'failed');
      const ok = jobs.find((j) => j.state === 'done');
      return {
        ...c,
        lastRunAt: finished?.finishedAt ?? null,
        lastOkAt: this.store.lastOkAt(c.name),
        rowCount: ok?.summary?.totalRowCount ?? null,
        lastFailure: finished?.state === 'failed' ? { kind: finished.failureKind ?? 'error', message: finished.error ?? '', hint: FAILURE_HINTS[finished.failureKind ?? ''] ?? '' } : null,
        running: jobs.some((j) => j.state === 'queued' || j.state === 'running'),
      };
    });
  }

  /** 「수집 PC」 선택칸의 재료. 하이브가 없거나 옛 하이브라 목록을 못 받으면 undefined — 화면이 입력칸으로 물러난다. */
  async listWorkers(): Promise<HiveWorker[] | undefined> {
    if (this.chrome?.listWorkers === undefined) return undefined;
    try {
      return await this.chrome.listWorkers();
    } catch {
      return undefined;
    }
  }

  /** 저장된 설정이 Chrome을 띄울 PC(하이브 워커 id)를 바꾼다. 빈 값이면 지워 메인으로 돌린다. 선택자 등 나머지는 건드리지 않는다. */
  setConfigWorker(name: string, worker: string | null): void {
    const rest = { ...(this.getConfigBody(name) as Record<string, unknown>) };
    delete rest.worker;
    const trimmed = worker?.trim() ?? '';
    this.saveConfig(name, trimmed === '' ? rest : { ...rest, worker: trimmed });
  }

  /** 화면의 설정 하나 — 설정 본문과 최근 성공 결과의 앞 몇 행. */
  uiDetail(name: string): { name: string; config: unknown; lastResult: { jobId: string; finishedAt: string | null; summary: JobSummary } | null } {
    const config = this.getConfigBody(name);
    const ok = this.store
      .listJobsFor(name, 20)
      .map((j) => toView(j, this.runner.getVolatile(j.id)))
      .find((j) => j.state === 'done' && j.summary !== null);
    return { name, config, lastResult: ok?.summary ? { jobId: ok.id, finishedAt: ok.finishedAt, summary: ok.summary } : null };
  }

  async close(): Promise<void> {
    await this.profiles.closeAll();
    await this.runner.idle();
    this.store.close();
  }
}
