/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 *
 * 코퍼스 정답을 사람이 검수할 수 있는 로컬 HTML 페이지를 만든다.
 * 와이어프레임 6·7번 화면(코퍼스 · 정답 검수)의 최소 구현이다.
 *
 * 🔴 **출력물은 `.extract-corpus/` 안에 둔다.** 제3자 기사 본문을 담기 때문에 저장소에
 * 커밋하지 않는다 — 코퍼스 자체와 같은 이유다. 생성기(이 파일)만 저장소에 있다.
 *
 *   node scripts/build-review-page.mjs && open .extract-corpus/review.html
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ROOT = process.env.AUTOCAST_EXTRACT_CORPUS_DIR ?? '.extract-corpus';

/** 데이트라인 접두. 검수자가 "뗄 것인가"를 판단해야 하는 대상이라 화면에서 표시한다. */
const DATELINE = /^[[(][^\])]{0,20}=[^\])]{0,12}[\])]\s*[가-힣]{2,4}\s*기자\s*=/u;

/** 부제 후보 — 첫 데이트라인 앞에 오는 짧은 줄. 제목 아래 요약줄일 가능성이 높다. */
const SUBHEAD_MAX = 60;

const escape = (value) =>
  String(value).replace(/[&<>"]/gu, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

function annotate(blocks) {
  const firstDateline = blocks.findIndex((block) => DATELINE.test(block.text));

  return blocks.map((block, index) => {
    const flags = [];
    if (DATELINE.test(block.text)) flags.push('데이트라인 접두');
    if (block.text.length <= SUBHEAD_MAX && firstDateline > 0 && index < firstDateline) flags.push('부제 후보');
    return { ...block, flags };
  });
}

const entries = [];
for (const file of (await readdir(join(ROOT, 'corpus'))).filter((name) => name.endsWith('.json')).sort()) {
  entries.push(JSON.parse(await readFile(join(ROOT, 'corpus', file), 'utf-8')));
}

const articles = entries.filter((entry) => entry.pageType === 'ARTICLE');
const others = entries.filter((entry) => entry.pageType !== 'ARTICLE');
const reviewed = entries.filter((entry) => entry.reviewed).length;
const flaggedTotal = articles.reduce(
  (sum, entry) => sum + annotate(entry.golden?.body ?? []).filter((block) => block.flags.length > 0).length,
  0,
);

const articleSections = articles
  .map((entry) => {
    const blocks = annotate(entry.golden?.body ?? []);
    const chars = blocks.reduce((sum, block) => sum + block.text.length, 0);

    const rows = blocks
      .map(
        (block, index) => `
        <li class="${block.flags.length > 0 ? 'blk flagged' : 'blk'}">
          <span class="n">${index + 1}</span>
          <span class="t">${escape(block.text)}</span>
          <span class="meta">${block.flags.map((flag) => `<em>${escape(flag)}</em>`).join('')}<span class="len">${block.text.length}</span></span>
        </li>`,
      )
      .join('');

    const removed = (entry.draftRemoved ?? [])
      .map(
        (item) => `
        <li class="blk removed">
          <span class="n">×</span>
          <span class="t">${escape(item.text)}</span>
          <span class="meta"><em class="why">${escape(item.reason)}</em></span>
        </li>`,
      )
      .join('');

    return `
    <section id="${escape(entry.id)}">
      <div class="sec-head">
        <h2>${escape(entry.id.replace('news-', ''))}</h2>
        <span class="chip warn">미검수</span>
        <span class="spacer"></span>
        <span class="stat">${blocks.length}블록 · ${chars}자</span>
      </div>
      <div class="src"><a href="${escape(entry.url)}" target="_blank" rel="noreferrer">${escape(entry.url)}</a></div>
      <dl class="fields">
        <dt>제목</dt><dd>${escape(entry.golden?.title ?? '(없음)')}</dd>
        <dt>날짜</dt><dd class="m">${escape(entry.golden?.publishedAt ?? '(없음)')}</dd>
      </dl>
      <ol class="blocks">${rows}</ol>
      ${removed ? `<div class="removed-head">걷어낸 블록 ${entry.draftRemoved.length}</div><ul class="blocks">${removed}</ul>` : ''}
    </section>`;
  })
  .join('');

const otherRows = others
  .map(
    (entry) => `
      <tr>
        <td class="m">${escape(entry.id)}</td>
        <td>${escape(entry.pageType)}</td>
        <td>${entry.expectation === 'FAIL_CLOSED' ? '<span class="chip ok">정답 없음이 정답</span>' : '<span class="chip warn">행 정답 미작성</span>'}</td>
        <td class="dim">${escape(entry.note ?? '')}</td>
      </tr>`,
  )
  .join('');

const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>코퍼스 정답 검수</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans+KR:wght@300;400;500;600&display=swap">
<style>
  :root {
    --paper:#f4f6f5; --surface:#fff; --sunk:#eceeed; --ink:#10171a; --soft:#47555a; --faint:#7d8b90;
    --rule:#d5dcda; --rule-soft:#e5eae8; --accent:#0f6f5c; --accent-soft:#d8ebe5;
    --ok:#2c7a52; --ok-soft:#dcefe3; --warn:#9c6407; --warn-soft:#f6ead2; --crit:#a92f39; --crit-soft:#f7dee0;
    --sans:"IBM Plex Sans KR",system-ui,-apple-system,sans-serif; --mono:"IBM Plex Mono",ui-monospace,Menlo,monospace;
  }
  @media (prefers-color-scheme:dark){:root:not([data-theme="light"]){
    --paper:#0d1214; --surface:#141c1f; --sunk:#101719; --ink:#e6edeb; --soft:#9fb0b3; --faint:#6d7f83;
    --rule:#263236; --rule-soft:#1d272a; --accent:#4bbfa4; --accent-soft:#16302b;
    --ok:#57b581; --ok-soft:#142c20; --warn:#d29b3d; --warn-soft:#2e2312; --crit:#e07682; --crit-soft:#331920;
  }}
  *{box-sizing:border-box}
  body{margin:0;background:var(--paper);color:var(--ink);font-family:var(--sans);line-height:1.6;-webkit-font-smoothing:antialiased}
  .wrap{max-width:1000px;margin:0 auto;padding:48px 28px 80px}
  .eyebrow{font-family:var(--mono);font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--accent);margin-bottom:10px}
  h1{font-size:32px;font-weight:600;letter-spacing:-.02em;margin:0 0 10px}
  .lede{color:var(--soft);font-weight:300;max-width:62ch;margin:0}
  .strip{display:flex;flex-wrap:wrap;gap:8px 22px;margin:20px 0 0;padding-top:16px;border-top:1px solid var(--rule);font-size:13px;color:var(--soft)}
  .strip b{color:var(--ink);font-weight:500}
  .ask{margin:32px 0 44px;border:1px solid var(--rule);border-radius:6px;background:var(--surface);overflow:hidden}
  .ask-h{padding:10px 16px;background:var(--sunk);border-bottom:1px solid var(--rule);font-family:var(--mono);font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--faint)}
  .ask ol{margin:0;padding:14px 16px 14px 34px;display:grid;gap:12px}
  .ask li{font-size:14px;color:var(--soft)}
  .ask b{color:var(--ink);font-weight:500}
  .ask .ex{display:block;font-family:var(--mono);font-size:12px;background:var(--sunk);padding:6px 9px;border-radius:4px;margin-top:6px;color:var(--ink);overflow-x:auto;white-space:pre-wrap}
  section{margin-bottom:38px}
  .sec-head{display:flex;align-items:baseline;gap:10px;padding-bottom:6px;border-bottom:2px solid var(--rule)}
  h2{font-size:19px;font-weight:600;margin:0}
  .spacer{flex:1}
  .stat{font-family:var(--mono);font-size:12px;color:var(--faint);font-variant-numeric:tabular-nums}
  .src{margin:8px 0 12px;font-family:var(--mono);font-size:11.5px}
  .src a{color:var(--faint)}
  .fields{display:grid;grid-template-columns:44px 1fr;gap:4px 12px;margin:0 0 14px;font-size:13.5px}
  .fields dt{font-family:var(--mono);font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--faint);padding-top:3px}
  .fields dd{margin:0}
  .m{font-family:var(--mono);font-variant-numeric:tabular-nums}
  .blocks{list-style:none;margin:0;padding:0;display:grid;gap:1px;background:var(--rule-soft);border:1px solid var(--rule-soft)}
  .blk{display:grid;grid-template-columns:30px 1fr auto;gap:10px;background:var(--surface);padding:8px 12px;font-size:13.5px;align-items:baseline}
  .blk .n{font-family:var(--mono);font-size:11px;color:var(--faint);text-align:right}
  .blk .t{min-width:0;overflow-wrap:anywhere}
  .blk .meta{display:flex;gap:6px;align-items:baseline;white-space:nowrap}
  .blk .len{font-family:var(--mono);font-size:10.5px;color:var(--faint);font-variant-numeric:tabular-nums}
  .blk em{font-style:normal;font-family:var(--mono);font-size:10px;padding:1px 6px;border-radius:3px;background:var(--warn-soft);color:var(--warn)}
  .blk.flagged{background:var(--warn-soft)}
  .blk.flagged .t{color:var(--ink)}
  .blk.removed{background:var(--sunk)}
  .blk.removed .t{color:var(--faint);text-decoration:line-through}
  .blk em.why{background:var(--crit-soft);color:var(--crit)}
  .removed-head{font-family:var(--mono);font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--faint);margin:14px 0 6px}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th{text-align:left;font-family:var(--mono);font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:var(--faint);font-weight:500;padding:0 10px 7px 0;border-bottom:1px solid var(--rule)}
  td{padding:8px 10px 8px 0;border-bottom:1px solid var(--rule-soft)}
  .dim{color:var(--faint)}
  .chip{display:inline-block;font-family:var(--mono);font-size:10.5px;padding:1px 7px;border-radius:3px;background:var(--sunk);color:var(--soft)}
  .chip.ok{background:var(--ok-soft);color:var(--ok)}
  .chip.warn{background:var(--warn-soft);color:var(--warn)}
  footer{margin-top:40px;padding-top:18px;border-top:1px solid var(--rule);font-size:13px;color:var(--soft)}
  code{font-family:var(--mono);font-size:12px;background:var(--sunk);padding:1px 5px;border-radius:3px}
