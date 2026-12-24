/* WebPlayer — IPTV (Xtream) + P2P híbrido. Sem dependências de build. */
import { Player, preloadEngines, IOS } from './player.js?v=0.5.2';
import { I } from './icons.js?v=0.1.7';

/* ============================== ESTADO ============================== */
const LS = {
  get(k, d) { try { const v = localStorage.getItem('wp_' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('wp_' + k, JSON.stringify(v)); } catch {} },
  size(k) { try { return (localStorage.getItem('wp_' + k) || '').length; } catch { return 0; } },
};

const S = {
  cfg: {},
  user: null,
  prefs: LS.get('prefs', null),
  favs: LS.get('favs', { live: [], movie: [], series: [] }),
  cont: LS.get('cont', { movie: [], series: [] }),   // "continue assistindo"
  prog: LS.get('prog', {}),                          // progresso por item: m<ID> / e<ID>
  memo: new Map(), inflight: new Map(),
  live: { cat: null, list: [], sel: null, player: null },
  grid: { type: null, cat: null, list: [], shown: 0, filter: '' },
  games: { list: null, at: 0, sel: null, player: null, timer: null },
};
const save = (k) => LS.set(k, S[k]);

/* ============================== UTIL ============================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bg = (u) => (u ? `background-image:url('${String(u).replace(/["'\\\n\r()<>]/g, encodeURIComponent)}')` : '');
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const b64 = (s) => { try { return new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))); } catch { return s || ''; } };
const fmtBytes = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`);
const dateBR = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');
const ADULT = /(adult|xxx|\+ ?18|18 ?\+|adulto|porn)/i;
const adultQ = () => (S.prefs.adultBlock ? { adult: 1 } : {});

function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), ms);
}

function deviceKey() {
  let k = LS.get('dk', null);
  if (!k) { k = (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); })); LS.set('dk', k); }
  return k;
}

function logoHTML(cls = 'logo') {
  if (S.cfg.logo) return `<img class="${cls}" src="${esc(S.cfg.logo)}" alt="">`;
  return `<svg class="${cls}" viewBox="0 0 64 64"><defs><linearGradient id="lg${cls}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b2a6e"/><stop offset="1" stop-color="#c13584"/></linearGradient></defs>
  <path d="M18 9c-4-2-9 1-9 6v34c0 5 5 8 9 6l31-17c4-2 4-8 0-10z" fill="url(#lg${cls})"/>
  <path d="M27 24c4 2 4 14 0 16M33 20c7 4 7 20 0 24" stroke="#f5b81c" stroke-width="3.4" fill="none" stroke-linecap="round"/></svg>`;
}

function tagOf(name) {
  if (/\[?\bcam\b\]?|cinema/i.test(name)) return 'CINEMA';
  if (/\[l\]|\bleg(endado)?\b/i.test(name)) return 'LEGENDADO';
  return '';
}
const cleanName = (n) => String(n || '').replace(/\s*\[(l|cam|leg|dub)\]\s*/ig, ' ').trim();

/* ============================== CARREGAMENTO ============================== */
function splash(text) {
  let el = $('#splash');
  if (!el) {
    el = document.createElement('div'); el.id = 'splash';
    el.innerHTML = `<div class="sp-in"><div class="sp-logo"></div><div class="sp-bar"><i></i></div><div class="sp-txt"><span></span><em><b>•</b><b>•</b><b>•</b></em></div></div>`;
    document.body.appendChild(el);
  }
  $('.sp-logo', el).innerHTML = logoHTML('sp-img');
  $('.sp-txt span', el).textContent = text;
  el.classList.remove('out');
}
function splashOut() { const el = $('#splash'); if (el) { el.classList.add('out'); setTimeout(() => el.remove(), 450); } }

let busyN = 0;
function busy(on) {
  busyN = Math.max(0, busyN + (on ? 1 : -1));
  document.body.classList.toggle('busy', busyN > 0);
}

/* ============================== API ==============================
   No app com interface própria (como o Spark) a página abre do aparelho e fala com o servidor por API:
   API_BASE é o endereço do servidor e a sessão vai num token (cabeçalho), não em cookie. */
const API_BASE = (() => { try { return window.AndroidApp && window.AndroidApp.apiBase ? String(window.AndroidApp.apiBase()) : ''; } catch { return ''; } })();
const LOCAL_APP = !!API_BASE;
const store = { get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} } };
/** Endereço completo de algo do servidor (no app a página não está no servidor). */
const srv = (u) => (u ? new URL(u, API_BASE || location.href).href : '');
window.__apiBase = API_BASE;

async function api(action, params = {}, body, quiet) {
  const qs = new URLSearchParams({ action, ...params });
  const headers = body ? { 'Content-Type': 'application/json' } : {};
  if (LOCAL_APP) { headers['X-Velox-App'] = '1'; const t = store.get('velox_tok'), m = store.get('velox_rem'); if (t) headers['X-App-Token'] = t; if (m) headers['X-App-Remember'] = m; }
  const r = await fetch(API_BASE + 'api.php?' + qs, body
    ? { method: 'POST', headers, body: JSON.stringify(body), credentials: 'same-origin' }
    : { headers, credentials: 'same-origin' });
  if (LOCAL_APP) { const t = r.headers.get('X-App-Token'), m = r.headers.get('X-App-Remember'); if (t) store.set('velox_tok', t); if (m) store.set('velox_rem', m); }
  let j = null; try { j = await r.json(); } catch {}
  if (j && j.expired && action !== 'login') { const er = Object.assign(new Error(j.error), { expired: true }); if (quiet) throw er; S.user = null; showExpired(j.error); throw er; }
  if (quiet && !r.ok) throw new Error(j?.error || `Erro ${r.status}`);
  if (r.status === 401 && action !== 'login') { S.user = null; go('#/login', true); throw new Error(j?.error || 'Sessão expirada'); }
  if (!r.ok) throw new Error(j?.error || `Erro ${r.status}`);
  return j;
}

/** Chamada com memo em memória e sem requisições duplicadas. */
function cached(key, fn, ttl = 0) {
  const m = S.memo.get(key);
  if (m && (!ttl || Date.now() - m.t < ttl)) return Promise.resolve(m.v);
  if (S.inflight.has(key)) return S.inflight.get(key);
  const p = fn().then((v) => { S.memo.set(key, { v, t: Date.now() }); S.inflight.delete(key); return v; })
    .catch((e) => { S.inflight.delete(key); throw e; });
  S.inflight.set(key, p);
  return p;
}
const xc = (a, params = {}) => cached('xc|' + a + '|' + new URLSearchParams(params), () => api('xc', { a, ...params }));

const TYPES = {
  live:   { cats: 'get_live_categories',   list: 'get_live_streams', id: 'stream_id', img: 'stream_icon' },
  movie:  { cats: 'get_vod_categories',    list: 'get_vod_streams',  id: 'stream_id', img: 'stream_icon' },
  series: { cats: 'get_series_categories', list: 'get_series',       id: 'series_id', img: 'cover' },
};

async function cats(type) {
  const list = await xc(TYPES[type].cats);
  const arr = Array.isArray(list) ? list : [];
  return S.prefs.adultBlock ? arr.filter((c) => !ADULT.test(c.category_name)) : arr;
}
async function items(type, catId) {
  const list = await xc(TYPES[type].list, catId ? { category_id: catId } : {});
  let arr = Array.isArray(list) ? list : [];
  if (S.prefs.adultBlock && !catId) {
    const bad = new Set((await xc(TYPES[type].cats) || []).filter((c) => ADULT.test(c.category_name)).map((c) => String(c.category_id)));
    arr = arr.filter((x) => !bad.has(String(x.category_id)));
  }
  return arr;
}
const loadGames = (force) => S.cfg.games_on && !(S.user && S.user.review) ? cached('games', () => api('games').then((r) => (r.need_client ? clientGames(r) : r.games || [])), force ? 1 : 60000) : Promise.resolve([]);

/* O servidor não alcança a fonte de placar (bloqueio do provedor): o próprio app/navegador busca
   o placar de cada liga, envia ao servidor e ele monta os jogos com os canais da lista. */
const slimBoard = (j) => ({
  leagues: (j.leagues || []).slice(0, 1).map((l) => ({ name: l.name, logos: (l.logos || []).slice(0, 1).map((x) => ({ href: x.href })) })),
  events: (j.events || []).map((e) => ({ id: e.id, date: e.date, status: e.status, competitions: (e.competitions || []).slice(0, 1).map((c) => ({
    date: c.date, status: c.status, broadcasts: (c.broadcasts || []).map((b) => ({ names: b.names })), geoBroadcasts: (c.geoBroadcasts || []).map((b) => ({ media: b.media && { shortName: b.media.shortName } })),
    competitors: (c.competitors || []).map((t) => ({ homeAway: t.homeAway, score: t.score, team: t.team && { id: t.team.id, displayName: t.team.displayName, name: t.team.name, abbreviation: t.team.abbreviation, logo: t.team.logo, logos: (t.team.logos || []).slice(0, 1) } })),
    details: (c.details || []).map((d) => ({ type: d.type && { text: d.type.text }, redCard: d.redCard, yellowCard: d.yellowCard, scoringPlay: d.scoringPlay, ownGoal: d.ownGoal, penaltyKick: d.penaltyKick, clock: d.clock && { displayValue: d.clock.displayValue }, team: d.team && { id: d.team.id }, athletesInvolved: (d.athletesInvolved || []).slice(0, 2).map((a) => ({ displayName: a.displayName, shortName: a.shortName })) })),
  })) })),
});
async function clientGames(r) {
  const d = new Date(), ymd = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  const boards = {};
  await Promise.all((r.leagues || []).map(async (lg) => {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 9000);
      const x = await fetch(r.src + lg + '/scoreboard?lang=pt&region=br&dates=' + ymd, { signal: ctl.signal });
      clearTimeout(t);
      if (x.ok) { const j = await x.json(); if (j && j.events && j.events.length) boards[lg] = slimBoard(j); }
    } catch {}
  }));
  if (!Object.keys(boards).length) return r.games || [];
  try { const y = await api('games', {}, { boards }); return y.games || []; } catch { return r.games || []; }
}
const loadHome = () => cached('home|' + (S.prefs.adultBlock ? 1 : 0), () => api('home', adultQ()));

async function streamUrl(type, id, ext) {
  const r = await api('url', { type, id, ext });
  return r.url;
}
const streamInfo = (type, id, ext, proxy) => api('url', proxy ? { type, id, ext, proxy: 1 } : { type, id, ext });

/* ============================== FAVORITOS / PROGRESSO ============================== */
/** Símbolo pequeno de cada categoria, pelo nome. */
const CAT_ICONS = [
  [/adult|xxx|\+ ?18|porn/, '🔞'], [/jogos? do dia|jogos hoje|ao vivo|eventos/, '🏟️'], [/copa|mundial|champions|libertadores/, '🏆'],
  [/ufc|luta|combate|boxe|mma/, '🥊'], [/futebol|esporte|sport|premiere|espn|sportv|tnt|dazn/, '⚽'], [/nba|basquete/, '🏀'], [/f1|formula|corrida|motor/, '🏎️'],
  [/infantil|kids|desenho|cartoon|crianca|junior|nick/, '🧸'], [/anime|crunchyroll/, '🍥'], [/dorama|k-?drama|corean|asiat/, '🌸'],
  [/novela/, '💕'], [/reality|fazenda|bbb|big brother/, '🏡'], [/doc|discovery|natgeo|history|animal/, '🌍'],
  [/noticia|news|jornal|cnn|globonews/, '📰'], [/music|musica|show|clipe|radio|karaoke/, '🎵'], [/religi|gospel|catolic|igreja|evangel/, '🙏'],
  [/4k|uhd|8k/, '💎'], [/24 ?h|24 horas/, '🔁'], [/terror|horror/, '👻'], [/acao|action/, '💥'], [/comedia|humor|stand ?up/, '😂'],
  [/romance|romant/, '❤️'], [/ficcao|sci-?fi|fantasia/, '🚀'], [/suspense|thriller|policial|crime|misterio/, '🔍'], [/guerra|war|militar/, '🎖️'],
  [/faroeste|western/, '🤠'], [/aventura/, '🧭'], [/familia/, '👨‍👩‍👧'], [/drama/, '🎭'], [/legendad/, '💬'], [/dublad|dual/, '🎙️'],
  [/reelshort|shortmax|dramabox|curt/, '📱'], [/netflix|prime|amazon|hbo|max|disney|star\+|apple|paramount|globoplay|crunch|streaming/, '📲'],
  [/lancamento|novos|2026|2025|cinema|cam|estreia|em alta/, '✨'], [/telecine|premium|megapix|filmes? 24/, '🍿'], [/pluto|runtime|samsung|fast/, '🛰️'],
  [/globo|sbt|record|band|aberto|regiona|capita|interior|rede|tv /, '📡'], [/marvel|dc |heroi/, '🦸'], [/nacional|brasil/, '🏠'],
];
function catIcon(name, type) {
  const n = norm(name) + ' ';
  for (const [k, e] of S.cfg.cat_icons || []) {  // regras do painel valem primeiro
    if (String(k).split('|').some((w) => w.trim() && n.includes(norm(w.trim())))) return esc(e);
  }
  for (const [rx, e] of CAT_ICONS) if (rx.test(n)) return e;
  return type === 'live' ? '📺' : type === 'movie' ? '🎞️' : '🎬';
}
function catBtn(c, attr, type) {
  const special = { __fav: I.heart, __cont: I.clock };
  const on = S.cfg.cat_icons_on !== false;
  const ic = special[c.category_id] || (!on ? I.clap : c.category_id === '' ? '🗂️' : catIcon(c.category_name, type));
  return `<button class="cat f" ${attr}="${esc(c.category_id)}"><span class="ic ${special[c.category_id] || !on ? '' : 'emo'}">${ic}</span><span class="nm">${esc(c.category_name)}</span><span class="ch">›</span></button>`;
}

const isFav = (type, id) => S.favs[type].some((x) => String(x.id) === String(id));
function toggleFav(type, obj) {
  const i = S.favs[type].findIndex((x) => String(x.id) === String(obj.id));
  if (i >= 0) S.favs[type].splice(i, 1); else S.favs[type].unshift(obj);
  save('favs');
  toast(i >= 0 ? 'Removido dos favoritos' : 'Adicionado aos favoritos');
  return i < 0;
}
function saveProgress(key, t, d) {
  if (!d || !isFinite(d)) return;
  if (t > d - 60) delete S.prog[key]; else S.prog[key] = { t: Math.floor(t), d: Math.floor(d) };
  save('prog');
}
function pushCont(type, obj) {
  S.cont[type] = [obj, ...S.cont[type].filter((x) => String(x.id) !== String(obj.id))].slice(0, 40);
  save('cont');
}

/* ============================== ROTEADOR ============================== */
const app = $('#app');
const routes = {
  login: viewLogin, home: viewHome, live: viewLive, movies: (p) => viewGrid('movie', p), series: viewSeriesRoute,
  movie: (p) => viewMoviePage(p[0]), search: viewSearch, settings: viewSettings, games: viewGames, hub: (p) => viewHub(p[0]),
  demo: viewDemo, demolive: viewDemoLive,
};

function leaving() {
  closeModal();
  if (S.live.player && !ROUTE.startsWith('#/live')) { S.live.player.destroy(); S.live.player = null; }
  if (S.games.player && !ROUTE.startsWith('#/games')) { S.games.player.destroy(); S.games.player = null; }
  if (!ROUTE.startsWith('#/games')) { clearInterval(S.games.timer); S.games.timer = null; }
  if (DEMO.player && !ROUTE.startsWith('#/demolive')) { DEMO.player.destroy(); DEMO.player = null; }
  clearInterval(DEMO.clock); DEMO.clock = null;
}

async function router() {
  leaving();
  const [, name = 'home', ...rest] = (ROUTE || '#/home').split('/');
  // modo demonstração: só as telas da demo, sem conta
  if (DEMO.on && name !== 'demo' && name !== 'demolive') { go('#/demo', true); return; }
  if (!DEMO.on && (name === 'demo' || name === 'demolive')) { go(S.user ? '#/home' : '#/login', true); return; }
  if (!S.user && !DEMO.on && name !== 'login') { go('#/login', true); return; }
  if (S.user && name === 'login') { go('#/home', true); return; }
  setTitle(PAGE_TITLES[name] || '');
  // no app o celular e o tablet ficam sempre deitados, inclusive no login
  try { window.AndroidApp && AndroidApp.orientation && AndroidApp.orientation('landscape'); } catch {}
  busy(true);
  try { await (routes[name] || viewHome)(rest); } finally { busy(false); }
  if (!rest.length || name !== 'settings') window.scrollTo(0, 0);
  setTimeout(() => focusFirst(app), 50);
}

/* Navegação interna: a barra de endereço fica sempre igual (ex.: /webplayer/), como no original.
   O botão Voltar do navegador/controle continua funcionando pelo histórico. */
