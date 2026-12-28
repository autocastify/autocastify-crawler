/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import {
  AttributeSelectorModeType,
  CollectionContentType,
  ContentType,
  ConverterActionType,
  ConverterConcatPositionType,
  DataType,
} from './constant.type.js';
import { FilterSpec } from './filter.type.js';
import type { BaseMacro, BrowserOptions, DeclarativeMacroSpec, WaitForSelectorOptions } from '@autocast/browser';

export type { BrowserOptions, WaitForSelectorOptions } from '@autocast/browser';

/** RequiredWebCrawlerConfig 공개 타입을 정의한다. */
export type RequiredWebCrawlerConfig = WebCrawlerConfig & RequiredWebCrawlerSpec;

/** RequiredWebCrawlerSpec 공개 타입을 정의한다. */
export type RequiredWebCrawlerSpec = WebCrawlerSpec & {
  maxConcurrency: number;
};

/** 소스 종류 — 생략하면 `BROWSER`(브라우저로 연다). `HTML`·`RSS`는 브라우저 없이 가져온다. */
export type SourceType = 'BROWSER' | 'HTML' | 'RSS' | 'JSON' | 'ANDROID';

/** 안드로이드 화면 이동 단계 하나다 — `@autocast/android`의 `NavigationStep`에서 `index`를 뺀 꼴이다(시간은 밀리초). 녹화 전용 단계(`record`·`mark`·`focus`·`capture`)는 쓸 수 없다. */
export interface AndroidCrawlStep {
  /** `tap`·`longPress`·`type`·`press`·`swipe`·`wait`·`pause`·`launch`·`open`. 녹화 전용 단계는 크롤 소스에서 거절한다. */
  action: string;
  args: Record<string, unknown>;
  /** 화면 글자 조건 — `{ text }`·`{ desc }`·`{ id }`·`{ not: … }`. 거짓이면 이 단계를 건너뛴다. */
  when?: Record<string, unknown>;
  /** 실패해도 이어 간다. */
  optional?: boolean;
}

/** `ANDROID` 소스 설정이다 — 앱을 열고 `steps`로 화면에 간 뒤 화면 구조(`uiautomator dump` XML)에서 `collectionConfigs`를 추출한다. */
export interface AndroidSourceSpec {
  /** 열 앱 패키지다. `url`과 함께 쓸 수 없고 둘 다 없으면 지금 화면에서 시작한다. */
  package?: string;
  url?: string;
  steps: AndroidCrawlStep[];
  /** 넘겨 보며 수집한다 — 화면마다 추출해 `itemKey`로 합치고 새 항목이 없으면 멈춘다. */
  scroll?: { swipe: { from: [number, number]; to: [number, number]; duration?: number }; maxScreens: number };
  /** 기기 시리얼이다. 생략하면 `AUTOCAST_ANDROID_SERIAL` 또는 `emulator-5554`. */
  serial?: string;
}

/** 수집 소스. 🔴 `BROWSER`가 아니면 매크로·페이지네이션·후속 링크 수집(LINK)을 쓸 수 없다 — 쓰면 거절한다. */
export interface SourceSpec {
  type: SourceType;
  /** 요청 헤더 — 브라우저 없는 소스에서만 쓴다. */
  headers?: Record<string, string>;
  /** `type: 'ANDROID'`일 때 필수. */
  android?: AndroidSourceSpec;
}

