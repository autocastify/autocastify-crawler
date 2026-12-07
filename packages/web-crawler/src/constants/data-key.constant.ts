/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
export const DATA_KEY = [
  "title",
  "link",
  "original_link",
  "summary",
  "content",
  "date",
  "page_number",
] as const;

/** DATA_KEY_VALUES 공개 값을 제공한다. */
export const DATA_KEY_VALUES: Readonly<Record<string, string>> = {
  title: "제목",
  link: "링크",
  original_link: "원본 링크",
  summary: "본문 요약",
  content: "본문",
  date: "날짜",
  page_number: "페이지 번호",
} as const;
