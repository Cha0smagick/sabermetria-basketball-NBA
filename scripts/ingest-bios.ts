import { closeDb, sql } from '../packages/db.js';
import { fetchJson } from '../packages/ingest/http.js';

const URL =
  'https://raw.githubusercontent.com/swar/nba_api/master/docs/nba_api/stats/endpoints/responses/commonallplayers.json';

interface Set {
  name: string;
  headers: string[];
  rowSet: unknown[][];
}

const doc = await fetchJson(URL, 'manual');
const body = doc.body as { resultSets: Set[] };
const set = Array.isArray(body.resultSets) ? body.resultSets[0] : undefined;
if (!set) throw new Error('respuesta sin resultSets');

const idx = (name: string) => set.headers.indexOf(name);
const iId = idx('PERSON_ID');
const iName = idx('DISPLAY_FIRST_LAST');
const iActive = idx('ROSTERSTATUS');
const iFrom = idx('FROM_YEAR');
const iTo = idx('TO_YEAR');
const iTeam = idx('TEAM_ABBREVIATION');

let updated = 0;
let inserted = 0;

for (const row of set.rowSet) {
  const id = Number(row[iId]);
  const name = String(row[iName] ?? '').trim();
  if (!id || !name) continue;
  const active = Number(row[iActive]) === 1;
  const from = Number(row[iFrom]) || null;
  const to = Number(row[iTo]) || null;
  const team = String(row[iTeam] ?? '').trim() || null;

  const [res] = await sql<{ inserted: boolean }[]>`
    insert into core.players (player_id, full_name, is_active, extra)
    values (${id}, ${name}, ${active}, ${sql.json({ from_year: from, to_year: to, team_abbr: team })})
    on conflict (player_id) do update set
      is_active = excluded.is_active,
      extra = core.players.extra || excluded.extra,
      updated_at = now()
    returning (xmax = 0) as inserted
  `;
  if (res?.inserted) inserted++;
  else updated++;
}

const [n] = await sql<{ players: number; active: number }[]>`
  select count(*)::int as players, (count(*) filter (where is_active))::int as active from core.players
`;
console.log(`bios: ${inserted} nuevos · ${updated} actualizados · total ${n?.players} (${n?.active} activos)`);
console.log(`origen: ${URL}`);
await closeDb();
