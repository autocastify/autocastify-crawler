/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { ExtractionResult } from '../types/web-crawler.type.js';

/** PaginationPageNumbersProcessor 공개 계약을 정의한다. */
export interface PaginationPageNumbersProcessor {
  create(extractions: ExtractionResult[][]): number[];
}

/** DefaultPaginationPageNumbersProcessor 구현을 제공한다. */
export class DefaultPaginationPageNumbersProcessor implements PaginationPageNumbersProcessor {
  private readonly operationPattern = /^([+-])(\d+)$/;

  create(extractions: ExtractionResult[][]): number[] {
    if (extractions.length === 0 || !extractions[0]) {
      return [];
    }

    return extractions[0].reduce<number[]>((accumulator, extraction) => {
      const processedValue = extraction.dataValue?.trim() ?? '';

      const operationMatch = processedValue.match(this.operationPattern);

      if (operationMatch) {
        const previousNumber = accumulator[accumulator.length - 1];
        const processedNumber = this.processOperation(operationMatch, previousNumber);
        accumulator.push(processedNumber);
      } else {
        const numberValue = Number(processedValue);
        if (!isNaN(numberValue)) {
          accumulator.push(numberValue);
        }
      }

      return accumulator;
    }, []);
  }

  private processOperation(operationMatch: RegExpMatchArray, previousNumber: number): number {
    const [, operator, numberStr] = operationMatch;
    const operationValue = parseInt(numberStr, 10);

    return operator === '+' ? previousNumber + operationValue : previousNumber - operationValue;
  }
}
