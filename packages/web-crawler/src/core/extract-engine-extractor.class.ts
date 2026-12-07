/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { markHiddenElements } from '@autocast/browser';
import {
  findPlan,
  PlanExtractor,
  producedKeys,
  resolveColumns,
  resolveCorpusDir,
  toFingerprint,
} from '@autocast/extract-engine';
import type {
  ExtractionOutcome,
  FailClosedReason,
  GoldenAnswer,
  OutputSchema,
  PageSnapshot,
  PageStateJudgement,
  ResolvedColumn,
} from '@autocast/extract-engine';
import { v7 as uuid } from 'uuid';
import { CollectionConfig, ExtractionResult } from '../types/web-crawler.type.js';
import { matchesFilterSpecs } from './filter-spec.js';
import { WebCrawlerExtractor } from './web-crawler-extractor.class.js';
import type { CrawlerPage } from './browser-port.js';

/**
 * 추출을 무엇이 하는가.
 *
 * 🔴 **기본은 `config`다.** 안 고르면 지금과 완전히 같게 돈다 — 운영 설정 23건이 쓰는 경로라
 * 기본값을 바꾸는 순간 되돌리기 비싸다.
 */
export type ExtractorKind =
  /** 사람이 등록한 `extractionSpecs`. `CheerioWebCrawlerExtractor` */
  | 'config'
  /** 추출 엔진이 만든 `ExtractionPlan`. `ExtractEngineExtractor` */
  | 'engine';

/**
 * 엔진 방식이 수집 하나를 어떻게 판정했는지에 대한 관측.
 *
 * 🔴 **`ExtractionResult`에는 이 넷(신뢰도·판정·근거·계획 다이제스트) 중 하나도 놓을 자리가
 * 없다.** 계약을 넓히면 저장 스키마·응답 DTO·콘솔까지 번지므로, 도달 주소를
 * `NavigationObservation`으로 뺀 것과 같은 방식으로 계약 밖에 둔다 — **구독하지 않는 호출자는
 * 아무것도 안 바뀐다.**
 */
export interface ExtractionObservation {
  /** 어느 수집인가. `CollectionConfig.dataKey`다. */
  dataKey: string;
  /**
   * 이 페이지의 지문. 계획은 URL이 아니라 여기에 붙는다.
   *
   * 계획을 못 찾았을 때 **무엇으로 찾았는지**가 남아야 커버리지를 셀 수 있다.
   */
  fingerprint: string;
  /** 어떤 계획으로 나왔는가. 계획이 없었으면 `null`. */
  planId: string | null;
  /** 🔴 계획 내용의 해시. 없으면 무엇이 바뀌어 결과가 달라졌는지 이을 수 없다. */
  planDigest: string | null;
  /** 자동 통과하지 않고 사람·재분석 경로로 넘겼는가 */
  failClosed: boolean;
  failClosedReason?: FailClosedReason;
  /** 목표 페이지인가에 대한 판정과 근거 */
  pageState: PageStateJudgement;
  /** 필드 키별 신뢰도 */
  fieldConfidences: Readonly<Record<string, number>>;
  /** 이 실행에서 AI를 부른 횟수. 🔴 기대값은 0이다. */
  runtimeAiCalls: number;
  /**
   * 정확 일치가 아니라 **골격 유사도**로 붙은 계획인가.
   *
   * 🔴 **근사로 붙었다는 사실을 안 남기면 조용한 오적용을 사후에 못 잡는다.** 지문이 같아서
   * 붙은 것과 비슷해서 붙은 것은 신뢰 수준이 다르다.
   */
  approximatePlanMatch?: boolean;
  /** 엔진이 낸 행 수. fail-closed면 0이다. */
  rowCount: number;
  /**
   * 행으로 냈기 때문에 표에 싣지 못한 문서 필드.
   *
   * 🔴 **조용히 버리지 않는다.** 한 수집은 표 하나이므로 목록과 문서를 같은 표에 섞을 수 없다 —
   * 무엇이 빠졌는지가 보여야 "엔진이 못 뽑았다"와 "표에 자리가 없었다"가 갈린다.
   */
  droppedFields?: readonly string[];
  /**
   * 계획의 이름 계약(`outputSchema`)이 요구했는데 이번 결과에 없던 출처.
   *
   * 🔴 **빈 칸으로 채워 보내지 않는다.** 계약에 있는 열이 조용히 비면 소비 측은 "오늘은 값이
   * 없다"와 "계획이 깨졌다"를 구분하지 못한다 — 이름을 붙였다는 이유로 결함이 숨는 것이
   * 이름을 안 붙인 것보다 나쁘다.
   */
  missingColumns?: readonly string[];
  /**
   * 같은 DOM에서 설정 방식이 낸 결과. 비교 대상을 안 넘겼으면 없다.
   *
   * 🔴 **같은 페이지 로드에서 나와야 비교가 성립한다.** 두 번 접속해 재면 사이트가 그사이
   * 바뀌었는지 방식이 다른 건지 갈리지 않는다.
   */
  baselineExtractions?: ExtractionResult[][];
}

