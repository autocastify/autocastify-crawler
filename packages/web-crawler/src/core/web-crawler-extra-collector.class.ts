/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import pLimit from 'p-limit';
import { v7 as uuid } from 'uuid';
import {
  AppliedExtractionProfile,
  CollectionResult,
  ExtraExtractionDiscoverySpec,
  ExtractionResult,
  ExtractionSpec,
  RequiredWebCrawlerConfig,
  RequiredWebCrawlerSpec,
  WebCrawlerConfig,
} from '../types/web-crawler.type.js';
import { UnsafeRedirectError, isSafeCrawlUrl } from './content-analysis/url-safety.js';
import { crawl } from '../web-crawler.js';
import type { CrawlerBrowser } from './browser-port.js';

/** WebCrawlerExtraCollector 공개 계약을 정의한다. */
export interface WebCrawlerExtraCollector {
  process(extractions: ExtractionResult[][]): Promise<ExtractionResult[][]>;
}

/** 동적으로 발견한 후속 링크 추출 설정이다. */
export interface ResolvedExtraExtractionProfile {
  profile: AppliedExtractionProfile;
  extractionSpecs: ExtractionSpec[];
}

/** 후속 링크의 영속 추출 프로필을 해결하는 애플리케이션 포트다. */
export interface ExtraExtractionProfileResolver {
  resolve(request: {
    browser: CrawlerBrowser;
    discovery: ExtraExtractionDiscoverySpec;
    url: string;
  }): Promise<ResolvedExtraExtractionProfile | null>;
  report?(request: {
    browser: CrawlerBrowser;
    collections?: CollectionResult[];
    error?: unknown;
    profile: AppliedExtractionProfile;
    url: string;
  }): Promise<ResolvedExtraExtractionProfile | void>;
}

type WebCrawlerExtraCollectorConfig = WebCrawlerConfig & RequiredWebCrawlerConfig;

interface ResolvedExtraWebCrawlerConfig {
  config: WebCrawlerExtraCollectorConfig;
  domainConcurrency?: number;
  domainKey?: string;
  profile?: AppliedExtractionProfile;
}

interface ExtraWebCrawlerResult {
  collections: CollectionResult[];
  errorCode?: string;
  profile?: AppliedExtractionProfile;
  status: 'SUCCEEDED' | 'FAILED';
}

/** DefaultWebCrawlerExtraCollector 구현을 제공한다. */
export class DefaultWebCrawlerExtraCollector implements WebCrawlerExtraCollector {
  private readonly domainLimiters = new Map<string, ReturnType<typeof pLimit>>();
  private readonly defaultCollectionConfig = {
    selector: 'body',
    contentType: 'CONTENT',
    dataName: 'content',
    dataKey: 'content',
  };

  constructor(
    private readonly _browser: CrawlerBrowser,
    private readonly _webCrawlerSpec: RequiredWebCrawlerSpec,
    private readonly _limiter: ReturnType<typeof pLimit>,
    private readonly _profileResolver?: ExtraExtractionProfileResolver,
  ) {}

