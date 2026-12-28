/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-28
 */
import type { FormStateField } from '../types/web-crawler.type.js';
import type { CrawlerPage } from './browser-port.js';

const MAX_FIELDS = 30;
const MAX_TEXT_LENGTH = 80;

/**
 * 살아 있는 화면의 조회 조건 칸(select·날짜·검색 등)의 **지금 값**을 읽는다.
 *
 * 🔴 뜬 HTML(`page.content()`)에는 스크립트가 바꾼 값이 없어 페이지 안에서 속성이 아닌 DOM 속성값을 읽는다.
 * iframe·shadow DOM 안은 읽지 않는다. 읽지 못하면 `undefined` — 「조건 없음」(빈 배열)과 가른다.
 */
export async function readFormState(page: CrawlerPage): Promise<FormStateField[] | undefined> {
  try {
    return await page.evaluate(
      (maxFields: number, maxLength: number) => {
        const textTypes = ['date', 'time', 'datetime-local', 'month', 'week', 'number', 'search', 'text'];
        const secretAutocomplete = /(^|\s)(username|email|tel(-\S+)?|current-password|new-password|one-time-code|webauthn|cc-\S+)(\s|$)/i;
        const clean = (value: string) => value.replace(/\s+/g, ' ').trim();
        const visible = (element: Element) => {
          const rect = element.getBoundingClientRect();
          // 화면 낭독기용 숨김(1px·화면 밖)도 안 보이는 칸이다.
          const onPage = rect.right + window.scrollX > 0 && rect.bottom + window.scrollY > 0;
          return rect.width > 1 && rect.height > 1 && onPage && element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        };
        const fields: FormStateField[] = [];

        for (const element of Array.from(document.querySelectorAll('select, input'))) {
          if (fields.length >= maxFields) break;
          const select = element instanceof HTMLSelectElement ? element : null;
          const input = element instanceof HTMLInputElement ? element : null;
          const toggle = input !== null && (input.type === 'radio' || input.type === 'checkbox');
          if (input !== null && !toggle && !textTypes.includes(input.type)) continue;
          if (toggle && !input.checked) continue;
          if (secretAutocomplete.test(element.getAttribute('autocomplete') ?? '')) continue;

          const labels = Array.from((element as HTMLInputElement).labels ?? []);
          // 모양을 바꾸려고 켜는 칸을 숨기는 페이지가 많아, 켜진 칸은 이름표가 보여도 싣는다.
          if (!visible(element) && !(toggle && labels.some(visible))) continue;

          const value = clean(
            select
              ? Array.from(select.selectedOptions, (option) => option.text).join(', ')
              : (input as HTMLInputElement).value,
          );
          if (value === '' || /^http/i.test(value)) continue;

          // 이름표가 칸을 감싸면 그 안의 선택지 글까지 딸려 오므로 칸을 뺀 글만 읽는다.
          const labelText = labels
            .map((label) => {
              const copy = label.cloneNode(true) as HTMLElement;
              copy.querySelectorAll('select, input, textarea').forEach((control) => control.remove());
              return clean(copy.textContent ?? '');
            })
            .find((text) => text !== '');
          const label = labelText || clean(element.getAttribute('aria-label') ?? '') || clean(element.getAttribute('title') ?? '');

          fields.push({
            name: element.getAttribute('name') || element.id,
            label: label.slice(0, maxLength),
            type: select ? 'select' : (input as HTMLInputElement).type,
            value: value.slice(0, maxLength),
          });
        }
        return fields;
      },
      MAX_FIELDS,
      MAX_TEXT_LENGTH,
    );
  } catch (error) {
    console.warn(`⚠️ readFormState - 화면 조건 칸을 읽지 못했다: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}
