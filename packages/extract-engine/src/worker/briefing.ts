/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { CorpusEntry } from '../corpus/golden.js';
import type { ExtractionPlan } from '../engine/extraction-plan.js';
import type { PageSnapshot } from '../engine/snapshot.js';
import { MAX_ATTEMPTS } from '../queue/reanalysis-task.js';
import type { ReanalysisTask } from '../queue/reanalysis-task.js';
import { MAYBE_NOISE, NEVER_TEXT } from '../strategies/structural-extractor.js';
import { digestSnapshot, renderStructureDigest } from './structure-digest.js';

/** 워커에게 주는 작업 지시에 필요한 것. */
export interface BriefingInput {
  readonly task: ReanalysisTask;
  readonly entry: CorpusEntry;
  readonly snapshot: PageSnapshot;
  /** 지금 저장된 계획. 없으면 처음부터 만든다. */
  readonly currentPlan?: ExtractionPlan;
}

/** 워커가 흉내 낼 후보 파일의 뼈대. */
const CANDIDATE_TEMPLATE = `{
  "fields": [
    {
      "fieldType": "TITLE",
      "key": "title",
      "chosen": {
        "strategy": "STRUCTURAL_HEURISTIC",
        "confidence": 0.95,
        "rationale": "왜 이렇게 판단했는지 — 비우면 관문이 거절한다",
        "instruction": { "source": "metadata" }
      },
      "alternatives": [],
      "runtimeAi": false
    },
    {
      "fieldType": "BODY",
      "key": "body",
      "chosen": {
        "strategy": "SELECTOR",
        "confidence": 0.9,
        "rationale": "텍스트 밀도가 가장 높고 링크 비율이 낮다",
        "instruction": { "selector": "div#article-view-content-div" }
      },
      "alternatives": [],
      "runtimeAi": false
    }
  ]
}`;

/**
 * 분석 워커에게 줄 작업 지시를 만든다.
 *
 * 🔴 **정답(golden)을 주지 않는다.** 정답을 보고 계획을 짜면 채점이 무의미해진다 — 워커는
 * 스냅샷만 보고 판단하고, 맞았는지는 관문이 알려 준다.
 *
 * 🔴 **엔진 코드를 고치지 못하게 한다.** 워커가 엔진을 정답에 맞춰 고치면 그것은 개선이 아니라
 * **테스트셋 학습**이다. 계획이 지문 하나에 붙는 것은 과적합이 아니지만(그 페이지를 정확히
 * 뽑는 것이 목적이다) 엔진을 코퍼스에 맞추는 것은 과적합이다.
 */