/** WebCrawlerSpec 공개 계약을 정의한다. */
export interface WebCrawlerSpec {
  title: string;
  url: string;
  /** 소스 종류와 요청 헤더. 생략하면 `{type: 'BROWSER'}`다. */
  source?: SourceSpec;
  args?: Record<string, unknown>;
  /**
   * 페이지 타임아웃 설정 (밀리초)
   * - 페이지 이동/로딩 대기 시간
   * - DOM 요소 대기 시간
   *
   * 기본값: 6000ms (6초)
   */
  timeout?: number;
  /** 브라우저 구현과 무관하게 지원하는 실행 옵션이다. */
  browserOptions?: BrowserOptions | null;
  /** @deprecated `browserOptions`를 사용한다. 기존 저장 설정 호환을 위해 유지한다. */
  puppeteerOptions?: LegacyPuppeteerOptions | null;
  /**
   * 동시 크롤링 최대수
   * 기본값: 1
   */
  maxConcurrency?: number;
  /** 결과 보존 일수다. 생략하면 소비 애플리케이션 기본값, 0이면 자동 삭제하지 않는다. */
  resultRetentionDays?: number;
  /** 결과를 남길지. 생략하면 남기지 않는다(휘발) — 수집을 돌리는 쪽의 호출 인자가 이 값보다 우선한다. 남기면 `resultRetentionDays`를 따른다. */
  saveResult?: boolean;
  /**
   * 값 꼴 검사를 켠다(기본 켬). 설정을 만들 때 본 견본 행의 값 꼴(`collectionConfigs[].valueShapes`)을 수집마다 대조하고, 어긋나면 성공이 아니다.
   * 🔴 0행은 이 값과 상관없이 언제나 실패다.
   */
  shapeCheck?: boolean;
  /**
   * 수집의 Chrome을 띄울 PC(Chrome을 빌려 주는 쪽의 PC id). 생략하면 앱이 도는 PC(메인)다.
   * 🔴 Chrome만 그 PC에서 돌고 설정·결과·받은 파일은 앱 데이터 폴더에 남는다. 그 PC에서는 앱이 프로필 폴더를 만들지 않는다.
   */
  worker?: string;
  /** 사람 브라우저 길 — 사람 브라우저(클로드 크롬 등)에서 추출 스크립트로 모은 JSON을 받아 같은 검사·다듬기를 태운다는 표시다. */
  humanBrowser?: boolean;
  /**
   * 수집 selector를 못 찾았을 때 **그 페이지를 추출 분석으로 넘길지**. 생략하면 넘긴다.
   *
   * 🔴 **끄면 코퍼스 표본·스냅샷·재분석 큐 어디에도 남지 않는다.** 실패한 그 순간의 페이지 전체
   * (HTML)가 저장소로 들어가는 경로이므로, **바깥에 나가면 안 되는 페이지를 크롤하는 설정**은
   * 이것을 꺼야 한다 — 로그인 뒤 화면·개인 정보가 든 목록이 그렇다.
   *
   * ⚠️ **크롤 자체는 달라지지 않는다.** 껐다고 실패가 성공이 되지 않고, 응답도 그대로 422
   * `SELECTOR_NOT_FOUND`다. 달라지는 것은 **그 실패를 분석 대상으로 남기느냐**뿐이다.
   */
  reanalysisOnFailure?: boolean;
  /**
   * 직전 성공 결과와 내용이 같으면 새 결과를 저장하지 않고 직전 결과를 돌려줄지. 생략하면 건너뛴다.
   *
   * 🔴 **`false`는 같은 내용도 매번 새 행으로 남긴다.** 수집 시각 자체가 의미인 설정만 끈다.
   */
  dedupeUnchanged?: boolean;
  macroSpecs?: MacroSpec[];
  /** 로그인 화면으로 알아챌 주소 패턴(정규식 문자열). 이 주소에 닿으면 로그인 화면이다. */
  loginUrlPattern?: string;
  /** 보이면 로그인 화면으로 알아챌 요소의 선택자. */
  loginTarget?: string;
  /** 로그인 화면에서 키로 로그인하는 단계. `hostLogins`에 그 호스트가 있으면 그쪽이 우선이다. */
  login?: LoginSpec;
  /** 호스트별 로그인 단계(SSO처럼 로그인이 다른 호스트에서 열릴 때). 키는 호스트 이름이다. */
  hostLogins?: Record<string, LoginSpec>;
}

