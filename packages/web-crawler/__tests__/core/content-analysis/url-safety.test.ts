/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */
import { describe, expect, it } from '@jest/globals';
import { assertSafeCrawlUrl, isSafeCrawlUrl } from '../../../src/core/content-analysis/url-safety.js';

describe('assertSafeCrawlUrl', () => {
  it('http·https 외 프로토콜을 거부한다', async () => {
    await expect(assertSafeCrawlUrl('ftp://example.com')).rejects.toThrow('Only HTTP and HTTPS URLs are allowed');
  });

  it('URL에 인증정보가 있으면 거부한다', async () => {
    await expect(assertSafeCrawlUrl('https://user:pass@example.com')).rejects.toThrow(
      'URL credentials are not allowed',
    );
  });

  it('localhost와 하위 도메인을 거부한다', async () => {
    await expect(assertSafeCrawlUrl('http://localhost/')).rejects.toThrow('Local URLs are not allowed');
    await expect(assertSafeCrawlUrl('http://foo.localhost/')).rejects.toThrow('Local URLs are not allowed');
  });

  it.each([
    ['127.0.0.1', 'loopback'],
    ['10.1.2.3', 'private class A'],
    ['172.16.0.1', 'private class B'],
    ['192.168.1.1', 'private class C'],
    ['169.254.1.1', 'link-local'],
  ])('사설·loopback·link-local IPv4 리터럴(%s, %s)을 거부한다', async (address) => {
    await expect(assertSafeCrawlUrl(`http://${address}/`)).rejects.toThrow('Private network URLs are not allowed');
  });

  it('공인 IP 리터럴은 통과한다', async () => {
    await expect(assertSafeCrawlUrl('http://8.8.8.8/')).resolves.toBeUndefined();
  });
});

describe('isSafeCrawlUrl', () => {
  it('안전하지 않은 URL은 예외 대신 false를 반환한다', async () => {
    await expect(isSafeCrawlUrl('http://127.0.0.1/')).resolves.toBe(false);
    await expect(isSafeCrawlUrl('ftp://example.com')).resolves.toBe(false);
  });

  it('안전한 URL은 true를 반환한다', async () => {
    await expect(isSafeCrawlUrl('http://8.8.8.8/')).resolves.toBe(true);
  });
});
