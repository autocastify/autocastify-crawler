/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { buildWebCrawlerConfigJsonSchema } from '@autocast/web-crawler';
import { z } from 'zod';
import { App, CONFIG_DEFAULTS, InputError, type JobView } from './app.js';
import { CrawlFailure } from './errors.js';
import { classifyFailure, FAILURE_HINTS } from './failure.js';
import { clipCell, HEAD_ROWS, VOLATILE_TTL_MS } from './job-runner.js';

function json(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
}

/** 작업이 실패로 끝났음을 계약 오류로 바꾸려고 던진다. */
class JobFailure extends Error {
  constructor(readonly job: JobView) {
    super(job.error ?? '수집이 실패했다');
  }
}


/** `result_page`가 한 번에 주는 행 수 상한(계약). */
const PAGE_LIMIT_MAX = 200;

const CONFIG_ID = /^[\w.-]{1,64}$/;

/** `save_config`에서 `config_id`를 안 줬을 때 제목으로 정한다 — 이름 꼴에 안 맞는 제목(한글 등)이면 제목 해시다. */
function deriveConfigId(config: Record<string, unknown>): string {
  const title = typeof config.title === 'string' ? config.title : '';
  const slug = title.toLowerCase().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return slug.length >= 3 ? slug : `config-${createHash('sha1').update(title).digest('hex').slice(0, 10)}`;
}

/**
 * `config_schema`의 `schema` — 실제 설정 스키마에서 만든다. 이 서버는 안드로이드·AI 구현을 꽂지 않으므로 그 칸은 뺀다.
 * 🔴 구현을 꽂으면 아래 옵션을 켠다(수집이 안 되는 칸을 AI 세션이 쓰지 않게).
 */
export const CONFIG_SCHEMA = relaxDefaults(buildWebCrawlerConfigJsonSchema({ android: false, ai: false }));

/** `timeout`·`maxConcurrency`는 안 적으면 서버가 기본값을 채운다 — 스키마에서 필수 표시를 빼고 기본값을 적는다. */
function relaxDefaults(schema: Record<string, unknown>): Record<string, unknown> {
  const properties = { ...(schema.properties as Record<string, Record<string, unknown>>) };
  properties.timeout = { ...properties.timeout, default: CONFIG_DEFAULTS.timeout, description: `밀리초. 생략하면 ${CONFIG_DEFAULTS.timeout}` };
  properties.maxConcurrency = { ...properties.maxConcurrency, default: CONFIG_DEFAULTS.maxConcurrency, description: `동시 수집 수. 생략하면 ${CONFIG_DEFAULTS.maxConcurrency}` };
  const required = (schema.required as string[] | undefined)?.filter((name) => name !== 'timeout' && name !== 'maxConcurrency');
  return { ...schema, properties, ...(required === undefined ? {} : { required }) };
}

/** `config_schema`의 예시 — 시험이 스키마 검사를 통과하는지 본다. */
export const CONFIG_EXAMPLES = [
  {
    title: '상품 목록',
    url: 'https://example.com/products?page=${page}',
    args: { page: 1 },
    timeout: 30000,
    maxConcurrency: 1,
    collectionConfigs: [
      {
        selector: 'li.item',
        contentType: 'CONTENT',
        dataName: '상품',
        dataKey: 'products',
        extractionSpecs: [
          { selector: 'a.name', contentType: 'TEXT', dataName: '이름', dataType: 'STRING', dataKey: 'name' },
          { selector: 'a.name', contentType: 'LINK', dataName: '주소', dataType: 'STRING', dataKey: 'link' },
        ],
      },
    ],
  },
  {
    // 공식 API(JSON) — 키는 값이 아니라 `{{key:이름}}`으로 적는다(키 관리에서 실행 때 바뀐다).
    title: '쇼핑 검색 API',
    url: 'https://openapi.example.com/v1/search/shop.json?query=${query}&sort=asc',
    args: { query: '치약' },
    timeout: 30000,
    maxConcurrency: 1,
    source: { type: 'JSON', headers: { 'X-Client-Id': '{{key:API_EXAMPLE_ID}}', 'X-Client-Secret': '{{key:API_EXAMPLE_SECRET}}' } },
    collectionConfigs: [
      {
        selector: '$.items[*]',
        contentType: 'CONTENT',
        dataName: '상품',
        dataKey: 'products',
        extractionSpecs: [
          { selector: 'title', contentType: 'TEXT', dataName: '이름', dataType: 'STRING', dataKey: 'name' },
          { selector: 'lprice', contentType: 'TEXT', dataName: '가격', dataType: 'STRING', dataKey: 'price' },
        ],
      },
    ],
  },
];

