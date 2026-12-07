/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-12
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { accessPlanFileSchema, parseAccessPlan } from '../engine/access-plan.js';
import { analyzeUrl } from '../analyze/analyze-url.js';

function jsonContent(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
}

/**
 * 추출 엔진을 노출하는 stdio MCP 서버를 만든다.
 *
 * 🔴 **지금은 온디맨드 구조 분석 하나뿐이다.** 엔진의 나머지 표면(계획·큐·코퍼스·기준선)은
 * HTTP와 CLI에만 있고 MCP가 없다 — 3표면 표준이 이 앱에서 원래부터 안 지켜져 있었다. 그 공백을
 * 이 작업에서 통째로 메우지 않는 이유는 쓰기 도구가 관문 규칙(`extract.controller.ts`)을
 * 건드리기 때문이며, 남은 표면은 별 작업으로 다룬다.
 *
 * 🔴 **쓰기 도구를 노출하지 않는다.** 코퍼스 정답·계획 저장소는 되살릴 수 없는 로컬 자산이고,
 * 계획은 관문을 통과한 것만 들어가야 한다 — 분석은 저장 없는 읽기라 여기 있어도 안전하다.
 */
export function createExtractMcpServer(
  deps: {
    analyzeUrl?: typeof analyzeUrl;
  } = {},
): McpServer {
  const doAnalyze = deps.analyzeUrl ?? analyzeUrl;
  const server = new McpServer(
    { name: 'autocast-extract', version: '1.0.0' },
    {
      instructions:
        '추출 엔진 패키지(autocast-extract-engine). 언제: 웹 페이지에서 무엇을 뽑을 수 있는지 분석할 때. 도구: extract_analyze_page(주소를 열어 추출 후보를 분석, 아무것도 저장하지 않음).',
    },
  );

  server.registerTool(
    'extract_analyze_page',
    {
      annotations: { readOnlyHint: true },
      title: '임의 URL 구조 분석 (토큰 0)',
      description:
        '임의 웹페이지 한 건을 구조 휴리스틱으로 분석해 필드별 selector·신뢰도·근거와 **실제로 집힌 값**을 낸다. ' +
        '🔴 AI를 부르지 않아 호출 비용이 0이다 — 크롤러의 `crawler_analyze_page`(호출마다 AI 1~2회)를 대체한다. ' +
        '🔴 아무것도 저장하지 않는다 — 계획·코퍼스·큐에 쓰지 않는 미리보기이며 상태 없는 실행이라 서버 없이 동작한다. ' +
        '🔴 목표 페이지인지 함께 판정한다(`pageState`) — 대기열·차단·로그인 벽이면 `failClosed`로 나오고 값을 내보내지 않는다. ' +
        '크롤러의 AI 분석에는 이 판정이 없어 대기열 페이지도 성공으로 반환했다. ' +
        '필드 이름은 역할(title·publishedAt·body·rows)로만 나온다 — 사이트 어휘 이름은 짓지 않으며 그것은 사람이 붙인다. ' +
        '`unplanned`가 비어 있지 않으면 값은 잡혔는데 selector를 만들지 못한 것이고, 그것이 곧 분석이 막힌 이유다.',
      inputSchema: {
        url: z.string().min(1).describe('분석할 주소. ${name} 템플릿을 그대로 넘겨도 된다.'),
        args: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('URL 템플릿에 적용할 실행 인자. 치환은 크롤러와 같은 구현을 쓴다.'),
        /**
         * 🔴 통짜 `z.record`를 쓰지 않는다. 크롤러의 저장·시험 수집 도구가 같은 이유로 명시적
         * 스키마로 교체됐고, 접근 계획은 엔진이 이미 파일 스키마를 갖고 있어 그것을 그대로 쓴다 —
         * 두 벌이면 CLI와 MCP가 서로 다른 계획을 거절한다.
         */
        accessPlan: accessPlanFileSchema
          .optional()
          .describe('대기·뷰포트·UA·stealth·추가 헤더·클릭·오토스크롤. 모르는 키는 거절한다.'),
      },
    },
    async ({ url, args, accessPlan }) => {
      const result = await doAnalyze({
        url,
        ...(args === undefined ? {} : { args }),
        // 🔴 HTTP 표면과 **같은 함수**로 계획을 굳힌다 — 스키마 결과를 그대로 넘기면 부분
        // 뷰포트가 기본값으로 채워지지 않아 표면마다 다른 조건으로 페이지가 뜬다.
        ...(accessPlan === undefined ? {} : { accessPlan: parseAccessPlan(accessPlan) }),
      });
      return jsonContent(result);
    },
  );

  return server;
}