/** 로그인 뒤에 누를 단추 규칙(약관 동의·「다른 기기 로그아웃」 안내 등)이다. 규칙마다 한 시도에 최대 3번 누른다. */
export interface AfterLoginRule {
  /** 이 선택자가 보일 때만 누른다. 생략하면 `click`이 보이면 누른다. */
  when?: string;
  click: string;
}

/**
 * 로그인 한 단계다. 🔴 값이 아니라 **키 이름**만 담는다 — 값은 키 관리(앱 범위 키)에서 온다.
 * 재생기 시나리오의 login과 같은 이름·뜻이다(`usernameKey`·`passwordKey`·`afterLogin`).
 */
export interface LoginSpec {
  usernameSelector: string;
  passwordSelector: string;
  submitSelector: string;
  /** 아이디 키 이름. 예: `LOGIN_EXAMPLE_COM_USER`. */
  usernameKey: string;
  /** 비밀번호 키 이름. 예: `LOGIN_EXAMPLE_COM_PASS`. */
  passwordKey: string;
  afterLogin?: AfterLoginRule[];
}

/** 기존 저장 설정의 Puppeteer 옵션을 읽기 위한 호환 계약이다. */
export type LegacyPuppeteerOptions = BrowserOptions & Record<string, unknown>;

/** WebCrawlerConfig 공개 계약을 정의한다. */
export interface WebCrawlerConfig extends WebCrawlerSpec {
  collectionConfigs: CollectionConfig[];
}

/** CollectionSpec 공개 계약을 정의한다. */
export interface CollectionSpec {
  selector: string;
  contentType: CollectionContentType;
  dataName: string;
  dataKey: string;
  waitForSelector?: WaitForSelectorOptions;
  /**
   * 항목을 가리는 필드(`dataKey`). 있으면 직전 성공 결과와 비교해 새로 나온 항목 수를 결과에 남긴다.
   * 생략하면 새 항목 수를 세지 않는다(null).
   */
  itemKey?: string;
  /**
   * 페이지가 받은 응답 중 주소가 맞는 JSON 본문을 결과(`capturedResponses`)에 함께 낸다.
   * 화면이 부르는 API 응답을 그대로 읽을 때 쓴다 — 생략하면 결과는 이전과 같다.
   */
  captureResponses?: CaptureResponsesSpec;
  /**
   * 화면에 걸린 조회 조건 칸(select·날짜·검색 등)의 지금 값을 결과(`formState`)에 함께 낸다.
   * `BROWSER` 소스 전용이며 iframe·shadow DOM 안은 읽지 않는다. 생략하면 결과는 이전과 같다.
   */
  captureFormState?: boolean;
}

/** 화면의 조회 조건 칸 하나의 지금 값이다. */
export interface FormStateField {
  /** `name`, 없으면 `id`, 그것도 없으면 빈 글. */
  name: string;
  /** 이어진 `<label>`·`aria-label`·`title`. 없으면 빈 글. */
  label: string;
  /** `select` 또는 input의 `type`. */
  type: string;
  /** 지금 값. `select`는 보이는 글이다(여러 개면 `, `로 잇는다). */
  value: string;
}

/** 응답 본문 수집 조건이다. */
export interface CaptureResponsesSpec {
  /** 응답 주소에 대는 정규식(`RegExp` 문법). */
  urlPattern: string;
  /** 최대 수집 개수. 기본 5. */
  maxCount?: number;
}

/** 수집한 응답 하나다. JSON이 아닌 본문은 담지 않는다. */
export interface CapturedResponse {
  url: string;
  status: number;
  body: unknown;
}

/** PaginationSpec 공개 계약을 정의한다. */
export interface PaginationSpec {
  selector: string;
  baseUrl: string;
  /**
   * 페이지네이션 수집 제한 수
   * 기본값: 100 (0보다 작은 수와 무제한은 설정할 수 없습니다)
   */
  limit?: number;
  extractionSpec: ExtractionSpec;
}