/** 계약 오류 꼴 — {ok:false, cause, message, hint}. */
function contractFail(error: unknown) {
  if (error instanceof JobFailure) {
    const cause = error.job.failureKind ?? 'error';
    return json({ ok: false, cause, message: error.message, hint: FAILURE_HINTS[cause] ?? '', job_id: error.job.id });
  }
  if (error instanceof InputError) return json({ ok: false, cause: error.cause, message: error.message, hint: error.hint ?? '' });
  if (error instanceof CrawlFailure) return json({ ok: false, cause: error.kind, message: error.message, hint: error.hint ?? FAILURE_HINTS[error.kind] ?? '' });
  // 그 밖의 오류도 SDK 오류 글로 나가지 않게 같은 꼴로 낸다.
  const cause = classifyFailure(error);
  return json({ ok: false, cause, message: error instanceof Error ? error.message : String(error), hint: FAILURE_HINTS[cause] ?? '' });
}

/** 쓰기 동작의 이름이다 — `hive-app.json`의 `actions_write`와 같아야 한다(시험이 대조한다). */
export const WRITE_TOOLS = ['save_config', 'collect_save', 'profile_open', 'profile_act', 'profile_close'] as const;

/**
 * 수집 도구를 노출하는 MCP 서버를 만든다 — 이름·꼴은 하이브 동작 계약 v0을 따른다.
 *
 * 🔴 수집은 60초를 넘길 수 있어 **시작 도구가 작업 id만 돌려준다** — 끝·실패는 하이브 알림으로 오고, 결과는 `job_status`·`job_result`로 읽는다.
 * 🔴 결과는 작게 낸다 — 행 수 + 앞 몇 행 + 전체가 든 파일 경로(데이터 폴더 아래). 더 보려면 `result_page`.
 * 🔴 `collect`는 결과를 남기지 않고(휘발, 1시간) `collect_save`만 남긴다.
 * 출력은 `{ok:true,…}` 또는 `{ok:false, cause, message, hint}`.
 */
