/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { GoldenRow } from '../corpus/golden.js';
import { stableClasses } from './selector-path.js';

/** 반복 행으로 인정할 최소 개수. 이보다 적으면 목록이 아니라 우연히 닮은 형제들이다. */
const MIN_ROWS = 5;

/** 한 행이 담아야 할 최소 글자. 아이콘·구분선만 반복되는 것을 거른다. */
const MIN_ROW_TEXT = 10;

/** 행 하나에서 뽑을 필드 수 상한. 과하게 잡으면 정답과 맞추기 어렵고 쓸모도 없다. */
/**
 * 한 행에서 뽑는 값 필드 수 상한.
 *
 * 🔴 **표 형태 목록은 열이 쉽게 6개를 넘는다.** 인베스팅 트렌딩이 현재가·고가·저가·전일비·
 * 등락률·거래량·시각으로 7개라 마지막 열이 통째로 잘렸다(2026-09-06 실측). 상한은 폭주를
 * 막는 장치이지 열 수를 규정하는 값이 아니다.
 */
const MAX_ROW_FIELDS = 12;

/** 화면에 안 보이고 스크린 리더에만 읽히는 문구. 링크 제목으로 쓰면 전부 같은 값이 된다. */
const SCREEN_READER_ONLY = /^(새 창 열림|새창|blind|바로가기|더보기|열기|닫기)$/u;

/** 링크 텍스트 끝에 눌어붙는 숨김 문구. 링크 전체를 버리지 않고 이 부분만 떼어낸다. */
const SCREEN_READER_SUFFIX = /\s*(새 창 열림|새창으로 열기|바로가기)\s*$/u;

/**
 * 문서로 가지 않는 링크. UI 동작 버튼이다.
 *
 * 🔴 **길이로도 순서로도 이것을 못 가른다.** 네이버·다음 검색 결과는 행마다 `Keep에 저장`,
 * `톡으로 바로 공유` 같은 버튼을 제목 앞에 둔다 — 순서로 고르면 이것들이 제목이 되고,
 * 길이로 고르면 요약문이 제목이 된다. **어디로 가는 링크인가**가 유일하게 확실한 신호다.
 */