/**
 * 수집마다 엔진의 판정을 알려받는다.
 *
 * 반환 계약(`ExtractionResult[][]`)을 그대로 두는 이유는 `NavigationObserver`와 같다 — 기존
 * 호출자와 CLI를 깨지 않으면서 필요한 쪽만 구독하게 하려는 것이다.
 */
export type ExtractionObserver = (observation: ExtractionObservation) => void;

/** `ExtractEngineExtractor` 생성 입력. */
export interface ExtractEngineExtractorOptions {
  /** 계획 저장소 루트. 기본은 `AUTOCAST_EXTRACT_CORPUS_DIR` 또는 `.extract-corpus`다. */
  root?: string;
  /**
   * 설정의 URL(args 적용 후).
   *
   * 🔴 **판정이 "요청한 페이지가 아니라 홈으로 돌아왔다"를 잡는 유일한 단서다.** 안 넘기면
   * 도달 주소와 같아져 그 검사가 통째로 죽는다.
   */
  requestedUrl?: string;
  onExtraction?: ExtractionObserver;
  /**
   * 같은 DOM에서 나란히 돌릴 설정 방식 추출기.
   *
   * 안 넘기면 엔진만 돈다 — 비교는 실측용이므로 기본으로 두 번 일하지 않는다.
   */
  baseline?: WebCrawlerExtractor;
}

/**
 * 이름 계약이 없을 때 붙이는 기본 이름. 역할이 고정된 키에만 있다.
 *
 * 🔴 **이것은 계약이 아니라 초안이다.** 소비 파이프라인이 의존하는 진짜 이름은 계획의
 * `outputSchema`가 소유한다 — 여기에 사이트별 이름을 늘리면 크롤러 코드가 사이트를 아는
 * 정적 방식으로 되돌아간다.
 */
const DEFAULT_FIELD_NAMES: Readonly<Record<string, string>> = {
  title: '제목',
  link: '링크',
  publishedAt: '발행시각',
  body: '본문',
};

/** 문서형 결과의 열 순서. 계획이 낸 것만 싣는다. */
const DOCUMENT_FIELDS = ['title', 'publishedAt', 'body'] as const;

/** 본문 블록을 한 칸에 담는다. 문단 경계를 빈 줄로 남긴다. */
function toBodyValue(blocks: GoldenAnswer['body']): string {
  return (blocks ?? []).map((block) => block.text).join('\n\n');
}

/**
 * 열 하나를 크롤러 칸으로 만든다.
 *
 * 🔴 **`contentType`은 바뀐 이름이 아니라 출처(`from`)로 정한다.** `link`를 `기사주소`로
 * 바꿨다고 후속 수집이 그 칸을 못 알아보면 **이름을 바꾼 대가로 `LINK` 후속 수집이 죽는다** —
 * 이름은 표시이고 역할은 출처가 갖는다.
 */
function toCell(column: ResolvedColumn, value: string): ExtractionResult {
  return {
    id: uuid(),
    parentId: null,
    contentType: column.from === 'link' ? 'LINK' : 'TEXT',
    dataName: column.name,
    dataType: 'STRING',
    dataKey: column.key,
    dataOriginValue: value,
    dataValue: value,
  };
}

/**
 * 엔진이 뽑은 값을 크롤러 결과 계약으로 옮긴다.
 *
 * 🔴 **열 이름은 계획의 `outputSchema`가 정한다.** 없으면 엔진 키(`title`·`field1..N`)가
 * 그대로 나가 지금과 완전히 같다 — 이름 계약을 붙이는 것은 계획 단위 결정이고, 안 붙인
 * 대상의 동작을 바꾸지 않는다.
 *
 * 🔴 **행마다 열이 다를 수 있다.** 표 변환기가 `extractions[0]`으로 머리글을 만들기 때문에
 * 열을 맞추지 않으면 **첫 행에 없던 값이 표에서 통째로 사라진다.**
 */
