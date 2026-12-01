import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SCOREBOARD = 'https://cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json';

interface SchedTeam { teamId: number; score: number; }
interface SchedGame {
  gameId: string;
  gameStatus: number;
  gameClock: string;
  period: number;
  homeTeam: SchedTeam;
  awayTeam: SchedTeam;
}

function clockSeconds(v: string): number {
  const m = /^PT(\d+)M([\d.]+)S$/.exec(v ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

function inGameP(pregameMargin: number, home: number, away: number, period: number, clock: number): number {
  const periodLen = period <= 4 ? 720 : 300;
  const elapsed =
    period <= 4 ? (period - 1) * 720 + (720 - clock) : 2880 + (period - 5) * 300 + (300 - clock);
  const total = 2880 + Math.max(0, period - 4) * 300;
  const remaining = Math.max(1, total - elapsed);
  const share = remaining / total;
  const mu = pregameMargin * share;
  const sigma = 12.2 * Math.sqrt(Math.max(0.01, share));
  const z = (home - away + mu) / sigma;
  return +Math.min(0.99, Math.max(0.01, 1 / (1 + Math.exp(-1.702 * z)))).toFixed(3);
}

const res = await fetch(SCOREBOARD, {
  headers: { 'user-agent': UA, accept: 'application/json', referer: 'https://www.nba.com/' },
});
if (!res.ok) throw new Error(`scoreboard ${res.status}`);
const body = (await res.json()) as { scoreboard: { games: SchedGame[] } };

// margen previo: primero el snapshot estático, si no, lo aproximamos 0
let pregame = new Map<string, number>();
try {
  const raw = await readFile(join(process.cwd(), 'site', 'data', 'live.json'), 'utf8');
  const prev = JSON.parse(raw) as { id: string; margin: number }[];
  pregame = new Map(prev.map((p) => [p.id, p.margin]));
} catch {
  /* sin snapshot previo */
}

const games = [];
for (const g of body.scoreboard.games) {
  // El scoreboard llega cacheado varios minutos en algunos edge; el boxscore va al día.
  let status = g.gameStatus;
  let period = g.period;
  let clockRaw = g.gameClock;
  let homeScore = g.homeTeam.score;
  let awayScore = g.awayTeam.score;
  try {
    const boxRes = await fetch(`https://cdn.nba.com/static/json/liveData/boxscore/boxscore_${g.gameId}.json`, {
      headers: { 'user-agent': UA, accept: 'application/json', referer: 'https://www.nba.com/' },
    });
    if (boxRes.ok) {
      const box = (await boxRes.json()) as {
        game?: { gameStatus?: number; period?: number; gameClock?: string; homeTeam?: { score?: number }; awayTeam?: { score?: number } };
      };
      const bg = box.game;
      if (bg) {
        status = bg.gameStatus ?? status;
        period = bg.period ?? period;
        clockRaw = bg.gameClock ?? clockRaw;
        homeScore = bg.homeTeam?.score ?? homeScore;
        awayScore = bg.awayTeam?.score ?? awayScore;
      }
    }
  } catch {
    /* si falla el boxscore, se usa el scoreboard */
  }

  const clock = clockSeconds(clockRaw);
  const margin = pregame.get(g.gameId) ?? 0;
  const live = status === 2;
  games.push({
    id: g.gameId,
    state: status === 3 ? 'final' : live ? 'in_progress' : 'scheduled',
    period,
    clock: clockRaw,
    clockSeconds: clock,
    homeScore,
    awayScore,
    marginPregame: margin,
    pLive: live ? inGameP(margin, homeScore, awayScore, period, clock) : null,
  });
}

const out = {
  generated_at: new Date().toISOString(),
  source: 'cdn.nba.com',
  games,
};

const outPath = join(process.cwd(), 'site', 'data', 'live-live.json');
let previous: { generated_at?: string; games?: unknown } | null = null;
try {
  previous = JSON.parse(await readFile(outPath, 'utf8'));
} catch {
  /* primera vez */
}

// Sin cambios reales no se escribe: evita un commit cada 10 minutos.
if (previous && JSON.stringify(previous.games) === JSON.stringify(games)) {
  console.log('live-live.json sin cambios');
} else {
  await writeFile(outPath, `${JSON.stringify(out)}\n`, 'utf8');
  const running = games.filter((g) => g.state === 'in_progress').length;
  console.log(`live-live.json: ${games.length} partidos · ${running} en curso · ${out.generated_at}`);
}
