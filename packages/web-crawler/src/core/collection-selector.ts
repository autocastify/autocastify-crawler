/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { parse as parseCssSelector } from 'css-what';
import type { CollectionConfig } from '../types/web-crawler.type.js';
import type { CrawlerPage } from './browser-port.js';

/**
 * 수집 selector가 그 페이지에 없을 때 던지는 오류.
 *
 * 🔴 **"설정이 틀렸다"와 "서버가 고장났다"는 다른 사건이다.** 예전에는 둘 다 500
 * `Internal server error`로 나가서, 설정을 쓰는 사람이 **자기 selector가 안 잡힌 것인지 서버가
 * 죽은 것인지 구분할 수 없었다** — 화면에 뜨는 것은 "Internal server error" 한 줄뿐이었다.
 *
 * 🔴 **이것은 재분석 대상이다.** 페이지가 바뀌어 설정이 안 맞게 된 것이므로, 그 페이지를 떠
 * 두면 엔진이 계획을 만들어 설정 없이 뽑을 수 있다 — *"실패는 종착점이 아니라 분석으로
 * 되돌리는 트리거"* 가 이 자리에 그대로 적용된다.
 */
export class CollectionSelectorNotFoundError extends Error {
  override readonly name = 'CollectionSelectorNotFoundError';
  readonly code = 'SELECTOR_NOT_FOUND';
  /** 페이지를 다시 분석하면 풀릴 수 있는가. 호출자가 재분석 큐에 넣을지 판단하는 근거다. */
  readonly reanalyzable = true;

  constructor(
    readonly selector: string,
    readonly dataKey: string,
    readonly url: string,
    readonly detail: string,
    /**
     * 실패한 그 순간의 페이지.
     *
     * 🔴 **재분석 워커는 스냅샷이 있어야 일한다**(`ReanalysisTask.entryId`가 코퍼스 표본 id인
     * 이유가 그것이다). 이 실패는 **브라우저가 그 페이지를 열어 둔 채** 일어나므로 여기서
     * 뜨는 것이 공짜다 — 나중에 다시 뜨면 그때는 페이지가 또 달라져 있다.
     *
     * ⚠️ 오류에 문서를 싣는 것이 무겁게 보이지만, 관측자를 네 겹으로 뚫어 내리는 것보다
     * 좁다. 던져서 잡히는 동안만 살아 있다.
     */
    readonly page?: { readonly html: string; readonly statusCode: number | null },
  ) {
    super(`수집 '${dataKey}'의 selector를 페이지에서 찾지 못했습니다: ${selector} (${detail}) — ${url}`);
  }
}

/**
 * 수집 selector가 CSS 문법으로 성립하지 않을 때 던지는 오류.
 *
 * 🔴 **재분석 대상이 아니다.** 페이지가 아니라 **설정 문자열**이 틀린 것이라 페이지를 다시
 * 분석해도 아무것도 달라지지 않는다 — 사람이 그 글자를 고쳐야 한다. 못 찾은 것과 같은 통에
 * 넣으면 워커가 영원히 못 푸는 건이 큐에 쌓인다.
 */
export class CollectionSelectorInvalidError extends Error {
  override readonly name = 'CollectionSelectorInvalidError';
  readonly code = 'SELECTOR_INVALID';
  readonly reanalyzable = false;

  constructor(
    readonly selector: string,
    readonly dataKey: string,
    readonly detail: string,
  ) {
    super(`수집 '${dataKey}'의 selector가 CSS 문법에 맞지 않습니다: ${selector} — ${detail}`);
  }
}

/** puppeteer가 대기 시간 초과에 쓰는 이름. 드라이버를 import하지 않고 이름으로만 본다. */
const TIMEOUT_ERROR_NAME = 'TimeoutError';

/**
 * CSS 문법으로 읽히지 않는 selector면 그 이유를 낸다. 읽히면 `undefined`.
 *
 * ⚠️ **미리 막는 데 쓰지 않는다.** 파서가 브라우저보다 좁을 수 있어(운영 수집 selector 11건은
 * 전부 통과했지만 장담할 수 없다) 먼저 거절하면 **되는 설정을 막는** 사고가 난다 —
 * **이미 실패한 것을 분류할 때만** 쓴다. 그러면 오탐이 나도 422 두 종류 사이에서 갈릴 뿐,
 * 되는 설정이 막히지는 않는다(대신 그 건은 재분석 큐에 안 들어간다).
 */
function cssSyntaxError(selector: string): string | undefined {
  try {
    parseCssSelector(selector);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** 실패한 그 순간의 페이지를 뜬다. 못 떠도 원래 실패를 가리지 않는다. */
async function capturePage(page: CrawlerPage): Promise<{ html: string; statusCode: number | null } | undefined> {
  try {
    return { html: await page.content(), statusCode: page.lastResponseStatus() };
  } catch {
    return undefined;
  }
}

/** 무엇을 기다리다 못 찾았는지 사람 말로 적는다. `visible`을 켜면 "있는데 숨겨진" 경우도 실패한다. */
function describeWait(options: CollectionConfig['waitForSelector']): string {
  const parts = [`${options?.timeout ?? 15000}ms 대기`];
  if (options?.visible === true) parts.push('화면에 보이는 요소만');
  if (options?.hidden === true) parts.push('숨겨질 때까지');
  return parts.join(' · ');
}

/**
 * 수집 selector가 나타날 때까지 기다린다.
 *
 * 🔴 **못 찾은 것을 못 찾았다고 말한다.** 이 대기는 "이 설정이 가리키는 것이 이 페이지에
 * 있는가"를 묻는 자리이고, 실패는 서버 결함이 아니라 **설정과 페이지가 안 맞는다**는 답이다.
 *
 * 실패를 셋으로 가른다 — **못 찾음**(재분석 대상) · **문법 오류**(사람이 고칠 것) ·
 * **그 밖**(그대로 올려 보낸다). ⚠️ **모르는 것을 "못 찾았다"로 뭉치지 않는다.** 뭉치면 서버
 * 결함이 422 뒤에 숨고, 워커가 못 푸는 건이 재분석 큐에 쌓인다.
 */
export async function waitForCollectionSelector(
  page: CrawlerPage,
  collectionConfig: CollectionConfig,
  url: string,
): Promise<void> {
  try {
    await page.waitForSelector(collectionConfig.selector, collectionConfig.waitForSelector);
  } catch (error) {
    /**
     * 🔴 **문법 검사를 시간 초과보다 먼저 본다.** 드라이버는 문법이 깨진 selector도 그냥
     * **시간 초과로** 낸다(실측 — `div:::망가진[`이 `TimeoutError`로 왔다). 시간 초과를 먼저
     * 잡으면 문법 오류가 전부 "못 찾음"으로 뭉쳐 **재분석 큐에 워커가 영원히 못 푸는 건이
     * 쌓인다.**
     */
    const syntax = cssSyntaxError(collectionConfig.selector);
    if (syntax !== undefined) {
      throw new CollectionSelectorInvalidError(collectionConfig.selector, collectionConfig.dataKey, syntax);
    }

    if (error instanceof Error && error.name === TIMEOUT_ERROR_NAME) {
      throw new CollectionSelectorNotFoundError(
        collectionConfig.selector,
        collectionConfig.dataKey,
        url,
        describeWait(collectionConfig.waitForSelector),
        // 🔴 스냅샷을 못 떠도 원래 실패는 그대로 알린다 — 부수 작업이 진짜 오류를 가리면 안 된다.
        await capturePage(page),
      );
    }

    throw error;
  }
}
