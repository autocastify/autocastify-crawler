/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { App, InputError, type JobView } from './app.js';

function json(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return { isError: true, content: [{ type: 'text' as const, text: message }] };
}

/** 작업이 실패로 끝났음을 계약 오류로 바꾸려고 던진다. */
class JobFailure extends Error {
  constructor(readonly job: JobView) {
    super(job.error ?? '수집이 실패했다');
  }
}

const HINTS: Record<string, string> = {
  structure_changed: '선택자·견본 값 꼴이 페이지와 맞는지 보고 설정을 고친다(시험 수집으로 다시 확인).',
  login_required: '로그인 프로필로 로그인하거나 사람 브라우저 길(extract_script)로 간다.',
  captcha: '사람이 캡차를 풀어야 한다 — 사람 브라우저 길(extract_script)로 간다.',
  blocked: '잠시 뒤 다시 하거나 사람 브라우저 길(extract_script)로 간다.',
  timeout: '시간 제한을 늘리거나 제3자 요청 차단(browserOptions.blockThirdParty)을 확인한다.',
};

/** 계약 오류 꼴 — {ok:false, cause, message, hint}. */
function contractFail(error: unknown) {
  if (error instanceof JobFailure) {
    const cause = error.job.failureKind ?? 'error';
    return json({ ok: false, cause, message: error.message, hint: HINTS[cause] ?? '', job_id: error.job.id });
  }
  if (error instanceof InputError) return json({ ok: false, cause: error.cause, message: error.message, hint: error.hint ?? '' });
  throw error;
}

/** 쓰기 동작의 이름이다 — `hive-app.json`의 `actions_write`와 같아야 한다(시험이 대조한다). */
export const WRITE_TOOLS = ['crawler_config_save', 'crawler_crawl_saved'] as const;

/**
 * 수집 도구를 노출하는 MCP 서버를 만든다.
 *
 * 🔴 수집은 60초를 넘길 수 있어 **시작 도구가 작업 id만 돌려준다** — 끝·실패는 하이브 알림으로 오고, 결과는 상태·결과 도구로 읽는다.
 * 🔴 결과는 작게 낸다 — 행 수 + 앞 몇 행 + 전체가 든 파일 경로(데이터 폴더 아래).
 */
