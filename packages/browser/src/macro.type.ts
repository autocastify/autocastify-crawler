/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */

/** 매크로가 도는 시점이다. */
export type MacroTriggerType = 'PAGE' | 'COLLECTION';

/** `COLLECTION` 매크로가 요소 대기 앞뒤 중 어디에서 도는지 가른다. */
export type CollectionMacroPhase = 'BEFORE_WAIT' | 'AFTER_WAIT';

/**
 * 매크로 동작 종류.
 *
 * 🔴 **`EXPRESS`는 열거에만 있고 이 패키지에 구현이 없다.** 임의 코드 실행은 `rawPage()`로
 * 드라이버 원본을 꺼내야 해서 이 패키지가 지키는 드라이버 격리를 깨뜨린다 — 필요한 호출자가
 * `MacroExtension`으로 직접 주입한다(웹 크롤러가 그렇게 한다). 주입하지 않으면 거절된다.
 */
export type MacroActionType = 'CLICK' | 'TYPE' | 'AUTO-SCROLL-DOWN' | 'DISMISS-OVERLAY' | 'LOGIN' | 'EXPRESS';

/** 이 패키지가 직접 구현하는 선언적 매크로 동작이다. */
export type DeclarativeMacroActionType = Exclude<MacroActionType, 'EXPRESS'>;

/** 페이지 상태를 평가하는 단일 조건이다. */
export type AtomicConditionSpec =
  | { type: 'URL_MATCHES'; pattern: string }
  | { type: 'SELECTOR_EXISTS'; selector: string }
  | { type: 'SELECTOR_MISSING'; selector: string }
  | { type: 'TEXT_CONTAINS'; text: string }
  | { type: 'HTTP_STATUS'; statuses: number[] };

/** 페이지 상태 조건을 재귀적으로 조합한다. */
export type ConditionSpec = AtomicConditionSpec | { any: ConditionSpec[] } | { all: ConditionSpec[] };

/** 매크로 실행 상태를 정의한다. */
export type MacroExecutionStatus = 'SKIPPED' | 'SUCCEEDED' | 'FAILED';

/** 매크로가 남기는 부가 관측값이다. 오토스크롤의 행 수 변화 등이 여기 담긴다. */
export type MacroExecutionDetails = Record<string, string | number | boolean | null>;

/** 매크로 실행 결과를 정의한다. */
export interface MacroExecutionResult {
  action: MacroActionType;
  trigger: MacroTriggerType;
  status: MacroExecutionStatus;
  reason?: string;
  attempts: number;
  elapsedMs: number;
  details?: MacroExecutionDetails;
}

/** 모든 매크로가 공유하는 실행 제어 항목이다. */
export interface BaseMacro {
  trigger: MacroTriggerType;
  action: MacroActionType;
  phase?: CollectionMacroPhase;
  when?: ConditionSpec;
  successCondition?: ConditionSpec;
  maxAttempts?: number;
  onFailure?: 'ERROR' | 'CONTINUE';
}

/**
 * 요소를 클릭한다.
 *
 * 🔴 **드라이버 전용 selector 문법을 `selector`에 숨기지 않는다.** 운영 설정이 puppeteer의
 * `#view-selector ::-p-text("확장형")`을 쓰는데, 문법이 selector에 숨으면 드라이버를 바꾸는
 * 순간 **조용히 안 맞는다.** 텍스트로 고르는 것은 `text`로 드러내고 어댑터가 자기 방식으로
 * 구현한다(puppeteer `::-p-text`, playwright `getByText`).
 */
export interface ClickMacro extends BaseMacro {
  action: 'CLICK';
  selector: string;
  /** 지정하면 `selector` 범위 안에서 이 텍스트를 가진 것을 고른다. */
  text?: string;
}

/** 텍스트를 입력한다. */
export interface TypeMacro extends BaseMacro {
  action: 'TYPE';
  selector: string;
  text: string;
}

/** 무한 스크롤 목록을 끝까지 내린다. */
export interface AutoScrollMacro extends BaseMacro {
  action: 'AUTO-SCROLL-DOWN';
  containerSelector?: string;
  itemSelector?: string;
  scrollDelay?: number;
  scrollStep?: number;
  stableIterations?: number;
  maxTimeout?: number;
  maxScrolls?: number;
  minimumItemCount?: number;
  minimumGrowth?: number;
}

/** 오토스크롤의 종료 이유를 정의한다. */
export type AutoScrollReason = 'BOTTOM' | 'STABLE' | 'MAX_SCROLLS' | 'TIMEOUT' | 'BLOCKED';

/** 오토스크롤의 측정 결과를 정의한다. */
export interface AutoScrollResult {
  reason: AutoScrollReason;
  scrollCount: number;
  initialItemCount: number;
  finalItemCount: number;
  initialHeight: number;
  finalHeight: number;
  finalScrollTop: number;
  elapsedMs: number;
}

/** 오버레이를 닫는 전략을 정의한다. */
export type OverlayDismissStrategy = 'CLICK' | 'ESCAPE' | 'REMOVE' | 'HIDE' | 'RESTORE_SCROLL';

/**
 * 방해 모달과 오버레이를 해제한다.
 *
 * `selector`에 `:has()`를 써서 **부모를 지목**할 수 있다 — 광고 팝업은 감싸는 컨테이너째
 * 지워야 하는 경우가 많다(`div:has(> div.popup)`).
 */
export interface DismissOverlayMacro extends BaseMacro {
  action: 'DISMISS-OVERLAY';
  strategies: OverlayDismissStrategy[];
  selector?: string;
  closeSelector?: string;
  backdropSelector?: string;
}

/**
 * Secret 참조로 로그인한다.
 *
 * 🔴 **자격증명 값이 아니라 환경 변수 *이름*만 담는다.** 값은 실행하는 프로세스의 환경에서
 * 온다 — 설정·계획에 평문이 들어갈 자리를 만들지 않기 위한 것이다.
 */
export interface LoginMacro extends BaseMacro {
  action: 'LOGIN';
  loginUrl: string;
  usernameSelector: string;
  usernameSecret: string;
  passwordSelector: string;
  passwordSecret: string;
  submitSelector: string;
}

/** 이 패키지가 직접 실행하는 매크로다. */
export type DeclarativeMacroSpec = ClickMacro | TypeMacro | AutoScrollMacro | DismissOverlayMacro | LoginMacro;