let ROUTE = '#/home';
const CLEAN_URL = location.pathname + location.search;
function go(h, replace) {
  ROUTE = h;
  try { history[replace ? 'replaceState' : 'pushState']({ r: h }, '', CLEAN_URL); } catch {}
  router();
}
window.addEventListener('popstate', (e) => { if (location.hash.startsWith('#/')) return; ROUTE = (e.state && e.state.r) || '#/home'; router(); });
// alguém colou/abriu um link antigo com #/... : abre a tela e limpa o endereço
window.addEventListener('hashchange', () => { if (location.hash.startsWith('#/')) go(location.hash, true); });
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#/"]');
  if (a) { e.preventDefault(); go(a.getAttribute('href')); }
});

/* ============================== LOGIN ============================== */
function viewLogin() {
  setTitle('Entrar');
  app.innerHTML = `
  <div class="login ${S.cfg.theme && S.cfg.theme.login_bg ? 'hasbg' : ''}" style="${S.cfg.theme && S.cfg.theme.login_bg ? `background:linear-gradient(90deg,rgba(0,0,0,.75),rgba(0,0,0,.35)),url('${esc(S.cfg.theme.login_bg)}')` : ''}">
    <div class="hero"><h1>${esc(S.cfg.app_name)}</h1><p>${esc(S.cfg.slogan || 'Aplicativo de reprodução para celular e TV. Use suas próprias listas e fontes legais.')}</p>
      <ul class="lrules"><li>Não fornecemos, hospedamos nem agregamos conteúdo.</li><li>Use apenas listas e conteúdos que você tem direito de acessar.</li>
        <li>Controle remoto: setas para mover, OK para selecionar, Voltar para retornar.</li></ul>
      <p class="lterms">Ao continuar, você concorda com os Termos de Uso e em não usar o app para acessar material ilegal ou protegido sem autorização.</p>
      ${S.cfg.demo ? '<button type="button" class="demobtn f" id="ldemo">Demo</button>' : ''}</div>
    <form class="box" id="lf" autocomplete="on">
      <div style="text-align:center">${logoHTML('logo-big')}</div>
      <div class="field"><label for="lu">Usuário</label><div class="input">${I.user}<input id="lu" class="f" name="username" autocomplete="username" required></div></div>
      <div class="field"><label for="lp">Senha</label><div class="input">${I.lock}<input id="lp" class="f" name="password" type="password" autocomplete="current-password" required></div></div>
      <button class="btn-white f" id="lb">Entrar</button>
      <div class="lhint"><span>✓ editar</span><span><b class="okk">OK</b> entrar</span><span>${I.back} voltar</span></div>
      <div class="err" id="le"></div>
    </form>
    <div class="foot"><span>Device key: <b>${esc(deviceKey())}</b></span><span>Versão: <b>${esc(S.cfg.version || '')}</b></span></div>
  </div>`;
  const ld = $('#ldemo'); if (ld) ld.onclick = () => demoStart();
  if (NATIVE) loginKeyboard();
  $('#lf').onsubmit = async (e) => {
    e.preventDefault();
    const b = $('#lb'), er = $('#le');
    b.disabled = true; b.textContent = 'Conectando…'; er.textContent = '';
    try {
      const r = await api('login', {}, { username: $('#lu').value.trim(), password: $('#lp').value.trim() });
      S.user = r.user; S.memo.clear();
      splash('Carregando sua lista');
      await loadHome().catch(() => {});
      go('#/home');
      splashOut();
    } catch (err) { er.textContent = err.message; b.disabled = false; b.textContent = 'Entrar'; }
  };
}

/* Teclado na tela do login (como no Spark): no app, tocar em Usuário/Senha abre este teclado
   em vez do teclado do sistema, que cobre a tela e não funciona bem no controle remoto. */
const KB_ROWS = {
  abc: [['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'], ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', '/'], ['z', 'x', 'c', 'v', 'b', 'n', 'm', '?', '\\']],
  num: [['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'], ['@', '.', '_', '-', '#', '$', '%', '&', '*', '+'], ['!', '=', ':', ';', ',', '(', ')', '"', "'"]],
};
function loginKeyboard() {
  const ins = [$('#lu'), $('#lp')];
  let target = null, mode = 'abc', upper = false;
  ins.forEach((el) => { el.setAttribute('inputmode', 'none'); el.setAttribute('placeholder', '–'); });
  const kb = document.createElement('div'); kb.id = 'lkb'; kb.className = 'lkb'; kb.hidden = true;
  $('.login').appendChild(kb);
  const draw = () => {
    const rows = KB_ROWS[mode].map((r) => `<div class="kr">${r.map((k) => { const v = upper && mode === 'abc' ? k.toUpperCase() : k;
      return `<button type="button" class="f" data-k="${esc(v)}">${esc(v)}</button>`; }).join('')}</div>`).join('');
    kb.innerHTML = rows + `<div class="kr">
      <button type="button" class="f w2" data-a="mode">${mode === 'abc' ? '123' : 'abc'}</button>
      <button type="button" class="f w2 ${upper ? 'on' : ''}" data-a="shift" aria-label="Maiúsculas">⇧</button>
      <button type="button" class="f w2" data-a="back" aria-label="Apagar">⌫</button>
      <button type="button" class="f w4" data-a="space">Espaço</button>
      <button type="button" class="f w2 red" data-a="clear">Limpar</button>
      <button type="button" class="f w2 green" data-a="ok" aria-label="Confirmar">✓</button></div>`;
  };
  const open = (el) => { target = el; draw(); kb.hidden = false; setTimeout(() => kb.querySelector('[data-k]')?.focus(), 20); };
  const close = (next) => { kb.hidden = true; const t = target; target = null; if (next) next.focus(); else t?.focus(); };
  ins.forEach((el) => {
    el.addEventListener('click', () => open(el));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && kb.hidden) { e.preventDefault(); open(el); } });
  });
  kb.onclick = (e) => {
    const b = e.target.closest('button'); if (!b || !target) return;
    if (b.dataset.k) target.value += b.dataset.k;
    const a = b.dataset.a;
    if (a === 'mode') { mode = mode === 'abc' ? 'num' : 'abc'; draw(); kb.querySelector('[data-a="mode"]').focus(); }
    else if (a === 'shift') { upper = !upper; draw(); kb.querySelector('[data-a="shift"]').focus(); }
    else if (a === 'back') target.value = target.value.slice(0, -1);
    else if (a === 'space') target.value += ' ';
    else if (a === 'clear') target.value = '';
    else if (a === 'ok') { if (target === ins[0]) { close(); open(ins[1]); } else { close($('#lb')); } }
  };
  window.__loginKbClose = () => { if (kb.hidden) return false; close(); return true; };
}

/* Lista vencida ou usuário apagado no servidor (como no Spark): tela própria com Fechar app / Recarregar / Sair. */
const apiRaw = (action) => api(action, {}, undefined, true); // sem abrir telas (a tela de vencido usa para conferir de novo)
function showExpired(msg) {
  let el = $('#expired');
  const m = /vencid|n[aã]o localizado/i.test(msg || '') || !msg ? 'Usuário não localizado ou Vencido!' : msg;
  if (el) { el.querySelector('p').textContent = m; return; }
  el = document.createElement('div'); el.id = 'expired'; el.className = 'expired';
  const logo = `<img src="${esc(S.cfg && S.cfg.logo ? srv(S.cfg.logo) : 'favicon.svg')}" alt="">`;
  // para tudo que estava rodando por trás (player, banner girando, guia)
  try { document.querySelectorAll('video').forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); }); } catch {}
  try { if (S.live && S.live.player) S.live.player.destroy(); } catch {}
  try { const a = $('#app'); if (a) a.innerHTML = ''; } catch {}
  try { splashOut(); } catch {}
  // como o Spark: logo, barra, aviso e os 3 botões. O login continua guardado: "Recarregar" confere de novo
  el.innerHTML = `<div class="exbox">${logo}<div class="exbar"><i></i></div><p>${esc(m)}</p>
    <div class="exacts">${window.AndroidApp && window.AndroidApp.exit ? '<button class="f" data-x="close">Fechar App</button>' : ''}
    <button class="f pri" data-x="reload">Recarregar</button><button class="f red" data-x="out">Sair</button></div></div>`;
  document.body.appendChild(el);
  const p = el.querySelector('p'), acts = el.querySelector('.exacts');
  const verify = async () => {
    el.classList.add('checking'); acts.hidden = true; p.innerHTML = 'Verificando sua conta<em><b>•</b><b>•</b><b>•</b></em>';
    const t0 = Date.now();
    let res = 'denied', txt = m;
    for (let i = 0; i < 4; i++) { // servidor fora do ar: continua tentando por alguns segundos antes de desistir
      try { await apiRaw('refresh_me'); res = 'ok'; break; }
      catch (e) { if (e.expired) { res = 'denied'; txt = e.message; break; } res = 'neterr'; txt = 'Servidor não respondeu. Tente de novo em instantes.'; await new Promise((ok) => setTimeout(ok, 2500)); }
    }
    await new Promise((ok) => setTimeout(ok, Math.max(0, 1600 - (Date.now() - t0))));
    if (res === 'ok') { location.hash = '#/home'; location.reload(); return; }
    el.classList.remove('checking'); acts.hidden = false; p.textContent = /vencid|n[aã]o localizado/i.test(txt) ? 'Usuário não localizado ou Vencido!' : txt;
    el.querySelector('.pri')?.focus();
  };
  el.onclick = async (e) => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    if (b.dataset.x === 'close') { try { window.AndroidApp.exit(); } catch {} }
    else if (b.dataset.x === 'reload') verify();
    else { await api('logout').catch(() => {}); store.set('velox_tok', ''); store.set('velox_rem', ''); location.hash = '#/login'; location.reload(); }
  };
  setTimeout(() => el.querySelector('.pri')?.focus(), 50);
}
/** Confere no servidor IPTV se a conta continua ativa (ao abrir e a cada 15 min). */
/* Proteção: confere a conta no servidor IPTV. Vencida, apagada ou bloqueada no painel -> tela "Usuário não localizado ou Vencido!".
   Roda ao abrir, a cada 5 min, quando o app volta do fundo, ao trocar de tela e quando um vídeo falha. */
let lastChk = 0;
function checkAccount(force) {
  if (!S.user || DEMO.on) return;
  if (!force && Date.now() - lastChk < 60000) return;
  lastChk = Date.now();
  api('refresh_me').then((r) => { if (r && r.user) S.user = r.user; }).catch(() => {});
}
setInterval(() => checkAccount(true), 5 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkAccount(); });
window.addEventListener('hashchange', () => checkAccount());
window.__appResumed = () => checkAccount(true);
window.__onPlayerError = () => checkAccount(true);

/* ============================== DEMONSTRAÇÃO ==============================
   Área sem conta, para quem quer conhecer o app (e para a revisão das lojas).
   Só canais de exemplo com o vídeo configurado no painel, em repetição. */
const DEMO = { on: false, player: null, clock: null, cat: 0, ch: 0 };
try { DEMO.on = sessionStorage.getItem('velox_demo') === '1'; } catch {}
const DEMO_CATS = [
  ['Demo 1', ['Notícias 24h', 'Jornal Diário HD', 'Mundo Agora']],
  ['Demo 2', ['Esporte Total', 'Arena Sports']],
  ['Demo 3', ['Cinema Ação', 'Cinema Família']],
  ['Demo 4', ['Kids Fun', 'Desenhos TV']],
  ['Demo 5', ['Música Hits', 'Viagem e Cultura']],
];
function demoStart() {
  DEMO.on = true; try { sessionStorage.setItem('velox_demo', '1'); } catch {}
  go('#/demo');
}
function demoExit() {
  DEMO.on = false; try { sessionStorage.removeItem('velox_demo'); } catch {}
  if (DEMO.player) { DEMO.player.destroy(); DEMO.player = null; }
  go(S.user ? '#/home' : '#/login', true);
}
function demoClock() {
  const tick = () => { const el = $('#dclock'); if (!el) return; const d = new Date();
    el.innerHTML = `<b>${hhmm(d)}</b> ${esc(d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '').toUpperCase())}`; };
  tick(); clearInterval(DEMO.clock); DEMO.clock = setInterval(tick, 20000);
}
function viewDemo() {
  setTitle('Demonstração');
  app.innerHTML = `<div class="demo">
    <header class="dtop"><b>${esc(S.cfg.app_name)}</b><span id="dclock"></span></header>
    <main class="dmain"><div class="dpanel">
      <button class="dlive f" data-dgo="live">${I.tv}<span>TV ao vivo</span></button>
      <div class="drow">
        <button class="dbtn d1 f" data-dgo="reload">${I.reload}<span>Recarregar</span></button>
        <button class="dbtn d3 f" data-dgo="exit">${I.logout}<span>Sair</span></button>
      </div></div></main>
    <footer class="dfoot"><span class="dtag">Modo demonstração</span><span>Servidor: demo</span><span>Conteúdo de exemplo</span></footer></div>`;
  demoClock();
  app.querySelector('.demo').onclick = (e) => {
    const b = e.target.closest('[data-dgo]'); if (!b) return;
    if (b.dataset.dgo === 'live') go('#/demolive');
    else if (b.dataset.dgo === 'reload') viewDemo();
    else demoExit();
  };
}
function viewDemoLive() {
  setTitle('Lista de canais');
  app.innerHTML = subbar('Lista de canais') + `<div class="split three">
    <div class="col cats" id="dc">${DEMO_CATS.map((c, i) => catBtn({ category_id: String(i), category_name: c[0] }, 'data-dcat', 'live')).join('')}</div>
    <div class="col mid" id="dl"></div>
    <div class="livebox" id="dp"><div class="pwrap" id="dmini"></div><div class="epg" id="depg"></div></div></div>`;
  tickClock();
  const video = srv(S.cfg.demo);
  const kind = /\.m3u8(\?|$)/i.test(video) ? 'hls' : 'file';
  const play = (ci, k) => {
    DEMO.cat = ci; DEMO.ch = k;
    $$('#dl .chan').forEach((r) => r.classList.toggle('on', +r.dataset.dch === k));
    if (!DEMO.player) DEMO.player = new Player($('#dmini'), { mini: true, live: true, onFull: () => DEMO.player.fullscreen() });
    DEMO.player.load({ url: video, kind, title: DEMO_CATS[ci][1][k] }).then(() => { if (DEMO.player) DEMO.player.v.loop = true; });
    const now = new Date(); now.setMinutes(now.getMinutes() < 30 ? 0 : 30, 0, 0);
    $('#depg').innerHTML = [0, 1, 2, 3, 4].map((n) => {
      const st = new Date(+now + n * 1800000), en = new Date(+st + 1800000), live = n === 0;
      const pct = live ? Math.round((Date.now() - st) / 18000) : 0;
      return `<div class="epgi"><div class="t">${I.news}<span>Programa ${n + 1}</span><span class="b ${live ? 'live' : 'next'}">${live ? I.radio + ' Ao vivo' : I.clock + ' Próximo'}</span></div>
        <div class="bar"><i style="width:${pct}%"></i></div><div class="tm"><span>${hhmm(st)} – ${hhmm(en)}</span><span>${pct}%</span></div></div>`;
    }).join('');
  };
  const showCat = (ci) => {
    $$('#dc .cat').forEach((b) => b.classList.toggle('on', +b.dataset.dcat === ci));
    $('#dl').innerHTML = DEMO_CATS[ci][1].map((n, k) => `<div class="chan" data-dch="${k}"><button class="f" style="display:flex;align-items:center;gap:12px;flex:1;min-width:0;text-align:left" data-dplay>
      <span class="lg">Demo</span><span class="nm">${esc(n)}</span></button></div>`).join('');
  };
  $('#dc').onclick = (e) => { const b = e.target.closest('[data-dcat]'); if (b) showCat(+b.dataset.dcat); };
  $('#dl').onclick = (e) => { const r = e.target.closest('[data-dch]'); if (r) play(+$('#dc .cat.on').dataset.dcat, +r.dataset.dch); };
  showCat(DEMO.cat); play(DEMO.cat, DEMO.ch);
}

/* ============================== CHROME ============================== */
function topbar(active) {
  const nav = [['live', 'Canais', I.tv], ['movies', 'Filmes', I.film], ['series', 'Séries', I.play]];
  if (S.cfg.games_on && !(S.user && S.user.review)) nav.push(['games', 'Eventos', I.ball]);
  nav.push(['search', 'Buscar', I.search], ['reload', 'Recarregar', I.reload], ['settings', 'Configurações', I.gear]);
  return `<header class="topbar"><a class="brand f" href="#/home" aria-label="Início">${logoHTML()}</a>
    <nav class="nav">${nav.map(([k, t, ic]) => `<button class="f ${active === k ? 'on' : ''}" data-nav="${k}">${ic}<span>${t}</span></button>`).join('')}</nav>
    <span class="ver">v${esc(S.cfg.version || '')}</span></header>`;
}
function subbar(title) {
  return `<header class="subbar"><button class="backbtn f" data-back aria-label="Voltar">${I.back}</button>
    <span class="brand">${logoHTML()}</span><h2>${esc(title)}</h2><div class="clock"></div></header>`;
}
function tickClock() {
  const d = new Date();
  const ds = d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
  $$('.clock').forEach((c) => (c.innerHTML = `<b>${hhmm(d)}</b><span>${esc(ds.charAt(0).toUpperCase() + ds.slice(1))}</span>`));
  $$('[data-clock]').forEach((c) => (c.textContent = hhmm(d)));
}
setInterval(tickClock, 15000);

