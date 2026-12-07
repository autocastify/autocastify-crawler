/**
 * @author Seok Kyun. Choi.
 * @since 2026-08-31
 */
import { z } from 'zod';

/**
 * `WebCrawlerConfigRequest`의 구조를 그대로 옮긴 zod 스키마다. `crawler_config_create`·`crawler_config_update` MCP 도구가
 * AI에게 실제 형태를 미리 보여주기 위해 쓴다 — 최종 검증은 여전히 HTTP API(class-validator)가 담당한다.
 * `WebCrawlerConfig`(`./types/web-crawler.type.js`)·`FilterSpec`(`./types/filter.type.js`)와
 * 나란히 유지한다.
 */

const attributeSelectorModeSchema = z.enum(['SELF', 'PARENT']);
const contentTypeSchema = z.enum(['TEXT', 'HTML', 'LINK', 'IMAGE', 'FILE']);
const collectionContentTypeSchema = z.literal('CONTENT');
const dataTypeSchema = z.enum(['STRING', 'NUMBER', 'BOOLEAN']);
const converterConcatPositionSchema = z.enum(['AFTER', 'BEFORE']);
const macroTriggerTypeSchema = z.enum(['PAGE', 'COLLECTION']);
const collectionMacroPhaseSchema = z.enum(['BEFORE_WAIT', 'AFTER_WAIT']);

const browserOptionsSchema = z
  .object({
    args: z.array(z.string()).optional(),
    executablePath: z.string().optional(),
    headless: z.union([z.boolean(), z.literal('shell')]).optional(),
    userDataDir: z.string().optional(),
    useStealth: z.boolean().optional(),
    blockThirdParty: z.boolean().optional(),
    extraBlockHosts: z.array(z.string()).optional(),
  })
  .nullable()
  .optional();

const waitForSelectorOptionsSchema = z.object({
  hidden: z.boolean().optional(),
  timeout: z.number().optional(),
  visible: z.boolean().optional(),
});

/** {@link ConditionSpec}(`./types/web-crawler.type.js`)과 같은 재귀 구조다. */
type ConditionSpecInput =
  | { type: 'URL_MATCHES'; pattern: string }
  | { type: 'SELECTOR_EXISTS'; selector: string }
  | { type: 'SELECTOR_MISSING'; selector: string }
  | { type: 'TEXT_CONTAINS'; text: string }
  | { type: 'HTTP_STATUS'; statuses: number[] }
  | { any: ConditionSpecInput[] }
  | { all: ConditionSpecInput[] };

const conditionSpecSchema: z.ZodType<ConditionSpecInput> = z.lazy(() =>
  z.union([
    z.object({ type: z.literal('URL_MATCHES'), pattern: z.string() }),
    z.object({ type: z.literal('SELECTOR_EXISTS'), selector: z.string() }),
    z.object({ type: z.literal('SELECTOR_MISSING'), selector: z.string() }),
    z.object({ type: z.literal('TEXT_CONTAINS'), text: z.string() }),
    z.object({ type: z.literal('HTTP_STATUS'), statuses: z.array(z.number()) }),
    z.object({ any: z.array(conditionSpecSchema) }),
    z.object({ all: z.array(conditionSpecSchema) }),
  ]),
);

const baseMacroFields = {
  trigger: macroTriggerTypeSchema,
  phase: collectionMacroPhaseSchema.optional(),
  when: conditionSpecSchema.optional(),
  successCondition: conditionSpecSchema.optional(),
  maxAttempts: z.number().optional(),
  onFailure: z.enum(['ERROR', 'CONTINUE']).optional(),
};

const macroSpecSchema = z.union([
  z.object({ ...baseMacroFields, action: z.literal('CLICK'), selector: z.string() }),
  z.object({ ...baseMacroFields, action: z.literal('TYPE'), selector: z.string(), text: z.string() }),
  z.object({
    ...baseMacroFields,
    action: z.literal('AUTO-SCROLL-DOWN'),
    containerSelector: z.string().optional(),
    itemSelector: z.string().optional(),
    scrollDelay: z.number().optional(),
    scrollStep: z.number().optional(),
    stableIterations: z.number().optional(),
    maxTimeout: z.number().optional(),
    maxScrolls: z.number().optional(),
    minimumItemCount: z.number().optional(),
    minimumGrowth: z.number().optional(),
  }),
  z.object({
    ...baseMacroFields,
    action: z.literal('DISMISS-OVERLAY'),
    strategies: z.array(z.enum(['CLICK', 'ESCAPE', 'REMOVE', 'HIDE', 'RESTORE_SCROLL'])),
    selector: z.string().optional(),
    closeSelector: z.string().optional(),
    backdropSelector: z.string().optional(),
  }),
  z.object({
    ...baseMacroFields,
    action: z.literal('LOGIN'),
    loginUrl: z.string(),
    usernameSelector: z.string(),
    usernameSecret: z.string(),
    passwordSelector: z.string(),
    passwordSecret: z.string(),
    submitSelector: z.string(),
  }),
  z.object({
    ...baseMacroFields,
    action: z.literal('EXPRESS'),
    code: z.string(),
    context: z.record(z.string(), z.unknown()).optional(),
  }),
]);

