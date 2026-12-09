/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { CheerioWebCrawlerExtractor } from './core/cheerio/cheerio-web-crawler-extractor.class.js';
import { PuppeteerBrowserLauncher } from './core/puppeteer-browser-adapter.js';
import { DefaultWebCrawlerResultTransformer } from './core/web-crawler-result-transformer.class.js';
import { applyArgsToUrl } from './utils/string.util.js';
import type { BrowserLauncher } from './core/browser-port.js';
import type { ExtractionObservation, ExtractorKind } from './core/extract-engine-extractor.class.js';
import type { DocumentTableHeader } from './types/document.type.js';
import type {
  BrowserOptions,
  CollectionResult,
  ExtractionResult,
  NavigationObservation,
  WebCrawlerConfig,
} from './types/web-crawler.type.js';
import { executeWebCrawler } from './web-crawler-runtime.js';
import type { LoginKeyProvider } from './core/login.js';
import type { CrawlRequestGuard } from './core/web-crawler.class.js';

/**
 * 시험 수집 상한.
 *
 * 🔴 **저장을 안 한다고 부담이 없는 것이 아니다.** 결과가 남지 않을 뿐 **실제로 외부 사이트에
 * 접속한다** — draft가 무한 페이지를 돌거나 몇 분씩 붙잡고 있게 두지 않는다.
 *
 * 🔴 **한 벌만 둔다.** HTTP·CLI·MCP가 각자 상한을 가지면 "화면에서는 됐는데 MCP로는 다르게
 * 돈다"가 된다.
 */
export const PREVIEW_LIMITS = {
  /** 설정의 timeout이 이보다 크면 깎는다. */
  timeoutMs: 60_000,
  /** `paginationSpec.limit`을 이 값으로 덮는다. 시험 수집은 "되는지" 보는 것이지 다 긁는 게 아니다. */
  paginationPages: 2,
  /** 수집 하나에서 돌려줄 최대 행 수. 넘으면 잘라내고 `truncated`로 알린다. */
  rows: 50,
} as const;

/**
 * 엔진 방식이 이 수집을 어떻게 판정했는지.
 *
 * 🔴 **행 수·값만으로는 엔진을 평가할 수 없다.** 값이 그럴듯해도 신뢰도가 낮으면 fail-closed
 * 대상이고, 계획이 아예 없어 0행이 나온 것과 계획이 있는데 못 뽑은 것은 전혀 다른 사건이다 —
 * 그 차이를 여기서만 볼 수 있다.
 */
export interface PreviewExtraction extends Omit<ExtractionObservation, 'dataKey' | 'baselineExtractions'> {
  /** 가장 낮은 필드 신뢰도. 뽑은 필드가 없으면 `null`. */
  readonly lowestConfidence: number | null;
}

/**
 * 같은 DOM에서 설정 방식이 낸 표. 엔진 방식으로 돌 때만 온다.
 *
 * 🔴 **같은 페이지 로드에서 나와야 비교가 성립한다.** 방식을 바꿔 두 번 접속해 재면 사이트가
 * 그사이 바뀌었는지 방식이 다른 건지 갈리지 않는다.
 *
 * ⚠️ **추출 단계까지만 비교한다.** `LINK` 후속 수집·페이지네이션은 수집 단계라 여기 없다 —
 * 그 둘은 어느 방식이든 그대로 돌기 때문에 비교 대상이 아니다.
 */
export interface PreviewComparison {
  readonly rowCount: number;
  readonly truncated: boolean;
  readonly headers: readonly DocumentTableHeader[];
  readonly data: readonly Record<string, unknown>[];
}

