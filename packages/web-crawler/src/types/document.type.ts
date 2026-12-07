/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
export interface DocumentTableHeader {
  name: string;
  key: string;
  contentType: string;
}

/** DocumentTable 공개 계약을 정의한다. */
export interface DocumentTable {
  headers: DocumentTableHeader[];
  data: Record<string, unknown>[];
}

/** TableRecordHeader 공개 계약을 정의한다. */
export interface TableRecordHeader {
  name: string;
  key: string;
  contentType: string;
}

/** TableRecord 공개 계약을 정의한다. */
export interface TableRecord {
  title: string;
  url: string;
  headers: TableRecordHeader[];
  rows: Record<string, unknown>[];
}
