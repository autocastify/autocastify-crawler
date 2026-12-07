/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
export const FILTER_TYPE = [
  'CONTAINS',
  'NOT_CONTAINS',
  'EQUALS',
  'NOT_EQUALS',
  'STARTS_WITH',
  'NOT_STARTS_WITH',
  'ENDS_WITH',
  'NOT_ENDS_WITH',
  'REGEX',
  'NOT_REGEX',
  'IS_EMPTY',
  'IS_NOT_EMPTY'
] as const;

/** FilterType 공개 타입을 정의한다. */
export type FilterType = typeof FILTER_TYPE[number];
