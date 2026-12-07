/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { z } from 'zod';
import { resolveUserDataDir } from '@autocast/browser';
import type { AutoScrollMacro, ClickMacro, DismissOverlayMacro, LoginMacro, TypeMacro } from '@autocast/browser';

/**
 * 페이지 상태를 바꾸는 스텝.
 *
 * 🔴 **엔진이 기존 크롤러를 대체하려면 도달 능력이 같아야 한다.** 로그인이 필요한 페이지에
 * 도달조차 못 하면 대체가 성립하지 않는다 — *"지금 운영에서 안 쓴다"* 는 것은 **영원히 필요
 * 없다는 뜻이 아니다**(사용자 지적, 2026-09-06. 처음에 `LOGIN`·`TYPE`을 그 이유로 뺐던 것을
 * 되돌렸다).
 *
 * 🔴 **`EXPRESS`(임의 코드)만 계속 받지 않는다.** 드라이버 원본을 꺼내야 해서 엔진의 드라이버
 * 격리를 깨뜨린다 — 이건 "안 쓰니까"가 아니라 **구조적인 이유**라 성격이 다르다.
 *
 * 실행은 공용 `DefaultBrowserMacro`가 이미 전부 구현하고 있어 계약만 넓히면 된다.
 */
export type AccessStep = ClickMacro | TypeMacro | AutoScrollMacro | DismissOverlayMacro | LoginMacro;

/**
 * 페이지에 도달하기 위한 전처리 계획.
 *
 * 🔴 **`ExtractionPlan`(추출)과 분리한다** — 섞으면 도달 실패와 추출 실패가 구분되지 않는다.
 * 자격증명이 필요한 매크로(로그인)는 추론할 수 없어 **사람이 적는 영역**이며, 그래서 엔진이
 * 자동으로 만들어 낼 수 없을 뿐 **받지 못하는 것은 아니다.**
 *
 * 두 층으로 되어 있다 — **어떻게 띄우는가**(stealth·UA·헤더·뷰포트·대기)와 **도달한 뒤
 * 무엇을 하는가**(`steps`).
 */
export interface AccessPlan {
  readonly timeoutMs: number;
  /** 네트워크가 잠잠해질 때까지 기다린다. 클라이언트 렌더링 페이지에 필요하다. */
  readonly waitUntilNetworkIdle: boolean;
  /** 추가 대기(ms). 지연 렌더링을 잡는 마지막 수단이다. */
  readonly settleMs: number;
  readonly viewport: { readonly width: number; readonly height: number };
  /**
   * 봇 탐지 우회 플러그인을 쓴다.
   *
   * 🔴 **이것이 도달 여부를 가른다.** 끈 채로 `kr.investing.com`은 **403·0행**이고 켜면
   * **200·51행**이다(2026-09-06 실측). 매크로 이전에 갈리는 자리라 기본값이 켜짐이다.
   *
   * 🔴 **기존 크롤러도 전역으로 켜고 돈다**(`PUPPETEER_USE_STEALTH=true`). 두 쪽 기본값이
   * 갈리면 같은 주소에서 다른 문서를 받고 그 차이가 추출 성능 차이로 잘못 읽힌다.
   */
  readonly stealth: boolean;
  /**
   * 브라우저 프로필 디렉터리. **사람이 한 번 로그인·캡차를 풀어 둔 세션을 그대로 쓴다.**
   *
   * 🔴 **크롤러와 같은 폴더를 공유하는 것이 요점이다.** 기존 크롤러는
   * `PUPPETEER_USER_DATA_DIR`(운영값 `./storage/puppeteer-data`)로 프로필을 재사용해 사실상
   * 사람처럼 접근한다 — 엔진만 안 쓰면 **같은 주소에서 다른 문서를 받는다.** `stealth`를
   * 크롤러 기본값에 맞춘 것과 완전히 같은 이유다.
   *
   * 🔴 **캡차·로그인이 걸린 곳은 이것 말고 길이 없다.** 캡차는 사람이 푸는 것이라 UA·헤더를
   * 아무리 고쳐도 안 뚫린다(네이버 쇼핑 실측 2026-09-13: 다섯 조합 전부 HTTP 405).
   *
   * ⚠️ **같은 프로필을 두 브라우저가 동시에 열 수 없다.** 크롤이 도는 중이거나 사람이 그
   * 폴더로 Chrome을 띄워 두면 `capture`가 그 캡처만 빈 임시 프로필로 비켜 뜬다(쿠키 없이,
   * UA·헤더·stealth는 같다). 프로필이 비어 있으면 이 값 그대로 뜬다.
   */
  readonly userDataDir?: string;
  /**
   * 브라우저 창을 띄우지 않고 도는가. **기본은 `true`(안 뜬다).**
   *
   * 🔴 **사람이 로그인·캡차를 처리하려면 `false`가 필요하다.** 그전까지 엔진은 `true`로
   * 하드코딩돼 있어 **뜨게 할 방법이 없었다** — 크롤러는 이미 `PUPPETEER_HEADLESS` 런타임
   * 설정으로 고를 수 있었는데 엔진만 못 골랐다.
   *
   * ⚠️ **기본값을 바꾸지 않는다.** 기본이 뜨는 쪽이 되면 무인 실행에서 창이 계속 떠오른다.
   */
  readonly headless?: boolean;
  /**
   * 내부 주소로 가는 요청(문서 이동·리다이렉트·JS 이동·하위 요청)을 막는다. **기본은 꺼짐.**
   *
   * 🔴 사람이 넣은 주소를 여는 길(사이트 알려주기 `page.analyze@1`)은 켠다 — 안 켜면 공개 페이지가
   * 127.0.0.1·사설망·169.254(메타데이터)로 옮겨 가거나 그쪽을 하위 요청으로 읽어도 모른다.
   * 크롤러·테스트는 로컬 픽스처(127.0.0.1)를 열어야 해서 기본을 켜지 않는다.
   */
  readonly publicTargetsOnly?: boolean;
  /** 기본 UA를 덮는다. 비우면 공용 브라우저 패키지의 기본값을 쓴다. */
  readonly userAgent?: string;
  /** 기본 헤더 위에 덮어쓸 추가 헤더. `Accept-Language`로 지역 리다이렉트를 다루는 자리다. */
  readonly extraHttpHeaders?: Readonly<Record<string, string>>;
  /**
   * 도달한 뒤 페이지 상태를 바꾸는 스텝. 순서대로 돈다.
   *
   * 🔴 **지연 렌더링·상태 전환은 여기서만 다룬다.** 없으면 아래쪽 행이 껍데기로 남아
   * **엔진이 껍데기 행을 진짜 목록으로 착각한다** — 코인마켓에서 실제로 그랬다(2026-09-06).
   */
  readonly steps?: readonly AccessStep[];
}

