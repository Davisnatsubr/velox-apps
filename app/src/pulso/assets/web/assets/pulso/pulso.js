/* PULSO — app do cliente. O tempo é a interface: o que está no ar agora vem primeiro. */
import { Player, preloadEngines, IOS } from '../js/player.js?v=2.0.9';
import { I } from '../js/icons.js?v=2.0.9';

/* ============================== ESTADO ============================== */
const LS = {
  get(k, d) { try { const v = localStorage.getItem('pl_' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('pl_' + k, JSON.stringify(v)); } catch {} },
};
const S = {
  cfg: {}, user: null,
  prefs: LS.get('prefs', null),
  favs: LS.get('favs', { live: [], movie: [], series: [] }),
  cont: LS.get('cont', { movie: [], series: [] }),
  prog: LS.get('prog', {}),
  memo: new Map(), inflight: new Map(),
  stage: null, stageCh: null, guideCat: null, guideOff: 0, explore: {},
};
const save = (k) => LS.set(k, S[k]);
const defaultPrefs = () => ({ player: 'hls', p2p: S.cfg.p2p_default === true, adultBlock: true });

/* ============================== UTIL ============================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bg = (u) => (u ? `background-image:url('${String(u).replace(/["'\\\n\r()<>]/g, encodeURIComponent)}')` : '');
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const pad = (n) => String(n).padStart(2, '0');
const hm = (t) => { const d = new Date(t * 1000); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const nowS = () => Date.now() / 1000;
const cleanName = (n) => String(n || '').replace(/\s*\[(l|cam|leg|dub)\]\s*/ig, ' ').trim();
const isLeg = (n) => /\[l\]|\bleg(endado)?\b/i.test(n);
const ADULT = /(adult|xxx|\+ ?18|18 ?\+|adulto|porn)/i;
const small = () => innerWidth < 700;
const hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2400); }
function deviceKey() { let k = LS.get('dk', null); if (!k) { k = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2); LS.set('dk', k); } return k; }
const pulseSVG = (cls = '') => `<svg class="${cls}" viewBox="0 0 220 60" aria-hidden="true"><path d="M0 30h70l12-22 16 44 14-30 8 8h100"/></svg>`;
const loader = () => `<div class="load"><div class="beat">${pulseSVG()}</div></div>`;
function logo() { return S.cfg.logo ? `<img src="${esc(srv(S.cfg.logo))}" alt="">` : `<svg viewBox="0 0 64 64"><path d="M6 34h14l6-14 10 28 8-20 4 6h10" fill="none" stroke="#ff4d6d" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`; }

/* ============================== API ==============================
   No app com interface própria (como o Spark) a página abre do aparelho e fala com o servidor por API:
   API_BASE é o endereço do servidor e a sessão vai num token (cabeçalho), não em cookie. */
const API_BASE = (() => { try { return window.AndroidApp && window.AndroidApp.apiBase ? String(window.AndroidApp.apiBase()) : ''; } catch { return ''; } })();
const LOCAL_APP = !!API_BASE;
const tokStore = { get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} } };
const srv = (u) => (u ? new URL(u, API_BASE || location.href).href : '');
window.__apiBase = API_BASE;

async function api(action, params = {}, body) {
  const headers = body ? { 'Content-Type': 'application/json' } : {};
  if (LOCAL_APP) { headers['X-Velox-App'] = '1'; const t = tokStore.get('velox_tok'), m = tokStore.get('velox_rem'); if (t) headers['X-App-Token'] = t; if (m) headers['X-App-Remember'] = m; }
  const r = await fetch(API_BASE + 'api.php?' + new URLSearchParams({ action, ...params }), body
    ? { method: 'POST', headers, body: JSON.stringify(body), credentials: 'same-origin' }
    : { headers, credentials: 'same-origin' });
  if (LOCAL_APP) { const t = r.headers.get('X-App-Token'), m = r.headers.get('X-App-Remember'); if (t) tokStore.set('velox_tok', t); if (m) tokStore.set('velox_rem', m); }
  let j = null; try { j = await r.json(); } catch {}
  if (j && j.expired && action !== 'login') { S.user = null; showExpired(j.error); throw new Error(j.error); }
  if (r.status === 401 && action !== 'login') { S.user = null; go('login', true); throw new Error(j?.error || 'Sessão expirada'); }
  if (!r.ok) throw new Error(j?.error || `Erro ${r.status}`);
  return j;
}
/* Lista vencida ou usuário apagado no servidor: tela própria com Fechar app / Recarregar / Sair. */
function showExpired(msg) {
  if (document.getElementById('expired')) return;
  const el = document.createElement('div'); el.id = 'expired'; el.className = 'expired';
  el.innerHTML = `<div class="exbox"><div class="exlogo">${logo()}</div><div class="exbar"><i></i></div><p>${esc(msg || 'Usuário não localizado ou vencido!')}</p>
    <div class="exacts">${window.AndroidApp && window.AndroidApp.exit ? '<button class="f" data-x="close">Fechar app</button>' : ''}
    <button class="f pri" data-x="reload">Recarregar</button><button class="f red" data-x="out">Sair</button></div></div>`;
  document.body.appendChild(el);
  el.onclick = async (e) => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    if (b.dataset.x === 'close') { try { window.AndroidApp.exit(); } catch {} }
    else if (b.dataset.x === 'reload') location.reload();
    else { await api('logout').catch(() => {}); tokStore.set('velox_tok', ''); tokStore.set('velox_rem', ''); el.remove(); S.user = null; go('login', true); }
  };
  setTimeout(() => el.querySelector('.pri')?.focus(), 50);
}
/* Proteção: confere a conta no servidor IPTV (vencida, apagada ou bloqueada no painel -> tela de vencido). */
let lastChk = 0;
function checkAccount(force) {
  if (!S.user) return;
  if (!force && Date.now() - lastChk < 60000) return;
  lastChk = Date.now();
  api('refresh_me').then((r) => { if (r && r.user) S.user = r.user; }).catch(() => {});
}
setInterval(() => checkAccount(true), 5 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkAccount(); });
window.addEventListener('hashchange', () => checkAccount());
window.__appResumed = () => checkAccount(true);
window.__onPlayerError = () => checkAccount(true);

function cached(key, fn, ttl = 0) {
  const m = S.memo.get(key);
  if (m && (!ttl || Date.now() - m.t < ttl)) return Promise.resolve(m.v);
  if (S.inflight.has(key)) return S.inflight.get(key);
  const p = fn().then((v) => { S.memo.set(key, { v, t: Date.now() }); S.inflight.delete(key); return v; }).catch((e) => { S.inflight.delete(key); throw e; });
  S.inflight.set(key, p); return p;
}
const xc = (a, p = {}) => cached('xc|' + a + '|' + new URLSearchParams(p), () => api('xc', { a, ...p }));
const T = {
  live: { cats: 'get_live_categories', list: 'get_live_streams', id: 'stream_id', img: 'stream_icon' },
  movie: { cats: 'get_vod_categories', list: 'get_vod_streams', id: 'stream_id', img: 'stream_icon' },
  series: { cats: 'get_series_categories', list: 'get_series', id: 'series_id', img: 'cover' },
};
async function cats(type) { const l = (await xc(T[type].cats)) || []; return S.prefs.adultBlock ? l.filter((c) => !ADULT.test(c.category_name)) : l; }
async function items(type, cat) { const l = await xc(T[type].list, cat ? { category_id: cat } : {}); return Array.isArray(l) ? l : []; }
const adultQ = () => (S.prefs.adultBlock ? { adult: 1 } : {});
const loadHome = () => cached('home' + (S.prefs.adultBlock ? 1 : 0), () => api('home', adultQ()));
const loadNow = (force) => cached('now', () => api('now', { fav: S.favs.live.map((x) => x.id).join(','), ...adultQ() }), force ? 1 : 60000);
const loadGames = () => (S.cfg.games_on && !(S.user && S.user.review) ? cached('games', () => api('games').then((r) => (r.need_client ? clientGames(r) : r.games || [])), 30000) : Promise.resolve([]));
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
const epg = (ids) => api('epg', { ids: ids.join(',') }).then((r) => r.epg || {});

