const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n1 = (v) => (Number.isFinite(Number(v)) ? Number(v).toFixed(1) : '—');
const n3 = (v) => (Number.isFinite(Number(v)) ? Number(v).toFixed(3) : '—');
const pct = (v, d = 0) => `${(Number(v) * 100).toFixed(d)}%`;
const pc0 = (v) => Math.round(Number(v) * 100);
const fmtDate = (iso, opts = { day: '2-digit', month: 'short' }) =>
  new Date(iso).toLocaleString('es', opts);
const fmtTime = (iso) =>
  new Date(iso).toLocaleString('es', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const sign = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
const nick = (t) => t.name.split(' ').slice(-1)[0];
const link = (href, text, cls = '') => `<a class="${cls}" href="${esc(href)}">${esc(text)}</a>`;
const logo = (id, size = 18) =>
  `<img class="logo" src="https://cdn.nba.com/logos/nba/${id}/global/L/logo.svg" width="${size}" height="${size}" alt="" loading="lazy">`;
const headshot = (id, width = 150) =>
  `<img class="head" src="https://cdn.nba.com/headshots/nba/latest/260x190/${id}.png" width="${width}" alt="" loading="lazy">`;
const ZONE_LABEL = { rim: 'Aro', paint: 'Pintura', mid: 'Media distancia', corner3: 'Triple esquina', above3: 'Triple frontal' };

const DB = { teams: [], games: [], predictions: [], live: [], liveLive: null, players: [], model: null, meta: null, sources: [], leagueShots: [], stats: null, odds: null, picks: null, verification: null };
const teamById = () => new Map(DB.teams.map((t) => [t.id, t]));

// ------------------------------------------------------------------ charts

function svgWrap(inner, w, h, cls = '') {
  return `<svg class="chart ${cls}" viewBox="0 0 ${w} ${h}" role="img" preserveAspectRatio="xMidYMid meet">${inner}</svg>`;
}

function lineChart(points, { w = 640, h = 220, min, max, color = '#f5a524', zero = true, labels = true } = {}) {
  if (!points.length) return '<p class="hint">Sin datos.</p>';
  const pad = { l: 40, r: 14, t: 14, b: labels ? 26 : 12 };
  const vals = points.map((p) => p.v);
  let lo = min ?? Math.min(...vals, zero ? 0 : Infinity);
  let hi = max ?? Math.max(...vals, zero ? 0 : -Infinity);
  const extra = (hi - lo || 1) * 0.12;
  lo -= extra;
  hi += extra;
  const span = hi - lo || 1;
  const x = (i) => pad.l + (i * (w - pad.l - pad.r)) / Math.max(1, points.length - 1);
  const y = (v) => pad.t + (1 - (v - lo) / span) * (h - pad.t - pad.b);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const area = `${path} L${x(points.length - 1).toFixed(1)},${y(Math.max(lo, 0)).toFixed(1)} L${x(0).toFixed(1)},${y(Math.max(lo, 0)).toFixed(1)} Z`;
  const ticks = [lo + extra * 0.5, (lo + hi) / 2, hi - extra * 0.5];
  if (lo < 0 && hi > 0) ticks.push(0);
  const grid = ticks
    .sort((a, b) => a - b)
    .map((v) => `<line x1="${pad.l}" x2="${w - pad.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="4" y="${y(v) + 4}" class="axis">${n1(v)}</text>`)
    .join('');
  const dots = points
    .map((p, i) => `<circle cx="${x(i)}" cy="${y(p.v)}" r="2.8" fill="${color}"><title>${esc(p.label ?? '')}: ${n1(p.v)}</title></circle>`)
    .join('');
  const xLabels = labels && points.length > 1
    ? `<text x="${x(0)}" y="${h - 8}" class="axis">${esc(points[0].x ?? '')}</text>
       <text x="${x(points.length - 1)}" y="${h - 8}" class="axis" text-anchor="end">${esc(points[points.length - 1].x ?? '')}</text>`
    : '';
  return svgWrap(`${grid}<path d="${area}" fill="${color}" opacity="0.10"/><path d="${path}" fill="none" stroke="${color}" stroke-width="2"/>${dots}${xLabels}`, w, h);
}

function barsCompare(a, b, rows) {
  return rows
    .map((r) => {
      const av = a[r.key];
      const bv = b[r.key];
      const max = Math.max(Math.abs(av), Math.abs(bv)) || 1;
      return `<div class="cmp-row">
        <div class="cmp-label">${esc(r.label)}</div>
        <div class="cmp-bar left"><span style="width:${(Math.abs(av) / max) * 100}%"></span><b>${n1(av)}</b></div>
        <div class="cmp-bar right"><span style="width:${(Math.abs(bv) / max) * 100}%"></span><b>${n1(bv)}</b></div>
      </div>`;
    })
    .join('');
}

function scatterTeams(teams) {
  const w = 640, h = 380, pad = { l: 44, r: 16, t: 16, b: 30 };
  const xs = teams.map((t) => t.drtg); // eje x: defensa (menos es mejor)
  const ys = teams.map((t) => t.ortg); // eje y: ataque
  const x0 = Math.min(...xs) - 2, x1 = Math.max(...xs) + 2;
  const y0 = Math.min(...ys) - 2, y1 = Math.max(...ys) + 2;
  const X = (v) => pad.l + ((v - x0) / (x1 - x0)) * (w - pad.l - pad.r);
  const Y = (v) => pad.t + (1 - (v - y0) / (y1 - y0)) * (h - pad.t - pad.b);
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const dots = teams
    .map((t) => `<g><circle cx="${X(t.drtg)}" cy="${Y(t.ortg)}" r="4" fill="${t.net >= 0 ? '#3fb950' : '#8b98a9'}"><title>${esc(t.abbr)} · ORtg ${n1(t.ortg)} · DRtg ${n1(t.drtg)} · Net ${n1(t.net)}</title></circle><text x="${X(t.drtg) + 6}" y="${Y(t.ortg) + 3}" class="axis">${esc(t.abbr)}</text></g>`)
    .join('');
  const axes = `
    <line x1="${pad.l}" x2="${w - pad.r}" y1="${Y(my)}" y2="${Y(my)}" class="grid"/>
    <line x1="${X(mx)}" x2="${X(mx)}" y1="${pad.t}" y2="${h - pad.b}" class="grid"/>
    <text x="${w - pad.r}" y="${Y(my) - 6}" class="axis" text-anchor="end">mejor defensa →</text>
    <text x="${X(mx) + 6}" y="${pad.t + 12}" class="axis">↑ mejor ataque</text>`;
  return svgWrap(axes + dots, w, h);
}

function courtChart(grid, league, { w = 470, h = 500 } = {}) {
  const leagueMap = new Map(league.map((c) => [`${Math.round(c.x)},${Math.round(c.y)}`, c]));
  const S = 10; // px por pie
  const dots = grid
    .map((c) => {
      const lg = leagueMap.get(`${Math.round(c.x)},${Math.round(c.y)}`);
      const fg = c.att ? c.made / c.att : 0;
      const lgFg = lg && lg.att ? lg.made / lg.att : 0.45;
      const diff = fg - lgFg;
      const color = diff > 0.03 ? '#3fb950' : diff < -0.03 ? '#f85149' : '#8b98a9';
      const r = 3 + Math.sqrt(c.att) * 1.1;
      return `<circle cx="${(c.x * S).toFixed(1)}" cy="${(c.y * S).toFixed(1)}" r="${r.toFixed(1)}" fill="${color}" opacity="${(0.18 + Math.min(0.6, c.att / 120)).toFixed(2)}"><title>${c.made}/${c.att} (${pct(fg, 1)}) · liga ${pct(lgFg, 1)}</title></circle>`;
    })
    .join('');
  const court = `
    <rect x="0" y="0" width="470" height="500" rx="6" fill="none" stroke="#3b4b5f"/>
    <rect x="0" y="170" width="190" height="160" fill="none" stroke="#3b4b5f"/>
    <rect x="0" y="200" width="60" height="100" fill="none" stroke="#2f3d4e"/>
    <circle cx="190" cy="250" r="60" fill="none" stroke="#3b4b5f"/>
    <path d="M0,30 L140,30 A237.5,237.5 0 0 1 140,470 L0,470" fill="none" stroke="#3b4b5f"/>
    <line x1="40" y1="220" x2="40" y2="280" stroke="#3b4b5f"/>
    <circle cx="52.5" cy="250" r="7.5" fill="none" stroke="#f5a524"/>`;
  return svgWrap(court + dots, w, h, 'court');
}

function normalCurve(mu, sigma, { w = 560, h = 150 } = {}) {
  const lo = mu - 3.2 * sigma, hi = mu + 3.2 * sigma;
  const peak = 1 / (sigma * Math.sqrt(2 * Math.PI));
  const X = (v) => ((v - lo) / (hi - lo)) * (w - 8) + 4;
  const Y = (p) => h - 14 - (p / peak) * (h - 26);
  const pts = [];
  for (let i = 0; i <= 140; i++) {
    const v = lo + ((hi - lo) * i) / 140;
    const p = Math.exp(-((v - mu) ** 2) / (2 * sigma * sigma)) / (sigma * Math.sqrt(2 * Math.PI));
    pts.push({ v, x: X(v), y: Y(p) });
  }
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const zeroX = X(0);
  const base = h - 14;
  const seg = (from, to) => {
    const arr = pts.filter((p) => p.v >= from && p.v <= to);
    if (arr.length < 2) return '';
    const start = arr[0], end = arr[arr.length - 1];
    return `M${start.x.toFixed(1)},${base} L${start.x.toFixed(1)},${start.y.toFixed(1)} ` +
      arr.slice(1).map((p) => `L${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') +
      ` L${end.x.toFixed(1)},${base} Z`;
  };
  return svgWrap(
    `<path d="${seg(0, hi)}" fill="#3fb950" opacity=".18"/>
     <path d="${seg(lo, 0)}" fill="#f85149" opacity=".14"/>
     <path d="${line}" fill="none" stroke="#f5a524" stroke-width="2"/>
     <line x1="${zeroX}" y1="6" x2="${zeroX}" y2="${base}" stroke="#e6edf3" stroke-dasharray="4 4" opacity=".55"/>
     <text x="${zeroX + 5}" y="13" class="axis">empate</text>
     <text x="${Math.min(w - 8, X(mu) + 8)}" y="${base + 11}" class="axis" text-anchor="middle">${mu > 0 ? 'gana local' : 'gana visitante'} por ${n1(Math.abs(mu))}</text>`,
    w,
    h,
  );
}

function pctHeat(v) {
  const t = Math.max(0, Math.min(100, Number(v))) / 100;
  return `hsl(${Math.round(t * 120)} 65% 30%)`;
}

function radar(t) {
  const axes = [
    { label: 'ORtg', v: t.pct.ortg },
    { label: 'DRtg', v: t.pct.drtg },
    { label: 'Net', v: t.pct.net },
    { label: 'Ritmo', v: t.pct.pace },
    { label: 'eFG%', v: t.pct.efg },
    { label: 'ORB%', v: t.pct.orbPct },
  ];
  const cx = 130, cy = 120, R = 86;
  const pt = (i, val) => {
    const a = (Math.PI * 2 * i) / axes.length - Math.PI / 2;
    const r = (R * Math.max(0, Math.min(100, val))) / 100;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  };
  const rings = [25, 50, 75, 100]
    .map((v) => {
      const pts = axes.map((_, i) => pt(i, v).map((n) => n.toFixed(1)).join(',')).join(' ');
      return `<polygon points="${pts}" fill="none" stroke="#24303d"/>`;
    })
    .join('');
  const spokes = axes
    .map((_, i) => {
      const [x, y] = pt(i, 100);
      return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#24303d"/>`;
    })
    .join('');
  const poly = axes.map((a, i) => pt(i, a.v).map((n) => n.toFixed(1)).join(',')).join(' ');
  const labels = axes
    .map((a, i) => {
      const [x, y] = pt(i, 122);
      return `<text x="${x.toFixed(1)}" y="${(y + 3).toFixed(1)}" class="axis" text-anchor="middle">${a.label}</text>`;
    })
    .join('');
  return svgWrap(
    `${rings}${spokes}
     <polygon points="${poly}" fill="#f5a524" fill-opacity=".22" stroke="#f5a524" stroke-width="2"/>
     ${labels}`,
    260,
    240,
    'radar',
  );
}

function netStrip(t) {
  const all = DB.teams.map((x) => x.net);
  const lo = Math.min(...all) - 1, hi = Math.max(...all) + 1;
  const w = 640, h = 92, pad = 16;
  const X = (v) => pad + ((v - lo) / (hi - lo)) * (w - pad * 2);
  const dots = DB.teams
    .map((x) => {
      const y = 34 + ((x.id * 7) % 18);
      const sel = x.id === t.id;
      return `<circle cx="${X(x.net).toFixed(1)}" cy="${y}" r="${sel ? 6 : 3.5}" fill="${sel ? '#f5a524' : '#3a4a5e'}"><title>${esc(x.abbr)} ${n1(x.net)}</title></circle>${sel ? `<text x="${X(x.net).toFixed(1)}" y="18" class="axis" text-anchor="middle">${esc(x.abbr)}</text>` : ''}`;
    })
    .join('');
  const ticks = [lo, 0, hi]
    .map((v) => `<text x="${X(v).toFixed(1)}" y="76" class="axis" text-anchor="middle">${n1(v)}</text><line x1="${X(v)}" x2="${X(v)}" y1="62" y2="70" stroke="#24303d"/>`)
    .join('');
  return svgWrap(
    `<line x1="${pad}" x2="${w - pad}" y1="62" y2="62" stroke="#24303d"/>${dots}${ticks}
     <text x="${pad}" y="88" class="axis">peor net</text><text x="${w - pad}" y="88" class="axis" text-anchor="end">mejor net</text>`,
    w,
    h,
  );
}

function calibrationChart(cal) {
  if (!cal?.length) return '<p class="hint">Sin datos de calibración.</p>';
  const w = 460, h = 320, pad = 54;
  const X = (v) => pad + v * (w - pad - 16);
  const Y = (v) => h - pad - v * (h - pad - 16);
  const diag = `<line x1="${X(0)}" y1="${Y(0)}" x2="${X(1)}" y2="${Y(1)}" stroke="#3a4a5e" stroke-dasharray="5 5"/>`;
  const pts = cal
    .map((c) => {
      const r = 3 + Math.sqrt(c.n) * 0.7;
      return `<circle cx="${X(c.p)}" cy="${Y(c.obs)}" r="${r.toFixed(1)}" fill="#f5a524" fill-opacity=".8"><title>previsto ${(c.p * 100).toFixed(0)}% · observado ${(c.obs * 100).toFixed(0)}% · n=${c.n}</title></circle>`;
    })
    .join('');
  const line = cal
    .map((c, i) => `${i ? 'L' : 'M'}${X(c.p).toFixed(1)},${Y(c.obs).toFixed(1)}`)
    .join(' ');
  const axes = `
    <line x1="${pad}" y1="${h - pad}" x2="${w - 16}" y2="${h - pad}" stroke="#3a4a5e"/>
    <line x1="${pad}" y1="${16}" x2="${pad}" y2="${h - pad}" stroke="#3a4a5e"/>
    ${[0, 0.25, 0.5, 0.75, 1].map((v) => `<text x="${X(v)}" y="${h - pad + 16}" class="axis" text-anchor="middle">${v * 100}%</text>`).join('')}
    ${[0, 0.25, 0.5, 0.75, 1].map((v) => `<text x="${pad - 8}" y="${Y(v) + 4}" class="axis" text-anchor="end">${v * 100}%</text>`).join('')}
    <text x="${w / 2}" y="${h - 8}" class="axis" text-anchor="middle">probabilidad prevista</text>
    <text x="14" y="${h / 2}" class="axis" transform="rotate(-90 14 ${h / 2})" text-anchor="middle">frecuencia observada</text>`;
  return svgWrap(`${axes}${diag}<path d="${line}" fill="none" stroke="#f5a524" stroke-opacity=".5"/>${pts}`, w, h, 'calib');
}



async function loadCore() {
  const required = ['teams', 'games', 'predictions', 'live', 'players', 'model', 'meta', 'sources', 'shots-league', 'stats', 'odds', 'picks'];
  const optional = ['verification'];
  const entries = await Promise.all(
    required.map(async (f) => {
      const r = await fetch(`data/${f}.json`, { cache: 'no-cache' });
      if (!r.ok) throw new Error(`${f}.json → ${r.status}`);
      return [f, await r.json()];
    }),
  );
  const extra = await Promise.all(
    optional.map(async (f) => {
      const r = await fetch(`data/${f}.json`, { cache: 'no-cache' });
      return [f, r.ok ? await r.json() : null];
    }),
  );
  for (const [k, v] of [...entries, ...extra]) DB[k] = v;
  $('#seasonBadge').textContent = `temporada ${DB.meta.season}`;
  $('#updatedBadge').textContent = `actualizado ${fmtTime(DB.meta.generated_at)}`;
}

const teamCache = new Map();
async function loadTeam(id) {
  if (teamCache.has(id)) return teamCache.get(id);
  const r = await fetch(`data/team-${id}.json`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`team-${id}.json → ${r.status}`);
  const data = await r.json();
  teamCache.set(id, data);
  return data;
}

const playerCache = new Map();
async function loadPlayer(id) {
  if (playerCache.has(id)) return playerCache.get(id);
  const r = await fetch(`data/player-${id}.json`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`player-${id}.json → ${r.status}`);
  const data = await r.json();
  playerCache.set(id, data);
  return data;
}

// ------------------------------------------------------------------ views

const clockLabel = (c) => {
  const m = /^PT(\d+)M([\d.]+)S$/.exec(c ?? '');
  return m ? `${Number(m[1])}:${String(Math.floor(Number(m[2]))).padStart(2, '0')}` : '';
};

function liveCard(l) {
  const fav = l.p >= 0.5 ? l.home : l.away;
  const liveP = l.pLive != null ? Math.max(l.pLive, 1 - l.pLive) : null;
  const liveFav = l.pLive != null ? (l.pLive >= 0.5 ? l.home : l.away) : fav;
  const mark = (id) => (id ? logo(id, 16) : '');
  return `<a class="card pred live" href="#/game/${esc(l.id)}">
    <div class="when"><span class="dot"></span>EN VIVO · P${l.period ?? '—'}${clockLabel(l.clock) ? ` · ${clockLabel(l.clock)}` : ''}${l.ingested ? '' : ''}</div>
    <div class="scoreline">
      <span>${mark(l.away.id)} ${esc(l.away.abbr)} <b>${l.awayScore}</b></span>
      <span><b>${l.homeScore}</b> ${esc(l.home.abbr)} ${mark(l.home.id)}</span>
    </div>
    <div class="verdict">${liveP != null
      ? `Ahora: ${esc(liveFav.abbr)} <b>${pct(liveP)}</b>`
      : `Previo: ${esc(fav.abbr)} ${pct(Math.max(l.p, 1 - l.p))}`}</div>
    ${l.hasPregame === false ? '' : `<div class="rowline"><span>Previo al salto</span><span>${esc(fav.abbr)} ${pct(Math.max(l.p, 1 - l.p))}</span></div>`}
  </a>`;
}

function forestPlot(teams, { w = 700, h = 760 } = {}) {
  const pad = { l: 54, r: 88, t: 24, b: 28 };
  const lo = Math.min(...teams.map((t) => t.lo)) - 1;
  const hi = Math.max(...teams.map((t) => t.hi)) + 1;
  const X = (v) => pad.l + ((v - lo) / (hi - lo)) * (w - pad.l - pad.r);
  const rowH = (h - pad.t - pad.b) / Math.max(1, teams.length);
  const rows = teams
    .map((t, i) => {
      const y = pad.t + rowH * (i + 0.5);
      const sig = t.lo > 0 || t.hi < 0;
      return `<g>
        <text x="${pad.l - 8}" y="${y + 4}" class="axis" text-anchor="end">${esc(t.abbr)}</text>
        <line x1="${X(t.lo)}" x2="${X(t.hi)}" y1="${y}" y2="${y}" stroke="${sig ? '#f5a524' : '#4a5b70'}" stroke-width="2" stroke-opacity=".8"/>
        <circle cx="${X(t.net)}" cy="${y}" r="4" fill="${sig ? '#f5a524' : '#8b98a9'}"><title>${esc(t.abbr)} · ${t.net} [${t.lo}, ${t.hi}]</title></circle>
        <text x="${X(t.hi) + 8}" y="${y + 4}" class="axis">${t.net > 0 ? '+' : ''}${t.net}</text>
      </g>`;
    })
    .join('');
  return svgWrap(
    `<line x1="${X(0)}" x2="${X(0)}" y1="${pad.t}" y2="${h - pad.b}" stroke="#3a4a5e" stroke-dasharray="4 4"/>
     <text x="${X(0)}" y="14" class="axis" text-anchor="middle">media de liga</text>${rows}`,
    w,
    h,
    'forest',
  );
}

function qqPlot(qq, { w = 460, h = 320 } = {}) {
  const pad = 44;
  const xs = qq.map((p) => p.t);
  const ys = qq.map((p) => p.s);
  const xlo = Math.min(...xs), xhi = Math.max(...xs);
  const ylo = Math.min(...ys), yhi = Math.max(...ys);
  const X = (v) => pad + ((v - xlo) / (xhi - xlo)) * (w - pad - 16);
  const Y = (v) => h - pad - ((v - ylo) / (yhi - ylo)) * (h - pad - 16);
  const m = ys.reduce((s, y) => s + y, 0) / ys.length;
  const sdv = Math.sqrt(ys.reduce((s, y) => s + (y - m) ** 2, 0) / (ys.length - 1));
  const line = `<line x1="${X(xlo)}" y1="${Y(m + sdv * xlo)}" x2="${X(xhi)}" y2="${Y(m + sdv * xhi)}" stroke="#3a4a5e" stroke-dasharray="5 5"/>`;
  const dots = qq
    .map((p) => `<circle cx="${X(p.t)}" cy="${Y(p.s)}" r="2.4" fill="#f5a524" fill-opacity=".75"><title>teórico ${p.t} · real ${p.s}</title></circle>`)
    .join('');
  return svgWrap(
    `<line x1="${pad}" y1="${h - pad}" x2="${w - 16}" y2="${h - pad}" stroke="#3a4a5e"/>
     <line x1="${pad}" y1="16" x2="${pad}" y2="${h - pad}" stroke="#3a4a5e"/>
     <text x="${w / 2}" y="${h - 8}" class="axis" text-anchor="middle">cuantil normal teórico</text>
     <text x="14" y="${h / 2}" class="axis" transform="rotate(-90 14 ${h / 2})" text-anchor="middle">margen observado</text>
     ${line}${dots}`,
    w,
    h,
    'calib',
  );
}

function regressionPlot(reg, { w = 460, h = 320 } = {}) {
  const pad = 48;
  const xs = reg.points.map((p) => p.x);
  const ys = reg.points.map((p) => p.y);
  const X = (v) => pad + ((v - Math.min(...xs) - 1) / (Math.max(...xs) - Math.min(...xs) + 2)) * (w - pad - 16);
  const Y = (v) => h - pad - ((v - Math.min(...ys) - 2) / (Math.max(...ys) - Math.min(...ys) + 4)) * (h - pad - 16);
  const dots = reg.points
    .map((p) => `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="3.2" fill="#4c8dff" fill-opacity=".8"><title>${esc(p.abbr)} · net ${n1(p.x)} · ${n1(p.y)}%</title></circle>`)
    .join('');
  const l = `<line x1="${X(Math.min(...xs))}" y1="${Y((reg.intercept + reg.slope * Math.min(...xs)) * 100)}" x2="${X(Math.max(...xs))}" y2="${Y((reg.intercept + reg.slope * Math.max(...xs)) * 100)}" stroke="#f5a524" stroke-width="2"/>`;
  return svgWrap(
    `<line x1="${pad}" y1="${h - pad}" x2="${w - 16}" y2="${h - pad}" stroke="#3a4a5e"/>
     <line x1="${pad}" y1="16" x2="${pad}" y2="${h - pad}" stroke="#3a4a5e"/>
     <text x="${w / 2}" y="${h - 8}" class="axis" text-anchor="middle">net rating</text>
     <text x="14" y="${h / 2}" class="axis" transform="rotate(-90 14 ${h / 2})" text-anchor="middle">% victorias</text>
     ${l}${dots}`,
    w,
    h,
    'calib',
  );
}

function scienceView() {
  const s = DB.stats;
  if (!s) return '<p class="hint">Sin datos estadísticos. Ejecuta npm run stats.</p>';
  const sig = s.league.jb_p < 0.05;
  return `
    <h2>Inferencia, no solo descriptiva</h2>
    <p class="hint">Cada cifra lleva su incertidumbre. Los intervalos son bootstrap (no asumen normalidad); la normalidad se testea, no se supone.</p>
    <div class="hero">
      <div><span>Partidos</span><b>${s.n_games}</b></div>
      <div><span>Ventaja local</span><b>${s.home_advantage.mean > 0 ? '+' : ''}${n1(s.home_advantage.mean)}</b></div>
      <div><span>IC 95 %</span><b>${n1(s.home_advantage.lo)} a ${n1(s.home_advantage.hi)}</b></div>
      <div><span>p (t)</span><b>${s.home_advantage.p.toFixed(3)}</b></div>
      <div><span>p (signos)</span><b>${s.home_advantage.sign_p.toFixed(3)}</b></div>
      <div><span>R² win% ~ net</span><b>${s.regression.r2.toFixed(2)}</b></div>
      <div><span>Brier</span><b>${s.model.brier.toFixed(3)}</b></div>
    </div>

    <h2>¿Es normal el margen?</h2>
    <p class="hint">
      Jarque-Bera = ${s.league.jb} · p ${s.league.jb_p < 0.001 ? '< 0,001' : `= ${s.league.jb_p}`} · asimetría ${s.league.skew} · curtosis ${s.league.kurtosis}.
      ${sig
        ? 'Se rechaza la normalidad al 5 %: por eso los intervalos son bootstrap y no t de Student.'
        : 'No se rechaza la normalidad al 5 %, pero el bootstrap sigue siendo más robusto.'}
    </p>
    <section class="two">
      <div>${qqPlot(s.league.qq)}</div>
      <div>
        <h2>Distribución del margen</h2>
        ${(() => {
          const bins = s.league.histogram;
          const max = Math.max(...bins.map((b) => b.n), 1);
          return `<div class="hist">${bins
            .map((b) => `<div class="hist-col"><span style="height:${(b.n / max) * 100}%"></span><i>${b.n || ''}</i><label>${b.from}</label></div>`)
            .join('')}</div>`;
        })()}
        <p class="hint">Histograma en tramos de 5 puntos. Una normal perfecta sería simétrica y con colas finas.</p>
      </div>
    </section>

    <h2>Net rating con intervalo del 95 %</h2>
    <p class="hint">Cada punto es la media por partido; la línea es su intervalo bootstrap. Naranja: el intervalo no cruza el cero.</p>
    ${forestPlot(s.teams)}

    <h2>¿El net explica las victorias?</h2>
    <div class="two">
      <div>${regressionPlot(s.regression)}</div>
      <div>
        <p class="hint">Pendiente ${s.regression.slope} (IC 95 % ${s.regression.slope_lo} a ${s.regression.slope_hi}). R² = ${s.regression.r2}.</p>
        <p class="hint">Es una asociación, no una causalidad: el net y las victorias se calculan sobre los mismos partidos.</p>
      </div>
    </div>

    <h2>El modelo, con su error</h2>
    <div class="tiles">
      <div><span>Brier</span><b>${s.model.brier.toFixed(3)}</b></div>
      <div><span>IC 95 % (bloques)</span><b>${s.model.lo.toFixed(3)}–${s.model.hi.toFixed(3)}</b></div>
      <div><span>p permutación</span><b>${s.model.perm_p === 0 ? '< 0,001' : s.model.perm_p}</b></div>
      <div><span>n</span><b>${s.model.n}</b></div>
    </div>
    <p class="hint">El bootstrap es por bloques semanales: los partidos de una misma semana no son independientes. La p de permutación compara contra azar con las mismas probabilidades.</p>

    <h2>Método</h2>
    <ul class="method">
      <li><b>Unidad:</b> ${esc(s.methods.unit)}.</li>
      <li><b>Intervalos:</b> ${esc(s.methods.ci)}.</li>
      <li><b>Normalidad:</b> ${esc(s.methods.normality)}.</li>
      <li><b>Ventaja local:</b> ${esc(s.methods.home)}.</li>
      <li><b>Regresión:</b> ${esc(s.methods.regression)}.</li>
      <li><b>Modelo:</b> ${esc(s.methods.model)}.</li>
      <li><b>Shrinkage:</b> ${esc(s.methods.shrinkage)} (k = ${s.methods.k_shrink}).</li>
      <li><b>Comparaciones múltiples:</b> 435 pares de equipos corregidos con Benjamini-Hochberg (FDR 5 %). Sin esa corrección se esperarían ~22 falsos positivos.</li>
    </ul>
    <p class="hint">Nada aquí promete 100 % de acierto. Un intervalo del 95 % falla 5 de cada 100 veces por construcción.</p>`;
}

const liveIds = () => new Set(DB.live.map((l) => l.id));
const upcomingNow = () => {
  const cutoff = Date.now() - 3 * 3600e3;
  const live = liveIds();
  return DB.predictions.filter((p) => new Date(p.date).getTime() > cutoff && !live.has(p.id));
};

const oddsByGame = () => new Map((DB.odds?.games ?? []).filter((g) => g.gameId).map((g) => [g.gameId, g]));
const picksByGame = () => new Map((DB.picks?.picks ?? []).map((p) => [p.gameId, p]));

const PICK_LABEL = {
  apostar: ['APOSTAR', 'ok'],
  revisar: ['NO APOSTAR', 'warn'],
  no_apostar: ['NO APOSTAR', 'muted'],
};

// Staff pick: las dos condiciones que pediste. Probabilidad alta (gana seguido)
// y precio por encima del break-even (compensa). No es garantía: es un filtro.
const STAFF_MIN_P = 0.7;
const isStaff = (pk) => Boolean(pk && pk.decision === 'apostar' && pk.pModel >= STAFF_MIN_P && pk.ev > 0);
const staffBadge = (pk) => (isStaff(pk) ? '<span class="staff">STAFF PICK</span>' : '');

// Barra de probabilidad: visitante a la izquierda, local a la derecha.
function probLine(p) {
  const homeP = p.p;
  const awayP = 1 - homeP;
  const favHome = homeP >= 0.5;
  return `<div class="teams">
      <span class="${favHome ? '' : 'fav'}">${esc(p.away.abbr)} <b>${pct(awayP)}</b></span>
      <span class="${favHome ? 'fav' : ''}"><b>${pct(homeP)}</b> ${esc(p.home.abbr)}</span>
    </div>
    <div class="pbar">
      <span class="${favHome ? '' : 'fav'}" style="width:${(awayP * 100).toFixed(1)}%"></span>
      <span class="${favHome ? 'fav' : ''}" style="width:${(homeP * 100).toFixed(1)}%"></span>
    </div>`;
}

const marketLine = (o) =>
  o?.impliedHome != null
    ? `<div class="rowline"><span>Mercado</span><span>${esc(o.awayAbbr)} ${pct(1 - o.impliedHome)} · ${esc(o.homeAbbr)} ${pct(o.impliedHome)}</span></div>`
    : '';

// La decisión, en una línea. Nada más compite con ella.
function recLine(pk) {
  if (!pk) return '';
  const [label, cls] = PICK_LABEL[pk.decision];
  const bet = pk.decision === 'apostar' ? ` · ${esc(pk.sideAbbr)} @ ${pk.odds}` : '';
  return `<div class="rec ${cls}">${label}${bet}</div>`;
}

function betCard(pk, pred) {
  const [label, cls] = PICK_LABEL[pk.decision];
  const fav = pred ? (pred.p >= 0.5 ? pred.home : pred.away) : null;
  const apostar = pk.decision === 'apostar';
  return `<a class="card bet${isStaff(pk) ? ' is-staff' : ''}" href="#/game/${esc(pk.gameId)}">
    <div class="rec ${cls}">${label}${staffBadge(pk)}</div>
    <div class="bet-team">${apostar ? `${esc(pk.sideAbbr)} <b>${pk.odds}</b>` : `${esc(pk.sideAbbr)} <b>${pc0(pk.pModel)}%</b>`}</div>
    <div class="rowline"><span>${esc(pk.awayAbbr)} @ ${esc(pk.homeAbbr)}</span><span>${esc(fmtTime(pk.start))}</span></div>
    ${apostar ? '' : `<div class="rowline"><span>Cuota</span><span>${pk.odds}</span></div>`}
    <div class="rowline"><span>Gana</span><span>${pc0(pk.pModel)} de cada 100</span></div>
    <div class="rowline"><span>El mercado le da</span><span>${pc0(pk.pMarket)} de cada 100</span></div>
    <div class="rowline"><span>Ventaja · banca</span><span>+${pk.edge} pp · ${pk.stake}%</span></div>
    ${fav && fav.abbr !== pk.sideAbbr ? `<div class="rowline"><span>El modelo ve favorito a</span><span>${esc(fav.abbr)} (${pct(pred.p >= 0.5 ? pred.p : 1 - pred.p)})</span></div>` : ''}
  </a>`;
}

function teamCompareBlock(homeId, awayId) {
  const h = DB.teams.find((t) => t.id === homeId);
  const a = DB.teams.find((t) => t.id === awayId);
  if (!h || !a) return '';
  const rows = [
    ['Récord', `${h.w}-${h.l}`, `${a.w}-${a.l}`],
    ['Net rating', n1(h.net), n1(a.net)],
    ['ORtg', n1(h.ortg), n1(a.ortg)],
    ['DRtg', n1(h.drtg), n1(a.drtg)],
    ['Ritmo', n1(h.pace), n1(a.pace)],
    ['eFG%', n1(h.efg), n1(a.efg)],
    ['TOV%', n1(h.tovPct), n1(a.tovPct)],
    ['ORB%', n1(h.orbPct), n1(a.orbPct)],
    ['FTr', n1(h.ftr), n1(a.ftr)],
    ['Últimos 10', `${h.last10.w}-${h.last10.l}`, `${a.last10.w}-${a.last10.l}`],
    ['Elo', String(h.elo), String(a.elo)],
  ];
  const h2h = DB.games
    .filter(
      (g) =>
        (g.home.id === h.id && g.away.id === a.id) || (g.home.id === a.id && g.away.id === h.id),
    )
    .slice(-5)
    .reverse();

  return `<section>
    <h2>Comparación de equipos</h2>
    <div class="table-wrap"><table class="cmp-table">
      <thead><tr><th>${link(`#/team/${h.id}`, h.abbr)}</th><th class="metric">Métrica</th><th>${link(`#/team/${a.id}`, a.abbr)}</th></tr></thead>
      <tbody>${rows
        .map(([k, x, y]) => `<tr><td>${x}</td><td class="metric">${k}</td><td>${y}</td></tr>`)
        .join('')}</tbody>
    </table></div>
    ${
      h2h.length
        ? `<h2>Enfrentamientos</h2><div class="table-wrap"><table>
            <thead><tr><th>Fecha</th><th>Local</th><th>Visitante</th><th>Resultado</th><th></th></tr></thead>
            <tbody>${h2h
              .map(
                (g) =>
                  `<tr><td>${fmtDate(g.date)}</td><td>${link(`#/team/${g.home.id}`, g.home.abbr)}</td><td>${link(`#/team/${g.away.id}`, g.away.abbr)}</td><td>${g.home.score}-${g.away.score}</td><td>${link(`#/game/${g.id}`, 'ver')}</td></tr>`,
              )
              .join('')}</tbody></table></div>`
        : '<p class="hint">Sin enfrentamientos esta temporada.</p>'
    }
  </section>`;
}
const oddsByPair = (a, b) =>
  (DB.odds?.games ?? []).find(
    (g) =>
      (g.homeAbbr === a.abbr && g.awayAbbr === b.abbr) ||
      (g.homeAbbr === b.abbr && g.awayAbbr === a.abbr),
  );

function marketBlock(o, modelP, modelMargin, modelTotal) {
  if (!o) return '';
  const edge = o.impliedHome != null ? (modelP - o.impliedHome) * 100 : null;
  return `
    <div class="market">
      <div class="rowline"><span>Betplay (local / visitante)</span><span>${o.mlHome?.toFixed(2) ?? '—'} · ${o.mlAway?.toFixed(2) ?? '—'}</span></div>
      ${o.impliedHome != null ? `<div class="rowline"><span>Mercado, sin margen</span><span>${pct(o.impliedHome, 1)} local</span></div>` : ''}
      ${edge != null ? `<div class="rowline"><span>Modelo − mercado</span><span class="${sign(edge)}">${esc(o.homeAbbr)} (local) ${edge > 0 ? '+' : ''}${edge.toFixed(1)} pp</span></div>` : ''}
      ${o.spreadHome != null ? `<div class="rowline"><span>Hándicap</span><span>${o.spreadHome > 0 ? '+' : ''}${o.spreadHome} · modelo ${modelMargin > 0 ? '+' : ''}${n1(modelMargin)}</span></div>` : ''}
      ${o.total != null ? `<div class="rowline"><span>Total</span><span>${o.total} · modelo ${n1(modelTotal)}</span></div>` : ''}
      ${edge != null && Math.abs(edge) >= 8
        ? `<p class="hint caution">Discrepancia de ${Math.abs(edge).toFixed(0)} pp con el mercado: normalmente significa que al modelo le falta información (lesiones, descanso, alineación), no que haya dinero gratis.</p>`
        : ''}
    </div>`;
}

function homeView() {
  const preds = upcomingNow().slice(0, 16);
  const oddsMap = oddsByGame();
  const picksMap = picksByGame();
  const predMap = new Map(DB.predictions.map((p) => [p.id, p]));
  const cards = preds
    .map((p) => {
      const fav = p.p >= 0.5 ? p.home : p.away;
      const o = oddsMap.get(p.id);
      const pk = picksMap.get(p.id);
      return `<a class="card pred" href="#/game/${esc(p.id)}">
        <div class="when">${esc(fmtTime(p.date))}</div>
        ${recLine(pk)}
        ${probLine(p)}
        <div class="verdict">Favorito: <b>${esc(nick(fav))}</b> por ${n1(Math.abs(p.margin))}</div>
        ${marketLine(o)}
      </a>`;
    })
    .join('');

  const table = DB.teams
    .slice(0, 10)
    .map(
      (t, i) => `<tr>
        <td>${i + 1}</td>
        <td>${link(`#/team/${t.id}`, `${t.abbr} ${t.name}`)}</td>
        <td>${t.w}-${t.l}</td>
        <td class="${sign(t.net)}">${n1(t.net)}</td>
        <td>${n1(t.ortg)}</td><td>${n1(t.drtg)}</td><td>${n1(t.pace)}</td>
      </tr>`,
    )
    .join('');

  const best = DB.teams[0];
  const worst = DB.teams[DB.teams.length - 1];
  const hero = `<div class="hero">
    <div><span>Temporada</span><b>${esc(DB.meta.season)}</b></div>
    <div><span>Partidos válidos</span><b>${DB.meta.regular_games}</b></div>
    <div><span>Ritmo de liga</span><b>${n1(DB.meta.league.pace)}</b></div>
    <div><span>ORtg de liga</span><b>${n1(DB.meta.league.ortg)}</b></div>
    <div><span>Mejor Net</span><b>${esc(best?.abbr ?? '—')} ${n1(best?.net ?? 0)}</b></div>
    <div><span>Peor Net</span><b>${esc(worst?.abbr ?? '—')} ${n1(worst?.net ?? 0)}</b></div>
    <div><span>Brier</span><b>${DB.model.walk_forward?.brier ?? DB.model.elo_walk_forward?.brier}</b></div>
  </div>`;

  const bets = (DB.picks?.picks ?? []).filter((p) => p.decision === 'apostar');
  const staffCount = bets.filter(isStaff).length;
  const today = DB.picks
    ? bets.length
      ? `<section>
          <h2>Hoy: a quién apostar <small>${bets.length} de ${DB.picks.picks.length} partidos con cuota · ${staffCount} staff pick</small></h2>
          <div class="top-grid">${bets.slice(0, 3).map((pk) => betCard(pk, predMap.get(pk.gameId))).join('')}</div>
          <p class="hint">Regla mecánica, sin historial validado contra el cierre. Banca máxima ${DB.picks.rule.stake_cap_pct}% por apuesta.</p>
        </section>`
      : `<section>
          <h2>Hoy: a quién apostar</h2>
          <p class="hint">Ningún partido con cuota supera la ventaja mínima de ${DB.picks.rule.edge_min_pp} pp. <b>Hoy no se apuesta.</b></p>
        </section>`
    : '';

  const revisar = (DB.picks?.picks ?? []).filter((p) => p.decision === 'revisar');

  return `
    ${hero}
    ${today}
    <section>
      <h2>Cómo leerlo</h2>
      <div class="howto">
        <div><b>La línea grande</b><p>A quién apostar y a qué cuota. Si dice NO APOSTAR o SIN CUOTA, no hay ventaja: no juegues.</p></div>
        <div><b>La barra</b><p>Quién gana según el modelo. Puede ser el rival de tu apuesta: apuestas a que la cuota está mal, no a que ese equipo gane.</p></div>
        <div><b>Un 59 % falla 41 veces de cada 100</b><p>El modelo no sabe de lesiones, descanso ni alineaciones.</p></div>
        <div><b>STAFF PICK</b><p>La apuesta que cumple tus dos condiciones: el modelo le da ≥${Math.round(STAFF_MIN_P * 100)} % (gana seguido) y la cuota paga más de lo que exige (valor esperado positivo). No es una garantía: es un filtro.</p></div>
      </div>
    </section>
    ${DB.live.length
      ? `<section><h2>En vivo <small>${DB.live.length}</small></h2><div class="grid">${DB.live.map(liveCard).join('')}</div></section>`
      : ''}
    <section>
      <h2>Todos los partidos <small>${upcomingNow().length} en el calendario</small></h2>      <div class="grid">${cards || '<p class="hint">Sin partidos próximos.</p>'}</div>
      <p class="hint">${link('#/games', 'Ver todos los partidos del calendario →')}</p>
    </section>
    ${
      revisar.length
        ? `<section>
            <h2>Revisar <small>discrepancia anormal con el mercado</small></h2>
            <p class="hint">El modelo y Betplay no se parecen lo suficiente: normalmente es información que al modelo le falta (lesión, descanso, alineación). No se apuesta sin mirar la noticia antes.</p>
            <div class="grid">${revisar.map((pk) => betCard(pk, predMap.get(pk.gameId))).join('')}</div>
          </section>`
        : ''
    }
    <section>
      <h2>Ataque vs defensa</h2>
      <p class="hint">Cada punto es un equipo. Arriba a la izquierda es lo bueno: mucho ataque, poca defensa concedida.</p>
      ${scatterTeams(DB.teams)}
    </section>
    <section>
      <h2>Tabla</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>#</th><th>Equipo</th><th>Récord</th><th>Net</th><th>ORtg</th><th>DRtg</th><th>Pace</th></tr></thead>
        <tbody>${table}</tbody>
      </table></div>
      <p class="hint">${link('#/teams', 'Ver los 30 equipos →')}</p>
    </section>`;
}

function teamsView() {
  const rows = DB.teams
    .map(
      (t) => `<tr>
      <td>${logo(t.id, 16)} ${link(`#/team/${t.id}`, t.abbr, 'strong')} ${esc(t.name)}</td>
      <td>${t.gp}</td><td>${t.w}-${t.l}</td>
      <td class="heat" style="background:${pctHeat(t.pct.net)}">${n1(t.net)}</td>
      <td class="heat" style="background:${pctHeat(t.pct.ortg)}">${n1(t.ortg)}</td>
      <td class="heat" style="background:${pctHeat(t.pct.drtg)}">${n1(t.drtg)}</td>
      <td class="heat" style="background:${pctHeat(t.pct.pace)}">${n1(t.pace)}</td>
      <td class="heat" style="background:${pctHeat(t.pct.efg)}">${n1(t.efg)}</td>
      <td class="heat" style="background:${pctHeat(t.pct.tovPct)}">${n1(t.tovPct)}</td>
      <td class="heat" style="background:${pctHeat(t.pct.orbPct)}">${n1(t.orbPct)}</td>
      <td class="heat" style="background:${pctHeat(t.pct.ftr)}">${n1(t.ftr)}</td>
      <td>${t.last10.w}-${t.last10.l}</td>
      <td>${t.elo}</td>
    </tr>`,
    )
    .join('');
  return `
    <h2>Los 30 equipos</h2>
    <p class="hint">ORtg/DRtg por 100 posesiones estimadas del box. El color es el percentil dentro de la liga (verde = mejor).</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Equipo</th><th>PJ</th><th>Récord</th><th>Net</th><th>ORtg</th><th>DRtg</th><th>Pace</th><th>eFG%</th><th>TOV%</th><th>ORB%</th><th>FTr</th><th>Últ. 10</th><th>Elo</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
}

async function teamView(id) {
  const t = await loadTeam(id);
  const rolling = t.games
    .slice()
    .reverse()
    .map((g) => ({
      v: g.pts - g.oppPts,
      label: `${fmtDate(g.date)} ${g.home ? 'vs' : '@'} ${g.opp}`,
      x: fmtDate(g.date),
    }));
  const league = DB.meta.league;
  const factors = [
    { k: 'efg', label: 'eFG%', v: t.efg, lg: league.efg },
    { k: 'tovPct', label: 'TOV%', v: t.tovPct, lg: league.tovPct, invert: true },
    { k: 'orbPct', label: 'ORB%', v: t.orbPct, lg: league.orbPct },
    { k: 'ftr', label: 'FTr', v: t.ftr, lg: league.ftr },
  ];
  const factorBars = factors
    .map((f) => {
      const diff = f.invert ? f.lg - f.v : f.v - f.lg;
      return `<div class="factor">
        <div class="cmp-label">${f.label}</div>
        <div class="factor-bar"><span style="width:${Math.min(100, (f.v / (f.lg * 1.4)) * 100)}%"></span></div>
        <div class="rowline"><span>${n1(f.v)} · liga ${n1(f.lg)}</span><span class="${sign(diff)}">${diff > 0 ? '+' : ''}${n1(diff)}</span></div>
      </div>`;
    })
    .join('');
  const games = t.games
    .map(
      (g) => `<tr>
      <td>${fmtDate(g.date)}</td>
      <td>${g.home ? 'vs' : '@'} ${link(`#/team/${g.oppId}`, g.opp)}</td>
      <td class="${g.win ? 'pos' : 'neg'}">${g.win ? 'G' : 'P'}</td>
      <td>${g.pts}-${g.oppPts}</td>
      <td class="${sign(g.pts - g.oppPts)}">${g.pts - g.oppPts > 0 ? '+' : ''}${g.pts - g.oppPts}</td>
      <td>${link(`#/game/${g.id}`, 'ver')}</td>
    </tr>`,
    )
    .join('');
  const roster = t.roster
    .map((p) => `<tr><td>${link(`#/player/${p.id}`, p.name)}</td><td>${p.gp}</td><td>${n1(p.ppg)}</td><td>${n1(p.rpg)}</td><td>${n1(p.apg)}</td><td>${n1(p.ts)}</td></tr>`)
    .join('');

  return `
    <p class="crumbs">${link('#/teams', '← Equipos')}</p>
    <header class="team-head">
      <div class="team-title">
        ${logo(t.id, 44)}
        <div>
          <h2>${esc(t.name)}</h2>
          <p class="hint">${t.conference} · ${t.division} · ${t.w}-${t.l} (${pct(t.winPct, 1)}) · local ${t.home.w}-${t.home.l} · visitante ${t.away.w}-${t.away.l}</p>
          ${t.nextGame
            ? `<p class="hint">Próximo: ${t.nextGame.home ? 'vs' : '@'} ${esc(t.nextGame.opp)} el ${fmtTime(t.nextGame.date)}${t.restDays !== null ? ` · ${t.restDays} día(s) de descanso` : ''}</p>`
            : '<p class="hint">Sin próximo partido en el calendario ingestado.</p>'}
        </div>
      </div>
      <div class="tiles">
        <div><span>Net</span><b class="${sign(t.net)}">${n1(t.net)}</b></div>
        <div><span>ORtg</span><b>${n1(t.ortg)}</b></div>
        <div><span>DRtg</span><b>${n1(t.drtg)}</b></div>
        <div><span>Pace</span><b>${n1(t.pace)}</b></div>
        <div><span>Elo</span><b>${t.elo}</b></div>
        <div><span>Calidad/100</span><b class="${sign(t.shotQuality)}">${t.shotQuality > 0 ? '+' : ''}${(t.shotQuality * 100).toFixed(1)}</b></div>
      </div>
    </header>
    <section>
      <h2>Diferencia de puntos, últimos 15</h2>
      ${lineChart(rolling, { color: '#f5a524' })}
    </section>
    <section class="two">
      <div>
        <h2>Perfil · percentil de liga</h2>
        ${radar(t)}
      </div>
      <div>
        <h2>Four factors vs liga</h2>
        ${factorBars}
      </div>
    </section>
    <section>
      <h2>Posición en la liga (net rating)</h2>
      ${netStrip(t)}
    </section>
    <section>
      <h2>Mapa de tiro</h2>
      <p class="hint">Verde: por encima de la media de la liga en esa zona. Rojo: por debajo.</p>
      ${courtChart(t.shots, DB.leagueShots)}
    </section>
    <section>
      <h2>Últimos partidos</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Fecha</th><th>Rival</th><th></th><th>Marcador</th><th>±</th><th></th></tr></thead>
        <tbody>${games}</tbody>
      </table></div>
    </section>
    <section>
      <h2>Roster</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Jugador</th><th>PJ</th><th>PPG</th><th>RPG</th><th>APG</th><th>TS%</th></tr></thead>
        <tbody>${roster}</tbody>
      </table></div>
    </section>`;
}

function gameView(id) {
  const pred = DB.predictions.find((p) => p.id === id) ?? DB.live.find((p) => p.id === id);
  const g = DB.games.find((x) => x.id === id);
  if (!g && !pred) return `<p class="hint">Partido no encontrado. ${link('#/', 'Volver')}</p>`;
  const liveNow = DB.live.find((l) => l.id === id);

  if (pred) {
    const homeP = pred.p;
    const awayP = 1 - homeP;
    const fav = homeP >= 0.5 ? pred.home : pred.away;
    return `
      <p class="crumbs">${link('#/', '← Inicio')}</p>
      <h2>${esc(pred.away.name)} @ ${esc(pred.home.name)}</h2>
      ${liveNow
        ? `<div class="callout live-callout"><div class="verdict-big"><span class="dot"></span> EN VIVO · P${liveNow.period ?? '—'}${clockLabel(liveNow.clock) ? ` · ${clockLabel(liveNow.clock)}` : ''}</div>
             <div class="scoreline big"><span>${esc(pred.away.abbr)} <b>${liveNow.awayScore}</b></span><span><b>${liveNow.homeScore}</b> ${esc(pred.home.abbr)}</span></div>
             ${liveNow.pLive != null
               ? `<div class="rowline"><span>Probabilidad ahora (local)</span><span>${pct(liveNow.pLive, 1)}</span></div>`
               : ''}
             <p class="hint">Marcador del CDN de la NBA vía GitHub Actions. La probabilidad "previa" de abajo es la del salto inicial.</p></div>`
        : ''}
      <p class="hint">${esc(fmtTime(pred.date))} · sin lesiones ni alineaciones confirmadas</p>
      ${(() => {
        const pk = picksByGame().get(pred.id);
        if (!pk) {
          return `<div class="callout">
            <div class="label">A quién apostar</div>
            <div class="verdict-big">No apostar</div>
            <p class="hint">Sin cuota de Betplay para este partido, o sin ventaja suficiente sobre el mercado. Abajo está solo el pronóstico.</p>
          </div>`;
        }
        const [label, cls] = PICK_LABEL[pk.decision];
        const against = pk.sideAbbr !== fav.abbr;
        return `<div class="callout${cls === 'ok' ? ' bet-callout' : ''}">
          <div class="label">A quién apostar</div>
          <div class="rec ${cls}">${label}${pk.decision === 'apostar' ? ` · <b>${esc(pk.sideAbbr)} @ ${pk.odds}</b>` : ''}${staffBadge(pk)}</div>
          ${pk.decision === 'apostar' ? '' : `<div class="rowline"><span>Valor detectado en</span><span>${esc(pk.sideAbbr)} @ ${pk.odds}</span></div>`}
          <div class="rowline"><span>Gana</span><span>${pc0(pk.pModel)} de cada 100</span></div>
          <div class="rowline"><span>El mercado le da</span><span>${pc0(pk.pMarket)} de cada 100</span></div>
          <div class="rowline"><span>Ventaja (${esc(pk.sideAbbr)}) · banca</span><span>+${pk.edge} pp · ${pk.stake}%</span></div>
          ${against ? `<p class="hint caution">Vas contra el pronóstico: el modelo da ${pct(pk.pModel)} a ${esc(pk.sideAbbr)} y ${pct(1 - pk.pModel)} a ${esc(fav.abbr)}.</p>` : ''}
        </div>`;
      })()}
      <div class="callout">
        <div class="label">Pronóstico</div>
        <div class="verdict-big">Favorito: <b>${esc(nick(fav))}</b> por ${n1(Math.abs(pred.margin))}</div>
        ${probLine(pred)}
        <div class="rowline"><span>Probabilidad ${esc(fav.abbr)}</span><span>${pct(Math.max(homeP, awayP))}</span></div>
        <div class="rowline"><span>Total esperado</span><span>${n1(pred.total)}</span></div>
        <div class="rowline"><span>Margen 80 % (local)</span><span>${n1(pred.p10)} a ${n1(pred.p90)} · negativo = gana ${esc(pred.away.abbr)}</span></div>
      </div>
      ${marketBlock(oddsByGame().get(pred.id), pred.p, pred.margin, pred.total)}
      ${teamCompareBlock(pred.home.id, pred.away.id)}
      <h2>Distribución del margen</h2>
      ${normalCurve(pred.margin, pred.sigma)}
      <p class="hint">La línea blanca es empate. El área a la derecha es la probabilidad de victoria local.</p>
      <section class="two">
        <div>${link(`#/team/${pred.home.id}`, pred.home.name)}<div class="tiles">
          <div><span>Net</span><b>${n1(pred.home.net)}</b></div>
          <div><span>ORtg</span><b>${n1(pred.home.ortg)}</b></div>
          <div><span>DRtg</span><b>${n1(pred.home.drtg)}</b></div>
          <div><span>Elo</span><b>${pred.home.elo}</b></div>
        </div></div>
        <div>${link(`#/team/${pred.away.id}`, pred.away.name)}<div class="tiles">
          <div><span>Net</span><b>${n1(pred.away.net)}</b></div>
          <div><span>ORtg</span><b>${n1(pred.away.ortg)}</b></div>
          <div><span>DRtg</span><b>${n1(pred.away.drtg)}</b></div>
          <div><span>Elo</span><b>${pred.away.elo}</b></div>
        </div></div>
      </section>
      ${link(`#/compare?a=${pred.home.id}&b=${pred.away.id}`, 'Comparar los dos equipos →')}`;
  }

  const box = g.box
    .map(
      (b) => `<tr>
      <td>${link(`#/team/${b.team}`, b.abbr)}</td><td>${b.pts}</td><td>${b.fgm}-${b.fga}</td><td>${b.fg3m}-${b.fg3a}</td>
      <td>${b.ftm}-${b.fta}</td><td>${b.oreb}</td><td>${b.reb}</td><td>${b.ast}</td><td>${b.tov}</td><td>${n1(b.efg)}</td>
    </tr>`,
    )
    .join('');
  return `
    <p class="crumbs">${link('#/', '← Inicio')}</p>
    <h2>${esc(g.away.abbr)} ${g.away.score} — ${g.home.score} ${esc(g.home.abbr)}</h2>
    <p class="hint">${fmtDate(g.date, { weekday: 'long', day: '2-digit', month: 'long' })} · ${g.periods} periodos</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Equipo</th><th>PTS</th><th>TC</th><th>3P</th><th>TL</th><th>OREB</th><th>REB</th><th>AST</th><th>TOV</th><th>eFG%</th></tr></thead>
      <tbody>${box}</tbody>
    </table></div>
    <p class="hint">${link(`#/team/${g.home.id}`, 'Ver ' + g.home.abbr)} · ${link(`#/team/${g.away.id}`, 'Ver ' + g.away.abbr)}</p>`;
}

function compareView(params) {
  const teams = DB.teams;
  const aId = Number(params.get('a')) || teams[0]?.id;
  const bId = Number(params.get('b')) || teams[1]?.id;
  const a = teams.find((t) => t.id === aId) ?? teams[0];
  const b = teams.find((t) => t.id === bId) ?? teams[1];
  if (!a || !b) return '<p class="hint">Sin equipos.</p>';

  const opts = (sel) =>
    teams.map((t) => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.abbr)} — ${esc(t.name)}</option>`).join('');

  const pace = (a.pace + b.pace) / 2;
  const eloDiff = a.elo + 100 - b.elo;
  const model = DB.model;
  const eloMargin = model.elo.a + model.elo.b * eloDiff;
  const shrink = model.blend?.shrink_gp ?? 10;
  const trust = (t) => t.gp / (t.gp + shrink);
  const effMargin = ((a.net * trust(a) - b.net * trust(b)) * pace) / 100;
  const margin = 0.5 * eloMargin + 0.5 * effMargin;
  const p = Math.min(0.97, Math.max(0.03, 1 / (1 + Math.exp((-1.7 * margin) / model.sigma_margin))));
  const total = (pace * (a.ortg + b.ortg)) / 100;

  const h2h = DB.games.filter(
    (g) => (g.home.id === a.id && g.away.id === b.id) || (g.home.id === b.id && g.away.id === a.id),
  );

  const rows = [
    { key: 'net', label: 'Net rating' },
    { key: 'ortg', label: 'ORtg' },
    { key: 'drtg', label: 'DRtg' },
    { key: 'pace', label: 'Pace' },
    { key: 'efg', label: 'eFG%' },
    { key: 'tovPct', label: 'TOV%' },
    { key: 'orbPct', label: 'ORB%' },
    { key: 'ftr', label: 'FTr' },
  ];

  const fav = margin >= 0 ? a : b;
  return `
    <h2>Comparar equipos</h2>
    <div class="picker">
      <label>Local <select id="selA">${opts(a.id)}</select></label>
      <button id="swap" class="btn">⇄</button>
      <label>Visitante <select id="selB">${opts(b.id)}</select></label>
    </div>
    <div class="callout">
      <div class="label">Pronóstico</div>
      <div class="verdict-big">Favorito: <b>${esc(nick(fav))}</b> por ${n1(Math.abs(margin))}</div>
      <div class="rowline"><span>Probabilidad ${esc(a.abbr)} (local)</span><span>${pct(p)}</span></div>
      <div class="rowline"><span>Probabilidad ${esc(b.abbr)}</span><span>${pct(1 - p)}</span></div>
      <div class="rowline"><span>Total esperado</span><span>${n1(total)}</span></div>
      <div class="rowline"><span>Rango 80 % del margen</span><span>${n1(margin - 1.2816 * model.sigma_margin)} a ${n1(margin + 1.2816 * model.sigma_margin)}</span></div>
    </div>
    ${(() => {
      const pr = DB.stats?.pairs?.[`${Math.min(a.id, b.id)}|${Math.max(a.id, b.id)}`];
      if (!pr) return '';
      return `<p class="hint">Diferencia de net: <b>${pr.d > 0 ? '+' : ''}${pr.d}</b> con error estándar ${pr.se.toFixed(2)} · p = ${pr.p.toFixed(3)} · q (FDR, 435 contrastes) = ${pr.q?.toFixed(3) ?? '—'}. ${
        (pr.q ?? 1) < 0.05
          ? 'Significativa tras corregir por comparaciones múltiples.'
          : 'No significativa tras corregir por comparaciones múltiples: con esta muestra no se puede afirmar que uno sea mejor.'
      }</p>`;
    })()}
    ${marketBlock(oddsByPair(a, b), p, margin, total)}
    <section class="two">
      <div><h2>Estadística</h2>${barsCompare(a, b, rows)}</div>
      <div><h2>Distribución</h2>${normalCurve(margin, model.sigma_margin)}</div>
    </section>
    <section>
      <h2>Enfrentamientos esta temporada</h2>
      ${h2h.length
        ? `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Local</th><th>Visitante</th><th>Resultado</th><th></th></tr></thead><tbody>${h2h
            .map((g) => `<tr><td>${fmtDate(g.date)}</td><td>${link(`#/team/${g.home.id}`, g.home.abbr)}</td><td>${link(`#/team/${g.away.id}`, g.away.abbr)}</td><td>${g.home.score}-${g.away.score}</td><td>${link(`#/game/${g.id}`, 'ver')}</td></tr>`)
            .join('')}</tbody></table></div>`
        : '<p class="hint">No se han enfrentado todavía esta temporada.</p>'}
    </section>
    <section class="two">
      <div>${link(`#/team/${a.id}`, `${a.name} →`)}</div>
      <div>${link(`#/team/${b.id}`, `${b.name} →`)}</div>
    </section>`;
}

async function playerView(id) {
  const p = await loadPlayer(id);
  const t = teamById().get(p.teamId);
  const zones = p.zones
    .map(
      (z) => `<tr>
        <td>${esc(ZONE_LABEL[z.zone] ?? z.zone)}</td>
        <td>${z.att}</td><td>${z.made}</td><td>${n1(z.fg)}</td>
        <td>${z.pps.toFixed(2)}</td><td>${z.xpps.toFixed(2)}</td>
        <td class="${sign(z.pps - z.xpps)}">${((z.pps - z.xpps) * 100).toFixed(1)}</td>
      </tr>`,
    )
    .join('');
  const recent = p.recent
    .map(
      (g) => `<tr><td>${fmtDate(g.date)}</td><td>${esc(g.opp)}</td><td>${n1(g.min)}</td><td>${g.pts}</td><td>${g.reb}</td><td>${g.ast}</td></tr>`,
    )
    .join('');
  return `
    <p class="crumbs">${link('#/players', '← Jugadores')}${t ? ` · ${link(`#/team/${t.id}`, t.name)}` : ''}</p>
    <header class="player-head">
      ${headshot(p.id)}
      <div>
        <h2>${esc(p.name)}</h2>
        <p class="hint">${t ? link(`#/team/${t.id}`, t.name) : esc(p.team)} · ${p.gp} partidos · ${n1(p.mpg)} min por partido${p.from ? ` · NBA desde ${p.from}` : ''}</p>
        <div class="tiles">
          <div><span>PPG</span><b>${n1(p.ppg)}</b></div>
          <div><span>RPG</span><b>${n1(p.rpg)}</b></div>
          <div><span>APG</span><b>${n1(p.apg)}</b></div>
          <div><span>TS%</span><b>${n1(p.ts)}</b></div>
          <div><span>PPS</span><b>${p.pps.toFixed(2)}</b></div>
          <div><span>xPPS</span><b>${p.xpps.toFixed(2)}</b></div>
          <div><span>Calidad/100</span><b class="${sign(p.shotQuality)}">${p.shotQuality > 0 ? '+' : ''}${(p.shotQuality * 100).toFixed(1)}</b></div>
        </div>
      </div>
    </header>
    <section class="two">
      <div>
        <h2>Tiros por zona</h2>
        <p class="hint">xPPS = puntos esperados por tiro según la media de la liga en esa zona. Calidad = PPS − xPPS.</p>
        <div class="table-wrap"><table>
          <thead><tr><th>Zona</th><th>TC</th><th>Anot.</th><th>FG%</th><th>PPS</th><th>xPPS</th><th>±/100</th></tr></thead>
          <tbody>${zones || '<tr><td colspan="7">Sin tiros registrados.</td></tr>'}</tbody>
        </table></div>
      </div>
      <div>
        <h2>Mapa de tiro</h2>
        ${courtChart(p.shots, DB.leagueShots)}
      </div>
    </section>
    <section>
      <h2>Últimos 10 partidos</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Fecha</th><th>Rival</th><th>Min</th><th>PTS</th><th>REB</th><th>AST</th></tr></thead>
        <tbody>${recent || '<tr><td colspan="6">Sin partidos.</td></tr>'}</tbody>
      </table></div>
    </section>`;
}

function gamesView() {
  const groups = new Map();
  for (const p of upcomingNow()) {
    const key = new Date(p.date).toLocaleDateString('es', { weekday: 'long', day: '2-digit', month: 'long' });
    const arr = groups.get(key) ?? [];
    arr.push(p);
    groups.set(key, arr);
  }
  const blocks = [...groups]
    .map(([day, list]) => {
      const rows = list
        .map((p) => {
          const fav = p.p >= 0.5 ? p.home : p.away;
          return `<tr>
            <td>${esc(new Date(p.date).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }))}</td>
            <td>${logo(p.away.id, 16)} ${link(`#/team/${p.away.id}`, p.away.abbr)} @ ${logo(p.home.id, 16)} ${link(`#/team/${p.home.id}`, p.home.abbr)}</td>
            <td>${esc(fav.abbr)} ${pct(Math.max(p.p, 1 - p.p))}</td>
            <td>−${n1(Math.abs(p.margin))}</td>
            <td>${n1(p.total)}</td>
            <td>${link(`#/game/${p.id}`, 'ver')}</td>
          </tr>`;
        })
        .join('');
      return `<h2>${esc(day)}</h2><div class="table-wrap"><table>
        <thead><tr><th>Hora</th><th>Partido</th><th>Favorito</th><th>Margen</th><th>Total</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div>`;
    })
    .join('');
  return `<h2>Calendario</h2><p class="hint">${upcomingNow().length} partidos por jugar. Predicción previa al salto.</p>${blocks}`;
}

let playerSort = { key: 'ppg', dir: 'desc' };
let playerFilter = '';

const PLAYER_COLS = [
  { key: 'name', label: 'Jugador', text: true },
  { key: 'team', label: 'Equipo', text: true },
  { key: 'gp', label: 'PJ' },
  { key: 'mpg', label: 'MPG' },
  { key: 'ppg', label: 'PPG' },
  { key: 'rpg', label: 'RPG' },
  { key: 'apg', label: 'APG' },
  { key: 'spg', label: 'SPG' },
  { key: 'bpg', label: 'BPG' },
  { key: 'ts', label: 'TS%' },
  { key: 'tpPct', label: '3P%' },
  { key: 'ftPct', label: 'TL%' },
];

function playerRowsHtml() {
  const q = playerFilter.trim().toLowerCase();
  const list = DB.players.filter(
    (p) => !q || p.name.toLowerCase().includes(q) || p.team.toLowerCase().includes(q),
  );
  const sorted = [...list].sort((a, b) => {
    const va = a[playerSort.key];
    const vb = b[playerSort.key];
    if (typeof va === 'string' || typeof vb === 'string') {
      const r = String(va).localeCompare(String(vb));
      return playerSort.dir === 'asc' ? r : -r;
    }
    return playerSort.dir === 'asc' ? va - vb : vb - va;
  });
  return sorted
    .map(
      (p) => `<tr>
      <td>${link(`#/player/${p.id}`, p.name, 'strong')}</td>
      <td>${logo(p.teamId, 14)} ${link(`#/team/${p.teamId}`, p.team)}</td>
      <td>${p.gp}</td><td>${n1(p.mpg)}</td><td>${n1(p.ppg)}</td><td>${n1(p.rpg)}</td>
      <td>${n1(p.apg)}</td><td>${n1(p.spg)}</td><td>${n1(p.bpg)}</td>
      <td class="heat" style="background:${pctHeat(Math.min(100, (p.ts - 40) * 2.2))}">${n1(p.ts)}</td>
      <td>${n1(p.tpPct)}</td><td>${n1(p.ftPct)}</td>
    </tr>`,
    )
    .join('');
}

function playersView() {
  const ths = PLAYER_COLS.map(
    (c) => `<th data-key="${c.key}">${c.label}${playerSort.key === c.key ? (playerSort.dir === 'desc' ? ' ↓' : ' ↑') : ''}</th>`,
  ).join('');
  return `
    <h2>Jugadores <small>${DB.players.length} con más de 50 minutos</small></h2>
    <p class="hint">TS% = PTS / (2·(FGA + 0.44·FTA)). El color de TS% es relativo a la liga. Clic en una columna para ordenar.</p>
    <input id="playerSearch" class="search" placeholder="Buscar jugador o equipo…" value="${esc(playerFilter)}" aria-label="Buscar jugador">
    <div class="table-wrap"><table id="playersTable">
      <thead><tr>${ths}</tr></thead>
      <tbody id="playersBody">${playerRowsHtml()}</tbody>
    </table></div>`;
}

function bindPlayers() {
  document.querySelectorAll('#playersTable th[data-key]').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.key;
      playerSort = { key, dir: playerSort.key === key && playerSort.dir === 'desc' ? 'asc' : 'desc' };
      const tbody = $('#playersBody');
      if (tbody) tbody.innerHTML = playerRowsHtml();
      document.querySelectorAll('#playersTable th[data-key]').forEach((h) => {
        h.textContent = PLAYER_COLS.find((c) => c.key === h.dataset.key)?.label ?? h.textContent;
        if (h.dataset.key === playerSort.key) h.textContent += playerSort.dir === 'desc' ? ' ↓' : ' ↑';
      });
    });
  });
  const search = $('#playerSearch');
  if (search) {
    search.addEventListener('input', (e) => {
      playerFilter = e.target.value;
      const tbody = $('#playersBody');
      if (tbody) tbody.innerHTML = playerRowsHtml();
    });
    if (playerFilter) {
      search.focus();
      search.setSelectionRange(search.value.length, search.value.length);
    }
  }
}

function verificationBlock() {
  const v = DB.verification;
  if (!v) return '';
  if (v.error) {
    return `<h2>Verificación fuera de muestra</h2>
      <div class="notice">La verificación falló al generarse (${esc(fmtTime(v.generated_at))}). Error publicado para poder diagnosticarlo sin acceso a los logs:</div>
      <pre class="error">${esc(v.error)}</pre>`;
  }
  const rows = (v.seasons ?? [])
    .map(
      (s) => `<tr>
      <td>${esc(s.season)}</td><td>${s.games}</td>
      <td>${n3(s.brier)}</td><td>${pct(s.accuracy, 1)}</td><td>±${n1(s.sigma)}</td>
      <td>${s.b70 ? `${pct(s.b70.hit)} <small>(${s.b70.n})</small>` : '—'}</td>
      <td>${s.b80 ? `${pct(s.b80.hit)} <small>(${s.b80.n})</small>` : '—'}</td>
    </tr>`,
    )
    .join('');
  const carry = (v.carryover ?? [])
    .map((c) => `<tr><td>${c.regression.toFixed(2)}</td><td>${n3(c.logloss)}</td><td>${n3(c.brier)}</td><td>${pct(c.accuracy, 1)}</td></tr>`)
    .join('');
  const clv = v.clv
    ? `Contra el cierre: ${v.clv.picks} picks, CLV mediano ${v.clv.median} pp, mejor precio ${v.clv.better}/${v.clv.picks}.`
    : '';
  return `<h2>Verificación fuera de muestra <small>${esc(fmtTime(v.generated_at))}</small></h2>
    <p class="hint">Cada temporada se predice antes de cada partido, con coeficientes y σ estimados solo con partidos anteriores. Se recalcula en cada actualización: no está escrito a mano.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Temporada</th><th>Partidos</th><th>Brier</th><th>Acierto</th><th>σ</th><th>≥70 %</th><th>≥80 %</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    ${
      carry
        ? `<h2>Arrastre del Elo entre temporadas</h2>
      <p class="hint">Cuánto se olvida el Elo al cambiar de temporada; se evalúa solo la temporada en curso. ${esc(clv)}</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Regresión</th><th>Log loss</th><th>Brier</th><th>Acierto</th></tr></thead>
        <tbody>${carry}</tbody>
      </table></div>`
        : ''
    }`;
}

function modelView() {
  const m = DB.model;
  const wf = m.walk_forward ?? m.elo_walk_forward;
  return `
    <h2>${esc(m.name)}</h2>
    <div class="tiles">
      <div><span>n</span><b>${m.sample}</b></div>
      <div><span>Brier</span><b>${wf.brier}</b></div>
      <div><span>Acierto</span><b>${pct(wf.accuracy, 1)}</b></div>
      <div><span>σ margen</span><b>±${n1(m.sigma_margin)}</b></div>
    </div>
    <p class="hint">${esc(m.blend.formula)}</p>
    <p class="hint">${esc(wf.note)}</p>
    <h2>Límites</h2>
    <ul>${m.limitations.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
    <h2>Calibración (walk-forward)</h2>
    <p class="hint">Cada punto es un tramo de probabilidad. Si el modelo dice 60 %, el resultado real debería rondar el 60 %. La diagonal es la perfección.</p>
    ${calibrationChart(wf.calibration)}
    ${verificationBlock()}
    <h2>Qué significa el rango 80 %</h2>
    <p class="hint">Si el modelo dice −3,0 ± ${n1(m.sigma_margin)}, el 80 % de los resultados reales cae entre ${n1(-3 - 1.2816 * m.sigma_margin)} y ${n1(-3 + 1.2816 * m.sigma_margin)}. Un favorito claro sigue perdiendo 1 de cada 5 veces.</p>`;
}

function dataView() {
  const m = DB.meta;
  return `
    <h2>Salud de datos</h2>
    <div class="tiles">
      <div><span>Temporada</span><b>${esc(m.season)}</b></div>
      <div><span>Partidos en BD</span><b>${m.games_in_db}</b></div>
      <div><span>Regular válidos</span><b>${m.regular_games}</b></div>
      <div><span>Temporada jugada</span><b>${pct(m.coverage, 1)}</b></div>
      <div><span>Docs crudos</span><b>${m.source_docs}</b></div>
      <div><span>Checks</span><b>${m.checks_latest_run - m.checks_failed}/${m.checks_latest_run}</b></div>
    </div>
    <p class="hint">${m.quarantine.length
      ? `En cuarentena: ${m.quarantine.map((q) => `<code>${esc(q.game_id)}</code> (${esc(q.checks.join(', '))})`).join(' · ')}`
      : 'Ningún partido en cuarentena.'}</p>
    <h2>Fuentes</h2>
    <div class="table-wrap"><table>
      <thead><tr><th>id</th><th>Fuente</th><th>Estado</th><th>Licencia</th><th>Notas</th></tr></thead>
      <tbody>${DB.sources
        .map((s) => `<tr><td><strong>${esc(s.id)}</strong></td><td>${esc(s.name)}</td><td>${esc(s.status)}</td><td>${esc(s.license)}</td><td class="left">${esc(s.notes ?? '')}</td></tr>`)
        .join('')}</tbody>
    </table></div>
    <p class="hint">Versión de métricas: ${esc(m.metrics_version)}</p>
    ${DB.odds
      ? `<p class="hint">Cuotas: ${esc(DB.odds.book)} · capturadas ${esc(fmtTime(DB.odds.captured_at))} · ${DB.odds.matched}/${DB.odds.games.length} partidos casados con el calendario.</p>`
      : '<p class="hint">Sin cuotas cargadas.</p>'}
    ${DB.picks
      ? `<p class="hint">Picks: ${DB.picks.counts.apostar} apostar · ${DB.picks.counts.revisar} revisar · ${DB.picks.counts.no_apostar} no apostar. Regla: ventaja ${DB.picks.rule.edge_min_pp}–${DB.picks.rule.edge_max_pp} pp, stake máximo ${DB.picks.rule.stake_cap_pct}%.</p>`
      : ''}`;
}

// ------------------------------------------------------------------ router

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  return { parts, params: new URLSearchParams(query ?? '') };
}

async function render(skipScroll = false) {
  const { parts, params } = parseHash();
  const view = parts[0] ?? 'home';
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === view));
  if (!skipScroll) window.scrollTo(0, 0);
  try {
    if (view === 'team' && parts[1]) app.innerHTML = await teamView(Number(parts[1]));
    else if (view === 'player' && parts[1]) app.innerHTML = await playerView(Number(parts[1]));
    else if (view === 'game' && parts[1]) app.innerHTML = gameView(parts[1]);
    else if (view === 'compare') {
      app.innerHTML = compareView(params);
      $('#selA').addEventListener('change', (e) => {
        location.hash = `#/compare?a=${e.target.value}&b=${$('#selB').value}`;
      });
      $('#selB').addEventListener('change', (e) => {
        location.hash = `#/compare?a=${$('#selA').value}&b=${e.target.value}`;
      });
      $('#swap').addEventListener('click', () => {
        location.hash = `#/compare?a=${$('#selB').value}&b=${$('#selA').value}`;
      });
    } else if (view === 'games') app.innerHTML = gamesView();
    else if (view === 'teams') app.innerHTML = teamsView();
    else if (view === 'players') { app.innerHTML = playersView(); bindPlayers(); }
    else if (view === 'model') app.innerHTML = modelView();
    else if (view === 'science') app.innerHTML = scienceView();
    else if (view === 'data') app.innerHTML = dataView();
    else app.innerHTML = homeView();
  } catch (err) {
    app.innerHTML = `<div class="notice">Error: ${esc(err.message)}</div>`;
  }
}

