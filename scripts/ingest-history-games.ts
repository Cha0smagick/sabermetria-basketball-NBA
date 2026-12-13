// Carga en core.games los partidos históricos ya normalizados en storage/history.
// No toca box ni tiros: solo resultado, fecha y localía, que es lo que necesita el Elo.
// Uso: npx tsx scripts/ingest-history-games.ts
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { closeDb, sql } from '../packages/db.js';

interface HGame {
  id: string;
  date: string;
  home: { id: number; abbr: string; score: number };
  away: { id: number; abbr: string; score: number };
}

const seasons: { seasonId: string; file: string; source: string }[] = [
  { seasonId: '2024-25', file: 'games-2024.json', source: 'datanba_derived' },
  { seasonId: '2025-26', file: 'games-2025.json', source: 'cdnnba_derived' },
];

let total = 0;
for (const { seasonId, file, source } of seasons) {
  const path = join(process.cwd(), 'storage', 'history', file);
  if (!existsSync(path)) {
    console.log(`sin ${file}: se omite ${seasonId}`);
    continue;
  }
  const games = JSON.parse(await readFile(path, 'utf8')) as HGame[];
  const rows = games.map((g) => ({
    game_id: String(g.id).padStart(10, '0'),
    season_id: seasonId,
    season_type: 'regular',
    game_date: new Date(g.date),
    home_team_id: g.home.id,
    away_team_id: g.away.id,
    home_score: g.home.score,
    away_score: g.away.score,
    periods: 4,
    state: 'final',
  }));

  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    await sql`
      insert into core.games ${sql(chunk,
        'game_id', 'season_id', 'season_type', 'game_date', 'home_team_id', 'away_team_id',
        'home_score', 'away_score', 'periods', 'state')}
      on conflict (game_id) do update set
        season_id = excluded.season_id,
        game_date = excluded.game_date,
        home_team_id = excluded.home_team_id,
        away_team_id = excluded.away_team_id,
        home_score = excluded.home_score,
        away_score = excluded.away_score,
        state = excluded.state,
        updated_at = now()
    `;
  }

  await sql`
    update core.games set extra = extra || ${sql.json({ source, dataset: file })}
    where season_id = ${seasonId} and season_type = 'regular'
  `;
  console.log(`${seasonId}: ${rows.length} partidos cargados`);
  total += rows.length;
}

console.log(`total: ${total} partidos`);
await closeDb();
