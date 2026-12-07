/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { load } from 'cheerio';
import { judgePageState } from '../src/strategies/page-state.js';
import type { PageSnapshot } from '../src/engine/snapshot.js';

const FILLER = '기사 본문을 충분히 채워 껍데기 판정을 피한다. '.repeat(30);

function snapshotOf(options: { readonly requested: string; readonly final: string; readonly html: string }): PageSnapshot {
  return {
    id: 'login-wall',
    requestedUrl: options.requested,
    finalUrl: options.final,
    statusCode: 200,
    redirectChain: [],
    html: options.html,
    capturedAt: '2026-09-06T00:00:00.000Z',
  };
}

const pageHtml = (title: string, extra = '') =>
  `<html><head><title>${title}</title></head><body>${extra}<div>${FILLER}</div></body></html>`;

function judge(options: { requested: string; final: string; html: string }) {
  return judgePageState(load(options.html), snapshotOf(options));
}

describe('로그인 벽 판정 — 프로필 세션 만료를 조용히 넘기지 않는다', () => {
  it.each([
    ['로그인 경로', 'https://board.test/login'],
    ['네이버식 점 표기', 'https://nid.test/nidlogin.login'],
    ['SSO', 'https://sso.test/sso'],
    ['하위 경로', 'https://board.test/member/login/'],
  ])('🔴 %s로 보내지면 목표 페이지가 아니다', (_label, final) => {
    const verdict = judge({ requested: 'https://board.test/notice/123', final, html: pageHtml('로그인') });

    expect(verdict.verdict).toBe('OFF_TARGET');
    expect(verdict.reason).toContain('세션이 만료됐을 수 있다');
  });

  it('⚠️ `/author/...`처럼 auth로 시작하는 기사 경로는 걸리지 않는다', () => {
    const verdict = judge({
      requested: 'https://news.test/author/kim',
      final: 'https://news.test/author/kim/1',
      html: pageHtml('기자 페이지'),
    });

    expect(verdict.verdict).toBe('ON_TARGET');
  });

  it('요청한 곳이 원래 로그인 페이지면 벽으로 보지 않는다', () => {
    const verdict = judge({
      requested: 'https://board.test/login',
      final: 'https://board.test/login',
      html: pageHtml('로그인'),
    });

    expect(verdict.verdict).toBe('ON_TARGET');
  });

  it('주소가 그대로여도 제목과 비밀번호 칸이 함께 있으면 로그인 벽이다', () => {
    const verdict = judge({
      requested: 'https://board.test/notice',
      final: 'https://board.test/notice',
      html: pageHtml('로그인이 필요합니다', '<form><input type="password" name="pw"></form>'),
    });

    expect(verdict.verdict).toBe('OFF_TARGET');
    expect(verdict.reason).toContain('로그인 벽');
  });

  it('🔴 비밀번호 칸만으로는 벽으로 보지 않는다 — 포털은 머리글에 로그인 상자를 늘 달고 있다', () => {
    const verdict = judge({
      requested: 'https://portal.test/news',
      final: 'https://portal.test/news',
      html: pageHtml('오늘의 뉴스', '<form><input type="password" name="pw"></form>'),
    });

    expect(verdict.verdict).toBe('ON_TARGET');
  });
});

describe('캡차 판정 — 접근 계획으로 못 뚫는다는 것을 말한다', () => {
  /** 네이버 쇼핑 실측 구조 — 405에 비표준 `<head title="captcha">`와 챌린지 스크립트를 싣는다. */
  const captchaHtml =
    '<html><head title="captcha"><script src="https://ncpt.naver.com/v1/wcpt/m/challenge/wtm_captcha_v2.js"></script>' +
    '</head><body><div id="app"></div></body></html>';

  it('🔴 405에 캡차가 실려 오면 상태 코드만 말하지 않는다', () => {
    const verdict = judgePageState(load(captchaHtml), {
      ...snapshotOf({ requested: 'https://shop.test/search?q=x', final: 'https://shop.test/search?q=x', html: captchaHtml }),
      statusCode: 405,
    });

    expect(verdict.verdict).toBe('OFF_TARGET');
    expect(verdict.reason).toContain('405');
    expect(verdict.reason).toContain('캡차');
    // 헛수고를 막는 것이 이 문구의 목적이다.
    expect(verdict.reason).toContain('접근 계획으로는 뚫리지 않는다');
  });

  it('🔴 상태가 200이어도 캡차면 "껍데기"로 뭉개지 않는다', () => {
    const verdict = judgePageState(load(captchaHtml), {
      ...snapshotOf({ requested: 'https://shop.test/search?q=x', final: 'https://shop.test/search?q=x', html: captchaHtml }),
      statusCode: 200,
    });

    expect(verdict.verdict).toBe('OFF_TARGET');
    expect(verdict.reason).toContain('캡차');
    expect(verdict.reason).not.toContain('껍데기');
  });

  it('🔴 제목에 "캡차"라는 낱말이 있는 멀쩡한 글은 걸리지 않는다', () => {
    const article = `<html><head><title>캡차 우회는 왜 어려운가</title></head><body><div>${FILLER}</div></body></html>`;
    const verdict = judgePageState(load(article), {
      ...snapshotOf({ requested: 'https://news.test/a', final: 'https://news.test/a', html: article }),
      statusCode: 200,
    });

    // 한국어 `캡차`를 패턴에 넣지 않은 이유가 이것이다 — 넣으면 캡차를 다룬 기사가 통째로
    // 차단 판정을 받는다. 챌린지 페이지는 `captcha`라는 **영문 식별자**로 스스로를 선언한다.
    expect(verdict.verdict).toBe('ON_TARGET');
  });
});
