/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { PlanExtractor } from '../src/strategies/plan-extractor.js';
import { StructuralExtractor } from '../src/strategies/structural-extractor.js';
import type { ExtractionPlan } from '../src/engine/extraction-plan.js';
import type { PageSnapshot } from '../src/engine/snapshot.js';

const FILLER = '추첨 안내 문구를 충분히 길게 채워 껍데기 판정을 피한다. '.repeat(20);

/**
 * 동행복권 추첨결과의 실측 구조 — **회차마다 슬라이드 하나**이고, 화면이 보여주는 슬라이드에만
 * `swiper-slide-active`가 붙는다. 두 슬라이드가 형제이고 구조가 완전히 같은 것이 핵심이다.
 */
const slide = (round: string, balls: readonly string[], active: boolean): string => `
  <div class="swiper-slide${active ? ' swiper-slide-active swiper-slide-visible' : ' swiper-slide-prev'}">
    <div class="result-infoWrap">
      <div class="infoWrap-topBox"><div class="result-txt">제 <span class="ltEpsd">${round}</span>회 추첨 결과</div></div>
      <div class="result-ballWrapper">
        <div class="result-ballBox">
          ${balls.map((ball) => `<div class="ball">${ball}</div>`).join('')}
        </div>
      </div>
    </div>
  </div>`;

const PREVIOUS = ['11', '13', '22', '32', '33', '36'];
const SHOWN = ['11', '13', '19', '20', '31', '44'];

const html = (slides: string): string => `<html><head><title>추첨결과 | 동행복권</title></head><body>
  <div class="swiper-wrapper" id="swiperDiv">${slides}</div>
  <div class="notice"><p>${FILLER}</p></div>
</body></html>`;

const HTML = html(slide('1239', PREVIOUS, false) + slide('1240', SHOWN, true));
/** 스와이퍼 JS가 아직 안 돈 상태 — 상태 클래스가 어디에도 없다. */
const NOT_INITIALIZED = HTML.replace(' swiper-slide-active swiper-slide-visible', '');

/** 사람은 **화면이 보여주는 회차**의 공 상자를 찍는다. */
const HINT = {
  entryId: 'state-class-selector',
  rows: '.swiper-slide-active .result-ballBox',
  at: '2026-09-06T00:00:00.000Z',
};

const snapshotOf = (page: string): PageSnapshot => ({
  id: 'state-class-selector',
  requestedUrl: 'https://lottery.test/result',
  finalUrl: 'https://lottery.test/result',
  statusCode: 200,
  redirectChain: [],
  html: page,
  capturedAt: '2026-09-06T00:00:00.000Z',
});

const planFor = async (page: string): Promise<ExtractionPlan> => {
  const analyzed = await new StructuralExtractor(undefined, HINT).extract(snapshotOf(page));
  if (analyzed.plan === undefined) {
    throw new Error('계획을 만들지 못했다');
  }
  return analyzed.plan;
};

const rowSelectorOf = (plan: ExtractionPlan): string =>
  (plan.fields.find((field) => field.fieldType === 'ROW')?.chosen.instruction as { selector: string }).selector;

describe('상태 클래스 selector — 걷어내면 조용히 다른 기록이 섞인다', () => {
  it('🔴 상태 클래스를 selector에서 빼지 않는다 — 그것이 "지금 보여주는 것"을 뜻한다', async () => {
    const plan = await planFor(HTML);

    expect(rowSelectorOf(plan)).toContain('.swiper-slide-active');
  });

  it('계획을 다시 돌리면 화면이 보여주는 회차 한 건만 나온다', async () => {
    const plan = await planFor(HTML);
    const replayed = await new PlanExtractor(plan).extract(snapshotOf(HTML));

    expect(replayed.values.rows).toHaveLength(1);
    expect(Object.values(replayed.values.rows?.[0]?.fields ?? {})).toEqual(SHOWN);
  });

  it('🔴 상태 클래스를 걷어내면 지난 회차가 **첫 행**으로 들어온다 — 소비자는 알아챌 수 없다', async () => {
    const plan = await planFor(HTML);
    const stripped: ExtractionPlan = {
      ...plan,
      fields: plan.fields.map((field) =>
        field.fieldType === 'ROW'
          ? {
              ...field,
              chosen: {
                ...field.chosen,
                instruction: { selector: rowSelectorOf(plan).replace('.swiper-slide-active', '') },
              },
            }
          : field,
      ),
    };

    const replayed = await new PlanExtractor(stripped).extract(snapshotOf(HTML));

    // 값이 전부 그럴듯한 당첨번호라 **틀렸다는 신호가 어디에도 없다.**
    expect(replayed.values.rows).toHaveLength(2);
    expect(Object.values(replayed.values.rows?.[0]?.fields ?? {})).toEqual(PREVIOUS);
  });

  it('상태 클래스가 아직 안 붙었으면 이웃을 집지 않고 fail-closed 한다', async () => {
    const plan = await planFor(HTML);
    const replayed = await new PlanExtractor(plan).extract(snapshotOf(NOT_INITIALIZED));

    expect(replayed.failClosed).toBe(true);
    expect(replayed.values.rows).toBeUndefined();
  });
});
