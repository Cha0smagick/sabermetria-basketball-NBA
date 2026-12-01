const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (v, d = 1) => (v === null || v === undefined || Number.isNaN(Number(v)) ? '—' : Number(v).toFixed(d));

const state = { teams: [], players: [], predictions: [], recent: [], model: null, meta: null, sources: [] };

function fmtDate(iso) {
  const d = new Date(iso);
  return d.toLocaleString('es', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function signClass(v) {
  return v > 0 ? 'pos' : v < 0 ? 'neg' : '';
}

function renderPrediction(p) {
  const homeProb = p.p;
  const awayProb = 1 - p.p;
  const fav = homeProb >= 0.5 ? p.home : p.away;
  return `<article class="card">
    <div class="when">${esc(fmtDate(p.date))}</div>
    <div class="matchup">
      <span class="team">${esc(p.away.abbr)} <small>@</small> ${esc(p.home.abbr)}</span>
      <span class="prob">${(Math.max(homeProb, awayProb) * 100).toFixed(0)}%</span>
    </div>
    <div class="rowline"><span>Favorito</span><span class="pill">${esc(fav.abbr)}</span></div>
    <div class="rowline"><span>Margen esperado</span><span>${esc(fav.abbr)} <span class="${signClass(-Math.abs(p.margin))}">−${num(Math.abs(p.margin))}</span></span></div>
    <div class="rowline"><span>Total esperado</span><span>${num(p.total)} pts</span></div>
    <div class="rowline"><span>Victoria local</span><span>${(homeProb * 100).toFixed(1)}%</span></div>
    <div class="rowline"><span>Incertidumbre (σ)</span><span>±${num(p.sigma)} pts</span></div>
  </article>`;
}

function renderRecent(g) {
  const homeWon = g.hs > g.as;
  return `<article class="card">
    <div class="when">${esc(fmtDate(g.date))}</div>
    <div class="matchup">
      <span class="team">${esc(g.away)} ${g.as}</span>
      <span class="team">${esc(g.home)} ${g.hs}</span>
    </div>
    <div class="rowline"><span>Ganó</span><span class="pill">${esc(homeWon ? g.home : g.away)}</span></div>
  </article>`;
}

function table(headers, rows, key) {
  const ths = headers.map((h) => `<th data-key="${h.key}" data-dir="desc">${esc(h.label)}</th>`).join('');
  const body = rows.map((r) => `<tr>${headers.map((h) => `<td class="${h.cls ? h.cls(r) : ''}">${h.render ? h.render(r) : esc(r[h.key])}</td>`).join('')}</tr>`).join('');
  return `<thead><tr>${ths}</tr></thead><tbody>${body}</tbody>`;
}

let teamSort = { key: 'net', dir: 'desc' };
function renderTeams() {
  const rows = [...state.teams].sort((a, b) => {
    const va = a[teamSort.key], vb = b[teamSort.key];
    return teamSort.dir === 'desc' ? vb - va : va - vb;
  });
  const headers = [
    { key: 'name', label: 'Equipo', render: (r) => `<strong>${esc(r.abbr)}</strong> ${esc(r.name)}` },
    { key: 'gp', label: 'PJ', render: (r) => r.gp },
    { key: 'winPct', label: 'Récord', render: (r) => `${r.w}-${r.l}` },
    { key: 'net', label: 'Net', cls: (r) => signClass(r.net), render: (r) => num(r.net) },
    { key: 'ortg', label: 'ORtg', render: (r) => num(r.ortg) },
    { key: 'drtg', label: 'DRtg', render: (r) => num(r.drtg) },
    { key: 'pace', label: 'Pace', render: (r) => num(r.pace) },
    { key: 'efg', label: 'eFG%', render: (r) => num(r.efg) },
    { key: 'tovPct', label: 'TOV%', render: (r) => num(r.tovPct) },
    { key: 'orbPct', label: 'ORB%', render: (r) => num(r.orbPct) },
    { key: 'ftr', label: 'FTr', render: (r) => num(r.ftr) },
    { key: 'last10', label: 'Últ. 10', render: (r) => `${r.last10.w}-${r.last10.l}` },
    { key: 'elo', label: 'Elo', render: (r) => r.elo },
  ];
  const el = $('#teamsTable');
  el.innerHTML = table(headers, rows);
  el.querySelectorAll('th').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.key;
      teamSort = { key, dir: teamSort.key === key && teamSort.dir === 'desc' ? 'asc' : 'desc' };
      renderTeams();
    });
  });
}