/**
 * 수집 하나가 **실제로 어디에 도달했는지**에 대한 관측.
 *
 * 🔴 **요청한 URL과 도달한 URL이 다른 것을 잡는 유일한 단서다.** 매크로가 로그인으로 튀거나
 * 대기열·오류 페이지로 리다이렉트돼도 추출 자체는 "성공"으로 끝날 수 있다 — 그러면 호출자는
 * 실패한 줄 모른다. 저장 전 시험 수집(preview)이 이 값을 보여 그 자리에서 드러내는 것이 목적이다.
 *
 * 리다이렉트 **경로**는 담지 않는다. 브라우저 포트에 응답 이벤트 훅이 없어 넓혀야 하는데,
 * "다른 곳에 도달했다"는 최종 URL만으로 이미 잡힌다(사용자 판단, 2026-09-06).
 */
export interface NavigationObservation {
  /** 어느 수집인가. `CollectionConfig.dataKey`다. */
  dataKey: string;
  /** 설정의 URL에 args를 적용한 값 */
  requestedUrl: string;
  /** 매크로·대기까지 끝난 뒤 실제로 보고 있던 주소 */
  finalUrl: string;
  /** 마지막 응답의 HTTP 상태. 알 수 없으면 `null`. */
  statusCode: number | null;
  /**
   * 도달한 화면의 보이는 글 앞부분(최대 500자). 로그인·캡차·접속 제한 화면을 주소만으로 못 가를 때(같은 주소에 안내문만 뜨는 경우) 까닭 판정에 쓴다.
   * 읽지 못했거나 정적 소스면 없다.
   */
  pageText?: string;
  /** `ANDROID` 소스에서 맨 앞에 떠 있던 앱 — 요청한 앱이 아닌 곳(로그인·권한 창)에 도달한 것을 잡는다. */
  app?: { package: string; activity: string };
}

/**
 * 수집마다 도달 지점을 알려받는다.
 *
 * 크롤링 결과(`CollectionResult[]`)에 끼우지 않고 관측자로 받는 이유: 기존 호출자와 CLI의
 * 반환 계약을 깨지 않으면서 필요한 쪽만 구독하게 하려는 것이다.
 */
export type NavigationObserver = (observation: NavigationObservation) => void;

/** 수집 결과 품질 기준이다 — 모두 선택이며 어기면 경고(기본) 또는 실패로 처리한다. */
export interface CollectionQualitySpec {
  /** 이 행 수보다 적으면 어긴 것이다. */
  minRows?: number;
  /** 이 필드(`dataKey`)는 비어 있으면 안 된다 — 한 행이라도 비면 어긴 것이다. */
  requiredFields?: string[];
  /** 필드별 빈 값 비율 상한(0~1). 생략하면 기본 규칙(0.5)을 쓴다. */
  maxEmptyRatio?: number;
  /** 어겼을 때의 처리. 기본 `warn`(경고만 남기고 성공), `fail`이면 실패 행을 남기고 422로 응답한다. */
  onViolation?: 'warn' | 'fail';
}

/** CollectionConfig 공개 계약을 정의한다. */
export interface CollectionConfig extends CollectionSpec {
  quality?: CollectionQualitySpec;
  /** 칸별 값 꼴(견본 행에서 뽑은 것) — 수집마다 대조한다. */
  valueShapes?: Record<string, { kind: 'text' | 'number' | 'date' | 'url'; minLength: number; maxLength: number; maxEmptyRatio: number }>;
  extractionSpecs: ExtractionSpec[];
  paginationSpec?: PaginationSpec;
  filterSpecs?: FilterSpec[];
  macroSpecs?: MacroSpec[];
}

/** 페이지 상태 조건은 `@autocast/browser`가 소유한다. */
export type { AtomicConditionSpec, ConditionSpec } from '@autocast/browser';