const NOT_A_DOCUMENT = /^(#|javascript:|mailto:|tel:)/iu;

/** 목록 제목이 들 만한 길이 범위. 아래는 아이콘·태그, 위는 요약문이다. */
const TITLE_MAX = 120;

/**
 * 글자가 하나라도 있나.
 *
 * 🔴 **길이가 아니라 글자 유무로 가른다.** 길이 하한은 `트론TRX`(6자) 같은 짧은 종목명을
 * 밀어내 이미 한 번 사고를 냈다 — 숫자·기호만 있는 것은 배지이고, 짧아도 글자가 있으면
 * 이름이다.
 */
const HAS_LETTER = /\p{L}/u;

/** 반복 행 후보. */
export interface RowGroup {
  readonly parent: Element;
  readonly rows: readonly Element[];
  /** 형제들이 얼마나 같은 모양인가(0~1). 목록은 1에 가깝고 잡동사니는 낮다. */
  readonly uniformity: number;
  readonly signature: string;
}

/** 태그와 클래스로 요소의 모양을 요약한다. 목록의 행은 이 값이 서로 같다. */
function signatureOf($: CheerioAPI, element: Element): string {
  const classes = String($(element).attr('class') ?? '')
    .split(/\s+/u)
    .filter((name) => name.length > 0)
    // 숫자가 섞인 클래스는 행마다 달라진다(`item-3`) — 접어서 같은 모양으로 본다.
    .map((name) => name.replace(/\d+/gu, '#'))
    .sort()
    .join('.');

  return `${element.tagName}${classes.length > 0 ? `.${classes}` : ''}`;
}

/**
 * 반복 행 묶음을 찾는다.
 *
 * 🔴 **현행 AI 콘텐츠 분석이 못 하던 바로 그 일이다.** 그쪽은 문서 전체 기준 절대 selector만
 * 내놓아 "이것이 반복되는 행"이라는 정보가 없었고, 그래서 30행 × 8필드가 1행으로 뭉개졌다.
 *
 * 같은 부모 아래에서 **모양(태그+클래스)이 같은 형제가 가장 많이 반복되는 곳**을 찾는다.
 * 클래스에 든 숫자는 접는다 — `item-1`·`item-2`는 같은 모양이다.
 */
export function findRowGroup($: CheerioAPI, root: Element | undefined): RowGroup | null {
  // cheerio는 텍스트·주석 노드도 함께 돌려주므로 요소만 남긴다.
  const isElement = (node: { type?: string; tagName?: string }): node is Element =>
    typeof node.tagName === 'string';
  const parents = (root === undefined ? $('*').toArray() : $(root).find('*').toArray()).filter(isElement);
  let best: RowGroup | null = null;

  for (const parent of parents) {
    const children = $(parent).children().toArray();
    if (children.length < MIN_ROWS) {
      continue;
    }

    const groups = new Map<string, Element[]>();
    for (const child of children.filter(isElement)) {
      const key = signatureOf($, child);
      groups.set(key, [...(groups.get(key) ?? []), child]);
    }

    for (const [signature, rows] of groups) {
      if (rows.length < MIN_ROWS) {
        continue;
      }

      const substantial = rows.filter(
        (row) => $(row).text().replace(/\s+/gu, ' ').trim().length >= MIN_ROW_TEXT,
      );
      if (substantial.length < MIN_ROWS) {
        continue;
      }

      const uniformity = substantial.length / children.length;
      // 행이 많을수록, 형제들이 고를수록 좋은 후보다. 개수를 우선하되 균일도로 가른다.
      const score = substantial.length * (0.5 + uniformity * 0.5);
      const bestScore =
        best === null ? 0 : best.rows.length * (0.5 + best.uniformity * 0.5);

      if (score > bestScore) {
        best = { parent, rows: substantial, uniformity, signature };
      }
    }
  }

  return best;
}

/**
 * 행 하나에서 필드를 뽑는다.
 *
 * 필드 이름을 사이트에서 알아낼 방법이 없으므로 **역할로 이름을 붙인다** — 링크는 `link`,
 * 링크 텍스트는 `title`, 나머지 텍스트 조각은 순서대로 `field1`… 이 이름은 계약이 아니라
 * 사람이 콘솔에서 고쳐 쓰라고 있는 초안이다.
 */
/** 제목 후보 하나. 같은 주소를 여러 번 거는 서식이 흔해 주소를 함께 들고 다닌다. */
interface TitleCandidate {
  readonly text: string;
  readonly href: string;
  /**
   * 이 링크가 이미지를 감싸고 있나.
   *
   * 🔴 **섬네일 링크의 글자는 제목이 아니다.** 다음 뉴스 검색은 섬네일에 사진 장수 배지(`2`)를
   * 얹어 두는데, 그 링크가 기사 제목 링크와 **같은 주소**라 주소 판정을 통과하고 문서 순서로는
   * 앞선다 — 10행 중 일부가 제목 `2`가 됐다(2026-09-06 실측).
   */
  readonly hasImage: boolean;
}

/**
 * 그 행이 **가장 여러 번 가리키는 주소**의 링크만 남긴다. 그런 주소가 없으면 전부 그대로 둔다.
 *
 * 🔴 **문서 순서만으로는 언론사 배지를 제목으로 잡는다.** 네이버 뉴스 검색은 행 머리에
 * 언론사 링크(`media.naver.com/press/001`)를 두고 기사 제목을 그 뒤에 둬서, 순서로 고르면
 * 10행 전부 제목이 `연합뉴스`·`노컷뉴스`가 된다(2026-09-06 실측).
 *
 * 갈라 주는 신호는 **한 행이 자기 대상을 여러 번 건다**는 것이다 — 썸네일·제목·요약이 전부
 * 같은 기사로 간다(3회). 배지·부가 링크는 한 번뿐이다. 길이는 신호가 못 된다(요약문 링크가
 * 제목보다 길다).
 *
 * 최다가 둘 이상이면 아무것도 고르지 않는다 — 애매한데 억지로 고르면 조용히 틀린다.
 */
function dominantHrefAnchors(anchors: readonly TitleCandidate[]): readonly TitleCandidate[] {
  const counts = new Map<string, number>();
  for (const anchor of anchors) {
    counts.set(anchor.href, (counts.get(anchor.href) ?? 0) + 1);
  }

  const ranked = [...counts].sort(([, a], [, b]) => b - a);
  const top = ranked[0];
  if (top === undefined || top[1] < 2 || (ranked[1]?.[1] ?? 0) === top[1]) {
    return anchors;
  }

  return anchors.filter((anchor) => anchor.href === top[0]);
}

/** 행의 제목·링크를 정한다. 값 계산이 이것을 알아야 해서 따로 뽑는다. */
function titleOf(
  $: CheerioAPI,
  row: Element,
  sharedHrefs: ReadonlySet<string>,
): { title?: string; link?: string | null } {

  // 🔴 **첫 번째 `<a>`를 쓰면 안 된다.** 접근성용 숨김 텍스트("새 창 열림")나 아이콘 링크가
  // 앞에 오는 서식이 흔하다 — 네이버 뉴스 검색이 그렇다. 텍스트가 가장 긴 링크를 고른다.
  const anchors = $(row)
    .find('a')
    .toArray()
    .map((element) => ({
      text: $(element).text().replace(/\s+/gu, ' ').trim().replace(SCREEN_READER_SUFFIX, ''),
      href: $(element).attr('href') ?? '',
      hasImage: $(element).find('img, picture, svg').length > 0,
    }))
    .filter(
      (candidate): candidate is TitleCandidate =>
        candidate.text.length > 0 &&
        !SCREEN_READER_ONLY.test(candidate.text) &&
        candidate.href.length > 0 &&
        !NOT_A_DOCUMENT.test(candidate.href) &&
        // 🔴 여러 행이 **같은 링크**를 갖고 있으면 그것은 행의 문서가 아니라 서비스 기능이다
        // (네이버 검색의 `Keep에 바로가기`). 행마다 달라야 그 행의 대상이다.
        !sharedHrefs.has(candidate.href),
    );

  // 🔴 **길이로 고르지 않는다. 문서 순서로 고른다.** 마크업에서 제목이 먼저 온다 — 네이버
  // 뉴스 검색은 헤드라인 옆에 더 긴 요약문 링크를 두어 길이 기준이면 제목 자리를 뺏긴다.
  //
  // 🔴 **길이 *하한*을 두면 짧은 제목이 있는 행이 통째로 어긋난다.** 코인마켓에서 `트론TRX`
  // (6자)가 하한 8자에 못 미쳐 밀려나고, 같은 행의 거래량 링크 `₩414.43B`가 **정확히 8자**라
  // 제목이 됐다(101행 중 11행, 2026-09-06 실측). 종목명·약어는 짧은 것이 정상이다.
  //
  // 상한만 남긴다 — 문단 하나가 통째로 링크인 서식에서 본문이 제목이 되는 것은 막아야 한다.
  // 숨김 텍스트·아이콘 링크는 위 필터가 이미 걸러낸다.
  // 🔴 **이미지 판정은 주소 판정 *뒤에* 한다.** 섬네일이 그 행의 대상을 가리킨다는 사실은
  // 주소를 세는 데 쓸모 있는 증거이고, 버릴 것은 그 링크의 *글자*뿐이다.
  //
  // 🔴 **"이미지가 있으면 제목이 아니다"로 넓히면 안 된다.** 코인마켓은 종목 로고를 이름 링크
  // 안에 함께 넣어, 그렇게 걸렀더니 코퍼스에서 그 표본이 통째로 깨졌다(2026-09-06, 전수 회귀가
  // 잡았다). 버릴 것은 **이미지에 얹힌 글자 없는 배지**(사진 장수 `2` 같은 것)뿐이다.
  const preferred = dominantHrefAnchors(anchors);
  const textual = preferred.filter((candidate) => !candidate.hasImage || HAS_LETTER.test(candidate.text));
  const pool = textual.length > 0 ? textual : preferred;
  const anchor = pool.find((candidate) => candidate.text.length <= TITLE_MAX) ?? pool[0];
  if (anchor === undefined) {
    return {};
  }
  return { title: anchor.text, link: anchor.href };
}

/** 행의 셀을 제목을 걷어낸 값 목록으로 만든다. 공통 텍스트 판정도 이 값 위에서 한다. */
function rowValues(
  $: CheerioAPI,
  row: Element,
  title: string | undefined,
  sharedHrefs: ReadonlySet<string>,
): string[] {
  return cellsOf($, row).map((cell) => (isServiceCell($, cell, sharedHrefs) ? '' : cellValue($, cell, title)));
}

/**
 * 그 셀이 통째로 **목록 전체가 공유하는 링크**인가.
 *
 * 🔴 **이미 제목 판정이 쓰는 원칙을 셀에도 적용한 것이다** — 여러 행이 같은 링크를 갖고 있으면
 * 그것은 행의 문서가 아니라 서비스 기능이다. 인베스팅 스크리너는 유료 열 5개를 전부
 * `프로+로 업그레이드하기` 링크로 채우는데, **50행 × 5칸 250개가 전부 같은 주소**다
 * (2026-09-06 실측). 값이 아니라 **값이 없다는 표시**이므로 빈 셀과 같이 다룬다.
 *
 * 🔴 **글자 빈도로 가르지 않는다.** 코인마켓 `구매하기`를 빈도로 빼려다 되돌린 적이 있다
 * (101행 중 97행 — 그 버튼이 없는 코인이 섞여 있었다). 여기서 보는 것은 빈도가 아니라
 * **주소가 같은가**이고, 셀에 링크 말고 다른 글자가 있으면 대상이 아니다.
 */
function isServiceCell($: CheerioAPI, cell: Element, sharedHrefs: ReadonlySet<string>): boolean {
  const shared = $(cell)
    .find('a')
    .toArray()
    .filter((anchor) => sharedHrefs.has($(anchor).attr('href') ?? ''));
  if (shared.length === 0) {
    return false;
  }

  /**
   * 🔴 **공용 링크 글자만 걷어내고 남는 것을 본다.** "셀이 통째로 링크인가"로 보면 **한 칸에
   * 이름과 버튼을 함께 넣는 서식에서 이름까지 날아간다** — 코인마켓이 종목명 셀 안에
   * `구매하기`(전 행 공용 초대 링크)를 같이 넣어 그 표본이 통째로 깨졌다(전수 회귀가 잡았다).
   */
  const squeeze = (value: string): string => value.replace(/\s+/gu, '');
  const cellText = squeeze($(cell).text());
  const sharedText = squeeze(shared.map((anchor) => $(anchor).text()).join(''));
  return cellText === sharedText;
}

function toRow($: CheerioAPI, row: Element, sharedHrefs: ReadonlySet<string>): GoldenRow {
  const fields: Record<string, string | null> = {};
  const head = titleOf($, row, sharedHrefs);
  if (head.title !== undefined) {
    fields['title'] = head.title;
    fields['link'] = head.link ?? null;
  }

  /**
   * 이미 `title`·`link`로 잡은 값. 같은 값이 셀에도 있으면 중복이라 건너뛴다.
   *
   * 🔴 **셀끼리의 중복은 버리지 않는다.** 표에서 두 열의 값이 우연히 같은 것은 흔하다
   * (현재가 = 고가, 시가 = 종가). 같다고 버리면 **그 뒤 열이 전부 한 칸씩 밀린다** —
   * 실측에서 한미반도체 행의 고가·현재가가 둘 다 230,000이라 뒤 필드가 통째로 어긋났다
   * (2026-09-06). 잎 요소로 자를 때 겪은 밀림과 같은 실패 모드다.
   */
  const captured = new Set<string>(Object.values(fields).filter((value): value is string => value !== null));
  let index = 1;

  for (const text of rowValues($, row, head.title, sharedHrefs)) {
    if (index > MAX_ROW_FIELDS) {
      break;
    }

    /**
     * 🔴 **버튼 글자를 값에서 걸러내지 않는다.** 코인마켓의 `구매하기`를 "모든 행에 같으니
     * 데이터가 아니다"로 빼려 했으나 **101행 중 97행에만 있었다** — 그 버튼이 없는 코인이
     * 섞여 있다. 빈도로 가르면 진짜 값을 버리는 쪽으로 쉽게 넘어간다. 제목을 걷어낸 뒤 셀에
     * 남는 것은 그 행의 데이터로 본다 — Hacker News의 출처 도메인을 담는 것과 같은 판단이며,
     * 사이트마다 다르게 채점하지 않기 위한 것이다(2026-09-06).
     */
    // 🔴 **빈 셀·기호 셀도 자리를 차지한다.** 건너뛰면서 번호를 안 올리면 **그 행만 뒤 열이
    // 한 칸씩 당겨져 같은 `fieldN`이 행마다 다른 열을 가리킨다** — 인베스팅 스크리너에서
    // PER이 빈 종목의 `field8`은 현재가인데 다른 종목의 `field8`은 베타였다(2026-09-06 실측).
    // 값이 같은 인접 셀을 버렸다가 겪은 밀림과 **같은 실패 모드**이며, 이쪽이 더 조용하다:
    // 표를 소비하는 쪽은 열 이름이 맞다고 믿고 쓴다.
    //
    // `null`로 남기면 채점은 그 자리를 세지 않고(`flatten`이 `null`을 뺀다) **뒤 번호만
    // 유지된다.** 이름 계약(`outputSchema`)이 `fieldN`에 붙으므로 이 자리 보존이 곧 계약의
    // 전제다.
    if (text.length === 0 || !HAS_MEANING.test(text)) {
      fields[`field${index}`] = null;
      index += 1;
      continue;
    }

    // 제목으로 이미 나간 값은 자리를 남기지 않는다 — 그 셀은 `title`·`link` 키가 이미 갖는다.
    if (captured.has(text)) {
      continue;
    }

    fields[`field${index}`] = text;
    index += 1;
  }

  return { fields };
}

/**
 * 값으로 볼 수 있는 셀인가.
 *
 * 🔴 **길이로는 못 가른다.** 순위 `1`은 한 글자지만 값이고 추천 버튼 `▲`는 아니다 —
 * 글자도 숫자도 없으면 아이콘·구분선이다(2026-09-05 긱뉴스 실측: `▲` 셀이 값으로 잡혀
 * 그 뒤 필드가 전부 밀렸다).
 */
const HAS_MEANING = /[\p{L}\p{N}]/u;

/** 제목을 걷어낸 뒤 남는 장식 기호. 도메인을 괄호로 감싸는 서식이 흔하다. */
const DECORATION_HEAD = /^[([{<«\-–—·|,;:\s]+/u;
const DECORATION_TAIL = /[)\]}>»\-–—·|,;:\s]+$/u;

/**
 * 셀 하나의 값을 읽는다.
 *
 * 🔴 **이미 뽑은 제목이 셀에 함께 들어 있으면 그 부분을 걷어낸다.** 제목 셀에 부가 정보를
 * 붙이는 서식이 흔하다 — Hacker News는 제목 옆에 출처 도메인을 괄호로 달아, 셀 텍스트를
 * 그대로 쓰면 `제목 (nist.gov)`가 되어 정답(`nist.gov`)과 어긋난다(2026-09-05 실측).
 * 걷어낸 뒤 남는 괄호·구분기호도 함께 뗀다.
 */
function cellValue($: CheerioAPI, cell: Element, title: string | undefined): string {
  const text = $(cell).text().replace(/\s+/gu, ' ').trim();
  if (title === undefined || title.length === 0 || text === title || !text.includes(title)) {
    return text;
  }

  return text.replace(title, ' ').replace(/\s+/gu, ' ').trim().replace(DECORATION_HEAD, '').replace(DECORATION_TAIL, '');
}

/**
 * 행을 셀 단위로 자른다.
 *
 * 🔴 **잎 요소로 자르면 안 된다.** 셀 안이 여러 조각으로 쪼개진 서식에서 필드가 늘어나고
 * **그 뒤가 통째로 밀린다** — 스팀 차트의 할인 행이 `<td>`에 `-30%`·`₩ 32,000`·`₩ 22,400`
 * 세 조각을 담아 100행 중 26행이 어긋났다(2026-09-05 실측). 셀은 열에 대응하므로
 * **행마다 개수가 고르다.**
 *
 * 셀이 하나뿐이면 한 단계 내려간다 — 행 전체를 래퍼 한 겹으로 감싸는 서식이 흔하다.
 */
function cellsOf($: CheerioAPI, row: Element): Element[] {
  const children = (element: Element): Element[] =>
    $(element)
      .children()
      .toArray()
      .filter((node): node is Element => typeof node.tagName === 'string');

  let cells = children(row);
  // 래퍼를 벗긴다. 두 단계까지만 — 그 아래로 내려가면 다시 잎으로 흩어진다.
  for (let depth = 0; depth < 2 && cells.length === 1; depth += 1) {
    const inner = children(cells[0]!);
    if (inner.length === 0) {
      break;
    }
    cells = inner;
  }

  return cells;
}

/** 목록형 추출 결과. */
export interface RowsResult {
  readonly rows: readonly GoldenRow[];
  readonly uniformity: number;
  readonly signature: string;
}

/**
 * 저장된 계획의 행 selector로 행을 뽑는다.
 *
 * 계획 실행 경로다 — 반복 구조를 다시 탐색하지 않고 이미 정해진 selector를 쓴다.
 *
 * 🔴 **분석 경로와 같은 기준으로 걸러야 한다.** 분석은 글자가 너무 적은 형제(머리글 행·구분선)를
 * 빼고 세는데 여기서 안 빼면 **같은 페이지에서 분석과 실행의 행 수가 달라진다.**
 */
export function rowsFromSelector($: CheerioAPI, selector: string): readonly GoldenRow[] {
  return rowsFromElements($, rowElementsFromSelector($, selector));
}

/**
 * 계획의 행 selector가 잡는 요소들.
 *
 * 🔴 **행 요소와 행 값을 따로 뽑을 수 있어야 한다.** 소비자가 선별(필터)을 걸면 **"계획이
 * 깨져서 0행"과 "조건에 맞는 것이 없어서 0행"** 을 갈라야 하는데, 값만 돌려주면 그 둘이
 * 같은 모양이 되어 정상 결과가 fail-closed로 새어 나간다.
 */
export function rowElementsFromSelector($: CheerioAPI, selector: string): readonly Element[] {
  return $(selector)
    .toArray()
    .filter((node): node is Element => typeof (node as Partial<Element>).tagName === 'string')
    .filter((row) => $(row).text().replace(/\s+/gu, ' ').trim().length >= MIN_ROW_TEXT);
}

/**
 * 행 요소들에서 값을 뽑는다.
 *
 * 🔴 **공용 링크 판정은 선별하기 전 집합에서 한다.** "여러 행이 같은 링크를 갖는다 = 그것은
 * 서비스 기능이다"는 **목록 전체의 성질**인데, 선별로 한두 행만 남은 집합에서 다시 재면
 * 그 행의 진짜 링크가 100%가 되어 공용으로 걸린다 — 실측에서 조건에 맞는 행이 하나만
 * 남았을 때 **제목·링크가 통째로 사라졌다**(2026-09-06, 테스트가 잡았다).
 *
 * @param population 판정 모집단. 안 넘기면 `rows` 자신이다.
 */
export function rowsFromElements(
  $: CheerioAPI,
  rows: readonly Element[],
  population: readonly Element[] = rows,
): readonly GoldenRow[] {
  if (rows.length === 0) {
    return [];
  }

  const sharedHrefs = sharedHrefsOf($, population);
  return rows.map((row) => toRow($, row, sharedHrefs));
}

/**
 * 행 **그룹**을 가리키는 selector를 만든다.
 *
 * 🔴 **행 하나의 경로를 저장하면 안 된다.** `toSelectorPath`는 첫 행까지의 경로를 내는데 끝이
 * `tr:nth-of-type(1)`이라 **실행할 때 행 하나만 잡힌다** — 계획으로는 목록을 영원히 못 뽑는다
 * (2026-09-05 실측: 스팀 차트가 분석 1.000, 계획 실행 0.668). 부모 경로 + 행 태그로 형제 전체를
 * 가리킨다.
 */
export function toRowGroupSelector($: CheerioAPI, group: RowGroup, parentPath: string): string | null {
  const first = group.rows[0];
  if (first === undefined) {
    return null;
  }

  // 🔴 **태그만으로는 형제를 못 가른다.** Hacker News는 같은 `tbody` 안에 기사 행과 부제목 행이
  // 번갈아 들어 있어 `> tr`이 두 배를 잡는다 — 분석이 시그니처로 가른 것을 selector도 담아야
  // 한다(2026-09-05 실측).
  const classes = stableClasses($, first);
  const candidates = [
    ...(classes.length > 0 ? [`${parentPath} > ${first.tagName}.${classes.join('.')}`] : []),
    `${parentPath} > ${first.tagName}`,
  ];

  for (const selector of candidates) {
    const matched = $(selector)
      .toArray()
      .filter((node): node is Element => typeof (node as Partial<Element>).tagName === 'string')
      .filter((row) => $(row).text().replace(/\s+/gu, ' ').trim().length >= MIN_ROW_TEXT);

    // 분석이 고른 행과 **같은 집합**을 잡을 때만 계획에 넣는다. 조용히 어긋나는 것보다
    // 계획을 안 만드는 편이 낫다.
    if (matched.length === group.rows.length && matched.includes(first)) {
      return selector;
    }
  }

  return null;
}

/** 여러 행이 공유하는 링크. 행의 문서가 아니라 서비스 기능이다. */
function sharedHrefsOf($: CheerioAPI, rows: readonly Element[]): ReadonlySet<string> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const href of new Set($(row).find('a').toArray().map((a) => $(a).attr('href') ?? ''))) {
      if (href.length > 0) {
        counts.set(href, (counts.get(href) ?? 0) + 1);
      }
    }
  }
  return new Set([...counts].filter(([, count]) => count >= rows.length * 0.5).map(([href]) => href));
}

/** 스냅샷에서 반복 행을 뽑는다. 목록이 아니면 `null`. */
export function extractRows($: CheerioAPI, root?: Element): RowsResult | null {
  const group = findRowGroup($, root);
  if (group === null) {
    return null;
  }

  const sharedHrefs = sharedHrefsOf($, group.rows);

  return {
    rows: group.rows.map((row) => toRow($, row, sharedHrefs)),
    uniformity: group.uniformity,
    signature: group.signature,
  };
}
