/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import type { AutoScrollResult } from './macro.type.js';
import type { CrawlerPage } from './browser-port.js';

/**
 * 무한 스크롤 목록을 끝까지 내리고 무엇이 일어났는지 함께 낸다.
 *
 * 🔴 **끝났다는 판정을 "더 안 내려간다" 하나로 하지 않는다.** 높이·행 수·바닥 도달을
 * 함께 보고 `reason`으로 이유를 남긴다 — 스크롤이 막힌 것(`BLOCKED`)과 다 내려간 것
 * (`BOTTOM`)을 구분하지 못하면 부분 수집이 성공으로 끝난다.
 */
export const scrollPageToBottom = async (
  page: CrawlerPage,
  options: {
    containerSelector?: string;
    itemSelector?: string;
    scrollDelay?: number;
    scrollStep?: number;
    stableIterations?: number;
    maxTimeout?: number;
    maxScrolls?: number;
    minimumItemCount?: number;
    minimumGrowth?: number;
  } = {},
): Promise<AutoScrollResult> => {
  const {
    containerSelector,
    itemSelector,
    scrollDelay = 500,
    scrollStep = 250,
    stableIterations = 3,
    maxTimeout = 30000,
    maxScrolls = 100,
    minimumItemCount = 0,
    minimumGrowth = 0,
  } = options;

  return await page.evaluate(
    async (
      containerSelector,
      itemSelector,
      scrollDelay,
      scrollStep,
      stableIterations,
      maxTimeout,
      maxScrolls,
      minimumItemCount,
      minimumGrowth,
    ) => {
      const startedAt = Date.now();
      const container = containerSelector ? document.querySelector<HTMLElement>(containerSelector) : null;
      if (containerSelector && !container) {
        return {
          reason: 'BLOCKED' as const,
          scrollCount: 0,
          initialItemCount: 0,
          finalItemCount: 0,
          initialHeight: 0,
          finalHeight: 0,
          finalScrollTop: 0,
          elapsedMs: Date.now() - startedAt,
        };
      }

      const readMetrics = () => {
        const root = container ?? document.scrollingElement ?? document.documentElement;
        return {
          scrollTop: container ? container.scrollTop : window.scrollY,
          clientHeight: container ? container.clientHeight : window.innerHeight,
          scrollHeight: root.scrollHeight,
          itemCount: itemSelector ? document.querySelectorAll(itemSelector).length : 0,
        };
      };
      const scroll = () => {
        if (container) container.scrollBy({ top: scrollStep });
        else window.scrollBy({ top: scrollStep });
      };
      const wait = async () => await new Promise<void>((resolve) => setTimeout(resolve, scrollDelay));

      const initial = readMetrics();
      let current = initial;
      let stableCount = 0;
      let scrollCount = 0;
      let reason: AutoScrollResult['reason'] = 'STABLE';

      while (true) {
        if (maxTimeout > 0 && Date.now() - startedAt >= maxTimeout) {
          reason = 'TIMEOUT';
          break;
        }
        if (scrollCount >= maxScrolls) {
          reason = 'MAX_SCROLLS';
          break;
        }

        const previous = current;
        scroll();
        scrollCount += 1;
        await wait();
        current = readMetrics();

        const moved = current.scrollTop > previous.scrollTop;
        const grew = current.scrollHeight > previous.scrollHeight || current.itemCount > previous.itemCount;
        const atBottom = current.scrollTop + current.clientHeight >= current.scrollHeight - 1;
        stableCount = grew ? 0 : stableCount + 1;

        if (!moved && !atBottom) {
          reason = 'BLOCKED';
          break;
        }
        if (atBottom && stableCount >= stableIterations) {
          reason = 'BOTTOM';
          break;
        }
        if (stableCount >= stableIterations && !moved) {
          reason = 'STABLE';
          break;
        }
      }

      const finalMetrics = readMetrics();
      const itemRequirementsMet =
        finalMetrics.itemCount >= minimumItemCount && finalMetrics.itemCount - initial.itemCount >= minimumGrowth;
      if (!itemRequirementsMet && reason !== 'BLOCKED') reason = 'STABLE';

      return {
        reason,
        scrollCount,
        initialItemCount: initial.itemCount,
        finalItemCount: finalMetrics.itemCount,
        initialHeight: initial.scrollHeight,
        finalHeight: finalMetrics.scrollHeight,
        finalScrollTop: finalMetrics.scrollTop,
        elapsedMs: Date.now() - startedAt,
      };
    },
    containerSelector,
    itemSelector,
    scrollDelay,
    scrollStep,
    stableIterations,
    maxTimeout,
    maxScrolls,
    minimumItemCount,
    minimumGrowth,
  );
};
