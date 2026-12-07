/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 *
 * 목록형 표본의 행 정답(golden rows)을 만든다. 코퍼스 저작 도구이며 엔진 런타임이 아니다.
 *
 * 🔴 **엔진과 다른 방법으로 뽑는다.** 엔진은 "같은 모양 형제가 반복되는 곳"을 스스로 찾지만
 * 여기서는 사이트별 행 selector를 손으로 적는다. 같은 방법을 쓰면 엔진이 구조적으로 100점을
 * 받아 평가가 무의미해진다.
 *
 * 🔴 필드 이름을 엔진과 맞춘다(`title`·`link`·`field1`…). 이름이 다르면 값이 맞아도 전부
 * 어긋나 0점이 된다 — 이름은 *정답의 내용*이 아니라 *형식*이다.
 *
 *   node scripts/draft-row-goldens.mjs
 */
import { load } from 'cheerio';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ROOT = process.env.AUTOCAST_EXTRACT_CORPUS_DIR ?? '.extract-corpus';

/** 목록형 표본의 행 selector와 필드 뽑는 법. */
const ROW_RULES = {
  hackernews: {
    row: 'tr.athing.submission',
    fields: ($, row) => ({
      title: $(row).find('.titleline > a').first().text().replace(/\s+/gu, ' ').trim(),
      link: $(row).find('.titleline > a').first().attr('href') ?? null,
      field1: $(row).find('.rank').first().text().replace(/\s+/gu, ' ').trim(),
      // 출처 도메인. 엔진이 뽑는 실제 데이터이므로 정답에도 담는다.
      field2: $(row).find('.sitestr').first().text().replace(/\s+/gu, ' ').trim(),
    }),
  },
  'steam-charts': {
    // cheerio가 `:has()`를 안 받아 태그로 잡고 JS로 거른다. 헤더 행에는 앱 링크가 없다.
    row: 'tr',
    keep: ($, row) => $(row).find('a[href*="/app/"]').length > 0,
    fields: ($, row) => {
      const cells = $(row)
        .find('td')
        .toArray()
        .map((cell) => $(cell).text().replace(/\s+/gu, ' ').trim());

      // 🔴 첫 앵커는 게임 이미지라 텍스트가 비어 있다. 텍스트가 있는 것을 고른다 —
      // 엔진에서도 같은 함정에 걸렸던 자리다.
      const anchor = $(row)
        .find('a[href*="/app/"]')
        .toArray()
        .map((element) => $(element))
        .find((candidate) => candidate.text().trim().length > 0);

      // td: [이미지, 순위, 이름, 가격, 현재 접속, 최고 동시접속]
      return {
        title: anchor === undefined ? '' : anchor.text().replace(/\s+/gu, ' ').trim(),
        link: anchor?.attr('href') ?? null,
        field1: cells[1] ?? '',
        field2: cells[3] ?? '',
        field3: cells[4] ?? '',
        field4: cells[5] ?? '',
      };
    },
  },
  // 접근 계층 표본 — stealth 없이는 도달조차 못 하던 페이지들이다(2026-09-06).
  'coinmarket-top': {
    row: '#__next table.cmc-table tbody tr',
    fields: ($, row) => {
      const cells = $(row)
        .find('td')
        .toArray()
        .map((cell) => $(cell).text().replace(/\s+/gu, ' ').trim());
      const anchor = $(row).find('a[href*="/currencies/"]').first();

      // td: [관심, 순위, 이름+심볼+구매하기, 가격, 1시간, 24시간, 7일, 시총, 거래량, 유통량, 점수, 차트]
      // 🔴 **이름 셀에서 제목을 걷어낸 나머지(`구매하기`)도 담는다.** 그 버튼이 없는 코인이
      // 섞여 있어 "모든 행에 같으니 뺀다"가 성립하지 않는다 — Hacker News가 출처 도메인을
      // 담는 것과 같은 자리다(2026-09-06).
      const title = anchor.text().replace(/\s+/gu, ' ').trim();
      const values = cells
        .map((text, index) => (index === 2 && title.length > 0 ? text.replace(title, ' ').replace(/\s+/gu, ' ').trim() : text))
        .filter((text) => text.length > 0);
      return {
        title,
        link: anchor.attr('href') ?? null,
        ...Object.fromEntries(values.map((value, index) => [`field${index + 1}`, value])),
      };
    },
  },
  'investing-trending': {
    row: 'div[data-test="dynamic-table"] table tbody tr',
    fields: ($, row) => {
      const cells = $(row)
        .find('td')
        .toArray()
        .map((cell) => $(cell).text().replace(/\s+/gu, ' ').trim());
      const anchor = $(row).find('a[href*="/equities/"]').first();

      // td: [관심, 종목명, 현재가, 고가, 저가, 전일비, 등락률, 거래량, 시각]
      return {
        title: anchor.text().replace(/\s+/gu, ' ').trim(),
        link: anchor.attr('href') ?? null,
        field1: cells[2] ?? '',
        field2: cells[3] ?? '',
        field3: cells[4] ?? '',
        field4: cells[5] ?? '',
        field5: cells[6] ?? '',
        field6: cells[7] ?? '',
        field7: cells[8] ?? '',
      };
    },
  },
  // 카드형 목록 — 표(`table`)가 아니라 `div` 셀로 이뤄진다. 표 기반 두 표본과 구조가 다르다.
  'hada-news': {
    row: '.topic_row',
    fields: ($, row) => ({
      title: $(row).find('.topictitle a').first().text().replace(/\s+/gu, ' ').trim(),
      link: $(row).find('.topictitle a').first().attr('href') ?? null,
      // div 셀 순서: 추천수 · 추천버튼(아이콘) · 제목+출처 · 요약 · 정보
      field1: $(row).find('.votenum').first().text().replace(/\s+/gu, ' ').trim(),
      // 🔴 출처 도메인은 행의 데이터다. Hacker News 정답이 같은 성격의 값(`.sitestr`)을
      // 담고 있는데 여기만 빼면 **같은 것을 사이트마다 다르게 채점**하게 된다(2026-09-05 정정).
      field2: $(row).find('.topicurl').first().text().replace(/[()\s]/gu, '').trim(),
      field3: $(row).find('.topicdesc').first().text().replace(/\s+/gu, ' ').trim(),
      field4: $(row).find('.topicinfo').first().text().replace(/\s+/gu, ' ').trim(),
    }),
  },
};