/**
 * 대부분의 정적·클라이언트 렌더링 페이지에 통하는 기본값.
 *
 * 🔴 **`headless: false`(headful)는 기본값이 아니다.** 같은 실측에서 stealth 대비 추가 이득이
 * 없었다 — 기존 크롤러가 그렇게 두는 것은 디버깅 편의로 보이며 따라갈 근거가 없다.
 */
export const DEFAULT_ACCESS_PLAN: AccessPlan = {
  timeoutMs: 30_000,
  waitUntilNetworkIdle: true,
  settleMs: 500,
  viewport: { width: 1440, height: 900 },
  stealth: true,
};

/**
 * 부분 계획을 기본값 위에 얹는다.
 *
 * `viewport`는 통째로 갈아 끼우지 않고 항목별로 덮는다 — 높이만 바꾸려다 너비가 사라지는
 * 실수를 막는다.
 */
export function resolveAccessPlan(partial?: Partial<AccessPlan>, env: NodeJS.ProcessEnv = process.env): AccessPlan {
  /**
   * 🔴 **프로필 기본값은 크롤러의 환경변수에서 온다.** 크롤러가 `PUPPETEER_USER_DATA_DIR`로
   * 재사용하는 그 폴더를 엔진도 그대로 써야 **같은 주소에서 같은 문서**를 받는다 — 갈리면
   * 그 차이가 추출 성능 차이로 잘못 읽힌다(`stealth`를 맞춘 것과 같은 이유).
   *
   * 계획에 적힌 값이 우선이고, 빈 문자열은 없는 것으로 본다.
   */
  const profile = resolveUserDataDir(partial?.userDataDir ?? env.PUPPETEER_USER_DATA_DIR);

  /**
   * 🔴 **기본은 `true`(안 뜬다).** 크롤러와 같은 환경변수를 같은 기본값으로 읽는다 — 두 쪽이
   * 갈리면 같은 설정으로 한쪽만 창이 뜬다. 계획에 적은 값이 환경변수보다 우선한다.
   */
  const headless = partial?.headless ?? (env.PUPPETEER_HEADLESS === undefined ? true : env.PUPPETEER_HEADLESS !== 'false');

  return {
    ...DEFAULT_ACCESS_PLAN,
    ...partial,
    userDataDir: profile,
    headless,
    viewport: { ...DEFAULT_ACCESS_PLAN.viewport, ...partial?.viewport },
  };
}