function renderPlayers() {
  const headers = [
    { key: 'name', label: 'Jugador', render: (r) => esc(r.name) },
    { key: 'team', label: 'Equipo', render: (r) => esc(r.team) },
    { key: 'gp', label: 'PJ', render: (r) => r.gp },
    { key: 'mpg', label: 'MPG', render: (r) => num(r.mpg) },
    { key: 'ppg', label: 'PPG', render: (r) => num(r.ppg) },
    { key: 'rpg', label: 'RPG', render: (r) => num(r.rpg) },
    { key: 'apg', label: 'APG', render: (r) => num(r.apg) },
    { key: 'spg', label: 'SPG', render: (r) => num(r.spg, 2) },
    { key: 'bpg', label: 'BPG', render: (r) => num(r.bpg, 2) },
    { key: 'ts', label: 'TS%', render: (r) => num(r.ts) },
    { key: 'tpPct', label: '3P%', render: (r) => num(r.tpPct) },
    { key: 'ftPct', label: 'TL%', render: (r) => num(r.ftPct) },
  ];
  $('#playersTable').innerHTML = table(headers, state.players);
}

function renderModel() {
  const m = state.model;
  if (!m) return;
  const kpis = [
    ['n (partidos)', m.sample],
    ['Brier Elo (walk-forward)', num(m.elo_walk_forward.brier, 4)],
    ['Acierto Elo', `${(m.elo_walk_forward.accuracy * 100).toFixed(1)}%`],
    ['σ margen', `±${num(m.sigma_margin)} pts`],
  ];
  $('#modelBox').innerHTML = `
    <div class="kv">${kpis.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
    <p class="hint" style="margin-top:14px">${esc(m.blend)}</p>
    <ul>${m.limitations.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
  `;
}

function renderMeta() {
  const m = state.meta;
  if (!m) return;
  const kpis = [
    ['Temporada', m.season],
    ['Partidos en BD', m.games_in_db],
    ['Partidos regular', `${m.regular_games} / ${m.documented_games}`],
    ['Temporada jugada', `${(m.coverage * 100).toFixed(1)}%`],
    ['Docs crudos', m.source_docs],
    ['Checks (última pasada)', `${m.checks_latest_run - m.checks_failed}/${m.checks_latest_run}`],
  ];
  $('#metaBox').innerHTML = `<div class="kv">${kpis.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>` +
    (m.quarantine?.length
      ? `<p class="hint" style="margin-top:14px">En cuarentena (excluidos de métricas y predicciones): ${m.quarantine.map((q) => `<code>${esc(q.game_id)}</code> (${esc(q.checks.join(', '))})`).join(' · ')}</p>`
      : '<p class="hint" style="margin-top:14px">Ningún partido en cuarentena.</p>');

  const rows = state.sources.map((s) => `<tr>
    <td><strong>${esc(s.id)}</strong></td><td>${esc(s.name)}</td>
    <td>${esc(s.status)}</td><td>${esc(s.license)}</td><td style="text-align:left">${esc(s.notes ?? '')}</td>
  </tr>`).join('');
  $('#sourcesTable').innerHTML = `<thead><tr><th>id</th><th>Fuente</th><th>Estado</th><th>Licencia</th><th>Notas</th></tr></thead><tbody>${rows}</tbody>`;
}

function renderAll() {
  $('#seasonBadge').textContent = `temporada ${state.meta?.season ?? '—'}`;
  $('#updatedBadge').textContent = `actualizado ${state.meta ? fmtDate(state.meta.generated_at) : '—'}`;
  $('#todayNotice').textContent = state.predictions.length
    ? `Predicciones del baseline v0 (Elo + eficiencia). Sin lesiones ni lineups: eso las hace menos fiables, no más.`
    : 'No hay partidos próximos en el calendario ingestado.';
  $('#predictions').innerHTML = state.predictions.map(renderPrediction).join('') || '<p class="hint">Sin partidos.</p>';
  $('#recent').innerHTML = state.recent.map(renderRecent).join('');
  renderTeams();
  renderPlayers();
  renderModel();
  renderMeta();
}

function setupTabs() {
  $('#tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    document.querySelector(`#tab-${btn.dataset.tab}`).classList.add('active');
  });
}

async function load() {
  const files = ['meta', 'teams', 'players', 'predictions', 'recent', 'model', 'sources'];
  const results = await Promise.all(
    files.map(async (f) => {
      const res = await fetch(`data/${f}.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`${f}.json: ${res.status}`);
      return [f, await res.json()];
    }),
  );
  for (const [key, value] of results) state[key] = value;
  renderAll();
}

setupTabs();
load().catch((err) => {
  document.body.insertAdjacentHTML(
    'afterbegin',
    `<div class="notice" style="margin:16px">No se pudieron cargar los datos: ${esc(err.message)}</div>`,
  );
});
