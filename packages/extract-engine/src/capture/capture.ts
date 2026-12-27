/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import {
  closeBrowser,
  chooseProfile,
  closePage,
  disposeProfile,
  DefaultBrowserMacro,
  initializeBrowser,
  markHiddenElements,
  newPage,
  type CrawlerBrowser,
  type MacroExecutionResult,
  type PinAddressOptions,
} from '@autocast/browser';
import { isIP } from 'node:net';
import { resolveAccessPlan, type AccessPlan } from '../engine/access-plan.js';
import type { PageSnapshot } from '../engine/snapshot.js';
import { isPublicTarget, type HostResolver } from './public-target.js';

export { DEFAULT_ACCESS_PLAN, resolveAccessPlan, parseAccessPlan, accessPlanFileSchema } from '../engine/access-plan.js';
export type { AccessPlan } from '../engine/access-plan.js';

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url.slice(0, 80);
  }
}

/** 요청 가드와 같은 이름 풀이를 고정 프록시에도 쓴다. */
const pinOptions = (resolve: HostResolver | undefined): true | PinAddressOptions =>
  resolve === undefined ? true : { resolveHost: async (hostname) => (await resolve(hostname)).map((address) => ({ address, family: isIP(address) })) };

/** 캡처 한 번에 필요한 것. */
export interface CaptureInput {
  readonly entryId: string;
  readonly url: string;
  readonly accessPlan?: Partial<AccessPlan>;
  /** 이미 띄운 브라우저를 넘기면 재사용한다. 여러 건을 이어서 뜰 때 쓴다. */
  readonly browser?: CrawlerBrowser;
  /** 테스트용: `publicTargetsOnly`의 이름 풀이를 갈아 끼운다. */
  readonly hostResolver?: HostResolver;
}

/**
 * 페이지를 렌더해 스냅샷을 만든다.
 *
 * 🔴 **최종 URL과 리다이렉트 이력을 반드시 담는다.** 이것이 없으면 대기열·차단 페이지를
 * 목표 페이지로 착각한다 — 현행 분석 API가 대기열을 "정확히 분석해" 성공을 반환하던 결함의
 * 직접적 원인이 이 정보의 부재였다.
 *
 * 🔴 **어떤 접근 계획으로 떴는지를 스냅샷에 찍는다.** 안 찍으면 결과가 달라졌을 때 계획이
 * 달라서인지 사이트가 바뀌어서인지 갈리지 않는다 — 추출 계획 다이제스트를 결과에 찍는 것과
 * 같은 이유다.
 *
 * 🔴 **브라우저 구동은 `@autocast/browser`가 소유한다.** `@autocast/web-crawler`에 의존하지
 * 않는 이유는 그대로다(`WebCrawlerConfig` 계약이 새어 들어온다). 대신 공용 패키지를 씀으로써
 * **크롤러와 같은 조건**(stealth·UA·기본 헤더)으로 뜬다 — 조건이 갈리면 같은 주소에서 다른
 * 문서를 받는다.
 */
