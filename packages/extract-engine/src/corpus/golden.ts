/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { CorpusExpectation, CorpusPageType, GoldenSource } from './field-type.js';

/**
 * 본문을 이루는 텍스트 블록 하나. 대체로 문단 하나에 대응한다.
 *
 * 본문 정답을 한 덩어리 문자열이 아니라 **블록 배열**로 두는 이유는 지표 때문이다.
 * 광고·메뉴 문단이 섞이면 그 블록이 곧바로 false positive가 되어 **노이즈 제거 품질이
 * precision으로 정확히 측정된다.** 한 덩어리로 두면 "본문이 잘렸는지"와 "광고가
 * 섞였는지"가 하나의 숫자로 뭉개진다.
 */
export interface TextBlock {
  /** 블록의 텍스트. 비교 전에 정규화하므로 여기서는 원문 그대로 둔다. */
  readonly text: string;
}

/** 목록형 페이지의 행 하나. 필드 키는 그 목록이 정의한다. */
export interface GoldenRow {
  readonly fields: Readonly<Record<string, string | null>>;
}

/**
 * 한 표본의 정답.
 *
 * 필드가 `undefined`면 **그 페이지에 그 필드가 없다**는 뜻이고, 그 필드는 채점에서
 * 제외된다. 값이 있어야 하는데 못 뽑은 것과 애초에 없는 것을 구분하기 위함이다.
 */
export interface GoldenAnswer {
  readonly title?: string;
  /** ISO 8601 문자열. 비교는 파싱한 시각 값으로 한다. */
  readonly publishedAt?: string;
  readonly body?: readonly TextBlock[];
  /** 첨부·데이터 파일 URL 집합 */
  readonly attachments?: readonly string[];
  readonly links?: readonly string[];
  /** 목록형에서만 채운다 */
  readonly rows?: readonly GoldenRow[];
}

/**
 * 코퍼스 표본 하나.
 *
 * 측정 기준은 **저장된 스냅샷**이다. 라이브 페이지로 재면 엔진이 좋아진 건지 사이트가
 * 바뀐 건지 갈리지 않는다.
 */
export interface CorpusEntry {
  readonly id: string;
  /** 스냅샷을 뜬 원래 주소. 식별자가 아니라 참고용이다 — 계획은 지문에 붙는다. */
  readonly url: string;
  readonly pageType: CorpusPageType;
  readonly expectation: CorpusExpectation;
  readonly goldenSource: GoldenSource;
  /**
   * 사람이 정답을 검수했는가.
   *
   * 🔴 `false`면 기준선 계산에서 제외된다. {@link selectScorable} 참고.
   */
  readonly reviewed: boolean;
  /** `expectation`이 `FAIL_CLOSED`면 비워 둔다. */
  readonly golden?: GoldenAnswer;
  /**
   * 이 표본이 왜 이렇게 분류됐는지.
   *
   * 유형만으로는 설명이 안 되는 표본이 있다 — 예를 들어 매크로 없이 접근하면 대기열로
   * 튕기는 페이지는 `MACRO_REQUIRED`가 아니라 `FAILURE_CASE`로 담기는데, 그 경위를 안 적으면
   * 다음 사람이 잘못 분류됐다고 판단해 되돌린다.
   */
  readonly note?: string;
  /**
   * 정답 초안에서 걷어낸 블록과 그 이유.
   *
   * 🔴 **지운 것을 남기지 않으면 검수자가 정답이 왜 그 모양인지 알 수 없다.** 과잉 제거를
   * 되돌리려면 무엇이 왜 빠졌는지가 보여야 한다.
   */
  readonly draftRemoved?: readonly { readonly reason: string; readonly text: string }[];
}

/**
 * 기준선에 넣을 표본만 고른다.
 *
 * 🔴 **미검수 정답은 기준선을 오염시킨다.** 기존 크롤러 결과를 초안으로 재활용하는 경로가
 * 있는 이상, 검수되지 않은 정답이 섞이면 그 오류가 이후 모든 회귀 비교의 기준이 된다.
 * 제외된 건수는 호출자가 보고에 함께 실어야 한다 — 조용히 빼면 표본이 줄어든 것을 모른다.
 */
export function selectScorable(entries: readonly CorpusEntry[]): {
  readonly scorable: readonly CorpusEntry[];
  readonly excluded: readonly CorpusEntry[];
} {
  const scorable: CorpusEntry[] = [];
  const excluded: CorpusEntry[] = [];

  for (const entry of entries) {
    if (entry.reviewed) {
      scorable.push(entry);
    } else {
      excluded.push(entry);
    }
  }

  return { scorable, excluded };
}
