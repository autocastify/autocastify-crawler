/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { App, InputError } from './app.js';

function json(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return { isError: true, content: [{ type: 'text' as const, text: message }] };
}

/** 쓰기 동작의 이름이다 — `hive-app.json`의 `actions_write`와 같아야 한다(시험이 대조한다). */
export const WRITE_TOOLS = ['crawler_config_save', 'crawler_crawl_start'] as const;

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
        '웹 수집기. 언제: 웹 페이지에서 표 형태 데이터를 모을 때. 흐름: crawler_config_save로 설정을 저장 → crawler_crawl_start(작업 id를 바로 돌려줌, 끝나면 알림) → crawler_job_status로 상태 → crawler_job_result로 행 수·앞 행·결과 파일 경로.',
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
    'crawler_crawl_start',
    {
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      title: '수집 시작',
      description:
        '저장된 설정 이름(configName)이나 설정 본문(config)으로 수집을 시작한다. 🔴 60초를 넘길 수 있어 작업 id만 바로 돌려준다 — 끝·실패는 알림으로 오고, crawler_job_status·crawler_job_result로 읽는다. 실제로 외부 사이트에 접속한다.',
      inputSchema: {
        configName: z.string().optional(),
        config: z.record(z.string(), z.unknown()).optional(),
        args: z.record(z.string(), z.unknown()).optional().describe('URL 템플릿에 적용할 실행 인자'),
      },
    },
    async (input) => guard(() => {
      const job = app.startCrawl(input);
      return { jobId: job.id, state: job.state };
    }),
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
      description: '끝난 작업의 작은 결과 — 수집별 행 수·앞 몇 행과 전체가 든 파일 경로(file). 전체가 필요하면 그 파일을 읽는다. 아직 안 끝났으면 상태만 낸다.',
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
