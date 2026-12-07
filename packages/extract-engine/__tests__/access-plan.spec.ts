/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { isAbsolute } from 'node:path';
import { resolveUserDataDir } from '@autocast/browser';
import { accessPlanFileSchema, DEFAULT_ACCESS_PLAN, parseAccessPlan, resolveAccessPlan } from '../src/engine/access-plan.js';

describe('AccessPlan', () => {
  it('🔴 stealth가 기본값으로 켜져 있다 — 끄면 403으로 도달 자체가 안 되는 사이트가 있다', () => {
    expect(DEFAULT_ACCESS_PLAN.stealth).toBe(true);
    expect(resolveAccessPlan().stealth).toBe(true);
  });

  it('뷰포트는 항목별로 덮는다 — 높이만 바꾸려다 너비가 사라지지 않게 한다', () => {
    const plan = resolveAccessPlan({ viewport: { height: 2000 } as { width: number; height: number } });

    expect(plan.viewport).toEqual({ width: DEFAULT_ACCESS_PLAN.viewport.width, height: 2000 });
  });

  it('🔴 모르는 키를 조용히 버리지 않고 거절한다 — "적었는데 안 먹는다"가 조용한 실패다', () => {
    expect(() => parseAccessPlan({ timeoutMs: 60_000, macros: [{ action: 'EXPRESS' }] })).toThrow();
    expect(() => parseAccessPlan({ steath: true })).toThrow();
  });

  it('🔴 EXPRESS 스텝은 거절된다 — 임의 코드는 엔진의 드라이버 격리를 깨뜨린다', () => {
    expect(() =>
      parseAccessPlan({ steps: [{ action: 'EXPRESS', code: 'await page.evaluate(() => 1);' }] }),
    ).toThrow();
    expect(() => parseAccessPlan({ steps: [{ action: 'LOGIN', loginUrl: 'https://x/login' }] })).toThrow();
  });

  it('받는 스텝 셋은 그대로 통과한다', () => {
    const plan = parseAccessPlan({
      steps: [
        { action: 'DISMISS-OVERLAY', strategies: ['REMOVE'], selector: 'div:has(> div.popup)' },
        { action: 'CLICK', selector: '#view-selector', text: '확장형' },
        { action: 'AUTO-SCROLL-DOWN', itemSelector: 'table tbody tr', minimumItemCount: 100 },
      ],
    });

    expect(plan.steps).toHaveLength(3);
    // 🔴 텍스트 매칭이 selector가 아니라 별도 필드로 남는다 — 드라이버 문법이 새지 않게 한다.
    expect(plan.steps?.[1]).toMatchObject({ action: 'CLICK', selector: '#view-selector', text: '확장형' });
  });

  /**
   * 🔴 **엔진이 기존 크롤러를 대체하려면 도달 능력이 같아야 한다.** 로그인이 필요한 페이지에
   * 도달조차 못 하면 대체가 성립하지 않는다 — "지금 운영에서 안 쓴다"는 영원히 필요 없다는
   * 뜻이 아니다(사용자 지적, 2026-09-06).
   */
  it('🔴 LOGIN 스텝을 받는다 — 못 받으면 로그인 뒤 페이지를 영원히 다룰 수 없다', () => {
    const plan = parseAccessPlan({
      steps: [
        {
          action: 'LOGIN',
          loginUrl: 'https://portal.test/login',
          usernameSelector: '#id',
          usernameSecret: 'PORTAL_USERNAME',
          passwordSelector: '#pw',
          passwordSecret: 'PORTAL_PASSWORD',
          submitSelector: 'button[type=submit]',
          successCondition: { type: 'SELECTOR_EXISTS', selector: '.my-page' },
        },
      ],
    });

    expect(plan.steps?.[0]).toMatchObject({ action: 'LOGIN', usernameSecret: 'PORTAL_USERNAME' });
  });

  it('🔴 자격증명 평문을 담을 칸이 없다 — 환경 변수 이름만 받는다', () => {
    expect(() =>
      parseAccessPlan({
        steps: [
          {
            action: 'LOGIN',
            loginUrl: 'https://portal.test/login',
            usernameSelector: '#id',
            usernameSecret: 'PORTAL_USERNAME',
            password: 'p@ssw0rd',
            passwordSelector: '#pw',
            passwordSecret: 'PORTAL_PASSWORD',
            submitSelector: 'button',
          },
        ],
      }),
    ).toThrow();
  });

  it('TYPE 스텝을 받는다 — 검색어 입력 같은 상태 전환이 필요하다', () => {
    const plan = parseAccessPlan({ steps: [{ action: 'TYPE', selector: '#q', text: '예산' }] });

    expect(plan.steps?.[0]).toMatchObject({ action: 'TYPE', text: '예산' });
  });

  it('올바른 파일 내용은 기본값 위에 얹힌다', () => {
    const plan = parseAccessPlan({ timeoutMs: 60_000, settleMs: 1500, extraHttpHeaders: { 'Accept-Language': 'ko' } });

    expect(plan.timeoutMs).toBe(60_000);
    expect(plan.settleMs).toBe(1500);
    expect(plan.extraHttpHeaders).toEqual({ 'Accept-Language': 'ko' });
    expect(plan.stealth).toBe(true);
    expect(plan.waitUntilNetworkIdle).toBe(DEFAULT_ACCESS_PLAN.waitUntilNetworkIdle);
  });
});