/* ============================== FAVORITOS / PROGRESSO / ESTATÍSTICA ============================== */
const isFav = (t, id) => S.favs[t].some((x) => String(x.id) === String(id));
function toggleFav(t, o) { const i = S.favs[t].findIndex((x) => String(x.id) === String(o.id)); if (i >= 0) S.favs[t].splice(i, 1); else S.favs[t].unshift(o); save('favs'); S.memo.delete('now'); toast(i >= 0 ? 'Removido dos favoritos' : 'Salvo nos favoritos'); return i < 0; }
function saveProg(k, t, d) { if (!d || !isFinite(d)) return; if (t > d - 60) delete S.prog[k]; else S.prog[k] = { t: Math.floor(t), d: Math.floor(d) }; save('prog'); }
function pushCont(t, o) { S.cont[t] = [o, ...S.cont[t].filter((x) => String(x.id) !== String(o.id))].slice(0, 30); save('cont'); }
let watching = null;
function beat() { if (S.user) api('beat', {}, { device: deviceKey(), what: watching }).catch(() => {}); }
setInterval(beat, 60000);
function track(type, id, name) { watching = { type, id: String(id), name }; api('play', {}, watching).catch(() => {}); beat(); }

/* ============================== NAVEGAÇÃO (endereço fixo) ============================== */
const app = $('#app');
let ROUTE = 'agora';
const URL0 = location.pathname + location.search;
function go(r, replace) { ROUTE = r; try { history[replace ? 'replaceState' : 'pushState']({ r }, '', URL0); } catch {} render(); }
window.addEventListener('popstate', (e) => { closeAll(); ROUTE = (e.state && e.state.r) || 'agora'; render(); });

const VIEWS = { login: vLogin, agora: vAgora, canais: vCanais, filmes: () => vExplore('movie'), series: () => vExplore('series') };
const TITLES = { login: 'Entrar', agora: 'Início', canais: 'Canais', filmes: 'Filmes', series: 'Séries' };
async function render() {
  stopStage();
  if (!S.user && ROUTE !== 'login') ROUTE = 'login';
  if (S.user && ROUTE === 'login') ROUTE = 'agora';
  document.title = `${TITLES[ROUTE] || ''} · ${S.cfg.app_name || 'Pulso'}`;
  await (VIEWS[ROUTE] || vAgora)();
  window.scrollTo(0, 0);
}

function shell(content) {
  const tabs = [['agora', 'Início', I.home], ['canais', 'Canais', I.radio], ['filmes', 'Filmes', I.film], ['series', 'Séries', I.tv], ['busca', 'Buscar', I.search], ['conta', 'Conta', I.userC]];
  app.innerHTML = `${content}<nav class="dock" aria-label="Navegação">${tabs.map(([k, t, ic]) => `<button class="f ${ROUTE === k ? 'on' : ''}" data-tab="${k}">${ic}<span>${t}</span></button>`).join('')}</nav>`;
  tick();
}
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-tab]');
  if (t) { const k = t.dataset.tab; if (k === 'busca') return openSearch(); if (k === 'conta') return openAccount(); return go(k); }
});

