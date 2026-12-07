/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-24
 */
import { AndroidDriverNotConfiguredError, type AndroidDriverStep, type AndroidSourceDevice, type AndroidSourceDriver } from './android-source-driver.js';
import type { AndroidCrawlStep, CollectionConfig, CollectionResult, ExtractionResult, NavigationObserver, WebCrawlerConfig } from '../types/web-crawler.type.js';
import { CheerioWebCrawlerExtractor } from './cheerio/cheerio-web-crawler-extractor.class.js';
import { CollectionSelectorNotFoundError } from './collection-selector.js';
import { findUnsupportedStaticFeatures, UnsupportedSourceFeatureError } from './static-source-crawler.js';

export const DEFAULT_ANDROID_SERIAL = 'emulator-5554';

export interface CrawlAndroidSourceOptions {
  config: WebCrawlerConfig;
  onNavigation?: NavigationObserver;
  /** 기기를 여는 구현이다. 없으면 {@link AndroidDriverNotConfiguredError}로 실패한다. */
  driver?: AndroidSourceDriver;
  onLog?: (message: string) => void;
}

const stripPostProcessing = (rows: ExtractionResult[][]): ExtractionResult[][] =>
  rows.map((row) =>
    row.map((extraction) => {
      const rest = { ...extraction };
      delete rest.postProcessing;
      return rest;
    }),
  );

/** `dumpsys window`의 `mCurrentFocus`에서 맨 앞 앱 패키지·액티비티를 읽는다. 읽지 못하면 null. */
export function parseFocusedApp(dumpsys: string): { package: string; activity: string } | null {
  const match = /mCurrentFocus=Window\{[^}]*\s([\w.]+)\/([\w.$]+)\}/.exec(dumpsys);
  return match ? { package: match[1] as string, activity: match[2] as string } : null;
}

/** 항목을 가리는 값이다 — `itemKey` 필드의 값, 없으면 행 전체의 값. */
const rowIdentity = (row: ExtractionResult[], itemKey: string | undefined): string => {
  const picked = itemKey === undefined ? row : row.filter((extraction) => extraction.dataKey === itemKey);
  return JSON.stringify((picked.length > 0 ? picked : row).map((extraction) => [extraction.dataKey, extraction.dataValue ?? extraction.dataOriginValue ?? null]));
};

/**
 * `ANDROID` 소스를 수집한다: 기기 잠금 → 앱 실행·이동 단계 → 화면마다 `uiautomator dump` → 기존 추출기(xml 모드)로 `collectionConfigs`
 * → `itemKey`(없으면 행 전체)로 겹친 항목 합치기. `scroll`이 있으면 넘기며 반복하고 새 항목이 없으면 멈춘다.
 * 결과 모양은 다른 소스와 같아 저장·품질 평가를 그대로 탄다.
 */
export async function crawlAndroidSource({ config, onNavigation, driver, onLog }: CrawlAndroidSourceOptions): Promise<CollectionResult[]> {
  const problems = findUnsupportedStaticFeatures(config);
  if (problems.length > 0) throw new UnsupportedSourceFeatureError('ANDROID', problems);
  const android = config.source?.android;
  if (android === undefined) throw new UnsupportedSourceFeatureError('ANDROID', ['source.android(앱 설정)가 없습니다']);
  if (driver === undefined) throw new AndroidDriverNotConfiguredError();
  const collections = config.collectionConfigs ?? [];
  if (collections.length === 0) return [];

  const activeDriver = driver;
  const steps: AndroidDriverStep[] = android.steps.map((step: AndroidCrawlStep, offset) => {
    const normalized: AndroidDriverStep = { ...step, index: offset + 1 };
    const problem = activeDriver.validateStep?.(normalized);
    if (problem !== undefined) throw new UnsupportedSourceFeatureError('ANDROID', [`source.android.steps ${offset + 1}번 '${step.action}': ${problem}`]);
    return normalized;
  });

  const log = onLog ?? (() => undefined);
  const serial = android.serial ?? process.env.AUTOCAST_ANDROID_SERIAL ?? DEFAULT_ANDROID_SERIAL;
  const extractor = new CheerioWebCrawlerExtractor(undefined, { xml: true });

  let device: AndroidSourceDevice | null = null;
  try {
    device = await activeDriver.open({ serial, onLog: log });

    await device.start({ ...(android.package === undefined ? {} : { package: android.package }), ...(android.url === undefined ? {} : { url: android.url }) });
    for (const step of steps) {
      if (step.when !== undefined && !(await device.matches(step.when))) continue;
      try {
        await device.run(step);
      } catch (error) {
        if (step.optional === true) continue;
        throw new Error(`안드로이드 단계 ${step.index}(${step.action}) 실패: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const screens = android.scroll?.maxScreens ?? 1;
    const rowsByCollection = new Map<string, { seen: Set<string>; rows: ExtractionResult[][] }>();
    for (const collection of collections) rowsByCollection.set(collection.dataKey, { seen: new Set(), rows: [] });
    let finalXml = '';

    for (let screen = 0; screen < screens; screen += 1) {
      finalXml = await device.dumpUi();
      const page = { content: async () => finalXml } as unknown as Parameters<CheerioWebCrawlerExtractor['process']>[0];
      let added = 0;
      for (const collection of collections) {
        const bucket = rowsByCollection.get(collection.dataKey) as { seen: Set<string>; rows: ExtractionResult[][] };
        const rows = await extractor.process(page, collection as CollectionConfig);
        for (const row of rows) {
          const identity = rowIdentity(row, collection.itemKey);
          if (bucket.seen.has(identity)) continue;
          bucket.seen.add(identity);
          bucket.rows.push(row);
          added += 1;
        }
      }
      if (android.scroll === undefined || added === 0 || screen === screens - 1) break;
      const { from, to, duration } = android.scroll.swipe;
      await device.swipe(from, to, duration ?? 600);
    }

    const focused = parseFocusedApp(await device.dumpsysWindow().catch(() => ''));
    const finalUrl = focused ? `android://${focused.package}/${focused.activity}` : (android.package ? `android://${android.package}` : config.url);
    const results: CollectionResult[] = [];
    for (const collection of collections) {
      onNavigation?.({ dataKey: collection.dataKey, requestedUrl: config.url, finalUrl, statusCode: null, ...(focused ? { app: focused } : {}) });
      const bucket = rowsByCollection.get(collection.dataKey) as { rows: ExtractionResult[][] };
      if (bucket.rows.length === 0) throw new CollectionSelectorNotFoundError(collection.selector, collection.dataKey, finalUrl, '화면 구조(dump)에 일치하는 요소가 없습니다');
      results.push({ dataKey: collection.dataKey, contentType: collection.contentType, createdAt: new Date(), dataName: collection.dataName, extractions: stripPostProcessing(bucket.rows) });
    }
    return results;
  } finally {
    await device?.release().catch(() => undefined);
  }
}