/** 크롤링 가능 상태를 정의한다. */
export type CrawlabilityStatus =
  | 'CRAWLABLE'
  | 'LOGIN_REQUIRED'
  | 'MODAL_BLOCKED'
  | 'ACCESS_DENIED'
  | 'CAPTCHA_REQUIRED'
  | 'CONTENT_NOT_READY';

/**
 * 매크로 타입은 `@autocast/browser`가 소유한다.
 *
 * 🔴 **`EXPRESS`만 크롤러에 남는다.** 임의 코드 실행은 드라이버 원본을 꺼내야 해서 공용
 * 패키지의 드라이버 격리를 깨뜨린다 — 구현은 `core/web-crawler-macro.class.ts`가 주입한다.
 */
export type {
  AutoScrollMacro,
  AutoScrollReason,
  AutoScrollResult,
  BaseMacro,
  ClickMacro,
  DismissOverlayMacro,
  LoginMacro,
  MacroExecutionDetails,
  MacroExecutionResult,
  MacroExecutionStatus,
  OverlayDismissStrategy,
  TypeMacro,
} from '@autocast/browser';

/** ExpressLangSpec 공개 계약을 정의한다. */
export interface ExpressLangSpec {
  code: string;
  context?: Record<string, unknown>;
}

/** ExpressLangMacro 공개 계약을 정의한다. */
export interface ExpressLangMacro extends BaseMacro, ExpressLangSpec {
  action: 'EXPRESS';
}

/** MacroSpec 공개 타입을 정의한다. */
export type MacroSpec = DeclarativeMacroSpec | ExpressLangMacro;
/** ConverterSpec 공개 타입을 정의한다. */
export type ConverterSpec = ExpressLangConverterSpec | ConcatConverterSpec | ReplaceConverterSpec | DateTimeConverterSpec;

/** BaseConverterSpec 공개 계약을 정의한다. */
export interface BaseConverterSpec {
  action: ConverterActionType;
}

/** ExpressLangConverterSpec 공개 계약을 정의한다. */
export interface ExpressLangConverterSpec extends BaseConverterSpec, ExpressLangSpec {
  action: 'EXPRESS';
}

/** ConcatConverterSpec 공개 계약을 정의한다. */
export interface ConcatConverterSpec extends BaseConverterSpec {
  action: 'CONCAT';
  text: string;
  position?: ConverterConcatPositionType;
}

/** ReplaceConverterSpec 공개 계약을 정의한다. */
export interface ReplaceConverterSpec extends BaseConverterSpec {
  action: 'REPLACE';
  pattern: string;
  replacement: string;
}

/** DateTimeConverterSpec 공개 계약을 정의한다. */
export interface DateTimeConverterSpec extends BaseConverterSpec {
  action: 'DATETIME';
  format: string;
}

/** ExtractionSpec 공개 계약을 정의한다. */
export interface ExtractionSpec {
  // THIS 선택자는 현재 컬렉션의 노드를 의미한다.
  selector: string | 'THIS';
  attributeSelectorMode?: AttributeSelectorModeType;
  contentType: ContentType;
  accept?: ContentType;
  dataName: string;
  dataType: DataType;
  dataKey: string;
  converter?: ConverterSpec;
  extractionSpecs?: ExtractionSpec[];
  /** LINK 후속 페이지의 추출 설정을 동적으로 발견할 때 사용하는 정책이다. */
  discovery?: ExtraExtractionDiscoverySpec;
  description?: string;
  /**
   * `FILE`·`IMAGE` 칸의 주소로 파일을 실제로 받을지. 받는 일은 수집을 돌리는 쪽(서버)이 한다 — 이 패키지는 값(주소)만 낸다.
   * 받은 파일은 같은 프로필의 로그인(쿠키) 그대로 받는다.
   */
  download?: boolean;
}

