/**
 * @author Seok Kyun. Choi.
 * @since 2026-08-31
 */
import { z } from 'zod';
import { buildWebCrawlerConfigJsonSchema, createWebCrawlerConfigRequestSchema, toConfigJsonSchema, webCrawlerConfigRequestSchema } from '../src/web-crawler-config.schema.js';

const MINIMAL_VALID_CONFIG = {
  title: 'cfg',
  url: 'https://x',
  timeout: 6000,
  maxConcurrency: 1,
  collectionConfigs: [
    {
      selector: '.item',
      contentType: 'CONTENT',
      dataName: 'items',
      dataKey: 'items',
      extractionSpecs: [{ selector: '.title', contentType: 'TEXT', dataName: 'title', dataType: 'STRING', dataKey: 'title' }],
    },
  ],
};

describe('webCrawlerConfigRequestSchema', () => {
  it('최소 필수 필드만 있는 설정을 통과시킨다', () => {
    const result = webCrawlerConfigRequestSchema.safeParse(MINIMAL_VALID_CONFIG);

    expect(result.success).toBe(true);
  });

  it('dedupeUnchanged와 컬렉션의 itemKey를 보존한다', () => {
    const result = webCrawlerConfigRequestSchema.parse({
      ...MINIMAL_VALID_CONFIG,
      dedupeUnchanged: false,
      collectionConfigs: [{ ...MINIMAL_VALID_CONFIG.collectionConfigs[0], itemKey: 'title' }],
    });

    expect(result.dedupeUnchanged).toBe(false);
    expect(result.collectionConfigs[0].itemKey).toBe('title');
  });

  it('컬렉션의 captureFormState를 보존한다', () => {
    const result = webCrawlerConfigRequestSchema.parse({
      ...MINIMAL_VALID_CONFIG,
      collectionConfigs: [{ ...MINIMAL_VALID_CONFIG.collectionConfigs[0], captureFormState: true }],
    });

    expect(result.collectionConfigs[0].captureFormState).toBe(true);
  });

  it('title·url·timeout·maxConcurrency·collectionConfigs가 없으면 거부한다', () => {
    const result = webCrawlerConfigRequestSchema.safeParse({});

    expect(result.success).toBe(false);
  });

  it('browserOptions를 명시적 필드로 검증한다', () => {
    const result = webCrawlerConfigRequestSchema.safeParse({
      ...MINIMAL_VALID_CONFIG,
      browserOptions: { headless: false, userDataDir: '/profile', useStealth: true },
    });

    expect(result.success).toBe(true);
  });

  it('browserOptions에 알 수 없는 타입 값이 들어가면 거부한다', () => {
    const result = webCrawlerConfigRequestSchema.safeParse({
      ...MINIMAL_VALID_CONFIG,
      browserOptions: { headless: 'yes' },
    });

    expect(result.success).toBe(false);
  });

  it('macroSpecs의 6종 discriminated union 중 CLICK을 검증한다', () => {
    const result = webCrawlerConfigRequestSchema.safeParse({
      ...MINIMAL_VALID_CONFIG,
      macroSpecs: [{ trigger: 'PAGE', action: 'CLICK', selector: '.btn' }],
    });

    expect(result.success).toBe(true);
  });

  it('macroSpecs의 LOGIN 액션에 필수 필드가 없으면 거부한다', () => {
    const result = webCrawlerConfigRequestSchema.safeParse({
      ...MINIMAL_VALID_CONFIG,
      macroSpecs: [{ trigger: 'PAGE', action: 'LOGIN', loginUrl: 'https://x/login' }],
    });

    expect(result.success).toBe(false);
  });

  it('macroSpecs의 when 조건이 재귀적 any/all 조합을 검증한다', () => {
    const result = webCrawlerConfigRequestSchema.safeParse({
      ...MINIMAL_VALID_CONFIG,
      macroSpecs: [
        {
          trigger: 'PAGE',
          action: 'CLICK',
          selector: '.btn',
          when: { any: [{ type: 'SELECTOR_EXISTS', selector: '.modal' }, { all: [{ type: 'URL_MATCHES', pattern: '.*' }] }] },
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it('collectionConfigs의 filterSpecs 12종 discriminated union 중 IS_EMPTY(필드 없음)를 검증한다', () => {
    const result = webCrawlerConfigRequestSchema.safeParse({
      ...MINIMAL_VALID_CONFIG,
      collectionConfigs: [{ ...MINIMAL_VALID_CONFIG.collectionConfigs[0], filterSpecs: [{ type: 'IS_EMPTY' }] }],
    });

    expect(result.success).toBe(true);
  });

  it('extractionSpecs가 자기 자신을 재귀적으로 중첩할 수 있다', () => {
    const result = webCrawlerConfigRequestSchema.safeParse({
      ...MINIMAL_VALID_CONFIG,
      collectionConfigs: [
        {
          ...MINIMAL_VALID_CONFIG.collectionConfigs[0],
          extractionSpecs: [
            {
              selector: '.link',
              contentType: 'LINK',
              dataName: 'link',
              dataType: 'STRING',
              dataKey: 'link',
              extractionSpecs: [{ selector: '.body', contentType: 'TEXT', dataName: 'body', dataType: 'STRING', dataKey: 'body' }],
              discovery: { enabled: true, profileType: 'WEB_PAGE_CONTENT', maxLinksPerDomain: 5 },
            },
          ],
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it('extractionSpecs의 converter 4종 discriminated union 중 DATETIME을 검증한다', () => {
    const result = webCrawlerConfigRequestSchema.safeParse({
      ...MINIMAL_VALID_CONFIG,
      collectionConfigs: [
        {
          ...MINIMAL_VALID_CONFIG.collectionConfigs[0],
          extractionSpecs: [
            {
              selector: '.date',
              contentType: 'TEXT',
              dataName: 'date',
              dataType: 'STRING',
              dataKey: 'date',
              converter: { action: 'DATETIME', format: 'yyyy-MM-dd' },
            },
          ],
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it('paginationSpec을 검증한다', () => {
    const result = webCrawlerConfigRequestSchema.safeParse({
      ...MINIMAL_VALID_CONFIG,
      collectionConfigs: [
        {
          ...MINIMAL_VALID_CONFIG.collectionConfigs[0],
          paginationSpec: { selector: '.next', baseUrl: 'https://x', extractionSpec: MINIMAL_VALID_CONFIG.collectionConfigs[0].extractionSpecs[0] },
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  describe('ANDROID 소스 — 기기 셸로 가는 값', () => {
    const withAndroid = (android: Record<string, unknown>) => ({ ...MINIMAL_VALID_CONFIG, source: { type: 'ANDROID', android: { steps: [], ...android } } });
    const issuePaths = (input: unknown): string[] => {
      const result = webCrawlerConfigRequestSchema.safeParse(input);
      return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
    };

    it('올바른 package·serial·launch 단계를 통과시킨다', () => {
      const input = withAndroid({ package: 'co.kr.cgv.cjcgv', serial: '192.168.0.5:5555', steps: [{ action: 'launch', args: { package: 'com.android.chrome' } }] });
      expect(webCrawlerConfigRequestSchema.safeParse(input).success).toBe(true);
    });

    it('셸 문자가 든 package를 필드 이름과 함께 거절한다', () => {
      expect(issuePaths(withAndroid({ package: 'com.x;rm -rf /sdcard' }))).toContain('source.android.package');
    });

    it('셸 문자가 든 serial을 필드 이름과 함께 거절한다', () => {
      expect(issuePaths(withAndroid({ serial: 'emulator-5554;id' }))).toContain('source.android.serial');
    });

    it('launch 단계의 package가 나쁘면 단계 위치와 함께 거절한다', () => {
      expect(issuePaths(withAndroid({ steps: [{ action: 'tap', args: {} }, { action: 'launch', args: { package: 'com.x$(id)' } }] }))).toContain('source.android.steps.1.args.package');
      expect(issuePaths(withAndroid({ steps: [{ action: 'launch', args: {} }] }))).toContain('source.android.steps.0.args.package');
    });
  });
});

describe('설정 JSON Schema(config_schema)', () => {
  const dump = (options?: { android?: boolean; ai?: boolean }) => JSON.stringify(buildWebCrawlerConfigJsonSchema(options));

  it('실제 설정 스키마에서 만든다 — 스키마에 칸을 더하면 JSON Schema에도 나타난다', () => {
    const extended = createWebCrawlerConfigRequestSchema().extend({ newField: z.string().describe('새 칸') });
    const json = toConfigJsonSchema(extended) as { properties: Record<string, unknown> };
    expect(json.properties).toHaveProperty('newField');
    expect(buildWebCrawlerConfigJsonSchema()).toMatchObject({ type: 'object', required: expect.arrayContaining(['title', 'url', 'timeout', 'maxConcurrency', 'collectionConfigs']) });
  });

  it('매크로·품질·값 꼴 칸이 들어 있다', () => {
    const text = dump();
    for (const word of ['DISMISS-OVERLAY', 'AUTO-SCROLL-DOWN', 'valueShapes', 'quality', 'maxEmptyRatio', 'blockThirdParty']) expect(text).toContain(word);
  });

  it('재귀 칸(조건·추출 칸)은 $ref로 나오고 크기가 무한히 커지지 않는다', () => {
    const text = dump();
    expect(text).toContain('"$ref"');
    expect(text.length).toBeLessThan(60_000);
    expect(text).not.toContain('"$schema"');
  });

  it('꽂이가 없으면 안드로이드 source와 AI 추출 칸을 뺀다', () => {
    const full = dump();
    expect(full).toContain('ANDROID');
    expect(full).toContain('discovery');
    expect(full).toContain('reanalysisOnFailure');
    const plain = dump({ android: false, ai: false });
    for (const word of ['ANDROID', 'android', 'discovery', 'reanalysisOnFailure', 'NEWS_ARTICLE']) expect(plain).not.toContain(word);
    expect(plain.length).toBeLessThan(full.length);
  });

  it('칸을 뺀 스키마도 검증에서 같은 칸을 거절한다', () => {
    const plain = createWebCrawlerConfigRequestSchema({ android: false, ai: false });
    expect(plain.safeParse(MINIMAL_VALID_CONFIG).success).toBe(true);
    expect(plain.safeParse({ ...MINIMAL_VALID_CONFIG, source: { type: 'ANDROID' } }).success).toBe(false);
  });
});