function topbar(extra = '') {
  return `<header class="top"><div class="clock"><b data-clock>--:--</b><span data-date></span></div><div class="topr">${extra}<span class="brandmark">${logo()}</span></div></header>`;
}
function tick() {
  const d = new Date();
  $$('[data-clock]').forEach((e) => (e.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`));
  $$('[data-date]').forEach((e) => (e.textContent = d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })));
}
setInterval(tick, 20000);

/* ============================== LOGIN ============================== */
function vLogin() {
  app.innerHTML = `<section class="login">
    <div class="left"><div class="clock"><b data-clock>--:--</b></div><p>${esc(S.cfg.slogan && S.cfg.slogan.length < 90 ? S.cfg.slogan : 'Entre para ver o que está no ar agora.')}</p>
      <svg class="wave" viewBox="0 0 520 70" aria-hidden="true"><path d="M0 35h180l14-26 18 52 16-36 10 10h282"/></svg></div>
    <form id="lf" autocomplete="on">
      <div class="brand">${logo()}<span>${esc(S.cfg.app_name || 'Pulso')}</span></div>
      <label class="fld"><span>Usuário</span><input class="f" id="lu" name="username" autocomplete="username" required></label>
      <label class="fld"><span>Senha</span><input class="f" id="lp" name="password" type="password" autocomplete="current-password" required></label>
      <button class="btn go f" id="lb">Entrar</button>
      <div class="err" id="le" role="alert"></div>
      <small>Aparelho ${esc(deviceKey().slice(0, 8))} · versão ${esc(S.cfg.version || '')}</small>
    </form></section>`;
  tick();
  $('#lf').onsubmit = async (e) => {
    e.preventDefault();
    const b = $('#lb'); b.disabled = true; b.textContent = 'Entrando…'; $('#le').textContent = '';
    try { const r = await api('login', {}, { username: $('#lu').value.trim(), password: $('#lp').value.trim() }); S.user = r.user; S.memo.clear(); go('agora', true); beat(); }
    catch (err) { $('#le').textContent = err.message; b.disabled = false; b.textContent = 'Entrar'; }
  };
}

/* ============================== INÍCIO ============================== */
async function vAgora() {
  shell(topbar('<span id="airchip"></span>') + `<main>
    <section class="hero" id="hero"><div class="hslide skel"></div></section>
    <section class="sec hidden" id="s-games"><div class="sech"><h2>Jogos de hoje</h2><span class="hint" id="g-hint"></span></div><div class="scores" id="scores"></div></section>
    <section class="sec hidden" id="s-air"><div class="sech"><h2>No ar agora</h2><button class="more f" data-tab="canais">Todos os canais ${I.chevR}</button></div><div class="shelf" id="air"></div></section>
    <section class="sec hidden" id="s-cont"><div class="sech"><h2>Continue de onde parou</h2></div><div class="shelf" id="cont"></div></section>
    <section class="sec hidden" id="s-binge"><div class="sech"><h2>Para maratonar</h2><span class="hint">séries com episódios novos</span></div><div class="shelf" id="binge"></div></section>
    <section class="sec hidden" id="s-new"><div class="sech"><h2>Chegou agora</h2><span class="hint">filmes adicionados</span></div><div class="shelf posters" id="newm"></div></section>
  </main>`);

  const cont = [...S.cont.series.map((x) => ({ ...x, t: 'series' })), ...S.cont.movie.map((x) => ({ ...x, t: 'movie' }))].slice(0, 16);
  if (cont.length) {
    $('#s-cont').classList.remove('hidden');
    $('#cont').innerHTML = cont.map((x) => { const p = S.prog[(x.t === 'movie' ? 'm' + x.id : 'e' + x.epId)]; return `<button class="wide f" data-open="${x.t}" data-id="${esc(x.id)}"><div class="img" style="${bg(x.back || x.icon)}">${p ? `<div class="bar"><i style="width:${(p.t / p.d) * 100}%"></i></div>` : ''}</div><b>${esc(x.name)}</b><small>${x.t === 'series' ? `Temporada ${esc(x.season)} · episódio ${esc(x.ep)}` : 'Filme'}</small></button>`; }).join('');
  }

  loadHome().then((h) => {
    if (ROUTE !== 'agora') return;
    const su = (h.series_updated || []).slice(0, 16), mn = (h.movies_new || []).slice(0, 18);
    let hero = (h.hero || []).slice(0, 6);
    if (!hero.length) hero = su.filter((x) => x.cover).slice(0, 5);
    paintHero(hero);
    if (su.length) { $('#s-binge').classList.remove('hidden'); $('#binge').innerHTML = su.map((x) => `<button class="wide f" data-open="series" data-id="${esc(x.series_id)}"><div class="img" style="${bg((x.backdrop_path && x.backdrop_path[0]) || x.cover)}"></div><b>${esc(cleanName(x.name))}</b><small>${esc(String(x.genre || 'Série').split(/[,/]/)[0])}</small></button>`).join(''); }
    if (mn.length) { $('#s-new').classList.remove('hidden'); $('#newm').innerHTML = mn.map((m) => posterHTML('movie', m)).join(''); }
  }).catch(() => { $('#hero')?.remove(); });

  loadNow().then((r) => {
    const chans = (r.channels || []).filter((c) => c.name);
    S.chans = chans;
    if (ROUTE !== 'agora' || !chans.length) return;
    $('#s-air').classList.remove('hidden');
    $('#air').innerHTML = chans.map(airCard).join('');
  }).catch(() => {});

  const paintGames = (gs) => {
    if (ROUTE !== 'agora' || !gs || !gs.length || !$('#scores')) return;
    const live = gs.filter((g) => g.state === 'in');
    $('#airchip').innerHTML = live.length ? `<span class="airchip"><i class="airdot"></i>${live.length} ${live.length === 1 ? 'jogo' : 'jogos'} ao vivo</span>` : '';
    $('#s-games').classList.remove('hidden');
    $('#g-hint').textContent = live.length ? 'placar atualiza sozinho' : '';
    $('#scores').innerHTML = gs.filter((g) => g.state !== 'post').concat(gs.filter((g) => g.state === 'post')).slice(0, 20).map(scoreHTML).join('');
  };
  loadGames().then(paintGames).catch(() => {});
  clearInterval(S.agoraT);
  S.agoraT = setInterval(() => { if (ROUTE !== 'agora' || document.hidden) return; S.memo.delete('games'); loadGames().then(paintGames).catch(() => {}); }, 30000);
}

/** Cartão de canal com o programa que está passando. */
function airCard(c) {
  const n = c.now, pr = n ? Math.min(100, ((nowS() - n.s) / (n.e - n.s)) * 100) : 0;
  return `<button class="airc f" data-play="${esc(c.id)}" style="--tint:hsl(${hue(c.name)} 42% 30%)">
    <span class="airh">${c.icon ? `<img src="${esc(c.icon)}" alt="" loading="lazy">` : `<i>${esc(c.name.replace(/^\d+\s*-\s*/, '').slice(0, 2).toUpperCase())}</i>`}<span>${esc(c.name)}</span></span>
    <b>${esc(n ? n.t : 'Ao vivo')}</b>
    ${n ? `<span class="prog"><i style="width:${pr}%"></i></span><small>${hm(n.s)} – ${hm(n.e)}${c.next ? ` · depois ${esc(c.next.t)}` : ''}</small>` : '<small>Sem guia de programação</small>'}
  </button>`;
}

/** Destaque: séries com imagem grande, trocando sozinho. */
function paintHero(list) {
  const box = $('#hero'); if (!box) return;
  if (!list.length) { box.remove(); return; }
  box.innerHTML = list.map((x, i) => `<article class="hslide ${i ? '' : 'on'}" style="${bg((x.backdrop_path && x.backdrop_path[0]) || x.cover)}">
      <div class="htext"><small>${esc([String(x.genre || '').split(/[,/]/)[0], String(x.releaseDate || '').slice(0, 4), +x.rating ? '★ ' + Number(x.rating).toFixed(1) : ''].filter(Boolean).join('  ·  ') || 'Série')}</small>
        <h1>${esc(cleanName(x.name))}</h1>${x.plot ? `<p>${esc(x.plot)}</p>` : ''}
        <div class="acts"><button class="btn go f" data-open="series" data-id="${esc(x.series_id)}">${I.play} Ver episódios</button></div></div></article>`).join('')
    + (list.length > 1 ? `<div class="hpager">${list.map((_, i) => `<button class="f ${i ? '' : 'on'}" data-hi="${i}" aria-label="Destaque ${i + 1}"><i></i></button>`).join('')}</div>` : '');
  let cur = 0;
  const show = (i) => { cur = (i + list.length) % list.length; $$('.hslide', box).forEach((s, k) => s.classList.toggle('on', k === cur)); $$('.hpager button', box).forEach((b, k) => { b.classList.toggle('on', k === cur); b.classList.remove('run'); if (k === cur) { void b.offsetWidth; b.classList.add('run'); } }); };
  show(0);
  box.onclick = (e) => { const b = e.target.closest('[data-hi]'); if (b) { show(+b.dataset.hi); restart(); return; } if (!e.target.closest('button')) { const go = $('.hslide.on [data-open]', box); if (go) go.click(); } };
  let paused = false;
  box.onmouseenter = box.onfocusin = () => { paused = true; box.classList.add('hold'); };
  box.onmouseleave = box.onfocusout = () => { paused = false; box.classList.remove('hold'); };
  const restart = () => { clearInterval(S.heroT); if (list.length > 1) S.heroT = setInterval(() => { if (!paused && ROUTE === 'agora' && !document.hidden) show(cur + 1); }, 8000); };
  restart();
}

function crest(t) { return t.logo ? `<span class="crest" style="${bg(t.logo)}"></span>` : `<span class="crest ini">${esc((t.short || t.name || '?').slice(0, 3))}</span>`; }
function scoreHTML(g) {
  const score = g.state === 'pre' ? g.time : `${g.home.score || 0}–${g.away.score || 0}`;
  return `<button class="score f ${g.state}" data-game="${esc(g.id)}"><span class="tm">${crest(g.home)}<span>${esc(g.home.name)}</span></span>
    <span class="mid"><strong>${esc(score)}</strong><small>${esc(g.state === 'pre' ? (g.league || 'hoje') : g.label)}</small></span>
    <span class="tm">${crest(g.away)}<span>${esc(g.away.name)}</span></span></button>`;
}


/* ============================== CANAIS ============================== */
function stopStage() { if (S.stage) { try { S.stage.destroy(); } catch {} S.stage = null; } }
async function vCanais() {
  shell(topbar() + `<main class="live">
    <nav class="words" id="ccats">${loader()}</nav>
    <div class="livewrap">
      <aside class="lpanel" id="lpanel"><div class="lscreen" id="lscreen"><div class="lhint">${I.radio}<span>Escolha um canal na lista</span></div></div><div class="linfo" id="linfo"></div></aside>
      <section class="clist"><label class="find">${I.search}<input class="f" id="cf" placeholder="Filtrar canais"></label><div id="clist">${loader()}</div></section>
    </div></main>`);
  let cs = [];
  try { cs = await cats('live'); } catch (e) { $('#clist').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if (ROUTE !== 'canais') return;
  const all = [{ category_id: '__fav', category_name: 'Favoritos' }, ...cs];
  if (!S.liveCat) S.liveCat = S.favs.live.length ? '__fav' : String(cs[0]?.category_id || '');
  $('#ccats').innerHTML = all.map((c) => `<button class="f ${String(c.category_id) === S.liveCat ? 'on' : ''}" data-ccat="${esc(c.category_id)}">${esc(c.category_name)}</button>`).join('');
  $('#ccats .on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  $('#ccats').onclick = (e) => { const b = e.target.closest('[data-ccat]'); if (!b) return; S.liveCat = b.dataset.ccat; $$('#ccats button').forEach((x) => x.classList.toggle('on', x === b)); $('#cf').value = ''; loadChannels(); };
  let t; $('#cf').oninput = () => { clearTimeout(t); t = setTimeout(filterChannels, 150); };
  $('#clist').onclick = (e) => { const r = e.target.closest('[data-ch]'); if (r) pickChannel(r.dataset.ch); };
  $('#linfo').onclick = (e) => {
    if (e.target.closest('[data-lfull]')) { if (S.stage) S.stage.fullscreen(); return; }
    const f = e.target.closest('[data-lfav]'); if (f && S.liveSel) { const c = S.liveSel; const on = toggleFav('live', { id: c.id, name: c.name, icon: c.icon }); f.innerHTML = `${on ? I.heartF : I.heart} ${on ? 'Favorito' : 'Favoritar'}`; }
  };
  await loadChannels();
  if (S.liveSel && ROUTE === 'canais') pickChannel(S.liveSel.id, true);
}
function filterChannels() {
  const q = norm($('#cf')?.value || '');
  $$('#clist .crow').forEach((r) => (r.hidden = q && !norm(r.dataset.n).includes(q)));
}
async function loadChannels() {
  const box = $('#clist'); if (!box) return;
  box.innerHTML = loader();
  const cat = S.liveCat;
  const list = cat === '__fav' ? S.favs.live.map((x) => ({ stream_id: x.id, name: x.name, stream_icon: x.icon, num: '' })) : await items('live', cat).catch(() => []);
  if (S.liveCat !== cat || !$('#clist')) return;
  const chs = list.map((x, i) => ({ id: String(x.stream_id), name: x.name, icon: x.stream_icon, num: x.num || i + 1 }));
  S.liveList = chs; S.liveEpg = S.liveEpg || {};
  if (!chs.length) { box.innerHTML = `<div class="empty">${cat === '__fav' ? 'Seus canais favoritos aparecem aqui. Abra um canal e toque em “Favoritar”.' : 'Nenhum canal nesta categoria.'}</div>`; return; }
  box.innerHTML = chs.map((c) => `<button class="crow f ${S.liveSel && S.liveSel.id === c.id ? 'on' : ''}" data-ch="${esc(c.id)}" data-n="${esc(c.name)}">
      <span class="cnum">${esc(c.num)}</span>
      <span class="clogo">${c.icon ? `<img src="${esc(c.icon)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>
      <span class="cmain"><b>${esc(c.name)}</b><small class="cnow" data-now="${esc(c.id)}">${nowLine(S.liveEpg[c.id])}</small></span>
      ${isFav('live', c.id) ? `<span class="cfav">${I.heartF}</span>` : ''}</button>`).join('');
  filterChannels();
  // guia dos canais em lotes (os primeiros 120)
  const need = chs.slice(0, 120).filter((c) => !S.liveEpg[c.id]).map((c) => c.id);
  for (let i = 0; i < need.length; i += 20) {
    const part = await epg(need.slice(i, i + 20)).catch(() => ({}));
    Object.assign(S.liveEpg, part);
    if (S.liveCat !== cat || !$('#clist')) return;
    Object.keys(part).forEach((id) => { const el = $(`#clist [data-now="${CSS.escape(id)}"]`); if (el) el.innerHTML = nowLine(part[id]); });
    if (S.liveSel && part[S.liveSel.id]) paintLiveInfo();
  }
}
function nowLine(list) {
  if (!list) return '';
  const n = list.find((p) => p.s <= nowS() && nowS() < p.e);
  if (!n) return list.length ? `Às ${hm(list[0].s)}: ${esc(list[0].t)}` : '';
  return `<i class="mini-prog"><i style="width:${((nowS() - n.s) / (n.e - n.s)) * 100}%"></i></i>${esc(n.t)}`;
}
async function pickChannel(id, silent) {
  const c = (S.liveList || []).find((x) => x.id === String(id)) || (S.liveSel && S.liveSel.id === String(id) ? S.liveSel : null);
  if (!c) return;
  // tocar de novo no canal que já está passando = tela cheia
  if (!silent && S.liveSel && S.liveSel.id === c.id && S.stage) { S.stage.fullscreen(); return; }
  S.liveSel = c;
  $$('#clist .crow').forEach((r) => r.classList.toggle('on', r.dataset.ch === c.id));
  paintLiveInfo();
  stopStage();
  if (IOS && NATIVE) { // app do iPhone: o ao vivo abre direto no VLC (o player do iPhone não toca muitas listas)
    const hs = $('#lscreen'); if (hs) hs.innerHTML = `<div class="lhint">${I.play}<span>Abrindo no player…</span></div>`;
    if (!S.liveEpg[c.id]) epg([c.id]).then((m) => { Object.assign(S.liveEpg, m); if (S.liveSel === c) paintLiveInfo(); }).catch(() => {});
    playFull({ type: 'live', id: c.id, name: c.name });
    return;
  }
  const host = $('#lscreen'); if (!host) return;
  host.innerHTML = '<div class="pwrap" id="lp"></div>';
  const p = (S.stage = new Player($('#lp'), { mini: true, live: true, trackers: S.cfg.trackers, onFull: () => playFull({ type: 'live', id: c.id, name: c.name }) }));
  track('live', c.id, c.name);
  try {
    const ext = (S.prefs.player === 'ts' && !IOS) ? 'ts' : 'm3u8';
    const r = await api('url', { type: 'live', id: c.id, ext });
    if (S.stage !== p) return;
    p.load({ url: r.url, url2: r.url2, kind: ext === 'ts' ? 'ts' : 'hls', p2p: S.prefs.p2p, swarmId: 'live-' + c.id, title: c.name, probe: makeProbe('live', c.id, c.id, ext, c.name) });
  } catch (e) { if (S.stage === p) p.fail(e.message); }
  if (!S.liveEpg[c.id]) epg([c.id]).then((m) => { Object.assign(S.liveEpg, m); if (S.liveSel === c) paintLiveInfo(); }).catch(() => {});
}
function paintLiveInfo() {
  const c = S.liveSel, box = $('#linfo'); if (!c || !box) return;
  const L = (S.liveEpg[c.id] || []).filter((p) => p.e > nowS());
  const n = L.find((p) => p.s <= nowS()), rest = L.filter((p) => p !== n).slice(0, 5);
  const fav = isFav('live', c.id);
  box.innerHTML = `<div class="lhead"><span class="lname">${esc(c.name)}</span>
      <span class="lbtns"><button class="btn f" data-lfav>${fav ? I.heartF : I.heart} ${fav ? 'Favorito' : 'Favoritar'}</button><button class="btn go f" data-lfull>${I.fs} Tela cheia</button></span></div>
    ${n ? `<h2>${esc(n.t)}</h2><div class="when">${hm(n.s)} – ${hm(n.e)} · faltam ${Math.max(1, Math.round((n.e - nowS()) / 60))} min</div><div class="prog"><i style="width:${((nowS() - n.s) / (n.e - n.s)) * 100}%"></i></div>${n.d ? `<p class="desc">${esc(n.d)}</p>` : ''}` : '<p class="desc">Sem guia de programação para este canal.</p>'}
    ${rest.length ? `<ol class="nextlist">${rest.map((p) => `<li><time>${hm(p.s)}</time><span>${esc(p.t)}</span></li>`).join('')}</ol>` : ''}`;
}

/* ============================== EXPLORAR (filmes / séries) ============================== */
function posterHTML(type, x) {
  const id = x[T[type].id], img = x[T[type].img];
  const p = type === 'movie' ? S.prog['m' + id] : null;
  return `<button class="pst f" data-open="${type}" data-id="${esc(id)}"><div class="img" style="${bg(img)}">${img ? '' : `<span class="noi">${esc(cleanName(x.name))}</span>`}
    ${isLeg(x.name) ? '<span class="tag">LEG</span>' : ''}${p ? `<div class="bar"><i style="width:${(p.t / p.d) * 100}%"></i></div>` : ''}</div>
    <b>${esc(cleanName(x.name))}</b>${+x.rating ? `<small>★ ${esc(Number(x.rating).toFixed(1))}</small>` : ''}</button>`;
}
async function vExplore(type) {
  const st = (S.explore[type] ||= { cat: null, q: '' });
  shell(topbar() + `<main><nav class="words" id="ecats">${loader()}</nav>
    <div class="filter"><label class="find">${I.search}<input class="f" id="ef" placeholder="Filtrar ${type === 'movie' ? 'filmes' : 'séries'} desta estante" value="${esc(st.q)}"></label></div>
    <section class="grid" id="eg"></section><div id="emore" style="height:1px"></div></main>`);
  let cs = [];
  try { cs = await cats(type); } catch (e) { $('#eg').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  const all = [{ category_id: '__fav', category_name: 'Favoritos' }, { category_id: '__all', category_name: 'Tudo' }, ...cs];
  if (st.cat == null) st.cat = String(cs[0]?.category_id || '__all');
  $('#ecats').innerHTML = all.map((c) => `<button class="f ${String(c.category_id) === st.cat ? 'on' : ''}" data-ecat="${esc(c.category_id)}">${esc(c.category_name)}</button>`).join('');
  $('#ecats .on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  let list = [], shown = 0;
  const more = () => {
    const g = $('#eg'); if (!g) return;
    const q = norm(st.q), src = q ? list.filter((x) => norm(x.name).includes(q)) : list;
    if (!shown && !src.length) { g.innerHTML = `<div class="empty">${st.cat === '__fav' ? 'Nada salvo ainda. Use “Favoritar” nos detalhes.' : 'Nada encontrado nesta estante.'}</div>`; return; }
    const next = src.slice(shown, shown + 84); shown += next.length;
    g.insertAdjacentHTML('beforeend', next.map((x) => posterHTML(type, x)).join(''));
  };
  const load = async () => {
    const cat = st.cat; $('#eg').innerHTML = loader(); shown = 0;
    if (cat === '__fav') list = S.favs[type].map((x) => ({ [T[type].id]: x.id, name: x.name, [T[type].img]: x.icon }));
    else list = await items(type, cat === '__all' ? '' : cat).catch(() => []);
    if (st.cat !== cat || !$('#eg')) return;
    S.lists = { ...(S.lists || {}), [type]: list };
    $('#eg').innerHTML = ''; more();
  };
  $('#ecats').onclick = (e) => { const b = e.target.closest('[data-ecat]'); if (!b) return; st.cat = b.dataset.ecat; $$('#ecats button').forEach((x) => x.classList.toggle('on', x === b)); load(); };
  let t; $('#ef').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value; shown = 0; $('#eg').innerHTML = ''; more(); }, 200); };
  new IntersectionObserver((en) => { if (en[0].isIntersecting) more(); }, { rootMargin: '800px' }).observe($('#emore'));
  load();
}

/* ============================== FOLHAS (detalhes, conta) ============================== */
function openSheet(html, narrow) {
  const root = $('#sheet-root');
  root.innerHTML = `<div class="veil" data-close></div><aside class="sheet ${narrow ? 'narrow' : ''}" role="dialog">${html}</aside>`;
  document.body.style.overflow = 'hidden';
  setTimeout(() => $('.sheet .f', root)?.focus({ preventScroll: true }), 60);
  return $('.sheet', root);
}
function closeSheet() { const r = $('#sheet-root'); if (r.innerHTML) { r.innerHTML = ''; document.body.style.overflow = ''; return true; } return false; }
function closeAll() { closeSheet(); closeSearch(); }
document.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });

