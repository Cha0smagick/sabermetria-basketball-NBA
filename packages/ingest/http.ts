import { createHash } from 'node:crypto';
import { sql } from '../db.js';

const BROWSER_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'application/json, text/plain, */*',
  'accept-language': 'en-US,en;q=0.9',
  referer: 'https://www.nba.com/',
  origin: 'https://www.nba.com',
  'sec-fetch-site': 'same-site',
  'sec-fetch-mode': 'cors',
  'sec-fetch-dest': 'empty',
};

export interface FetchedDoc {
  docId: number | null;
  url: string;
  status: number;
  sha256: string;
  body: unknown;
}

/**
 * Descarga y archiva el crudo en ops.source_docs antes de transformar.
 * Si el hash ya existe para esa URL, no inserta una fila nueva.
 */
export async function fetchJson(url: string, source: 'cdn_nba' | 'stats_nba' | 'bref' | 'espn_sdv' | 'manual', attempt = 0): Promise<FetchedDoc> {
  const res = await fetch(url, { headers: BROWSER_HEADERS });
  const text = await res.text();
  const sha256 = createHash('sha256').update(text).digest('hex');

  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = { _raw: text.slice(0, 2000), _parse_error: true };
  }

  if (!res.ok) {
    if ((res.status === 403 || res.status === 429) && attempt < 2) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      return fetchJson(url, source, attempt + 1);
    }
    throw new Error(`HTTP ${res.status} en ${url}`);
  }

  const [row] = await sql<{ id: number }[]>`
    insert into ops.source_docs (source, url, http_status, sha256, body)
    values (${source}, ${url}, ${res.status}, ${sha256}, ${sql.json(body as never)})
    on conflict (source, url, sha256) do update set fetched_at = now()
    returning id
  `;

  return { docId: row?.id ?? null, url, status: res.status, sha256, body };
}
