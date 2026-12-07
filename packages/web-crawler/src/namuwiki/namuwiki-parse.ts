/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import * as cheerio from 'cheerio';
import type { AnyNode, Element } from 'domhandler';

/** 나무위키 본문 라이선스 — 비영리·동일조건·출처 표시. 그대로 옮기지 않는 참고 자료로만 쓴다. */
export const NAMUWIKI_LICENSE = 'CC BY-NC-SA 2.0 KR';

export const NAMUWIKI_ORIGIN = 'https://namu.wiki';

export interface NamuwikiSearchHit {
  title: string;
  url: string;
  /** 본문 앞부분 발췌(검색 결과 그대로, 강조 표시 제거) */
  snippet: string;
}

export interface NamuwikiSection {
  /** 절 제목 — 머리말(첫 절 이전)은 빈 문자열이다 */
  heading: string;
  text: string;
}

export interface NamuwikiPage {
  title: string;
  url: string;
  /** ISO 8601 — 가져온 시각 */
  fetchedAt: string;
  sections: NamuwikiSection[];
  license: typeof NAMUWIKI_LICENSE;
}

/** 문서가 아닌 이름공간 — 검색 결과에서 뺀다(틀·분류·파일 등은 참고할 글이 아니다). */
const NON_DOCUMENT_NAMESPACES = ['틀:', '분류:', '파일:', '나무위키:', '사용자:', '토론:', '휴지통:'];

/** 본문에서 통째로 지우는 요소 — 스크립트·미디어·광고·편집/각주 링크. */
const NOISE_SELECTORS = [
  'script',
  'style',
  'noscript',
  'iframe',
  'img',
  'svg',
  'video',
  'audio',
  'button',
  'input',
  'select',
  // 편집 버튼 [편집]
  'a[href^="/edit/"]',
  // 각주 번호 [1] 와 각주 본문 목록 항목
  'a[href^="#fn-"]',
  'a[href^="#rfn-"]',
  'span:has(> span[id^="fn-"])',
  'span[id^="rfn-"]',
  // 목차
  'a[href^="#s-"]',
  '[id="toc"]',
].join(', ');

const BLOCK_TAGS = new Set(['div', 'p', 'br', 'hr', 'li', 'ul', 'ol', 'tr', 'table', 'section', 'dl', 'dt', 'dd', 'blockquote', 'pre']);
const HEADING_TAGS = new Set(['h2', 'h3', 'h4', 'h5', 'h6']);

/** 본문이 아닌 절 — 문서 간 이동 상자·외부 링크 목록이다. */
const DROPPED_HEADINGS = new Set(['둘러보기', '외부 링크']);

/** 펼치기·접기 안내 문구 — 본문이 아니다. */
const FOLD_LABEL = /\[\s*(?:펼치기|접기)[^\]]*\]/g;

const isElement = (node: AnyNode): node is Element => node.type === 'tag';

