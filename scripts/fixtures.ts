import { closeDb, sql } from '../packages/db.js';
import { fetchJson } from '../packages/ingest/http.js';
import { parseActions, parseBoxscore } from '../packages/ingest/cdn-nba.js';

const DEFAULT_IDS = ['0022400001', '0022300001', '0022200001'];
const args = process.argv.slice(2).filter((a) => /^\d{10}$/.test(a));
const targets = args.length ? args : DEFAULT_IDS;

let failures = 0;

for (const gameId of targets) {
  const boxUrl = `https://cdn.nba.com/static/json/liveData/boxscore/boxscore_${gameId}.json`;
  const pbpUrl = `https://cdn.nba.com/static/json/liveData/playbyplay/playbyplay_${gameId}.json`;
  try {
    const box = await fetchJson(boxUrl, 'cdn_nba');
    const pbp = await fetchJson(pbpUrl, 'cdn_nba');
    const parsed = parseBoxscore(box.body);
    const { actions } = parseActions(pbp.body);

    await sql.begin(async (tx) => {
      const g = parsed.game;
      await tx`
        insert into core.games
          (game_id, season_id, season_type, game_date, home_team_id, away_team_id,
           home_score, away_score, periods, state, venue, attendance, extra, source_doc_id)
        values
          (${g.game_id}, ${g.season_id}, ${g.season_type}, ${g.game_date}, ${g.home_team_id},
           ${g.away_team_id}, ${g.home_score}, ${g.away_score}, ${g.periods}, ${g.state},
           ${g.venue}, ${g.attendance},
           ${tx.json({ box_doc_id: box.docId, pbp_doc_id: pbp.docId, source: 'cdn_nba' })},
           ${box.docId})
        on conflict (game_id) do update set
          home_score = excluded.home_score,
          away_score = excluded.away_score,
          periods = excluded.periods,
          state = excluded.state,
          venue = excluded.venue,
          attendance = excluded.attendance,
          extra = excluded.extra,
          source_doc_id = excluded.source_doc_id,
          updated_at = now()
      `;

      for (const p of parsed.players) {
        await tx`
          insert into core.players (player_id, first_name, last_name, full_name, position, is_active)
          values (${p.player_id as number}, ${p.first_name as string}, ${p.last_name as string},
                  ${p.full_name as string}, ${p.position as string | null}, true)
          on conflict (player_id) do update set
            first_name = excluded.first_name,
            last_name  = excluded.last_name,
            full_name  = excluded.full_name,
            position   = coalesce(excluded.position, core.players.position),
            is_active  = true,
            updated_at = now()
        `;
      }

      for (const t of parsed.teams) {
        await tx`
          insert into core.team_box
            (game_id, team_id, is_home, minutes, pts, fgm, fga, fg3m, fg3a, ftm, fta,
             oreb, dreb, reb, ast, stl, blk, tov, pf, plus_minus)
          values
            (${t.game_id as string}, ${t.team_id as number}, ${t.is_home as boolean},
             ${t.minutes as number}, ${t.pts as number}, ${t.fgm as number}, ${t.fga as number},
             ${t.fg3m as number}, ${t.fg3a as number}, ${t.ftm as number}, ${t.fta as number},
             ${t.oreb as number}, ${t.dreb as number}, ${t.reb as number}, ${t.ast as number},
             ${t.stl as number}, ${t.blk as number}, ${t.tov as number}, ${t.pf as number},
             ${t.plus_minus as number})
          on conflict (game_id, team_id) do update set
            is_home = excluded.is_home, minutes = excluded.minutes, pts = excluded.pts,
            fgm = excluded.fgm, fga = excluded.fga, fg3m = excluded.fg3m, fg3a = excluded.fg3a,
            ftm = excluded.ftm, fta = excluded.fta, oreb = excluded.oreb, dreb = excluded.dreb,
            reb = excluded.reb, ast = excluded.ast, stl = excluded.stl, blk = excluded.blk,
            tov = excluded.tov, pf = excluded.pf, plus_minus = excluded.plus_minus
        `;
      }

      for (const p of parsed.players) {
        await tx`
          insert into core.player_box
            (game_id, player_id, team_id, started, minutes, pts, fgm, fga, fg3m, fg3a,
             ftm, fta, oreb, dreb, reb, ast, stl, blk, tov, pf, plus_minus)
          values
            (${p.game_id as string}, ${p.player_id as number}, ${p.team_id as number},
             ${p.started as boolean}, ${p.minutes as number}, ${p.pts as number},
             ${p.fgm as number}, ${p.fga as number}, ${p.fg3m as number}, ${p.fg3a as number},
             ${p.ftm as number}, ${p.fta as number}, ${p.oreb as number}, ${p.dreb as number},
             ${p.reb as number}, ${p.ast as number}, ${p.stl as number}, ${p.blk as number},
             ${p.tov as number}, ${p.pf as number}, ${p.plus_minus as number})
          on conflict (game_id, player_id) do update set
            team_id = excluded.team_id, started = excluded.started, minutes = excluded.minutes,
            pts = excluded.pts, fgm = excluded.fgm, fga = excluded.fga, fg3m = excluded.fg3m,
            fg3a = excluded.fg3a, ftm = excluded.ftm, fta = excluded.fta, oreb = excluded.oreb,
            dreb = excluded.dreb, reb = excluded.reb, ast = excluded.ast, stl = excluded.stl,
            blk = excluded.blk, tov = excluded.tov, pf = excluded.pf,
            plus_minus = excluded.plus_minus
        `;
      }

      await tx`delete from core.pbp_events where game_id = ${gameId}`;
      const rows = actions.map((a) => ({
        game_id: gameId,
        season_id: parsed.game.season_id,
        seq: a.seq,
        period: a.period,
        clock: a.clock,
        clock_seconds: a.clock_seconds,
        elapsed_seconds: a.elapsed_seconds,
        team_id: a.team_id,
        player_id: a.player_id,
        event_type: a.event_type,
        event_subtype: a.event_subtype,
        shot_result: a.shot_result,
        description: a.description,
        home_score: a.home_score,
        away_score: a.away_score,
        score_margin: a.score_margin,
        x: a.x,
        y: a.y,
        shot_zone: a.shot_zone,
      }));
      for (let i = 0; i < rows.length; i += 500) {
        const chunk = rows.slice(i, i + 500);
        await tx`
          insert into core.pbp_events ${tx(
            chunk,
            'game_id', 'season_id', 'seq', 'period', 'clock', 'clock_seconds',
            'elapsed_seconds', 'team_id', 'player_id', 'event_type', 'event_subtype',
            'shot_result', 'description', 'home_score', 'away_score', 'score_margin', 'x', 'y', 'shot_zone',
          )}
        `;
      }
    });

    console.log(
      `ok ${gameId} ${parsed.game.season_id} ${parsed.game.state} ` +
        `${parsed.game.away_score}-${parsed.game.home_score} · ${parsed.players.length} jugadores · ${actions.length} eventos`,
    );
  } catch (err) {
    failures++;
    console.error(`FALLO ${gameId}: ${(err as Error).message}`);
  }
}

const [counts] = await sql<{ games: number; events: number; docs: number }[]>`
  select (select count(*) from core.games)::int as games,
         (select count(*) from core.pbp_events)::int as events,
         (select count(*) from ops.source_docs)::int as docs
`;
console.log(`total: ${counts?.games} partidos · ${counts?.events} eventos · ${counts?.docs} docs crudos`);

await closeDb();
if (failures) process.exit(1);
