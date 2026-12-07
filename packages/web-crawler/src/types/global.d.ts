/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
export { };

declare global {
  interface Window {
    onMutation: (mutations: Array<{
      type: string;
      addedNodes: string[];
      removedNodes: string[];
    }>) => void;
  }
}