function toExtractionResults(
  values: GoldenAnswer,
  schema?: OutputSchema,
): {
  readonly extractions: ExtractionResult[][];
  readonly droppedFields: readonly string[];
  /** 계약에 있는데 이번 결과에 없던 출처. 조용히 빈 칸으로 내지 않는다. */
  readonly missingColumns: readonly string[];
} {
  /**
   * 🔴 **행이 0개인 것과 목록이 아닌 것은 다르다.** 선별 조건이 아무것도 남기지 않으면
   * `rows`는 빈 배열이고, 그때 문서 분기로 새면 **목록 페이지가 제목·본문 한 줄짜리 표로
   * 둔갑한다**(테스트가 잡았다). 유형은 개수가 아니라 **행 필드의 유무**로 가른다.
   */
  const rows = values.rows;

  // 남은 행이 없으면 어떤 열이 나왔을지 알 수 없다 — 계약이 요구한 출처를 "없다"고 보고하면
  // 정상 결과에 거짓 경보가 붙는다.
  if (rows !== undefined && rows.length === 0) {
    return { extractions: [], droppedFields: [], missingColumns: [] };
  }

  const resolved = resolveColumns(producedKeys(values), schema);
  const missing = resolved.missing;
  // 이름 계약이 지어 준 이름이 우선이고, 없는 열에만 기본 이름을 붙인다.
  const columns = resolved.columns.map((column) =>
    column.named ? column : { ...column, name: DEFAULT_FIELD_NAMES[column.from] ?? column.name },
  );

  if (rows !== undefined) {
    return {
      extractions: rows.map((row) => columns.map((column) => toCell(column, row.fields[column.from] ?? ''))),
      // 목록으로 낸 페이지에도 제목·본문 계획이 함께 있는 경우가 흔하다. 표는 하나뿐이라 못 싣는다.
      droppedFields: DOCUMENT_FIELDS.filter((key) => values[key] !== undefined),
      missingColumns: missing,
    };
  }

  const cells = columns.map((column) =>
    toCell(column, column.from === 'body' ? toBodyValue(values.body) : String(values[column.from as 'title'] ?? '')),
  );

  return { extractions: cells.length === 0 ? [] : [cells], droppedFields: [], missingColumns: missing };
}

/**
 * 저장된 계획으로 값을 뽑는 추출기.
 *
 * 🔴 **cheerio를 버리는 것이 아니다.** 엔진도 크롤러와 같은 cheerio로 DOM을 조회하며 바뀌는
 * 것은 **selector의 출처**뿐이다 — 사람이 등록한 `extractionSpecs` 대신 엔진이 만든
 * `ExtractionPlan`을 쓴다. 실행은 양쪽 모두 결정적이고 토큰이 들지 않는다.
 *
 * 🔴 **크롤 도중에 분석하지 않는다.** 지문에 맞는 계획이 없으면 그 자리에서 fail-closed 하고
 * 판정을 관측자로 낸다 — 분석은 오프라인 워커의 일이라 실행 경로에 AI가 없다.
 *
 * ⚠️ **설정의 Converter가 돌지 않는다.** 엔진은 `title`·`body`·`rows`처럼 자기 필드 이름으로
 * 값을 내고 Converter는 설정의 `extractionSpec` 하나하나에 붙어 있어 대응이 없다 — 두 방식의
 * 값을 나란히 비교할 때 **변환 단계가 다르다는 것**을 모르면 엔진이 틀린 것으로 읽힌다
 * (운영 설정에 `REPLACE` 41건·`DATETIME` 2건이 있다).
 *
 * 🔴 **아무것도 저장하지 않는다.** 계획을 새로 만들지도, 재분석 큐에 넣지도 않는다. 첫 통로가
 * 저장이 없는 시험 수집(preview)이라 여기서 파일을 쓰면 그 성질이 깨진다 — 큐에 넣는 것은
 * 관측을 받은 호출자가 정한다.
 */
export class ExtractEngineExtractor implements WebCrawlerExtractor {
  private readonly root: string;

  constructor(private readonly options: ExtractEngineExtractorOptions = {}) {
    this.root = options.root ?? resolveCorpusDir();
  }

