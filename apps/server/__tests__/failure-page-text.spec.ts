/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-09
 */
import { describe, expect, it } from '@jest/globals';
import type { NavigationObservation } from '@autocast/web-crawler';
import { classifyFailure, classifyNavigation, ShapeMismatchError } from '../src/failure.js';

const obs = (o: Partial<NavigationObservation>): NavigationObservation => ({
  dataKey: 'k',
  requestedUrl: 'https://shop.example/search?q=a',
  finalUrl: 'https://shop.example/search?q=a',
  statusCode: 200,
  ...o,
});

describe('도달한 화면 글로 까닭 판정', () => {
  it('주소는 그대로인데 「접속이 일시적으로 제한」 안내만 뜨면 blocked', () => {
    const o = obs({ pageText: '쇼핑 서비스 접속이 일시적으로 제한되었습니다. 비정상적인 접근이 감지될 경우 해당 네트워크의 접속을 제한' });
    expect(classifyNavigation([o])).toBe('blocked');
    expect(classifyFailure(new ShapeMismatchError(['행이 0건']), [o])).toBe('blocked');
  });

  it('로그인 화면으로 튕겼어도 화면 글이 접속 제한이면 login_required가 아니라 blocked', () => {
    const o = obs({ finalUrl: 'https://nid.example/nidlogin.login?url=x', pageText: '접근이 차단되었습니다' });
    expect(classifyNavigation([o])).toBe('blocked');
  });

  it('화면 글이 캡차 안내면 captcha', () => {
    expect(classifyNavigation([obs({ pageText: '자동입력 방지 문자를 입력해 주세요' })])).toBe('captcha');
  });

  it('진짜 로그인 화면(안내문 없음)은 여전히 login_required', () => {
    const o = obs({ finalUrl: 'https://nid.example/nidlogin.login?url=x', pageText: '아이디 비밀번호 로그인' });
    expect(classifyNavigation([o])).toBe('login_required');
  });

  it('일반 화면 글은 까닭을 지어내지 않는다', () => {
    expect(classifyNavigation([obs({ pageText: '치약 최저가 상품 목록' })])).toBeUndefined();
  });
});