describe('브라우저 프로필 공유 — 크롤러와 같은 세션으로 뜬다', () => {
  it('🔴 크롤러의 PUPPETEER_USER_DATA_DIR을 물려받고 절대 경로로 푼다', () => {
    const plan = resolveAccessPlan(undefined, { PUPPETEER_USER_DATA_DIR: './storage/puppeteer-data' });

    // 🔴 상대 경로 그대로 두면 실행 위치에 따라 딴 폴더가 된다 — 그래서 공유가 깨졌었다.
    expect(isAbsolute(plan.userDataDir!)).toBe(true);
    expect(plan.userDataDir).toBe(resolveUserDataDir('./storage/puppeteer-data'));
  });

  it('계획에 적은 값이 환경변수보다 우선한다', () => {
    const plan = resolveAccessPlan({ userDataDir: './tmp/other-profile' }, { PUPPETEER_USER_DATA_DIR: './storage/puppeteer-data' });

    expect(plan.userDataDir).toBe(resolveUserDataDir('./tmp/other-profile'));
  });

  it('🔴 설정이 없어도 코드 기본 경로를 쓴다 — 프로필 없이 도는 일이 없다', () => {
    expect(resolveAccessPlan(undefined, {}).userDataDir).toBe(resolveUserDataDir());
    expect(resolveAccessPlan(undefined, { PUPPETEER_USER_DATA_DIR: '' }).userDataDir).toBe(resolveUserDataDir());
  });

  it('🔴 headless 기본은 true다 — 무인 실행에서 창이 뜨면 안 된다', () => {
    expect(resolveAccessPlan(undefined, {}).headless).toBe(true);
    expect(resolveAccessPlan(undefined, { PUPPETEER_HEADLESS: 'true' }).headless).toBe(true);
  });

  it('설정·계획으로 창을 띄울 수 있다 — 사람이 로그인·캡차를 처리하는 통로다', () => {
    expect(resolveAccessPlan(undefined, { PUPPETEER_HEADLESS: 'false' }).headless).toBe(false);
    // 계획이 환경변수보다 우선한다.
    expect(resolveAccessPlan({ headless: false }, { PUPPETEER_HEADLESS: 'true' }).headless).toBe(false);
  });

  it('접근 계획 파일에서도 받는다', () => {
    const parsed = accessPlanFileSchema.safeParse({ userDataDir: './storage/puppeteer-data' });

    expect(parsed.success).toBe(true);
  });
});
