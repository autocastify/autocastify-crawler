/**
 * @author Seok Kyun. Choi.
 * @since 2026-08-31
 */
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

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

const loginSpecSchema = z.object({
  usernameSelector: z.string(),
  passwordSelector: z.string(),
  submitSelector: z.string(),
  usernameKey: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/, '키 이름은 영문·숫자·_ 64자 이내(예: LOGIN_EXAMPLE_COM_USER)'),
  passwordKey: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/, '키 이름은 영문·숫자·_ 64자 이내(예: LOGIN_EXAMPLE_COM_PASS)'),
  afterLogin: z.array(z.object({ when: z.string().optional(), click: z.string() })).optional(),
});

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

/**
 * 컬렉션 설정 스키마를 만든다. `ai`가 `false`면 AI 추출 칸(`discovery`)을 뺀다 — AI 구현이 안 꽂힌 쪽이 쓸 수 없는 칸을 보여 주지 않으려는 것이다.
 */
function buildCollectionConfigSchema(ai: boolean) {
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
    // 칸을 빼도 타입은 그대로다 — 조건부 펼침은 형을 `unknown`으로 넓히므로 좁혀 둔다.
    ...((ai ? { discovery: extraExtractionDiscoverySpecSchema.optional() } : {}) as { discovery: z.ZodOptional<typeof extraExtractionDiscoverySpecSchema> }),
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
  captureFormState: z
    .boolean()
    .optional()
    .describe('화면의 조회 조건 칸(select·날짜·시간·숫자·검색·글, 켜진 radio·checkbox)의 지금 값을 결과 formState에 함께 낸다. source.type이 BROWSER(생략 포함)일 때만 내며 iframe·shadow DOM 안은 읽지 않는다.'),
  extractionSpecs: z.array(extractionSpecSchema),
  paginationSpec: paginationSpecSchema.optional().describe('다음 쪽으로 넘기는 규칙. 🔴 source.type이 BROWSER(생략 포함)일 때만 쓴다 — HTML·RSS·JSON 소스에 주면 거절된다.'),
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
return collectionConfigSchema;
}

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
/** 소스 스키마를 만든다. `android`가 `false`면 `ANDROID` 종류와 `android` 칸을 뺀다. */
function buildSourceSchema(android: boolean) {
  return z
    .object({
      type: z.enum(android ? ['BROWSER', 'HTML', 'RSS', 'JSON', 'ANDROID'] : ['BROWSER', 'HTML', 'RSS', 'JSON']),
      headers: z
        .record(z.string(), z.string())
        .describe('요청 머리(브라우저 없는 소스만). user-agent·accept·accept-language만 나간다. 공식 API 키는 값에 `{{key:API_이름}}`으로 적는다 — 실행 때 앱의 키 저장소 값으로 바뀌어 처음 주소와 같은 출처에만 나가고(그 머리는 이름 제한 없음), 키가 없으면 key_missing으로 끝난다. 키 값은 설정에 적지 않는다.')
        .optional(),
      ...(android ? { android: androidSourceSchema.optional() } : {}),
    })
    .optional();
}

/** 설정 스키마에 넣을 칸의 선택이다 — 쓰는 쪽이 구현을 꽂았을 때만 해당 칸을 낸다. */
export interface WebCrawlerConfigSchemaOptions {
  /** 안드로이드 구현이 꽂혀 있나. 기본 `true`. */
  android?: boolean;
  /** AI 추출 구현이 꽂혀 있나. 기본 `true`. */
  ai?: boolean;
}