/** 시험 수집한 수집 하나. 저장된 결과 화면과 같은 표 구조를 쓴다. */
export interface PreviewCollection {
  readonly dataKey: string;
  readonly dataName: string;
  readonly contentType: CollectionResult['contentType'];
  /**
   * 🔴 **행 수를 명시적으로 낸다.** 30행이 1행으로 뭉개지는 결함은 값만 보면 정상으로 보인다 —
   * 숫자가 눈앞에 있어야 그 자리에서 드러난다.
   */
  readonly rowCount: number;
  /** 상한에 걸려 잘렸는가. 잘린 것을 안 알리면 행 수가 거짓말이 된다. */
  readonly truncated: boolean;
  readonly headers: readonly DocumentTableHeader[];
  readonly data: readonly Record<string, unknown>[];
  readonly requestedUrl?: string;
  /**
   * 실제로 도달한 주소.
   *
   * 🔴 요청한 URL과 다르면 대기열·오류 페이지로 튕긴 것이다 — 추출이 "성공"으로 끝나도 그
   * 결과는 쓸 수 없다.
   */
  readonly finalUrl?: string;
  readonly statusCode?: number | null;
  /** 도달한 화면의 보이는 글 앞부분(최대 500자) — 접속 제한·캡차·로그인 안내를 사람이 바로 읽게 한다. */
  readonly pageText?: string;
  /** 요청한 곳과 다른 데 도달했는가. 호출자가 이 값 하나로 경고할 수 있다. */
  readonly redirected?: boolean;
  /** 엔진 방식으로 돌았을 때의 판정. 설정 방식이면 없다. */
  readonly extraction?: PreviewExtraction;
  /** 엔진 방식으로 돌았을 때 같은 DOM에서 설정 방식이 낸 표. */
  readonly comparison?: PreviewComparison;
}

/** 시험 수집 결과. 🔴 결과 id가 없다 — 아무것도 저장하지 않기 때문이다. */
export interface PreviewResult {
  readonly title: string;
  readonly url: string;
  readonly elapsedMs: number;
  readonly totalRowCount: number;
  readonly collections: readonly PreviewCollection[];
  /** 적용된 상한. 호출자가 "왜 여기까지만 나왔나"를 설명할 수 있어야 한다. */
  readonly limits: typeof PREVIEW_LIMITS;
  /**
   * 무엇이 값을 뽑았는가.
   *
   * 🔴 **응답에 반드시 싣는다.** 안 실으면 화면에서 토글을 바꾼 뒤 표가 그대로일 때 그것이
   * "방식이 안 바뀐 것"인지 "바뀌었는데 결과가 같은 것"인지 알 수 없다.
   */
  readonly extractor: ExtractorKind;
}

/** 시험 수집 실행 입력. */
export interface PreviewWebCrawlerOptions {
  config: WebCrawlerConfig;
  args?: Record<string, unknown>;
  launcher?: BrowserLauncher;
  browserOptions?: BrowserOptions;
  /** 요청마다 주소를 보는 가드 — `executeWebCrawler`의 `requestGuard`로 넘어간다. */
  requestGuard?: CrawlRequestGuard;
  /** 로그인 화면을 알아챘을 때 키를 내주는 쪽 — `executeWebCrawler`의 `loginKeys`로 넘어간다. */
  loginKeys?: LoginKeyProvider;
  /**
   * 추출을 무엇이 하는가. 🔴 **기본은 `config`** — 안 고르면 지금과 완전히 같게 돈다.
   *
   * `engine`이면 저장된 계획으로 뽑고, **같은 DOM에서 설정 방식도 함께 돌려** 나란히 낸다.
   */
  extractor?: ExtractorKind;
  /** 추출이 끝난 원본 수집 결과를 받는다 — 호출자가 수집 작업과 같은 성공 판정을 태우려고 쓴다. */
  onCollections?: (collections: CollectionResult[]) => void;
}

/**
 * draft 설정에 시험 수집 상한을 씌운다.
 *
 * 🔴 **원본을 고치지 않는다.** 사용자가 저장할 설정은 그대로여야 한다 — 여기서 깎은 값이
 * 저장되면 "시험은 됐는데 저장하니 다르게 돈다"가 된다.
 */
