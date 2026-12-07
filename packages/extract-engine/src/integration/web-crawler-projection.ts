/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { ExtractionPlan, FieldPlan } from '../engine/extraction-plan.js';
import type { PageSnapshot } from '../engine/snapshot.js';

/**
 * 기존 크롤러 설정의 **모양만** 옮긴 것.
 *
 * 🔴 **`@autocast/web-crawler`를 import 하지 않는다.** 그 패키지에 의존하면
 * `WebCrawlerConfig`·`browserOptions` 계약이 엔진 코어로 새어 들어온다 — 두 패키지를 별개로
 * 둔 이유가 무너진다. 구조가 같아 그대로 넘길 수 있으면 충분하다.
 */
export interface ProjectedExtractionSpec {
  readonly selector: string;
  readonly attributeSelectorMode?: 'SELF' | 'PARENT';
  readonly contentType: 'TEXT' | 'HTML' | 'LINK' | 'IMAGE' | 'FILE';
  readonly dataName: string;
  readonly dataType: 'STRING';
  readonly dataKey: string;
}

export interface ProjectedCollectionConfig {
  readonly selector: string;
  readonly contentType: 'TEXT';
  readonly dataName: string;
  readonly dataKey: string;
  readonly extractionSpecs: readonly ProjectedExtractionSpec[];
}

export interface ProjectedWebCrawlerConfig {
  readonly title: string;
  readonly url: string;
  readonly collectionConfigs: readonly ProjectedCollectionConfig[];
}

/**
 * 투영하며 **버려진 것**.
 *
 * 🔴 **조용히 버리면 이 작업의 산출물이 사라진다.** 투영이 안 되는 것이 곧 기존 구조를 버릴
 * 근거이므로, 무엇이 왜 안 옮겨졌는지가 남아야 한다.
 */
export interface ProjectionLoss {
  /** 무엇을 잃었나 */
  readonly what: string;
  /** 왜 옮길 수 없나 */
  readonly why: string;
  /** 관련 필드 키. 계획 전체에 걸린 것이면 비운다. */
  readonly fieldKey?: string;
}

export interface ProjectionResult {
  readonly config: ProjectedWebCrawlerConfig;
  readonly losses: readonly ProjectionLoss[];
}

