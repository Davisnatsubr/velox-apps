<?php
/* Página para o usuário apagar a própria conta pela web (link exigido pela Play Store). */
require_once __DIR__ . '/../inc/lib.php';
session_name('rotapaga_excluir');
session_start();
header('X-Frame-Options: DENY');
if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(16));
$msg = ''; $ok = false;
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
    if (!hash_equals($_SESSION['csrf'], (string)($_POST['csrf'] ?? ''))) $msg = 'A página expirou. Tente de novo.';
    elseif (empty($_POST['confirma'])) $msg = 'Marque a caixa confirmando que quer apagar a conta.';
    else {
        $pdo = db();
        $pdo->prepare('DELETE FROM tentativas WHERE quando < ?')->execute([time() - 900]);
        $st = $pdo->prepare('SELECT COUNT(*) FROM tentativas WHERE ip = ?'); $st->execute([ip()]);
        if ((int)$st->fetchColumn() >= 10) $msg = 'Muitas tentativas. Espere 15 minutos.';
        else {
            $st = $pdo->prepare('SELECT * FROM usuarios WHERE email = ?'); $st->execute([mb_strtolower(trim((string)($_POST['email'] ?? '')))]);
            $u = $st->fetch();
            if ($u && password_verify((string)($_POST['senha'] ?? ''), $u['senha_hash'])) { excluir_usuario((int)$u['id'], 'pelo próprio usuário na web'); $ok = true; }
            else { $pdo->prepare('INSERT INTO tentativas (ip, quando) VALUES (?, ?)')->execute([ip(), time()]); $msg = 'E-mail ou senha errados.'; }
        }
    }
}
?><!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Excluir conta · <?= h(NOME_SERVICO) ?></title>
<style>
:root{--bg:#F2F5F3;--s:#fff;--ink:#13201A;--mu:#5B6A63;--li:#D9E1DC;--bad:#BF3B28;--bb:#FBE4E0;--gb:#E1F3E8}
@media(prefers-color-scheme:dark){:root{--bg:#0E1412;--s:#171F1C;--ink:#E7EEEA;--mu:#93A39B;--li:#26322D;--bad:#EE6C57;--bb:#3A1B16;--gb:#16301F;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.box{max-width:440px;margin:48px auto;background:var(--s);border:1px solid var(--li);border-radius:16px;padding:26px}
h1{margin:0 0 8px;font-size:24px}p,li{color:var(--mu)}label{display:block;font-weight:600;font-size:14px;margin:0 0 12px}
input[type=email],input[type=password]{display:block;width:100%;margin-top:4px;padding:11px;border:1px solid var(--li);border-radius:10px;background:var(--bg);color:var(--ink);font:inherit}
.chk{display:flex;gap:10px;font-weight:500}button{width:100%;border:0;border-radius:10px;padding:12px;background:var(--bad);color:#fff;font:inherit;font-weight:700;cursor:pointer}
.err{background:var(--bb);color:var(--bad);padding:10px 12px;border-radius:10px}.ok{background:var(--gb);padding:12px;border-radius:10px;color:var(--ink)}
</style></head><body><div class="box">
<h1>Excluir minha conta do <?= h(NOME_SERVICO) ?></h1>
<?php if ($ok): ?>
  <p class="ok">Pronto. Sua conta e todos os dados guardados no servidor foram apagados.</p>
<?php else: ?>
  <p>Isto apaga de vez, do nosso servidor:</p>
  <ul><li>sua conta (nome, e-mail e telefone);</li><li>todos os lançamentos, rotas, paradas e configurações sincronizados;</li><li>os backups e os aparelhos conectados.</li></ul>
  <p>O que está guardado só no seu celular (como as fotos de comprovante) sai quando você desinstala o app. Também dá para excluir pelo app, em Ajustes › Conta.</p>
  <?= $msg ? '<p class="err">' . h($msg) . '</p>' : '' ?>
  <form method="post"><input type="hidden" name="csrf" value="<?= h($_SESSION['csrf']) ?>">
    <label>E-mail da conta<input type="email" name="email" autocomplete="email" required></label>
    <label>Senha<input type="password" name="senha" autocomplete="current-password" required></label>
    <label class="chk"><input type="checkbox" name="confirma" value="1"> Entendo que não dá para desfazer</label>
    <button>Excluir minha conta</button>
  </form>
<?php endif; ?>
</div></body></html>
