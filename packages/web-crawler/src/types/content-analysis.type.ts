/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */
import type { ContentType } from './constant.type.js';

/** AI가 식별한 실제 콘텐츠 영역 후보다. */
export interface ContentAreaCandidate {
  selector: string;
  confidence: number;
}

/** 실제 DOM에서 검증된 메타데이터 필드 후보다. */
export interface PageContentFieldCandidate {
  dataKey: string;
  selector: string;
  contentType: ContentType;
  confidence: number;
  matchCount: number;
  sampleValues: string[];
  warnings: string[];
}

/** 임의 웹페이지 한 건의 AI 콘텐츠 분석 결과다. */
export interface PageContentAnalysisResult {
  url: string;
  finalUrl: string;
  pageType: string;
  pageTypeConfidence: number;
  contentArea: ContentAreaCandidate;
  fields: PageContentFieldCandidate[];
  model: string;
  promptVersion: string;
  analyzedAt: string;
}
