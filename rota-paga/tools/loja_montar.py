"""Monta as imagens da Play Store a partir das telas tiradas por loja.py.
Uso: python loja_montar.py <pasta de saída de loja.py> <pasta do drawable com o ícone>"""
import base64, os, re, sys
from playwright.sync_api import sync_playwright

out, drawable = sys.argv[1], sys.argv[2]
T = out + "/telas"
b64 = lambda p: "data:image/png;base64," + base64.b64encode(open(p, "rb").read()).decode()

# ícone: o mesmo desenho do ícone do app (vetor do Android convertido para SVG)
paths = re.findall(r'fillColor="([^"]+)"[^>]*?pathData="([^"]+)"|strokeColor="([^"]+)" android:strokeWidth="([^"]+)" android:fillColor="[^"]+"\s+android:pathData="([^"]+)"',
                   open(drawable + "/ic_launcher_foreground.xml").read())
svg_paths = ""
for fc, pd, sc, sw, spd in paths:
    if spd: svg_paths += f'<path d="{spd}" fill="none" stroke="{sc}" stroke-width="{sw}"/>'
    else: svg_paths += f'<path d="{pd}" fill="{fc.replace("#00000000", "none")}"/>'
def icone(px, crop="22 22 64 64"):
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{px}" height="{px}" viewBox="{crop}"><rect x="0" y="0" width="108" height="108" fill="#0B5E42"/>{svg_paths}</svg>'

CSS = """
*{box-sizing:border-box;margin:0}
body{font-family:Roboto,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.cond{font-stretch:75%;font-family:'Roboto',sans-serif}
"""

def captura(img, titulo, sub):
    return f"""<html><head><style>{CSS}
    body{{width:1080px;height:1920px;overflow:hidden;background:#0B5E42;position:relative}}
    .faixa{{position:absolute;inset:0 0 auto 0;height:560px;padding:96px 84px 0;color:#fff}}
    .faixa::after{{content:"";position:absolute;left:40px;right:40px;top:40px;bottom:0;border:4px solid rgba(255,255,255,.35);border-bottom:0;border-radius:28px 28px 0 0}}
    h1{{font-size:92px;line-height:1.02;font-weight:800;font-stretch:75%;letter-spacing:-.5px;text-wrap:balance;max-width:900px}}
    p{{margin-top:26px;font-size:40px;line-height:1.3;opacity:.88;max-width:880px;text-wrap:balance}}
    .tel{{position:absolute;left:110px;top:560px;width:860px;border-radius:56px;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.45);border:10px solid #06221A;background:#06221A}}
    .tel img{{display:block;width:100%}}
    </style></head><body><div class="faixa"><h1 class="cond">{titulo}</h1><p>{sub}</p></div>
    <div class="tel"><img src="{img}"></div></body></html>"""

# tela do cartão flutuante por cima de um app de entregas genérico (o mesmo visual do Overlay.kt)
def cell(l, v, cor):
    return f'<div class="c"><small>{l}</small><div class="v"><i style="background:{cor}"></i>{v}</div></div>'
SOBRE = f"""<html><head><style>{CSS}
body{{width:412px;height:860px;overflow:hidden;background:#EDEFF1;position:relative;font-size:14px}}
.sb{{height:30px;background:#E2E5E8;display:flex;align-items:center;padding:0 16px;font-weight:600;color:#333}}
.app{{padding:14px 16px;filter:saturate(.6)}}
.app h2{{font-size:20px;color:#444;margin:4px 0 12px}}
.of{{background:#fff;border-radius:14px;padding:14px;margin-bottom:12px;color:#555;box-shadow:0 1px 2px rgba(0,0,0,.08)}}
.of b{{display:block;color:#333;font-size:15px;margin-bottom:6px}} .of span{{display:inline-block;width:46%;height:10px;background:#E3E6E9;border-radius:5px;margin:4px 6px 0 0}}
.dim{{position:absolute;inset:0;background:rgba(0,0,0,.18)}}
.card{{position:absolute;left:12px;right:12px;top:64px;background:#111816;border:3px solid #2ECC71;border-radius:18px;padding:12px 14px;color:#F2FFF8;box-shadow:0 10px 30px rgba(0,0,0,.4)}}
.card .top{{display:flex;justify-content:space-between;color:#93A39B;font-weight:700;font-size:12px}}
.card .linha{{font-weight:700;font-size:15px;margin-top:6px}}
.row{{display:flex;margin-top:10px}} .c{{flex:1;padding:0 4px}} .c small{{color:#93A39B;font-size:11px}}
.v{{display:flex;align-items:center;font-weight:700;font-size:24px;margin-top:4px}} .v i{{display:inline-block;width:4px;height:24px;border-radius:2px;margin-right:6px}}
.ver{{color:#2ECC71;font-weight:700;font-size:13px;margin-top:8px}}
.bolha{{position:absolute;left:10px;top:470px;width:54px;height:54px;border-radius:50%;background:#0A6B4B;border:3px solid #fff;color:#fff;font-weight:700;font-size:18px;display:grid;place-items:center;box-shadow:0 6px 14px rgba(0,0,0,.3)}}
.notif{{position:absolute;left:10px;right:10px;bottom:22px;background:#fff;border-radius:18px;padding:12px 14px;box-shadow:0 8px 24px rgba(0,0,0,.25);color:#222}}
.notif small{{color:#666;font-size:12px}} .notif b{{display:block;margin:3px 0;font-size:15px}}
</style></head><body>
<div class="sb">11:07<span style="margin-left:auto">5G ▮▮▮ 76%</span></div>
<div class="app"><h2>Ofertas disponíveis</h2>
<div class="of"><b>Rota para amanhã · 06:30</b>56 pacotes · 41 km · 26 paradas<br><span></span><span></span></div>
<div class="of"><b>Rota para amanhã · 07:00</b>48 pacotes · 52 km · 27 paradas<br><span></span><span></span></div>
<div class="of"><b>Rota para amanhã · 08:15</b>39 pacotes · 47 km · 22 paradas<br><span></span><span></span></div>
<div class="of"><b>Rota para amanhã · 09:00</b>61 pacotes · 58 km · 33 paradas<br><span></span><span></span></div></div>
<div class="dim"></div>
<div class="card"><div class="top"><span>Rota Paga · App de entregas</span><span>✕</span></div>
<div class="linha">R$ 182,00 · 56 pct · 41,0 km · 26 paradas</div>
<div class="row">{cell("R$/pct","3,25","#2ECC71")}{cell("R$/km","4,44","#2ECC71")}{cell("R$/hora","40","#2ECC71")}{cell("Lucro %","77","#5B6A63")}</div>
<div class="ver">Compensa</div></div>
<div class="bolha">R$</div>
<div class="notif"><small>Rota Paga · agora</small><b>🟢 R$ 3,25/pacote · R$ 182,00 · 56 pct</b><small>Alarme tocando · toque em Parar alarme</small></div>
</body></html>"""

