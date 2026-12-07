/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { PageSnapshot } from '../engine/snapshot.js';
import { toBlocks } from '../strategies/blocks.js';
import { findRowGroup } from '../strategies/rows.js';
import { resolvesTo, toSelectorPath } from '../strategies/selector-path.js';
import { stripNoise } from '../strategies/structural-extractor.js';

/** 후보로 볼 만한 컨테이너 태그. */
const CONTAINER = 'article, div, section, main, ul, ol, table';

/** 이보다 짧은 컨테이너는 본문 후보가 아니다. */
const MIN_TEXT = 150;

/** 표가 무한정 길어지지 않게 자른다. 워커에게 필요한 것은 상위 후보 몇 개다. */
const MAX_ROWS = 30;

/** 미리보기 길이. 무엇이 담긴 컨테이너인지 알아볼 정도면 된다. */
const PREVIEW = 50;

/** 컨테이너 하나의 요약. */
export interface ContainerRow {
  /** 실행 시점 DOM에서 **다시 찾아지는 것이 검증된** selector */
  readonly selector: string;
  readonly tag: string;
  readonly textLength: number;
  readonly linkDensity: number;
  /** 문단으로 나뉘는 블록 수 */
  readonly paragraphs: number;
  readonly preview: string;
}

/** 반복 행 그룹 요약. */
export interface RowGroupRow {
  readonly selector: string;
  readonly count: number;
  readonly uniformity: number;
  readonly preview: string;
}

/**
 * 스냅샷의 구조 요약.
 *
 * 🔴 **노이즈를 걷어낸 뒤의 DOM에서 만든다.** 계획 실행도 같은 DOM에서 도므로, 여기 적힌
 * selector는 실행 때 그대로 통한다 — 원본 기준으로 위치를 세다 어긋나는 함정이 사라진다.
 */
export interface StructureDigest {
  readonly title?: string;
  readonly publishedAt?: string;
  readonly totalTextLength: number;
  readonly containers: readonly ContainerRow[];
  readonly rowGroups: readonly RowGroupRow[];
}

function text($: CheerioAPI, element: Element): string {
  return $(element).text().replace(/\s+/gu, ' ').trim();
}

function meta($: CheerioAPI, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = $(`meta[property="${name}"]`).attr('content') ?? $(`meta[name="${name}"]`).attr('content');
    if (value !== undefined && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

/**
 * 스냅샷에서 구조 요약을 만든다.
 *
 * 🔴 **컨테이너를 고르는 데 마크업 전문은 필요 없다.** 태그·class·id·글자수·링크비율이면 된다 —
 * 원본 HTML을 그대로 주면 워커가 그것을 훑는 데만 예산을 다 쓴다(2026-09-05 실측: 319KB
 * 스냅샷에 $4.04를 쓰고 후보를 못 냈다).
 */
export function digestSnapshot(snapshot: PageSnapshot): StructureDigest {
  const $ = load(snapshot.html);
  stripNoise($);

  const containers: ContainerRow[] = [];
  for (const element of $(CONTAINER).toArray()) {
    const body = text($, element);
    if (body.length < MIN_TEXT) {
      continue;
    }

    const selector = toSelectorPath($, element);
    // 다시 찾아지지 않는 selector를 워커에게 보여 주면 그것을 그대로 후보로 낸다.
    if (!resolvesTo($, selector, element)) {
      continue;
    }

    const linkText = $(element)
      .find('a')
      .toArray()
      .reduce((sum, anchor) => sum + text($, anchor as Element).length, 0);

    containers.push({
      selector,
      tag: element.tagName,
      textLength: body.length,
      linkDensity: Number((linkText / Math.max(1, body.length)).toFixed(2)),
      paragraphs: toBlocks($, element).length,
      preview: body.slice(0, PREVIEW),
    });
  }

  // 글자가 많은 것부터 보여 준다 — 본문 후보가 위로 온다.
  containers.sort((a, b) => b.textLength - a.textLength);

  // 🔴 **부모-자식이 같은 텍스트를 담으면 한 줄만 남긴다.** 래퍼 체인을 다 보여 주면 표가
  // 열 줄씩 같은 내용으로 채워져, 정작 골라야 할 후보가 묻힌다. 남기는 것은 **가장 안쪽**이다 —
  // 바깥 컨테이너일수록 메뉴·추천을 함께 삼킨다.
  const deepest = new Map<number, ContainerRow>();
  for (const row of containers) {
    const kept = deepest.get(row.textLength);
    if (kept === undefined || row.selector.split(' > ').length > kept.selector.split(' > ').length) {
      deepest.set(row.textLength, row);
    }
  }
  const unique = [...deepest.values()].sort((a, b) => b.textLength - a.textLength);

  const rowGroups: RowGroupRow[] = [];
  const group = findRowGroup($, undefined);
  const first = group?.rows[0];
  if (group !== null && group !== undefined && first !== undefined) {
    const selector = toSelectorPath($, first);
    if (resolvesTo($, selector, first)) {
      rowGroups.push({
        selector,
        count: group.rows.length,
        uniformity: Number(group.uniformity.toFixed(2)),
        preview: text($, first).slice(0, PREVIEW),
      });
    }
  }

  return {
    ...(meta($, ['og:title', 'twitter:title']) === undefined ? {} : { title: meta($, ['og:title', 'twitter:title'])! }),
    ...(meta($, ['article:published_time']) === undefined
      ? {}
      : { publishedAt: meta($, ['article:published_time'])! }),
    totalTextLength: $('body').text().replace(/\s+/gu, ' ').trim().length,
    containers: unique.slice(0, MAX_ROWS),
    rowGroups,
  };
}

/** 구조 요약을 워커가 읽을 표로 옮긴다. */
export function renderStructureDigest(digest: StructureDigest): string {
  const lines: string[] = [];

  lines.push(`- 페이지 전체 텍스트: ${digest.totalTextLength}자`);
  lines.push(`- 메타데이터 제목: ${digest.title ?? '(없음)'}`);
  lines.push(`- 메타데이터 발행시각: ${digest.publishedAt ?? '(없음)'}`);
  lines.push('');

  if (digest.containers.length === 0) {
    lines.push('본문 후보가 될 만한 컨테이너가 없다.');
  } else {
    lines.push('| selector | 태그 | 글자수 | 링크비율 | 문단 | 미리보기 |');
    lines.push('|---|---|---|---|---|---|');
    for (const row of digest.containers) {
      lines.push(
        `| \`${row.selector}\` | ${row.tag} | ${row.textLength} | ${row.linkDensity} | ${row.paragraphs} | ${row.preview.replace(/\|/gu, '\\|')} |`,
      );
    }
  }

  if (digest.rowGroups.length > 0) {
    lines.push('');
    lines.push('**반복 행 후보**');
    lines.push('');
    lines.push('| 행 selector | 행 수 | 균일도 | 미리보기 |');
    lines.push('|---|---|---|---|');
    for (const row of digest.rowGroups) {
      lines.push(
        `| \`${row.selector}\` | ${row.count} | ${row.uniformity} | ${row.preview.replace(/\|/gu, '\\|')} |`,
      );
    }
  }

  return lines.join('\n');
}
