/* Player híbrido: HLS (hls.js + P2P via p2p-media-loader), MPEG-TS (mpegts.js) e arquivos (MP4/MKV). */
import { I } from './icons.js?v=0.1.7';

let HlsLib = null, P2PLib, tsPromise = null;
async function loadHls() {
  if (!HlsLib) {
    try { HlsLib = (await import('hls.js')).default; }
    catch { throw new Error('Não foi possível carregar o player HLS. Verifique a internet ou se cdn.jsdelivr.net está bloqueado.'); }
  }
  return HlsLib;
}
async function loadP2P() {
  if (P2PLib !== undefined) return P2PLib;
  try { P2PLib = (await import('p2p-media-loader-hlsjs')).HlsJsP2PEngine || null; }
  catch (e) { console.warn('[P2P] indisponível, seguindo só com HTTP', e); P2PLib = null; }
  return P2PLib;
}
function loadMpegts() {
  if (window.mpegts) return Promise.resolve(window.mpegts);
  // na VPS o instalador baixa uma cópia local (assets/vendor); se não existir, usa a CDN
  const srcs = ['assets/vendor/mpegts.js', 'https://cdn.jsdelivr.net/npm/mpegts.js@1.8.0/dist/mpegts.js'];
  if (!tsPromise) tsPromise = new Promise((res, rej) => {
    const next = (i) => {
      if (i >= srcs.length) { tsPromise = null; return rej(new Error('Falha ao carregar o player TS')); }
      const sc = document.createElement('script');
      sc.src = srcs[i];
      sc.onload = () => (window.mpegts ? res(window.mpegts) : next(i + 1));
      sc.onerror = () => { sc.remove(); next(i + 1); };
      document.head.appendChild(sc);
    };
    next(0);
  });
  return tsPromise;
}

/** Baixa as bibliotecas do player antes do 1º play (o canal abre mais rápido). */
export const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function preloadEngines(p2p) { loadHls().catch(() => {}); if (p2p) loadP2P(); }

const LOADER = '<div class="pload"><div class="dots5"><i></i><i></i><i></i><i></i><i></i></div></div>';
const ASPECTS = [['contain', 'Original'], ['fill', 'Esticar'], ['cover', 'Preencher (corta bordas)'], ['zoom', 'Zoom 120%'], ['r169', 'Forçar 16:9'], ['r43', 'Forçar 4:3']];

const fmt = (s) => {
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
};
const escH = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Esc / voltar fecha a tela cheia dentro da página antes de qualquer outra coisa
document.addEventListener('keydown', (e) => {
  if (!['Escape', 'GoBack', 'BrowserBack', 'Backspace'].includes(e.key)) return;
  const h = document.querySelector('.mini.pseudofs');
  if (h && h.__player) { e.preventDefault(); e.stopImmediatePropagation(); h.__player.pseudoFs(false); }
}, true);

export class Player {
  constructor(host, o = {}) {
    this.host = host; this.o = o; this.mini = !!o.mini; this.live = !!o.live;
    host.classList.add(this.mini ? 'mini' : 'fullp');
    host.__player = this;
    this.hls = null; this.ts = null; this.retries = 0; this.stats = { http: 0, p2p: 0, peers: new Set() };
    host.innerHTML = this.mini ? this.miniHTML() : this.fullHTML();
    this.v = host.querySelector('video');
    try { const vol = localStorage.getItem('wp_vol'); if (vol !== null) this.v.volume = +vol; this.v.muted = localStorage.getItem('wp_muted') === '1'; } catch {}
    let asp = 'contain'; try { asp = localStorage.getItem('wp_aspect') || 'contain'; } catch {}
    this.setAspect(asp);
    this.bind();
  }

  /** Raio "Ao vivo (sem delay)": recarrega o canal e entra direto no ponto mais recente da transmissão. */
  goLive() {
    if (!this.src) return;
    this.$$('[data-a="edge"]').forEach((b) => { b.classList.remove('spin'); void b.offsetWidth; b.classList.add('spin'); });
    this.load({ ...this.src, startAt: 0 });
  }

  setAspect(a) {
    this.aspect = a;
    const v = this.v;
    v.style.objectFit = a === 'fill' || a === 'r169' || a === 'r43' ? 'fill' : a === 'cover' ? 'cover' : 'contain';
    v.style.transform = a === 'zoom' ? 'scale(1.2)' : '';
    v.style.aspectRatio = a === 'r169' ? '16/9' : a === 'r43' ? '4/3' : '';
    v.style.width = a === 'r169' || a === 'r43' ? 'auto' : '';
    v.style.maxWidth = '100%';
    v.style.margin = a === 'r169' || a === 'r43' ? '0 auto' : '';
    v.style.display = 'block';
    try { localStorage.setItem('wp_aspect', a); } catch {}
  }

  /** Mostra a tela rápida de carregamento enquanto o link do vídeo é buscado. */
  loading(title) {
    const ld = this.$('.pload'); if (ld) ld.classList.remove('hidden');
    this.$$('.perr').forEach((e) => e.remove());
    const t = this.$('.ttl'); if (t && title) t.textContent = title;
  }

