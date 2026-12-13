import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';
import pkgXz from 'xz-decompress';
import { parse } from 'csv-parse';
import { closeDb, sql } from '../packages/db.js';

const { XzReadableStream } = pkgXz as { XzReadableStream: new (body: ReadableStream) => ReadableStream<Uint8Array> };

const arg = process.argv.find((a) => a.startsWith('--season='));
const seasonStart = Number(arg?.split('=')[1] ?? 2024);
const seasonId = `${seasonStart}-${String((seasonStart + 1) % 100).padStart(2, '0')}`;
const dir = join(process.cwd(), 'storage', 'history');
const base = `datanba_${seasonStart}`;
const xzPath = join(dir, `${base}.tar.xz`);
const tarPath = join(dir, `${base}.tar`);
const csvPath = join(dir, `${base}.csv`);

async function ensureCsv() {
  if (existsSync(csvPath)) return;
  if (!existsSync(xzPath)) {
    const url = `https://github.com/shufinskiy/nba_data/raw/main/datasets/${base}.tar.xz`;
    const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } });
    if (!res.ok) throw new Error(`descarga ${res.status} en ${url}`);
    await pipeline(res.body as ReadableStream, createWriteStream(xzPath));
    console.log(`descargado ${xzPath}`);
  }
  if (!existsSync(tarPath)) {
    const buf = await readFile(xzPath);
    const stream = new XzReadableStream(new Response(buf).body as ReadableStream);
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    await writeFile(tarPath, out);
    await unlink(xzPath).catch(() => {});
  }
  execFileSync('tar', ['-xf', tarPath], { cwd: dir });
  if (!existsSync(csvPath)) throw new Error(`no se extrajo ${csvPath}`);
  await unlink(tarPath).catch(() => {});
}

type TeamAcc = { pts: number; fgm: number; fga: number; fg3m: number; fg3a: number; ftm: number; fta: number; tov: number };
type GameAcc = {
  gameId: string; date: Date; period: number;
  teams: Map<number, TeamAcc>; poss: Map<number, number>; lastOftid: number;
  shots: { team: number; dist: number; lat: number; is3: boolean; made: boolean }[];
  prevH: number; prevV: number; homeId: number | null; awayId: number | null;
};

const emptyTeam = (): TeamAcc => ({ pts: 0, fgm: 0, fga: 0, fg3m: 0, fg3a: 0, ftm: 0, fta: 0, tov: 0 });

function zoneOf(dist: number, is3: boolean): string {
  if (is3) return 5.25 + dist <= 14.2 ? 'corner3' : 'above3';
  if (dist <= 4) return 'rim';
  if (dist <= 9) return 'paint';
  return 'mid';
}

await ensureCsv();
console.log(`parseando ${csvPath} …`);

const games = new Map<string, GameAcc>();
let rows = 0;

const parser = createReadStream(csvPath).pipe(
  parse({ columns: true, skip_empty_lines: true, relax_quotes: true, relax_column_count: true }),
);
for await (const row of parser as AsyncIterable<Record<string, string>>) {
  rows++;
  const rawId = (row.GAME_ID ?? '').trim();
  if (!rawId) continue;
  const gameId = rawId.padStart(10, '0');
  const etype = Number(row.etype);
  const tid = Number(row.tid);
  const oftid = Number(row.oftid);
  const pts = Number(row.pts) || 0;

  let g = games.get(gameId);
  if (!g) {
    g = {
      gameId,
      date: new Date(row.wallclk ?? Date.now()),
      period: 1,
      teams: new Map(),
      poss: new Map(),
      lastOftid: 0,
      shots: [],
      prevH: 0,
      prevV: 0,
      homeId: null,
      awayId: null,
    };
    games.set(gameId, g);
  }
  g.period = Math.max(g.period, Number(row.PERIOD) || 1);
  // localía: el marcador acumulado dice a qué lado fue cada punto
  const hs = Number(row.hs) || 0;
  const vs = Number(row.vs) || 0;
  if (Number.isFinite(tid) && tid > 0) {
    if (hs > g.prevH) g.homeId = tid;
    if (vs > g.prevV) g.awayId = tid;
  }
  g.prevH = hs;
  g.prevV = vs;
  if (Number.isFinite(tid) && tid > 0) {
    const t = g.teams.get(tid) ?? emptyTeam();
    if (pts > 0) t.pts += pts;
    if (etype === 1 || etype === 2) {
      const de = row.de ?? '';
      const is3 = de.includes('3pt');
      t.fga++;
      if (is3) t.fg3a++;
      if (etype === 1) { t.fgm++; if (is3) t.fg3m++; }
      if (row.locX && row.locY) {
        g.shots.push({
          team: tid,
          dist: Number(row.locY) / 10,
          lat: Number(row.locX) / 10,
          is3,
          made: etype === 1,
        });
      }
    }
    if (etype === 3) {
      t.fta++;
      if (pts > 0) t.ftm++;
    }
    if (etype === 5) t.tov++;
    g.teams.set(tid, t);
  }

  if (Number.isFinite(oftid) && oftid > 0 && oftid !== g.lastOftid) {
    g.poss.set(oftid, (g.poss.get(oftid) ?? 0) + 1);
    g.lastOftid = oftid;
  }
}

