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
export const assertSafeCrawlUrl = async (
  value: string,
  env: NodeJS.ProcessEnv = process.env,
  options: { readonly allowUnresolved?: boolean } = {},
): Promise<void> => {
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
   * 🔴 **이름이 해석되지 않으면 기본은 막는다(fail-closed).** 검사 때 풀리지 않던 이름이 브라우저의 요청 때는 풀려 사설 주소로 가는 길이 있다
   * (DNS 응답 지연·실패 뒤 재시도, 브라우저 자체 리졸버). 요청 가드(`isSafeCrawlUrl`)는 이 경로를 그대로 쓴다.
   *
   * 다만 **요청 직전 사전 점검처럼 뒤에 요청 가드가 다시 보는 호출처**는 `allowUnresolved`로 통과시킬 수 있다 — DNS가 잠깐 흔들릴 때 보안 오류가 아니라
   * 실제 이동 실패로 보이게 하려는 것이다(2026-09-06, 후속 수집이 `UNSAFE_URL`로 멈춘 사례).
   *
   * ⚠️ **DNS 리바인딩은 여기서 막지 못한다.** 검사 시점과 요청 시점 사이에 이름이 사설 주소로 바뀌는 경우다 — 연결 고정(`resolveSafeCrawlAddresses`, 브라우저는 `@autocast/browser`의 고정 프록시)이 막는다.
   */
  let addresses: readonly { readonly address: string }[];
  try {
    addresses = await lookup(hostname, { all: true });
  } catch {
    if (options.allowUnresolved === true) return;
    throw new Error('Host name could not be resolved');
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
 * {@link assertSafeCrawlUrl}과 같은 검사를 하고, 통과하면 **연결해도 되는 주소를 모두 돌려준다**(IPv4 먼저). 그 주소로만 연결한다 — 검사와 연결 사이에 이름을 다시 풀면 DNS 리바인딩 틈이 생긴다.
 * 하나라도 내부 주소면 통째로 거절한다. 안전하지 않거나 주소를 못 구하면 빈 배열이다.
 */
export const resolveSafeCrawlAddresses = async (
  value: string,
  env: NodeJS.ProcessEnv = process.env,
  resolveHost: (hostname: string) => Promise<{ address: string; family: number }[]> = (hostname) => lookup(hostname, { all: true }),
): Promise<PinnedAddress[]> => {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return [];
    if (url.username || url.password) return [];
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const privateOk = allowsPrivateNetwork(env);
    if (!privateOk && (hostname === 'localhost' || hostname.endsWith('.localhost'))) return [];

    const family = isIP(hostname);
    if (family) return privateOk || !isPrivateAddress(hostname) ? [{ address: hostname, family: family as 4 | 6 }] : [];

    const addresses = await resolveHost(hostname);
    if (!privateOk && addresses.some(({ address }) => isPrivateAddress(address))) return [];
    // IPv6 경로가 없는 기계가 많아 IPv4가 있으면 먼저 쓴다 — 안전 검사는 위에서 모든 주소에 이미 했다.
    return [...addresses.filter((entry) => entry.family === 4), ...addresses.filter((entry) => entry.family !== 4)].map((entry) => ({ address: entry.address, family: entry.family as 4 | 6 }));
  } catch {
    return [];
  }
};

/**
 * {@link resolveSafeCrawlAddresses}의 첫 주소 하나 — 안전하지 않거나 주소를 못 구하면 `undefined`다.
 * 호출자는 요청을 보내지 않는다(robots.txt는 못 받으면 "정한 간격 없음"이다).
 */
export const resolveSafeCrawlAddress = async (
  value: string,
  env: NodeJS.ProcessEnv = process.env,
  resolveHost?: (hostname: string) => Promise<{ address: string; family: number }[]>,
): Promise<PinnedAddress | undefined> => (await resolveSafeCrawlAddresses(value, env, resolveHost))[0];

/** IPv4 점 표기(`a.b.c.d`)가 내부 대역인가. 점 네 칸이 아니면 `false`다. */
const isPrivateIPv4 = (parts: readonly number[]): boolean => {
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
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

/** IPv6 주소를 16비트 8칸으로 푼다(`::` 생략·끝의 점 표기 IPv4 포함). 못 풀면 `undefined`다. */
const parseIPv6 = (text: string): number[] | undefined => {
  let value = text;
  const tail = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (tail) {
    const octets = tail[2].split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => n > 255)) return undefined;
    value = `${tail[1]}${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`;
  }
  const halves = value.split('::');
  if (halves.length > 2) return undefined;
  const toGroups = (part: string): number[] | undefined => {
    if (part === '') return [];
    const groups = part.split(':');
    if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return undefined;
    return groups.map((g) => parseInt(g, 16));
  };
  const head = toGroups(halves[0]);
  const rest = halves.length === 2 ? toGroups(halves[1]) : [];
  if (head === undefined || rest === undefined) return undefined;
  if (halves.length === 1) return head.length === 8 ? head : undefined;
  const fill = 8 - head.length - rest.length;
  return fill < 1 ? undefined : [...head, ...new Array<number>(fill).fill(0), ...rest];
};

const v4Of = (high: number, low: number): number[] => [high >> 8, high & 255, low >> 8, low & 255];

/**
 * 루프백·사설·링크로컬·고유 로컬(ULA)·CGNAT·벤치마크·멀티캐스트·미지정·문서용 주소인가.
 *
 * 🔴 IPv6는 **안에 IPv4를 담는 형식을 모두 꺼내 IPv4 판정에 넣는다** — IPv4 매핑(`::ffff:a.b.c.d`)·IPv4 호환(`::a.b.c.d`)·NAT64(`64:ff9b::/96`)·6to4(`2002::/16`).
 * 하나라도 빠지면 `::7f00:1`처럼 쓴 루프백이 공개 주소로 통과한다. 풀 수 없는 IPv6는 내부로 본다(모르면 막는다).
 */
export const isPrivateAddress = (address: string): boolean => {
  const lower = address.toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower.includes(':')) return isPrivateIPv4(lower.split('.').map(Number));
  const g = parseIPv6(lower);
  if (g === undefined) return true;
  const zeros = (from: number, to: number): boolean => g.slice(from, to).every((x) => x === 0);
  if (zeros(0, 8) || (zeros(0, 7) && g[7] === 1)) return true; // `::`·`::1`
  if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00) return true; // ULA·링크로컬·멀티캐스트
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // 문서용
  if (zeros(0, 5) && g[5] === 0xffff) return isPrivateIPv4(v4Of(g[6], g[7])); // IPv4 매핑
  if (zeros(0, 6)) return isPrivateIPv4(v4Of(g[6], g[7])); // IPv4 호환
  if (g[0] === 0x64 && g[1] === 0xff9b) return g[2] !== 0 || !zeros(2, 6) ? true : isPrivateIPv4(v4Of(g[6], g[7])); // NAT64(`/96` 밖의 지역 사용 대역은 막는다)
  if (g[0] === 0x2002) return isPrivateIPv4(v4Of(g[1], g[2])); // 6to4
  return false;
};