  fullHTML() {
    if (this.live) return this.liveFullHTML();
    return `<div class="pv"><video playsinline poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></video></div>
    ${LOADER}
    <div class="ptop"><button class="ib f" data-a="close" aria-label="Fechar">${I.back}</button><span class="esc">Pressione Esc para fechar</span>
      <span class="ttl">${escH(this.o.title)}</span>
      <div class="rt"><button class="ib f" data-a="subs" aria-label="Legendas">${I.cc}</button><button class="ib f" data-a="audio" aria-label="Áudio">${I.audio}</button>
        <button class="ib f" data-a="quality" aria-label="Qualidade">${I.hd}</button>
        <button class="ib f round" data-a="aspect" aria-label="Formato da tela" title="Formato: original, esticar, zoom">${I.aspect}</button></div></div>
    <div class="pbot">
      ${this.live ? `<button class="ib f" data-a="play" aria-label="Pausar">${I.pause}</button><span class="livepill"><i></i>AO VIVO</span><button class="ib edge f" data-a="edge" title="Ao vivo (sem delay)" aria-label="Ao vivo (sem delay)">${I.bolt}</button><span style="flex:1"></span>`
        : `<button class="ib f" data-a="rew" aria-label="Voltar 10s">${I.rew}</button><button class="ib f" data-a="play" aria-label="Pausar">${I.pause}</button>
           <button class="ib f" data-a="fwd" aria-label="Avançar 10s">${I.fwd}</button>${this.o.sub ? `<span class="psub">${escH(this.o.sub)}</span>` : ''}<span class="tm" data-t="cur">00:00:00</span>
           <div class="seek" data-seek><div class="tr"><div class="bf"></div><div class="pl"></div><div class="kn"></div></div></div><span class="tm" data-t="rem">-00:00:00</span>`}
      ${this.o.episodes ? `<button class="ib f" data-a="eps" aria-label="Episódios">${I.eps}</button>` : ''}
      <button class="ib f" data-a="mute" aria-label="Som">${I.vol}</button><input class="vol f" type="range" min="0" max="1" step="0.05" aria-label="Volume"><button class="ib f" data-a="fs" aria-label="Tela cheia">${I.fs}</button></div>
    <div class="p2pbadge hidden"></div>`;
  }

  /** Ao vivo em tela cheia: só a barra de baixo (sem barra flutuante em cima). */
  liveFullHTML() {
    return `<div class="pv"><video playsinline poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></video></div>${LOADER}
    <div class="lbar">
      <button class="ib f" data-a="close" aria-label="Voltar">${I.back}</button>
      <button class="ib f" data-a="play" aria-label="Pausar">${I.pause}</button>
      <span class="livepill"><i></i>AO VIVO</span>
      <button class="ib edge f" data-a="edge" title="Ao vivo (sem delay)" aria-label="Ao vivo (sem delay)">${I.bolt}</button>
      <span class="ttl">${escH(this.o.title)}</span>
      <button class="qual f" data-a="quality">Auto</button>
      <button class="ib f" data-a="opts" aria-label="Opções">${I.sliders}</button>
      <button class="ib f" data-a="mute" aria-label="Som">${I.vol}</button>
      <input class="vol f" type="range" min="0" max="1" step="0.05" aria-label="Volume">
      <button class="ib f" data-a="fs" aria-label="Tela cheia">${I.fs}</button>
    </div>
    <div class="kbps"></div><div class="p2pbadge hidden"></div>`;
  }