/** 공백(`\s`가 NBSP도 잡는다)을 한 칸으로 줄이고 앞뒤를 뗀다. */
const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** `/w/<제목>` 주소에서 문서 제목을 꺼낸다. 문서 주소가 아니면 null. */
export function titleFromHref(href: string): string | null {
  const match = /^\/w\/([^?#]+)/.exec(href);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export function documentUrl(title: string): string {
  return `${NAMUWIKI_ORIGIN}/w/${encodeURIComponent(title)}`;
}

/** 검색 결과 화면(`/Search?q=`)에서 문서 목록을 뽑는다 — 결과 한 건은 `h4 > a[href^="/w/"]`와 그 다음 발췌 `div`다. */
export function parseSearchHtml(html: string): NamuwikiSearchHit[] {
  const $ = cheerio.load(html);
  const hits: NamuwikiSearchHit[] = [];
  const seen = new Set<string>();
  $('section h4').each((_, heading) => {
    const link = $(heading).find('a[href^="/w/"]').first();
    const title = titleFromHref(link.attr('href') ?? '');
    if (!title || seen.has(title) || NON_DOCUMENT_NAMESPACES.some((prefix) => title.startsWith(prefix))) return;
    seen.add(title);
    const snippet = squash($(heading).next('div').text());
    hits.push({ title, url: documentUrl(title), snippet });
  });
  return hits;
}

/**
 * 본문 영역 — 본문 요소에만 붙는 Vue 범위 속성(`data-v-<해시>`)을 가진 가장 바깥 요소들이다.
 * 해시 클래스 이름은 배포마다 바뀌어 쓰지 않는다. 범위 속성은 문서 안 내부 링크(`/w/…`)가 가장 많이 가진 것을 고른다.
 */
function findContentRoots($: cheerio.CheerioAPI): Element[] {
  const counts = new Map<string, number>();
  $('a[href^="/w/"][title]').each((_, link) => {
    for (const name of Object.keys(link.attribs)) if (name.startsWith('data-v-')) counts.set(name, (counts.get(name) ?? 0) + 1);
  });
  const scope = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!scope) return [];
  const roots: Element[] = [];
  $(`[${scope}]`).each((_, element) => {
    let parent: AnyNode | null = element.parent;
    while (parent && isElement(parent)) {
      if (scope in parent.attribs) return;
      parent = parent.parent;
    }
    roots.push(element as Element);
  });
  return roots;
}

/** 절 제목 요소에서 번호(`1.`)와 편집 링크를 빼고 제목만 남긴다. */
function headingText($: cheerio.CheerioAPI, element: Element): string {
  const clone = $(element).clone();
  clone.find('a[id^="s-"]').remove();
  return squash(clone.text());
}

/** 절 제목 요소인지 — `a[id^="s-"][href="#toc"]`를 가진 h2~h6이다. */
function isSectionHeading($: cheerio.CheerioAPI, element: Element): boolean {
  return HEADING_TAGS.has(element.name) && $(element).find('a[id^="s-"]').length > 0;
}

/** 문서 화면(`/w/<제목>`)을 절 단위 텍스트로 바꾼다. 문서가 없거나 본문을 못 찾으면 빈 목록이다. */
export function parseDocumentHtml(html: string): NamuwikiSection[] {
  const $ = cheerio.load(html);
  // 각주 목록 항목처럼 잡음 요소 자체가 가장 바깥 본문 요소로 잡히는 것은 뺀다.
  const roots = findContentRoots($).filter((root) => !$(root).is(NOISE_SELECTORS));
  if (roots.length === 0) return [];
  // 각주 번호·편집 링크·광고 등을 먼저 지운다 — 절 제목에서 쓰는 `a[id^="s-"]`는 목차 링크 선택자와 겹치지 않는다(`href="#toc"`).
  for (const root of roots) {
    $(root).find(NOISE_SELECTORS).remove();
    // 바깥 링크 아이콘(글자가 `#`뿐인 링크)
    $(root)
      .find('a')
      .filter((_, link) => $(link).text().trim() === '#')
      .remove();
  }

  const sections: NamuwikiSection[] = [];
  let heading = '';
  let lines: string[] = [];
  let line = '';
  const endLine = (): void => {
    const text = squash(line.replace(FOLD_LABEL, ' '));
    if (text) lines.push(text);
    line = '';
  };
  const endSection = (): void => {
    endLine();
    if (lines.length > 0 && !DROPPED_HEADINGS.has(heading)) sections.push({ heading, text: lines.join('\n') });
    lines = [];
  };
  const walk = (node: AnyNode): void => {
    if (node.type === 'text') {
      line += node.data;
      return;
    }
    if (!isElement(node)) return;
    if (isSectionHeading($, node)) {
      endSection();
      heading = headingText($, node);
      return;
    }
    const block = BLOCK_TAGS.has(node.name);
    if (block) endLine();
    else if (node.name === 'td' || node.name === 'th') line += ' ';
    for (const child of node.children) walk(child);
    if (block) endLine();
  };
  for (const root of roots) walk(root);
  endSection();
  return sections;
}

/** 문서 화면의 제목(`<h1>` 글자 → `og:title` → `<title>`에서 「 - 나무위키」 제거). */
export function parseDocumentTitle(html: string): string | null {
  const $ = cheerio.load(html);
  const og = $('meta[property="og:title"]').attr('content');
  if (og) return squash(og);
  const title = $('title').first().text().replace(/\s*-\s*나무위키\s*$/, '');
  return title ? squash(title) : null;
}