async function openMovie(id) {
  const sh = openSheet(loader());
  let r = {}; try { r = await xc('get_vod_info', { vod_id: id }); } catch {}
  const info = r.info || {}, md = r.movie_data || {};
  const base = (S.lists?.movie || []).find((x) => String(x.stream_id) === String(id)) || {};
  const name = cleanName(md.name || info.name || base.name || '');
  const back = (info.backdrop_path && info.backdrop_path[0]) || info.movie_image || base.stream_icon;
  const ext = md.container_extension || base.container_extension || 'mp4';
  const p = S.prog['m' + id], fav = isFav('movie', id);
  const icon = info.movie_image || base.stream_icon;
  const secs = +info.duration_secs || (String(info.duration || '').split(':').reduce((a, x) => a * 60 + (+x || 0), 0));
  const dur = secs >= 60 ? (secs >= 3600 ? `${Math.floor(secs / 3600)}h${pad(Math.floor(secs % 3600 / 60))}` : `${Math.round(secs / 60)} min`) : '';
  const cat = String(md.category_id || base.category_id || '');
  const sugg = (S.lists?.movie || []).filter((x) => String(x.category_id) === cat && String(x.stream_id) !== String(id)).slice(0, 12);
  sh.innerHTML = `<div class="shead" style="${bg(back)}"><button class="sclose f" data-close aria-label="Fechar">${I.x}</button><h2>${esc(name)}</h2></div>
    <div class="sbody">
      <div class="facts">${info.releasedate ? `<span>${I.cal} ${esc(String(info.releasedate).slice(0, 4))}</span>` : ''}${dur ? `<span>${I.clock} ${dur}</span>` : ''}${+info.rating ? `<span>★ ${esc(info.rating)}</span>` : ''}${info.genre ? `<span>${esc(info.genre)}</span>` : ''}</div>
      <div class="acts"><button class="btn go f" data-mplay>${I.play} ${p ? 'Continuar' : 'Assistir'}</button>${p ? `<button class="btn f" data-mfrom0>${I.reload} Do início</button>` : ''}
        <button class="btn f" data-mfav>${fav ? I.heartF : I.heart} ${fav ? 'Favorito' : 'Favoritar'}</button></div>
      ${info.plot ? `<p class="plot">${esc(info.plot)}</p>` : ''}
      ${info.director ? `<p class="credit">Direção <b>${esc(info.director)}</b></p>` : ''}${info.cast ? `<p class="credit">Elenco <b>${esc(info.cast)}</b></p>` : ''}
      ${sugg.length ? `<h3 class="subh">Da mesma estante</h3><div class="shelf posters">${sugg.map((x) => posterHTML('movie', x)).join('')}</div>` : ''}
    </div>`;
  const play = (from) => { closeSheet(); playFull({ type: 'movie', id, name, ext, startAt: from, duration: +info.duration_secs || 0, onProgress: (t, d) => { saveProg('m' + id, t, d); pushCont('movie', { id, name, icon, back }); } }); };
  sh.onclick = (e) => {
    if (e.target.closest('[data-mplay]')) play(p ? p.t : 0);
    if (e.target.closest('[data-mfrom0]')) play(0);
    const f = e.target.closest('[data-mfav]'); if (f) { const on = toggleFav('movie', { id, name, icon }); f.innerHTML = `${on ? I.heartF : I.heart} ${on ? 'Favorito' : 'Favoritar'}`; }
  };
}

