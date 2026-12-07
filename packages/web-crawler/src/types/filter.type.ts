/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { FilterType } from '../constants/filter.constant.js';

/** BaseFilter 공개 계약을 정의한다. */
export interface BaseFilter {
  type: FilterType;
}

/** ContainsFilter 공개 계약을 정의한다. */
export interface ContainsFilter extends BaseFilter {
  type: 'CONTAINS';
  text: string;
}

/** NotContainsFilter 공개 계약을 정의한다. */
export interface NotContainsFilter extends BaseFilter {
  type: 'NOT_CONTAINS';
  text: string;
}

/** EqualsFilter 공개 계약을 정의한다. */
export interface EqualsFilter extends BaseFilter {
  type: 'EQUALS';
  text: string;
}

/** NotEqualsFilter 공개 계약을 정의한다. */
export interface NotEqualsFilter extends BaseFilter {
  type: 'NOT_EQUALS';
  text: string;
}

/** StartsWithFilter 공개 계약을 정의한다. */
export interface StartsWithFilter extends BaseFilter {
  type: 'STARTS_WITH';
  text: string;
}

/** NotStartsWithFilter 공개 계약을 정의한다. */
export interface NotStartsWithFilter extends BaseFilter {
  type: 'NOT_STARTS_WITH';
  text: string;
}

/** EndsWithFilter 공개 계약을 정의한다. */
export interface EndsWithFilter extends BaseFilter {
  type: 'ENDS_WITH';
  text: string;
}

/** NotEndsWithFilter 공개 계약을 정의한다. */
export interface NotEndsWithFilter extends BaseFilter {
  type: 'NOT_ENDS_WITH';
  text: string;
}

/** RegexFilter 공개 계약을 정의한다. */
export interface RegexFilter extends BaseFilter {
  type: 'REGEX';
  pattern: string;
}

/** NotRegexFilter 공개 계약을 정의한다. */
export interface NotRegexFilter extends BaseFilter {
  type: 'NOT_REGEX';
  pattern: string;
}

/** IsEmptyFilter 공개 계약을 정의한다. */
export interface IsEmptyFilter extends BaseFilter {
  type: 'IS_EMPTY';
}

/** IsNotEmptyFilter 공개 계약을 정의한다. */
export interface IsNotEmptyFilter extends BaseFilter {
  type: 'IS_NOT_EMPTY';
}

/** FilterSpec 공개 타입을 정의한다. */
export type FilterSpec = ContainsFilter | NotContainsFilter | EqualsFilter | NotEqualsFilter | StartsWithFilter | NotStartsWithFilter | EndsWithFilter | NotEndsWithFilter | RegexFilter | NotRegexFilter | IsEmptyFilter | IsNotEmptyFilter;
