/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */

import type { MacroExecutionResult } from '@autocast/browser';
import type { AccessPlan } from './access-plan.js';

/**
 * 접근 계층이 만들어 낸 페이지 스냅샷. **분석기의 유일한 입력**이다.
 *
 * 🔴 여기서 브라우저 드라이버가 차단된다 — 분석기는 Puppeteer로 떴는지 Playwright로 떴는지
 * 알지 못한다. 그래야 드라이버 교체·병행이 엔진을 건드리지 않는다.
 *
 * 🔴 측정은 라이브 페이지가 아니라 **저장된 스냅샷**으로 한다. 라이브로 재면 엔진이 좋아진
 * 건지 사이트가 바뀐 건지 갈리지 않는다.
 */
export interface PageSnapshot {
  readonly id: string;
  /** 요청한 주소 */
  readonly requestedUrl: string;
  /**
   * 리다이렉트를 모두 따라간 뒤의 주소.
   *
   * 🔴 이것이 없으면 대기열·차단 페이지를 목표 페이지로 착각한다 — 현행 분석 API가 대기열을
   * 분석해 201을 반환하던 결함의 원인이다.
   */
  readonly finalUrl: string;
  readonly statusCode: number;
  readonly redirectChain: readonly string[];
  /** 렌더가 끝난 시점의 DOM */
  readonly html: string;
  /** 저장된 스크린샷 파일 경로. 캡처하지 않았으면 비운다. */
  readonly screenshotPath?: string;
  /**
   * 이 스냅샷을 뜰 때 쓴 접근 계획.
   *
   * 🔴 **안 찍으면 결과가 달라졌을 때 계획이 달라서인지 사이트가 바뀌어서인지 갈리지 않는다.**
   * 추출 계획 다이제스트를 결과에 찍는 것과 같은 이유다. 이 필드가 생기기 전에 뜬 스냅샷이
   * 있어 선택 항목이다 — 비어 있으면 "그때의 기본값"이라는 뜻이다.
   */
  readonly accessPlan?: AccessPlan;
  /**
   * 상태 전환 스텝이 실제로 어떻게 끝났는지.
   *
   * 🔴 **스텝이 조용히 건너뛰어졌는지(`SKIPPED`) 실패했는지(`FAILED`)를 남긴다.** 안 남기면
   * 스냅샷이 왜 반쪽인지 알 수 없다 — 오토스크롤이 막혔는데 성공으로 보이는 것이 정확히 이
   * 도메인의 최대 실패 모드다.
   */
  readonly accessSteps?: readonly MacroExecutionResult[];
  readonly capturedAt: string;
}
