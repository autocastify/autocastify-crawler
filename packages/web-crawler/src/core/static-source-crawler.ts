/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-04
 */
import type {
  CollectionConfig,
  CollectionResult,
  ExtractionResult,
  ExtractionSpec,
  AndroidSourceSpec,
  NavigationObserver,
  WebCrawlerConfig,
} from '../types/web-crawler.type.js';
import { CheerioWebCrawlerExtractor } from './cheerio/cheerio-web-crawler-extractor.class.js';
import { CollectionSelectorNotFoundError } from './collection-selector.js';
import { fetchSourceText, SourceFetchError } from './fetch-source.js';
import { ApiKeyMissingError, type LoginKeyProvider } from './login.js';
import { extractJsonCollection, parseJsonPath } from './json-extractor.js';

const DEFAULT_TIMEOUT_MS = 15_000;

/** 브라우저 없는 소스에서 쓸 수 없는 기능을 설정이 쓸 때 던진다 — 조용히 무시하지 않는다. */
export class UnsupportedSourceFeatureError extends Error {
  override readonly name = 'SOURCE_FEATURE_UNSUPPORTED';
  readonly code = 'SOURCE_FEATURE_UNSUPPORTED';

  constructor(
    readonly sourceType: string,
    readonly problems: string[],
  ) {
    super(`소스 종류 ${sourceType}에서는 쓸 수 없는 설정입니다: ${problems.join('; ')}`);
  }
}

const RECORDING_ONLY_ACTIONS = new Set(['record', 'mark', 'focus', 'capture']);

/** `ANDROID` 소스 설정의 빠진 것·모순을 사람 말로 돌려준다. */
function findAndroidSourceProblems(android: AndroidSourceSpec | undefined): string[] {
  if (android === undefined) return ['source.android(앱 설정)가 없습니다'];
  const problems: string[] = [];
  if (android.package !== undefined && android.url !== undefined) problems.push('source.android의 package와 url은 함께 쓸 수 없습니다');
  (android.steps ?? []).forEach((step, offset) => {
    if (RECORDING_ONLY_ACTIONS.has(step.action)) problems.push(`source.android.steps ${offset + 1}번 '${step.action}'은(는) 녹화 전용 단계라 크롤 소스에서 쓸 수 없습니다`);
  });
  return problems;
}

const hasFollowUp = (spec: ExtractionSpec): boolean =>
  spec.discovery !== undefined || (spec.extractionSpecs?.length ?? 0) > 0;

/**
 * 브라우저 없는 소스(`HTML`·`RSS`·`ANDROID`)에서 쓸 수 없는 설정을 찾아 사람 말로 돌려준다. 없으면 빈 배열.
 * 매크로(페이지 조작)·페이지네이션·LINK 후속 수집은 브라우저가 있어야 한다. `JSON`은 아직 지원하지 않는다.
 */
export function findUnsupportedStaticFeatures(config: Pick<WebCrawlerConfig, 'source' | 'macroSpecs' | 'collectionConfigs'>): string[] {
  const type = config.source?.type ?? 'BROWSER';
  if (type === 'BROWSER') return [];
  const problems: string[] = type === 'ANDROID' ? findAndroidSourceProblems(config.source?.android) : [];
  if ((config.macroSpecs?.length ?? 0) > 0) problems.push('최상위 macroSpecs(매크로)');
  for (const collection of config.collectionConfigs ?? []) {
    if ((collection.macroSpecs?.length ?? 0) > 0) problems.push(`'${collection.dataKey}'의 macroSpecs(매크로)`);
    if (type === 'JSON' && (collection.filterSpecs?.length ?? 0) > 0) problems.push(`'${collection.dataKey}'의 filterSpecs(필터)`);
    if (collection.paginationSpec !== undefined) problems.push(`'${collection.dataKey}'의 paginationSpec(페이지네이션)`);
    if (collection.extractionSpecs.some(hasFollowUp)) problems.push(`'${collection.dataKey}'의 LINK 후속 수집(extractionSpecs 중첩·discovery)`);
  }
  return problems;
}

export interface CrawlStaticSourceOptions {
  config: WebCrawlerConfig;
  onNavigation?: NavigationObserver;
  fetchImpl?: typeof fetch;
  /** 요청 머리의 `{{key:이름}}` 값을 내주는 쪽(쓰는 앱이 자기 키 저장소로 꽂는다). */
  keys?: LoginKeyProvider;
}

/** 요청 머리 값에 적는 키 자리표시다 — `{{key:API_NAVER_ID}}`. 🔴 `API_` 이름만 받는다(`LOGIN_` 비밀번호가 머리로 새지 않게). */
const KEY_PLACEHOLDER = /\{\{key:(API_[A-Za-z0-9_]+)\}\}/g;