/** 지시에서 selector를 꺼낸다. 메타데이터 전략이면 selector가 없다. */
function selectorOf(instruction: unknown): string | undefined {
  const value = (instruction as { selector?: unknown } | null)?.selector;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * 필드 하나를 옮기며 잃은 것을 모은다.
 *
 * 🔴 **기존 구조에는 신뢰도·근거·대안 후보를 놓을 자리가 아예 없다.** 이 셋이 없으면
 * "이 값을 믿어도 되는가"를 호출자도 사람도 판단할 수 없다 — 엔진이 별도 계약을 둔 이유다.
 */
function lossesOfField(field: FieldPlan): ProjectionLoss[] {
  const losses: ProjectionLoss[] = [
    {
      what: `신뢰도 ${field.chosen.confidence.toFixed(2)}`,
      why: '기존 구조에 신뢰도를 담을 자리가 없다 — fail-closed 판정 근거가 사라진다',
      fieldKey: field.key,
    },
    {
      what: '판단 근거',
      why: '`description`은 사람이 쓰는 메모라 엔진 판단 근거를 담는 자리가 아니다',
      fieldKey: field.key,
    },
  ];

  if (field.alternatives.length > 0) {
    losses.push({
      what: `대안 후보 ${field.alternatives.length}개`,
      why: '기존 구조는 필드당 selector 하나만 갖는다 — 사람이 콘솔에서 고를 대상이 사라진다',
      fieldKey: field.key,
    });
  }

  return losses;
}

/** 필드 하나를 기존 추출 스펙으로 옮긴다. 옮길 수 없으면 `undefined`. */
function toSpec(field: FieldPlan): ProjectedExtractionSpec | undefined {
  const selector = selectorOf(field.chosen.instruction);

  switch (field.fieldType) {
    case 'TITLE':
      // 🔴 마지막 `[attr]`가 속성 이름이라 `[content]`를 붙여야 값이 나온다.
      return {
        selector: 'meta[property="og:title"][content]',
        attributeSelectorMode: 'SELF',
        contentType: 'TEXT',
        dataName: '제목',
        dataType: 'STRING',
        dataKey: 'title',
      };
    case 'DATE':
      return {
        selector: 'meta[property="article:published_time"][content]',
        attributeSelectorMode: 'SELF',
        contentType: 'TEXT',
        dataName: '발행시각',
        dataType: 'STRING',
        dataKey: 'publishedAt',
      };
    case 'BODY':
      return selector === undefined
        ? undefined
        : {
            selector,
            // HTML로 받는다 — TEXT는 한 덩어리라 문단 경계가 사라진다.
            contentType: 'HTML',
            dataName: '본문',
            dataType: 'STRING',
            dataKey: 'body',
          };
    default:
      return undefined;
  }
}

/**
 * 계획을 기존 크롤러 설정으로 투영한다.
 *
 * 🔴 **투영이 목적이 아니라 "무엇이 안 옮겨지는가"를 드러내는 것이 목적이다.** 기존 구조에
 * 맞추려고 엔진 설계를 굽히지 않는다 — 옮길 수 없는 것이 나오면 그것이 곧 기존 구조를 버릴
 * 근거다(업무 지침).
 */
export function projectToWebCrawlerConfig(plan: ExtractionPlan, snapshot: PageSnapshot): ProjectionResult {
  const losses: ProjectionLoss[] = [
    {
      what: `계획 다이제스트 ${plan.digest}`,
      why: '결과에 어떤 계획으로 나왔는지 찍을 자리가 없다 — 회귀 분석이 성립하지 않는다',
    },
  ];

  const specs: ProjectedExtractionSpec[] = [];

  for (const field of plan.fields) {
    losses.push(...lossesOfField(field));

    if (field.fieldType === 'ROW') {
      // 🔴 엔진의 행 필드는 **동적 규칙**이다 — 셀을 순서대로 읽되 빈 셀과 제목 중복을
      // 건너뛴다. 정적 selector 목록으로는 이 규칙을 표현할 수 없고, 열 위치를 박으면
      // 셀이 하나 비는 행에서 값이 통째로 밀린다(스팀 차트 100행 중 26행).
      losses.push({
        what: '반복 행의 동적 셀 매핑',
        why: '정적 selector로는 "빈 셀 건너뛰고 제목 중복 제거"를 표현할 수 없다',
        fieldKey: field.key,
      });
      continue;
    }

    const spec = toSpec(field);
    if (spec === undefined) {
      losses.push({
        what: `${field.fieldType} 필드`,
        why: 'selector가 없거나 기존 구조에 대응하는 추출 방식이 없다',
        fieldKey: field.key,
      });
      continue;
    }

    if (field.fieldType === 'BODY') {
      losses.push({
        what: '본문 블록 배열',
        why: '기존 구조는 본문을 한 덩어리로만 낸다 — "잘렸는지"와 "광고가 섞였는지"가 한 값으로 뭉개진다',
        fieldKey: field.key,
      });
    }

    specs.push(spec);
  }

  return {
    config: {
      title: `추출 엔진 투영 · ${snapshot.id}`,
      url: snapshot.finalUrl,
      collectionConfigs: [
        {
          // 🔴 `body`가 아니라 문서 뿌리다. 컬렉션 노드 안에서만 `find`가 돌기 때문에
          // `body`로 두면 `<head>`의 `og:` 메타데이터에 닿지 못한다(실측 확인).
          selector: 'html',
          contentType: 'TEXT',
          dataName: '문서',
          dataKey: 'document',
          extractionSpecs: specs,
        },
      ],
    },
    losses,
  };
}
