/* Atualização do app Android instalado fora da Play Store (APK pelo Downloader).
   O painel informa a versão mais nova (api.php?action=app_update); o app baixa e instala por cima.
   No navegador e na versão da Play Store nada aparece. */
(function () {
  var A = window.AndroidApp;
  if (!A || typeof A.canUpdate !== 'function' || !A.canUpdate()) {
    window.appCheckUpdate = function () { return Promise.resolve(false); };
    return;
  }
  var css = '#appupd{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;width:min(860px,calc(100vw - 32px));display:flex;align-items:center;gap:16px;flex-wrap:wrap;'
    + 'padding:16px 20px;border-radius:16px;background:#151a24;color:#eef1f7;border:1px solid rgba(255,255,255,.12);box-shadow:0 20px 60px rgba(0,0,0,.6);font:15px/1.4 system-ui,sans-serif}'
    + '#appupd.force{top:0;bottom:0;left:0;transform:none;width:100%;border-radius:0;justify-content:center;flex-direction:column;background:rgba(8,10,16,.96);text-align:center}'
    + '#appupd .tx{flex:1;min-width:220px}#appupd b{display:block;font-size:17px;margin-bottom:2px}#appupd small{color:#9aa4b8}'
    + '#appupd .v{display:inline-block;padding:3px 8px;border-radius:6px;background:#eef1f7;color:#111;font-weight:700;font-size:12px;margin-left:6px}'
    + '#appupd button{font:600 15px system-ui,sans-serif;height:44px;padding:0 18px;border-radius:10px;border:0;cursor:pointer;background:#2a3142;color:#eef1f7}'
    + '#appupd button.go{background:#eef1f7;color:#111}#appupd button:focus{outline:3px solid #f5b81c;outline-offset:2px}'
    + '#appupd .bar{width:100%;height:6px;border-radius:6px;background:#2a3142;overflow:hidden;display:none}#appupd .bar i{display:block;height:100%;width:0;background:#3ddbb4;transition:width .3s}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  var cur = { code: +A.versionCode(), name: String(A.version()) };
  function ignored(code) { try { return +localStorage.getItem('app_upd_ignore') === code; } catch (e) { return false; } }
  function show(u) {
    var old = document.getElementById('appupd'); if (old) old.remove();
    var el = document.createElement('div'); el.id = 'appupd'; if (u.force) el.className = 'force';
    el.innerHTML = '<div class="tx"><b>' + (u.force ? 'Atualização obrigatória' : 'Atualização disponível') + '</b><small>'
      + (u.notes ? esc(u.notes) : 'Uma nova versão do app está pronta. Recomendamos atualizar para mais estabilidade.') + '</small>'
      + '<div style="margin-top:6px"><span class="v">Atual: v' + esc(cur.name) + '</span><span class="v">Nova: v' + esc(u.name || String(u.code)) + '</span></div></div>'
      + '<button class="go f" data-u="go">Atualizar</button>' + (u.force ? '' : '<button class="f" data-u="no">Agora não</button>')
      + '<div class="bar"><i></i></div>';
    document.body.appendChild(el);
    el.onclick = function (e) {
      var b = e.target.closest('[data-u]'); if (!b) return;
      if (b.dataset.u === 'no') { try { localStorage.setItem('app_upd_ignore', u.code); } catch (x) {} el.remove(); return; }
      b.disabled = true; b.textContent = 'Baixando…';
      el.querySelector('.bar').style.display = 'block';
      A.update(u.url);
    };
    // controle remoto: as setas andam só entre os botões do aviso
    el.addEventListener('keydown', function (e) {
      if (!/^Arrow/.test(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      var bs = [].slice.call(el.querySelectorAll('button')), i = bs.indexOf(document.activeElement);
      var n = bs[(i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1) + bs.length) % bs.length]; if (n) n.focus();
    });
    setTimeout(function () { var g = el.querySelector('[data-u="go"]'); if (g) g.focus(); }, 50);
  }
  window.__appUpdateProgress = function (p) {
    var el = document.getElementById('appupd'); if (!el) return;
    el.querySelector('.bar i').style.width = p + '%';
    var g = el.querySelector('[data-u="go"]'); if (g) g.textContent = p >= 100 ? 'Instalando…' : 'Baixando… ' + p + '%';
  };
  window.__appUpdateError = function (msg) {
    var el = document.getElementById('appupd'); if (!el) return;
    var g = el.querySelector('[data-u="go"]'); if (g) { g.disabled = false; g.textContent = 'Tentar de novo'; }
    el.querySelector('small').textContent = msg;
  };
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /** manual = true vem do botão "Atualizar" das configurações: mostra mesmo se a pessoa tinha ignorado. */
  window.appCheckUpdate = function (manual) {
    return fetch((window.__apiBase || '') + 'api.php?action=app_update', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (u) {
      if (!u || !u.url || !(+u.code > cur.code)) return false;
      if (!manual && !u.force && ignored(+u.code)) return true;
      show(u); return true;
    }).catch(function () { return false; });
  };
  setTimeout(function () { window.appCheckUpdate(false); }, 2500);
})();