async function openSeries(id) {
  const sh = openSheet(loader());
  let r = {}; try { r = await xc('get_series_info', { series_id: id }); } catch {}
  const info = r.info || {}, eps = r.episodes || {};
  const name = cleanName(info.name || ''), cover = info.cover || '';
  const back = (info.backdrop_path && info.backdrop_path[0]) || cover;
  const seasons = Object.keys(eps).sort((a, b) => +a - +b);
  const flat = seasons.flatMap((s) => (eps[s] || []).map((e) => ({ ...e, season: s })));
  const cont = S.cont.series.find((x) => String(x.id) === String(id));
  let cur = cont && eps[cont.season] ? String(cont.season) : seasons[0];
  const fav = isFav('series', id);
  const epTitle = (e) => (e.title && e.title.replace(name, '').replace(/^[\s\-–:]+/, '')) || 'Episódio ' + e.episode_num;
  sh.innerHTML = `<div class="shead" style="${bg(back)}"><button class="sclose f" data-close aria-label="Fechar">${I.x}</button><h2>${esc(name)}</h2></div>
    <div class="sbody">
      <div class="facts"><span>${seasons.length} ${seasons.length === 1 ? 'temporada' : 'temporadas'}</span><span>${flat.length} episódios</span>${info.genre ? `<span>${esc(info.genre)}</span>` : ''}${+info.rating ? `<span>★ ${esc(info.rating)}</span>` : ''}</div>
      <div class="acts"><button class="btn go f" data-splay>${I.play} ${cont ? `Continuar T${esc(cont.season)} E${esc(cont.ep)}` : 'Assistir do início'}</button>
        <button class="btn f" data-sfav>${fav ? I.heartF : I.heart} ${fav ? 'Favorito' : 'Favoritar'}</button></div>
      ${info.plot ? `<p class="plot">${esc(info.plot)}</p>` : ''}
      <div class="seasons">${seasons.map((s) => `<button class="f ${s === cur ? 'on' : ''}" data-season="${esc(s)}">Temporada ${esc(s)}</button>`).join('')}</div>
      <div class="eplist" id="eps"></div>
    </div>`;
  const paint = () => {
    $('#eps', sh).innerHTML = (eps[cur] || []).map((e) => {
      const p = S.prog['e' + e.id], ei = e.info || {};
      return `<button class="ep f" data-ep="${esc(e.id)}"><div class="th" style="${bg(ei.movie_image || back)}">${p ? `<div class="bar"><i style="width:${(p.t / p.d) * 100}%"></i></div>` : ''}</div>
        <span><b>${esc(e.episode_num)}. ${esc(epTitle(e))}</b><small>${ei.duration_secs ? Math.round(ei.duration_secs / 60) + ' min' : ''}</small></span></button>`;
    }).join('') || '<p class="empty">Sem episódios.</p>';
  };
  paint();
  const playEp = (ep) => {
    closeSheet();
    const list = flat.filter((x) => x.season === ep.season), i = flat.findIndex((x) => x.id === ep.id), nxt = flat[i + 1];
    pushCont('series', { id, name, icon: cover, back, season: ep.season, ep: ep.episode_num, epId: ep.id });
    playFull({ type: 'series', id: ep.id, name, sub: `T${ep.season} E${ep.episode_num} - ${epTitle(ep)}`, ext: ep.container_extension || 'mp4', duration: (ep.info || {}).duration_secs,
      startAt: S.prog['e' + ep.id]?.t || 0, next: nxt ? () => playEp(nxt) : null, trackId: id,
      episodes: { current: String(ep.id), list: list.map((x) => ({ id: String(x.id), label: `E${pad(x.episode_num)} · ${epTitle(x)}` })), pick: (eid) => { const e2 = flat.find((x) => String(x.id) === eid); if (e2) playEp(e2); } },
      onProgress: (t, d) => saveProg('e' + ep.id, t, d) });
  };
  sh.onclick = (e) => {
    const s = e.target.closest('[data-season]'); if (s) { cur = s.dataset.season; $$('.seasons button', sh).forEach((b) => b.classList.toggle('on', b === s)); paint(); return; }
    const b = e.target.closest('[data-ep]'); if (b) { const ep = flat.find((x) => String(x.id) === b.dataset.ep); if (ep) playEp(ep); return; }
    if (e.target.closest('[data-splay]') && flat.length) playEp((cont && flat.find((x) => String(x.id) === String(cont.epId))) || flat[0]);
    const f = e.target.closest('[data-sfav]'); if (f) { const on = toggleFav('series', { id, name, icon: cover }); f.innerHTML = `${on ? I.heartF : I.heart} ${on ? 'Favorito' : 'Favoritar'}`; }
  };
}