  private async createExtraWebCrawlerConfigs(
    extractions: ExtractionResult[][],
  ): Promise<Record<string, ResolvedExtraWebCrawlerConfig>> {
    const extraWebCrawlerConfigs: Record<string, ResolvedExtraWebCrawlerConfig> = {};
    const dynamicLinkCounts = new Map<string, number>();
    const unsafeUrls = await this.findUnsafeUrls(extractions);
    const resolveExtraction = async (extraction: ExtractionResult): Promise<void> => {
        if (!extraction.dataValue || extraction.contentType !== 'LINK' || !extraction.postProcessing) {
          return;
        }

        const { dataValue, postProcessing } = extraction;
        extraction.extraCrawl = { status: 'PENDING', sourceUrl: dataValue };

        /**
         * 🔴 **이 주소는 우리가 고른 것이 아니라 크롤 대상 페이지가 준 것이다.**
         * 후속 수집은 남이 쓴 페이지에서 주운 링크로 다시 접속하는 동작이고, 로컬에서 돌면
         * 사내망·`localhost`에 그대로 닿는다 — 스킴·자격증명·사설 주소를 여기서 막는다.
         *
         * 🔴 **판정은 미리 끝내 두고 여기서는 동기로 본다.** 여기에 `await`를 넣으면 바로 아래
         * 도메인 상한 카운팅 앞에서 실행이 갈라져 **어느 링크가 상한에 걸리는지가 실행마다
         * 달라진다**(테스트가 잡았다, 2026-09-06).
         *
         * ⚠️ 리다이렉트로 사설 주소에 도달하는 것은 아직 막지 못한다(요청 단계 가드 미적용).
         */
        if (unsafeUrls.has(dataValue)) {
          extraction.extraCrawl.status = 'SKIPPED';
          extraction.extraCrawl.errorCode = 'UNSAFE_URL';
          return;
        }
        let extractionSpecs = postProcessing.extractionSpecs ?? [];
        let profile: AppliedExtractionProfile | undefined;
        let domainKey: string | undefined;
        let domainConcurrency: number | undefined;

        const usesAiContent = postProcessing.discovery?.enabled
          && postProcessing.discovery.profileType === 'WEB_PAGE_CONTENT';
        if ((extractionSpecs.length === 0 || usesAiContent) && postProcessing.discovery?.enabled && this._profileResolver) {
          domainKey = this.domainKey(dataValue);
          const maxLinks = this.boundedInteger(postProcessing.discovery.maxLinksPerDomain, 20, 1, 100);
          const currentCount = dynamicLinkCounts.get(domainKey) ?? 0;
          if (currentCount >= maxLinks) {
            extraction.extraCrawl.status = 'SKIPPED';
            extraction.extraCrawl.errorCode = 'MAX_LINKS_PER_DOMAIN';
            return;
          }
          dynamicLinkCounts.set(domainKey, currentCount + 1);
          domainConcurrency = this.boundedInteger(postProcessing.discovery.maxConcurrencyPerDomain, 2, 1, 10);
          const resolved = await this._profileResolver.resolve({
            browser: this._browser,
            discovery: postProcessing.discovery,
            url: dataValue,
          });
          extractionSpecs = resolved?.extractionSpecs ?? [];
          profile = resolved?.profile;
        }

        if (extractionSpecs.length === 0) {
          extraction.extraCrawl.status = 'SKIPPED';
          extraction.extraCrawl.errorCode = 'EXTRACTION_PROFILE_NOT_RESOLVED';
          return;
        }

        const restWebCrawlerSpec = { ...this._webCrawlerSpec };
        delete restWebCrawlerSpec.macroSpecs;

        const config = {
          ...restWebCrawlerSpec,
          url: dataValue,
          collectionConfigs: [
            {
              ...this.defaultCollectionConfig,
              extractionSpecs,
            },
          ],
        } as WebCrawlerExtraCollectorConfig;

        extraWebCrawlerConfigs[postProcessing.targetId] = { config, domainConcurrency, domainKey, profile };
    };
    const groupedDynamicLinks = new Map<string, ExtractionResult[]>();
    const immediateLinks: ExtractionResult[] = [];

    extractions.flat().forEach((extraction) => {
      const discovery = extraction.postProcessing?.discovery;
      if (
        extraction.dataValue
        && extraction.contentType === 'LINK'
        && extraction.postProcessing
        && ((extraction.postProcessing.extractionSpecs?.length ?? 0) === 0
          || discovery?.profileType === 'WEB_PAGE_CONTENT')
        && discovery?.enabled
        && this._profileResolver
      ) {
        const groupKey = `${discovery.profileType}:${this.domainKey(extraction.dataValue)}:${this.urlVariant(extraction.dataValue)}`;
        const group = groupedDynamicLinks.get(groupKey) ?? [];
        group.push(extraction);
        groupedDynamicLinks.set(groupKey, group);
        return;
      }
      immediateLinks.push(extraction);
    });

    await Promise.all([
      ...immediateLinks.map(resolveExtraction),
      ...[...groupedDynamicLinks.values()].map(async ([representative, ...remaining]) => {
        await resolveExtraction(representative);
        await Promise.all(remaining.map(resolveExtraction));
      }),
    ]);

    return extraWebCrawlerConfigs;
  }

  /**
   * 후속 수집 대상 중 열면 안 되는 주소를 미리 골라 둔다.
   *
   * 한 번에 판정해 두는 이유는 성능이 아니라 **결정성**이다 — 링크마다 검사하면 도메인 상한
   * 카운팅 앞에서 실행이 갈라진다.
   */
  private async findUnsafeUrls(extractions: ExtractionResult[][]): Promise<Set<string>> {
    const candidates = [
      ...new Set(
        extractions
          .flat()
          .filter((extraction) => extraction.contentType === 'LINK' && extraction.postProcessing && extraction.dataValue)
          .map((extraction) => extraction.dataValue as string),
      ),
    ];

    const verdicts = await Promise.all(candidates.map(async (url) => [url, await isSafeCrawlUrl(url)] as const));

    return new Set(verdicts.filter(([, safe]) => !safe).map(([url]) => url));
  }

