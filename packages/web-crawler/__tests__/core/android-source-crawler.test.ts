/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-24
 */
import type { AndroidSourceDriver } from '../../src/core/android-source-driver.js';
import { AndroidDriverNotConfiguredError } from '../../src/core/android-source-driver.js';
import { crawlAndroidSource, parseFocusedApp } from '../../src/core/android-source-crawler.js';
import { findUnsupportedStaticFeatures, UnsupportedSourceFeatureError } from '../../src/core/static-source-crawler.js';
import { webCrawlerConfigRequestSchema } from '../../src/web-crawler-config.schema.js';
import type { CollectionConfig, NavigationObservation, WebCrawlerConfig } from '../../src/types/web-crawler.type.js';
import { executeWebCrawler } from '../../src/web-crawler-runtime.js';

const card = (id: string, title: string, rate: string): string =>
  `<node index="0" text="" resource-id="app:id/card" class="android.view.ViewGroup" bounds="[0,0][1080,300]">` +
  `<node index="0" text="${title}" resource-id="app:id/movie_title" class="android.widget.TextView" bounds="[0,0][500,100]" />` +
  `<node index="1" text="${rate}" resource-id="app:id/movie_rate" class="android.widget.TextView" bounds="[500,0][900,100]" />` +
  `<node index="2" text="${id}" resource-id="app:id/spacer" bounds="[0,100][10,110]" /></node>`;
const screenOf = (...cards: string[]): string => `<?xml version='1.0' encoding='UTF-8'?><hierarchy rotation="0">${cards.join('')}</hierarchy>`;

const screens = [
  screenOf(card('1', '영화 A', '30%'), card('2', '영화 B', '20%')),
  screenOf(card('2', '영화 B', '20%'), card('3', '영화 C', '10%')),
  screenOf(card('2', '영화 B', '20%'), card('3', '영화 C', '10%')),
];

const fakeDriver = (xmls: string[]) => {
  let shown = 0;
  const calls: string[] = [];
  const driver: AndroidSourceDriver = {
    open: async () => ({
      start: async (target) => void calls.push(`start ${target.package ?? target.url ?? ''}`),
      matches: async (when) => {
        calls.push(`matches ${JSON.stringify(when)}`);
        return when.text !== '없는 글자';
      },
      run: async (step) => void calls.push(`run ${step.action} ${JSON.stringify(step.args)}`),
      swipe: async () => {
        shown += 1;
        calls.push('swipe');
      },
      dumpUi: async () => xmls[Math.min(shown, xmls.length - 1)] as string,
      dumpsysWindow: async () => '  mCurrentFocus=Window{abc u0 com.example.app/com.example.app.MainActivity}',
      release: async () => void calls.push('release'),
    }),
  };
  return { driver, calls };
};

const collection: CollectionConfig = {
  selector: 'node[resource-id$="card"]',
  contentType: 'CONTENT',
  dataName: '무비차트',
  dataKey: 'movies',
  itemKey: 'title',
  extractionSpecs: [
    { selector: 'node[resource-id$="movie_title"][text]', attributeSelectorMode: 'SELF', contentType: 'TEXT', dataName: '제목', dataType: 'STRING', dataKey: 'title' },
    { selector: 'node[resource-id$="movie_rate"][text]', attributeSelectorMode: 'SELF', contentType: 'TEXT', dataName: '예매율', dataType: 'STRING', dataKey: 'rate' },
  ],
};
const configOf = (android: Partial<NonNullable<WebCrawlerConfig['source']>['android']> = {}, extra: Partial<WebCrawlerConfig> = {}): WebCrawlerConfig => ({
  title: 'sample',
  url: 'android://com.example.app',
  timeout: 1000,
  source: { type: 'ANDROID', android: { package: 'com.example.app', steps: [], ...android } },
  collectionConfigs: [collection],
  ...extra,
});
const titlesOf = (rows: { dataKey: string; dataValue?: string | null }[][]): (string | null | undefined)[] => rows.map((row) => row.find((e) => e.dataKey === 'title')?.dataValue);

