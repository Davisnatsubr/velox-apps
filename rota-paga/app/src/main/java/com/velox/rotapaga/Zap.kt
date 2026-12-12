package com.velox.rotapaga

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.util.TypedValue
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.Toast
import java.util.Calendar

/** Mensagem pronta no WhatsApp para o cliente (telefone copiado, texto selecionado ou digitado). */
object Zap {
    private val DEF_MSGS = listOf(
        "{saudacao}, {empresa}. Pode me confirmar seu endereço?",
        "{saudacao}, {empresa}. Tem alguém na residência para receber o pacote?",
        "{saudacao}, {empresa}. Estou a caminho com a sua entrega, chego em poucos minutos.",
        "{saudacao}, {empresa}. Estou em frente ao endereço com o seu pacote."
    )
    // aceita 0 de operadora/DDD, +55, parênteses, espaço, ponto e traço; não pega pedaço de número de pedido
    private val RE = Regex("(?<![\\w+])(\\+?55[\\s.-]?)?0?(\\(?0?\\d{2}\\)?[\\s.-]?)?9?[\\s.-]?\\d{4}[\\s.-]?\\d{4}(?!\\w)")

    fun saudacao(h: Int = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)) =
        if (h in 5..11) "Bom dia" else if (h in 12..17) "Boa tarde" else "Boa noite"

    /** Primeiro trecho do texto que parece telefone, só os dígitos. */
    fun extract(t: String): String = RE.findAll(t.take(2000)).map { it.value.filter(Char::isDigit) }.firstOrNull { norm(it, "") .isNotEmpty() || it.length in 8..9 } ?: ""

    /** DDD + número (10 ou 11 dígitos), ou "" se não for telefone. */
    fun norm(raw: String, ddd: String): String {
        var d = raw.filter(Char::isDigit)
        if (d.length >= 12 && d.startsWith("55")) d = d.drop(2)
        if ((d.length == 11 || d.length == 12) && d[0] == '0') d = d.drop(1)
        if ((d.length == 8 || d.length == 9) && ddd.length == 2) d = ddd + d
        return if (Regex("^[1-9]\\d(9\\d{8}|[2-8]\\d{7})$").matches(d)) d else ""
    }

    fun fmt(d: String) = if (d.length == 11) "(${d.take(2)}) ${d.substring(2, 7)}-${d.drop(7)}" else "(${d.take(2)}) ${d.substring(2, 6)}-${d.drop(6)}"

    fun msgs(ctx: Context): List<String> {
        val a = Store.cfg(ctx).optJSONArray("waMsgs")
        val l = if (a == null) emptyList() else (0 until a.length()).map { a.optString(it).trim() }.filter { it.isNotEmpty() }
        return l.ifEmpty { DEF_MSGS }
    }

    fun texto(ctx: Context, m: String): String {
        val emp = Store.cfg(ctx).optString("waEmpresa", "Mercado Livre")
        return m.replace(Regex("\\{saudacao\\}", RegexOption.IGNORE_CASE), saudacao())
            .replace(Regex("\\{empresa\\}", RegexOption.IGNORE_CASE), emp)
            .replace(Regex(",\\s*\\."), ".").replace(Regex("\\s{2,}"), " ").trim()
    }

    fun ddd(ctx: Context) = Store.cfg(ctx).optString("waDDD", "")

    /** Abre direto no WhatsApp (ou no WhatsApp Business); o link wa.me genérico no Samsung pode cair no Quick Share. */
    fun whatsapp(ctx: Context, tel: String, msg: String) {
        val u = Uri.parse("https://api.whatsapp.com/send?phone=55$tel&text=" + Uri.encode(msg))
        val pref = Store.cfg(ctx).optString("waApp", "")
        val pkgs = (listOf(pref) + listOf("com.whatsapp", "com.whatsapp.w4b")).filter { it.isNotEmpty() }.distinct()
        for (pkg in pkgs) {
            try {
                ctx.startActivity(Intent(Intent.ACTION_VIEW, u).setPackage(pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return
            } catch (_: Exception) { }
        }
        Toast.makeText(ctx, "WhatsApp não encontrado neste celular", Toast.LENGTH_LONG).show()
    }

    fun ligar(ctx: Context, tel: String) {
        try { ctx.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$tel")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) { }
    }

    fun readClip(ctx: Context): String = try {
        val cm = ctx.getSystemService(ClipboardManager::class.java)
        cm?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(ctx)?.toString().orEmpty()
    } catch (_: Exception) { "" }
}

/**
 * Telinha por cima de qualquer app: aberta pela bolha do WhatsApp (lê o telefone copiado)
 * ou pelo menu "WhatsApp do cliente" ao selecionar um número em outro app.
 */
class ZapActivity : Activity() {
    private var tel = ""
    private var shown = false

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val sel = intent?.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString()
            ?: intent?.getStringExtra(Intent.EXTRA_TEXT)
            ?: intent?.data?.takeIf { it.scheme == "tel" }?.schemeSpecificPart
        if (sel != null) tel = Zap.norm(Zap.extract(sel).ifEmpty { sel }, Zap.ddd(this))
    }

    // a área de transferência só pode ser lida depois que a janela ganha foco (Android 10+)
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus || shown) return
        shown = true
        if (tel.isEmpty()) tel = Zap.norm(Zap.extract(Zap.readClip(this)), Zap.ddd(this))
        if (tel.isEmpty()) pedirNumero() else escolher()
    }

    private fun dlg() = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert)

    private fun escolher() {
        val l = Zap.msgs(this).map { Zap.texto(this, it) }
        dlg().setTitle("WhatsApp · " + Zap.fmt(tel))
            .setItems(l.toTypedArray()) { _, i -> Zap.whatsapp(this, tel, l[i]); finish() }
            .setNeutralButton("Ligar") { _, _ -> Zap.ligar(this, tel); finish() }
            .setNegativeButton("Fechar") { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .show()
    }

    private fun pedirNumero() {
        val px = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 20f, resources.displayMetrics).toInt()
        val et = EditText(this).apply { hint = "(86) 99999-9999"; inputType = InputType.TYPE_CLASS_PHONE; setSingleLine() }
        val box = FrameLayout(this).apply { setPadding(px, px / 2, px, 0); addView(et) }
        val d = dlg().setTitle("Telefone do cliente")
            .setMessage("Não achei um telefone copiado. Digite o número:")
            .setView(box)
            .setPositiveButton("Continuar", null)
            .setNegativeButton("Fechar") { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .create()
        d.setOnShowListener {
            d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val n = Zap.norm(et.text.toString(), Zap.ddd(this))
                if (n.isEmpty()) et.error = "Confira o número (com DDD)" else { tel = n; d.setOnCancelListener(null); d.dismiss(); escolher() }
            }
        }
        d.show()
        et.requestFocus()
    }
}
