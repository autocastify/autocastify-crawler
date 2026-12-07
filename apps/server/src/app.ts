/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { join } from 'node:path';
import { SecretError, setDefaultSecretResolver, type SecretResolver } from '@autocast/browser';
import { webCrawlerConfigRequestSchema, type WebCrawlerConfig } from '@autocast/web-crawler';
import { applyDataDirEnv, DATA_LAYOUT, resolveDataDir } from './data-dir.js';
import { JobRunner, type CrawlExecutor, type JobSummary } from './job-runner.js';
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
}

export class InputError extends Error {}

function toView(job: JobRecord): JobView {
  return { ...job, summary: job.summary === null ? null : (JSON.parse(job.summary) as JobSummary) };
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

  /** 저장된 설정 이름이나 설정 본문으로 수집 작업을 낸다. 작업 id를 바로 돌려준다. */
  startCrawl(input: { configName?: string; config?: unknown; args?: Record<string, unknown> }): JobView {
    let config: unknown = input.config;
    if (input.configName !== undefined) {
      config = this.store.getConfig(input.configName);
      if (config === undefined) throw new InputError(`저장된 설정이 없다: ${input.configName}`);
    }
    if (config === undefined) throw new InputError('configName이나 config 중 하나가 필요하다');
    const parsed = webCrawlerConfigRequestSchema.safeParse(config);
    if (!parsed.success) throw new InputError(`설정이 맞지 않다: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    return toView(
      this.runner.submit({
        config: parsed.data as WebCrawlerConfig,
        ...(input.args === undefined ? {} : { args: input.args }),
        ...(input.configName === undefined ? {} : { configName: input.configName }),
      }),
    );
  }

  getJob(id: string): JobView | undefined {
    const job = this.store.getJob(id);
    return job === undefined ? undefined : toView(job);
  }

  listJobs(): JobView[] {
    return this.store.listJobs().map(toView);
  }

  async close(): Promise<void> {
    await this.runner.idle();
    this.store.close();
  }
}