/** 설정 요청 스키마를 만든다 — 검증과 `config_schema`가 같은 정의를 쓴다. */
export function createWebCrawlerConfigRequestSchema({ android = true, ai = true }: WebCrawlerConfigSchemaOptions = {}) {
  const collectionConfigSchema = buildCollectionConfigSchema(ai);
  return z.object({
    title: z.string(),
    url: z.string(),
    /** 소스 종류. 생략하면 BROWSER. HTML·RSS·JSON은 브라우저 없이 가져오며 매크로·페이지네이션·LINK 후속 수집을 쓰면 거절된다. JSON은 컬렉션·필드 selector가 경로(`$.a.b[*]`, 필드는 항목 기준 상대 경로). */
    source: buildSourceSchema(android),
    args: z.record(z.string(), z.unknown()).optional(),
    timeout: z.number().min(0),
    browserOptions: browserOptionsSchema,
    maxConcurrency: z.number().min(1),
    resultRetentionDays: z.number().int().min(0).optional(),
    saveResult: z.boolean().optional(),
    /** 값 꼴 검사·「칸 전부 빔」 검사(기본 켬). */
    shapeCheck: z
      .boolean()
      .optional()
      .describe('값 꼴 검사와 「한 칸이 모든 행에서 빔」 검사(기본 true). 늘 비는 선택 칸(할인가·부제 등)이 있으면 false로 끄거나 quality.requiredFields로 꼭 있어야 할 칸만 지정한다. 0행 검사는 끌 수 없다.'),
    /** 수집의 Chrome을 띄울 PC(Chrome을 빌려 주는 쪽의 PC id). 생략하면 메인. */
    worker: z.string().min(1).max(128).optional().describe('수집의 Chrome을 띄울 PC(Chrome을 빌려 주는 쪽의 PC id). 생략하면 앱이 도는 메인 PC. 설정·결과·받은 파일은 이 PC와 무관하게 앱 데이터 폴더에 남는다.'),
    /** 사람 브라우저 길 표시. */
    humanBrowser: z.boolean().optional(),
    ...(ai
      ? {
          /** 못 찾은 실패를 추출 분석으로 넘길지. 생략하면 넘긴다. */
          reanalysisOnFailure: z.boolean().optional(),
        }
      : {}),
    /** 직전 성공 결과와 같으면 저장을 건너뛸지. 생략하면 건너뛴다. */
    dedupeUnchanged: z.boolean().optional(),
    macroSpecs: z.array(macroSpecSchema).optional(),
    loginUrlPattern: z.string().optional().describe('로그인 화면으로 알아챌 주소 패턴(정규식). 이 주소에 닿으면 로그인 화면으로 본다.'),
    loginTarget: z.string().optional().describe('보이면 로그인 화면으로 알아챌 요소의 선택자.'),
    login: loginSpecSchema.optional().describe('로그인 화면이 뜨면 키로 로그인하는 단계. 값이 아니라 키 이름만 적는다(키 관리에 LOGIN_로 시작하는 이름으로 넣는다). 키가 없으면 청하고 그 수집은 로그인이 필요하다는 까닭으로 실패한다.'),
    hostLogins: z.record(z.string(), loginSpecSchema).optional().describe('호스트별 로그인 단계. 로그인이 다른 호스트(SSO)에서 열릴 때 호스트 이름을 키로 적는다.'),
    collectionConfigs: z.array(collectionConfigSchema),
  });
}

export const webCrawlerConfigRequestSchema = createWebCrawlerConfigRequestSchema();

/**
 * zod 스키마를 JSON Schema로 바꾼다. 재귀(조건·추출 칸)는 `$ref`로 나온다. 크기를 줄이려고 `$schema` 선언은 뺀다.
 */
export function toConfigJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const json = zodToJsonSchema(schema, { target: 'jsonSchema7', $refStrategy: 'root' }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}

/** 설정 스키마를 JSON Schema로 낸다(`config_schema` 동작의 `schema`) — 위 zod 스키마에서 만들므로 칸이 바뀌면 따라 바뀐다. */
export function buildWebCrawlerConfigJsonSchema(options: WebCrawlerConfigSchemaOptions = {}): Record<string, unknown> {
  return toConfigJsonSchema(createWebCrawlerConfigRequestSchema(options));
}
