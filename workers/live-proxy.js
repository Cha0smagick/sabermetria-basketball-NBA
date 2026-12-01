// Proxy CORS para el marcador NBA, desplegado gratis en Cloudflare Workers.
//
// Por qué ESPN y no cdn.nba.com: el CDN de la NBA devuelve 403 (Akamai) a las IPs
// de Cloudflare y a casi cualquier datacenter. ESPN sí responde desde el edge.
// El Worker normaliza la respuesta a un formato mínimo y añade CORS para que el
// dashboard (GitHub Pages) pueda leerla desde el navegador cada 15 s.
//
// Endpoint: GET /  → { generated_at, games: [{ k, s, p, c, h, a }] }
//   k = "AWY@HOM" (abreviaturas ESPN; el cliente normaliza WSH→WAS, SA→SAS, NY→NYK…)
//   s = live | final | pre · p = periodo · c = reloj "M:SS" · h/a = puntos local/visitante

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard';

export default {
  async fetch() {
    const upstream = await fetch(ESPN, {
      headers: {
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        accept: 'application/json',
      },
    });
    const text = await upstream.text();
    let body = {};
    try {
      body = JSON.parse(text);
    } catch {
      /* respuesta no JSON */
    }

    const games = (body.events ?? []).map((event) => {
      const comp = event.competitions?.[0];
      const teams = comp?.competitors ?? [];
      const home = teams.find((t) => t.homeAway === 'home') ?? {};
      const away = teams.find((t) => t.homeAway === 'away') ?? {};
      const state = comp?.status?.type?.state;
      return {
        k: `${away.team?.abbreviation ?? ''}@${home.team?.abbreviation ?? ''}`,
        s: state === 'in' ? 'live' : state === 'post' ? 'final' : 'pre',
        p: comp?.status?.period ?? 0,
        c: comp?.status?.displayClock ?? '0:00',
        h: Number(home.score ?? 0),
        a: Number(away.score ?? 0),
      };
    });

    return new Response(
      JSON.stringify({ generated_at: new Date().toISOString(), source: 'espn', games }),
      {
        status: upstream.status === 200 ? 200 : 502,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=10',
        },
      },
    );
  },
};