function openGame(id) {
  const g = (S.memo.get('games')?.v || []).find((x) => x.id === id); if (!g) return;
  const ch = g.channels || [];
  const sh = openSheet(`<div class="shead" style="min-height:220px;background:radial-gradient(120% 120% at 50% 0%,#1d3a33,var(--ink))"><button class="sclose f" data-close aria-label="Fechar">${I.x}</button>
    <div style="width:100%">${scoreHTML(g).replace('class="score f', 'class="score" style="background:transparent;min-width:0;width:100%" data-x="')}</div></div>
    <div class="sbody"><div class="facts">${g.league ? `<span>${esc(g.league)}</span>` : ''}<span>${esc(g.state === 'pre' ? 'começa às ' + g.time : g.state === 'post' ? 'encerrado' : g.label)}</span></div>
    ${ch.length ? `<h3 style="font:600 20px var(--display)">Onde assistir</h3>${ch.map((c, k) => `<button class="opt f" data-gch="${esc(c.id)}"><span><b>Opção ${k + 1}</b><small>${esc(c.name)}</small></span>${I.play}</button>`).join('')}` : '<p class="empty" style="padding:20px 0">Nenhuma transmissão encontrada na sua lista para este jogo.</p>'}
    ${(g.events || []).length ? `<h3 style="font:600 20px var(--display);margin-top:26px">Lances</h3>${g.events.slice().reverse().map((x) => `<div class="opt"><span><b>${esc(x.min)} ${x.type === 'goal' ? 'Gol' : x.type === 'red' ? 'Vermelho' : 'Amarelo'} · ${esc(x.side === 'home' ? g.home.name : g.away.name)}</b><small>${esc(x.who)}${x.assist ? ` (assistência: ${esc(x.assist)})` : ''}</small></span></div>`).join('')}` : ''}
    </div>`, true);
  sh.onclick = (e) => { const b = e.target.closest('[data-gch]'); if (b) { const c = ch.find((x) => String(x.id) === b.dataset.gch); closeSheet(); playFull({ type: 'live', id: b.dataset.gch, name: c ? c.name : `${g.home.name} x ${g.away.name}` }); } };
}

