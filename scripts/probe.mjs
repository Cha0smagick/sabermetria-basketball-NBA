import { writeFileSync } from 'node:fs';

const H = {
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'application/json, text/plain, */*',
  'accept-language': 'en-US,en;q=0.9',
  referer: 'https://www.nba.com/',
  origin: 'https://www.nba.com',
};

const urls = {
  cdn: 'https://cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json',
  box: 'https://cdn.nba.com/static/json/liveData/boxscore/boxscore_0022600318.json',
  espn: 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard',
  stats:
    'https://stats.nba.com/stats/leaguedashteamstats?LeagueID=00&MeasureType=Base&PerMode=PerGame&Season=2024-25&SeasonType=Regular%20Season&TeamID=0',
  kambi:
    'https://us.offering-api.kambicdn.com/offering/v2018/betplay/listView/basketball/nba.json?channel_id=1&client_id=200&lang=es_CO&market=CO&useCombined=true&useCombinedLive=true',
};

const out = {};
for (const [k, u] of Object.entries(urls)) {
  try {
    const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(20000) });
    out[k] = r.status;
  } catch (e) {
    out[k] = `ERR:${e.name}`;
  }
}
out.at = new Date().toISOString();
out.runner = process.env.GITHUB_ACTIONS ? 'github' : 'local';
writeFileSync('probe.json', `${JSON.stringify(out, null, 2)}\n`);
console.log(out);