window.addEventListener('hashchange', render);

let liveTimer = null;

// Proxy CORS propio (Cloudflare Worker, workers/live-proxy.js): 15 s.
// Si está vacío, se usa el snapshot de GitHub Actions (~10 min).
const LIVE_PROXY = 'https://sabermetria-live.magiacaoticapractica.workers.dev';
const LIVE_POLL_MS = LIVE_PROXY ? 15000 : 60000;

const ABBR_ALIAS = { WSH: 'WAS', SA: 'SAS', NY: 'NYK', GS: 'GSW', NO: 'NOP', UTAH: 'UTA', BRO: 'BKN', PHO: 'PHX' };
const normAbbr = (a) => ABBR_ALIAS[a] ?? a;
const gameKey = (x) => `${x.away.abbr}@${x.home.abbr}`;

function clockToPt(clock) {
  const m = /^(\d+):(\d+)$/.exec(clock ?? '');
  if (!m) return '';
  return `PT${Number(m[1])}M${Number(m[2])}.00S`;
}

async function fetchProxyLive() {
  const res = await fetch(`${LIVE_PROXY}/?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`proxy ${res.status}`);
  const body = await res.json();
  const known = new Map([...DB.live, ...DB.predictions].map((x) => [gameKey(x), x]));
  const games = (body.games ?? []).map((g) => {
    const [away, home] = String(g.k ?? '').split('@').map(normAbbr);
    const key = `${away}@${home}`;
    const local = known.get(key);
    const secs = (() => {
      const m = /^(\d+):(\d+)$/.exec(g.c ?? '');
      return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
    })();
    const live = g.s === 'live';
    return {
      id: local?.id ?? key,
      key,
      hasPregame: Boolean(local),
      state: g.s === 'live' ? 'in_progress' : g.s === 'final' ? 'final' : 'scheduled',
      period: g.p,
      clock: clockToPt(g.c),
      clockSeconds: secs,
      homeScore: g.h,
      awayScore: g.a,
      marginPregame: local?.margin ?? 0,
      pLive: live ? inGameProb(local?.margin ?? 0, g.h, g.a, g.p, secs) : null,
    };
  });
  return { generated_at: body.generated_at ?? new Date().toISOString(), games };
}

function inGameProb(pregameMargin, home, away, period, clock) {
  const periodLen = period <= 4 ? 720 : 300;
  const elapsed = period <= 4 ? (period - 1) * 720 + (720 - clock) : 2880 + (period - 5) * 300 + (300 - clock);
  const total = 2880 + Math.max(0, period - 4) * 300;
  const remaining = Math.max(1, total - elapsed);
  const share = remaining / total;
  const mu = pregameMargin * share;
  const sigma = (DB.model?.sigma_margin ?? 12.2) * Math.sqrt(Math.max(0.01, share));
  const z = (home - away + mu) / sigma;
  return +Math.min(0.99, Math.max(0.01, 1 / (1 + Math.exp(-1.702 * z)))).toFixed(3);
}

function parseClockSeconds(v) {
  const m = /^PT(\d+)M([\d.]+)S$/.exec(v ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

async function pollLive() {
  try {
    const j = LIVE_PROXY
      ? await fetchProxyLive()
      : await (async () => {
          const r = await fetch(`data/live-live.json?t=${Date.now()}`, { cache: 'no-store' });
          if (!r.ok) return null;
          return r.json();
        })();
    if (!j) return;
    DB.liveLive = j;
    const map = new Map(j.games.map((g) => [g.id, g]));

    // los partidos que terminan salen de "en vivo"; los que empiezan entran desde el calendario
    const running = new Set(j.games.filter((g) => g.state === 'in_progress').map((g) => g.id));
    DB.live = DB.live.filter((l) => running.has(l.id));
    for (const g of j.games) {
      if (g.state !== 'in_progress' || DB.live.some((l) => l.id === g.id)) continue;
      const pred = DB.predictions.find((p) => p.id === g.id);
      const [awayAbbr, homeAbbr] = String(g.key ?? '').split('@');
      if (pred) {
        DB.live.push({ ...pred, homeScore: g.homeScore, awayScore: g.awayScore, period: g.period, clock: g.clock, pLive: g.pLive, hasPregame: true });
      } else {
        DB.live.push({
          id: g.id,
          home: { id: 0, abbr: homeAbbr, name: homeAbbr },
          away: { id: 0, abbr: awayAbbr, name: awayAbbr },
          p: 0.5,
          margin: 0,
          hasPregame: false,
          homeScore: g.homeScore,
          awayScore: g.awayScore,
          period: g.period,
          clock: g.clock,
          pLive: g.pLive,
        });
      }
    }

    for (const l of DB.live) {
      const g = map.get(l.id);
      if (!g) continue;
      l.homeScore = g.homeScore;
      l.awayScore = g.awayScore;
      l.period = g.period;
      l.clock = g.clock;
      l.pLive = g.pLive;
    }
    const age = Math.max(0, Math.round((Date.now() - Date.parse(j.generated_at)) / 1000));
    const badge = $('#liveBadge');
    if (badge) {
      badge.hidden = false;
      const stale = age > 900;
      badge.classList.toggle('stale', stale);
      badge.textContent = stale
        ? `marcador de hace ${Math.round(age / 60)} min`
        : `en vivo · hace ${age < 60 ? `${age}s` : `${Math.round(age / 60)}m`}`;
      badge.title = `Último marcador: ${new Date(j.generated_at).toLocaleString('es')}`;
    }
    const { parts } = parseHash();
    const view = parts[0] ?? 'home';
    if (view === 'home' || (view === 'game' && DB.live.some((x) => x.id === parts[1]))) await render(true);
  } catch {
    /* sin conexión: se queda el snapshot estático */
  }
}

function startLive() {
  pollLive();
  liveTimer = setInterval(() => {
    if (!document.hidden) pollLive();
  }, LIVE_POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pollLive();
  });
  void liveTimer;
}

loadCore()
  .then(() => {
    render();
    startLive();
  })
  .catch((err) => {
    app.innerHTML = `<div class="notice">No se pudieron cargar los datos: ${esc(err.message)}</div>`;
  });