  public async process(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<ExtractionResult[][]> {
    const snapshot = await this.toSnapshot(page, collectionConfig);
    const fingerprint = toFingerprint(snapshot);
    const outcome = await this.run(snapshot, fingerprint, collectionConfig);

    // 🔴 fail-closed면 값을 내보내지 않는다. 반쯤 뽑은 값을 통과시키면 그것이 이 도메인의 최대
    // 실패 모드인 "조용한 성공"이 된다 — 판정과 근거는 관측으로 나간다.
    const { extractions, droppedFields, missingColumns } = outcome.failClosed
      ? {
          extractions: [] as ExtractionResult[][],
          droppedFields: [] as readonly string[],
          missingColumns: [] as readonly string[],
        }
      : toExtractionResults(outcome.values, outcome.plan?.outputSchema);

    const baselineExtractions = await this.options.baseline?.process(page, collectionConfig);

    this.options.onExtraction?.({
      dataKey: collectionConfig.dataKey,
      fingerprint,
      planId: outcome.planId,
      planDigest: outcome.planDigest,
      failClosed: outcome.failClosed,
      ...(outcome.failClosedReason === undefined ? {} : { failClosedReason: outcome.failClosedReason }),
      pageState: outcome.pageState,
      fieldConfidences: outcome.fieldConfidences,
      runtimeAiCalls: outcome.runtimeAiCalls,
      rowCount: extractions.length,
      // 계획 지문이 이 페이지 지문과 다르면 근사 조회로 붙은 것이다.
      ...(outcome.planId !== null && outcome.planId !== fingerprint ? { approximatePlanMatch: true } : {}),
      ...(droppedFields.length === 0 ? {} : { droppedFields }),
      ...(missingColumns.length === 0 ? {} : { missingColumns }),
      ...(baselineExtractions === undefined ? {} : { baselineExtractions }),
    });

    return extractions;
  }

  private async toSnapshot(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<PageSnapshot> {
    const finalUrl = page.url();

    /**
     * 🔴 **코퍼스 스냅샷과 같은 표시를 남긴다.** 캡처는 화면에 안 보이는 요소를 표시해 두는데
     * 여기서 안 하면 **같은 페이지인데 코퍼스에서는 지워지는 문구가 운영 실행에서는 값에
     * 섞인다** — 두 경로가 갈리면 코퍼스에서 잰 수치가 운영을 설명하지 못한다.
     */
    await markHiddenElements(page);

    return {
      id: collectionConfig.dataKey,
      requestedUrl: this.options.requestedUrl ?? finalUrl,
      finalUrl,
      // 상태를 모르면 0으로 둔다 — 400 이상만 오류로 보므로 판정을 지어내지 않는다.
      statusCode: page.lastResponseStatus() ?? 0,
      redirectChain: [],
      html: await page.content(),
      capturedAt: new Date().toISOString(),
    };
  }

  /**
   * 지문에 맞는 계획을 찾아 실행한다.
   *
   * 🔴 **분석기 판이 다른 계획은 재사용하지 않는다.** 계획은 캐시이고 캐시는 만든 코드가
   * 바뀌면 무효다 — 옛 판단을 계속 실행하면 엔진을 고쳐도 결과가 그대로다. 그 판정은
   * `findPlan`이 소유한다 — 여기서 따로 하면 실행 경로가 코퍼스와 갈린다.
   */
  private async run(
    snapshot: PageSnapshot,
    fingerprint: string,
    collectionConfig: CollectionConfig,
  ): Promise<ExtractionOutcome> {
    // 🔴 정확 일치가 빗나가도 골격 유사도로 되찾는다. 페이지 골격은 시점마다 몇 개씩 흔들리고
    // 지문은 토큰 하나에 통째로 바뀐다 — 정확 일치만 보면 같은 페이지인데 계획을 못 찾는다.
    const found = await findPlan(this.root, snapshot);

    if (found === undefined) {
      return {
        planId: null,
        planDigest: null,
        pageState: { verdict: 'ON_TARGET', reason: `계획 없음 (${fingerprint})` },
        failClosed: true,
        failClosedReason: 'NO_PLAN' satisfies FailClosedReason,
        values: {},
        fieldConfidences: {},
        noiseRegions: [],
        runtimeAiCalls: 0,
      };
    }

    /**
     * 🔴 **선별은 설정이 소유한다.** 계획은 지문 하나에 하나뿐이라 같은 페이지를 다른 조건으로
     * 쓰는 두 소비자를 담을 자리가 없다 — 인베스팅 경제 캘린더가 그렇다(엔진 283행 = 전체
     * 이벤트, 설정은 `CONTAINS "휴일"`로 6건만 쓴다). 판정은 설정 방식과 **같은 함수**를
     * 쓴다 — 두 벌이면 같은 설정이 방식에 따라 다른 행을 남긴다.
     */
    const filterSpecs = collectionConfig.filterSpecs;
    const rowFilter =
      filterSpecs === undefined || filterSpecs.length === 0
        ? undefined
        : (row: { readonly outerHtml: string; readonly innerHtml: string }) =>
            matchesFilterSpecs(row, filterSpecs);

    return await new PlanExtractor(found, rowFilter).extract(snapshot);
  }
}