function openAccount() {
  const u = S.user || {};
  const exp = u.exp_date ? new Date(+u.exp_date * 1000).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' }) : 'sem vencimento';
  const sh = openSheet(`<div class="shead" style="min-height:180px;background:linear-gradient(160deg,#1c2640,var(--ink))"><button class="sclose f" data-close aria-label="Fechar">${I.x}</button><h2>${esc(u.username || 'Conta')}</h2></div>
    <div class="sbody">
      <dl class="kv"><dt>Assinatura</dt><dd>${esc(({ Active: 'Ativa', Expired: 'Vencida', Banned: 'Bloqueada', Disabled: 'Desativada' })[u.status] || u.status || '-')}</dd><dt>Vence em</dt><dd>${esc(exp)}</dd><dt>Telas</dt><dd>${esc(u.max_connections ?? '-')}</dd></dl>
      <h3 style="font:600 20px var(--display);margin:24px 0 4px">Reprodução</h3>
      <div class="opt"><span><b>Formato dos canais</b><small>HLS funciona em mais aparelhos</small></span><div class="seg"><button class="f ${S.prefs.player !== 'ts' ? 'on' : ''}" data-pp="hls">HLS</button><button class="f ${(S.prefs.player === 'ts' && !IOS) ? 'on' : ''}" data-pp="ts">TS</button></div></div>
      ${tg('p2p', 'P2P', 'Quem assiste o mesmo canal ajuda a carregar o vídeo (só HLS)')}
      <h3 style="font:600 20px var(--display);margin:24px 0 4px">Família</h3>
      ${tg('adultBlock', 'Bloquear conteúdo adulto', 'Para desligar é preciso o PIN (padrão 0000)')}
      <button class="opt f" data-pin><span><b>Trocar PIN</b><small>De 4 a 8 números</small></span>${I.chevR}</button>
      <h3 style="font:600 20px var(--display);margin:24px 0 4px">Aplicativo</h3>
      <button class="opt f" data-reload><span><b>Atualizar a lista</b><small>Busca canais, filmes e séries de novo</small></span>${I.reload}</button>
      ${window.AndroidApp && window.AndroidApp.canUpdate && window.AndroidApp.canUpdate() ? `<button class="opt f" data-appupd><span><b>Atualizar o app</b><small>Versão instalada: ${esc(window.AndroidApp.version())}</small></span>${I.reload}</button>` : ''}
      <button class="opt f" data-out><span><b class="danger">Sair desta conta</b><small>Neste aparelho</small></span>${I.logout}</button>
    </div>`, true);
  function tg(k, t, d) { return `<button class="opt f" data-tg="${k}"><span><b>${t}</b><small>${d}</small></span><i class="sw ${S.prefs[k] ? 'on' : ''}"><i></i></i></button>`; }
  sh.onclick = async (e) => {
    const pp = e.target.closest('[data-pp]'); if (pp) { S.prefs.player = pp.dataset.pp; save('prefs'); $$('[data-pp]', sh).forEach((b) => b.classList.toggle('on', b === pp)); toast('Formato salvo'); }
    const t = e.target.closest('[data-tg]');
    if (t) {
      const k = t.dataset.tg;
      if (k === 'adultBlock' && S.prefs.adultBlock && !(await askPin('Digite o PIN para desbloquear'))) return;
      S.prefs[k] = !S.prefs[k]; save('prefs'); t.querySelector('.sw').classList.toggle('on', S.prefs[k]);
      if (k === 'adultBlock') { S.memo.clear(); toast(S.prefs[k] ? 'Conteúdo adulto bloqueado' : 'Conteúdo adulto liberado'); }
    }
    if (e.target.closest('[data-pin]')) {
      if (!(await askPin('Digite o PIN atual'))) return;
      const v = prompt('Novo PIN (4 a 8 números):') || '';
      if (/^\d{4,8}$/.test(v)) { S.prefs.pin = v; save('prefs'); toast('PIN alterado'); } else if (v) toast('O PIN precisa ter de 4 a 8 números');
    }
    if (e.target.closest('[data-reload]')) { toast('Atualizando…'); await api('reload').catch(() => {}); S.memo.clear(); closeSheet(); go('agora', true); }
    if (e.target.closest('[data-appupd]')) { closeSheet(); toast('Procurando atualização…'); if (!(await window.appCheckUpdate(true))) toast('Você já está na versão mais nova.'); return; }
    if (e.target.closest('[data-out]')) { if (!(await askConfirm('Sair da conta?', 'Você vai sair da sua conta neste aparelho e voltar para a tela de login.', 'Sair'))) return; await api('logout').catch(() => {}); tokStore.set('velox_tok', ''); tokStore.set('velox_rem', ''); S.user = null; S.memo.clear(); closeSheet(); go('login', true); }
  };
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

function askPin(title) {
  return new Promise((done) => {
    const want = String(S.prefs.pin || '0000');
    const root = document.createElement('div'); root.className = 'pinmodal';
    root.innerHTML = `<div class="pincard" role="dialog"><h3>${esc(title)}</h3><div class="pindots">${'<i></i>'.repeat(want.length)}</div><p class="pinerr" hidden>PIN incorreto</p>
      <div class="pinpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button class="f" data-n="${n}">${n}</button>`).join('')}<button class="f" data-x="cancel">Cancelar</button><button class="f" data-n="0">0</button><button class="f" data-x="del">${I.bksp}</button></div></div>`;
    document.body.appendChild(root);
    let v = '';
    const paint = () => $$('.pindots i', root).forEach((d, i) => d.classList.toggle('on', i < v.length));
    const close = (ok) => { window.removeEventListener('keydown', key, true); root.remove(); done(ok); };
    const push = (n) => { if (v.length >= want.length) return; v += n; paint(); if (v.length === want.length) { if (v === want) return setTimeout(() => close(true), 120); $('.pinerr', root).hidden = false; $('.pincard', root).classList.add('shake'); setTimeout(() => { v = ''; paint(); $('.pincard', root).classList.remove('shake'); }, 450); } };
    const key = (e) => { if (/^\d$/.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); push(e.key); } else if (e.key === 'Backspace') { e.preventDefault(); e.stopImmediatePropagation(); v = v.slice(0, -1); paint(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(false); } };
    window.addEventListener('keydown', key, true);
    root.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.n) push(b.dataset.n); else if (b.dataset.x === 'del') { v = v.slice(0, -1); paint(); } else close(false); };
    setTimeout(() => $('[data-n="1"]', root).focus(), 30);
  });
}

/* ============================== BUSCA ============================== */
function openSearch() {
  closeSheet();
  let el = $('.search');
  if (!el) { el = document.createElement('div'); el.className = 'search'; document.body.appendChild(el); }
  el.innerHTML = `<div class="sbar">${I.search}<input class="f" id="sq" placeholder="O que você quer ver?" autocomplete="off" spellcheck="false"><button class="sclose f" data-sx aria-label="Fechar">${I.x}</button></div><div class="sres" id="sres"><p class="shint">Canais, filmes e séries da sua lista.</p></div>`;
  const q = $('#sq', el); q.focus();
  let t; q.oninput = () => { clearTimeout(t); t = setTimeout(() => runSearch(q.value), 320); };
  el.onclick = (e) => { if (e.target.closest('[data-sx]')) closeSearch(); };
}
function closeSearch() { const el = $('.search'); if (el) { el.remove(); return true; } return false; }
async function runSearch(v) {
  const box = $('#sres'); if (!box) return;
  const term = v.trim();
  if (term.length < 2) { box.innerHTML = '<p class="shint">Canais, filmes e séries da sua lista.</p>'; return; }
  box.innerHTML = loader();
  let r; try { r = await cached('s|' + norm(term) + (S.prefs.adultBlock ? 1 : 0), () => api('search', { q: term, ...adultQ() })); } catch (e) { box.innerHTML = `<p class="shint">${esc(e.message)}</p>`; return; }
  if ($('#sq')?.value.trim() !== term) return;
  const L = r.live || [], M = r.movie || [], Se = r.series || [];
  S.lists = { ...(S.lists || {}), movie: M };
  box.innerHTML = (L.length ? `<h3>Canais</h3><div class="tonight">${L.map((c) => `<button class="slot f" data-play="${esc(c.stream_id)}" data-name="${esc(c.name)}">${c.stream_icon ? `<img src="${esc(c.stream_icon)}" alt="" style="width:44px;height:44px;object-fit:contain">` : I.tv}<span><b>${esc(c.name)}</b><small>Ao vivo</small></span></button>`).join('')}</div>` : '')
    + (M.length ? `<h3>Filmes</h3><div class="grid" style="padding:0">${M.map((x) => posterHTML('movie', x)).join('')}</div>` : '')
    + (Se.length ? `<h3>Séries</h3><div class="grid" style="padding:0">${Se.map((x) => posterHTML('series', x)).join('')}</div>` : '')
    || '<p class="shint">Nada encontrado. Tente outra palavra.</p>';
}

/* ============================== PLAYER ============================== */
let full = null;
/** Quando o vídeo não abre, o servidor testa o link e diz o motivo. */
function makeProbe(type, statId, id, e, label) {
  return async () => {
    const p = await api('probe', { type, id, ext: e });
    const why = !p.ok ? `fora do ar (${p.code || 'sem resposta'})` : `formato ${(p.format || e).toUpperCase()} não decodificado`;
    api('perr', {}, { type, id: String(statId), name: label, reason: why }).catch(() => {});
    if ([401, 403, 405, 406, 429, 458, 509].includes(+p.code)) return `O servidor recusou o vídeo (erro ${p.code}). Normalmente é limite de telas: feche o vídeo em outro aparelho ou aba e tente de novo.`;
    if (!p.ok) return `Este conteúdo está fora do ar no servidor (erro ${p.code || 'sem resposta'}). Tente outro ou avise o suporte.`;
    if (type === 'live') return `O canal respondeu, mas o navegador não conseguiu tocar. Troque o formato em Conta › Formato dos canais (HLS/TS) e tente de novo.`;
    return `O arquivo existe (${(p.format || e).toUpperCase()}), mas o navegador não consegue tocar — geralmente áudio AC3/DTS ou vídeo HEVC. Tente no Microsoft Edge ou peça a conversão (ffmpeg) na VPS.`;
  };
}
/* ============================== APP ANDROID ==============================
   Dentro do app Android o vídeo abre no player nativo (ExoPlayer): toca AC3, HEVC e TS que o navegador não toca. */
const NATIVE = typeof window.AndroidApp !== 'undefined';
async function playNative({ type, id, name, sub, ext, startAt = 0, next, onProgress, trackId }) {
  // no iPhone o player nativo é o VLC, que toca TS de qualquer lista
  const live = type === 'live', e = live ? (IOS || S.prefs.player === 'ts' ? 'ts' : 'm3u8') : ext || 'mp4';
  const resumeLive = !!S.stage; stopStage(); // só um vídeo aberto por vez
  closeSearch();
  track(type, trackId || id, sub ? `${name} · ${sub.split(' - ')[0]}` : name);
  try {
    const r = await api('url', { type, id, ext: e, native: 1 });
    const abs = srv;
    window.__appPlayerDone = (pos, dur, ended) => {
      checkAccount(true);
      watching = null;
      if (!live && onProgress && dur > 0) onProgress(pos, dur);
      if (ended && next) { next(); return; }
      if (resumeLive && ROUTE === 'canais' && S.liveSel) pickChannel(S.liveSel.id, true);
      if (IOS && ROUTE === 'canais' && $('#lscreen')) $('#lscreen').innerHTML = `<div class="lhint">${I.radio}<span>Toque no canal para assistir</span></div>`;
    };
    window.AndroidApp.play(JSON.stringify({ url: abs(r.url), url2: abs(r.url2), title: name, sub: sub || '', live, start: Math.floor((+startAt || 0) * 1000) }));
  } catch (err) { toast(err.message); }
}
/** Botão voltar do Android: fecha o que estiver aberto; na tela inicial devolve false (o app pergunta se quer sair). */
window.__appBack = () => {
  const atRoot = (ROUTE === 'agora' || ROUTE === 'login') && !full && !$('#sheet-root').innerHTML && !$('.search') && !$('.pinmodal') && !$('.cfmodal') && !$('.pseudofs') && !document.fullscreenElement;
  if (atRoot) return false;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return true;
};

async function playFull({ type, id, name, sub, ext, startAt = 0, next, episodes, duration, onProgress, trackId }) {
  if (NATIVE) return playNative({ type, id, name, sub, ext, startAt, next, onProgress, trackId });
  if (full) full.destroy();
  // muitas listas liberam só 1 tela: fecha o canal da aba Canais antes de abrir outro vídeo
  const resumeLive = !!S.stage; stopStage();
  closeSearch();
  $('#player-root').innerHTML = '<div class="player" id="fp"></div>';
  const live = type === 'live', e = live ? ((S.prefs.player === 'ts' && !IOS) ? 'ts' : 'm3u8') : ext || 'mp4';
  let last = 0;
  full = new Player($('#fp'), { live, title: name, sub, trackers: S.cfg.trackers, next, episodes,
    onClose: () => closeFull(resumeLive), onProgress: (t, d) => { if (!live && onProgress && Date.now() - last > 8000) { last = Date.now(); onProgress(t, d); } } });
  full.loading(name);
  document.title = `▶ ${name} · ${S.cfg.app_name || 'Pulso'}`;
  const label = sub ? `${name} · ${sub.split(' - ')[0]}` : name;
  track(type, trackId || id, label);
  const probe = makeProbe(type, trackId || id, id, e, label);
  try {
    const r = await api('url', { type, id, ext: e });
    full.load({ url: r.url, url2: r.url2, remux: r.remux, ext: e, duration: +duration || 0, kind: e === 'm3u8' ? 'hls' : e === 'ts' && live ? 'ts' : 'file', p2p: S.prefs.p2p, swarmId: `${type}-${id}`, startAt, probe,
      alts: live ? null : async () => { const out = []; for (const x of ['m3u8', 'mp4'].filter((x) => x !== e)) { try { const a = await api('url', { type, id, ext: x }); out.push({ url: a.url, ext: x, kind: x === 'm3u8' ? 'hls' : 'file', remux: null }); } catch {} } return out; } });
  } catch (err) { full.fail(err.message); }
}
function closeFull(resumeLive) {
  if (full) { full.destroy(); full = null; }
  $('#player-root').innerHTML = '';
  watching = null;
  document.title = `${TITLES[ROUTE] || ''} · ${S.cfg.app_name || 'Pulso'}`;
  if (resumeLive && ROUTE === 'canais' && S.liveSel) pickChannel(S.liveSel.id, true);
}

/* ============================== CLIQUES GERAIS ============================== */
document.addEventListener('click', (e) => {
  const fv = e.target.closest('[data-fav]');
  if (fv) { const c = (S.chans || []).find((x) => String(x.id) === fv.dataset.fav); if (c) { const on = toggleFav('live', { id: c.id, name: c.name, icon: c.icon }); fv.innerHTML = `${on ? I.heartF : I.heart} ${on ? 'Favorito' : 'Favoritar'}`; } return; }
  const pl = e.target.closest('[data-play]');
  if (pl && e.target.closest('.screen .ctrl, .screen .menu')) return;
  if (pl) {
    const id = pl.dataset.play;
    const c = [...(S.chans || []), ...(S.liveList || [])].find((x) => String(x.id) === String(id));
    return playFull({ type: 'live', id, name: c ? c.name : pl.dataset.name || 'Ao vivo' });
  }
  const op = e.target.closest('[data-open]');
  if (op) { closeSearch(); return op.dataset.open === 'movie' ? openMovie(op.dataset.id) : openSeries(op.dataset.id); }
  const g = e.target.closest('[data-game]'); if (g) return openGame(g.dataset.game);
});

/* ============================== CONTROLE REMOTO / TECLADO ============================== */
document.addEventListener('keydown', (e) => { if (e.key.startsWith('Arrow') || e.key === 'Tab') document.body.classList.add('kbd'); }, true);
document.addEventListener('pointerdown', () => document.body.classList.remove('kbd'), true);
const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
const layer = () => $('.cfmodal') || $('.pinmodal') || $('#player-root .player') || $('.search') || $('#sheet-root .sheet') || document.body;
function move(dir) {
  const scope = layer(), cur = document.activeElement;
  const els = $$('.f', scope).filter((x) => x !== cur && visible(x) && !x.disabled);
  if (!scope.contains(cur) || cur === document.body) { els[0]?.focus(); return; }
  const a = cur.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best = null, bs = Infinity;
  for (const el of els) {
    const b = el.getBoundingClientRect(), dx = b.left + b.width / 2 - ax, dy = b.top + b.height / 2 - ay;
    let m, s;
    if (dir === 'ArrowRight') { if (b.left < a.right - 4 && dx <= 4) continue; m = dx; s = dy; }
    else if (dir === 'ArrowLeft') { if (b.right > a.left + 4 && dx >= -4) continue; m = -dx; s = dy; }
    else if (dir === 'ArrowDown') { if (b.top < a.bottom - 4 && dy <= 4) continue; m = dy; s = dx; }
    else { if (b.bottom > a.top + 4 && dy >= -4) continue; m = -dy; s = dx; }
    if (m <= 0) continue;
    const sc = m + Math.abs(s) * 2.2; if (sc < bs) { bs = sc; best = el; }
  }
  if (best) { best.focus({ preventScroll: true }); best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); }
}
document.addEventListener('keydown', (e) => {
  const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName || '');
  if (full && full.onKey(e)) return;
  if (e.key.startsWith('Arrow')) { if (typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return; e.preventDefault(); move(e.key); return; }
  if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack' || (e.key === 'Backspace' && !typing)) {
    e.preventDefault();
    if (document.fullscreenElement) return document.exitFullscreen().catch(() => {});
    if (closeSearch() || closeSheet()) return;
    if (ROUTE !== 'agora' && ROUTE !== 'login') go('agora');
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); }
  if (e.key === '/' && !typing) { e.preventDefault(); openSearch(); }
});

/* ============================== TELAS GRANDES ============================== */
/* TV/4K: amplia tudo. vw/vh do CSS passam por --vw/--vh, calculados aqui já descontando o zoom (senão a página estoura a tela). */
function fit() {
  const w = innerWidth, z = w > 1920 ? Math.min(w / 1700, 2.4) : 1, r = document.documentElement.style;
  r.zoom = z === 1 ? '' : String(z);
  if (z === 1) { r.removeProperty('--vw'); r.removeProperty('--vh'); }
  else { r.setProperty('--vw', `${w / z / 100}px`); r.setProperty('--vh', `${innerHeight / z / 100}px`); }
}
addEventListener('resize', fit); fit();

/* ============================== INÍCIO ============================== */
(async function boot() {
  try { S.cfg = await api('config'); } catch (e) { $('#boot').classList.add('out'); app.innerHTML = `<p class="empty">${esc(e.message)}</p>`; return; }
  if (!S.prefs) { S.prefs = defaultPrefs(); save('prefs'); }
  if (S.cfg.logo) { const fi = $('link[rel="icon"]'); if (fi) { fi.href = srv(S.cfg.logo); fi.removeAttribute('type'); } }
  try { S.user = (await api('me')).user; setTimeout(() => checkAccount(true), 4000); } catch (e) { S.user = null; if (/expirou/i.test(e.message)) setTimeout(() => toast(e.message), 600); }
  history.replaceState({ r: ROUTE }, '', URL0);
  await render();
  $('#boot').classList.add('out'); setTimeout(() => $('#boot')?.remove(), 500);
  setTimeout(() => preloadEngines(S.prefs.p2p), 1500);
  setTimeout(beat, 3000);
})();
