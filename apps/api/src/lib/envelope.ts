export type Coverage = 'full' | 'partial' | 'missing';

export interface Pagination {
  next_cursor: string | null;
  per_page: number;
  has_more: boolean;
}

export interface Meta {
  metrics_version: string;
  computed_at: string;
  coverage: Coverage;
  missing?: string[];
  sources?: string[];
  request_id?: string;
  [k: string]: unknown;
}

export interface Envelope<T> {
  data: T;
  pagination?: Pagination;
  meta: Meta;
}

export const METRICS_VERSION = '0.1.0-m0';

/** Hora de arranque: `computed_at` debe ser estable para que el ETag sirva. */
const BOOT_AT = new Date().toISOString();

export function ok<T>(data: T, meta: Partial<Meta> = {}, pagination?: Pagination): Envelope<T> {
  return {
    data,
    ...(pagination ? { pagination } : {}),
    meta: {
      metrics_version: METRICS_VERSION,
      computed_at: BOOT_AT,
      coverage: 'full',
      ...meta,
    },
  };
}

export function encodeCursor(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): string {
  return Buffer.from(cursor, 'base64url').toString('utf8');
}