export function applyPreviewLimits(config: WebCrawlerConfig): WebCrawlerConfig {
  return {
    ...config,
    timeout: Math.min(config.timeout ?? PREVIEW_LIMITS.timeoutMs, PREVIEW_LIMITS.timeoutMs),
    collectionConfigs: config.collectionConfigs.map((collection) =>
      collection.paginationSpec === undefined
        ? collection
        : {
            ...collection,
            paginationSpec: {
              ...collection.paginationSpec,
              limit: Math.min(
                collection.paginationSpec.limit ?? PREVIEW_LIMITS.paginationPages,
                PREVIEW_LIMITS.paginationPages,
              ),
            },
          },
    ),
  };
}

/**
 * 두 주소가 **실질적으로 다른 곳**인가.
 *
 * 🔴 **문자열 비교로는 안 된다.** 브라우저가 `https://example.com`을 `https://example.com/`으로
 * 정규화하는 것만으로 "다른 데 도달했다"가 떠서, 끝 슬래시가 없는 설정마다 경고가 울렸다 —
 * 매번 우는 늑대가 되면 사람이 무시하게 되고, 그러면 **진짜 대기열 리다이렉트를 놓친다**
 * (2026-09-06, 브라우저로 확인).
 *
 * origin·경로·질의만 본다. 조각(#)은 서버 리다이렉트가 아니다.
 */
export function isDifferentDestination(requestedUrl: string, finalUrl: string): boolean {
  const normalize = (raw: string): string | null => {
    try {
      const url = new URL(raw);
      return `${url.origin}${url.pathname.replace(/\/$/u, '')}${url.search}`;
    } catch {
      return null;
    }
  };

  const requested = normalize(requestedUrl);
  const final = normalize(finalUrl);

  // 파싱이 안 되면 판단을 지어내지 않고 원문 그대로 비교한다.
  return requested === null || final === null ? requestedUrl !== finalUrl : requested !== final;
}

/**
 * 크롤링 결과와 도달 관측을 응답으로 조립한다.
 *
 * 브라우저를 띄우지 않는 순수 함수로 둔 이유: **행 수·잘림·리다이렉트 판정이 이 기능의 핵심**
 * 인데 실행 경로에 묻어 두면 브라우저 없이 확인할 수 없다.
 */
export function toPreviewResult(input: {
  readonly draft: WebCrawlerConfig;
  readonly collections: readonly CollectionResult[];
  readonly navigations: ReadonlyMap<string, NavigationObservation>;
  /** 엔진 방식으로 돌았을 때의 수집별 판정. 설정 방식이면 비어 있다. */
  readonly extractions?: ReadonlyMap<string, ExtractionObservation>;
  readonly extractor?: ExtractorKind;
  readonly args?: Record<string, unknown>;
  readonly elapsedMs: number;
}): PreviewResult {
  const transformer = new DefaultWebCrawlerResultTransformer();

  const collections = input.collections.map((collection) => {
    const table = transformer.process(collection.extractions) ?? { headers: [], data: [] };
    const navigation = input.navigations.get(collection.dataKey);
    const observation = input.extractions?.get(collection.dataKey);

    return {
      dataKey: collection.dataKey,
      dataName: collection.dataName,
      contentType: collection.contentType,
      rowCount: table.data.length,
      truncated: table.data.length > PREVIEW_LIMITS.rows,
      headers: table.headers,
      data: table.data.slice(0, PREVIEW_LIMITS.rows),
      ...(navigation === undefined
        ? {}
        : {
            requestedUrl: navigation.requestedUrl,
            finalUrl: navigation.finalUrl,
            statusCode: navigation.statusCode,
            ...(navigation.pageText === undefined ? {} : { pageText: navigation.pageText }),
            redirected: isDifferentDestination(navigation.requestedUrl, navigation.finalUrl),
          }),
      ...(observation === undefined ? {} : toExtractionView(observation, transformer)),
    };
  });

  return {
    title: input.draft.title,
    url: applyArgsToUrl(input.draft.url, input.args),
    elapsedMs: input.elapsedMs,
    totalRowCount: collections.reduce((sum, collection) => sum + collection.rowCount, 0),
    collections,
    limits: PREVIEW_LIMITS,
    extractor: input.extractor ?? 'config',
  };
}