  private boundedInteger(value: number | undefined, fallback: number, minimum: number, maximum: number): number {
    if (!Number.isInteger(value)) return fallback;
    return Math.min(maximum, Math.max(minimum, value as number));
  }

  private domainKey(value: string): string {
    try {
      return new URL(value).hostname.toLowerCase().replace(/^(?:www|m|mobile|amp)\./, '');
    } catch {
      return value;
    }
  }

  private urlVariant(value: string): 'AMP' | 'MOBILE' | 'DEFAULT' {
    try {
      const url = new URL(value);
      if (/^(?:amp)\./.test(url.hostname) || /(?:^|\/)amp(?:\/|$)/i.test(url.pathname)) return 'AMP';
      if (/^(?:m|mobile)\./.test(url.hostname) || /(?:^|\/)mobile(?:\/|$)/i.test(url.pathname)) return 'MOBILE';
      return 'DEFAULT';
    } catch {
      return 'DEFAULT';
    }
  }

  private domainLimiter(domainKey: string, concurrency: number): ReturnType<typeof pLimit> {
    const existing = this.domainLimiters.get(domainKey);
    if (existing) return existing;
    const limiter = pLimit(concurrency);
    this.domainLimiters.set(domainKey, limiter);
    return limiter;
  }

  private createExtractionIndexMap(extractions: ExtractionResult[][]): Map<string, number> {
    const extractionIndexMap = new Map<string, number>();

    extractions.forEach((extractionGroup, groupIndex) => {
      extractionGroup.forEach((extraction) => {
        if (extraction.id) extractionIndexMap.set(extraction.id, groupIndex);
      });
    });

    return extractionIndexMap;
  }

  private createExtraExtractions(
    extractionIndexMap: Map<string, number>,
    extractions: ExtractionResult[][],
    extraWebCrawlerResults: Record<string, ExtraWebCrawlerResult>,
  ): ExtractionResult[][] {
    Object.keys(extraWebCrawlerResults).forEach((parentId) => {
      const targetGroupIndex = extractionIndexMap.get(parentId);
      if (targetGroupIndex === undefined) return;

      const extraWebCrawlerResult = extraWebCrawlerResults[parentId];
      const parentExtraction = extractions[targetGroupIndex].find((extraction) => extraction.id === parentId);
      if (parentExtraction?.extraCrawl) {
        parentExtraction.extraCrawl = {
          ...parentExtraction.extraCrawl,
          status: extraWebCrawlerResult.status,
          ...(extraWebCrawlerResult.errorCode ? { errorCode: extraWebCrawlerResult.errorCode } : {}),
          ...(extraWebCrawlerResult.profile ? {
            finalUrl: extraWebCrawlerResult.profile.finalUrl,
            canonicalUrl: extraWebCrawlerResult.profile.canonicalUrl,
            profile: {
              id: extraWebCrawlerResult.profile.id,
              version: extraWebCrawlerResult.profile.version,
              profileKey: extraWebCrawlerResult.profile.profileKey,
            },
          } : {}),
        };
      }
      extraWebCrawlerResult.collections.forEach((result) => {
        const additionalExtractions = result.extractions.flat().map((extraction) => ({
          id: uuid(),
          ...extraction,
          parentId,
          ...(extraWebCrawlerResult.profile ? { extractionProfile: extraWebCrawlerResult.profile } : {}),
        }));
        extractions[targetGroupIndex].push(...additionalExtractions);
      });
    });

    return [...extractions];
  }

  public async process(extractions: ExtractionResult[][]): Promise<ExtractionResult[][]> {
    const extraWebCrawlerConfigs = await this.createExtraWebCrawlerConfigs(extractions);
    if (Object.keys(extraWebCrawlerConfigs).length === 0) return extractions;

    const extraWebCrawlerResults = await this.extraCrawlPages(this._browser, extraWebCrawlerConfigs);
    const extractionIndexMap = this.createExtractionIndexMap(extractions);
    return this.createExtraExtractions(extractionIndexMap, extractions, extraWebCrawlerResults);
  }

