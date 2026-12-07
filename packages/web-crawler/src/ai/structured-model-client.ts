/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */

/** 구조화 language model 생성 요청이다 — 구현이 아는 필드만 쓰고 나머지는 무시해도 된다. */
export interface StructuredLanguageModelRequest {
  prompt: string;
  model: string;
  /** 응답이 따를 JSON 스키마. */
  schema: Record<string, unknown>;
  temperature?: number;
}

/**
 * 구조화 language model 생성 포트다. 이 저장소는 인터페이스만 갖고, 구현은 쓰는 쪽이 꽂는다.
 * AI를 쓰는 기능(콘텐츠 분석·값 뽑기·기사 프로필 발견)만 이 구현이 필요하고, 선택자 수집은 없어도 돈다.
 */
export interface StructuredLanguageModelClient {
  generate<T>(request: StructuredLanguageModelRequest): Promise<T>;
}

/** AI 구현이 꽂혀 있지 않은데 AI 기능을 부를 때 던진다. */
export class AiClientNotConfiguredError extends Error {
  constructor() {
    super('AI 구현 없음 — 이 기능은 aiClient(StructuredLanguageModelClient)를 꽂아야 돈다');
    this.name = 'AiClientNotConfiguredError';
  }
}

/** `aiClient`가 있으면 그대로, 없으면 {@link AiClientNotConfiguredError}를 던진다. */
export function requireAiClient(client: StructuredLanguageModelClient | undefined): StructuredLanguageModelClient {
  if (client === undefined) throw new AiClientNotConfiguredError();
  return client;
}
