/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
/** 매크로 열거는 `@autocast/browser`가 소유한다. 기존 이름으로 재수출한다. */
export type { CollectionMacroPhase, MacroActionType, MacroTriggerType } from '@autocast/browser';
/** ContentType 공개 타입을 정의한다. */
export type ContentType = 'TEXT' | 'HTML' | 'LINK' | 'IMAGE' | 'FILE';
/** CollectionContentType 공개 타입을 정의한다. */
export type CollectionContentType = 'CONTENT';
/** DataType 공개 타입을 정의한다. */
export type DataType = 'STRING' | 'NUMBER' | 'BOOLEAN';
/** ConverterActionType 공개 타입을 정의한다. */
export type ConverterActionType = 'REPLACE' | 'CONCAT' | 'EXPRESS' | 'DATETIME';
/** ConverterConcatPositionType 공개 타입을 정의한다. */
export type ConverterConcatPositionType = 'AFTER' | 'BEFORE';
/**
 * 셀랙터 대상의 노드를 포함 여부
 * 부모를 포함하므로 속성으로 대상을 선택할 수 있다.
 * SELF: 선택된 요소 자체를 대상으로 함
 * PARENT: 선택된 요소의 부모를 대상으로 함 (선택된 요소의 속성을 찾기 위해 부모 노드를 포함함)
 *
 * 예: a[href] selector에서 a 요소의 href 속성을 찾기 위해 부모 노드(a)를 포함하여 선택함
 * 예: div[data-id="123"] selector에서 div 요소의 data-id 속성을 찾기 위해 부모 노드(div)를 포함하여 선택함
 * 예: span[class*="btn"] selector에서 span 요소의 class 속성을 찾기 위해 부모 노드(span)를 포함하여 선택함
 * 예: button[aria-label="닫기"] selector에서 button 요소의 aria-label 속성을 찾기 위해 부모 노드(button)를 포함하여 선택함
 * 예: input[placeholder="이메일"] selector에서 input 요소의 placeholder 속성을 찾기 위해 부모 노드(input)를 포함하여 선택함
 */
export type AttributeSelectorModeType = 'SELF' | 'PARENT';