export async function capture(input: CaptureInput): Promise<PageSnapshot> {
  const plan = resolveAccessPlan(input.accessPlan);
  /**
   * 🔴 **프로필을 넘겨 크롤러와 같은 세션으로 뜬다.** 사람이 한 번 로그인·캡차를 풀어 둔
   * 폴더를 그대로 쓰는 것이 캡차가 걸린 사이트에 닿는 유일한 길이다. 넘기지 않으면 매번
   * 새 손님으로 접근해 같은 주소에서 다른 문서를 받는다.
   *
   * ⚠️ **같은 폴더를 두 브라우저가 동시에 열 수 없다** — 크롤이 도는 중이거나 사람이 그
   * 폴더로 Chrome을 띄워 두면 여기서 기동이 실패한다.
   */
  const profile = input.browser === undefined ? chooseProfile(plan.userDataDir) : { userDataDir: plan.userDataDir };
  const browser =
    input.browser ??
    (await initializeBrowser({
      // 🔴 계획이 정한다. 기본은 `true`(안 뜸)이고, 사람이 로그인·캡차를 처리할 때만 `false`다.
      headless: plan.headless ?? true,
      useStealth: plan.stealth,
      // 요청 가드는 이름만 본다 — 공개 주소만 열기로 했으면 연결 주소까지 고정한다(DNS 리바인딩 차단).
      ...(plan.publicTargetsOnly === true ? { pinAddresses: pinOptions(input.hostResolver) } : {}),
      ...(profile.userDataDir === undefined ? {} : { userDataDir: profile.userDataDir }),
    }).catch((error: unknown) => {
      disposeProfile(profile);
      throw error;
    }));
  const ownsBrowser = input.browser === undefined;

  try {
    const page = await newPage({ browser, timeout: plan.timeoutMs, userAgent: plan.userAgent });
    await page.setViewport({ ...plan.viewport });
    if (plan.extraHttpHeaders !== undefined) {
      await page.setExtraHTTPHeaders({ ...plan.extraHttpHeaders });
    }

    /** `publicTargetsOnly`가 막은 호스트 — 드라이버는 `ERR_BLOCKED_BY_CLIENT`만 알려 주므로 이유를 여기서 만든다. */
    const blockedHosts: string[] = [];
    if (plan.publicTargetsOnly === true) {
      await page.setRequestGuard(async (url) => {
        const allowed = await isPublicTarget(url, input.hostResolver);
        if (!allowed) blockedHosts.push(safeHost(url));
        return allowed;
      });
    }

    const redirectChain: string[] = [];
    page.onResponse((response) => {
      const status = response.status();
      if (status >= 300 && status < 400 && response.isNavigation() && response.isMainFrame()) {
        redirectChain.push(response.url());
      }
    });

    try {
      await page.goto(input.url, {
        timeout: plan.timeoutMs,
        waitUntil: plan.waitUntilNetworkIdle ? 'networkidle' : 'domcontentloaded',
      });
    } catch (error) {
      if (blockedHosts.length > 0) {
        throw new Error(`내부 주소로 가는 요청을 막았다(${[...new Set(blockedHosts)].join(', ')}): ${error instanceof Error ? error.message : String(error)}`);
      }
      throw error;
    }

    if (plan.settleMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, plan.settleMs));
    }

    /**
     * 🔴 **상태 전환 스텝은 대기가 끝난 뒤에 돈다.** 페이지가 아직 그려지는 중에 클릭하면
     * 대상이 없어 실패한다 — 기존 크롤러의 `AFTER_WAIT` 단계와 같은 자리다.
     *
     * 🔴 **`EXPRESS` 확장을 주입하지 않는다.** 임의 코드는 드라이버 원본을 꺼내야 해서 이
     * 엔진의 드라이버 격리를 깨뜨린다 — 넘어오면 `UNSUPPORTED_MACRO_ACTION`으로 거절된다.
     */
    let steps: readonly MacroExecutionResult[] = [];
    if (plan.steps !== undefined && plan.steps.length > 0) {
      steps = await new DefaultBrowserMacro().invoke(page, 'PAGE', plan.steps);
    }

    /**
     * 🔴 **매크로가 끝난 뒤에 표시한다.** 클릭·오토스크롤로 접힌 영역이 펼쳐지면 보이는 것이
     * 달라진다 — 먼저 표시하면 그때 안 보이던 것이 표시된 채로 굳는다.
     */
    await markHiddenElements(page);

    const snapshot: PageSnapshot = {
      id: input.entryId,
      requestedUrl: input.url,
      finalUrl: page.url(),
      statusCode: page.lastResponseStatus() ?? 0,
      redirectChain,
      html: await page.content(),
      accessPlan: plan,
      ...(steps.length === 0 ? {} : { accessSteps: steps }),
      capturedAt: new Date().toISOString(),
    };

    await closePage(page);
    return snapshot;
  } finally {
    if (ownsBrowser) {
      await closeBrowser(browser);
      disposeProfile(profile);
    }
  }
}