  /** 후속 페이지 한 건을 크롤링한다. 테스트에서는 이 실행 경계만 대체할 수 있다. */
  protected async crawlExtraPage(
    browser: CrawlerBrowser,
    config: WebCrawlerExtraCollectorConfig,
  ): Promise<CollectionResult[]> {
    /**
     * 🔴 **요청 단계 가드는 후속 수집에만 건다.** 주소를 크롤 대상 페이지가 고르는 유일한
     * 자리이며, 사전 검사(`findUnsafeUrls`)가 못 막는 **리다이렉트와 DNS 리바인딩**이 여기서
     * 걸린다. 최상위 설정 주소에 걸면 로컬 fixture 설정이 죽고 얻는 것이 없다.
     */
    return await crawl(browser, config, this._limiter, this._profileResolver, undefined, undefined, isSafeCrawlUrl);
  }

  private async extraCrawlPages(
    browser: CrawlerBrowser,
    webCrawlerConfigs: Record<string, ResolvedExtraWebCrawlerConfig>,
  ): Promise<Record<string, ExtraWebCrawlerResult>> {
    if (Object.keys(webCrawlerConfigs).length === 0) return {};

    const results = await Promise.all(
      Object.entries(webCrawlerConfigs).map(async ([key, resolved]) => {
        try {
          const result = resolved.domainKey && resolved.domainConcurrency
            ? await this.domainLimiter(resolved.domainKey, resolved.domainConcurrency)(
              async () => await this.crawlExtraPage(browser, resolved.config),
            )
            : await this.crawlExtraPage(browser, resolved.config);
          if (resolved.profile) {
            const recovered = await this.reportProfile({
              browser,
              collections: result,
              profile: resolved.profile,
              url: resolved.config.url,
            });
            if (recovered) {
              const retryConfig = {
                ...resolved.config,
                collectionConfigs: resolved.config.collectionConfigs.map((collection, index) =>
                  index === 0 ? { ...collection, extractionSpecs: recovered.extractionSpecs } : collection),
              };
              const retried = await this.crawlExtraPage(browser, retryConfig);
              await this.reportProfile({
                browser,
                collections: retried,
                profile: recovered.profile,
                url: resolved.config.url,
              });
              return { key, profile: recovered.profile, result: retried, status: 'SUCCEEDED' as const };
            }
          }
          return { key, profile: resolved.profile, result, status: 'SUCCEEDED' as const };
        } catch (error) {
          /**
           * 🔴 **가드에 걸린 링크 하나가 수집 전체를 죽이지 않는다.** 프로필이 없는 후속 수집은
           * 오류를 그대로 위로 던지는데, 그러면 **남의 페이지가 사설 주소로 한 번 보내는 것만으로
           * 나머지 수집이 통째로 실패한다** — 사전 검사가 `SKIPPED`로 끝내는 것과 같은 이유다.
           */
          if (error instanceof UnsafeRedirectError) {
            return { key, profile: resolved.profile, result: [], status: 'FAILED' as const, errorCode: error.name };
          }
          if (!resolved.profile) throw error;
          const recovered = await this.reportProfile({
            browser,
            error,
            profile: resolved.profile,
            url: resolved.config.url,
          });
          if (recovered) {
            try {
              const retryConfig = {
                ...resolved.config,
                collectionConfigs: resolved.config.collectionConfigs.map((collection, index) =>
                  index === 0 ? { ...collection, extractionSpecs: recovered.extractionSpecs } : collection),
              };
              const retried = await this.crawlExtraPage(browser, retryConfig);
              await this.reportProfile({
                browser,
                collections: retried,
                profile: recovered.profile,
                url: resolved.config.url,
              });
              return { key, profile: recovered.profile, result: retried, status: 'SUCCEEDED' as const };
            } catch (retryError) {
              await this.reportProfile({
                browser,
                error: retryError,
                profile: recovered.profile,
                url: resolved.config.url,
              });
            }
          }
          return {
            key,
            profile: resolved.profile,
            result: [],
            status: 'FAILED' as const,
            errorCode: error instanceof Error && error.name ? error.name : 'UNKNOWN_ERROR',
          };
        }
      }),
    );

    const resultMap: Record<string, ExtraWebCrawlerResult> = {};
    results.forEach(({ errorCode, key, profile, result, status }) => {
      resultMap[key] = { collections: result, errorCode, profile, status };
    });
    return resultMap;
  }

  private async reportProfile(
    request: Parameters<NonNullable<ExtraExtractionProfileResolver['report']>>[0],
  ): Promise<ResolvedExtraExtractionProfile | void> {
    try {
      return await this._profileResolver?.report?.(request);
    } catch (error) {
      console.warn('후속 링크 프로필 상태 보고에 실패했습니다.', error);
    }
  }
}