  /** Painel da tela cheia do ao vivo (como o Spark): logo, nome, qualidade, programa de agora e próximo. */
  setInfo(info) {
    this.info = info || null;
    let el = this.$('.pinfo');
    if (!el) { this.host.insertAdjacentHTML('beforeend', '<div class="pinfo"></div>'); el = this.$('.pinfo'); }
    const i = this.info || {}, now = i.now, nx = i.next;
    const hm = (t) => { const d = new Date(t * 1000); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
    const pct = now ? Math.max(0, Math.min(100, ((Date.now() / 1000 - now.st) / (now.en - now.st)) * 100)) : 0;
    const nm = i.name || this.o.title || '';
    const ini = escH(nm.replace(/^[^A-Za-zÀ-ú0-9]+/, '').split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || 'TV');
    el.innerHTML = `<div class="pi-head"><span class="pi-logo none">${ini}${i.icon ? `<img src="${escH(i.icon)}" alt="" onerror="this.remove()">` : ''}</span>
        <div class="pi-nm"><b>${escH(nm)}</b><small data-pq>Auto</small></div><div class="pi-badges"><span data-pb1>Auto</span><span data-pb2 hidden></span></div></div>
      <div class="pi-grid"><div class="pi-left">
          <div class="pi-now">${now ? `<div class="pi-t">${I.clap || ''}<span><b>Agora:</b> ${escH(now.title)}</span></div><div class="pi-bar"><i style="width:${pct}%"></i></div><div class="pi-tm">${I.clock || ''}<span>${hm(now.st)} - ${hm(now.en)}</span></div>` : `<div class="pi-t muted">Sem guia de programação para este canal</div>`}</div>
          ${nx ? `<div class="pi-next">${I.clock || ''}<span>Próximo: <b>${escH(nx.title)}</b></span><em>${hm(nx.st)}</em></div>` : ''}</div>
        <div class="pi-syn"><small>${I.lines || ''} Sinopse</small><p>${escH((now && now.desc) || 'Sem sinopse para este programa.')}</p></div></div>`;
    this.infoQ();
  }
  infoQ() {
    const q = this.$('.pinfo [data-pq]'); if (!q) return;
    const h = this.v.videoHeight, k = (this.$('.kbps') || {}).textContent || '';
    const lv = this.hls && this.hls.autoLevelEnabled === false ? 'Manual' : 'Auto';
    const kb = (k.match(/\d+\s*kbps/i) || [''])[0];
    q.textContent = [lv, h ? h + 'p' : '', kb].filter(Boolean).join(' • ');
    const b1 = this.$('.pinfo [data-pb1]'), b2 = this.$('.pinfo [data-pb2]');
    if (b1) b1.textContent = lv;
    if (b2) { const t = [h ? h + 'p' : '', kb].filter(Boolean).join(' • '); b2.textContent = t; b2.hidden = !t; }
  }

  miniHTML() {
    return `<video playsinline poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></video>${LOADER}
    <div class="p2pbadge hidden"></div>
    <div class="ctrl"><span class="livepill"><i></i>AO VIVO</span><button class="ib f" data-a="mute" aria-label="Som">${I.vol}</button>
      <input class="vol f" type="range" min="0" max="1" step="0.05" aria-label="Volume">
      <button class="ib edge f" data-a="edge" title="Ao vivo (sem delay)" aria-label="Ao vivo (sem delay)">${I.bolt}</button><span class="mttl"></span><span style="flex:1"></span>
      <button class="qual f" data-a="quality">Auto</button><button class="ib f" data-a="opts" aria-label="Opções">${I.sliders}</button><button class="ib f" data-a="full" aria-label="Tela cheia">${I.fs}</button></div>
    <div class="kbps"></div>`;
  }

  $(s) { return this.host.querySelector(s); }
  $$(s) { return [...this.host.querySelectorAll(s)]; }

  bind() {
    const v = this.v;
    this.host.addEventListener('click', (e) => {
      const b = e.target.closest('[data-a]');
      if (b) { e.stopPropagation(); return this.action(b.dataset.a, b); }
      const mi = e.target.closest('[data-mi]');
      if (mi) return this.menuPick(mi);
      if (e.target === v || e.target.closest('.pv')) {
        if (this.mini && this.host.classList.contains('isfs')) { if (!this.host.classList.contains('idle')) this.fsHide(); else { this.hideAt = 0; this.wake(); this.openMenu('opts'); } return; }
        if (this.menu) return this.closeMenu(); if (!this.mini) this.toggle(); else if (this.host.classList.contains('isfs')) { if (this.menu && !this.host.classList.contains('idle')) this.fsHide(); else { this.wake(); this.openMenu('opts'); } } else this.fullscreen(); }
    });
    // toque duplo só ENTRA na tela cheia; já em tela cheia, dois toques rápidos (mostrar/esconder o menu) não podem tirar dela
    v.addEventListener('dblclick', () => { if (!this.host.classList.contains('isfs')) this.fullscreen(); });
    const ld = this.$('.pload');
    v.addEventListener('waiting', () => ld.classList.remove('hidden'));
    v.addEventListener('playing', () => { ld.classList.add('hidden'); this.retries = 0; this.fixAudio(); });
    v.addEventListener('canplay', () => ld.classList.add('hidden'));
    v.addEventListener('play', () => this.setIcon('play', I.pause));
    v.addEventListener('pause', () => { this.setIcon('play', I.play); this.wake(); });
    v.addEventListener('volumechange', () => {
      if (this.quietMute) return; // religar automático do som: não pisca o botão nem salva "mudo"
      this.setIcon('mute', v.muted || v.volume === 0 ? I.mute : I.vol);
      const r = this.$('.vol'); if (r) r.value = v.muted ? 0 : v.volume;
      try { localStorage.setItem('wp_vol', v.volume); localStorage.setItem('wp_muted', v.muted ? '1' : '0'); } catch {}
    });
    v.dispatchEvent(new Event('volumechange'));
    v.addEventListener('timeupdate', () => this.tick());
    v.addEventListener('progress', () => this.tick());
    v.addEventListener('ended', () => { if (this.o.next) this.o.next(); });
    v.addEventListener('error', () => {
      if (this.hls || this.ts || !v.error) return;
      if (this.src && this.src.remux && !this.remuxing && (v.error.code === 3 || v.error.code === 4)) return this.startRemux(this.src.startAt || 0);
      this.tryAlternatives();
    });
    // MKV com áudio AC3/DTS: o Chrome toca o vídeo mudo, sem erro. Detecta e converte.
    v.addEventListener('playing', () => {
      clearTimeout(this.audT);
      if (!this.src || !this.src.remux || this.remuxing || !/mkv|avi/i.test(this.src.ext || '')) return;
      this.audT = setTimeout(() => { if ('webkitAudioDecodedByteCount' in v && v.webkitAudioDecodedByteCount === 0 && !v.paused) this.startRemux(v.currentTime); }, 4000);
    });

    const vr = this.$('.vol');
    if (vr) vr.addEventListener('input', () => { v.volume = +vr.value; v.muted = +vr.value === 0; });

    const sk = this.$('[data-seek]');
    if (sk) {
      const at = (e) => { const r = sk.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
      let drag = false;
      const dur = () => (this.remuxing ? this.src.duration : v.duration) || 0;
      sk.addEventListener('pointerdown', (e) => { drag = true; sk.setPointerCapture(e.pointerId); this.seekTo(at(e) * dur()); });
      sk.addEventListener('pointermove', (e) => { if (drag) this.seekTo(at(e) * dur()); });
      sk.addEventListener('pointerup', () => { drag = false; });
    }

    // tela cheia do ao vivo: só o TOQUE mostra/esconde (o "encostar o dedo" mostrava e o toque escondia na hora)
    this.onMove = () => { if (this.mini && this.host.classList.contains('isfs')) return; this.wake(); };
    this.host.addEventListener('mousemove', this.onMove);
    this.host.addEventListener('touchstart', this.onMove, { passive: true });
    this.onFs = () => {
      const on = !!document.fullscreenElement;
      this.$$('[data-a="fs"],[data-a="full"]').forEach((b) => (b.innerHTML = on && (b.dataset.a === 'fs' || document.fullscreenElement === this.host) ? I.fsx : I.fs));
      this.host.classList.toggle('isfs', on && document.fullscreenElement === this.host);
      this.closeMenu(); this.wake();
    };
    document.addEventListener('fullscreenchange', this.onFs);
    this.infoT = setInterval(() => { if (this.host.classList.contains('isfs') && this.info) this.infoQ(); }, 2000);
    this.wake();
  }

  setIcon(a, svg) { this.$$(`[data-a="${a}"]`).forEach((b) => (b.innerHTML = svg)); }

  wake() {
    if (this.hideAt && Date.now() - this.hideAt < 400) return; // o mesmo toque que escondeu não pode reabrir
    this.host.classList.remove('idle');
    clearTimeout(this.idleT);
    // tela cheia do ao vivo (Spark): menu Opções e painel do canal aparecem e somem juntos
    if (this.mini && this.host.classList.contains('isfs')) { this.idleT = setTimeout(() => this.fsHide(), 6000); return; }
    this.idleT = setTimeout(() => { if (!this.v.paused && !this.menu) this.host.classList.add('idle'); }, this.mini ? 2500 : 3500);
  }

  tick() {
    const v = this.v;
    const d = this.remuxing ? (this.src.duration || NaN) : v.duration;
    if (this.live || !isFinite(d) || !d) return;
    const t = (this.remuxing ? this.offset : 0) + v.currentTime;
    const cur = this.$('[data-t="cur"]'), rem = this.$('[data-t="rem"]');
    if (cur) cur.textContent = fmt(t);
    if (rem) rem.textContent = '-' + fmt(d - t);
    const p = (t / d) * 100;
    const pl = this.$('.seek .pl'), kn = this.$('.seek .kn'), bf = this.$('.seek .bf');
    if (pl) pl.style.width = p + '%';
    if (kn) kn.style.left = p + '%';
    if (bf && v.buffered.length) bf.style.width = (((this.remuxing ? this.offset : 0) + v.buffered.end(v.buffered.length - 1)) / d) * 100 + '%';
    if (this.o.onProgress) this.o.onProgress(t, d);
    if (this.o.next && d - t < 25 && d > 120 && !this.$('.nextep')) {
      this.host.insertAdjacentHTML('beforeend', `<button class="nextep f" data-a="next">Próximo episódio ›</button>`);
    }
  }

  seekTo(t) {
    if (!isFinite(t)) return;
    if (this.remuxing) { clearTimeout(this.rsT); this.rsT = setTimeout(() => this.startRemux(Math.max(0, Math.min(t, (this.src.duration || t + 1) - 5))), 350); this.offset = t - this.v.currentTime; this.tick(); return; }
    this.v.currentTime = Math.max(0, t); this.tick();
  }
  curTime() { return (this.remuxing ? this.offset : 0) + this.v.currentTime; }

  /** Filme que o navegador não toca: pede ao servidor a versão convertida (ffmpeg), a partir do segundo `ss`. */
  startRemux(ss) {
    this.remuxing = true;
    this.offset = Math.floor(ss);
    this.$$('.perr').forEach((e) => e.remove());
    this.$('.pload').classList.remove('hidden');
    this.v.src = this.src.remux + '&ss=' + this.offset;
    this.autoplay();
  }
  /** Volta o som que o navegador tirou sozinho, assim que der (e reaplica o estado do botão no vídeo). */
  fixAudio() {
    if (this.autoMuted && navigator.userActivation && navigator.userActivation.hasBeenActive) { this.autoMuted = false; this.v.muted = false; }
    // Android/WebView às vezes começa o canal sem som com o som ligado (o áudio chega depois da imagem).
    // Desligar e ligar o som de novo, sozinho, faz o áudio voltar — o mesmo que o usuário fazia na mão.
    if (!this.v.muted && this.audioKick !== this.token) {
      this.audioKick = this.token; const v = this.v, tk = this.token;
      [300, 1800].forEach((ms) => setTimeout(() => { if (this.token !== tk || v.muted || this.v !== v) return; this.quietMute = true; v.muted = true; setTimeout(() => { v.muted = false; this.quietMute = false; }, 60); }, ms));
    }
    if (!this.v.muted) { const vol = this.v.volume || 0.6; this.v.volume = Math.max(0.01, vol - 0.01); this.v.volume = vol; }
    this.setIcon('mute', this.v.muted || this.v.volume === 0 ? I.mute : I.vol);
  }
  toggle() { if (this.v.paused) this.v.play().catch(() => {}); else this.v.pause(); }
  fullscreen() {
    // o mesmo vídeo cresce para a tela toda, sem recarregar (navegador, app Android e iPhone)
    if (this.host.classList.contains('pseudofs')) { this.pseudoFs(false); return; }
    if (document.fullscreenElement || document.webkitFullscreenElement) { (document.exitFullscreen || document.webkitExitFullscreen).call(document).catch?.(() => {}); return; }
    const el = this.mini ? this.host : document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    // iPhone não deixa um bloco da página ir para tela cheia: usa a "tela cheia" da própria página
    // no app também: a tela cheia "de verdade" do WebView fazia a página voltar grande ao sair
    if (!req || /iPhone|iPod|VeloxApp/.test(navigator.userAgent)) { this.pseudoFs(true); return; }
    const r = req.call(el); if (r && r.catch) r.catch(() => this.pseudoFs(true));
  }

  /** Tela cheia dentro da página (sem a API do navegador): o player cobre tudo e ganha um botão de sair. */
  pseudoFs(on) {
    // quem está "por fora" do player (painel fixo, lista grudada no topo) não pode prender o player embaixo do cabeçalho
    document.querySelectorAll('.pfs-anc').forEach((e) => e.classList.remove('pfs-anc'));
    if (on) for (let e = this.host.parentElement; e && e !== document.body; e = e.parentElement) e.classList.add('pfs-anc');
    this.host.classList.toggle('pseudofs', on);
    if (!on) { this.closeMenu(); this.host.classList.remove('idle'); }
    this.host.classList.toggle('isfs', on);
    document.documentElement.classList.toggle('pfs-open', on);
    this.$$('.pfsx').forEach((b) => b.remove());
    if (on) {
      this.host.insertAdjacentHTML('beforeend', `<button class="pfsx f" data-a="full" aria-label="Sair da tela cheia">${I.x || '✕'}</button>`);
      this.$('.pfsx').focus();
      if (this.mini && this.live) setTimeout(() => { this.wake(); this.openMenu('opts'); }, 60); // entra mostrando menu + painel (somem juntos)
    }
    this.$$('[data-a="full"]:not(.pfsx),[data-a="fs"]').forEach((b) => (b.innerHTML = on ? I.fsx : I.fs));
    this.closeMenu(); this.wake();
  }


  action(a, btn) {
    this.wake();
    switch (a) {
      case 'close': return this.o.onClose && this.o.onClose();
      case 'play': return this.toggle();
      case 'rew': return this.seekTo(this.curTime() - 10);
      case 'fwd': return this.seekTo(this.curTime() + 10);
      case 'mute': this.autoMuted = false; this.v.muted = !this.v.muted; if (!this.v.muted && this.v.volume === 0) this.v.volume = 0.6; return;
      case 'fs': return this.fullscreen();
      case 'full': return this.fullscreen(); // mesmo vídeo em tela cheia, sem recarregar
      case 'next': return this.o.next && this.o.next();
      case 'closemenu': return this.mini && this.host.classList.contains('isfs') ? this.fsHide() : this.closeMenu();
      case 'retry': return this.src && this.load(this.src);
      case 'edge': return this.goLive();
      case 'subs': case 'audio': case 'quality': case 'aspect': case 'eps': case 'opts': return this.openMenu(a, btn);
    }
  }

  /* ---------- menus de legenda / áudio / qualidade ---------- */
  openMenu(kind, btn) {
    if (this.menu && this.menu.dataset.kind === kind && btn) return this.closeMenu();
    this.closeMenu();
    const h = this.hls; let title = '', opts = [];
    if (kind === 'quality') {
      title = 'Qualidade';
      if (h && h.levels.length) {
        opts = [{ v: -1, t: 'Automático', on: h.autoLevelEnabled }]
          .concat(h.levels.map((l, i) => ({ v: i, t: (l.height ? l.height + 'p' : 'Nível ' + (i + 1)) + (l.bitrate ? ` · ${Math.round(l.bitrate / 1000)} kbps` : ''), on: !h.autoLevelEnabled && h.currentLevel === i })).reverse());
      }
    } else if (kind === 'audio') {
      title = 'Áudio';
      if (h && h.audioTracks.length) opts = h.audioTracks.map((t, i) => ({ v: i, t: t.name || t.lang || 'Faixa ' + (i + 1), on: h.audioTrack === i }));
      else if (this.v.audioTracks && this.v.audioTracks.length > 1) opts = [...this.v.audioTracks].map((t, i) => ({ v: i, t: t.label || t.language || 'Faixa ' + (i + 1), on: t.enabled }));
    } else if (kind === 'opts') {
      title = 'Opções';
      const q = h && !h.autoLevelEnabled && h.levels[h.currentLevel] ? (h.levels[h.currentLevel].height + 'p') : 'Auto';
      const asp = (ASPECTS.find((x) => x[0] === this.aspect) || ASPECTS[0])[1];
      opts = [{ v: 'sub:quality', t: 'Qualidade', r: q, ic: I.hd }, { v: 'sub:audio', t: 'Áudio', ic: I.vol }, { v: 'sub:subs', t: 'Legendas', ic: I.cc },
        { v: 'sub:aspect', t: 'Formato da tela', r: asp, ic: I.aspect }, { v: 'mute', t: 'Som', r: this.v.muted ? 'Desligado' : 'Ligado', ic: this.v.muted ? I.mute : I.vol }];
      if (this.live) opts.push({ v: 'edge', t: 'Ao vivo (sem delay)', ic: I.bolt });
    } else if (kind === 'aspect') {
      title = 'Formato da tela';
      opts = ASPECTS.map(([v, t]) => ({ v, t, on: this.aspect === v }));
    } else if (kind === 'eps') {
      title = 'Episódios';
      opts = this.o.episodes.list.map((e) => ({ v: e.id, t: e.label, on: e.id === this.o.episodes.current }));
    } else {
      title = 'Legendas';
      if (h && h.subtitleTracks.length) opts = [{ v: -1, t: 'Desligadas', on: h.subtitleTrack === -1 }].concat(h.subtitleTracks.map((t, i) => ({ v: i, t: t.name || t.lang || 'Legenda ' + (i + 1), on: h.subtitleTrack === i })));
      else if (this.v.textTracks.length) opts = [{ v: -1, t: 'Desligadas', on: ![...this.v.textTracks].some((t) => t.mode === 'showing') }].concat([...this.v.textTracks].map((t, i) => ({ v: i, t: t.label || t.language || 'Legenda ' + (i + 1), on: t.mode === 'showing' })));
    }
    const m = document.createElement('div');
    m.className = 'menu'; m.dataset.kind = kind;
    m.innerHTML = kind === 'opts'
      ? `<div class="mhead">${I.sliders}<b>Opções</b><button class="mx f" data-a="closemenu" aria-label="Fechar">${I.x}</button></div>` + opts.map((o) => `<button class="f orow" data-mi="${o.v}">${o.ic}<span>${escH(o.t)}</span><em>${escH(o.r || '')}</em><i>›</i></button>`).join('')
        + (this.host.classList.contains('isfs') ? `<div class="mfoot"><button class="f" data-a="closemenu">${I.back} Fechar</button><button class="f" data-a="full">${I.fsx} Sair</button></div>` : '')
      : `<h4>${title}</h4>` + (opts.length ? opts.map((o) => `<button class="f ${o.on ? 'on' : ''}" data-mi="${o.v}">${escH(o.t)}</button>`).join('') : `<div style="padding:8px 12px;color:#9097ab">Nenhuma opção neste conteúdo</div>`);
    m.classList.toggle('opts', kind === 'opts');
    if (this.mini && this.host.classList.contains('isfs')) { // tela cheia: no canto de cima, como o Spark, sem passar por cima do painel do canal
      m.classList.add('fsmenu');
      const pi = this.$('.pinfo'), hb = this.host.getBoundingClientRect();
      const lim = pi && pi.offsetParent ? pi.getBoundingClientRect().top - hb.top - 74 - 12 : hb.height - 74 - 20;
      m.style.maxHeight = Math.max(150, lim) + 'px';
    }
    else if (this.mini || this.live) { m.style.top = 'auto'; m.style.bottom = this.mini && !document.fullscreenElement ? '60px' : '96px'; m.style.right = '12px'; }
    else if (kind === 'eps') { m.style.top = 'auto'; m.style.bottom = '110px'; m.style.right = '110px'; }
    this.host.appendChild(m); this.menu = m;
    const first = m.querySelector('.on') || m.querySelector('button'); if (first) first.focus();
  }
  fsHide() { clearTimeout(this.idleT); this.closeMenu(); this.host.classList.add('idle'); this.hideAt = Date.now(); }
  closeMenu() { if (this.menu) { this.menu.remove(); this.menu = null; } }
  menuPick(b) {
    const kind = this.menu.dataset.kind, raw = b.dataset.mi, val = +raw, h = this.hls;
    if (kind === 'opts') {
      if (raw.startsWith('sub:')) return this.openMenu(raw.slice(4));
      if (raw === 'mute') { this.v.muted = !this.v.muted; return this.openMenu('opts'); }
      if (raw === 'edge') { this.closeMenu(); return this.goLive(); }
    }
    if (kind === 'aspect') { this.setAspect(raw); return this.closeMenu(); }
    if (kind === 'eps') { this.closeMenu(); if (raw !== this.o.episodes.current) this.o.episodes.pick(raw); return; }
    if (kind === 'quality' && h) { h.currentLevel = val; this.$$('.qual').forEach((q) => (q.textContent = val < 0 ? 'Auto' : (h.levels[val].height ? h.levels[val].height + 'p' : 'Manual'))); }
    if (kind === 'audio') { if (h) h.audioTrack = val; else [...this.v.audioTracks].forEach((t, i) => (t.enabled = i === val)); }
    if (kind === 'subs') {
      if (h && h.subtitleTracks.length) { h.subtitleDisplay = val >= 0; h.subtitleTrack = val; }
      else [...this.v.textTracks].forEach((t, i) => (t.mode = i === val ? 'showing' : 'disabled'));
    }
    this.closeMenu();
  }

  /* ---------- carga / engines ---------- */
  teardown() {
    clearTimeout(this.routeTimer);
    if (this.hls) { try { this.hls.destroy(); } catch {} this.hls = null; }
    if (this.ts) { try { this.ts.destroy(); } catch {} this.ts = null; }
    this.v.removeAttribute('src'); try { this.v.load(); } catch {}
    this.$$('.perr,.nextep').forEach((e) => e.remove());
    this.stats = { http: 0, p2p: 0, peers: new Set() };
    this.badge();
  }

  async load(src) {
    if (!src.keepAlts) this.altList = null;
    // iPhone não tem MediaSource para MPEG-TS: vai de HLS (mesmo endereço com .m3u8)
    if (IOS && src.kind === 'ts') {
      const m = (u) => (u ? u.replace(/\.ts(\?|$)/, '.m3u8$1') : u);
      src = { ...src, kind: 'hls', url: m(src.url), url2: m(src.url2) };
    }
    this.src = src;
    this.remuxing = false; this.offset = 0;
    this.teardown();
    this.closeMenu();
    const ttl = this.$('.ttl'); if (ttl && src.title) ttl.textContent = src.title;
    const mt = this.$('.mttl'); if (mt && src.title) mt.textContent = src.title;
    this.$('.pload').classList.remove('hidden');
    const v = this.v, token = (this.token = {});
    try {
      if (src.kind === 'hls') await this.loadHls(src, token);
      else if (src.kind === 'ts') await this.loadTs(src, token);
      else if (src.remux && /^(avi|wmv|flv)$/i.test(src.ext || '')) { this.startRemux(src.startAt || 0); return; } // o navegador nunca toca AVI
      else { v.src = src.url; if (src.startAt > 5) v.addEventListener('loadedmetadata', () => (v.currentTime = src.startAt), { once: true }); }
    } catch (e) {
      if (token !== this.token) return;
      if (!this.live && src.alts) this.tryAlternatives(); else if (!this.tryUrl2() && !this.tryLiveAlt()) this.fail(e.message || 'Não foi possível reproduzir.');
      return;
    }
    if (token !== this.token) return;
    // ao vivo testando caminhos: se não começar a tocar em 9 s, passa para o próximo; se tocar, guarda este caminho
    clearTimeout(this.routeTimer);
    if (this.live && src.routes) {
      this.routeTimer = setTimeout(() => { if (this.token === token && this.v.readyState < 3 && !this.tryLiveAlt()) this.failLive('O canal não começou a tocar.'); }, 9000);
      v.addEventListener('playing', () => { if (this.token !== token) return; clearTimeout(this.routeTimer); if (src.onRouteOk) src.onRouteOk(src.routeIdx || 0); }, { once: true });
    }
    this.autoplay();
  }

  autoplay() {
    // só tira o som quando o navegador bloqueia som automático (NotAllowedError). Troca de rota/canal gera "AbortError",
    // que antes deixava o canal mudo com o botão de som aparecendo ligado.
    this.v.play().catch((e) => {
      if (!e || e.name !== 'NotAllowedError' || /VeloxApp/.test(navigator.userAgent)) return;
      this.autoMuted = true; this.v.muted = true; this.v.play().catch(() => this.$('.pload').classList.add('hidden'));
    });
  }

  async loadHls(src, token) {
    const v = this.v;
    // iPhone/iPad: o próprio sistema toca HLS (mais estável, sem depender de CORS nem do hls.js)
    if (IOS && v.canPlayType('application/vnd.apple.mpegurl')) { v.src = src.url; return; }
    const Hls = await loadHls();
    if (!Hls.isSupported()) {
      if (v.canPlayType('application/vnd.apple.mpegurl')) { v.src = src.url; return; }
      throw new Error('Este navegador não suporta HLS.');
    }
    let Ctor = Hls;
    const cfg = {
      enableWorker: true, backBufferLength: this.live ? 30 : 60, maxBufferLength: this.live ? 30 : 45,
      liveSyncDurationCount: 3, liveMaxLatencyDurationCount: Infinity, maxLiveSyncPlaybackRate: 1, // nunca adianta/pula o ao vivo sozinho
      nudgeMaxRetry: 6, startFragPrefetch: true, abrEwmaDefaultEstimate: 2500000, startPosition: src.startAt > 5 ? src.startAt : -1,
      manifestLoadingMaxRetry: 3, levelLoadingMaxRetry: 4, fragLoadingMaxRetry: 6,
    };
    // ao vivo testando caminhos: desiste rápido deste para tentar o próximo (TS, pelo servidor do site...)
    if (this.live && src.routes) {
      const quick = { maxTimeToFirstByteMs: 5000, maxLoadTimeMs: 8000, timeoutRetry: { maxNumRetry: 0, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 0, retryDelayMs: 0, maxRetryDelayMs: 0 } };
      Object.assign(cfg, { manifestLoadingMaxRetry: 0, levelLoadingMaxRetry: 1, manifestLoadPolicy: { default: quick }, playlistLoadPolicy: { default: quick } });
    }
    if (src.p2p) {
      const P2P = await loadP2P();
      if (P2P) {
        Ctor = P2P.injectMixin(Hls);
        cfg.p2p = {
          core: { swarmId: src.swarmId, ...(this.o.trackers && this.o.trackers.length ? { announceTrackers: this.o.trackers } : {}) },
          onHlsJsCreated: (h) => this.bindP2P(h),
        };
      }
    }
    if (token !== this.token) return;
    const h = (this.hls = new Ctor(cfg));
    h.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      // a lista (manifest) foi recusada/não veio: "startLoad" não pede de novo e o player ficava girando para sempre
      const manifest = /manifest|levelLoad/i.test(d.details || '');
      if (manifest && this.retries < (this.src && this.src.routes ? 0 : 2)) { this.retries++; setTimeout(() => { if (this.hls === h) { h.loadSource(this.src.url); h.startLoad(); } }, 1500); return; }
      if (manifest) { if (this.tryUrl2() || this.tryLiveAlt()) return; return this.failLive('O servidor do canal recusou a lista HLS.', d.response && d.response.code); }
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && this.retries < 3) { this.retries++; h.recoverMediaError(); }
      else if (d.type === Hls.ErrorTypes.NETWORK_ERROR && this.retries < (this.src && this.src.routes ? 1 : 4)) { this.retries++; setTimeout(() => this.hls === h && h.startLoad(), 1500 * this.retries); }
      else if (!this.live && this.src && this.src.alts) this.tryAlternatives();
      else if (this.tryUrl2()) return;
      else if (this.tryLiveAlt()) return;
      else this.failLive(d.type === Hls.ErrorTypes.NETWORK_ERROR ? 'Sem resposta do servidor de vídeo. O canal pode estar fora do ar.' : 'Erro ao decodificar o vídeo.', d.response && d.response.code);
    });
    h.on(Hls.Events.LEVEL_SWITCHED, (_, d) => {
      const l = h.levels[d.level]; const k = this.$('.kbps');
      if (k && l && l.bitrate) k.textContent = Math.round(l.bitrate / 1000) + ' kbps';
    });
    h.loadSource(src.url);
    h.attachMedia(v);
  }

  bindP2P(h) {
    const eng = h.p2pEngine; if (!eng) return;
    const on = (n, f) => { try { eng.addEventListener(n, f); } catch {} };
    on('onPeerConnect', (p) => { this.stats.peers.add(p.peerId); this.badge(); });
    on('onPeerClose', (p) => { this.stats.peers.delete(p.peerId); this.badge(); });
    on('onChunkDownloaded', (bytes, source) => { if (source === 'p2p') this.stats.p2p += bytes; else this.stats.http += bytes; this.badge(); });
    this.p2pOn = true; this.badge();
  }

  badge() {
    const b = this.$('.p2pbadge'), ic = this.$('[data-p2pic]');
    const tot = this.stats.http + this.stats.p2p;
    const active = !!(this.hls && this.hls.p2pEngine);

    if (!b) return;
    if (!active) { b.classList.add('hidden'); return; }
    b.classList.remove('hidden');
    const pct = tot ? Math.round((this.stats.p2p / tot) * 100) : 0;
    b.textContent = `P2P · ${this.stats.peers.size} peer${this.stats.peers.size === 1 ? '' : 's'} · ${pct}% via rede`;
  }

  async loadTs(src, token) {
    const mpegts = await loadMpegts();
    if (token !== this.token) return;
    if (!mpegts.getFeatureList().mseLivePlayback) throw new Error('Este navegador não suporta MPEG-TS. Use HLS nas configurações.');
    const p = (this.ts = mpegts.createPlayer({ type: 'mpegts', isLive: true, url: new URL(src.url, location.href).href },
      // sem "perseguir" o ao vivo: antes, quando juntava mais de 6s de vídeo, o player pulava para frente sozinho.
      // Buffer maior e limpeza automática = imagem contínua (como o Spark). Para ir ao ponto mais recente: "Ao vivo (sem delay)".
      { enableWorker: true, liveBufferLatencyChasing: false, liveSync: false, enableStashBuffer: true, stashInitialSize: 512 * 1024,
        autoCleanupSourceBuffer: true, autoCleanupMaxBackwardDuration: 60, autoCleanupMinBackwardDuration: 30, lazyLoad: false }));
    p.on(mpegts.Events.ERROR, () => {
      if (this.retries === 0 && this.tryUrl2()) return;
      if (this.retries++ < (this.src && this.src.routes ? 1 : 3)) setTimeout(() => this.ts === p && this.load(this.src), 2000);
      else if (!this.tryLiveAlt()) this.failLive('O canal não respondeu em MPEG-TS nem em HLS. O canal pode estar fora do ar ou bloqueado para esta conta.');
    });
    p.attachMediaElement(this.v);
    p.load();
  }

  /** Ao vivo: o caminho atual falhou (HLS/TS, direto/pelo servidor do site): tenta o próximo da lista, sozinho. */
  tryLiveAlt() {
    const src = this.src;
    if (!this.live || !src || !src.routes) return false;
    const i = (src.routeIdx || 0) + 1;
    if (i >= src.routes.length) return false;
    clearTimeout(this.routeTimer);
    this.$('.pload').classList.remove('hidden');
    Promise.resolve(src.routes[i]()).then((alt) => {
      if (this.src !== src) return;
      if (!alt || !alt.url) { this.src = { ...src, routeIdx: i }; if (!this.tryLiveAlt()) this.failLive('O canal não respondeu em nenhum formato.'); return; }
      this.retries = 0;
      this.load({ ...src, ...alt, routeIdx: i });
    }).catch(() => { if (this.src !== src) return; this.src = { ...src, routeIdx: i }; if (!this.tryLiveAlt()) this.failLive('O canal não respondeu em nenhum formato.'); });
    return true;
  }

  /** Primeiro tenta o mesmo vídeo pela outra rota (servidor principal ↔ DNS do login). */
  tryUrl2() {
    if (!this.src || !this.src.url2) return false;
    this.load({ ...this.src, url: this.src.url2, url2: null, keepAlts: true });
    return true;
  }

  /** O arquivo original não tocou: tenta outras versões do mesmo conteúdo (HLS, MP4) antes de desistir. */
  async tryAlternatives() {
    if (this.tryUrl2()) return;
    const src = this.src;
    if (!src || !src.alts) return this.fail(this.fileError());
    if (!this.altList) { this.$('.pload').classList.remove('hidden'); try { this.altList = await src.alts(); } catch { this.altList = []; } }
    const next = this.altList.shift();
    if (next) {
      const t = this.curTime ? this.curTime() : 0;
      return this.load({ ...src, ...next, startAt: t > 5 ? t : src.startAt, keepAlts: true });
    }
    // nada tocou: pergunta ao servidor o motivo
    let msg = this.fileError();
    try { const why = src.probe ? await src.probe() : null; if (why) msg = why; } catch {}
    this.fail(msg);
  }

  fileError() {
    const e = this.v.error; if (!e) return 'Erro ao reproduzir.';
    if (e.code === 4 || e.code === 3) return 'O navegador não consegue tocar este arquivo (comum em MKV/AVI com áudio AC3/DTS ou vídeo HEVC). O administrador pode ativar a conversão com ffmpeg no painel (VPS).';
    return 'Falha ao carregar o vídeo.';
  }

  /** Ao vivo que não tocou: pergunta ao site o que o servidor do canal respondeu e mostra o motivo. */
  async failLive(msg, httpCode) {
    const src = this.src;
    let extra = '';
    try {
      const r = this.live && src && src.probe ? await src.probe() : null;
      if (this.src !== src) return;
      if (r && typeof r === 'object') {
        if (!r.code) extra = 'O servidor do canal não respondeu ao site (fora do ar ou bloqueando).';
        else if (r.code === 401 || r.code === 403) extra = `O servidor do canal recusou (código ${r.code}): limite de telas, conta sem acesso a este canal ou formato não liberado.`;
        else if (r.code === 404) extra = 'O servidor do canal diz que este canal não existe (código 404).';
        else if (r.code >= 500) extra = `O servidor do canal está com erro (código ${r.code}).`;
        else if (r.ok) extra = `O servidor do canal responde normalmente (${(r.format || '?').toUpperCase()}), mas o player não conseguiu ler o vídeo neste aparelho.` + (r.https_block ? ' O site está em HTTPS e o canal em HTTP: ative o modo Proxy no painel.' : ' Teste o modo Proxy no painel.');
      }
    } catch {}
    if (!extra && httpCode) extra = `Código ${httpCode} do servidor do vídeo.`;
    this.fail(extra ? msg + ' ' + extra : msg);
  }

  fail(msg) {
    this.$('.pload').classList.add('hidden');
    this.$$('.perr').forEach((e) => e.remove());
    try { window.__onPlayerError && window.__onPlayerError(); } catch {} // vídeo falhou: confere se a conta venceu
    this.host.insertAdjacentHTML('beforeend', `<div class="perr"><div><b>Não foi possível reproduzir</b><p>${escH(msg)}</p>
      <button class="sbtn f" data-a="retry" style="margin-top:6px">Tentar novamente</button>${this.live && this.o.nativeOpen ? '<button class="sbtn f" data-a="native" style="margin:6px 0 0 8px">Abrir no player do app</button>' : ''}</div></div>`);
    const nb = this.$('.perr [data-a="native"]'); if (nb) nb.onclick = (e) => { e.stopPropagation(); this.o.nativeOpen(); };
    const r = this.$('.perr .f'); if (r && !this.mini) r.focus();
  }

  pause() { this.wasPlaying = !this.v.paused; this.v.pause(); }
  resume() { if (this.wasPlaying) this.v.play().catch(() => {}); }

  /** Teclas no player de tela cheia. Retorna true se tratou. */
  onKey(e) {
    if (this.mini) return false;
    this.wake();
    const k = e.key, a = document.activeElement;
    const inTop = a && a.closest && (a.closest('.ptop') || a.closest('.lbar'));
    if (this.menu) {
      if (k === 'Escape' || k === 'Backspace' || k === 'GoBack') { e.preventDefault(); this.closeMenu(); return true; }
      if (k === 'ArrowUp' || k === 'ArrowDown') {
        e.preventDefault();
        const bs = [...this.menu.querySelectorAll('button')]; const i = bs.indexOf(a);
        const n = bs[Math.max(0, Math.min(bs.length - 1, i + (k === 'ArrowDown' ? 1 : -1)))]; if (n) n.focus();
        return true;
      }
      return k === 'ArrowLeft' || k === 'ArrowRight';
    }
    switch (k) {
      case 'Escape': case 'Backspace': case 'GoBack': case 'BrowserBack':
        e.preventDefault(); if (document.fullscreenElement) document.exitFullscreen(); this.o.onClose && this.o.onClose(); return true;
      case ' ': case 'MediaPlayPause': if (a && a.tagName === 'BUTTON' && k === ' ') return false; e.preventDefault(); this.toggle(); return true;
      case 'ArrowLeft': case 'ArrowRight':
        if (inTop || (a && a.classList && a.classList.contains('vol'))) return false; // na barra de volume, as setas mudam o volume
        if (this.live) return false;
        e.preventDefault(); this.seekTo(this.curTime() + (k === 'ArrowRight' ? 10 : -10)); return true;
      case 'ArrowUp': e.preventDefault(); { const b = inTop ? null : (this.$('.ptop .ib') || this.$('.lbar [data-a="play"]')); if (b) b.focus(); } return true;
      case 'ArrowDown': e.preventDefault(); { const b = this.$('.pbot [data-a="play"]') || this.$('.lbar [data-a="play"]'); if (b) b.focus(); } return true;
      case 'f': case 'F': this.fullscreen(); return true;
      case 'm': case 'M': this.v.muted = !this.v.muted; return true;
      case '+': case '=': this.v.muted = false; this.v.volume = Math.min(1, this.v.volume + 0.1); return true;
      case '-': this.v.volume = Math.max(0, this.v.volume - 0.1); return true;
    }
    return false;
  }

  destroy() {
    this.token = null;
    clearTimeout(this.idleT); clearTimeout(this.audT); clearTimeout(this.rsT); clearInterval(this.infoT);
    this.teardown();
    document.removeEventListener('fullscreenchange', this.onFs);
    document.documentElement.classList.remove('pfs-open');
    if (this.host.classList.contains('pseudofs')) document.querySelectorAll('.pfs-anc').forEach((e) => e.classList.remove('pfs-anc'));
    if (document.fullscreenElement && this.host.contains(document.fullscreenElement)) document.exitFullscreen().catch(() => {});
    this.host.innerHTML = '';
  }
}
