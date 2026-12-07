/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
declare module 'turndown-plugin-gfm' {
  import type { Plugin } from 'turndown';

  export const gfm: Plugin;
  export const strikethrough: Plugin;
  export const tables: Plugin;
  export const taskListItems: Plugin;
  export const highlight: Plugin;

  export default gfm;
}