const converterSpecSchema = z.union([
  z.object({ action: z.literal('EXPRESS'), code: z.string(), context: z.record(z.string(), z.unknown()).optional() }),
  z.object({ action: z.literal('CONCAT'), text: z.string(), position: converterConcatPositionSchema.optional() }),
  z.object({ action: z.literal('REPLACE'), pattern: z.string(), replacement: z.string() }),
  z.object({ action: z.literal('DATETIME'), format: z.string() }),
]);

const filterSpecSchema = z.union([
  z.object({ type: z.literal('CONTAINS'), text: z.string() }),
  z.object({ type: z.literal('NOT_CONTAINS'), text: z.string() }),
  z.object({ type: z.literal('EQUALS'), text: z.string() }),
  z.object({ type: z.literal('NOT_EQUALS'), text: z.string() }),
  z.object({ type: z.literal('STARTS_WITH'), text: z.string() }),
  z.object({ type: z.literal('NOT_STARTS_WITH'), text: z.string() }),
  z.object({ type: z.literal('ENDS_WITH'), text: z.string() }),
  z.object({ type: z.literal('NOT_ENDS_WITH'), text: z.string() }),
  z.object({ type: z.literal('REGEX'), pattern: z.string() }),
  z.object({ type: z.literal('NOT_REGEX'), pattern: z.string() }),
  z.object({ type: z.literal('IS_EMPTY') }),
  z.object({ type: z.literal('IS_NOT_EMPTY') }),
]);

const articleExtractionFieldSchema = z.enum(['title', 'body', 'publishedAt', 'author', 'representativeImage']);

const aiContentExtractionSpecSchema = z.object({
  dataName: z.string(),
  dataKey: z.string(),
  contentType: z.enum(['TEXT', 'HTML']),
  minLength: z.number().optional(),
});

const extraExtractionDiscoverySpecSchema = z.object({
  enabled: z.boolean(),
  profileType: z.enum(['WEB_PAGE_CONTENT', 'NEWS_ARTICLE']),
  content: aiContentExtractionSpecSchema.optional(),
  requiredFields: z.array(articleExtractionFieldSchema).optional(),
  maxLinksPerDomain: z.number().optional(),
  maxConcurrencyPerDomain: z.number().optional(),
});

/** {@link ExtractionSpec}(`./types/web-crawler.type.js`)과 같은 재귀 구조다 — `extractionSpecs`가 자기 자신을 참조한다. */
interface ExtractionSpecInput {
  selector: string;
  attributeSelectorMode?: 'SELF' | 'PARENT';
  contentType: z.infer<typeof contentTypeSchema>;
  accept?: z.infer<typeof contentTypeSchema>;
  dataName: string;
  dataType: z.infer<typeof dataTypeSchema>;
  dataKey: string;
  converter?: z.infer<typeof converterSpecSchema>;
  extractionSpecs?: ExtractionSpecInput[];
  discovery?: z.infer<typeof extraExtractionDiscoverySpecSchema>;
  description?: string;
  download?: boolean;
}

const extractionSpecSchema: z.ZodType<ExtractionSpecInput> = z.lazy(() =>
  z.object({
    selector: z.string(),
    attributeSelectorMode: attributeSelectorModeSchema.optional(),
    contentType: contentTypeSchema,
    accept: contentTypeSchema.optional(),
    dataName: z.string(),
    dataType: dataTypeSchema,
    dataKey: z.string(),
    converter: converterSpecSchema.optional(),
    extractionSpecs: z.array(extractionSpecSchema).optional(),
    discovery: extraExtractionDiscoverySpecSchema.optional(),
    description: z.string().optional(),
    download: z.boolean().optional(),
  }),
);

const paginationSpecSchema = z.object({
  selector: z.string(),
  baseUrl: z.string(),
  limit: z.number().optional(),
  extractionSpec: extractionSpecSchema,
});

const collectionConfigSchema = z.object({
  selector: z.string(),
  contentType: collectionContentTypeSchema,
  dataName: z.string(),
  dataKey: z.string(),
  waitForSelector: waitForSelectorOptionsSchema.optional(),
  itemKey: z.string().optional(),
  captureResponses: z
    .object({ urlPattern: z.string().min(1), maxCount: z.number().int().positive().max(50).optional() })
    .optional(),
  extractionSpecs: z.array(extractionSpecSchema),
  paginationSpec: paginationSpecSchema.optional(),
  filterSpecs: z.array(filterSpecSchema).optional(),
  macroSpecs: z.array(macroSpecSchema).optional(),
  valueShapes: z
    .record(
      z.string(),
      z.object({ kind: z.enum(['text', 'number', 'date', 'url']), minLength: z.number().int().min(0), maxLength: z.number().int().min(0), maxEmptyRatio: z.number().min(0).max(1) }),
    )
    .optional(),
  quality: z
    .object({
      minRows: z.number().int().nonnegative().optional(),
      requiredFields: z.array(z.string()).optional(),
      maxEmptyRatio: z.number().min(0).max(1).optional(),
      onViolation: z.enum(['warn', 'fail']).optional(),
    })
    .optional(),
});