// 🔴 **대상을 지정하지 않으면 전부 다시 만든다 — 그러면 이미 검수한 표본의 검수 표시까지
// 지워진다**(재생성 결과는 항상 미검수여야 하므로 그 자체는 옳다). 한 표본만 손볼 때는
// id를 넘긴다: `node scripts/draft-row-goldens.mjs hada-news`
const targets = process.argv.slice(2);

for (const [id, rule] of Object.entries(ROW_RULES)) {
  if (targets.length > 0 && !targets.includes(id)) continue;
  const path = join(ROOT, 'corpus', `${id}.json`);
  const entry = JSON.parse(await readFile(path, 'utf-8'));
  const html = await readFile(join(ROOT, 'snapshots', id, 'page.html'), 'utf-8');
  const $ = load(html);

  const rows = $(rule.row)
    .toArray()
    .filter((row) => (rule.keep === undefined ? true : rule.keep($, row)))
    // 🔴 빈 값은 데이터가 아니다. 정답에 넣으면 엔진이 "없는 것을 안 뽑았다"는 이유로 감점된다 —
    // Hacker News의 자체 글은 출처 도메인이 없어 이 항목 하나로 F1이 0.996에서 멈췄다.
    .map((row) => ({
      fields: Object.fromEntries(
        Object.entries(rule.fields($, row)).filter(([, value]) => value === null || String(value).length > 0),
      ),
    }))
    .filter((row) => String(row.fields.title ?? '').length > 0);

  if (rows.length === 0) {
    console.log(`${id.padEnd(18)} ✗ 행을 찾지 못했다 — selector 확인 필요`);
    continue;
  }

  const next = { ...entry, goldenSource: 'MANUAL', reviewed: false, golden: { ...entry.golden, rows } };
  await writeFile(path, `${JSON.stringify(next, null, 2)}\n`, 'utf-8');

  console.log(`${id.padEnd(18)} ${String(rows.length).padStart(3)}행  ${JSON.stringify(rows[0].fields).slice(0, 78)}`);
}