export function buildBriefing(input: BriefingInput): string {
  const { task, entry, snapshot } = input;

  const history =
    task.attempts.length === 0
      ? '없음 — 첫 시도다.'
      : task.attempts
          .map((attempt) => `- ${attempt.at} · ${attempt.worker} · ${attempt.result}\n  ${attempt.detail}`)
          .join('\n');

  const current =
    input.currentPlan === undefined
      ? '저장된 계획이 없다. 처음부터 만든다.'
      : `\`\`\`json\n${JSON.stringify({ fields: input.currentPlan.fields }, null, 2)}\n\`\`\``;

  return `# 추출 계획 만들기 — ${entry.id}

웹페이지 스냅샷 하나에서 **핵심 정보를 뽑는 규칙(추출 계획)** 을 만들어 관문에 제출한다.
값을 직접 옮겨 적는 것이 아니라 **어디서 뽑을지를 selector로 지정**하는 일이다.

## 무엇이 막혔나

- 트리거: \`${task.trigger}\`
- 이유: ${task.reason}
- 페이지 유형: ${entry.pageType}
- 원래 주소: ${snapshot.finalUrl}
- 실패 횟수: ${task.attempts.filter((attempt) => attempt.result !== 'ACCEPTED').length}/${MAX_ATTEMPTS}

## 지금까지의 시도

${history}

## 페이지 구조 요약

🔴 **여기부터 본다.** 노이즈(광고·메뉴·댓글)를 걷어낸 뒤의 DOM에서 뽑았고, **계획 실행도 같은
DOM에서 돌기 때문에 아래 selector는 그대로 통한다.** 컨테이너를 고르는 데 필요한 것은
마크업 전문이 아니라 글자수·링크비율·문단 수다.

${renderStructureDigest(digestSnapshot(input.snapshot))}

## 자료

- \`snapshot.html\` — 원본 스냅샷. **통째로 읽지 않는다** — 위 표로 판단이 안 될 때 그 부분만
  확인한다. 이 파일은 노이즈를 걷어내기 **전**이라 위 표와 위치가 다르다.
- 현재 계획:

${current}

## 해야 할 일

1. **페이지 구조 요약 표**에서 본문(BODY) 또는 반복 행(ROW) 컨테이너를 고른다.
2. 그 판단을 아래 형식으로 \`candidate.json\`에 저장한다.
3. **거기서 턴을 끝낸다.** 심사는 바깥에서 돌고 결과가 \`VERDICT.md\`로 들어온다.
4. 거절이면 \`VERDICT.md\`를 읽고 \`candidate.json\`을 고쳐 다시 저장한다. **최대 ${MAX_ATTEMPTS}회.**

🔴 **셸(Bash)을 쓰지 않는다.** 파일 읽기·쓰기 도구만 쓴다 — 셸을 쓰면 승인 다이얼로그에서
멈추고, 여기에는 그 다이얼로그에 답해 줄 사람이 없어 작업이 통째로 버려진다.

### candidate.json 형식

\`\`\`json
${CANDIDATE_TEMPLATE}
\`\`\`

- \`fieldType\`은 \`TITLE\` \`DATE\` \`BODY\` \`ATTACHMENT\` \`LINK\` \`ROW\` 중 하나다.
- \`TITLE\`·\`DATE\`는 \`instruction: { "source": "metadata" }\` 로 두면 엔진이 og·JSON-LD에서 뽑는다.
- \`BODY\`·\`ROW\`는 \`instruction: { "selector": "..." }\` 이며 **CSS selector 하나**다.
  - \`ROW\`의 selector는 **행 하나**를 가리킨다(행 목록 전체가 아니다).
- \`rationale\`은 왜 그 selector인지다. **비면 관문이 거절한다.**
- id·지문·다이제스트는 **적지 않는다.** 관문이 찍는다.

### 🔴 selector는 노이즈를 걷어낸 뒤의 DOM에서 평가된다

\`snapshot.html\`은 원본이지만, 계획을 실행할 때는 **아래 영역을 먼저 지운 DOM**에 selector를
건다. 원본 기준으로 \`nth-of-type\`·\`nth-child\` 위치를 세면 **실행 때 다른 요소를 가리킨다.**

- 항상 지움: \`${NEVER_TEXT}\`
- 대체로 지움: \`${MAYBE_NOISE.join('`, `')}\`
  (단, 하나가 페이지 텍스트의 40% 이상을 지우면 본문을 삼킨 것으로 보고 건너뛴다)

**id·class로 짚는 selector를 쓴다.** 위치로 세는 selector는 마지막 수단이며, 쓸 거라면
지워지는 형제들을 빼고 세야 한다.

## 🔴 하지 말 것

- **엔진 코드를 고치지 않는다.** 이 작업의 산출물은 계획 JSON 하나뿐이다.
- **정답을 찾아 읽지 않는다.** 코퍼스 정답 파일을 뒤져 맞추면 측정이 무의미해진다.
- **\`candidate.json\` 말고 다른 것을 만들지 않는다.** 이 작업의 통로는 그 파일 하나다.
- 🔴 **\`snapshot.html\`을 고치지 않는다.** 읽기 편하게 줄바꿈을 정리하는 것도 안 된다 — 판단
  근거를 손대면 그 위의 결론을 믿을 수 없다(2026-09-05 실측: 실제로 이렇게 편집했다).
- 관문이 3회 거절하면 더 시도하지 말고 **무엇이 왜 안 되는지 한 문단으로 정리하고 끝낸다.**
  같은 시도를 반복하는 것은 개선이 아니다.
`;
}
