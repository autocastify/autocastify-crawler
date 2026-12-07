/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */
import { createHash } from 'node:crypto';

const BIT_COUNT = 64;

/** HTML 태그 순서 3-gram으로 내용 독립적인 64-bit SimHash를 생성한다. */
export function createArticleStructureFingerprint(html: string): string {
  const tags = Array.from(html.matchAll(/<\/?([a-z][a-z0-9-]*)\b/gi), (match) => match[1].toLowerCase());
  const shingles = tags.length < 3 ? tags : tags.slice(0, -2).map((tag, index) => `${tag}>${tags[index + 1]}>${tags[index + 2]}`);
  const vector = Array<number>(BIT_COUNT).fill(0);
  for (const shingle of shingles) {
    const hash = BigInt(`0x${createHash('sha256').update(shingle).digest('hex').slice(0, 16)}`);
    for (let bit = 0; bit < BIT_COUNT; bit += 1) vector[bit] += (hash & (1n << BigInt(bit))) === 0n ? -1 : 1;
  }
  let fingerprint = 0n;
  vector.forEach((value, bit) => { if (value >= 0) fingerprint |= 1n << BigInt(bit); });
  return fingerprint.toString(16).padStart(16, '0');
}

/** 두 64-bit SimHash의 0~1 구조 유사도를 반환한다. */
export function articleStructureSimilarity(left: string | null, right: string | null): number {
  if (!left || !right || !/^[0-9a-f]{16}$/i.test(left) || !/^[0-9a-f]{16}$/i.test(right)) return 0;
  let difference = BigInt(`0x${left}`) ^ BigInt(`0x${right}`);
  let distance = 0;
  while (difference > 0n) {
    distance += Number(difference & 1n);
    difference >>= 1n;
  }
  return 1 - distance / BIT_COUNT;
}
