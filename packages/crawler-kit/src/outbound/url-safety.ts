/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { PinnedAddress } from './pinned-fetch.js';

/**
 * 요청 가드가 실제로 요청을 막았을 때 던지는 오류.
 *
 * 🔴 **드라이버 오류(`net::ERR_BLOCKED_BY_CLIENT`)와 구분해야 한다.** 뭉치면 사람이 원인을
 * 네트워크 장애로 읽고, 반대로 진짜 장애를 보안 차단으로 오해한다 — 무엇이 왜 막혔는지가
 * 남아야 "그 사이트가 사설 주소로 보냈다"는 사실이 보인다.
 */
export class UnsafeRedirectError extends Error {
  override readonly name = 'UNSAFE_REDIRECT';

  constructor(readonly blockedUrl: string) {
    super(`Blocked a request to an unsafe address: ${blockedUrl}`);
  }
}

/**
 * 로컬·사설 주소를 허용할지 정하는 환경 변수.
 *
 * 🔴 **기본은 차단이다.** 다만 로컬 fixture 서버를 대상으로 하는 설정과 통합 테스트가 실제로
 * 있어(`http://127.0.0.1:8899/lotto-fixture.html`) 끌 수 있는 자리를 둔다 — 이 스위치가 없으면
 * 가드를 켜는 순간 그 설정이 죽는다.
 */
export const ALLOW_PRIVATE_NETWORK_ENV = 'AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK';

/** 로컬·사설 주소를 허용하도록 설정돼 있는가. */
export const allowsPrivateNetwork = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env[ALLOW_PRIVATE_NETWORK_ENV] === 'true';

/** HTTP·HTTPS만 허용하고 loopback·사설·link-local 주소를 차단한다. 위반 시 예외를 던진다. */
export const assertSafeCrawlUrl = async (value: string, env: NodeJS.ProcessEnv = process.env): Promise<void> => {
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only HTTP and HTTPS URLs are allowed');
  if (url.username || url.password) throw new Error('URL credentials are not allowed');

  // 🔴 스킴·자격증명 검사는 절대 끄지 않는다. `javascript:`·`file:`을 여는 것은 어떤 설정에서도
  // 정당하지 않다 — 스위치는 "사내망·로컬을 대상으로 삼는가"만 가른다.
  if (allowsPrivateNetwork(env)) return;

  // IPv6 리터럴은 `url.hostname`이 대괄호째 준다(`[::1]`) — 벗기지 않으면 isIP가 0이고 lookup이 ENOTFOUND로 실패해 아래 catch가 통과시킨다.
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) throw new Error('Local URLs are not allowed');

  if (isIP(hostname)) {
    if (isPrivateAddress(hostname)) throw new Error('Private network URLs are not allowed');
    return;
  }

  /**
   * 🔴 **이름이 해석되지 않는 것은 보안 문제가 아니다.** 막아야 하는 것은 *닿을 수 있는* 사설
   * 주소이고, 해석이 안 되면 애초에 아무 데도 닿지 않는다 — 그때는 그대로 두고 실제 요청이
   * 자연스럽게 실패하게 한다.
   *
   * 조회 실패를 "안전하지 않음"으로 처리했더니 **DNS가 잠깐 흔들리는 것만으로 후속 수집 전체가
   * `UNSAFE_URL`로 조용히 멈췄다**(테스트가 잡았다, 2026-09-06). 그 코드는 사실도 아니고,
   * 사람이 원인을 보안으로 오해하게 만든다.
   *
   * ⚠️ **DNS 리바인딩은 여기서 막지 못한다.** 검사 시점과 요청 시점 사이에 이름이 사설 주소로
   * 바뀌는 경우다 — 요청 단계 가드가 막는다(`WebCrawler`의 `requestGuard`).
   */
  let addresses: readonly { readonly address: string }[];
  try {
    addresses = await lookup(hostname, { all: true });
  } catch {
    return;
  }

  if (addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new Error('Private network URLs are not allowed');
  }
};

/**
 * {@link assertSafeCrawlUrl}을 예외 없이 boolean으로 평가한다. redirect 단계의 요청 가드 등에 쓴다.
 *
 * ⚠️ **판단이 안 서면 안전하지 않다고 본다.** DNS 조회가 실패해도 `false`다 — 보안 가드에서
 * 모르는 것을 통과시키는 쪽이 훨씬 위험하다.
 */
export const isSafeCrawlUrl = async (value: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> => {
  try {
    await assertSafeCrawlUrl(value, env);
    return true;
  } catch {
    return false;
  }
};

/**
 * {@link assertSafeCrawlUrl}과 같은 검사를 하고, 통과하면 **연결할 주소 하나를 돌려준다**(그 주소로 연결을 고정하라고 — 검사와 연결 사이에 이름을 다시 풀면 DNS 리바인딩 틈이 생긴다).
 * 안전하지 않거나 주소를 못 구하면 `undefined`다 — 호출자는 요청을 보내지 않는다(robots.txt는 못 받으면 "정한 간격 없음"이다).
 */
export const resolveSafeCrawlAddress = async (
  value: string,
  env: NodeJS.ProcessEnv = process.env,
  resolveHost: (hostname: string) => Promise<{ address: string; family: number }[]> = (hostname) => lookup(hostname, { all: true }),
): Promise<PinnedAddress | undefined> => {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (url.username || url.password) return undefined;
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const privateOk = allowsPrivateNetwork(env);
    if (!privateOk && (hostname === 'localhost' || hostname.endsWith('.localhost'))) return undefined;

    const family = isIP(hostname);
    if (family) return privateOk || !isPrivateAddress(hostname) ? { address: hostname, family: family as 4 | 6 } : undefined;

    const addresses = await resolveHost(hostname);
    if (!privateOk && addresses.some(({ address }) => isPrivateAddress(address))) return undefined;
    // IPv6 경로가 없는 기계가 많아 IPv4가 있으면 먼저 쓴다 — 안전 검사는 위에서 모든 주소에 이미 했다.
    const first = addresses.find((entry) => entry.family === 4) ?? addresses[0];
    return first ? { address: first.address, family: first.family as 4 | 6 } : undefined;
  } catch {
    return undefined;
  }
};

/** 루프백·사설·링크로컬·고유 로컬(ULA)·CGNAT·벤치마크·멀티캐스트·미지정 주소인가(IPv4 매핑 IPv6 포함). */
export const isPrivateAddress = (address: string): boolean => {
  const lower = address.toLowerCase().replace(/^\[|\]$/g, '');
  if (lower === '::1' || lower === '::' || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower)) return true;
  // IPv4 매핑 IPv6 — 점 표기(::ffff:127.0.0.1)와 16진 표기(::ffff:7f00:1) 둘 다 IPv4로 풀어 본다.
  let v4 = lower;
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex) {
    const high = parseInt(hex[1], 16);
    const low = parseInt(hex[2], 16);
    v4 = `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  } else v4 = lower.replace(/^::ffff:/, '');
  const ipv4 = v4.split('.').map(Number);
  if (ipv4.length !== 4 || ipv4.some(Number.isNaN)) return false;
  const [a, b] = ipv4;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
};