describe('crawlAndroidSource', () => {
  it('앱을 열고 단계를 돌린 뒤 dump에서 컬렉션을 추출하고 맨 앞 앱을 관측한다', async () => {
    const { driver, calls } = fakeDriver(screens);
    const seen: NavigationObservation[] = [];
    const results = await crawlAndroidSource({
      config: configOf({ steps: [{ action: 'tap', args: { x: 10, y: 20 } }] }),
      driver,
      onNavigation: (o) => seen.push(o),
    });
    expect(calls).toEqual(['start com.example.app', 'run tap {"x":10,"y":20}', 'release']);
    expect(titlesOf(results[0]!.extractions)).toEqual(['영화 A', '영화 B']);
    expect(seen[0]).toMatchObject({ dataKey: 'movies', finalUrl: 'android://com.example.app/com.example.app.MainActivity', app: { package: 'com.example.app', activity: 'com.example.app.MainActivity' } });
  });

  it('scroll이면 넘기며 itemKey로 합치고 새 항목이 없으면 멈춘다', async () => {
    const { driver, calls } = fakeDriver(screens);
    const results = await crawlAndroidSource({ config: configOf({ scroll: { swipe: { from: [500, 1500], to: [500, 500] }, maxScreens: 10 } }), driver });
    expect(titlesOf(results[0]!.extractions)).toEqual(['영화 A', '영화 B', '영화 C']);
    expect(calls.filter((c) => c === 'swipe')).toHaveLength(2);
  });

  it('when 조건이 거짓이면 단계를 건너뛴다', async () => {
    const { driver, calls } = fakeDriver(screens);
    await crawlAndroidSource({ config: configOf({ steps: [{ action: 'tap', args: { x: 1, y: 2 }, when: { text: '없는 글자' } }] }), driver });
    expect(calls.some((call) => call.startsWith('run tap'))).toBe(false);
  });

  it('일치하는 요소가 없으면 선택자 오류를 낸다', async () => {
    const { driver } = fakeDriver([screenOf()]);
    await expect(crawlAndroidSource({ config: configOf(), driver })).rejects.toThrow('일치하는 요소가 없습니다');
  });

  it('구현이 꽂혀 있지 않으면 「안드로이드 구현 없음」으로 분명히 실패한다', async () => {
    await expect(crawlAndroidSource({ config: configOf() })).rejects.toBeInstanceOf(AndroidDriverNotConfiguredError);
    await expect(crawlAndroidSource({ config: configOf() })).rejects.toThrow('안드로이드 구현 없음');
  });

  it('executeWebCrawler가 ANDROID 소스를 이 실행기로 보낸다', async () => {
    await expect(executeWebCrawler({ config: configOf({ package: undefined, steps: [{ action: 'record', args: {} }] }) })).rejects.toBeInstanceOf(UnsupportedSourceFeatureError);
  });
});

describe('ANDROID 설정 검증', () => {
  it('녹화 전용 단계·매크로·페이지네이션·LINK 후속 수집·package+url을 거절한다', () => {
    const problems = findUnsupportedStaticFeatures(
      configOf(
        { url: 'https://x', steps: [{ action: 'capture', args: { name: 'a' } }] },
        {
          macroSpecs: [{} as never],
          collectionConfigs: [{ ...collection, paginationSpec: {} as never, extractionSpecs: [{ ...collection.extractionSpecs[0]!, discovery: {} as never }] }],
        },
      ),
    );
    expect(problems.join('\n')).toEqual(expect.stringContaining('녹화 전용 단계'));
    expect(problems.join('\n')).toEqual(expect.stringContaining('package와 url은 함께'));
    expect(problems.join('\n')).toEqual(expect.stringContaining('macroSpecs'));
    expect(problems.join('\n')).toEqual(expect.stringContaining('paginationSpec'));
    expect(problems.join('\n')).toEqual(expect.stringContaining('LINK 후속 수집'));
  });

  it('source.android가 없으면 거절한다', () => {
    expect(findUnsupportedStaticFeatures({ source: { type: 'ANDROID' }, collectionConfigs: [collection] })).toEqual(['source.android(앱 설정)가 없습니다']);
  });

  it('요청 스키마가 ANDROID 소스를 받는다', () => {
    const parsed = webCrawlerConfigRequestSchema.safeParse({ ...configOf({ scroll: { swipe: { from: [1, 2], to: [3, 4] }, maxScreens: 5 } }), maxConcurrency: 1 });
    expect(parsed.success).toBe(true);
  });

  it('parseFocusedApp은 mCurrentFocus에서 패키지·액티비티를 읽는다', () => {
    expect(parseFocusedApp('mCurrentFocus=Window{1 u0 a.b/a.b.Main}')).toEqual({ package: 'a.b', activity: 'a.b.Main' });
    expect(parseFocusedApp('없음')).toBeNull();
  });
});