/**
 * `WebCrawlerConfigRequest`와 같은 필수·선택 필드 구성이다(HTTP DTO 기준 — `timeout`·`maxConcurrency`는
 * 패키지 타입에서는 선택이지만 HTTP 요청에서는 필수로 좁힌다).
 */
const androidConditionSchema: z.ZodType<Record<string, unknown>> = z.lazy(() =>
  z.union([z.object({ text: z.string().min(1) }).strict(), z.object({ desc: z.string().min(1) }).strict(), z.object({ id: z.string().min(1) }).strict(), z.object({ not: androidConditionSchema }).strict()]),
);
const androidPointSchema = z.tuple([z.number(), z.number()]);
/** 기기 셸로 가는 값이라 안드로이드 패키지 이름·serial 꼴만 받는다(`@autocast/android`의 `ANDROID_PACKAGE_PATTERN`·`ANDROID_SERIAL_PATTERN`과 같은 꼴 — 콘솔 번들에 adb가 딸려 오지 않게 여기 따로 둔다). */
const ANDROID_PACKAGE_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const ANDROID_SERIAL_PATTERN = /^[A-Za-z0-9._:-]+$/;
const androidSourceSchema = z
  .object({
    package: z.string().regex(ANDROID_PACKAGE_PATTERN, '앱 패키지 이름이어야 합니다(예: co.kr.cgv.cjcgv).').optional(),
    url: z.string().min(1).optional(),
    steps: z.array(
      z
        .object({
          action: z.string().min(1),
          args: z.record(z.string(), z.unknown()),
          when: androidConditionSchema.optional(),
          optional: z.boolean().optional(),
        })
        .strict(),
    ),
    scroll: z
      .object({
        swipe: z.object({ from: androidPointSchema, to: androidPointSchema, duration: z.number().positive().optional() }).strict(),
        maxScreens: z.number().int().min(1).max(50),
      })
      .strict()
      .optional(),
    serial: z.string().regex(ANDROID_SERIAL_PATTERN, 'serial은 영문·숫자와 . _ : - 만 쓸 수 있습니다.').optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    value.steps.forEach((step, index) => {
      if (step.action !== 'launch') return;
      const name = typeof step.args.package === 'string' ? step.args.package : undefined;
      if (name === undefined || !ANDROID_PACKAGE_PATTERN.test(name)) {
        ctx.addIssue({ code: 'custom', path: ['steps', index, 'args', 'package'], message: 'launch 단계의 package는 앱 패키지 이름이어야 합니다(예: co.kr.cgv.cjcgv).' });
      }
    });
  });
const sourceSchema = z
  .object({
    type: z.enum(['BROWSER', 'HTML', 'RSS', 'JSON', 'ANDROID']),
    headers: z.record(z.string(), z.string()).optional(),
    android: androidSourceSchema.optional(),
  })
  .optional();

export const webCrawlerConfigRequestSchema = z.object({
  title: z.string(),
  url: z.string(),
  /** 소스 종류. 생략하면 BROWSER. HTML·RSS·JSON은 브라우저 없이 가져오며 매크로·페이지네이션·LINK 후속 수집을 쓰면 거절된다. JSON은 컬렉션·필드 selector가 경로(`$.a.b[*]`, 필드는 항목 기준 상대 경로). */
  source: sourceSchema,
  args: z.record(z.string(), z.unknown()).optional(),
  timeout: z.number().min(0),
  browserOptions: browserOptionsSchema,
  maxConcurrency: z.number().min(1),
  resultRetentionDays: z.number().int().min(0).optional(),
  saveResult: z.boolean().optional(),
  /** 값 꼴 검사(기본 켬). */
  shapeCheck: z.boolean().optional(),
  /** 사람 브라우저 길 표시. */
  humanBrowser: z.boolean().optional(),
  /** 못 찾은 실패를 추출 분석으로 넘길지. 생략하면 넘긴다. */
  reanalysisOnFailure: z.boolean().optional(),
  /** 직전 성공 결과와 같으면 저장을 건너뛸지. 생략하면 건너뛴다. */
  dedupeUnchanged: z.boolean().optional(),
  macroSpecs: z.array(macroSpecSchema).optional(),
  collectionConfigs: z.array(collectionConfigSchema),
});