/** 엔진 관측을 응답 모양으로 옮긴다. 비교 표는 같은 변환기를 써 두 방식이 같은 표로 읽힌다. */
function toExtractionView(
  observation: ExtractionObservation,
  transformer: DefaultWebCrawlerResultTransformer,
): { readonly extraction: PreviewExtraction; readonly comparison?: PreviewComparison } {
  const { dataKey, baselineExtractions, ...rest } = observation;
  void dataKey;

  const confidences = Object.values(observation.fieldConfidences);

  return {
    extraction: {
      ...rest,
      // 🔴 가장 낮은 필드가 그 수집의 신뢰도다. 평균을 내면 무너진 필드 하나가 묻힌다.
      lowestConfidence: confidences.length === 0 ? null : Math.min(...confidences),
    },
    ...(baselineExtractions === undefined ? {} : { comparison: toComparison(baselineExtractions, transformer) }),
  };
}

function toComparison(
  extractions: ExtractionResult[][],
  transformer: DefaultWebCrawlerResultTransformer,
): PreviewComparison {
  const table = transformer.process(extractions) ?? { headers: [], data: [] };

  return {
    rowCount: table.data.length,
    truncated: table.data.length > PREVIEW_LIMITS.rows,
    headers: table.headers,
    data: table.data.slice(0, PREVIEW_LIMITS.rows),
  };
}

/**
 * 저장하지 않고 draft 설정을 그대로 실행한다.
 *
 * 🔴 **어떤 영속화도 하지 않는다.** 결과 row·버전 증가·파일 저장이 없다 — 설정을 고치는 루프가
 * 매번 DB를 더럽히던 것이 이 기능의 존재 이유다.
 *
 * 🔴 **진짜 설정 그대로 돈다.** 매크로·`browserOptions`를 포함하므로 대기열로 튕기거나 로그인이
 * 막히면 **그 자리에서 드러난다** — 저장·실행·화면 이동을 거친 뒤에야 알던 것과 다르다.
 *
 * 🔴 **후속 링크 프로필 해석기를 넘기지 않는다.** 시험 수집이 프로필 저장소를 건드리면
 * "아무것도 저장하지 않는다"가 깨진다.
 *
 * 🔴 **엔진 방식도 아무것도 저장하지 않는다.** 계획을 새로 만들지도 재분석 큐에 넣지도 않는다 —
 * 계획이 없으면 fail-closed 하고 판정만 응답에 싣는다. 큐에 넣는 것은 관측을 받은 호출자의 일이다.
 */
export async function previewWebCrawler({
  config,
  args,
  launcher = new PuppeteerBrowserLauncher(),
  browserOptions,
  requestGuard,
  loginKeys,
  extractor = 'config',
  onCollections,
}: PreviewWebCrawlerOptions): Promise<PreviewResult> {
  const draft = applyPreviewLimits({ ...config, args });
  const navigations = new Map<string, NavigationObservation>();
  const extractions = new Map<string, ExtractionObservation>();
  const startedAt = Date.now();

  const collections = await executeWebCrawler({
    config: draft,
    launcher,
    ...(browserOptions === undefined ? {} : { browserOptions }),
    ...(requestGuard === undefined ? {} : { requestGuard }),
    ...(loginKeys === undefined ? {} : { loginKeys }),
    onNavigation: (observation) => navigations.set(observation.dataKey, observation),
    extractor,
    ...(extractor === 'engine'
      ? {
          onExtraction: (observation) => extractions.set(observation.dataKey, observation),
          // 🔴 비교는 **같은 DOM**에서 나와야 한다. 방식을 바꿔 두 번 접속하면 사이트가 그사이
          // 바뀌었는지 방식이 다른 건지 갈리지 않는다 — cheerio라 네트워크가 더 붙지 않는다.
          baselineExtractor: new CheerioWebCrawlerExtractor(),
        }
      : {}),
  });

  onCollections?.(collections);

  return toPreviewResult({
    draft,
    collections,
    navigations,
    extractions,
    extractor,
    args,
    elapsedMs: Date.now() - startedAt,
  });
}