/** 매크로의 `when`·`successCondition`이 쓰는 조건. 공용 브라우저 패키지의 계약과 같다. */
const conditionSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.object({ type: z.literal('URL_MATCHES'), pattern: z.string() }).strict(),
    z.object({ type: z.literal('SELECTOR_EXISTS'), selector: z.string() }).strict(),
    z.object({ type: z.literal('SELECTOR_MISSING'), selector: z.string() }).strict(),
    z.object({ type: z.literal('TEXT_CONTAINS'), text: z.string() }).strict(),
    z.object({ type: z.literal('HTTP_STATUS'), statuses: z.array(z.number().int()) }).strict(),
    z.object({ any: z.array(conditionSchema) }).strict(),
    z.object({ all: z.array(conditionSchema) }).strict(),
  ]),
);

const baseStepShape = {
  trigger: z.literal('PAGE').default('PAGE'),
  when: conditionSchema.optional(),
  successCondition: conditionSchema.optional(),
  maxAttempts: z.number().int().positive().optional(),
  onFailure: z.enum(['ERROR', 'CONTINUE']).optional(),
};

/**
 * 상태 전환 스텝의 스키마.
 *
 * 🔴 **`EXPRESS`를 적으면 여기서 거절된다** — 열거에 없어 union이 맞지 않는다. 조용히 무시하면
 * 사람은 적었는데 안 도는 것을 모른다. 나머지 선언적 매크로는 기존 크롤러와 같은 집합을 받는다.
 */
const stepSchema = z.union([
  z.object({ ...baseStepShape, action: z.literal('CLICK'), selector: z.string().min(1), text: z.string().optional() }).strict(),
  z
    .object({ ...baseStepShape, action: z.literal('TYPE'), selector: z.string().min(1), text: z.string() })
    .strict(),
  /**
   * 🔴 **자격증명은 여기 담기지 않는다.** `usernameSecret`·`passwordSecret`은 **환경 변수 이름**
   * 이고 값은 실행 서버의 `process.env`에서 온다 — 접근 계획 파일에 평문이 들어갈 자리가 없다
   * (기존 크롤러 설정과 같은 규칙).
   */
  z
    .object({
      ...baseStepShape,
      action: z.literal('LOGIN'),
      loginUrl: z.string().min(1),
      usernameSelector: z.string().min(1),
      usernameSecret: z.string().min(1),
      passwordSelector: z.string().min(1),
      passwordSecret: z.string().min(1),
      submitSelector: z.string().min(1),
    })
    .strict(),
  z
    .object({
      ...baseStepShape,
      action: z.literal('AUTO-SCROLL-DOWN'),
      containerSelector: z.string().optional(),
      itemSelector: z.string().optional(),
      scrollDelay: z.number().int().nonnegative().optional(),
      scrollStep: z.number().int().positive().optional(),
      stableIterations: z.number().int().positive().optional(),
      maxTimeout: z.number().int().nonnegative().optional(),
      maxScrolls: z.number().int().positive().optional(),
      minimumItemCount: z.number().int().nonnegative().optional(),
      minimumGrowth: z.number().int().nonnegative().optional(),
    })
    .strict(),
  z
    .object({
      ...baseStepShape,
      action: z.literal('DISMISS-OVERLAY'),
      strategies: z.array(z.enum(['CLICK', 'ESCAPE', 'REMOVE', 'HIDE', 'RESTORE_SCROLL'])).min(1),
      selector: z.string().optional(),
      closeSelector: z.string().optional(),
      backdropSelector: z.string().optional(),
    })
    .strict(),
]);

/**
 * 사람이 쓴 접근 계획 파일의 스키마.
 *
 * 🔴 **모르는 키를 조용히 버리지 않고 거절한다**(`strict`). 오타나 받지 않는 기능(`EXPRESS`
 * 등)을 적었을 때 "적었는데 안 먹는다"가 되면 그 위에서 다음 판단이 쌓인다 — 이 도메인의
 * 최대 실패 모드인 조용한 성공이 설정 파일에서 재현되는 것이다.
 */
export const accessPlanFileSchema = z
  .object({
    timeoutMs: z.number().int().positive().optional(),
    waitUntilNetworkIdle: z.boolean().optional(),
    settleMs: z.number().int().nonnegative().optional(),
    viewport: z
      .object({ width: z.number().int().positive(), height: z.number().int().positive() })
      .partial()
      .strict()
      .optional(),
    stealth: z.boolean().optional(),
    userDataDir: z.string().min(1).optional(),
    headless: z.boolean().optional(),
    publicTargetsOnly: z.boolean().optional(),
    userAgent: z.string().min(1).optional(),
    extraHttpHeaders: z.record(z.string()).optional(),
    steps: z.array(stepSchema).optional(),
  })
  .strict();

/** 접근 계획 파일 내용을 검증해 완전한 계획으로 만든다. */
export function parseAccessPlan(raw: unknown): AccessPlan {
  return resolveAccessPlan(accessPlanFileSchema.parse(raw) as Partial<AccessPlan>);
}