document.addEventListener('click', (e) => {
  const n = e.target.closest('[data-nav]');
  if (n) {
    const k = n.dataset.nav;
    if (k === 'reload') return reloadData();
    return go('#/' + k);
  }
  if (e.target.closest('[data-back]')) return goBack();
  const g = e.target.closest('[data-game]');
  if (g) return go('#/games/' + g.dataset.game);
  const sc = e.target.closest('[data-hub]');
  if (sc) return go('#/hub/' + sc.dataset.hub);
});

/** Recarregar: apaga o cache no servidor, lê a lista da DNS de novo e reinicia o app. */
async function reloadData() {
  splash('Atualizando sua lista');
  try { await api('reload'); } catch (e) { splashOut(); toast(e.message); return; }
  S.memo.clear();
  location.replace(CLEAN_URL);
}

/* ============================== CARDS ============================== */
function posterHTML(type, it, opts = {}) {
  const id = it[TYPES[type].id] ?? it.id;
  const img = it[TYPES[type].img] || it.icon || it.cover;
  const name = it.name || it.title || '';
  const tag = opts.noTag ? '' : tagOf(name);
  const pk = type === 'movie' ? 'm' + id : '';
  const pr = pk && S.prog[pk] ? Math.min(100, (S.prog[pk].t / S.prog[pk].d) * 100) : 0;
  return `<button class="poster f ${tag ? 'badge' : ''}" data-open="${type}" data-id="${esc(id)}" title="${esc(name)}">
    <div class="img" style="${bg(img)}">${img ? '' : `<div class="noimg">${esc(cleanName(name))}</div>`}</div>
    ${tag ? `<div class="tag">${tag}</div>` : img ? `<div class="title">${esc(cleanName(name))}</div>` : ''}
    ${pr ? `<div class="prog" style="width:${pr}%"></div>` : ''}</button>`;
}
/** "Continue assistindo" como no Spark: cartão deitado, quanto falta e a barra de progresso. */
/* Imagem deitada e logo pelo TMDB (chave no painel): não depende só da lista. Guarda no aparelho. */
const ART = LS.get('art', {});
const artKey = (type, name) => type + ':' + norm(cleanName(name || ''));
async function tmdbDirect(key, type, name) { // só quando o servidor do site não alcança o TMDB
  const kind = type === 'series' ? 'tv' : 'movie';
  const auth = key.length > 40 ? { headers: { Authorization: 'Bearer ' + key } } : {};
  const qk = key.length > 40 ? '' : '&api_key=' + encodeURIComponent(key);
  const y = (String(name).match(/[\(\[]\s*((19|20)\d\d)\s*[\)\]]/) || [])[1] || '';
  const q = String(name).replace(/[\(\[][^\)\]]*[\)\]]/g, ' ').replace(/\b(4k|uhd|fhd|hd|dublado|legendado|leg|dub|lan[cç]amento)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const j = await fetch(`https://api.themoviedb.org/3/search/${kind}?language=pt-BR&query=${encodeURIComponent(q)}${y ? (kind === 'tv' ? '&first_air_date_year=' : '&year=') + y : ''}${qk}`, auth).then((r) => r.json());
  const hit = (j.results || [])[0]; if (!hit) return { bd: '', logo: '' };
  let logo = '';
  try { const im = await fetch(`https://api.themoviedb.org/3/${kind}/${hit.id}/images?include_image_language=pt,en,null${qk}`, auth).then((r) => r.json());
    const l = (im.logos || []).find((x) => x.iso_639_1 === 'pt') || (im.logos || []).find((x) => x.iso_639_1 === 'en') || (im.logos || [])[0]; if (l) logo = 'https://image.tmdb.org/t/p/w500' + l.file_path; } catch {}
  return { bd: hit.backdrop_path ? 'https://image.tmdb.org/t/p/w780' + hit.backdrop_path : '', logo };
}
async function artFor(list) { // list: [{type, name, tmdb}] -> { chave: {bd, logo} }
  if (!S.cfg.art_on) return {};
  const out = {}, need = [];
  for (const x of list) { const k = artKey(x.type, x.name); if (ART[k] && Date.now() - ART[k].t < 15 * 864e5) out[k] = ART[k]; else if (!need.some((n) => n.k === k)) need.push({ k, type: x.type, name: x.name, tmdb: x.tmdb || '' }); }
  if (need.length) {
    try {
      const r = await api('art', {}, { items: need.slice(0, 30) });
      for (const n of need) {
        let a = (r.art || {})[n.k];
        if ((!a || (!a.bd && !a.logo)) && r.client_key) { try { a = await tmdbDirect(r.client_key, n.type, n.name); } catch {} }
        if (a) { ART[n.k] = { bd: a.bd || '', logo: a.logo || '', t: Date.now() }; out[n.k] = ART[n.k]; }
      }
      LS.set('art', ART);
    } catch {}
  }
  return out;
}
/** Página de filme/série: fundo deitado (se a lista não tiver) e logo do título acima do nome, como o Spark. */
function applyArt(type, name, tmdb, needBd, setBd, h1) {
  if (!S.cfg.art_on) return;
  artFor([{ type, name, tmdb }]).then((r) => {
    const a = r[artKey(type, name)]; if (!a) return;
    if (needBd && a.bd) setBd(a.bd);
    if (a.logo && h1 && document.body.contains(h1) && !h1.previousElementSibling?.classList.contains('tlogo')) {
      h1.insertAdjacentHTML('beforebegin', `<img class="tlogo" src="${esc(a.logo)}" alt="">`); h1.classList.add('withlogo');
    }
  });
}
/** Cartões de "continue assistindo" sem imagem deitada: completa pelo TMDB e guarda no item. */
async function fillContArt(root) {
  const cards = [...(root || document).querySelectorAll('.ccard .img.pst')]; if (!cards.length || !S.cfg.art_on) return;
  const list = cards.map((c) => { const b = c.closest('.ccard'); const t = b.dataset.open; const x = S.cont[t].find((y) => String(y.id) === b.dataset.id) || {}; return { type: t, name: x.name || '', el: c, item: x }; });
  const res = await artFor(list);
  let changed = false;
  for (const x of list) {
    const a = res[artKey(x.type, x.name)]; if (!a || !a.bd) continue;
    x.el.classList.remove('pst'); x.el.style.backgroundImage = `url('${a.bd}')`; x.el.querySelector('i')?.remove();
    if (x.item && !x.item.bd) { x.item.bd = a.bd; changed = true; }
  }
  if (changed) save('cont');
}
const hms = (t) => { t = Math.floor(t); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
function contCardHTML(type, x) {
  const p = S.prog[(type === 'movie' ? 'm' : 'e') + (type === 'movie' ? x.id : x.epId)];
  const left = p && p.d ? Math.max(0, p.d - p.t) : 0;
  const lt = left ? 'Faltam ' + (left >= 3600 ? Math.floor(left / 3600) + 'h ' : '') + Math.max(1, Math.round((left % 3600) / 60)) + 'm' : '';
  const pct = p && p.d ? Math.min(100, (p.t / p.d) * 100) : 0;
  const sub = type === 'series' && x.season ? `T${x.season} E${x.ep}` : '';
  return `<button class="ccard f" data-open="${type}" data-id="${esc(x.id)}" title="${esc(x.name)}">
    <div class="img ${x.bd ? '' : 'pst'}" style="${bg(x.bd || x.icon)}">${x.bd ? '' : `<i style="${bg(x.icon)}"></i>`}
      ${lt || sub ? `<span class="left">${esc([sub, lt].filter(Boolean).join(' · '))}</span>` : ''}${pct ? `<span class="bar"><i style="width:${pct}%"></i></span>` : ''}</div>
    <div class="nm">${esc(cleanName(x.name))}</div></button>`;
}
function chanTileHTML(x) {
  return `<button class="poster chan-t f" data-open="live" data-id="${esc(x.stream_id ?? x.id)}"><div class="img" style="${bg(x.stream_icon || x.icon)}"></div><div class="title">${esc(x.name)}</div></button>`;
}

function railHTML(title, icon, inner, more = '') {
  if (!inner) return '';
  return `<section class="row"><h3>${icon}${esc(title)}${more ? `<a class="more f" href="${more}">Ver tudo ›</a>` : ''}</h3><div class="rail-wrap">
    <button class="rarrow l" data-rail="-1" aria-label="Anterior">‹</button>
    <div class="rail">${inner}</div>
    <button class="rarrow r" data-rail="1" aria-label="Próximo">›</button></div></section>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-rail]');
  if (b) { const r = b.parentElement.querySelector('.rail'); r.scrollBy({ left: Number(b.dataset.rail) * r.clientWidth * 0.8 }); }
});

// pré-carrega os detalhes do filme quando o mouse/foco passa no pôster (o cartão abre na hora)
let pfT;
const prefetch = (e) => { const p = e.target.closest && e.target.closest('[data-open="movie"]'); if (!p) return; clearTimeout(pfT); pfT = setTimeout(() => xc('get_vod_info', { vod_id: p.dataset.id }).catch(() => {}), 250); };
document.addEventListener('mouseover', prefetch); document.addEventListener('focusin', prefetch);

const itemCache = new Map(); // `${type}:${id}` -> objeto da lista
function remember(type, list) { (list || []).forEach((it) => itemCache.set(`${type}:${it[TYPES[type].id]}`, it)); }
document.addEventListener('click', (e) => {
  const p = e.target.closest('[data-open]');
  if (!p) return;
  const { open, id } = p.dataset;
  if (open === 'movie') { if (ROUTE.startsWith('#/movie/')) go('#/movie/' + id); else openMovie(id); }
  else if (open === 'series') go('#/series/' + id);
  else if (open === 'live') { const it = itemCache.get('live:' + id) || {}; playFull({ type: 'live', id, name: it.name || 'Ao vivo' }); }
});

/* ---- cartão de jogo (campo) ---- */
function crest(t) {
  return t.logo ? `<span class="crest" style="${bg(t.logo)}"></span>` : `<span class="crest ini">${esc((t.short || t.name || '?').slice(0, 3))}</span>`;
}
function scoreTxt(g) { return g.state === 'pre' ? '–' : `${g.home.score || 0} - ${g.away.score || 0}`; }
function gameCardHTML(g) {
  const live = g.state === 'in';
  return `<button class="gcard f ${live ? 'live' : ''}" data-game="${esc(g.id)}">
    <div class="gmeta">${I.clock} ${esc(g.time || '--:--')}${g.league ? ' · ' + esc(g.league) : ''}</div>
    <div class="pitch"><i class="fl"></i>
      <div class="tm">${crest(g.home)}<b>${esc(g.home.short)}</b></div>
      <div class="mid">${g.league_logo ? `<span class="lgl" style="${bg(g.league_logo)}"></span>` : ''}<span class="sc">${esc(scoreTxt(g))}</span>
        <span class="st ${live ? 'live' : g.state}">${live ? '<i></i>' : ''}${esc(g.label)}</span></div>
      <div class="tm">${crest(g.away)}<b>${esc(g.away.short)}</b></div>
    </div></button>`;
}

/* ============================== HOME ============================== */
async function viewHome() {
  setTitle('Início');
  app.innerHTML = topbar('home') + `<main class="page"><div class="heroc" id="hero"><div class="center"><div class="spinner"></div></div></div><div id="rows"></div></main>`;
  const rows = $('#rows');

  // celular (app ou navegador): banner parado. Usa a imagem do app do painel; senão o 1º quadro do GIF (feito no servidor)
  const STILL = (NATIVE && !/AndroidTV/.test(navigator.userAgent)) || matchMedia('(max-width:700px)').matches;
  const tileImg = (x) => (STILL ? (NATIVE && x.app_img) || x.still || x.img : x.img);
  const sc = (S.cfg.shortcuts || []).map((x) => { const im = tileImg(x); return `<button class="sctile f" data-hub="${esc(x.id)}" title="${esc(x.name)}" style="${isVid(im) ? '' : bg(im)}">${mediaBG(im)}<span>${im ? '' : esc(x.name)}</span></button>`; }).join('');
  const cm = S.cont.movie.map((x) => contCardHTML('movie', x)).join('');
  const cs = S.cont.series.map((x) => contCardHTML('series', x)).join('');
  S.favs.live.forEach((x) => itemCache.set('live:' + x.id, { stream_id: x.id, name: x.name, stream_icon: x.icon }));
  // conta de revisão (Google Play): sem logos de serviços de terceiros nem jogos — só o conteúdo livre de demonstração
  const REV = !!(S.user && S.user.review);
  rows.innerHTML = (REV ? '' : railHTML('Escolha seu streaming', I.playC, sc) + '<div id="games-row"></div>')
    + railHTML('Continue assistindo', I.clock, cm + cs) + railHTML('Canais favoritos', I.heart, S.favs.live.map(chanTileHTML).join('')) + '<div id="cat-rows"></div>';
  fillContArt(rows);

  // celular e app: atalhos parados (sem vídeo/GIF se mexendo e sem brilho)
  if (STILL) {
    document.documentElement.classList.add('sc-still');
    $$('.sctile').forEach((t) => {
      const v = t.querySelector('video'); if (v) { v.removeAttribute('autoplay'); v.removeAttribute('loop'); v.preload = 'auto'; v.addEventListener('loadeddata', () => { v.pause(); v.currentTime = 0.05; }, { once: true }); v.pause(); }
      const im0 = tileImg((S.cfg.shortcuts || []).find((x) => x.id === t.dataset.hub) || {});
      if (/\.gif(\?|$)/i.test(im0 || '')) { // GIF sem quadro parado do servidor: congela aqui (pedido separado, para o canvas poder ler)
        t.style.backgroundImage = 'none';
        const im = new Image(); im.crossOrigin = 'anonymous';
        im.onload = () => { try { const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0); t.style.backgroundImage = `url('${c.toDataURL()}')`; } catch { t.style.backgroundImage = `url('${im0}')`; } };
        im.onerror = () => { t.style.backgroundImage = `url('${im0}')`; };
        im.src = im0 + (im0.includes('?') ? '&' : '?') + 'still=1';
      }
    });
  } else
  // passar o mouse/foco no atalho reinicia a animação (GIF ou vídeo)
  $$('.sctile').forEach((t) => {
    const replay = () => {
      t.classList.remove('shine'); void t.offsetWidth; t.classList.add('shine');
      const v = t.querySelector('video'); if (v) { v.currentTime = 0; v.play().catch(() => {}); return; }
      const sc0 = (S.cfg.shortcuts || []).find((x) => x.id === t.dataset.hub);
      if (sc0 && /\.gif(\?|$)/i.test(sc0.img)) t.style.backgroundImage = `url('${sc0.img}${sc0.img.includes('?') ? '&' : '?'}r=${Date.now()}')`;
    };
    t.addEventListener('mouseenter', replay); t.addEventListener('focus', replay);
  });

  const paintGames = (force) => loadGames(force).then((gs) => {
    const el = $('#games-row'); if (!el || !gs.length) return;
    const now = gs.filter((g) => g.state !== 'post');
    const list = (now.length ? now : gs).slice(0, 20);
    const rail = el.querySelector('.rail');
    if (rail) { const x = rail.scrollLeft; rail.innerHTML = list.map(gameCardHTML).join(''); rail.scrollLeft = x; } // atualiza sem pular
    else el.innerHTML = railHTML('Rolando agora', I.ball, list.map(gameCardHTML).join(''), '#/games');
  }).catch(() => {});
  paintGames(false);
  clearInterval(S.games.homeT);
  S.games.homeT = setInterval(() => { if (!$('#games-row')) return clearInterval(S.games.homeT); if (!document.hidden) paintGames(true); }, 30000);

  const slowT = setTimeout(() => { const hh = $('#hero .center'); if (hh) hh.insertAdjacentHTML('beforeend', '<p class="slowmsg">Montando sua página pela primeira vez… listas grandes podem levar alguns segundos.</p>'); }, 4000);
  try {
    const h = await loadHome();
    clearTimeout(slowT);
    remember('series', h.series_updated); remember('series', h.series_new); remember('movie', h.movies_new);
    renderHero(h.hero || []);
    $('#cat-rows').innerHTML =
      railHTML('Últimas séries atualizadas', I.tv, (h.series_updated || []).map((s) => posterHTML('series', s)).join(''), '#/series') +
      railHTML('Novos filmes', I.film, (h.movies_new || []).map((m) => posterHTML('movie', m)).join(''), '#/movies') +
      railHTML('Novas séries', I.tv, (h.series_new || []).map((s) => posterHTML('series', s)).join(''), '#/series');
    if (!h.series_updated?.length && !h.movies_new?.length) $('#cat-rows').innerHTML = '<div class="empty">Nenhum conteúdo encontrado no servidor.</div>';
  } catch (e) {
    clearTimeout(slowT);
    const hh = $('#hero'); if (hh) hh.innerHTML = `<div class="empty">${esc(e.message)}<br><br><button class="sbtn f" onclick="location.reload()">Tentar novamente</button></div>`;
  }
}

function renderHero(list) {
  const h = $('#hero'); if (!h) return;
  if (!list.length) { h.remove(); return; }
  let i = 0;
  h.innerHTML = list.map((s, k) => `
 <div class="slide ${k === 0 ? 'on' : ''}" data-open="series" data-id="${esc(s.series_id)}"><div class="bg" style="${bg((s.backdrop_path && s.backdrop_path[0]) || s.cover)}"></div>
      <div class="info"><h1>${esc(cleanName(s.name))}</h1>
        <div class="meta"><span>${I.tv} Série</span>${s.releaseDate ? `<span>${I.cal} ${esc(dateBR(s.releaseDate))}</span>` : ''}
          ${+s.rating ? `<span><span class="star">★</span> ${esc(Number(s.rating).toFixed(1))}</span>` : ''}${s.genre ? `<span>${I.tag} ${esc(String(s.genre).split(/[,/]/)[0])}</span>` : ''}</div>
        <p>${esc(s.plot || '')}</p>
        <div class="acts"><button class="btn pri f" data-open="series" data-id="${esc(s.series_id)}">${I.play} Ver série</button></div></div></div>`).join('') +
    `<div class="dots">${list.map((_, k) => `<i class="${k ? '' : 'on'}"></i>`).join('')}</div>
     <button class="harrow l f" data-h="-1" aria-label="Anterior">${I.chevL}</button><button class="harrow r f" data-h="1" aria-label="Próximo">${I.chevR}</button>`;
  const show = (n) => {
    i = (n + list.length) % list.length;
    $$('.slide', h).forEach((s, k) => s.classList.toggle('on', k === i));
    $$('.dots i', h).forEach((s, k) => s.classList.toggle('on', k === i));
  };
  h.onclick = (e) => { const b = e.target.closest('[data-h]'); if (b) { show(i + Number(b.dataset.h)); restart(); } };
  let t; const restart = () => { clearInterval(t); t = setInterval(() => { if (!document.body.contains(h)) return clearInterval(t); show(i + 1); }, 8000); };
  restart();
}

/* ============================== HUB (atalho de streaming) ============================== */
const isVid = (u) => /\.(mp4|webm)(\?|$)/i.test(String(u || ''));
function mediaBG(u, cls = 'mbg') {
  return isVid(u) ? `<video class="${cls}" src="${esc(u)}" autoplay muted loop playsinline></video>` : '';
}

/** Faixas por gênero das séries do streaming ("Séries • Comédia"). */
function genreRows(series, land, row) {
  const by = new Map();
  for (const x of series) {
    const g = String(x.genre || '').split(/[,/&]/)[0].trim();
    if (!g) continue;
    if (!by.has(g)) by.set(g, []);
    by.get(g).push(x);
  }
  return [...by.entries()].filter(([, l]) => l.length >= 4).sort((a, b) => b[1].length - a[1].length).slice(0, 5)
    .map(([g, l]) => row('Séries • ' + g, l.slice(0, 20).map((x) => land('series', x)).join(''))).join('');
}

/** Página do streaming (ex.: Netflix): destaque, Top 10, séries atualizadas, novos filmes e novas séries. */
async function viewHub(id) {
  const sc = (S.cfg.shortcuts || []).find((x) => x.id === id);
  if (!sc) return go('#/home');
  setTitle(sc.name);
  app.innerHTML = `<div class="nhub"><aside class="nside">
      <span class="nlogo ${sc.icon ? 'ico' : ''}" style="${sc.icon ? bg(sc.icon) : isVid(sc.img) ? '' : bg(sc.img)}">${sc.icon ? '' : mediaBG(sc.img)}</span>
      <button class="nbtn f" data-back aria-label="Voltar">${I.back}</button>
      <button class="nbtn f" data-nav="search" aria-label="Buscar">${I.search}</button></aside>
    <main class="nmain" id="hub"><section class="nhero" id="nhero"><div class="center" style="height:100%"><div class="dots5"><i></i><i></i><i></i><i></i><i></i></div></div></section></main></div>`;
  const kws = String(sc.kw || sc.name).split(',').map((k) => norm(k.trim())).filter(Boolean);
  const match = (c) => kws.some((k) => norm(c.category_name).includes(k));
  const [cm, cs, cl] = await Promise.all(['movie', 'series', 'live'].map((t) => cats(t).then((l) => l.filter(match)).catch(() => [])));
  const load = (t, list) => Promise.all(list.map((c) => items(t, c.category_id).catch(() => []))).then((ls) => ls.flat());
  const [movies, series] = await Promise.all([load('movie', cm), load('series', cs)]);
  const hub = $('#hub'); if (!hub) return;
  remember('movie', movies); remember('series', series);
  if (!movies.length && !series.length && !cl.length) { $('#nhero').innerHTML = `<div class="empty">Nenhuma categoria com “${esc(sc.kw)}” nesta lista.</div>`; return; }

  const uniq = (arr, k) => { const seen = new Set(); return arr.filter((x) => { const v = cleanName(x.name).toLowerCase(); if (seen.has(v)) return false; seen.add(v); return true; }); };
  const M = uniq([...movies].sort((a, b) => (+b.added || 0) - (+a.added || 0)));
  const SU = uniq([...series].sort((a, b) => (+b.last_modified || 0) - (+a.last_modified || 0)));
  const SN = uniq([...series].sort((a, b) => (+b.series_id || 0) - (+a.series_id || 0)));
  // Top 10: o que entrou ou foi atualizado mais recentemente, filmes e séries juntos
  const top = uniq([...M.slice(0, 10).map((x) => ({ t: 'movie', x, k: +x.added || 0 })), ...SU.slice(0, 10).map((x) => ({ t: 'series', x, k: +x.last_modified || 0 }))]
    .sort((a, b) => b.k - a.k).map((o) => ({ ...o, name: o.x.name }))).slice(0, 10);

  const land = (t, x) => {
    const idk = TYPES[t].id, id = x[idk], img = x[TYPES[t].img];
    const bd = t === 'series' && x.backdrop_path && x.backdrop_path[0];
    const tag = tagOf(x.name) === 'LEGENDADO' ? '<span class="leg">LEG</span>' : '';
    return `<button class="lcard f" data-open="${t}" data-id="${esc(id)}" ${t === 'movie' ? `data-bdm="${esc(id)}"` : ''} title="${esc(x.name)}">
      <span class="lbg ${bd ? '' : 'blur'}" style="${bg(bd || img)}"></span>${bd ? '' : `<span class="lpost" style="${bg(img)}"></span>`}${tag}
      <span class="lt">${esc(cleanName(x.name))}</span></button>`;
  };
  const row = (title, html) => html ? `<section class="nrow"><h3>${esc(title)}</h3><div class="rail-wrap"><button class="rarrow l" data-rail="-1">‹</button><div class="rail">${html}</div><button class="rarrow r" data-rail="1">›</button></div></section>` : '';
  hub.insertAdjacentHTML('beforeend',
    (top.length ? `<section class="nrow ntop"><div class="rail-wrap"><button class="rarrow l" data-rail="-1">‹</button><div class="rail">${top.map((o, i) => `<button class="topc f" data-open="${o.t}" data-id="${esc(o.x[TYPES[o.t].id])}" data-ti="${i}"><b>${i + 1}</b><span class="img" style="${bg(o.x[TYPES[o.t].img])}"></span></button>`).join('')}</div><button class="rarrow r" data-rail="1">›</button></div></section>` : '') +
    row('Séries atualizadas', SU.slice(0, 20).map((x) => land('series', x)).join('')) +
    row('Novos filmes', M.slice(0, 20).map((x) => land('movie', x)).join('')) +
    row('Novas séries', SN.slice(0, 20).map((x) => land('series', x)).join('')) +
    genreRows(SN, land, row) +
    [...cm.map((c) => ['movie', c]), ...cs.map((c) => ['series', c]), ...cl.map((c) => ['live', c])].map(([t, c], k) =>
      `<div class="lazyrow" data-hk="${k}" data-t="${t}" data-c="${esc(c.category_id)}" data-n="${esc(c.category_name)}" style="min-height:200px"></div>`).join(''));
  // cada categoria do streaming vira uma faixa (carrega quando aparece na tela)
  const io = new IntersectionObserver((ens) => ens.forEach(async (en) => {
    if (!en.isIntersecting) return;
    io.unobserve(en.target);
    const { t, c, n } = en.target.dataset;
    const list = await items(t, c).catch(() => []);
    remember(t, list);
    const route = t === 'movie' ? 'movies' : t === 'series' ? 'series' : 'live';
    const html = list.slice(0, 24).map((x) => (t === 'live' ? chanTileHTML(x) : land(t, x))).join('');
    en.target.outerHTML = html ? `<section class="nrow"><h3>${esc(n)}<a class="more f" href="#/${route}/cat/${esc(c)}">Ver tudo ›</a></h3><div class="rail-wrap"><button class="rarrow l" data-rail="-1">‹</button><div class="rail">${html}</div><button class="rarrow r" data-rail="1">›</button></div></section>` : '';
    if (t === 'movie') { $$('[data-bdm]', hub).forEach((el) => { if (!el.dataset.q) { el.dataset.q = 1; q.push(el); } }); work(); }
  }), { rootMargin: '300px' });
  $$('.lazyrow[data-hk]', hub).forEach((el) => io.observe(el));

  // destaque muda conforme o item do Top 10 em foco
  let cur = -1, tmr;
  const hero = async (i) => {
    if (i === cur || !top[i]) return; cur = i;
    const { t, x } = top[i];
    let back = t === 'series' && x.backdrop_path && x.backdrop_path[0], meta = { date: x.releaseDate, rating: x.rating, genre: x.genre };
    const el = $('#nhero'); if (!el) return;
    const paint = () => {
      el.innerHTML = `<div class="nbd" style="${bg(back || x[TYPES[t].img])}"></div><div class="ninfo">
        <h1>${esc(cleanName(x.name))}</h1>
        <div class="meta"><span>${t === 'movie' ? I.film + ' Filme' : I.tv + ' Série'}</span>${meta.date ? `<span>${I.cal} ${esc(dateBR(meta.date))}</span>` : ''}${+meta.rating ? `<span><span class="star">★</span> ${esc(Number(meta.rating).toFixed(1))}</span>` : ''}</div>
        ${meta.genre ? `<div class="meta"><span>${I.tag} ${esc(String(meta.genre).split(/[,/]/)[0])}</span></div>` : ''}
        ${meta.plot ? `<p>${esc(meta.plot)}</p>` : ''}
        <div class="acts"><button class="btn pri f" data-open="${t}" data-id="${esc(x[TYPES[t].id])}">${I.play} ${t === 'movie' ? 'Assistir' : 'Ver série'}</button></div></div>`;
    };
    paint();
    if (t === 'movie') {
      try { const r = await xc('get_vod_info', { vod_id: x.stream_id }); const inf = (r && r.info) || {}; if (cur !== i) return; back = (inf.backdrop_path && inf.backdrop_path[0]) || back; meta = { date: inf.releasedate || inf.release_date, rating: inf.rating || x.rating, genre: inf.genre, plot: inf.plot }; paint(); } catch {}
    } else { meta.plot = x.plot; paint(); }
  };
  hero(0);
  const pick = (e) => { const c = e.target.closest('[data-ti]'); if (c) { clearTimeout(tmr); tmr = setTimeout(() => hero(+c.dataset.ti), 180); } };
  hub.addEventListener('mouseover', pick); hub.addEventListener('focusin', pick);

  // filmes não trazem imagem horizontal na lista: busca o fundo de cada um aos poucos
  const q = $$('[data-bdm]', hub).slice(0, 24); q.forEach((el) => (el.dataset.q = 1));
  const work = async () => {
    while (q.length) {
      const el = q.shift(); if (!document.body.contains(el)) return;
      try {
        const r = await xc('get_vod_info', { vod_id: el.dataset.bdm }); const b = r && r.info && r.info.backdrop_path && r.info.backdrop_path[0];
        if (b) { const l = el.querySelector('.lbg'); l.setAttribute('style', bg(b)); l.classList.remove('blur'); el.querySelector('.lpost')?.remove(); }
      } catch {}
    }
  };
  work(); work(); work();
}

/* ============================== CANAIS ============================== */
async function viewLive(rest = []) {
  setTitle('Canais');
  app.innerHTML = subbar('Canais') + `<div class="split three">
    <div class="col cats" id="lc"><div class="center"><div class="spinner"></div></div></div>
    <div class="col mid" id="ll"></div>
    <div class="livebox" id="lp"><div class="placeholder">Selecione um canal para reproduzir.</div></div></div>`;
  tickClock();
  try {
    const cs = await cats('live');
    const all = [{ category_id: '__fav', category_name: 'Favoritos' }, ...cs];
    $('#lc').innerHTML = all.map((c) => catBtn(c, 'data-lcat', 'live')).join('');
    $('#lc').onclick = (e) => { const b = e.target.closest('[data-lcat]'); if (b) loadLiveCat(b.dataset.lcat); };
    const want = rest[0] === 'cat' ? rest[1] : S.live.cat;
    const start = want != null && all.some((c) => String(c.category_id) === String(want)) ? want : (S.favs.live.length ? '__fav' : (cs[0] && cs[0].category_id));
    if (start != null) loadLiveCat(String(start));
  } catch (e) { $('#lc').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }

  $('#ll').onclick = (e) => {
    const fav = e.target.closest('[data-lfav]');
    const row = e.target.closest('[data-lid]');
    if (!row) return;
    const it = S.live.list.find((x) => String(x.stream_id) === row.dataset.lid);
    if (!it) return;
    if (fav) {
      const on = toggleFav('live', { id: it.stream_id, name: it.name, icon: it.stream_icon });
      fav.innerHTML = on ? I.heartF : I.heart;
      if (S.live.cat === '__fav') loadLiveCat('__fav');
      return;
    }
    if (S.live.sel && String(S.live.sel.stream_id) === String(it.stream_id) && S.live.player) {
      return S.live.player.fullscreen(); // mesmo vídeo em tela cheia, sem recarregar
    }
    selectChannel(it);
  };
}

async function loadLiveCat(catId) {
  S.live.cat = catId;
  $$('#lc .cat').forEach((b) => b.classList.toggle('on', b.dataset.lcat === String(catId)));
  const ll = $('#ll'); ll.innerHTML = '<div class="center"><div class="spinner"></div></div>';
  try {
    S.live.list = catId === '__fav'
      ? S.favs.live.map((x) => ({ stream_id: x.id, name: x.name, stream_icon: x.icon }))
      : await items('live', catId);
    if (S.live.cat !== catId) return;
    remember('live', S.live.list);
    ll.innerHTML = S.live.list.length ? S.live.list.map((c) => `
      <div class="chan ${S.live.sel && String(S.live.sel.stream_id) === String(c.stream_id) ? 'on' : ''}" data-lid="${esc(c.stream_id)}">
        <button class="fav f" data-lfav aria-label="Favoritar">${isFav('live', c.stream_id) ? I.heartF : I.heart}</button>
        <button class="f" style="display:flex;align-items:center;gap:12px;flex:1;min-width:0;text-align:left" data-lplay>
          ${chanLogo(c)}<span class="nm">${esc(c.name)}</span></button></div>`).join('')
      : `<div class="empty">${catId === '__fav' ? 'Toque no coração de um canal para adicioná-lo aqui.' : 'Nenhum canal nesta categoria.'}</div>`;
  } catch (e) { ll.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/** Logo do canal; sem logo (ou se a imagem não carregar) mostra as iniciais do canal, nunca um quadrado vazio. */
function chanInitials(n) {
  const w = String(n || '').replace(/^[^A-Za-zÀ-ú0-9]+/, '').replace(/\b(24h|fhd|uhd|hd|sd|4k|h265|hevc)\b/gi, ' ').trim().split(/\s+/).filter(Boolean);
  return ((w[0] || 'TV').slice(0, w.length > 1 ? 1 : 3) + (w[1] ? w[1][0] : '')).toUpperCase();
}
function chanLogo(c) {
  const ic = c.stream_icon ? srv(c.stream_icon) : '';
  return `<span class="lg"><b>${esc(chanInitials(c.name))}</b>${ic ? `<img src="${esc(ic)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}</span>`;
}

async function selectChannel(it) {
  S.live.sel = it;
  $$('#ll .chan').forEach((r) => r.classList.toggle('on', r.dataset.lid === String(it.stream_id)));
  const box = $('#lp');
  if (IOS && NATIVE) { // app do iPhone: o ao vivo abre direto no VLC (o player do iPhone não toca muitas listas)
    if (S.live.player) { S.live.player.destroy(); S.live.player = null; }
    box.innerHTML = '<div class="epg" id="epg"></div>';
    loadEpg(it.stream_id, $('#epg'), () => S.live.sel && String(S.live.sel.stream_id) === String(it.stream_id));
    return playFull({ type: 'live', id: it.stream_id, name: it.name });
  }
  if (NATIVE_LIVE) return openLiveNative(it);
  if (!S.live.player) {
    box.innerHTML = `<div class="pwrap" id="mini"></div><div class="epg" id="epg"></div>`;
    S.live.player = new Player($('#mini'), { mini: true, live: true, trackers: S.cfg.trackers, onFull: () => playFull({ type: 'live', id: S.live.sel.stream_id, name: S.live.sel.name }),
      // no app: se a mini tela não tocar, o canal abre no player do app (o mesmo dos filmes)
      nativeOpen: NATIVE && !IOS ? () => playFull({ type: 'live', id: S.live.sel.stream_id, name: S.live.sel.name }) : null });
  }
  playLiveIn(S.live.player, it.stream_id, it.name);
  const pl = S.live.player, same = () => S.live.sel && String(S.live.sel.stream_id) === String(it.stream_id);
  pl.setInfo({ icon: it.stream_icon ? srv(it.stream_icon) : '', name: it.name });
  // tela cheia mostra o canal, o programa de agora (com a barra) e o próximo, como no Spark
  loadEpg(it.stream_id, $('#epg'), same).then((ls) => { if (same() && S.live.player === pl && ls) pl.setInfo({ icon: it.stream_icon ? srv(it.stream_icon) : '', name: it.name, now: ls[0] && ls[0].st <= Date.now() / 1000 ? ls[0] : null, next: ls[0] && ls[0].st > Date.now() / 1000 ? ls[0] : ls[1] }); });
}

/** App Android: abre o canal no player nativo com a lista da categoria; ao voltar, marca o último canal assistido. */
function openLiveNative(it) {
  if (S.live.player) { S.live.player.destroy(); S.live.player = null; }
  const list = (S.live.list && S.live.list.length ? S.live.list : [it]);
  let index = list.findIndex((c) => String(c.stream_id) === String(it.stream_id));
  const src = index < 0 ? [it] : list; if (index < 0) index = 0;
  const showEpg = (c) => {
    const box = $('#lp'); if (!box) return;
    box.innerHTML = '<div class="epg" id="epg"></div>';
    loadEpg(c.stream_id, $('#epg'), () => S.live.sel && String(S.live.sel.stream_id) === String(c.stream_id));
  };
  showEpg(it);
  return playNative({ type: 'live', id: it.stream_id, name: it.name,
    channels: { index, list: src.map((c) => ({ id: String(c.stream_id), name: c.name, icon: c.stream_icon ? srv(c.stream_icon) : '' })) },
    onLive: (k) => {
      const c = src[k] || it;
      S.live.sel = c;
      $$('#ll .chan').forEach((r) => r.classList.toggle('on', r.dataset.lid === String(c.stream_id)));
      $(`#ll .chan[data-lid="${CSS.escape(String(c.stream_id))}"] [data-lplay]`)?.focus();
      showEpg(c);
    } });
}

/** Formato do ao vivo: o escolhido nas configurações, mas só se a conta permitir (muitos servidores liberam só TS). */
function liveFormat() {
  if (IOS) return 'm3u8';
  const allowed = ((S.user && S.user.formats) || []).map((f) => String(f).toLowerCase());
  let f = S.prefs.player === 'ts' ? 'ts' : 'm3u8';
  if (allowed.length && !allowed.includes(f)) f = allowed.includes('ts') ? 'ts' : allowed.includes('m3u8') ? 'm3u8' : f;
  return f;
}

/* Ao vivo: testa sozinho os caminhos possíveis e usa o primeiro que tocar. O que funcionou fica guardado
   e vira o primeiro da próxima vez (cada servidor IPTV aceita um jeito diferente). */
const ROUTE_KEY = 'velox_live_route';
function liveRoutes() {
  const allowed = ((S.user && S.user.formats) || []).map((f) => String(f).toLowerCase());
  const fmts = IOS ? ['m3u8'] : (S.prefs.player === 'ts' ? ['ts', 'm3u8'] : ['m3u8', 'ts']).filter((f) => !allowed.length || allowed.includes(f));
  if (!fmts.length) fmts.push('m3u8');
  const list = [];
  for (const proxy of [false, true]) for (const f of fmts) list.push({ ext: f, proxy });
  let best = null; try { best = localStorage.getItem(ROUTE_KEY); } catch {}
  if (best) list.sort((a, b) => (`${b.ext}|${b.proxy}` === best) - (`${a.ext}|${a.proxy}` === best));
  return list;
}

async function playLiveIn(player, id, name) {
  track('live', id, name);
  player.loading(name);
  const list = liveRoutes();
  const get = async (r) => {
    const o = await streamInfo('live', id, r.ext, r.proxy);
    return { url: o.url, url2: r.proxy ? null : o.url2, kind: r.ext === 'ts' ? 'ts' : 'hls', ext: r.ext };
  };
  try {
    const first = await get(list[0]);
    player.load({ ...first, p2p: S.prefs.p2p, swarmId: 'live-' + id, title: name, routeIdx: 0,
      probe: () => api('probe', { type: 'live', id, ext: list[0].ext }),
      routes: list.map((r) => () => get(r)),
      onRouteOk: (i) => { const r = list[i]; try { localStorage.setItem(ROUTE_KEY, `${r.ext}|${r.proxy}`); } catch {} } });
  } catch (e) { player.fail(e.message); }
}

async function loadEpg(id, el, still) {
  if (!el) return;
  el.innerHTML = '<div class="center"><div class="spinner sm"></div></div>';
  try {
    const r = await cached('epg|' + id, () => api('xc', { a: 'get_short_epg', stream_id: id, limit: 10 }), 120000);
    if (!still()) return;
    const now = Date.now() / 1000;
    const list = (r && r.epg_listings || []).filter((p) => +p.stop_timestamp > now);
    el.__epg = list.map((p) => ({ title: b64(p.title), desc: b64(p.description || ''), st: +p.start_timestamp, en: +p.stop_timestamp }));
    el.innerHTML = list.length ? list.map((p, k) => {
      const st = +p.start_timestamp, en = +p.stop_timestamp;
      const live = st <= now && now < en;
      const pct = live ? Math.round(((now - st) / (en - st)) * 100) : 0;
      return `<div class="epgi"><div class="t">${I.news}<span>${esc(b64(p.title))}</span>
        <span class="b ${live ? 'live' : 'next'}">${live ? I.radio + ' Ao vivo' : I.clock + ' Próximo'}</span></div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="tm"><span>${hhmm(new Date(st * 1000))} – ${hhmm(new Date(en * 1000))}</span><span>${pct}%</span></div>
        ${k === 0 && p.description ? `<div class="desc">${esc(b64(p.description))}</div>` : ''}</div>`;
    }).join('') : '<div class="placeholder">Sem guia de programação para este canal.</div>';
    return el.__epg;
  } catch { el.innerHTML = '<div class="placeholder">Guia indisponível.</div>'; return []; }
}

/* ============================== JOGOS DO DIA ============================== */
async function viewGames(rest = []) {
  setTitle('Jogos do dia');
  app.innerHTML = `<div class="games">
    <aside class="glist"><div class="ghead"><button class="backbtn sm f" data-back aria-label="Voltar">${I.back}</button><span>JOGOS HOJE</span></div><div id="gl"><div class="center"><div class="spinner"></div></div></div></aside>
    <section class="gright"><div class="gtitle">EVENTO AO VIVO</div>
      <div class="gbar"><b id="gname">Selecione uma transmissão</b><span>${I.clock} <span data-clock></span></span><em id="ghint">Use a coluna da esquerda para escolher um jogo</em></div>
      <div class="gstage"><div class="pwrap" id="gp"><button class="bigplay f" id="gbig" aria-label="Assistir">${I.playO}</button></div>
        <div class="gscore" id="gs"></div><div class="gchans" id="gc"></div></div>
      <div class="gtitle">EVENTOS</div><div class="gevents" id="gev"><div class="noev">${I.clock} Sem eventos</div></div>
    </section></div>`;
  tickClock();
  const paint = async (force) => {
    let gs;
    try { gs = await loadGames(force); } catch (e) { $('#gl').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
    S.games.list = gs;
    const gl = $('#gl'); if (!gl) return;
    if (!gs.length) { gl.innerHTML = '<div class="empty">Nenhum jogo hoje nas ligas configuradas.</div>'; return; }
    gl.innerHTML = gs.map((g) => gameRowHTML(g)).join('');
    const sel = gs.find((g) => g.id === S.games.sel);
    if (sel) showGame(sel, false);
  };
  $('#gl').onclick = (e) => { const b = e.target.closest('[data-gsel]'); if (b) { const g = (S.games.list || []).find((x) => x.id === b.dataset.gsel); if (g) { $$('#gl .grow').forEach((x) => x.classList.toggle('on', x === b)); showGame(g, true); if (innerWidth < 1100) $('.gright').scrollIntoView({ behavior: 'smooth' }); } } };
  if (rest[0]) S.games.sel = decodeURIComponent(rest[0]);
  await paint(false);
  clearInterval(S.games.timer);
  S.games.timer = setInterval(() => { if (ROUTE.startsWith('#/games') && !document.hidden) paint(true); }, 30000);
}

function gameRowHTML(g) {
  const live = g.state === 'in';
  const playing = S.games.player && S.games.playingId === g.id;
  return `<button class="grow f ${S.games.sel === g.id ? 'on' : ''} ${g.state}" data-gsel="${esc(g.id)}">
      <span class="glg" style="${bg(g.league_logo)}"></span>
      <span class="gt h"><b>${esc(g.home.name)}</b><b class="ab">${esc(g.home.short)}</b>${crest(g.home)}</span>
      <span class="gmid">${live ? '<small class="lv">● AO VIVO</small>' : `<small>${esc(g.state === 'post' ? g.label : 'Em breve')}</small>`}<span class="box ${live ? 'live' : ''}">${esc(scoreTxt(g))}</span><small class="lg">${esc(g.league || '')}</small></span>
      <span class="gt a">${crest(g.away)}<b>${esc(g.away.name)}</b><b class="ab">${esc(g.away.short)}</b></span>
      <span class="gtime">${live ? esc(g.label) : esc(g.time)}${playing ? '<em class="playing">Reproduzindo</em>' : ''}</span></button>`;
}

function eventsHTML(g) {
  const ev = [...(g.events || [])].sort((a, b) => (b.half || 1) - (a.half || 1) || parseInt(b.min) - parseInt(a.min));
  if (!ev.length) return `<div class="noev">${I.clock} Sem eventos</div>`;
  const halfName = { 1: '1º TEMPO', 2: '2º TEMPO', 3: 'PRORROGAÇÃO' };
  const ic = (x) => x.type === 'goal' ? `<span class="evi goal">${I.ball}</span>` : `<span class="evi"><i class="card ${x.type === 'red' ? 'red' : 'yel'}"></i></span>`;
  const txt = (x) => x.type === 'goal'
    ? `Gol de ${esc(x.who)}${x.own ? ' (contra)' : ''}${x.pen ? ' (pênalti)' : ''}${x.assist ? ` (assistência: ${esc(x.assist)})` : ''}`
    : `${x.type === 'red' ? 'Cartão vermelho' : 'Cartão amarelo'} — ${esc(x.who)}`;
  let out = '', cur = 0;
  for (const x of ev) {
    if ((x.half || 1) !== cur) { cur = x.half || 1; out += `<div class="evh"><span>${I.clock} ${halfName[cur] || ''}</span></div>`; }
    out += `<div class="evr"><div class="evs">${x.side === 'home' ? `<span class="bub">${txt(x)}</span>` : ''}</div>
      <div class="evc"><b>${esc(x.min)}</b>${ic(x)}</div><div class="evs r">${x.side === 'away' ? `<span class="bub">${txt(x)}</span>` : ''}</div></div>`;
  }
  return out;
}

function showGame(g, userPick) {
  S.games.sel = g.id;
  const live = g.state === 'in';
  $('#gname').textContent = `${g.home.name} x ${g.away.name}`;
  $('#ghint').textContent = [g.league, live ? g.label : g.time].filter(Boolean).join(' · ');
  $('#gs').innerHTML = `<div class="gsT">${crest(g.home)}<b>${esc(g.home.name)}</b></div>
    <div class="gsM">${live ? `<em class="lvmin">${esc(g.label)}</em>` : `<em>${esc(g.state === 'post' ? g.label : 'Hoje · ' + g.time)}</em>`}<strong>${esc(scoreTxt(g))}</strong><span>${esc(g.league || '')}</span></div>
    <div class="gsT">${crest(g.away)}<b>${esc(g.away.name)}</b></div>`;
  const ch = g.channels || [];
  $('#gc').innerHTML = ch.length
    ? `<span class="lbl">Transmissões:</span>` + ch.map((c, k) => `<button class="chip f ${S.games.ch === String(c.id) ? 'on' : ''}" data-gch="${esc(c.id)}" title="${esc(c.name)}">${c.via ? esc(String(c.name).replace(/^[^A-Za-z0-9À-ú]+/, '').slice(0, 26)) : 'Opção ' + (k + 1)}</button>`).join('')
    : `<span class="lbl">Nenhum canal encontrado automaticamente para este jogo.</span><a class="chip f" href="#/live">Abrir canais</a>`;
  if (g.tv && g.tv.length) $('#gc').insertAdjacentHTML('afterbegin', `<span class="lbl gtv">${I.tv} Passa em: <b>${esc(g.tv.join(', '))}</b></span>`);
  $('#gc').onclick = (e) => { const b = e.target.closest('[data-gch]'); if (b) playGameChannel(g, b.dataset.gch); };
  $('#gbig') && ($('#gbig').onclick = () => { if (ch[0]) playGameChannel(g, String(ch[0].id)); else toast('Nenhuma transmissão encontrada para este jogo'); });
  $('#gev').innerHTML = eventsHTML(g);
  if (userPick && ch[0] && S.games.playingId !== g.id) playGameChannel(g, String(ch[0].id));
}

function playGameChannel(g, chId) {
  S.games.ch = chId;
  S.games.playingId = g.id;
  $$('#gl .grow').forEach((r) => { r.querySelector('.playing')?.remove(); if (r.dataset.gsel === g.id) r.querySelector('.gtime').insertAdjacentHTML('beforeend', '<em class="playing">Reproduzindo</em>'); });
  if (IOS && NATIVE) { const c0 = (g.channels || []).find((x) => String(x.id) === chId); $$('#gc .chip').forEach((c) => c.classList.toggle('on', c.dataset.gch === chId)); return playFull({ type: 'live', id: chId, name: c0 ? c0.name : `${g.home.name} x ${g.away.name}` }); }
  $$('#gc .chip').forEach((c) => c.classList.toggle('on', c.dataset.gch === chId));
  const c = (g.channels || []).find((x) => String(x.id) === chId);
  if (NATIVE_LIVE) { // app Android: o jogo abre no player nativo; as opções de transmissão viram a lista de canais
    const chs = g.channels || [];
    const index = Math.max(0, chs.findIndex((x) => String(x.id) === chId));
    return playNative({ type: 'live', id: chId, name: c ? c.name : `${g.home.name} x ${g.away.name}`, sub: `${g.home.name} x ${g.away.name}`,
      channels: chs.length ? { index, list: chs.map((x, k) => ({ id: String(x.id), name: x.name || `Opção ${k + 1}`, icon: '' })) } : null,
      onLive: (k) => { const x = chs[k]; if (x) { S.games.ch = String(x.id); $$('#gc .chip').forEach((el) => el.classList.toggle('on', el.dataset.gch === String(x.id))); } } });
  }
  if (!S.games.player) {
    $('#gp').innerHTML = '';
    S.games.player = new Player($('#gp'), { mini: true, live: true, trackers: S.cfg.trackers, onFull: () => playFull({ type: 'live', id: S.games.ch, name: c ? c.name : 'Ao vivo' }),
      nativeOpen: NATIVE && !IOS ? () => playFull({ type: 'live', id: S.games.ch, name: c ? c.name : 'Ao vivo' }) : null });
  }
  playLiveIn(S.games.player, chId, c ? c.name : '');
}

/* ============================== FILMES / SÉRIES (GRADE) ============================== */
async function viewGrid(type, rest = []) {
  const title = type === 'movie' ? 'Filmes' : 'Séries';
  setTitle(title);
  app.innerHTML = subbar(title) + `<div class="split"><div class="col cats" id="gc"><div class="center"><div class="spinner"></div></div></div>
    <div class="gridcol"><div class="gtools"><div class="searchbar search" style="margin:0">${I.search}<input class="f" id="gf" placeholder="Filtrar nesta categoria"></div></div><div class="grid" id="gg"></div><div id="gmore" style="height:1px"></div></div></div>`;
  tickClock();
  try {
    const cs = await cats(type);
    // como o Spark: "Continuar" vem primeiro (e já aberto) quando tem algo para continuar
    const hasCont = S.cont[type].length > 0;
    const all = [...(hasCont ? [{ category_id: '__cont', category_name: 'Continuar' }] : []), { category_id: '__fav', category_name: 'Favoritos' }, { category_id: '', category_name: 'Todos' }, ...cs];
    $('#gc').innerHTML = all.map((c) => catBtn(c, 'data-gcat', type)).join('');
    $('#gc').onclick = (e) => { const b = e.target.closest('[data-gcat]'); if (b) loadGridCat(type, b.dataset.gcat); };
    const want = rest[0] === 'cat' ? rest[1] : (S.grid.type === type ? S.grid.cat : null);
    const ok = want != null && all.some((c) => String(c.category_id) === String(want));
    loadGridCat(type, ok ? String(want) : hasCont ? '__cont' : (cs[0] ? String(cs[0].category_id) : ''));
    if (ok) setTimeout(() => $(`#gc [data-gcat="${CSS.escape(String(want))}"]`)?.scrollIntoView({ block: 'center' }), 50);
  } catch (e) { $('#gc').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  $('#gf').oninput = (e) => { S.grid.filter = norm(e.target.value); S.grid.shown = 0; $('#gg').innerHTML = ''; moreGrid(); };
  const io = new IntersectionObserver((en) => { if (en[0].isIntersecting) moreGrid(); }, { rootMargin: '600px' });
  io.observe($('#gmore'));
}

async function loadGridCat(type, catId) {
  S.grid = { type, cat: catId, list: [], shown: 0, filter: '' };
  const gf = $('#gf'); if (gf) gf.value = '';
  $$('#gc .cat').forEach((b) => b.classList.toggle('on', b.dataset.gcat === String(catId)));
  const gg = $('#gg'); gg.innerHTML = '<div class="center" style="grid-column:1/-1"><div class="spinner"></div></div>';
  gg.classList.toggle('ccgrid', catId === '__cont');
  if (catId === '__cont') { // cartões deitados com quanto falta, como na tela inicial
    S.grid.list = []; gg.innerHTML = S.cont[type].map((x) => contCardHTML(type, x)).join('') || '<div class="empty" style="grid-column:1/-1">Nada por aqui ainda.</div>';
    fillContArt(gg); return;
  }
  try {
    let list;
    const idk = TYPES[type].id, imk = TYPES[type].img;
    if (catId === '__fav') list = S.favs[type].map((x) => ({ [idk]: x.id, name: x.name, [imk]: x.icon }));
    else if (catId === '__cont') list = S.cont[type].map((x) => ({ [idk]: x.id, name: x.name, [imk]: x.icon }));
    else list = await items(type, catId);
    if (S.grid.cat !== catId || S.grid.type !== type) return;
    remember(type, list);
    S.grid.list = list; gg.innerHTML = '';
    if (!list.length) gg.innerHTML = `<div class="empty" style="grid-column:1/-1">Nada por aqui ainda.</div>`;
    moreGrid();
  } catch (e) { gg.innerHTML = `<div class="empty" style="grid-column:1/-1">${esc(e.message)}</div>`; }
}

function moreGrid() {
  const g = S.grid, gg = $('#gg'); if (!gg || !g.list) return;
  const src = g.filter ? g.list.filter((x) => norm(x.name).includes(g.filter)) : g.list;
  if (g.shown >= src.length) return;
  const next = src.slice(g.shown, g.shown + 90);
  g.shown += next.length;
  gg.insertAdjacentHTML('beforeend', next.map((x) => posterHTML(g.type, x)).join(''));
}

/* ============================== FILME (cartão rápido + página) ============================== */
function closeModal() { const r = $('#modal-root'); if (r.innerHTML) { r.innerHTML = ''; document.body.classList.remove('modal-open'); refreshTitle(); } }

async function movieData(id) {
  const base = itemCache.get('movie:' + id) || S.favs.movie.find((x) => String(x.id) === String(id)) || {};
  let info = {}, md = {};
  try { const r = await xc('get_vod_info', { vod_id: id }); info = (r && r.info) || {}; md = (r && r.movie_data) || {}; } catch {}
  const name = cleanName(md.name || base.name || info.name || '');
  const cover = info.movie_image || info.cover_big || base.stream_icon || base.icon || '';
  return {
    id, name, cover, info,
    back: (info.backdrop_path && info.backdrop_path[0]) || cover,
    ext: md.container_extension || base.container_extension || 'mp4',
    secs: +info.duration_secs || 0,
    cat: String(md.category_id || base.category_id || ''),
    date: info.releasedate || info.release_date || '',
    dur: info.duration ? String(info.duration).replace(/^(\d+):(\d\d):\d\d$/, (_, h, mm) => `${pad(+h)}:${mm}h`) : '',
  };
}

function movieBody(m, inPage) {
  const { info } = m;
  const prog = S.prog['m' + m.id];
  const fav = isFav('movie', m.id);
  return `<div class="mcover" style="${bg(m.cover)}"></div><div class="mbody">
      <h1>${esc(m.name)}</h1><h2>${esc(info.o_name && info.o_name !== m.name ? info.o_name : m.name)}</h2>
      <div class="btns">
        <button class="btn cta f" data-mplay>${I.play} ${prog ? 'Continuar' : 'Assistir'}</button>
        ${prog ? `<button class="btn f" data-mrestart>${I.reload} Do início</button>` : ''}
        <button class="btn f" data-mfav>${fav ? I.heartF : I.heart} <span>${fav ? 'Favoritado' : 'Favoritar'}</span></button>
        ${inPage ? '' : `<button class="btn f" data-mpage>${I.ext} Ir para o filme</button>`}
      </div>
      ${prog && prog.d ? `<div class="mprog"><span class="bar"><i style="width:${Math.min(100, (prog.t / prog.d) * 100)}%"></i></span><small>${hms(prog.t)} / ${hms(prog.d)}</small></div>` : ''}
      <div class="minfo">${m.date ? `<span>${I.cal} ${esc(dateBR(m.date))}</span>` : ''}${info.genre ? `<span>${I.clap} ${esc(info.genre)}</span>` : ''}
        ${m.dur ? `<span>${I.clock} ${esc(m.dur)}</span>` : ''}${+info.rating ? `<span>★ ${esc(info.rating)}</span>` : ''}</div>
      ${info.plot || info.description ? `<div class="syn"><small>${I.lines} Sinopse</small><p>${esc(info.plot || info.description)}</p></div>` : ''}
      ${info.director ? `<div class="cred">${I.user} Direção: ${esc(info.director)}</div>` : ''}
      ${info.cast || info.actors ? `<div class="cred">${I.users} Elenco: ${esc(info.cast || info.actors)}</div>` : ''}
    </div>`;
}

function bindMovie(root, m) {
  const play = (from) => playFull({ type: 'movie', id: m.id, name: m.name, ext: m.ext, startAt: from, icon: m.cover, bd: m.back !== m.cover ? m.back : '', duration: m.secs });
  root.onclick = (e) => {
    if (e.target.closest('[data-mclose]') || e.target === root.querySelector('.mshade')) return closeModal();
    if (e.target.closest('[data-mplay]')) { const p = S.prog['m' + m.id]; return play(p ? p.t : 0); }
    if (e.target.closest('[data-mrestart]')) return play(0);
    if (e.target.closest('[data-mpage]')) { closeModal(); return go('#/movie/' + m.id); }
    const f = e.target.closest('[data-mfav]');
    if (f) { const on = toggleFav('movie', { id: m.id, name: m.name, icon: m.cover }); f.innerHTML = `${on ? I.heartF : I.heart} <span>${on ? 'Favoritado' : 'Favoritar'}</span>`; }
  };
}

async function openMovie(id) {
  const root = $('#modal-root');
  document.body.classList.add('modal-open');
  root.innerHTML = `<div class="mshade"><div class="mcard"><div class="center" style="height:420px"><div class="spinner"></div></div></div></div>`;
  const m = await movieData(id);
  if (!root.firstChild) return;
  document.title = `${m.name} • ${S.cfg.app_name}`;
  root.innerHTML = `<div class="mshade"><div class="mcard" role="dialog" aria-label="${esc(m.name)}"><div class="mblur" style="${bg(m.back)}"></div>
    <button class="closex f" data-mclose aria-label="Fechar">${I.x}</button><div class="minner">${movieBody(m, false)}</div></div></div>`;
  bindMovie(root.firstChild, m);
  focusFirst(root.firstChild);
}

async function viewMoviePage(id) {
  app.innerHTML = subbar('Filmes') + '<div class="center" style="height:60vh"><div class="spinner"></div></div>';
  tickClock();
  const m = await movieData(id);
  setTitle(m.name);
  app.innerHTML = subbar('Filmes') + `<div class="mpage"><div class="mp-bd" style="${bg(m.back)}"></div><div class="minner">${movieBody(m, true)}</div></div><div id="msug"></div>`;
  tickClock();
  bindMovie($('.mpage'), m);
  window.scrollTo(0, 0);
  applyArt('movie', m.name, m.info.tmdb_id || m.info.tmdb, m.back === m.cover, (bd) => { m.back = bd; const e = $('.mp-bd'); if (e) e.style.backgroundImage = `url('${bd}')`; }, $('.mpage .mbody h1'));
  // sugestões: mesma categoria + recentemente adicionados
  const out = $('#msug');
  const same = m.cat ? (await items('movie', m.cat).catch(() => [])).filter((x) => String(x.stream_id) !== String(id)) : [];
  const recent = ((await loadHome().catch(() => ({}))).movies_new || []).filter((x) => String(x.stream_id) !== String(id));
  if (!document.body.contains(out)) return;
  remember('movie', same); remember('movie', recent);
  const sameSorted = [...same].sort((a, b) => (+b.added || 0) - (+a.added || 0)).slice(0, 30);
  out.innerHTML = railHTML('Recentemente adicionados', I.film, recent.slice(0, 30).map((x) => posterHTML('movie', x)).join(''))
    + railHTML('Da mesma categoria', I.clap, sameSorted.map((x) => posterHTML('movie', x)).join(''), m.cat ? `#/movies/cat/${m.cat}` : '');
}

/* ============================== SÉRIE ============================== */
function viewSeriesRoute(rest) { if (rest[0] && rest[0] !== 'cat') return viewSeries(rest[0]); return viewGrid('series', rest); }

async function viewSeries(id) {
  app.innerHTML = subbar('Séries') + '<div class="center" style="height:60vh"><div class="spinner"></div></div>';
  tickClock();
  let r;
  try { r = await xc('get_series_info', { series_id: id }); } catch (e) { app.insertAdjacentHTML('beforeend', `<div class="empty">${esc(e.message)}</div>`); return; }
  const base = itemCache.get('series:' + id) || {};
  const info = (r && r.info) || {};
  const eps = (r && r.episodes) || {};
  const seasons = Object.keys(eps).sort((a, b) => +a - +b);
  const name = cleanName(info.name || base.name || '');
  const cover = info.cover || base.cover || '';
  let back = (info.backdrop_path && info.backdrop_path[0]) || cover;
  const nEps = seasons.reduce((n, s) => n + (eps[s] || []).length, 0);
  setTitle(name);
  const cont = S.cont.series.find((x) => String(x.id) === String(id));
  let curSeason = cont && eps[cont.season] ? String(cont.season) : seasons[0];

  app.innerHTML = subbar('Séries') + `
    <section class="shero"><div class="cover" style="${bg(cover)}"></div>
      <div class="right"><div class="bd" style="${bg(back)}"></div><div class="ct">
        <h1>${esc(name)}</h1>
        <div class="meta"><span>${I.tv} ${seasons.length} Temporada(s)</span><span>${I.clap} ${nEps} Episódio(s)</span>
          ${info.releaseDate ? `<span>${I.cal} ${esc(dateBR(info.releaseDate))}</span>` : ''}${info.genre ? `<span>${I.clap} ${esc(info.genre)}</span>` : ''}</div>
        <div class="meta">${info.director ? `<span>${I.user} Direção: ${esc(info.director)}</span>` : ''}${info.cast ? `<span>${I.users} Elenco: ${esc(String(info.cast).slice(0, 90))}</span>` : ''}</div>
        ${info.plot ? `<div class="syn">${I.lines}<span>${esc(info.plot)}</span></div>` : ''}
      </div></div></section>
    <section class="sbody"><div class="sside">
        <button class="btn cta f" id="sp">${cont ? `Continuar T${esc(cont.season)}E${esc(cont.ep)}` : 'Assistir'}</button>
        <button class="btn f" id="sf" aria-label="Favoritar">${isFav('series', id) ? I.heartF : I.heart}</button></div>
      <div style="min-width:0"><div class="tabs" id="st">${seasons.map((s) => `<button class="f" data-season="${esc(s)}">Temporada ${esc(s)}</button>`).join('')}</div>
        <h3 id="sh" style="margin:14px 10px;font-size:20px"></h3><div class="eps" id="se"></div></div></section>`;
  tickClock();
  applyArt('series', name, info.tmdb || info.tmdb_id, back === cover, (bd) => { back = bd; const e = $('.shero .bd'); if (e) e.style.backgroundImage = `url('${bd}')`; }, $('.shero .ct h1'));

  const flat = seasons.flatMap((s) => (eps[s] || []).map((e) => ({ ...e, season: s })));
  const epTitle = (e) => (e.title && e.title.replace(name, '').replace(/^[\s\-–:]+/, '')) || 'Episódio ' + e.episode_num;
  const showSeason = (s) => {
    curSeason = s;
    $$('#st button').forEach((b) => b.classList.toggle('on', b.dataset.season === s));
    $('#sh').textContent = 'Temporada ' + s;
    $('#se').innerHTML = (eps[s] || []).map((e) => {
      const p = S.prog['e' + e.id]; const pct = p ? (p.t / p.d) * 100 : 0;
      const ei = e.info || {};
      const dur = ei.duration_secs ? Math.round(ei.duration_secs / 60) + ' min' : (ei.duration ? String(ei.duration).replace(/^00:/, '') : '');
      return `<button class="ep f" data-ep="${esc(e.id)}"><div class="th" style="${bg(ei.movie_image || cover)}"><span class="num">E${pad(e.episode_num)}</span>${dur ? `<span class="dur">${esc(dur)}</span>` : ''}</div>
        <div class="nm">${esc(epTitle(e))}</div><div class="pg"><i style="width:${pct}%"></i></div></button>`;
    }).join('') || '<div class="empty">Sem episódios.</div>';
  };
  if (curSeason) showSeason(curSeason); else $('#se').innerHTML = '<div class="empty">Esta série ainda não tem episódios.</div>';

  const playEp = (ep, from) => {
    const idx = flat.findIndex((x) => String(x.id) === String(ep.id));
    const nxt = flat[idx + 1];
    pushCont('series', { id, name, icon: cover, bd: back !== cover ? back : '', season: ep.season, ep: ep.episode_num, epId: ep.id });
    playFull({
      type: 'series', id: ep.id, ext: ep.container_extension || 'mp4', name, duration: (ep.info || {}).duration_secs, sub: `T${ep.season} E${ep.episode_num} - ${epTitle(ep)}`,
      startAt: from ?? (S.prog['e' + ep.id]?.t || 0), next: nxt ? () => playEp(nxt, 0) : null,
      episodes: { seriesId: id, current: String(ep.id), list: flat.filter((x) => x.season === ep.season).map((x) => ({ id: String(x.id), label: `E${pad(x.episode_num)} · ${epTitle(x)}` })), pick: (eid) => { const e2 = flat.find((x) => String(x.id) === eid); if (e2) playEp(e2); } },
      onClose: () => showSeason(curSeason),
    });
  };
  $('#st').onclick = (e) => { const b = e.target.closest('[data-season]'); if (b) showSeason(b.dataset.season); };
  $('#se').onclick = (e) => { const b = e.target.closest('[data-ep]'); if (b) { const ep = flat.find((x) => String(x.id) === b.dataset.ep); if (ep) playEp(ep); } };
  $('#sp').onclick = () => {
    if (!flat.length) return;
    const ep = (cont && flat.find((x) => String(x.id) === String(cont.epId))) || flat[0];
    playEp(ep);
  };
  $('#sf').onclick = () => { const on = toggleFav('series', { id, name, icon: cover }); $('#sf').innerHTML = on ? I.heartF : I.heart; };
}

/* ============================== PLAYER TELA CHEIA ============================== */
let full = null;
/* ============================== APP ANDROID ==============================
   Dentro do app Android o vídeo abre no player nativo (ExoPlayer): toca AC3, HEVC e TS que o navegador não toca. */
const NATIVE = typeof window.AndroidApp !== 'undefined';
/* App Android 1.0.12 ou mais novo: o ao vivo abre direto no player nativo (com troca de canais lá dentro) */
const NATIVE_LIVE = false; // desligado: o ao vivo voltou para a mini tela do site (como antes)
async function playNative({ type, id, name, sub, ext, startAt = 0, next, icon, bd, episodes, channels, onLive }) {
  // no iPhone o player nativo é o VLC, que toca TS de qualquer lista
  // player nativo (ExoPlayer/VLC) toca TS direto, que quase todo servidor libera para o ao vivo
  const allowed = ((S.user && S.user.formats) || []).map((f) => String(f).toLowerCase());
  const isLive = type === 'live', e = isLive ? (IOS || !allowed.length || allowed.includes('ts') ? 'ts' : 'm3u8') : (ext || 'mp4');
  const pkey = (type === 'movie' ? 'm' : 'e') + id;
  const hadLive = S.live.player && S.live.sel ? S.live.sel : null;
  // só um vídeo aberto por vez (muitas listas liberam 1 tela)
  if (S.live.player) { S.live.player.destroy(); S.live.player = null; }
  if (S.games.player) { S.games.player.destroy(); S.games.player = null; }
  track(type, type === 'series' ? (episodes && episodes.seriesId) || id : id, sub ? `${name} · ${sub.split(' - ')[0]}` : name);
  try {
    const r = await api('url', { type, id, ext: e, native: 1 });
    // ao vivo sem DNS reserva: a 2ª tentativa do player é o outro formato (TS <-> HLS)
    if (isLive && !r.url2 && !IOS) { try { const o = await api('url', { type, id, ext: e === 'ts' ? 'm3u8' : 'ts', native: 1 }); r.url2 = o.url; } catch {} }
    const abs = srv;
    window.__appPlayerDone = (pos, dur, ended, idx) => {
      checkAccount(true);
      watching = null;
      if (isLive && onLive) { onLive(+idx || 0); refreshTitle(); return; }
      if (!isLive && dur > 0) {
        saveProgress(pkey, pos, dur);
        if (type === 'movie') pushCont('movie', { id, name, icon: icon || (itemCache.get('movie:' + id) || {}).stream_icon, bd: bd || '' });
      }
      if (ended && next) { next(); return; }
      if (hadLive && ROUTE.startsWith('#/live') && $('#lp')) selectChannel(hadLive);
      refreshTitle();
    };
    // logo do título (TMDB) para aparecer quando pausar, como o Spark
    let logo = '';
    if (!isLive && S.cfg.art_on) {
      try { const k = artKey(type === 'movie' ? 'movie' : 'series', name); const a = await Promise.race([artFor([{ type: type === 'movie' ? 'movie' : 'series', name }]), new Promise((ok) => setTimeout(() => ok({}), 1500))]); logo = ((a || {})[k] || ART[k] || {}).logo || ''; } catch {}
    }
    window.AndroidApp.play(JSON.stringify({ url: abs(r.url), url2: abs(r.url2), title: name, sub: sub || '', live: isLive, start: Math.floor((+startAt || 0) * 1000), logo,
      // lista de canais: o player troca de canal sozinho (cima/baixo no controle, ou a lista na tela)
      ext: e, api: srv('api.php'), channels: channels ? channels.list : undefined, index: channels ? channels.index : 0 }));
  } catch (err) { toast(err.message); }
}
/** Botão voltar do Android: fecha o que estiver aberto; na tela inicial devolve false (o app pergunta se quer sair). */
window.__appBack = () => {
  if (window.__loginKbClose && $('#lkb') && window.__loginKbClose()) return true;
  const atRoot = (ROUTE.startsWith('#/home') || ROUTE.startsWith('#/login') || ROUTE === '#/demo') && !full && !$('#modal-root').innerHTML && !$('.pinmodal') && !$('.cfmodal') && !$('.pseudofs')
    && !document.fullscreenElement && ![S.live.player, S.games.player].some((p) => p && p.menu);
  if (atRoot) return false;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return true;
};

async function playFull({ type, id, name, sub, ext, startAt = 0, next, onClose, icon, bd, episodes, duration }) {
  if (NATIVE) return playNative({ type, id, name, sub, ext, startAt, next, icon, bd, episodes });
  if (full) full.destroy();
  if (S.live.player) S.live.player.pause();
  if (S.games.player) S.games.player.pause();
  const root = $('#player-root');
  root.innerHTML = '<div class="player" id="fp"></div>';
  const isLive = type === 'live';
  const e = isLive ? (IOS ? 'm3u8' : liveFormat()) : (ext || 'mp4');
  const pkey = (type === 'movie' ? 'm' : 'e') + id;
  let lastSave = 0;
  full = new Player($('#fp'), {
    live: isLive, title: name, sub, trackers: S.cfg.trackers, next, episodes,
    onClose: () => { closeFull(); if (onClose) onClose(); },
    onProgress: (t, d) => {
      if (isLive || Date.now() - lastSave < 8000) return;
      lastSave = Date.now();
      saveProgress(pkey, t, d);
      if (type === 'movie') pushCont('movie', { id, name, icon: icon || (itemCache.get('movie:' + id) || {}).stream_icon, bd: bd || '' });
    },
  });
  full.loading(name);
  refreshTitle();
  track(type, type === 'series' ? (episodes && episodes.seriesId) || id : id, sub ? `${name} · ${sub.split(' - ')[0]}` : name);
  try {
    const r = await streamInfo(type, id, e);
    const alts = isLive ? null : async () => {
      // mesma mídia em outros formatos que muitos painéis também entregam
      const out = [];
      for (const x of ['m3u8', 'mp4'].filter((x) => x !== e)) {
        try { const a = await streamInfo(type, id, x); out.push({ url: a.url, ext: x, kind: x === 'm3u8' ? 'hls' : 'file', remux: null }); } catch {}
      }
      return out;
    };
    const probe = isLive ? null : async () => {
      const p = await api('probe', { type, id, ext: e });
      trackErr(type, id, sub ? `${name} · ${sub}` : name, !p.ok ? `fora do ar (${p.code || 'sem resposta'})` : p.https_block ? 'bloqueio HTTPS/HTTP' : `formato ${(p.format || e).toUpperCase()} não decodificado`);
      if (p.https_block) return 'O site está em HTTPS e a DNS em HTTP: o navegador bloqueia o vídeo. Peça ao administrador para ativar o modo Proxy no painel.';
      if (!p.ok) return `Este conteúdo está fora do ar no servidor (erro ${p.code || 'sem resposta'}). Tente outro ou avise o suporte.`;
      const f = (p.format || e).toUpperCase();
      return `O arquivo existe (${f}), mas o navegador não consegue decodificar — geralmente áudio AC3/DTS ou vídeo HEVC. Tente no Microsoft Edge, no app de TV, ou peça ao administrador para ativar a conversão (ffmpeg) na VPS.`;
    };
    full.load({ url: r.url, url2: r.url2, remux: r.remux, ext: e, duration: +duration || 0, alts, probe, kind: e === 'm3u8' ? 'hls' : e === 'ts' && isLive ? 'ts' : 'file', p2p: S.prefs.p2p, swarmId: `${type}-${id}`, startAt });
  } catch (err) { full.fail(err.message); }
}
function closeFull() {
  if (full) { full.destroy(); full = null; }
  watching = S.live.sel && S.live.player ? { type: 'live', id: String(S.live.sel.stream_id), name: S.live.sel.name } : null;
  $('#player-root').innerHTML = '';
  refreshTitle();
  if (S.live.player) S.live.player.resume();
  if (S.games.player) S.games.player.resume();
  setTimeout(() => focusFirst(document.querySelector('#modal-root .mshade') || app), 30);
}

/* ============================== BUSCA ============================== */
/** Busca no estilo TV: teclado na tela à esquerda, resultados em grade à direita. Também aceita o teclado físico. */
async function viewSearch() {
  setTitle('Pesquisar');
  const keys = [...'abcdefghijklmnopqrstuvwxyzç1234567890'];
  app.innerHTML = subbar('Pesquisar') + `<div class="sgrid">
    <aside class="skb">
      <label class="qbox">${I.search}<input class="f" id="q" autocomplete="off" spellcheck="false" placeholder=""></label>
      <div class="keys">${keys.map((k) => `<button class="key f" data-k="${k}">${k}</button>`).join('')}</div>
      <div class="kact"><button class="key f" data-kb="back" aria-label="Apagar">${I.bksp}</button><button class="key f" data-kb="clear" aria-label="Limpar">${I.trash}</button><button class="key f" data-kb="space" aria-label="Espaço">${I.space}</button></div>
    </aside>
    <section class="sres" id="sr"><div class="shint">Digite para pesquisar conteúdos.</div></section></div>`;
  tickClock();
  const q = $('#q');
  let t;
  const changed = () => { clearTimeout(t); t = setTimeout(() => runSearch(q.value), 350); };
  q.oninput = changed;
  $('.skb').onclick = (e) => {
    const k = e.target.closest('[data-k]'), a = e.target.closest('[data-kb]');
    if (k) q.value += k.dataset.k;
    else if (a) q.value = a.dataset.kb === 'back' ? q.value.slice(0, -1) : a.dataset.kb === 'clear' ? '' : q.value + ' ';
    else return;
    changed();
  };
  if (matchMedia('(pointer:fine)').matches) q.focus(); else setTimeout(() => $('.key')?.focus(), 60);
}
async function runSearch(qv) {
  const sr = $('#sr'); const term = qv.trim();
  if (term.length < 2) { sr.innerHTML = '<div class="shint">Digite para pesquisar conteúdos.</div>'; return; }
  sr.innerHTML = '<div class="center"><div class="dots5"><i></i><i></i><i></i><i></i><i></i></div></div>';
  let r;
  try { r = await cached('search|' + norm(term) + (S.prefs.adultBlock ? 1 : 0), () => api('search', { q: term, ...adultQ() })); }
  catch (e) { sr.innerHTML = `<div class="shint">${esc(e.message)}</div>`; return; }
  if ($('#q')?.value.trim() !== term) return;
  const L = r.live || [], M = r.movie || [], Se = r.series || [];
  remember('live', L); remember('movie', M); remember('series', Se);
  const block = (title, html) => html ? `<h3 class="stitle">${title}</h3><div class="sgridr">${html}</div>` : '';
  sr.innerHTML = (block('Filmes', M.map((x) => posterHTML('movie', x)).join('')) + block('Séries', Se.map((x) => posterHTML('series', x)).join(''))
    + block('Canais', L.map(chanTileHTML).join(''))) || '<div class="shint">Nada encontrado.</div>';
}


/** Pergunta com Sim/Não no estilo do app (funciona com mouse, toque e controle remoto). */
function askConfirm(title, text, okLabel = 'Confirmar') {
  return new Promise((done) => {
    const root = document.createElement('div'); root.className = 'cfmodal';
    root.innerHTML = `<div class="cfcard" role="alertdialog" aria-label="${esc(title)}"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}
      <div class="cfbtns"><button class="f" data-c="0">Cancelar</button><button class="f ok" data-c="1">${esc(okLabel)}</button></div></div>`;
    document.body.appendChild(root);
    const bs = [...root.querySelectorAll('button')];
    const close = (v) => { window.removeEventListener('keydown', key, true); root.remove(); done(v); };
    const key = (e) => {
      if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'Backspace') { e.preventDefault(); e.stopImmediatePropagation(); close(false); return; }
      if (e.key.startsWith('Arrow')) { e.preventDefault(); e.stopImmediatePropagation(); const i = bs.indexOf(document.activeElement); bs[(i + 1) % 2].focus(); }
    };
    window.addEventListener('keydown', key, true);
    root.onclick = (e) => { const b = e.target.closest('[data-c]'); if (b) close(b.dataset.c === '1'); else if (e.target === root) close(false); };
    setTimeout(() => bs[0].focus(), 30);
  });
}

/* ============================== CONFIGURAÇÕES ============================== */
function viewSettings(rest) {
  const tab = rest[0] || 'player';
  setTitle('Configurações');
  const its = [['player', 'Player', I.playC], ['adult', 'Adulto', I.shield], ['info', 'Informações', I.info], ['data', 'Dados', I.db],
    ...(window.AndroidApp ? [['app', 'Aplicativo', I.gear]] : []),
    ['reload', 'Recarregar', I.reload], ['logout', 'Deslogar', I.logout], ['back', 'Retornar', I.back]];
  // versão da Play Store: quem atualiza é a loja, então "Aplicativo" fica bloqueado (como no Spark)
  const playApp = (() => { try { return !!window.AndroidApp && !(window.AndroidApp.canUpdate && window.AndroidApp.canUpdate()); } catch { return true; } })();
  app.innerHTML = `<div class="settings"><aside class="sleft"><h2>${I.gear} Configurações</h2>
    ${its.map(([k, t, ic]) => (k === 'app' && playApp
      ? `<button class="sitem f dis" disabled title="Atualizado pela Play Store">${ic}${t}</button>`
      : `<button class="sitem f ${tab === k ? 'on' : ''}" data-st="${k}">${ic}${t}</button>`)).join('')}</aside>
    <section class="sright" id="sr2"></section></div>`;
  $('.sleft').onclick = async (e) => {
    const b = e.target.closest('[data-st]'); if (!b) return;
    const k = b.dataset.st;
    if (k === 'back') return go('#/home');
    if (k === 'reload') return reloadData();
    if (k === 'logout') { if (await askConfirm('Deslogar?', 'Você vai sair da sua conta neste aparelho e voltar para a tela de login.', 'Deslogar')) { await api('logout').catch(() => {}); store.set('velox_tok', ''); store.set('velox_rem', ''); S.user = null; S.memo.clear(); go('#/login'); } return; }
    go('#/settings/' + k);
  };
  const p = $('#sr2');
  const draft = { ...S.prefs };
  const actions = `<div class="sacts"><button class="sbtn f" data-save>Salvar</button><button class="sbtn f" data-reset>Restaurar padrão</button><span class="unsaved" hidden>Alterações não salvas</span></div>`;
  const labelTg = (k, v) => k === 'p2p' ? `P2P: ${v ? 'Ligado' : 'Desligado'}` : `Bloqueio adulto: ${v ? 'Ligado' : 'Desligado'}`;
  const tg = (k) => `<button class="toggle f" data-tg="${k}"><div class="sw ${draft[k] ? 'on' : ''}"><i></i></div><span>${labelTg(k, draft[k])}</span></button>`;
  const dirty = () => {
    const changed = ['player', 'p2p', 'adultBlock'].some((k) => draft[k] !== S.prefs[k]) || !!(p.querySelector('#newpin')?.value);
    const el = p.querySelector('.unsaved'); if (el) el.hidden = !changed;
  };
  const bindSave = () => {
    p.oninput = dirty;
    p.onclick = async (e) => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.dataset.fmt) { draft.player = t.dataset.fmt; $$('[data-fmt]', p).forEach((x) => x.classList.toggle('on', x === t)); }
      if (t.dataset.tg) {
        // desligar o bloqueio adulto pede o PIN
        if (t.dataset.tg === 'adultBlock' && draft.adultBlock && !(await askPin('Digite o PIN para desbloquear o conteúdo adulto'))) return;
        draft[t.dataset.tg] = !draft[t.dataset.tg]; t.querySelector('.sw').classList.toggle('on', draft[t.dataset.tg]); t.querySelector('span').textContent = labelTg(t.dataset.tg, draft[t.dataset.tg]);
      }
      if (t.hasAttribute('data-save')) {
        const np = p.querySelector('#newpin');
        if (np && np.value) {
          if (!/^\d{4,8}$/.test(np.value)) { toast('O PIN precisa ter de 4 a 8 números'); return; }
          if (!(await askPin('Digite o PIN atual para trocar'))) return;
          draft.pin = np.value; np.value = '';
        }
        const adultChanged = draft.adultBlock !== S.prefs.adultBlock;
        S.prefs = { ...draft }; save('prefs'); toast('Configurações salvas');
        if (adultChanged) { S.memo.clear(); itemCache.clear(); }
      }
      if (t.hasAttribute('data-reset')) {
        if (S.prefs.adultBlock === false && !(await askPin('Digite o PIN para restaurar o padrão'))) return;
        S.prefs = { ...defaultPrefs(), pin: S.prefs.pin }; save('prefs'); S.memo.clear(); toast('Padrão restaurado'); return viewSettings(rest);
      }
      dirty();
    };
  };

  if (tab === 'player') {
    p.innerHTML = `<div class="spanel"><h3><span class="i">${I.playC}</span>Player</h3>
      <div class="sbox"><div class="lbl"><span class="li">${I.sliders}</span>Tipo de Player</div><div class="seg">
        <button class="f ${draft.player !== 'ts' ? 'on' : ''}" data-fmt="hls">${I.copy} HLS (M3U8)</button>
        <button class="f ${draft.player === 'ts' ? 'on' : ''}" data-fmt="ts">${I.eq} MPEG-TS (TS)</button></div></div>
      ${tg('p2p')}
      <p class="hint">P2P: quem assiste o mesmo canal compartilha pedaços do vídeo entre si (só em HLS).</p></div>${actions}`;
    bindSave();
  } else if (tab === 'adult') {
    p.innerHTML = `<div class="spanel"><h3><span class="i">${I.shield}</span>Adulto</h3>${tg('adultBlock')}
      <div class="sbox pinbox"><div class="lbl"><span class="li">${I.shield}</span>Definir novo PIN (mín. 4)</div>
        <input id="newpin" class="f pinin" type="password" inputmode="numeric" maxlength="8" placeholder="****" autocomplete="new-password"></div>
      <p class="hint">Com o bloqueio ligado, categorias como “Adultos”, “XXX” ou “+18” ficam escondidas. Para desligar é preciso o PIN${S.prefs.pin ? '' : ' (padrão: 0000)'}.</p></div>${actions}`;
    bindSave();
  } else if (tab === 'info') {
    const u = S.user || {};
    const exp = u.exp_date ? new Date(+u.exp_date * 1000).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) + (u.timezone ? ` (${u.timezone})` : '') : 'Ilimitado';
    p.innerHTML = `<div class="spanel"><h3><span class="i">${I.info}</span>Informações da assinatura</h3><div class="igrid">
      <div class="icard"><div class="k">${I.userC} Usuário</div><div class="v">${esc(u.username)}</div></div>
      <div class="icard"><div class="k">${I.check} Status</div><div class="v">${esc(u.status)}</div></div>
      <div class="icard"><div class="k">${I.calX} Expiração</div><div class="v">${esc(exp)}</div></div>
      <div class="icard"><div class="k">${I.monitor} Telas contratadas</div><div class="v">${esc(u.max_connections ?? '-')}</div></div>
      <div class="icard full"><div class="k">${I.list} Formatos permitidos</div><div class="v">${esc((u.formats || []).join(', ').toUpperCase() || '-')}</div></div>
    </div></div>`;
    api('refresh_me').then((r) => { S.user = r.user; }).catch(() => {});
  } else if (tab === 'app') {
    // versão instalada x versão enviada no painel; botão para atualizar na hora
    const A = window.AndroidApp || {};
    const curName = (() => { try { return String(A.version()); } catch { return '-'; } })();
    const curCode = (() => { try { return +A.versionCode(); } catch { return 0; } })();
    const canUp = (() => { try { return !!(A.canUpdate && A.canUpdate()); } catch { return false; } })();
    p.innerHTML = `<div class="spanel"><h3><span class="i">${I.gear}</span>Aplicativo</h3><div class="igrid">
      <div class="icard"><div class="k">${I.check} Versão instalada</div><div class="v">${esc(curName)}</div></div>
      <div class="icard"><div class="k">${I.reload} Versão disponível</div><div class="v" id="appnew">…</div></div>
      <div class="icard full"><div class="k">${I.info} Atualização</div><div class="v" id="appmsg" style="font-size:16px;font-weight:500">${canUp ? 'Procurando…' : 'Esta versão é atualizada pela Play Store.'}</div></div></div></div>
      <div class="sacts">${canUp ? `<button class="sbtn f" data-appup>${I.reload} Atualizar agora</button>` : ''}<button class="sbtn f" data-appchk>Verificar de novo</button></div>`;
    const check = () => fetch(srv('api.php?action=app_update'), { cache: 'no-store' }).then((r) => r.json()).then((u) => {
      const nw = $('#appnew'), msg = $('#appmsg'); if (!nw) return null;
      nw.textContent = u && u.code ? (u.name || String(u.code)) : 'Nenhuma no painel';
      if (canUp && msg) msg.textContent = u && u.url && +u.code > curCode ? 'Tem versão nova. Toque em "Atualizar agora".' : 'Você já está na versão mais nova.';
      return u;
    }).catch(() => { const nw = $('#appnew'); if (nw) nw.textContent = 'Sem conexão'; return null; });
    check();
    p.onclick = async (e) => {
      if (e.target.closest('[data-appchk]')) { $('#appnew').textContent = '…'; check(); }
      if (e.target.closest('[data-appup]')) {
        const u = await check();
        if (!u || !u.url) return toast('Nenhum APK enviado no painel.');
        if (+u.code <= curCode) return toast('Você já está na versão mais nova.');
        // usa o aviso de atualização (mostra o progresso do download) e já começa a baixar
        if (await window.appCheckUpdate(true)) { const g = document.querySelector('#appupd [data-u="go"]'); if (g) g.click(); }
        else { try { A.update(srv(u.url)); toast('Baixando a atualização…'); } catch { toast('Não foi possível iniciar a atualização.'); } }
      }
    };
  } else if (tab === 'data') {
    const keys = [['Canais favoritos', S.favs.live], ['Filmes favoritos', S.favs.movie], ['Séries favoritas', S.favs.series], ['Continue · Filmes', S.cont.movie], ['Continue · Séries', S.cont.series]];
    const total = LS.size('favs') + LS.size('cont') + LS.size('prog');
    p.innerHTML = `<div class="spanel"><h3><span class="i">${I.db}</span>Dados</h3>
      <div class="dgrid"><div>
        <div class="icard" style="margin-bottom:16px"><div class="k">${I.list} Dados de mídia</div><div class="v">${fmtBytes(total)}</div></div>
        <div class="icard"><div class="k">${I.db} Armazenamento do app</div><div class="v" id="quota">…</div></div></div>
      <div class="dlist"><div style="color:#9aa1b2;font-size:20px;font-weight:500">Categorias</div>
        ${keys.map(([n, arr]) => `<div class="r"><span>${n}</span><b>${arr.length} (${fmtBytes(arr.length ? JSON.stringify(arr).length : 0)})</b></div>`).join('')}</div></div>
      <div class="sacts"><button class="sbtn f" data-cf>${I.heart} Limpar favoritos</button><button class="sbtn f" data-cc>${I.playSq} Limpar continue assistindo</button><button class="sbtn f" data-up>Atualizar</button></div></div>`;
    if (navigator.storage?.estimate) navigator.storage.estimate().then((q) => { const el = $('#quota'); if (el) el.textContent = `${fmtBytes(q.usage || 0)} de ${(q.quota / 1073741824).toFixed(2)} GB (${Math.round(((q.usage || 0) / (q.quota || 1)) * 100)}%)`; });
    else $('#quota').textContent = `${fmtBytes(JSON.stringify(localStorage).length)} de 5 MB`;
    p.onclick = (e) => {
      if (e.target.closest('[data-cf]')) askConfirm('Limpar favoritos?', 'Os canais, filmes e séries salvos como favoritos serão apagados deste aparelho.', 'Limpar').then((ok) => { if (!ok) return; S.favs = { live: [], movie: [], series: [] }; save('favs'); viewSettings(rest); toast('Favoritos limpos com sucesso.'); });
      if (e.target.closest('[data-cc]')) askConfirm('Limpar “continue assistindo”?', 'O histórico de onde você parou nos filmes e séries será apagado deste aparelho.', 'Limpar').then((ok) => { if (!ok) return; S.cont = { movie: [], series: [] }; S.prog = {}; save('cont'); save('prog'); viewSettings(rest); toast('Continue assistindo limpo com sucesso.'); });
      if (e.target.closest('[data-up]')) viewSettings(rest);
    };
  }
}
const defaultPrefs = () => ({ player: 'hls', p2p: S.cfg.p2p_default === true, adultBlock: true, v: 2 });