</style>
</head>
<body>
<div class="wrap">
  <div class="eyebrow">추출 엔진 · 0단계 코퍼스</div>
  <h1>코퍼스 정답 검수</h1>
  <p class="lede">기사형 ${articles.length}건의 정답 초안이다. 제목·날짜는 페이지가 선언한 메타데이터에서, 본문은 사이트별 selector로 뽑았다.</p>
  <div class="strip">
    <span>표본 <b>${entries.length}건</b></span>
    <span>검수 완료 <b>${reviewed}건</b></span>
    <span>판단 필요한 블록 <b>${flaggedTotal}개</b></span>
    <span>🔴 검수 전에는 <b>한 건도 채점되지 않는다</b></span>
  </div>

  <div class="ask">
    <div class="ask-h">규칙으로 정할 수 없어 남긴 것 — 아래 노란 블록이 해당한다</div>
    <ol>
      <li><b>부제를 본문에 넣나?</b> 제목 아래 요약줄이다. 본문 문단은 아니지만 핵심 정보이고, 영상 대본으로 쓰면 오히려 유용하다.
        <span class="ex">고택 10곳 '국가유산 스테이' 첫 조성…61억원</span></li>
      <li><b>데이트라인 접두를 떼나?</b> 떼면 본문이 깨끗해지지만 엔진이 이걸 떼는 것까지 학습해야 할 일이 된다.
        <span class="ex">(서울=연합뉴스) 차민지 기자 = 개인정보 유출·침해 사실을…
                          개인정보 유출·침해 사실을…</span></li>
    </ol>
  </div>

  ${articleSections}

  <section>
    <div class="sec-head"><h2>기사형이 아닌 표본</h2><span class="spacer"></span><span class="stat">${others.length}건</span></div>
    <table>
      <thead><tr><th>표본</th><th>유형</th><th>정답 상태</th><th>비고</th></tr></thead>
      <tbody>${otherRows}</tbody>
    </table>
  </section>

  <footer>
    <p>이 페이지는 <code>scripts/build-review-page.mjs</code>가 코퍼스에서 생성한다. 제3자 기사 본문을 담아 저장소에 커밋하지 않으며 <code>.extract-corpus/</code> 안에만 둔다.</p>
    <p>검수 결과를 반영하려면 <code>.extract-corpus/corpus/&lt;표본&gt;.json</code>의 <code>golden</code>을 고치고 <code>reviewed</code>를 <code>true</code>로 바꾼다.</p>
  </footer>
</div>
</body>
</html>
`;

await writeFile(join(ROOT, 'review.html'), html, 'utf-8');
console.log(`${join(ROOT, 'review.html')} 생성 — 표본 ${entries.length}건, 판단 필요 블록 ${flaggedTotal}개`);
