/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { load } from 'cheerio';
import type { Element } from 'domhandler';
import type { GoldenAnswer, TextBlock } from '../corpus/golden.js';
import type { ExtractionPlan } from '../engine/extraction-plan.js';
import type { ExtractionOutcome, Extractor } from '../engine/outcome.js';
import type { PageSnapshot } from '../engine/snapshot.js';
import { denoiseBlocks } from './block-noise.js';
import { toBlocks } from './blocks.js';
import { judgePageState } from './page-state.js';
import { rowElementsFromSelector, rowsFromElements } from './rows.js';
import { pickDate, pickTitle, stripNoise } from './structural-extractor.js';

/**
 * 행 하나를 남길지 판정하는 **소비자 정책**.
 *
 * 🔴 **선별은 계획에 두지 않는다.** 계획은 **지문 하나에 하나**뿐이라, 같은 페이지를 서로
 * 다른 조건으로 쓰는 두 소비자가 생기는 순간 담을 자리가 없다 — 인베스팅 경제 캘린더가
 * 정확히 그런 대상이다(엔진 283행 = 전체 이벤트, 어떤 설정은 그중 휴일 6건만 쓴다).
 *
 * 🔴 **엔진은 조건의 뜻을 모른다.** 판정을 통째로 밖에서 받아 조건 문법(`CONTAINS`·`REGEX`)이
 * 엔진 계약으로 새지 않게 한다.
 */
export type RowFilter = (row: { readonly outerHtml: string; readonly innerHtml: string }) => boolean;

/** 계획 지시에서 selector를 꺼낸다. 모양이 다르면 실행할 수 없다. */
function selectorOf(instruction: unknown): string | undefined {
  const value = (instruction as { selector?: unknown } | null)?.selector;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * 저장된 계획을 실행한다.
 *
 * 🔴 **여기에는 탐색이 없다.** 어느 컨테이너가 본문인지 다시 판단하지 않고 계획에 적힌
 * selector를 그대로 쓴다 — 그래서 **결정적이고 토큰이 들지 않는다.** 계획을 엔진의 산출물로
 * 둔 이유가 이것이다.
 *
 * 🔴 **계획이 안 맞으면 조용히 빈 결과를 내지 않고 fail-closed 한다.** 사이트가 개편돼
 * selector가 아무것도 못 찾는 상황이 정확히 그 경우다.
 */
export class PlanExtractor implements Extractor {
  readonly name = 'plan';

  /**
   * @param rowFilter 소비자가 건 행 선별. 안 넘기면 나온 행을 전부 낸다.
   */
  constructor(
    private readonly plan: ExtractionPlan,
    private readonly rowFilter?: RowFilter,
  ) {}

  async extract(snapshot: PageSnapshot): Promise<ExtractionOutcome> {
    const $ = load(snapshot.html);
    // 🔴 분석과 같은 순서여야 한다 — 메타데이터를 먼저 읽고 노이즈를 걷어낸다.
    // `stripNoise`가 `<script>`를 지워 JSON-LD가 사라지기 때문이다.
    const metaTitle = pickTitle($);
    const metaDate = pickDate($);
    stripNoise($);

    const pageState = judgePageState($, snapshot);
    const base = {
      planId: this.plan.id,
      planDigest: this.plan.digest,
      plan: this.plan,
      noiseRegions: [] as string[],
      runtimeAiCalls: 0,
    };

    if (pageState.verdict === 'OFF_TARGET') {
      return { ...base, pageState, failClosed: true, failClosedReason: 'OFF_TARGET', values: {}, fieldConfidences: {} };
    }

    // 🔴 값을 담을 필드가 하나도 없는 계획은 실행할 수 없다. 통과시키면 빈 결과가 성공으로 나간다.
    if (!this.plan.fields.some((field) => field.fieldType === 'BODY' || field.fieldType === 'ROW')) {
      return {
        ...base,
        pageState,
        failClosed: true,
        failClosedReason: 'NO_PLAN',
        values: {},
        fieldConfidences: {},
      };
    }

    const values: GoldenAnswer = {};
    const fieldConfidences: Record<string, number> = {};
    const missing: string[] = [];

    for (const field of this.plan.fields) {
      const confidence = field.chosen.confidence;

      if (field.fieldType === 'TITLE') {
        const title = metaTitle;
        if (title !== undefined) {
          Object.assign(values, { title });
          fieldConfidences['title'] = confidence;
        } else {
          missing.push('title');
        }
        continue;
      }

      if (field.fieldType === 'DATE') {
        const publishedAt = metaDate;
        if (publishedAt !== undefined) {
          Object.assign(values, { publishedAt });
          fieldConfidences['publishedAt'] = confidence;
        } else {
          missing.push('publishedAt');
        }
        continue;
      }

      const selector = selectorOf(field.chosen.instruction);
      if (selector === undefined) {
        missing.push(field.key);
        continue;
      }

      if (field.fieldType === 'BODY') {
        const container = $(selector)
          .toArray()
          .find((node): node is Element => typeof (node as Partial<Element>).tagName === 'string');
        const blocks: readonly TextBlock[] =
          container === undefined ? [] : denoiseBlocks(toBlocks($, container)).kept;

        if (blocks.length > 0) {
          Object.assign(values, { body: blocks });
          fieldConfidences['body'] = confidence;
        } else {
          missing.push('body');
        }
        continue;
      }

      if (field.fieldType === 'ROW') {
        const matched = rowElementsFromSelector($, selector);

        // 🔴 **"계획이 깨져서 0행"과 "조건에 맞는 것이 없어서 0행"을 가른다.** 안 가르면
        // 선별 조건이 아무것도 남기지 않은 정상 결과가 fail-closed로 새어 나가고, 반대로
        // 계획이 깨진 것을 정상 빈 결과로 넘기게 된다.
        if (matched.length === 0) {
          missing.push('rows');
          continue;
        }

        const kept =
          this.rowFilter === undefined
            ? matched
            : matched.filter((row) =>
                this.rowFilter!({ outerHtml: $.html($(row)), innerHtml: $(row).html() ?? '' }),
              );

        // 🔴 공용 링크 판정의 모집단은 **선별 전** 행이다 — 선별 뒤 집합에서 재면 한 행만
        // 남았을 때 그 행의 진짜 링크가 공용으로 걸려 제목·링크가 통째로 사라진다.
        Object.assign(values, { rows: rowsFromElements($, kept, matched) });
        fieldConfidences['rows'] = confidence;
      }
    }

    // 🔴 계획에 있던 필드를 못 채웠으면 계획이 깨진 것이다. 통과시키면 조용한 실패가 된다.
    const gating = Object.entries(fieldConfidences)
      .filter(([key]) => key !== 'rows')
      .map(([, value]) => value);
    const failClosed = missing.length > 0 || gating.length === 0;

    return {
      ...base,
      pageState,
      failClosed,
      failClosedReason: failClosed ? 'LOW_CONFIDENCE' : undefined,
      values,
      fieldConfidences,
    };
  }
}
