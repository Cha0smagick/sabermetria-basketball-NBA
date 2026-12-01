export interface GameRow {
  game_id: string;
  season_id: string;
  season_type: 'preseason' | 'regular' | 'ist' | 'playin' | 'playoffs';
  game_date: Date;
  home_team_id: number;
  away_team_id: number;
  home_score: number | null;
  away_score: number | null;
  periods: number | null;
  state: 'scheduled' | 'in_progress' | 'final' | 'postponed' | 'canceled' | 'delayed' | 'suspended' | 'abandoned' | 'unknown';
  venue: string | null;
  attendance: number | null;
}

const SEASON_TYPE: Record<string, GameRow['season_type']> = {
  '001': 'preseason',
  '002': 'regular',
  '003': 'ist',
  '004': 'playoffs',
  '005': 'playin',
};

const STATE: Record<number, GameRow['state']> = {
  1: 'scheduled',
  2: 'in_progress',
  3: 'final',
};

export function seasonFromGameId(gameId: string): string {
  const yy = Number(gameId.slice(3, 5));
  const start = yy >= 90 ? 1900 + yy : 2000 + yy;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function seasonTypeFromGameId(gameId: string): GameRow['season_type'] {
  return SEASON_TYPE[gameId.slice(0, 3)] ?? 'regular';
}

/** "PT36M12.00S" -> 36.2 minutos. Vacío o "PT00M00.00S" -> 0. */
export function parseMinutes(value: unknown): number {
  if (typeof value !== 'string') return 0;
  const m = /^PT(\d+)M([\d.]+)S$/.exec(value.trim());
  if (!m) return 0;
  return Math.round((Number(m[1]) + Number(m[2]) / 60) * 100) / 100;
}

/** "PT11M32.00S" -> segundos restantes en el periodo. */
export function parseClock(value: unknown): number {
  if (typeof value !== 'string') return 0;
  const m = /^PT(\d+)M([\d.]+)S$/.exec(value.trim());
  if (!m) return 0;
  return Math.round((Number(m[1]) * 60 + Number(m[2])) * 100) / 100;
}

export function elapsedAt(period: number, clockSeconds: number): number {
  const periodLen = period <= 4 ? 720 : 300;
  const start = period <= 4 ? (period - 1) * 720 : 2880 + (period - 5) * 300;
  return Math.round((start + (periodLen - clockSeconds)) * 100) / 100;
}

export interface ParsedBox {
  game: GameRow;
  teams: Array<Record<string, number | string | boolean | null>>;
  players: Array<Record<string, number | string | boolean | null>>;
}

interface BoxJson {
  game: {
    gameId: string;
    gameStatus: number;
    gameTimeUTC: string;
    period: number;
    arena?: { arenaName?: string; arenaCity?: string };
    attendance?: number;
    homeTeam: TeamJson;
    awayTeam: TeamJson;
  };
}

interface TeamJson {
  teamId: number;
  score: number;
  statistics: Record<string, number | string>;
  players?: Array<{
    personId: number;
    firstName: string;
    familyName: string;
    name?: string;
    position?: string;
    statistics: Record<string, number | string>;
  }>;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function parseBoxscore(body: unknown): ParsedBox {
  const json = body as BoxJson;
  const g = json?.game;
  if (!g?.gameId) throw new Error('boxscore sin game.gameId');

  const game: GameRow = {
    game_id: g.gameId,
    season_id: seasonFromGameId(g.gameId),
    season_type: seasonTypeFromGameId(g.gameId),
    game_date: new Date(g.gameTimeUTC),
    home_team_id: g.homeTeam.teamId,
    away_team_id: g.awayTeam.teamId,
    home_score: num(g.homeTeam.score),
    away_score: num(g.awayTeam.score),
    periods: g.period ?? null,
    state: STATE[g.gameStatus] ?? 'unknown',
    venue: g.arena?.arenaName ?? null,
    attendance: num(g.attendance),
  };

  const teams: ParsedBox['teams'] = [];
  const players: ParsedBox['players'] = [];

  for (const [side, team] of [
    ['home', g.homeTeam],
    ['away', g.awayTeam],
  ] as const) {
    const s = team.statistics ?? {};
    teams.push({
      game_id: g.gameId,
      team_id: team.teamId,
      is_home: side === 'home',
      minutes: parseMinutes(s.minutes),
      pts: num(s.points),
      fgm: num(s.fieldGoalsMade),
      fga: num(s.fieldGoalsAttempted),
      fg3m: num(s.threePointersMade),
      fg3a: num(s.threePointersAttempted),
      ftm: num(s.freeThrowsMade),
      fta: num(s.freeThrowsAttempted),
      oreb: num(s.reboundsOffensive),
      dreb: num(s.reboundsDefensive),
      reb: num(s.reboundsTotal),
      ast: num(s.assists),
      stl: num(s.steals),
      blk: num(s.blocks),
      tov: num(s.turnovers),
      pf: num(s.foulsPersonal),
      plus_minus: num(s.plusMinus),
    });

    for (const p of team.players ?? []) {
      const ps = p.statistics ?? {};
      players.push({
        game_id: g.gameId,
        player_id: p.personId,
        team_id: team.teamId,
        first_name: p.firstName,
        last_name: p.familyName,
        full_name: p.name ?? `${p.firstName} ${p.familyName}`.trim(),
        position: p.position ?? null,
        started: ps.started === 1 || ps.started === '1',
        minutes: parseMinutes(ps.minutes),
        pts: num(ps.points),
        fgm: num(ps.fieldGoalsMade),
        fga: num(ps.fieldGoalsAttempted),
        fg3m: num(ps.threePointersMade),
        fg3a: num(ps.threePointersAttempted),
        ftm: num(ps.freeThrowsMade),
        fta: num(ps.freeThrowsAttempted),
        oreb: num(ps.reboundsOffensive),
        dreb: num(ps.reboundsDefensive),
        reb: num(ps.reboundsTotal),
        ast: num(ps.assists),
        stl: num(ps.steals),
        blk: num(ps.blocks),
        tov: num(ps.turnovers),
        pf: num(ps.foulsPersonal),
        plus_minus: num(ps.plusMinus),
      });
    }
  }

  return { game, teams, players };
}

export interface ParsedAction {
  seq: number;
  period: number;
  clock: string;
  clock_seconds: number;
  elapsed_seconds: number;
  team_id: number | null;
  player_id: number | null;
  event_type: string;
  event_subtype: string | null;
  shot_result: string | null;
  description: string | null;
  home_score: number | null;
  away_score: number | null;
  score_margin: number | null;
  x: number | null;
  y: number | null;
  shot_zone: string | null;
}

interface PbpJson {
  game: {
    gameId: string;
    actions: Array<{
      actionNumber: number;
      period: number;
      clock: string;
      teamId?: number;
      personId?: number;
      actionType: string;
      subType?: string;
      description?: string;
      shotValue?: number;
      xLegacy?: number;
      yLegacy?: number;
      shotResult?: string;
      scoreHome?: string;
      scoreAway?: string;
    }>;
  };
}

export function parseActions(body: unknown): { gameId: string; actions: ParsedAction[] } {
  const json = body as PbpJson;
  const g = json?.game;
  if (!g?.gameId || !Array.isArray(g.actions)) throw new Error('pbp sin game.actions');
  const seasonId = seasonFromGameId(g.gameId);

  const actions: ParsedAction[] = g.actions.map((a, i) => {
    const clockSeconds = parseClock(a.clock);
    const home = a.scoreHome ? Number(a.scoreHome) : null;
    const away = a.scoreAway ? Number(a.scoreAway) : null;
    return {
      seq: i + 1,
      period: a.period,
      clock: a.clock,
      clock_seconds: clockSeconds,
      elapsed_seconds: elapsedAt(a.period, clockSeconds),
      team_id: a.teamId && a.teamId > 0 ? a.teamId : null,
      player_id: a.personId && a.personId > 0 ? a.personId : null,
      event_type: a.actionType,
      event_subtype: a.subType ?? null,
      shot_result: a.shotResult ?? null,
      description: a.description ?? null,
      home_score: home,
      away_score: away,
      score_margin: home !== null && away !== null ? home - away : null,
      x: num(a.xLegacy),
      y: num(a.yLegacy),
      shot_zone: zoneFrom(a.subType, a.shotValue),
    };
  });

  void seasonId;
  return { gameId: g.gameId, actions };
}

function zoneFrom(subType?: string, shotValue?: number): string | null {
  if (!shotValue) return null;
  const s = (subType ?? '').toLowerCase();
  if (s.includes('layup') || s.includes('dunk') || s.includes('tip')) return 'restricted';
  if (s.includes('hook') || s.includes('floating')) return 'paint';
  if (shotValue === 3) return 'three';
  return 'mid';
}