export function createCrawlerMcpServer(app: App): McpServer {
  const server = new McpServer(
    { name: 'autocast-crawler', version: '1.0.0' },
    {
      instructions:
        '웹 수집기. 언제: 웹 페이지에서 표 형태 데이터를 모을 때. 흐름: crawler_config_find로 맞는 설정을 찾고(없으면 crawler_crawl_try로 시험한 뒤 crawler_config_save로 저장) → crawler_crawl_saved(작업 id를 바로 돌려줌, 끝나면 알림, 기본 휘발) → crawler_job_status로 상태(실패면 failureKind가 까닭 — blocked·captcha·login_required·structure_changed·timeout) → crawler_job_result로 행 수·앞 행·결과 파일 경로. 사람 브라우저(로그인·캡차를 사람이 풀어 둔 페이지)에서는 extract_script로 스크립트를 받아 페이지에서 돌리고 그 JSON을 submit_extraction으로 돌려보낸다(오류는 {ok:false,cause,message,hint}).',
    },
  );

  const guard = <T>(work: () => T) => {
    try {
      return json(work());
    } catch (error) {
      if (error instanceof InputError) return fail(error);
      throw error;
    }
  };

  server.registerTool(
    'crawler_config_list',
    { annotations: { readOnlyHint: true }, title: '저장된 수집 설정 목록', description: '저장된 수집 설정의 이름·제목·주소를 낸다.', inputSchema: {} },
    async () => json({ configs: app.store.listConfigs() }),
  );

  server.registerTool(
    'crawler_config_save',
    {
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      title: '수집 설정 저장',
      description: '이름으로 수집 설정을 저장한다(같은 이름이면 덮어쓴다). 설정 모양이 틀리면 거절한다. 설정은 title·url·timeout·maxConcurrency·collectionConfigs(selector)를 갖는다.',
      inputSchema: { name: z.string().describe('영문·숫자·_.- 1~64자'), config: z.record(z.string(), z.unknown()).describe('수집 설정 본문') },
    },
    async ({ name, config }) => guard(() => (app.saveConfig(name, config), { name })),
  );

  server.registerTool(
    'crawler_config_find',
    {
      annotations: { readOnlyHint: true },
      title: '수집 설정 찾기',
      description:
        '주소(url)·호스트(host)·낱말(word)로 저장된 설정을 찾는다. 모델을 부르지 않는다. 주소가 설정의 주소 템플릿에 맞으면 3점·같은 호스트 2점·낱말이 이름·제목·주소에 있으면 1점, 높은 순이다. 맞는 것이 없으면 matches가 비고 result가 「없음」이다.',
      inputSchema: { url: z.string().optional(), host: z.string().optional(), word: z.string().optional() },
    },
    async (query) => {
      const matches = app.findConfigs(query);
      return json(matches.length === 0 ? { result: '없음', matches } : { matches });
    },
  );

  server.registerTool(
    'crawler_crawl_try',
    {
      annotations: { readOnlyHint: true, openWorldHint: true },
      title: '저장 전 시험 수집',
      description:
        '설정 본문(config)을 지금 돌려 결과를 바로 돌려준다. 🔴 아무것도 저장하지 않고 상한이 걸린다(후속 쪽 2·행 50·60초). 저장된 설정으로 수집하는 crawler_crawl_saved와 다르다. 실제로 외부 사이트에 접속한다.',
      inputSchema: { config: z.record(z.string(), z.unknown()), args: z.record(z.string(), z.unknown()).optional() },
    },
    async (input) => {
      try {
        return json(await app.tryCrawl(input));
      } catch (error) {
        if (error instanceof InputError) return fail(error);
        throw error;
      }
    },
  );

  server.registerTool(
    'crawler_crawl_saved',
    {
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      title: '저장된 설정으로 수집',
      description:
        '저장된 설정 이름(configName)으로 수집한다. 주소 인자(args)와 검색어(query, 주소 템플릿의 ${query})를 줄 수 있다. 🔴 60초를 넘길 수 있어 작업 id만 바로 돌려준다 — 끝·실패는 알림으로 오고 crawler_job_status·crawler_job_result로 읽는다. ' +
        '🔴 기본은 결과를 남기지 않는다(휘발 — 결과는 메모리에 30분, 받은 파일은 수집이 끝나면 지운다). save를 켜거나 설정의 saveResult가 켜져 있으면 결과 파일·받은 파일을 데이터 폴더에 남기고 resultRetentionDays(0=영구, 생략 30일)를 따른다. 실제로 외부 사이트에 접속한다.',
      inputSchema: {
        configName: z.string(),
        args: z.record(z.string(), z.unknown()).optional().describe('URL 템플릿에 적용할 실행 인자'),
        query: z.string().optional().describe('검색어 — args.query로 들어간다'),
        save: z.boolean().optional().describe('결과를 남긴다(생략하면 설정의 saveResult, 그것도 없으면 휘발)'),
      },
    },
    async (input) =>
      guard(() => {
        const job = app.startSaved(input);
        return { jobId: job.id, state: job.state, persisted: job.persisted };
      }),
  );

  // 🔴 아래 새 동작은 하이브 동작 계약 v0의 이름·꼴을 처음부터 따른다 — 출력은 {ok:true,…} 또는 {ok:false, cause, message, hint}.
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
        '🔴 사람 브라우저 길 2 — extract_script의 스크립트가 낸 JSON(글이나 객체, 수집이 하나면 행 배열도 된다)을 job_id와 함께 받아 서버 수집과 같은 값 꼴 검사·다듬기(converter)를 태운다. 휘발만(결과를 남기지 않는다). 0행·값 꼴 어긋남은 {ok:false, cause:"structure_changed"}다. 성공이면 {ok:true, job_id, state, summary}이고 행은 crawler_job_result로 읽는다.',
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
    'crawler_job_status',
    {
      annotations: { readOnlyHint: true },
      title: '수집 상태',
      description: '작업 상태(queued·running·done·failed)와 실패 사유만 낸다. 결과는 crawler_job_result.',
      inputSchema: { jobId: z.string() },
    },
    async ({ jobId }) => {
      const job = app.getJob(jobId);
      if (job === undefined) return fail(new Error(`작업이 없다: ${jobId}`));
      const { summary: _summary, ...status } = job;
      void _summary;
      return json(status);
    },
  );

  server.registerTool(
    'crawler_job_result',
    {
      annotations: { readOnlyHint: true },
      title: '수집 결과',
      description: '끝난 작업의 작은 결과 — 수집별 행 수·앞 몇 행, 남긴(save) 작업이면 전체가 든 파일 경로(file). 휘발 작업은 파일이 없고 보관 시간(30분)이 지나면 resultGone에 까닭이 나온다. 아직 안 끝났으면 상태만 낸다.',
      inputSchema: { jobId: z.string() },
    },
    async ({ jobId }) => {
      const job = app.getJob(jobId);
      if (job === undefined) return fail(new Error(`작업이 없다: ${jobId}`));
      return json(job);
    },
  );

  server.registerTool(
    'crawler_job_list',
    { annotations: { readOnlyHint: true }, title: '최근 수집 작업', description: '최근 작업 20건의 상태를 낸다.', inputSchema: {} },
    async () => json({ jobs: app.listJobs().map(({ summary, ...rest }) => ({ ...rest, totalRowCount: summary?.totalRowCount ?? null })) }),
  );

  return server;
}
