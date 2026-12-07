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
  MacroActionType,
  MacroTriggerType,
  CollectionMacroPhase,
} from './types/constant.type.js';

/** WEB_CRAWLER_MAX_CONCURRENCY 공개 값을 제공한다. */
export const WEB_CRAWLER_MAX_CONCURRENCY = 5;
/** WEB_CRAWLER_TIMEOUT 공개 값을 제공한다. */
export const WEB_CRAWLER_TIMEOUT = 30000;

/**
 * 브라우저 기동 기본값은 `@autocast/browser`가 소유한다. 기존 이름으로 재수출한다.
 *
 * 🔴 **두 벌로 두지 않는다.** UA·뷰포트가 갈리면 크롤러와 추출 엔진이 다른 조건으로 떠서
 * 같은 페이지를 다르게 받는다.
 *
 * 🔴 **배럴이 아니라 `/constant` 하위 경로에서 가져온다.** 이 파일은 브라우저 진입점
 * (`index.browser.ts`)이 재수출하므로, 배럴을 쓰면 puppeteer가 콘솔 번들로 끌려 들어와
 * 빌드가 깨진다(실제로 깨졌다).
 */
export {
  DEFAULT_VIEWPORT,
  DEFAULT_VIEWPORT_HEIGHT as PUPPETEER_DEFAULT_VIEWPORT_HEIGHT,
  DEFAULT_VIEWPORT_WIDTH as PUPPETEER_DEFAULT_VIEWPORT_WIDTH,
  DEFAULT_USER_AGENT as PUPPETEER_USER_AGENT,
  PAGE_DEFAULT_TIMEOUT as PUPPETEER_PAGE_DEFAULT_TIMEOUT,
} from '@autocast/browser/constant';

/** MACRO_ACTION_TYPE 공개 값을 제공한다. */
export const MACRO_ACTION_TYPE: readonly MacroActionType[] = [
  'CLICK',
  'TYPE',
  'AUTO-SCROLL-DOWN',
  'DISMISS-OVERLAY',
  'LOGIN',
  'EXPRESS',
] as const;
/** MACRO_TRIGGER_TYPE 공개 값을 제공한다. */
export const MACRO_TRIGGER_TYPE: readonly MacroTriggerType[] = ['PAGE', 'COLLECTION'] as const;
/** COLLECTION_MACRO_PHASE 공개 값을 제공한다. */
export const COLLECTION_MACRO_PHASE: readonly CollectionMacroPhase[] = ['BEFORE_WAIT', 'AFTER_WAIT'] as const;
/** CONTENT_TYPE 공개 값을 제공한다. */
export const CONTENT_TYPE: readonly ContentType[] = ['TEXT', 'HTML', 'LINK', 'IMAGE', 'FILE'] as const;
/** COLLECTION_CONTENT_TYPE 공개 값을 제공한다. */
export const COLLECTION_CONTENT_TYPE: readonly CollectionContentType[] = ['CONTENT'] as const;
/** DATA_TYPE 공개 값을 제공한다. */
export const DATA_TYPE: readonly DataType[] = ['STRING', 'NUMBER', 'BOOLEAN'] as const;
/** ATTRIBUTE_SELECTOR_MODE_TYPE 공개 값을 제공한다. */
export const ATTRIBUTE_SELECTOR_MODE_TYPE: readonly AttributeSelectorModeType[] = ['SELF', 'PARENT'] as const;

/** CONVERTER_ACTION_TYPE 공개 값을 제공한다. */
export const CONVERTER_ACTION_TYPE: readonly ConverterActionType[] = [
  'REPLACE',
  'CONCAT',
  'EXPRESS',
  'DATETIME',
] as const;
/** CONVERTER_CONCAT_POSITION_TYPE 공개 값을 제공한다. */
export const CONVERTER_CONCAT_POSITION_TYPE: readonly ConverterConcatPositionType[] = ['AFTER', 'BEFORE'] as const;
