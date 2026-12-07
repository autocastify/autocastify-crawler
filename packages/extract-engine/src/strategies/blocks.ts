/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { TextBlock } from '../corpus/golden.js';

/** 문단으로 볼 수 없는 조각을 거른다. 짧은 줄은 캡션·버튼·바이라인이다. */
const MIN_BLOCK_LENGTH = 12;

/** 잘게 나뉜 경로가 이 비율만큼도 글자를 못 담으면 본문을 놓친 것으로 본다. */
const VOLUME_FLOOR = 0.6;

/**
 * 이만큼 나뉘었으면 볼륨이 적어도 그 분할을 믿는다.
 *
 * 🔴 **볼륨 규칙은 표가 큰 문서에서 반대로 작동한다.** 위키백과 본문은 `<p>` 101개에 2만자를
 * 담지만 컨테이너 전체는 표까지 합쳐 4만6천자라, "문단이 글자를 못 담았다"고 보고 통짜 경로로
 * 뒤집혀 정답과 한 블록도 겹치지 않았다(2026-09-05 실측). 원래 이 규칙이 노린 것은 **같은
 * 13자짜리 `<p>` 네 개**가 본문 1,800자를 이기던 경우다 — 그런 경우는 개수가 적다.
 */
const TRUSTED_SPLIT_COUNT = 10;

/**
 * 컨테이너를 문단 블록으로 나눈다.
 *
 * 🔴 **이 규칙은 쓰는 쪽의 정답 저작 도구와 일부러 같게 둔다.** 블록 분할은
 * *정답의 내용*이 아니라 *정답의 형식*이라, 엔진이 다른 형식으로 나누면 내용이 맞아도 전부
 * 어긋나 0점이 된다. 엔진의 진짜 일은 **어느 컨테이너가 본문인지 고르는 것**이고 거기는
 * 사이트별 selector가 아니라 텍스트 밀도로 판단한다 — 그쪽이 평가의 승부처다.
 *
 * 문단을 `<p>`로 나누는 사이트와 `<br>`로만 나누는 사이트가 갈린다. 어느 한 기준만으로는
 * 고를 수 없다: 개수만 보면 같은 13자짜리 `<p>` 4개가 본문 1,800자를 이기고, 볼륨만 보면
 * `<br>` 없는 컨테이너가 통째로 1블록이 되어 문단 25개를 이긴다.
 */
export function toBlocks($: CheerioAPI, container: Element): TextBlock[] {
  const scope = $(container);
  // 🔴 **정규식으로 태그를 지우면 안 된다.** 속성값에 `>`가 들어가는 서식이 있다 —
  // Tailwind의 `class="[&>div]:mx-auto"`가 그렇다. `<[^>]*>`가 속성 한가운데서 끊겨
  // `div]:mx-auto …` 같은 CSS 조각이 본문 블록으로 들어온다(2026-09-05 실측). 파서로 읽는다.
  const clean = (raw: string): string => load(raw).text().replace(/\s+/gu, ' ').trim();

  const collect = (pieces: string[]): TextBlock[] => {
    const blocks: TextBlock[] = [];
    const seen = new Set<string>();

    for (const piece of pieces) {
      const text = piece.replace(/\s+/gu, ' ').trim();
      if (text.length < MIN_BLOCK_LENGTH || seen.has(text)) {
        continue;
      }
      seen.add(text);
      blocks.push({ text });
    }

    return blocks;
  };

  const volume = (blocks: readonly TextBlock[]): number =>
    blocks.reduce((sum, block) => sum + block.text.length, 0);

  const byParagraph = collect(scope.find('p').toArray().map((el) => $(el).text()));
  const byBreak = collect((scope.html() ?? '').split(/(?:<br\s*\/?>\s*)+/giu).map(clean));

  const [more, fewer] =
    byParagraph.length >= byBreak.length ? [byParagraph, byBreak] : [byBreak, byParagraph];

  const flip = more.length < TRUSTED_SPLIT_COUNT && volume(more) < volume(fewer) * VOLUME_FLOOR;
  return flip ? fewer : more;
}