/** Pede o PIN (padrão 0000) com teclado numérico na tela — funciona com controle remoto. */
function askPin(title) {
  return new Promise((done) => {
    const want = String(S.prefs.pin || '0000');
    const root = document.createElement('div');
    root.className = 'pinmodal';
    root.innerHTML = `<div class="pincard" role="dialog" aria-label="${esc(title)}"><h3>${I.shield} ${esc(title)}</h3>
      <div class="pindots">${'<i></i>'.repeat(want.length)}</div><p class="pinerr" hidden>PIN incorreto</p>
      <div class="pinpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button class="f" data-n="${n}">${n}</button>`).join('')}
        <button class="f" data-x="cancel">Cancelar</button><button class="f" data-n="0">0</button><button class="f" data-x="del">${I.bksp}</button></div></div>`;
    document.body.appendChild(root);
    let v = '';
    const paint = () => $$('.pindots i', root).forEach((d, i) => d.classList.toggle('on', i < v.length));
    const close = (ok) => { window.removeEventListener('keydown', key, true); root.remove(); done(ok); };
    const push = (n) => {
      if (v.length >= want.length) return;
      v += n; paint();
      if (v.length === want.length) {
        if (v === want) return setTimeout(() => close(true), 120);
        $('.pinerr', root).hidden = false; root.querySelector('.pincard').classList.add('shake');
        setTimeout(() => { v = ''; paint(); root.querySelector('.pincard').classList.remove('shake'); }, 450);
      }
    };
    const key = (e) => {
      if (/^\d$/.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); push(e.key); }
      else if (e.key === 'Backspace') { e.preventDefault(); e.stopImmediatePropagation(); v = v.slice(0, -1); paint(); }
      else if (e.key === 'Escape' || e.key === 'GoBack') { e.preventDefault(); e.stopImmediatePropagation(); close(false); }
    };
    window.addEventListener('keydown', key, true);
    root.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.n) push(b.dataset.n);
      else if (b.dataset.x === 'del') { v = v.slice(0, -1); paint(); }
      else close(false);
    };
    setTimeout(() => root.querySelector('[data-n="1"]').focus(), 30);
  });
}

/* ============================== NAVEGAÇÃO POR CONTROLE / TECLADO ============================== */
function visible(el) { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; }
function layer() { return $('.cfmodal') || $('.pinmodal') || $('#player-root .player') || $('#modal-root .mshade') || app; }
function focusFirst(scope) {
  if (!scope || matchMedia('(pointer:coarse)').matches) return;
  if (scope.contains(document.activeElement) && document.activeElement !== document.body) return;
  const el = $$('.f', scope).find((x) => visible(x) && !x.disabled && x.tagName !== 'INPUT');
  if (el) el.focus({ preventScroll: true });
}
function move(dir) {
  const scope = layer();
  const cur = document.activeElement;
  const els = $$('.f', scope).filter((x) => x !== cur && visible(x) && !x.disabled);
  if (!scope.contains(cur) || cur === document.body) { if (els[0]) els[0].focus(); return; }
  const a = cur.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best = null, bs = Infinity;
  for (const el of els) {
    const b = el.getBoundingClientRect();
    const bx = b.left + b.width / 2, by = b.top + b.height / 2;
    const dx = bx - ax, dy = by - ay;
    let main, side;
    if (dir === 'ArrowRight') { if (b.left < a.right - 4 && dx <= 4) continue; main = dx; side = dy; }
    else if (dir === 'ArrowLeft') { if (b.right > a.left + 4 && dx >= -4) continue; main = -dx; side = dy; }
    else if (dir === 'ArrowDown') { if (b.top < a.bottom - 4 && dy <= 4) continue; main = dy; side = dx; }
    else { if (b.bottom > a.top + 4 && dy >= -4) continue; main = -dy; side = dx; }
    if (main <= 0) continue;
    const s = main + Math.abs(side) * 2.2;
    if (s < bs) { bs = s; best = el; }
  }
  if (best) { best.focus({ preventScroll: true }); best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); }
}
function goBack() {
  if (full) return closeFull();
  if (window.__loginKbClose && window.__loginKbClose()) return;
  if (DEMO.on) { if (ROUTE.startsWith('#/demolive')) go('#/demo'); return; }
  if ($('#modal-root').innerHTML) return closeModal();
  if (ROUTE.startsWith('#/home') || ROUTE.startsWith('#/login')) return;
  if (history.state && history.state.r && history.state.prev !== false && history.length > 1) history.back(); else go('#/home');
}
// anel de foco só aparece quando a pessoa navega pelas setas/controle (não depois de Esc ou do mouse)
document.addEventListener('keydown', (e) => { if (e.key.startsWith('Arrow') || e.key === 'Tab') document.body.classList.add('kbd'); }, true);
document.addEventListener('pointerdown', () => document.body.classList.remove('kbd'), true);

document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  const typing = tag === 'INPUT' || tag === 'TEXTAREA';
  if (full && full.onKey(e)) return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    if (typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
    e.preventDefault(); move(e.key);
  } else if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack' || (e.key === 'Backspace' && !typing)) {
    e.preventDefault();
    const mp = [S.live.player, S.games.player].find((p) => p && p.menu);
    if (mp) return mp.closeMenu();
    if (document.fullscreenElement) return document.exitFullscreen().catch(() => {});
    goBack();
  }
});

/* ============================== TÍTULO DA ABA ==============================
   Cada tela muda o título da aba do navegador ("Filmes • App"); tocando algo mostra "▶ Nome". */
const PAGE_TITLES = { home: 'Início', live: 'Canais', movies: 'Filmes', series: 'Séries', movie: 'Filmes', search: 'Pesquisar', settings: 'Configurações', games: 'Jogos do dia', hub: 'Streaming', login: 'Entrar' };
let pageTitle = '';
function setTitle(t) { pageTitle = t || ''; refreshTitle(); }
function refreshTitle() {
  const app = S.cfg.app_name || 'WebPlayer';
  document.title = full && full.o && full.o.title ? `▶ ${full.o.title} • ${app}` : pageTitle ? `${pageTitle} • ${app}` : app;
}

/* ============================== TEMA / ESTATÍSTICAS ============================== */
function applyTheme(t) {
  if (!t) return;
  const r = document.documentElement.style;
  if (t.acc) r.setProperty('--acc', t.acc);
  if (t.g1 && t.g2) { r.setProperty('--grad', `linear-gradient(90deg,${t.g1} 0%,${t.g2} 100%)`); r.setProperty('--grad-card', `linear-gradient(90deg,${t.g1},${t.g2})`); }
  // no app, o fundo escuro padrão vira o tom do Spark (menos escuro); cor própria do painel continua valendo
  if (t.bg && document.documentElement.classList.contains('inapp') && /^#0d0f14$/i.test(t.bg)) t = { ...t, bg: '' };
  if (t.bg) { r.setProperty('--bg', t.bg); document.body.style.background = t.bg; const m = $('meta[name="theme-color"]'); if (m) m.content = t.bg; }
}

/** Batida a cada minuto: o painel sabe quem está online e o que está assistindo. */
let watching = null;
function beat() { if (S.user) api('beat', {}, { device: deviceKey(), what: watching }).catch(() => {}); }
setInterval(beat, 60000);
function track(type, id, name) { watching = { type, id: String(id), name }; api('play', {}, watching).catch(() => {}); beat(); }
function trackErr(type, id, name, reason) { api('perr', {}, { type, id: String(id), name, reason }).catch(() => {}); }

/* Telas grandes (TV 4K, monitores 2K): aumenta tudo na mesma proporção para não ficar miúdo. */
function fitScreen() {
  // no app a escala já vem pronta (site desenhado em 1920); aqui só monitores/TVs grandes no navegador
  const w = window.innerWidth, z = !document.documentElement.classList.contains('tvapp') && w > 1960 ? Math.min(w / 1700, 2.4) : 1;
  document.documentElement.style.zoom = z === 1 ? '' : String(z);
}
window.addEventListener('resize', fitScreen);
fitScreen();

/* ============================== BOOT ============================== */
(async function boot() {
  splash('Conectando');
  try { S.cfg = await api('config'); }
  catch (e) { splashOut(); app.innerHTML = `<div class="empty" style="padding-top:30vh">${esc(e.message)}</div>`; return; }
  splash('Verificando sua conta');
  if (!S.prefs) { S.prefs = defaultPrefs(); save('prefs'); }
  if ((S.prefs.v || 1) < 2) { S.prefs.p2p = false; S.prefs.v = 2; save('prefs'); } // P2P desligado por padrão
  applyTheme(S.cfg.theme);
  if (S.cfg.logo) { const fi = $('link[rel="icon"]'); if (fi) { fi.href = S.cfg.logo; fi.removeAttribute('type'); } }
  document.title = S.cfg.app_name;
  try { const r = await api('me'); S.user = r.user; setTimeout(checkAccount, 4000); } catch (e) { S.user = null; if (/expirou/i.test(e.message)) setTimeout(() => toast(e.message, 9000), 600); }
  setTimeout(beat, 3000);
  // links antigos com #/... ainda funcionam; depois o endereço fica limpo
  if (location.hash.startsWith('#/')) ROUTE = location.hash;
  history.replaceState({ r: ROUTE, prev: false }, '', CLEAN_URL);
  if (S.user && ROUTE.startsWith('#/home')) {
    splash('Carregando sua lista');
    await loadHome().catch(() => {});
  }
  await router();
  splashOut();
  // baixa o player em segundo plano para o 1º canal abrir mais rápido
  setTimeout(() => preloadEngines(S.prefs.p2p), 1500);
})();
