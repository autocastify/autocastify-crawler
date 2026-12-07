/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import { currentOutboundUsage, OutboundHostPausedError, getOutboundGate, runWithOutboundUsage, type OutboundGate, type OutboundTicket } from '@autocast/crawler-kit';
import type { RequestGuard } from './browser-port.js';
import { isThirdPartyTrackerUrl } from './third-party-block.js';

/** 인터셉터 선택지. */
export interface InterceptorOptions {
  /** 광고·추적 호스트의 하위 요청을 막는다. 기본 켬. */
  blockThirdParty?: boolean;
  /** 기본 목록에 더할 차단 호스트(`host` 또는 `host/경로`). */
  extraBlockHosts?: readonly string[];
}

/** 인터셉터가 다루는 요청의 최소 모양이다(puppeteer `HTTPRequest`의 부분집합). */
export interface InterceptedRequest {
  url(): string;
  resourceType(): string;
  continue(): Promise<void>;
  abort(reason: 'blockedbyclient'): Promise<void>;
}

/** 관문이 세는 요청 종류 — 문서·XHR·fetch만. 이미지·CSS·글꼴은 세지 않는다. */
const COUNTED_TYPES = new Set(['document', 'xhr', 'fetch']);

/** 바깥 호스트 요청 가드다 — `@autocast/browser`가 띄운 모든 페이지가 같은 관문을 지나게 한다. */
export class OutboundRequestInterceptor {
  private readonly tickets = new WeakMap<InterceptedRequest, OutboundTicket>();
  /** 관문이 막은 가장 최근 오류 — 드라이버는 `ERR_BLOCKED_BY_CLIENT`만 알려 주므로 이동 실패를 이 오류로 바꿔 던진다 */
  private blocked: OutboundHostPausedError | undefined;
  private guard: RequestGuard | undefined;

  /**
   * 페이지를 만들 때의 집계 범위(크롤·녹화 한 건). 🔴 드라이버 이벤트는 페이지를 만든 비동기 흐름 밖에서 불리므로
   * 그때 `currentOutboundUsage()`는 비어 있다 — 만들 때 잡아 두었다가 요청마다 다시 씌운다.
   */
  private readonly scope = currentOutboundUsage();

  constructor(
    private readonly gate: () => OutboundGate = getOutboundGate,
    private readonly options: InterceptorOptions = {},
  ) {}

  /** 막은 제3자 요청 수 — 시험·진단용. */
  blockedThirdParty = 0;

  private begin(url: string, subrequest: boolean): Promise<OutboundTicket | undefined> {
    const scope = this.scope;
    return scope ? runWithOutboundUsage(scope, () => this.gate().begin(url, { subrequest })) : this.gate().begin(url, { subrequest });
  }

  /** 호출자 정책(예: 안전하지 않은 주소 거르기). 관문보다 먼저 묻는다. */
  setGuard(guard: RequestGuard): void {
    this.guard = guard;
  }

  /** 이동 직전에 부른다 — 이전 이동이 남긴 막힘을 지운다. */
  reset(): void {
    this.blocked = undefined;
  }

  /** 이동이 실패했을 때 관문이 막은 것이 원인이면 그 오류를, 아니면 원래 오류를 돌려준다. */
  explain(error: unknown): unknown {
    return this.blocked && String(error instanceof Error ? error.message : error).includes('ERR_BLOCKED_BY_CLIENT') ? this.blocked : error;
  }

  /**
   * `topLevel`은 이 요청이 **최상위 프레임의 문서 이동**인지다 — 제3자 iframe(광고·임베드)의 문서는 서브요청이라 403이 호스트를 멈추지 않는다.
   * 모르면(드라이버가 안 알려 주면) 문서 종류만 보고 판단한다.
   */
  async onRequest(request: InterceptedRequest, topLevel: boolean = request.resourceType() === 'document'): Promise<void> {
    try {
      const url = request.url();
      if (!topLevel && (this.options.blockThirdParty ?? true) && isThirdPartyTrackerUrl(url, this.options.extraBlockHosts)) {
        this.blockedThirdParty += 1;
        return await request.abort('blockedbyclient');
      }
      if (this.guard && !(await this.guard(url, { topLevel }))) return await request.abort('blockedbyclient');
      if (COUNTED_TYPES.has(request.resourceType())) {
        const ticket = await this.begin(url, !topLevel);
        if (ticket) this.tickets.set(request, ticket);
      } else {
        this.gate().check(url);
      }
      await request.continue();
    } catch (error) {
      if (error instanceof OutboundHostPausedError) this.blocked = error;
      await request.abort('blockedbyclient').catch(() => undefined);
    }
  }

  onResponse(request: InterceptedRequest, status: number, headers: Record<string, string>): void {
    this.tickets.get(request)?.finish({ status, challenge: headers['cf-mitigated'] === 'challenge' });
  }

  onFailed(request: InterceptedRequest): void {
    this.tickets.get(request)?.finish({});
  }
}