/**
 * 머리 값의 키 자리표시를 키 값으로 바꾼다. 자리표시가 든 머리는 `secretHeaders`로, 나머지는 `headers`로 나눈다.
 * 키가 없으면 공급자가 사람에게 청하고 `ApiKeyMissingError`(이름만)로 끝난다. 🔴 값은 어디에도 남기지 않는다.
 */
async function resolveHeaderKeys(
  headers: Record<string, string> | undefined,
  keys: LoginKeyProvider | undefined,
  context: { host: string; title: string },
): Promise<{ headers: Record<string, string>; secretHeaders: Record<string, string> }> {
  const plain: Record<string, string> = {};
  const templated: Record<string, string> = {};
  const names = new Set<string>();
  for (const [name, value] of Object.entries(headers ?? {})) {
    const found = [...value.matchAll(KEY_PLACEHOLDER)].map((m) => m[1] as string);
    if (found.length === 0) plain[name] = value;
    else {
      templated[name] = value;
      for (const key of found) names.add(key);
    }
  }
  if (names.size === 0) return { headers: plain, secretHeaders: {} };
  const wanted = [...names];
  const result = keys?.secrets === undefined ? ({ status: 'missing', missing: wanted } as const) : await keys.secrets(wanted, context);
  if (result.status === 'missing') throw new ApiKeyMissingError(result.missing);
  const secretHeaders: Record<string, string> = {};
  for (const [name, value] of Object.entries(templated)) secretHeaders[name] = value.replace(KEY_PLACEHOLDER, (_m, key: string) => result.values[key] ?? '');
  return { headers: plain, secretHeaders };
}

const removePostProcessing = (extractions: ExtractionResult[][]): ExtractionResult[][] =>
  extractions.map((group) =>
    group.map((extraction) => {
      const rest = { ...extraction };
      delete rest.postProcessing;
      return rest;
    }),
  );

/**
 * `HTML`·`RSS`·`JSON` 소스를 브라우저 없이 수집한다. 주소를 한 번 받아 모든 컬렉션이 같은 문서를 읽는다.
 * 결과 모양은 브라우저 수집과 같아(`CollectionResult[]`) 저장·품질 평가를 그대로 탄다.
 */
export async function crawlStaticSource({ config, onNavigation, fetchImpl, keys }: CrawlStaticSourceOptions): Promise<CollectionResult[]> {
  const type = config.source?.type ?? 'BROWSER';
  const problems = findUnsupportedStaticFeatures(config);
  if (problems.length > 0) throw new UnsupportedSourceFeatureError(type, problems);

  const collections = config.collectionConfigs ?? [];
  if (collections.length === 0) return [];

  const timeoutMs = config.timeout !== undefined && config.timeout > 0 ? config.timeout : DEFAULT_TIMEOUT_MS;
  const resolved = await resolveHeaderKeys(config.source?.headers, keys, { host: new URL(config.url).host, title: config.title });
  const fetched = await fetchSourceText({
    url: config.url,
    headers: resolved.headers,
    ...(Object.keys(resolved.secretHeaders).length === 0 ? {} : { secretHeaders: resolved.secretHeaders }),
    timeoutMs,
    ...(fetchImpl === undefined ? {} : { fetchImpl }),
  });

  let jsonRoot: unknown;
  if (type === 'JSON') {
    try {
      jsonRoot = JSON.parse(fetched.text);
    } catch {
      throw new SourceFetchError(config.url, fetched.status, 'JSON이 아닌 응답입니다', true);
    }
    for (const collection of collections) {
      parseJsonPath(collection.selector);
      for (const spec of collection.extractionSpecs) parseJsonPath(spec.selector);
    }
  }

  const extractor = new CheerioWebCrawlerExtractor(undefined, { xml: type === 'RSS' });
  const page = { content: async () => fetched.text } as unknown as Parameters<CheerioWebCrawlerExtractor['process']>[0];

  const results: CollectionResult[] = [];
  for (const collection of collections) {
    onNavigation?.({ dataKey: collection.dataKey, requestedUrl: config.url, finalUrl: fetched.finalUrl, statusCode: fetched.status });
    const extractions = type === 'JSON' ? extractJsonCollection(jsonRoot, collection as CollectionConfig) : await extractor.process(page, collection as CollectionConfig);
    if (extractions.length === 0) {
      throw new CollectionSelectorNotFoundError(collection.selector, collection.dataKey, fetched.finalUrl, `${type} 문서에 일치하는 ${type === 'JSON' ? '경로가' : '요소가'} 없습니다`);
    }
    results.push({
      dataKey: collection.dataKey,
      contentType: collection.contentType,
      createdAt: new Date(),
      dataName: collection.dataName,
      extractions: removePostProcessing(extractions),
    });
  }
  return results;
}
