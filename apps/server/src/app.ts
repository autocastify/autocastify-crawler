/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SecretError, setDefaultSecretResolver, type SecretResolver } from '@autocast/browser';
import { previewWebCrawler, webCrawlerConfigRequestSchema, type PreviewResult, type WebCrawlerConfig } from '@autocast/web-crawler';
import { applyDataDirEnv, DATA_LAYOUT, resolveDataDir, resolveProfileDir } from './data-dir.js';
import { JobRunner, type CrawlExecutor, type FullResult, type JobSummary } from './job-runner.js';
import { findConfigs, type ConfigMatch } from './config-find.js';
import { createNotifier, type Notifier } from './notify.js';
import { Store, type JobRecord } from './store.js';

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

/** 작업 상태 응답이다 — 요약은 JSON으로 풀어 싣는다. */
export interface JobView {
  id: string;
  state: JobRecord['state'];
  title: string;
  configName: string | null;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
  summary: JobSummary | null;
  /** 결과를 남기는 작업인가. `false`면 휘발 — 결과는 메모리에 잠깐만 있다. */
  persisted: boolean;
  expiresAt: string | null;
  /** 보존 기간이 지나 결과·파일을 지운 작업이다. */
  purged: boolean;
  /** 끝났는데 결과를 읽을 수 없는 까닭(휘발 시간이 지남·보존 기간이 지남). 읽을 수 있거나 아직 안 끝났으면 `null`. */
  resultGone: string | null;
}

export class InputError extends Error {}

function toView(job: JobRecord, volatile?: { summary: JobSummary }): JobView {
  const summary = job.summary === null ? (volatile?.summary ?? null) : (JSON.parse(job.summary) as JobSummary);
  const { persist, ...rest } = job;
  let resultGone: string | null = null;
  if (job.state === 'done' && summary === null) resultGone = job.purged ? '보존 기간이 지나 지웠다' : '휘발 결과의 보관 시간이 지났다(저장하려면 save를 켠다)';
  return { ...rest, persisted: persist, summary, resultGone };
}

export interface AppOptions {
  env?: NodeJS.ProcessEnv;
  dataDir?: string;
  notify?: Notifier;
  execute?: CrawlExecutor;
  log?: (message: string) => void;
}

/** HTTP와 MCP가 함께 쓰는 서비스 계층이다. */
export class App {
  readonly dataDir: string;
  readonly store: Store;
  readonly runner: JobRunner;

  constructor(options: AppOptions = {}) {
    const env = options.env ?? process.env;
    this.dataDir = options.dataDir ?? resolveDataDir(env);
    applyDataDirEnv(env, this.dataDir);
    this.store = new Store(join(this.dataDir, DATA_LAYOUT.db));
    this.runner = new JobRunner({
      store: this.store,
      dataDir: this.dataDir,
      notify: options.notify ?? createNotifier(env, options.log),
      ...(options.execute === undefined ? {} : { execute: options.execute }),
      ...(options.log === undefined ? {} : { log: options.log }),
    });
    setDefaultSecretResolver(new PrefixedEnvSecretResolver(env));
  }

  /** 설정을 검사해 이름으로 저장한다. 모양이 틀리면 {@link InputError}. */
  saveConfig(name: string, config: unknown): void {
    if (!/^[\w.-]{1,64}$/.test(name)) throw new InputError('설정 이름은 영문·숫자·_.- 1~64자여야 한다');
    const parsed = webCrawlerConfigRequestSchema.safeParse(config);
    if (!parsed.success) throw new InputError(`설정이 맞지 않다: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    this.store.saveConfig(name, parsed.data);
  }

  private parse(config: unknown): WebCrawlerConfig {
    const parsed = webCrawlerConfigRequestSchema.safeParse(config);
    if (!parsed.success) throw new InputError(`설정이 맞지 않다: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    return parsed.data as WebCrawlerConfig;
  }

  /**
   * 🔴 저장된 설정으로 수집한다(`crawl_saved`) — 설정 이름 + 주소 인자(`args`)·검색어(`query`, 주소 템플릿의 `${query}`)로 작업을 낸다. 작업 id를 바로 돌려준다.
   * 기본은 결과를 남기지 않는다(휘발). `save`를 켜거나 설정의 `saveResult`가 켜져 있으면 남기고 `resultRetentionDays`를 따른다.
   */
  startSaved(input: { configName: string; args?: Record<string, unknown>; query?: string; save?: boolean }): JobView {
    const stored = this.store.getConfig(input.configName);
    if (stored === undefined) throw new InputError(`저장된 설정이 없다: ${input.configName}`);
    const args = { ...input.args, ...(input.query === undefined ? {} : { query: input.query }) };
    return toView(
      this.runner.submit({
        config: this.parse(stored),
        args,
        configName: input.configName,
        ...(input.save === undefined ? {} : { save: input.save }),
      }),
    );
  }

  /**
   * 🔴 저장 전 시험 수집(`crawl_try`) — 설정 본문으로 지금 돌려 결과를 바로 돌려준다. 아무것도 저장하지 않고 상한이 걸린다(첫 몇 쪽·50행·60초).
   * 저장된 설정으로 수집하는 {@link startSaved}와 다른 동작이다.
   */
  async tryCrawl(input: { config: unknown; args?: Record<string, unknown> }): Promise<PreviewResult> {
    return previewWebCrawler({ config: this.parse(input.config), ...(input.args === undefined ? {} : { args: input.args }), browserOptions: { userDataDir: resolveProfileDir(this.dataDir, 'try') } });
  }

  /** 주소·호스트·낱말로 맞는 저장 설정을 찾는다. 모델을 부르지 않는다. 없으면 빈 목록. */
  findConfigs(query: { url?: string; host?: string; word?: string }): ConfigMatch[] {
    return findConfigs(this.store.listConfigs(), query);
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

  async close(): Promise<void> {
    await this.runner.idle();
    this.store.close();
  }
}