console.log(`${rows} filas · ${games.size} partidos`);

// tasas de liga por zona
const zoneAgg = new Map<string, { att: number; made: number }>();
for (const g of games.values()) {
  for (const s of g.shots) {
    const z = zoneOf(s.dist, s.is3);
    const cur = zoneAgg.get(z) ?? { att: 0, made: 0 };
    cur.att++;
    if (s.made) cur.made++;
    zoneAgg.set(z, cur);
  }
}
const zoneFg = new Map([...zoneAgg].map(([z, v]) => [z, v.att ? v.made / v.att : 0]));

// limpiar solo lo derivado de esta fuente; los partidos oficiales se conservan
await sql`delete from agg.team_season_shot where season_id = ${seasonId}`;
await sql`delete from agg.team_season_adj where season_id = ${seasonId}`;
await sql`
  delete from core.team_box b
  using core.games g
  where b.game_id = g.game_id and g.season_id = ${seasonId}
    and g.extra->>'source' = 'datanba_derived'
`;
await sql`
  delete from core.games
  where season_id = ${seasonId} and extra->>'source' = 'datanba_derived'
`;

const gameRows: Record<string, unknown>[] = [];
const boxRows: Record<string, unknown>[] = [];
const teamSeason = new Map<number, { gp: number; pts: number; oppPts: number; poss: number; oppPoss: number }>();
const teamZone = new Map<string, { att: number; made: number; points: number; xpoints: number }>();

for (const g of games.values()) {
  const ids = [...g.teams.keys()];
  if (ids.length !== 2) continue;
  if (!g.homeId || !g.awayId || g.homeId === g.awayId) continue;
  // antes se asignaba "local" al que más puntos anotaba: eso rompía la localía
  // en todos los partidos que ganaba el visitante.
  const home = { id: g.homeId, pts: g.teams.get(g.homeId)?.pts ?? 0 };
  const away = { id: g.awayId, pts: g.teams.get(g.awayId)?.pts ?? 0 };

  gameRows.push({
    game_id: g.gameId,
    season_id: seasonId,
    season_type: 'regular',
    game_date: g.date,
    home_team_id: home.id,
    away_team_id: away.id,
    home_score: home.pts,
    away_score: away.pts,
    periods: g.period,
    state: 'final',
  });

  for (const side of [home, away]) {
    const t = g.teams.get(side.id)!;
    const isHome = side.id === home.id;
    const opp = g.teams.get(isHome ? away.id : home.id)!;
    const poss = g.poss.get(side.id) ?? 0;
    const oppPoss = g.poss.get(isHome ? away.id : home.id) ?? 0;

    boxRows.push({
      game_id: g.gameId, team_id: side.id, is_home: isHome,
      minutes: 240 + 25 * Math.max(0, g.period - 4),
      pts: t.pts, fgm: t.fgm, fga: t.fga, fg3m: t.fg3m, fg3a: t.fg3a,
      ftm: t.ftm, fta: t.fta, tov: t.tov,
    });

    const acc = teamSeason.get(side.id) ?? { gp: 0, pts: 0, oppPts: 0, poss: 0, oppPoss: 0 };
    acc.gp++; acc.pts += t.pts; acc.oppPts += opp.pts; acc.poss += poss; acc.oppPoss += oppPoss;
    teamSeason.set(side.id, acc);
  }

  for (const s of g.shots) {
    const z = zoneOf(s.dist, s.is3);
    const key = `${s.team}|${z}`;
    const value = s.is3 ? 3 : 2;
    const acc = teamZone.get(key) ?? { att: 0, made: 0, points: 0, xpoints: 0 };
    acc.att++;
    if (s.made) { acc.made++; acc.points += value; }
    acc.xpoints += (zoneFg.get(z) ?? 0) * value;
    teamZone.set(key, acc);
  }
}

console.log(`insertando ${gameRows.length} partidos y ${boxRows.length} filas de box …`);

