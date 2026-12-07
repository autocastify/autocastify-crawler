/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-25
 */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPrivateAddress } from '@autocast/crawler-kit';

/** 이름을 주소 목록으로 푼다 — 테스트가 갈아 끼운다. */
export type HostResolver = (hostname: string) => Promise<string[]>;

const systemResolver: HostResolver = async (hostname) => (await lookup(hostname, { all: true })).map((entry) => entry.address);

/** 브라우저가 네트워크 없이 처리하는 스킴 — 막을 대상이 아니다. */
const LOCAL_SCHEMES = new Set(['data:', 'blob:', 'about:']);

/**
 * 요청 한 건이 공개 주소로 가는가 — 리다이렉트·JS 이동·하위 요청마다 부른다.
 *
 * 🔴 **`pipeline-api`의 `http-guard.ts`와 같은 규칙이다**(루프백·사설·링크로컬·메타데이터·IPv6 내부 주소, `localhost`).
 * 엔진은 앱을 import할 수 없어 작은 사본을 둔다. 규칙을 바꾸면 두 곳을 같이 고친다.
 * 판단이 안 서면 안전하지 않다고 본다 — 이름이 안 풀리면 닿을 곳이 없으므로 통과시킨다(실제 요청이 실패한다).
 */
export async function isPublicTarget(rawUrl: string, resolve: HostResolver = systemResolver): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (LOCAL_SCHEMES.has(url.protocol)) return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  if (isIP(host)) return !isPrivateAddress(host);
  try {
    return !(await resolve(host)).some((address) => isPrivateAddress(address));
  } catch {
    return true;
  }
}