export function createCrawlerMcpServer(app: App): McpServer {
  const server = new McpServer(
    { name: 'autocast-crawler', version: '1.0.0' },
    {
      instructions:
        '웹수집기. 언제: 웹 페이지에서 표 형태 데이터를 모을 때. 흐름: find_config로 맞는 설정을 찾고(없으면 config_schema로 꼴을 보고 try_collect로 시험한 뒤 save_config로 저장) → collect(휘발; 저장 없이 한 번만 쓸 대상은 config 본문을 넘긴다) 또는 collect_save(남김, retention_days) — 작업 id를 바로 돌려주고 끝나면 알림 → job_status로 상태(실패면 cause가 까닭 — blocked·captcha·login_required·key_missing·structure_changed·timeout) → job_result로 행 수·앞 행·결과 파일 경로, 더 보려면 result_page. 사람 브라우저(로그인·캡차를 사람이 풀어 둔 페이지)에서는 extract_script로 스크립트를 받아 페이지에서 돌리고 그 JSON을 submit_extraction으로 돌려보낸다. 오류는 {ok:false,cause,message,hint}.',
    },
  );

  const contract = (work: () => unknown) => {
    try {
      return json({ ok: true, ...(work() as object) });
    } catch (error) {
      return contractFail(error);
    }
  };
  const contractAsync = async (work: () => Promise<unknown>) => {
    try {
      return json({ ok: true, ...((await work()) as object) });
    } catch (error) {
      return contractFail(error);
    }
  };
  const jobOrThrow = (jobId: string): JobView => {
    const job = app.getJob(jobId);
    if (job === undefined) throw new InputError(`작업이 없다: ${jobId}`, 'not_found');
    return job;
  };
  /** 행 전체를 수집 순서대로 이은 것 — 남긴 작업은 파일에서, 휘발 작업은 메모리에서 읽는다. */
  const allRows = (jobId: string): Record<string, unknown>[] | undefined => app.readFullResult(jobId)?.collections.flatMap((c) => c.data);

  server.registerTool(
    'config_schema',
    { annotations: { readOnlyHint: true }, title: '수집 설정 꼴', description: '수집 설정의 꼴(손으로 줄인 JSON Schema)과 예시를 낸다. save_config·try_collect 전에 본다.', inputSchema: {} },
    async () => contract(() => ({ schema: CONFIG_SCHEMA, examples: CONFIG_EXAMPLES })),
  );

  server.registerTool(
    'config_get',
    {
      annotations: { readOnlyHint: true },
      title: '저장된 수집 설정 읽기',
      description: 'config_id를 주면 그 설정 본문을, 안 주면 저장된 설정의 목록(config_id·이름·주소)을 낸다.',
      inputSchema: { config_id: z.string().optional() },
    },
    async ({ config_id }) =>
      contract(() =>
        config_id === undefined
          ? { configs: app.store.listConfigs().map((c) => ({ config_id: c.name, name: c.title, url: c.url, updated_at: c.updatedAt })) }
          : { config_id, version: app.store.getConfigVersion(config_id), config: app.getConfigBody(config_id) },
      ),
  );

  server.registerTool(
    'save_config',
    {
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      title: '수집 설정 저장',
      description: '수집 설정을 저장한다. config_id가 있으면 그 설정을 덮어쓰고(버전이 오른다) 없으면 제목으로 id를 정한다. 설정 모양이 틀리면 invalid_config로 거절한다.',
      inputSchema: { config: z.record(z.string(), z.unknown()).describe('수집 설정 본문 — config_schema 참고'), config_id: z.string().optional().describe('영문·숫자·_.- 1~64자') },
    },
    async ({ config, config_id }) =>
      contract(() => {
        const id = config_id ?? deriveConfigId(config);
        if (!CONFIG_ID.test(id)) throw new InputError('config_id는 영문·숫자·_.- 1~64자여야 한다');
        return { config_id: id, version: app.saveConfig(id, config) };
      }),
  );

  server.registerTool(
    'find_config',
    {
      annotations: { readOnlyHint: true },
      title: '수집 설정 찾기',
      description:
        '주소(url)·호스트(host)·낱말(terms)로 저장된 설정을 찾는다. 모델을 부르지 않는다. 주소가 설정의 주소 템플릿에 맞으면 3점·같은 호스트 2점·낱말이 이름·제목·주소에 있으면 1점, 높은 순이다. 없으면 matches가 [].',
      inputSchema: { url: z.string().optional(), host: z.string().optional(), terms: z.array(z.string()).optional() },
    },
    async ({ url, host, terms }) =>
      contract(() => {
        const matches = app.findConfigs({ ...(url === undefined ? {} : { url }), ...(host === undefined ? {} : { host }), ...(terms === undefined ? {} : { terms }) });
        return {
          matches: matches.map((m) => {
            const body = app.getConfigBody(m.name) as { url?: string; args?: Record<string, unknown>; humanBrowser?: boolean };
            const hosts = new Set<string>();
            try {
              hosts.add(new URL((body.url ?? '').replace(/\$\{[^}]*\}/g, 'x')).hostname);
            } catch {
              // 주소 템플릿을 못 읽으면 호스트 없이 낸다.
            }
            return { config_id: m.name, name: m.title, hosts: [...hosts], url_template: body.url ?? '', args: body.args ?? {}, human_browser: body.humanBrowser === true, last_ok_at: app.store.lastOkAt(m.name) };
          }),
        };
      }),
  );

  server.registerTool(
    'try_collect',
    {
      annotations: { readOnlyHint: true, openWorldHint: true },
      title: '저장 전 시험 수집',
      description:
        '설정 본문(config)을 지금 돌려 결과를 바로 돌려준다. 🔴 아무것도 저장하지 않고 상한이 걸린다(후속 쪽 2·행 50·60초). 저장된 설정으로 수집하는 collect와 다르다. 실제로 외부 사이트에 접속한다.',
      inputSchema: { config: z.record(z.string(), z.unknown()), args: z.record(z.string(), z.unknown()).optional() },
    },
    async (input) => contractAsync(() => app.tryCrawl(input)),
  );

  const startSchema = {
    config_id: z.string(),
    args: z.record(z.string(), z.unknown()).optional().describe('주소 템플릿에 적용할 실행 인자'),
    max_pages: z.number().int().min(1).optional().describe('페이지네이션이 있는 수집의 쪽 수 상한'),
  };
  const start = (input: { config_id: string; args?: Record<string, unknown>; max_pages?: number }, save: boolean, retentionDays?: number) =>
    contract(() => {
      const job = app.startSaved({
        configName: input.config_id,
        save,
        ...(input.args === undefined ? {} : { args: input.args }),
        ...(input.max_pages === undefined ? {} : { maxPages: input.max_pages }),
        ...(retentionDays === undefined ? {} : { retentionDays }),
      });
      return { job_id: job.id, state: job.state, saved: job.persisted };
    });

  server.registerTool(
    'collect',
    {
      annotations: { readOnlyHint: true, openWorldHint: true },
      title: '수집(휘발) — 저장된 설정 또는 일회용 설정 본문',
      description:
        '저장된 설정(config_id) 또는 일회용 설정 본문(config) 중 하나만 주고 수집한다. 🔴 config 본문은 설정을 저장하지 않고 한 번 정식 수집한다(접속하는 곳의 선택자·매크로를 설정에 남기지 않고 쓸 때) — 시험(try_collect)과 달리 상한이 없고 작업 id·job_status·job_result·result_page를 그대로 쓴다. 둘 다/둘 다 없음은 입력 오류. 🔴 결과를 남기지 않는다 — 메모리에 1시간만 두고 받은 파일은 수집이 끝나면 지운다(남기려면 collect_save). 60초를 넘길 수 있어 작업 id만 바로 돌려준다 — 끝·실패는 알림으로 오고 job_status·job_result로 읽는다. 실제로 외부 사이트에 접속한다.',
      inputSchema: {
        ...startSchema,
        config_id: z.string().optional().describe('저장된 설정 이름 — config와 둘 중 하나'),
        config: z.record(z.string(), z.unknown()).optional().describe('일회용 설정 본문(저장하지 않는다) — config_id와 둘 중 하나, 꼴은 config_schema'),
      },
    },
    async (input) =>
      contract(() => {
        const hasId = input.config_id !== undefined;
        const hasConfig = input.config !== undefined;
        if (hasId === hasConfig) throw new InputError('config_id(저장된 설정)와 config(일회용 설정 본문) 중 하나만 준다');
        if (hasConfig) {
          const job = app.startOneOff({
            config: input.config,
            ...(input.args === undefined ? {} : { args: input.args }),
            ...(input.max_pages === undefined ? {} : { maxPages: input.max_pages }),
          });
          return { job_id: job.id, state: job.state, saved: job.persisted, one_off: true };
        }
        const job = app.startSaved({
          configName: input.config_id!,
          save: false,
          ...(input.args === undefined ? {} : { args: input.args }),
          ...(input.max_pages === undefined ? {} : { maxPages: input.max_pages }),
        });
        return { job_id: job.id, state: job.state, saved: job.persisted };
      }),
  );

  server.registerTool(
    'collect_save',
    {
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      title: '저장된 설정으로 수집(남김)',
      description:
        'collect와 같되 결과 파일·받은 파일을 데이터 폴더에 남긴다. retention_days일 뒤 지운다(0=영구). 실제로 외부 사이트에 접속한다.',
      inputSchema: { ...startSchema, retention_days: z.number().int().min(0).describe('보존 일수 — 0이면 영구') },
    },
    async (input) => start(input, true, input.retention_days),
  );

  server.registerTool(
    'extract_script',
    {
      annotations: { readOnlyHint: true },
      title: '사람 브라우저용 추출 스크립트',
      description:
        '🔴 사람 브라우저 길 1 — 저장된 설정(config_id)의 선택자로, 페이지 안에서 한 번 돌리면 행 전부를 JSON 글로 돌려주는 읽기 전용 스크립트를 낸다. {job_id, url, script, expect}를 돌려준다. 로그인·캡차를 사람이 풀어 둔 브라우저(클로드 크롬 새 탭)에서 url을 열고 script를 한 번 평가한 뒤, 그 글을 submit_extraction에 job_id와 함께 넘긴다. 매크로·페이지네이션은 돌지 않는다(그 페이지만). 외부 요청·저장은 없다.',
      inputSchema: { config_id: z.string(), args: z.record(z.string(), z.unknown()).optional() },
    },
    async ({ config_id, args }) => contract(() => app.extractScript({ configId: config_id, ...(args === undefined ? {} : { args }) })),
  );

  server.registerTool(
    'submit_extraction',
    {
      annotations: { readOnlyHint: true },
      title: '사람 브라우저가 모은 행 제출',
      description:
        '🔴 사람 브라우저 길 2 — extract_script의 스크립트가 낸 JSON(글이나 객체, 수집이 하나면 행 배열도 된다)을 job_id와 함께 받아 서버 수집과 같은 값 꼴 검사·다듬기(converter)를 태운다. 휘발만(결과를 남기지 않는다). 0행·값 꼴 어긋남은 {ok:false, cause:"structure_changed"}다. 성공이면 {ok:true, job_id, state, summary}이고 행은 job_result로 읽는다.',
      inputSchema: { job_id: z.string(), rows: z.union([z.string(), z.array(z.unknown()), z.record(z.string(), z.unknown())]).describe('추출 스크립트가 낸 JSON') },
    },
    async ({ job_id, rows }) =>
      contractAsync(async () => {
        const job = await app.submitExtraction({ jobId: job_id, rows });
        if (job.state === 'failed') throw new JobFailure(job);
        return { job_id: job.id, state: job.state, summary: job.summary };
      }),
  );

  server.registerTool(
    'profile_list',
    { annotations: { readOnlyHint: true }, title: '로그인 프로필 목록', description: '데이터 폴더 아래 로그인 프로필의 이름과 크기(MB)만 낸다. 내용은 보이지 않는다.', inputSchema: {} },
    async () => contract(() => ({ profiles: app.listProfiles() })),
  );

  server.registerTool(
    'profile_open',
    {
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      title: '로그인 프로필 브라우저 열기',
      description:
        '🔴 로그인을 한 걸음씩 풀 때 쓴다 — 프로필(이름만, 데이터 폴더/profiles/<이름>)로 브라우저를 열고 {profile_session_id}를 돌려준다. url을 주면 거기로 간다. 수집이 그 프로필을 쓰는 중이면 app_busy. 열고 오래(기본 10분) 안 쓰면 스스로 닫힌다. 다 풀면 profile_close로 닫아야 로그인이 프로필에 남아 같은 프로필의 수집이 이어 쓴다(만료가 있는 쿠키만 남는다). 프로필 삭제 동작은 없다 — 지우려면 사람이 데이터 폴더에서 지운다.',
      inputSchema: { profile: z.string().describe('프로필 이름 — 영문·숫자·_.- (경로 문자 불가)'), url: z.string().optional(), headed: z.boolean().optional().describe('창을 띄운다(사람이 직접 풀 때). 표시 장치가 없으면 실패한다') },
    },
    async (input) => contractAsync(() => app.profileOpen({ profile: input.profile, ...(input.url === undefined ? {} : { url: input.url }), ...(input.headed === undefined ? {} : { headed: input.headed }) })),
  );

  server.registerTool(
    'profile_act',
    {
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      title: '로그인 프로필 브라우저 조작',
      description:
        '열린 프로필 세션에서 한 동작을 한다. act: click {selector | text(+selector 범위)} · type {selector, text} · key {key: Enter 등} · goto {url} · read {selector?}. 🔴 비밀 값(비밀번호 등)은 text에 값을 쓰지 않고 {key:"CRAWLER_SECRET_…"}(환경 변수 이름)로 준다 — 값은 서버가 풀어 입력에만 쓰고 어디에도 돌려주지 않는다. read는 지금 화면의 제목·주소·보이는 글(앞 1500자)·조작 요소(선택자 힌트)를 작게 낸다(입력 칸의 값은 읽지 않는다). 모든 동작이 끝난 화면의 url·title을 함께 낸다.',
      inputSchema: {
        profile_session_id: z.string(),
        act: z.enum(['click', 'type', 'key', 'goto', 'read']),
        selector: z.string().optional(),
        text: z.union([z.string(), z.object({ key: z.string() })]).optional().describe('type: 입력할 글 또는 {key:"비밀 이름"} / click: 이 글이 든 요소를 누른다'),
        key: z.string().optional().describe('key: 누를 키(Enter·Tab…)'),
        url: z.string().optional().describe('goto: 갈 주소'),
      },
    },
    async (input) =>
      contractAsync(async () => {
        const need = <T>(value: T | undefined, name: string): T => {
          if (value === undefined) throw new InputError(`${input.act}에는 ${name}가 필요하다`);
          return value;
        };
        switch (input.act) {
          case 'click':
            if (input.selector === undefined && typeof input.text !== 'string') throw new InputError('click에는 selector나 text가 필요하다');
            return app.profileAct(input.profile_session_id, { act: 'click', ...(input.selector === undefined ? {} : { selector: input.selector }), ...(typeof input.text === 'string' ? { text: input.text } : {}) });
          case 'type':
            return app.profileAct(input.profile_session_id, { act: 'type', selector: need(input.selector, 'selector'), text: need(input.text, 'text') });
          case 'key':
            return app.profileAct(input.profile_session_id, { act: 'key', key: need(input.key, 'key') });
          case 'goto':
            return app.profileAct(input.profile_session_id, { act: 'goto', url: need(input.url, 'url') });
          case 'read':
            return app.profileAct(input.profile_session_id, { act: 'read', ...(input.selector === undefined ? {} : { selector: input.selector }) });
        }
      }),
  );

  server.registerTool(
    'profile_close',
    {
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      title: '로그인 프로필 브라우저 닫기',
      description: '프로필 세션을 닫는다. 닫아야 로그인이 프로필에 남고, 기다리던 그 프로필의 수집이 이어서 돈다.',
      inputSchema: { profile_session_id: z.string() },
    },
    async ({ profile_session_id }) => contractAsync(() => app.profileClose(profile_session_id)),
  );

  server.registerTool(
    'job_status',
    {
      annotations: { readOnlyHint: true },
      title: '수집 상태',
      description: '작업 상태(queued·running·done·failed)와 실패 까닭(cause·message·hint)만 낸다. 결과는 job_result.',
      inputSchema: { job_id: z.string() },
    },
    async ({ job_id }) =>
      contract(() => {
        const job = jobOrThrow(job_id);
        const failed = job.state === 'failed';
        const cause = job.failureKind ?? 'error';
        return {
          job_id: job.id,
          state: job.state,
          title: job.title,
          config_id: job.configName,
          created_at: job.createdAt,
          finished_at: job.finishedAt,
          saved: job.persisted,
          ...(failed ? { cause, message: job.error, hint: FAILURE_HINTS[cause] ?? '' } : {}),
        };
      }),
  );

  server.registerTool(
    'job_result',
    {
      annotations: { readOnlyHint: true },
      title: '수집 결과',
      description:
        '끝난 작업의 작은 결과 — rows_total·pages·columns·head(앞 5행, 칸당 120자)·rows_file(남긴 작업만)·files_dir·files·quality·expires_at·saved. 휘발 작업은 1시간 뒤 사라진다(not_found). 실패한 작업은 {ok:false, cause, …}다. 아직 안 끝났으면 state만 낸다. 행을 더 보려면 result_page.',
      inputSchema: { job_id: z.string() },
    },
    async ({ job_id }) =>
      contract(() => {
        const job = jobOrThrow(job_id);
        if (job.state === 'failed') throw new JobFailure(job);
        if (job.state !== 'done') return { job_id: job.id, state: job.state };
        if (job.summary === null) throw new InputError(job.resultGone ?? '결과를 읽을 수 없다', 'not_found', 'collect_save로 다시 수집해 남긴다');
        const summary = job.summary;
        const rows = allRows(job.id) ?? [];
        const expiresAt = job.persisted ? job.expiresAt : new Date(new Date(job.finishedAt ?? Date.now()).getTime() + VOLATILE_TTL_MS).toISOString();
        return {
          job_id: job.id,
          state: job.state,
          rows_total: summary.totalRowCount,
          // 쪽 수는 아직 세지 않는다 — 수집기가 쪽 수를 돌려주지 않는다.
          pages: null,
          columns: summary.columns,
          head: rows.slice(0, HEAD_ROWS).map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, clipCell(v)]))),
          rows_file: summary.file,
          files_dir: job.persisted && summary.files.length > 0 ? dirname(summary.files[0]!.path) : null,
          files: summary.files,
          quality: summary.quality,
          expires_at: expiresAt,
          saved: job.persisted,
          summary,
        };
      }),
  );

  server.registerTool(
    'result_page',
    {
      annotations: { readOnlyHint: true },
      title: '수집 결과 행 쪽',
      description: '끝난 작업의 행을 offset부터 limit(최대 200)개 낸다. 수집이 여럿이면 수집 순서대로 이은 행이다.',
      inputSchema: { job_id: z.string(), offset: z.number().int().min(0), limit: z.number().int().min(1).max(PAGE_LIMIT_MAX) },
    },
    async ({ job_id, offset, limit }) =>
      contract(() => {
        const job = jobOrThrow(job_id);
        if (job.state === 'failed') throw new JobFailure(job);
        const rows = allRows(job.id);
        if (rows === undefined) throw new InputError(job.resultGone ?? '아직 끝나지 않았거나 결과를 읽을 수 없다', 'not_found', 'job_status로 상태를 본다');
        return { job_id: job.id, rows_total: rows.length, offset, rows: rows.slice(offset, offset + limit) };
      }),
  );

  server.registerTool(
    'job_cancel',
    {
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      title: '수집 취소',
      description: '끝나지 않은 작업을 취소한다. 기다리는 작업은 돌지 않고, 도는 작업은 결과를 버린다(브라우저는 그 수집이 끝나야 닫힌다). 이미 끝났으면 cancelled가 false다.',
      inputSchema: { job_id: z.string() },
    },
    async ({ job_id }) => contract(() => ({ job_id, cancelled: app.cancelJob(job_id) })),
  );

  return server;
}
