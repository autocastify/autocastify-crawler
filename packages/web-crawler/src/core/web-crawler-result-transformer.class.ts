/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { DocumentTable, DocumentTableHeader } from '../types/document.type.js';
import { ExtractionResult } from '../types/web-crawler.type.js';

/** WebCrawlerResultTransformer 공개 계약을 정의한다. */
export interface WebCrawlerResultTransformer {
  process(extractions: ExtractionResult[][]): DocumentTable | null;
}

/** DefaultWebCrawlerResultTransformer 구현을 제공한다. */
export class DefaultWebCrawlerResultTransformer implements WebCrawlerResultTransformer {
  constructor(private readonly columnLabelSource: 'key' | 'name' = 'key') {}

  private createTableHeaders(column: ExtractionResult[]): DocumentTableHeader[] {
    if (!column || column.length === 0) return [];
    return column.map((item) => ({
      name: this.columnLabelSource === 'key' ? item.dataKey : item.dataName,
      key: item.dataKey,
      contentType: item.contentType,
    }));
  }

  private convertValue(value: string, type: string): unknown {
    switch (type) {
      case 'NUMBER':
        return Number(value);
      case 'BOOLEAN':
        return value.toLowerCase() === 'true';
      case 'STRING':
      default:
        return String(value);
    }
  }

  process(extractions: ExtractionResult[][]): DocumentTable | null {
    if (!extractions || extractions.length === 0) {
      return null;
    }

    const headers = this.createTableHeaders(extractions[0]);

    const newData = extractions.map((extraction) => {
      const row: Record<string, unknown> = {};
      if (!extraction || extraction.length === 0) return row;

      extraction.forEach((item) => {
        row[item.dataKey] = item.dataValue ? this.convertValue(item.dataValue, item.dataType) : null;
        // todo use postProcessing
      });
      return row;
    });

    return {
      headers,
      data: newData,
    };
  }
}
