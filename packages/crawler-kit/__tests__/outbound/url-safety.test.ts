/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-07
 */
import { assertSafeCrawlUrl, isSafeCrawlUrl, isPrivateAddress } from '../../src/outbound/url-safety.js';

describe('isPrivateAddress', () => {
  it.each(['127.0.0.1', '10.0.0.1', '172.16.5.5', '172.31.255.255', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '198.18.0.1', '::1', '::', 'fd00::1', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::FFFF:A00:1', '::7f00:1', '::127.0.0.1', '64:ff9b::7f00:1', '64:ff9b::10.0.0.1', '2002:7f00:1::', '2002:a00:1::1', 'ff02::1', '2001:db8::1'])('%s 는 내부 주소다', (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(['93.184.216.34', '8.8.8.8', '172.32.0.1', '100.63.0.1', '2606:4700::1111', '::ffff:5db8:d822', '64:ff9b::5db8:d822', '2002:5db8:d822::1'])('%s 는 공개 주소다', (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });
});

describe('assertSafeCrawlUrl — IPv6 리터럴', () => {
  it.each(['http://[::1]/', 'http://[fd00::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[fe80::1]/'])('%s 는 거부한다', async (url) => {
    await expect(assertSafeCrawlUrl(url, {})).rejects.toThrow('Private network URLs are not allowed');
  });

  it('공개 IPv6 리터럴은 허용한다', async () => {
    await expect(assertSafeCrawlUrl('http://[2606:4700::1111]/', {})).resolves.toBeUndefined();
  });
});

describe('이름 풀이 실패', () => {
  const unresolvable = 'http://no-such-host.invalid/';

  it('가드(isSafeCrawlUrl)와 기본 검사는 막는다', async () => {
    await expect(assertSafeCrawlUrl(unresolvable, {})).rejects.toThrow('could not be resolved');
    expect(await isSafeCrawlUrl(unresolvable, {})).toBe(false);
  });

  it('사전 점검용 allowUnresolved는 통과시킨다', async () => {
    await expect(assertSafeCrawlUrl(unresolvable, {}, { allowUnresolved: true })).resolves.toBeUndefined();
  });
});
