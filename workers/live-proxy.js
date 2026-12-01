// Proxy CORS para el CDN de la NBA. Despliega gratis en Cloudflare Workers.
// El CDN solo permite el origen https://www.nba.com; desde GitHub Pages el navegador no puede leerlo.
//
// Despliegue:
//   1. https://dash.cloudflare.com → Workers & Pages → Create → Worker
//   2. Pega este archivo, Deploy
//   3. Copia la URL (https://<nombre>.<subdominio>.workers.dev)
//   4. En site/app.js pon: const LIVE_PROXY = 'https://<nombre>.<subdominio>.workers.dev';
//
// Sin claves, sin base de datos, sin estado. Solo reenvía y añade la cabecera CORS.

const UPSTREAM = {
  scoreboard: 'https://cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json',
  schedule: 'https://cdn.nba.com/static/json/staticData/scheduleLeagueV2_1.json',
};

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const key = url.searchParams.get('path') ?? 'scoreboard';
    const box = url.searchParams.get('box');
    const target = box
      ? `https://cdn.nba.com/static/json/liveData/boxscore/boxscore_${box}.json`
      : UPSTREAM[key];

    if (!target) return new Response('not found', { status: 404 });

    const upstream = await fetch(target, {
      headers: {
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        accept: 'application/json',
        referer: 'https://www.nba.com/',
      },
      cf: { cacheTtl: 10, cacheEverything: true },
    });

    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=10',
      },
    });
  },
};
