/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import type { CrawlerPage } from './browser-port.js';
import { HIDDEN_ATTRIBUTE } from './constant.js';

/**
 * 화면에 보이지 않는 요소에 표시를 남긴다.
 *
 * 🔴 **이 일은 브라우저에서만 할 수 있다.** 숨김은 외부 CSS에 있어 직렬화된 HTML에는 흔적이
 * 없다 — 계산된 스타일을 볼 수 있는 이 자리에서 표시해 두어야 추출이 나중에 판별할 수 있다.
 *
 * 🔴 **`display: none`은 표시하지 않는다.** 그것은 "안 보인다"가 아니라 **"아직 렌더하지
 * 않는다"** 이며, 탭·아코디언·템플릿에 실제 내용이 들어 있는 서식이 흔하다 — 그것까지 버리면
 * 보이는 것을 못 뽑는 반대 방향의 사고가 난다. 이 함수가 노리는 것은 **화면에서는 지웠는데
 * 화면낭독기에는 읽히는 문구**(`새 창 열림`·`스킵네비게이션`)뿐이다.
 *
 * @returns 표시한 요소 수. 0이면 그런 요소가 없었다는 뜻이지 실패가 아니다.
 */
export async function markHiddenElements(page: CrawlerPage): Promise<number> {
  return await page.evaluate((attribute: string) => {
    const view = globalThis as unknown as {
      document?: {
        body?: unknown;
      };
      getComputedStyle?: (element: unknown) => Record<string, string>;
    };
    const body = view.document?.body as
      | {
          children: ArrayLike<unknown>;
        }
      | undefined;
    const computed = view.getComputedStyle;
    if (body === undefined || computed === undefined) {
      return 0;
    }

    let marked = 0;

    /** 화면에서 지웠지만 문서에는 남아 있는 문구인가. */
    const isScreenReaderOnly = (element: {
      getBoundingClientRect: () => { width: number; height: number; right: number; bottom: number };
      textContent: string | null;
    }): boolean => {
      const style = computed(element);
      // 렌더 자체가 안 되는 것은 대상이 아니다 — 위 주석 참고.
      if (style['display'] === 'none') {
        return false;
      }
      if (style['visibility'] === 'hidden' || style['visibility'] === 'collapse') {
        return true;
      }

      const text = (element.textContent ?? '').trim();
      if (text.length === 0) {
        return false;
      }

      const rect = element.getBoundingClientRect();
      // `.blind`·`.sr-only`의 전형: 1px 상자에 넣고 넘치는 것을 잘라낸다.
      if (rect.width <= 1 && rect.height <= 1) {
        return true;
      }
      // 화면 왼쪽·위로 밀어낸 서식. 오른쪽으로 민 것은 캐러셀일 수 있어 대상에서 뺀다.
      const position = style['position'];
      if ((position === 'absolute' || position === 'fixed') && (rect.right <= 0 || rect.bottom <= 0)) {
        return true;
      }
      return Number.parseFloat(style['textIndent'] ?? '0') <= -999;
    };

    /**
     * 🔴 **위에서 아래로 훑고, 표시한 요소 아래로는 내려가지 않는다.**
     *
     * `display: none` 하위는 통째로 건너뛴다 — 자손의 계산된 `display`는 자기 값 그대로라
     * 상자 크기만 보면 전부 "1px 이하"로 잡혀 렌더되지 않은 영역을 숨김으로 오인한다.
     */
    const walk = (node: { children: ArrayLike<unknown> }): void => {
      for (let index = 0; index < node.children.length; index += 1) {
        const child = node.children[index] as {
          children: ArrayLike<unknown>;
          setAttribute: (name: string, value: string) => void;
          getBoundingClientRect: () => { width: number; height: number; right: number; bottom: number };
          textContent: string | null;
        };
        if (computed(child)['display'] === 'none') {
          continue;
        }
        if (isScreenReaderOnly(child)) {
          child.setAttribute(attribute, '1');
          marked += 1;
          continue;
        }
        walk(child);
      }
    };

    walk(body);
    return marked;
  }, HIDDEN_ATTRIBUTE);
}