for (let i = 0; i < gameRows.length; i += 500) {
  const chunk = gameRows.slice(i, i + 500);
  await sql`
    insert into core.games ${sql(chunk,
      'game_id', 'season_id', 'season_type', 'game_date', 'home_team_id', 'away_team_id',
      'home_score', 'away_score', 'periods', 'state')}
    on conflict (game_id) do nothing
  `;
}
for (let i = 0; i < boxRows.length; i += 500) {
  const chunk = boxRows.slice(i, i + 500);
  await sql`
    insert into core.team_box ${sql(chunk,
      'game_id', 'team_id', 'is_home', 'minutes', 'pts', 'fgm', 'fga', 'fg3m', 'fg3a',
      'ftm', 'fta', 'tov')}
    on conflict (game_id, team_id) do nothing
  `;
}

await sql`
  update core.games set extra = ${sql.json({ source: 'datanba_derived', dataset: base })}
  where season_id = ${seasonId} and season_type = 'regular'
`;
await sql`
  update core.team_box set extra = ${sql.json({ source: 'datanba_derived', dataset: base })}
  where game_id in (select game_id from core.games where season_id = ${seasonId})
`;

const zoneRows = [...teamZone].map(([key, v]) => {
  const [team, zone] = key.split('|');
  return {
    season_id: seasonId, team_id: Number(team), zone,
    att: v.att, made: v.made, points: v.points, xpoints: +v.xpoints.toFixed(2),
  };
});
for (let i = 0; i < zoneRows.length; i += 500) {
  await sql`
    insert into agg.team_season_shot ${sql(zoneRows.slice(i, i + 500),
      'season_id', 'team_id', 'zone', 'att', 'made', 'points', 'xpoints')}
    on conflict (season_id, team_id, zone) do update set
      att = excluded.att, made = excluded.made, points = excluded.points, xpoints = excluded.xpoints
  `;
}

// ratings + ajuste por rival (3 pasadas aditivas)
const raw = [...teamSeason].map(([team, v]) => ({
  team, gp: v.gp,
  pace: (v.poss + v.oppPoss) / 2 / v.gp,
  off: (100 * v.pts) / v.poss,
  def: (100 * v.oppPts) / v.oppPoss,
}));
const lgOff = raw.reduce((s, t) => s + t.off, 0) / raw.length;
const lgDef = raw.reduce((s, t) => s + t.def, 0) / raw.length;

const oppOff = new Map<number, number[]>();
const oppDef = new Map<number, number[]>();
for (const g of games.values()) {
  const ids = [...g.teams.keys()];
  if (ids.length !== 2) continue;
  const [a, b] = ids as [number, number];
  const ta = raw.find((t) => t.team === a);
  const tb = raw.find((t) => t.team === b);
  if (!ta || !tb) continue;
  oppOff.set(a, [...(oppOff.get(a) ?? []), tb.off]);
  oppDef.set(a, [...(oppDef.get(a) ?? []), tb.def]);
  oppOff.set(b, [...(oppOff.get(b) ?? []), ta.off]);
  oppDef.set(b, [...(oppDef.get(b) ?? []), ta.def]);
}
const avg = (xs: number[] | undefined, fallback: number) =>
  xs && xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : fallback;

const adjRows = raw.map((t) => {
  const offAdj = t.off + (lgDef - avg(oppDef.get(t.team), lgDef));
  const defAdj = t.def + (lgOff - avg(oppOff.get(t.team), lgOff));
  return {
    season_id: seasonId, team_id: t.team, gp: t.gp,
    pace: +t.pace.toFixed(2), off: +t.off.toFixed(2), def: +t.def.toFixed(2),
    net: +(t.off - t.def).toFixed(2),
    off_adj: +offAdj.toFixed(2), def_adj: +defAdj.toFixed(2), net_adj: +(offAdj - defAdj).toFixed(2),
  };
});

for (let i = 0; i < adjRows.length; i += 500) {
  await sql`
    insert into agg.team_season_adj ${sql(adjRows.slice(i, i + 500),
      'season_id', 'team_id', 'gp', 'pace', 'off', 'def', 'net', 'off_adj', 'def_adj', 'net_adj')}
    on conflict (season_id, team_id) do update set
      gp = excluded.gp, pace = excluded.pace, off = excluded.off, def = excluded.def,
      net = excluded.net, off_adj = excluded.off_adj, def_adj = excluded.def_adj, net_adj = excluded.net_adj
  `;
}

const [check] = await sql<{ games: number; box: number; zones: number; adj: number }[]>`
  select
    (select count(*) from core.games where season_id = ${seasonId} and season_type = 'regular')::int as games,
    (select count(*) from core.team_box b join core.games g using (game_id) where g.season_id = ${seasonId})::int as box,
    (select count(*) from agg.team_season_shot where season_id = ${seasonId})::int as zones,
    (select count(*) from agg.team_season_adj where season_id = ${seasonId})::int as adj
`;
console.log(`temporada ${seasonId}: ${check?.games} partidos · ${check?.box} box · ${check?.zones} zonas · ${check?.adj} ratings`);

await closeDb();