/** 후속 링크 추출 설정의 동적 발견 정책이다. */
export interface ExtraExtractionDiscoverySpec {
  enabled: boolean;
  /** 신규 설정은 WEB_PAGE_CONTENT를 사용한다. NEWS_ARTICLE은 저장된 설정 호환용이다. */
  profileType: 'WEB_PAGE_CONTENT' | 'NEWS_ARTICLE';
  /** 범용 웹페이지 본문 결과 계약이다. */
  content?: AiContentExtractionSpec;
  requiredFields?: ArticleExtractionField[];
  /** 한 실행에서 같은 도메인에 허용할 최대 후속 링크 수다. 기본값은 20이다. */
  maxLinksPerDomain?: number;
  /** 같은 도메인 후속 페이지의 최대 동시 실행 수다. 기본값은 2다. */
  maxConcurrencyPerDomain?: number;
}

/** AI가 발견한 본문을 결과로 저장하는 방법이다. */
export interface AiContentExtractionSpec {
  dataName: string;
  dataKey: string;
  contentType: 'TEXT' | 'HTML';
  /** 본문으로 인정할 최소 문자 수다. 기본값은 100이다. */
  minLength?: number;
}

/** 뉴스 기사 프로필이 지원하는 표준 필드다. */
export type ArticleExtractionField = 'title' | 'body' | 'publishedAt' | 'author' | 'representativeImage';

/** ExtractionResult 공개 계약을 정의한다. */
export interface ExtractionResult {
  // todo 기존 코드 호환성 때문에 선택적 속성을 사용함. id, parentId
  id?: string | null;
  parentId?: string | null;
  contentType: ContentType;
  dataName: string;
  dataType: DataType;
  dataKey: string;
  dataOriginValue?: string | null;
  dataValue?: string | null;
  postProcessing?: ExtractionPostProcessing;
  /** 후속 페이지 추출에 적용된 영속 프로필 정보다. */
  extractionProfile?: AppliedExtractionProfile;
  /** LINK 후속 페이지 실행 상태와 안전한 추적 metadata다. */
  extraCrawl?: ExtraCrawlMetadata;
}

/** CollectionResult 공개 계약을 정의한다. */
export interface CollectionResult {
  dataName: string;
  dataKey: string;
  createdAt: Date;
  contentType: CollectionContentType;
  extractions: ExtractionResult[][];
  paginationExtractions?: ExtractionResult[][];
  /** `captureResponses`를 쓴 수집에서만 있다. */
  capturedResponses?: CapturedResponse[];
  /** `captureFormState`를 쓴 브라우저 수집에서만 있다. 빈 배열은 조건 칸 없음, 칸이 없으면 모름(읽지 못함)이다. */
  formState?: FormStateField[];
}

/** WebCrawlerCollectionResult 공개 계약을 정의한다. */
export interface WebCrawlerCollectionResult {
  title: string;
  url: string;
  collections: CollectionResult[];
}

/** ExtractionPostProcessing 공개 계약을 정의한다. */
export interface ExtractionPostProcessing {
  targetId: string;
  extractionSpecs?: ExtractionSpec[];
  discovery?: ExtraExtractionDiscoverySpec;
}

/** 후속 페이지 결과에 적용된 프로필 식별 정보다. */
export interface AppliedExtractionProfile {
  id: string;
  version: number;
  profileKey: string;
  sourceUrl?: string;
  finalUrl?: string;
  canonicalUrl?: string | null;
}

/** 후속 링크 실행 상태다. */
export type ExtraCrawlStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'SKIPPED';

/** 원본 LINK 결과에 기록하는 후속 실행 metadata다. */
export interface ExtraCrawlMetadata {
  status: ExtraCrawlStatus;
  sourceUrl: string;
  finalUrl?: string;
  canonicalUrl?: string | null;
  profile?: Pick<AppliedExtractionProfile, 'id' | 'version' | 'profileKey'>;
  errorCode?: string;
}

/** WebCrawlerResult 공개 계약을 정의한다. */
export interface WebCrawlerResult {
  title: string;
  url: string;
  collections: CollectionResult[];
}
