/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { DocumentTable } from '../types/document.type.js';

function toString(value: unknown, contentType: string): string {
  if (value === null || value === undefined) {
    return 'null';
  }

  switch (contentType.toUpperCase()) {
    case 'NUMBER':
      return String(value);
    case 'BOOLEAN':
      return value ? 'true' : 'false';
    default:
      return String(value);
  }
}

function isRawBodyField(header: { name: string; key: string }): boolean {
  return header.key === 'content';
}

/** markdownKvFormatter 공개 기능을 제공한다. */
export function markdownKvFormatter(documentTable: DocumentTable): string {
  if (!documentTable || !documentTable.data || documentTable.data.length === 0) {
    throw new Error('Invalid document table');
  }

  const lines: string[] = [];

  documentTable.data.forEach((row, index) => {
    lines.push(`## row ${index + 1}`);

    documentTable.headers.forEach((header) => {
      const value = row[header.key];

      if (isRawBodyField(header)) {
        const raw = toString(value, header.contentType);
        lines.push(`- ${header.name}:`);
        lines.push('<<<');
        lines.push(raw);
        lines.push('>>>');
        return;
      }

      const formattedValue = toString(value, header.contentType);
      lines.push(`- ${header.name}: ${formattedValue}`);
    });

    lines.push('');
  });

  return lines.join('\n');
}
