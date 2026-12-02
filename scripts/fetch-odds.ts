import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Betplay sirve sus cuotas con la API pública de Kambi (sin clave).
// Ojo: es dato de un operador regulado; uso personal/analítico, no redistribución.

const BASE = 'https://us.offering-api.kambicdn.com/offering/v2018/betplay';
const LIST = `${BASE}/listView/basketball/nba.json?channel_id=1&client_id=200&lang=es_CO&market=CO&useCombined=true&useCombinedLive=true`;

const norm = (s: string) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const teams = JSON.parse(await readFile(join(process.cwd(), 'site', 'data', 'teams.json'), 'utf8')) as {
  id: number;
  abbr: string;
  name: string;
}[];
const abbrByName = new Map<string, string>();
for (const t of teams) {
  abbrByName.set(norm(t.name), t.abbr);
  abbrByName.set(norm(t.abbr), t.abbr);
}
// alias habituales de Kambi
const ALIAS: Record<string, string> = {
  'los angeles clippers': 'LAC',
  'la clippers': 'LAC',
  'new orleans pelicans': 'NOP',
  'golden state warriors': 'GSW',
  'portland trail blazers': 'POR',
};
for (const [k, v] of Object.entries(ALIAS)) abbrByName.set(k, v);

const predictions = JSON.parse(
  await readFile(join(process.cwd(), 'site', 'data', 'predictions.json'), 'utf8'),
) as { id: string; date: string; home: { abbr: string }; away: { abbr: string } }[];

const res = await fetch(LIST, {
  headers: {
    'user-agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    accept: 'application/json',
    referer: 'https://betplay.com.co/',
  },
});
if (!res.ok) throw new Error(`kambi ${res.status}`);
const body = (await res.json()) as {
  events?: Array<{
    event?: { id: number; name: string; start: string; homeName: string; awayName: string };
    betOffers?: Array<{
      criterion?: { label?: string; englishLabel?: string };
      outcomes?: Array<{ label?: string; odds: number; line?: number }>;
    }>;
  }>;
};

const abbrOf = (label: string) => abbrByName.get(norm(label)) ?? null;

const games: Array<Record<string, unknown>> = [];

for (const e of body.events ?? []) {
  const ev = e.event;
  if (!ev) continue;

  const homeAbbr = abbrOf(ev.homeName);
  const awayAbbr = abbrOf(ev.awayName);
  if (!homeAbbr || !awayAbbr) continue;

  const start = new Date(ev.start);
  const match = predictions.find((p) => {
    const sameTeams =
      (p.home.abbr === homeAbbr && p.away.abbr === awayAbbr) ||
      (p.home.abbr === awayAbbr && p.away.abbr === homeAbbr);
    if (!sameTeams) return false;
    return Math.abs(new Date(p.date).getTime() - start.getTime()) < 36 * 3600e3;
  });

  let mlHome: number | null = null;
  let mlAway: number | null = null;
  let spreadHome: number | null = null;
  let spreadHomeOdds: number | null = null;
  let spreadAwayOdds: number | null = null;
  let total: number | null = null;
  let overOdds: number | null = null;
  let underOdds: number | null = null;

  for (const offer of e.betOffers ?? []) {
    const label = `${offer.criterion?.label ?? ''} ${offer.criterion?.englishLabel ?? ''}`;
    const outs = offer.outcomes ?? [];
    if (/ganador|moneyline|winner/i.test(label)) {
      for (const o of outs) {
        const a = abbrOf(o.label ?? '');
        if (a === homeAbbr) mlHome = o.odds / 1000;
        if (a === awayAbbr) mlAway = o.odds / 1000;
      }
    } else if (/handicap|hándicap/i.test(label)) {
      for (const o of outs) {
        const a = abbrOf(o.label ?? '');
        if (a === homeAbbr) {
          spreadHome = (o.line ?? 0) / 1000;
          spreadHomeOdds = o.odds / 1000;
        }
        if (a === awayAbbr) spreadAwayOdds = o.odds / 1000;
      }
    } else if (/total/i.test(label)) {
      for (const o of outs) {
        const l = norm(o.label ?? '');
        if (l.includes('mas') || l.includes('over')) {
          total = (o.line ?? 0) / 1000;
          overOdds = o.odds / 1000;
        }
        if (l.includes('menos') || l.includes('under')) underOdds = o.odds / 1000;
      }
    }
  }

  const implied = (a: number | null, b: number | null) =>
    a && b ? +(1 / a / (1 / a + 1 / b)).toFixed(4) : null;

  games.push({
    kambiId: ev.id,
    gameId: match?.id ?? null,
    start: ev.start,
    homeAbbr,
    awayAbbr,
    mlHome,
    mlAway,
    impliedHome: implied(mlHome, mlAway),
    spreadHome,
    spreadHomeOdds,
    spreadAwayOdds,
    total,
    overOdds,
    underOdds,
  });
}

const out = {
  captured_at: new Date().toISOString(),
  book: 'Betplay',
  source: 'Kambi offering API (betplay)',
  events: body.events?.length ?? 0,
  matched: games.filter((g) => g.gameId).length,
  games,
};

const outPath = join(process.cwd(), 'site', 'data', 'odds.json');
let previous: { games?: unknown } | null = null;
try {
  previous = JSON.parse(await readFile(outPath, 'utf8'));
} catch {
  /* primera vez */
}

if (previous && JSON.stringify(previous.games) === JSON.stringify(games)) {
  console.log('odds.json sin cambios');
} else {
  await writeFile(outPath, `${JSON.stringify(out, null, 2)}\n`);
  console.log(`odds.json: ${games.length} partidos con cuotas · ${out.matched} casados con el calendario`);
}
for (const g of games.filter((x) => x.gameId).slice(0, 4)) {
  console.log(
    ` ${g.awayAbbr}@${g.homeAbbr}  ML ${g.mlAway}/${g.mlHome}  spread ${g.spreadHome}  total ${g.total}`,
  );
}