DESTAQUE = lambda img: f"""<html><head><style>{CSS}
body{{width:1024px;height:500px;overflow:hidden;background:#0B5E42;position:relative;color:#fff}}
.borda{{position:absolute;inset:22px;border:4px solid rgba(255,255,255,.4);border-radius:22px}}
.txt{{position:absolute;left:70px;top:92px;width:560px}}
.marca{{display:flex;align-items:center;gap:18px}} .marca svg{{border-radius:22px}}
.marca b{{font-size:64px;font-weight:800;font-stretch:75%}}
h1{{margin-top:34px;font-size:50px;line-height:1.08;font-weight:800;font-stretch:75%}}
p{{margin-top:16px;font-size:24px;opacity:.88}}
.tel{{position:absolute;right:70px;top:46px;width:300px;border-radius:30px;overflow:hidden;border:7px solid #06221A;box-shadow:0 20px 50px rgba(0,0,0,.45)}}
.tel img{{display:block;width:100%}}
</style></head><body><div class="borda"></div>
<div class="txt"><div class="marca">{icone(96)}<b>Rota Paga</b></div>
<h1>Saiba se a rota paga antes de aceitar</h1><p>R$ por pacote, lucro real, alarme de rota e mapa</p></div>
<div class="tel"><img src="{img}"></div></body></html>"""

CAPTURAS = [
    ("1-detectada", "Saiba se a rota paga antes de aceitar", "Cole o aviso da rota e veja R$ por pacote, por km e o lucro real"),
    ("2-sobre", "O cálculo aparece por cima do app de entregas", "Alarme alto quando chega rota nova, mesmo no silencioso"),
    ("3-cronometro", "Veja a rota rendendo ao vivo", "Cronômetro com GPS: tempo, km, R$ por hora e hora de terminar"),
    ("4-mapa", "A melhor ordem das paradas no mapa", "Compare as rotas e navegue pelo Maps ou Waze"),
    ("7-inicio", "Rotas de amanhã com lembrete", "Aviso na noite anterior e meia hora antes de sair"),
    ("5-custo", "Lucro real, com o custo do carro", "Combustível, óleo, pneu, depreciação e seguro, tudo por km"),
    ("6-semana", "Controle da semana, dia a dia", "Ganho bruto, gastos e lucro real por km"),
]

with sync_playwright() as pw:
    b = pw.chromium.launch()
    pg = b.new_page(viewport={"width": 412, "height": 860}, device_scale_factor=1080 / 412)
    pg.set_content(SOBRE); pg.wait_for_timeout(200); pg.screenshot(path=T + "/2-sobre.png")
    def render(html, w, h, path):
        p = b.new_page(viewport={"width": w, "height": h}, device_scale_factor=1)
        p.set_content(html); p.wait_for_timeout(300); p.screenshot(path=path); p.close()
    os.makedirs(out + "/play", exist_ok=True)
    k = 0
    for nome, t, s in CAPTURAS:
        f = f"{T}/{nome}.png"
        if not os.path.exists(f): print("faltou", nome); continue
        k += 1
        render(captura(b64(f), t, s), 1080, 1920, f"{out}/play/captura-{k}-{nome.split('-', 1)[1]}.png")
    render(DESTAQUE(b64(T + "/1-detectada.png")), 1024, 500, f"{out}/play/destaque-1024x500.png")
    render(f"<html><body style='margin:0'>{icone(512)}</body></html>", 512, 512, f"{out}/play/icone-512.png")
    b.close()
print("ok", sorted(os.listdir(out + "/play")))
