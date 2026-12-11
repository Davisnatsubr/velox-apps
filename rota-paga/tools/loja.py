"""Imagens da Play Store do Rota Paga: tira as telas do app com dados de exemplo e monta as capturas
(1080x1920), a imagem de destaque (1024x500) e o ícone (512x512).
Uso: python loja.py <pasta www> <pasta de saída> [--sem-mapa]
O mapa precisa de internet (OpenStreetMap/OSRM); com --sem-mapa essa tela é pulada."""
import base64, datetime, functools, http.server, json, os, sys, threading, time
from playwright.sync_api import sync_playwright

www, out = sys.argv[1], sys.argv[2]
SEM_MAPA = "--sem-mapa" in sys.argv
os.makedirs(out + "/telas", exist_ok=True)
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 8771), functools.partial(http.server.SimpleHTTPRequestHandler, directory=www))
threading.Thread(target=srv.serve_forever, daemon=True).start()
log = lambda *a: print(*a, flush=True)

# ---------------- dados de exemplo (motorista de entregas em Teresina) ----------------
hoje = datetime.date.today()
D = lambda k: (hoje + datetime.timedelta(days=k)).isoformat()
seg = hoje - datetime.timedelta(days=hoje.weekday())
S = lambda k: (seg + datetime.timedelta(days=k)).isoformat()
items, n = [], 0
def add(**o):
    global n
    n += 1
    o.setdefault("id", "x%d" % n); o.setdefault("ts", n); o.setdefault("kind", "lanc")
    items.append(o)
import random
random.seed(7)
# mês: uma ou duas rotas por dia útil
for k in range(1, 40):
    d = hoje - datetime.timedelta(days=k)
    if d.weekday() == 6: continue
    for _ in range(random.choice([1, 1, 2])):
        p = random.randint(42, 60); v = round(p * random.uniform(2.9, 3.4), 2); km = round(p * random.uniform(.7, .95), 1)
        add(tipo="entrega", data=d.isoformat(), cd=random.choice(["CD Sul", "CD Norte", "XD Centro"]), cidade="Teresina",
            valor=str(v), pacotes=str(p), km=str(km), paradas=str(int(p * .55)), tempo=str(int(p * 4.6)))
    if d.weekday() in (1, 4): add(tipo="abast", data=d.isoformat(), posto="Posto Avenida", litros="32", valor="201,28")
    if d.weekday() == 2: add(tipo="alim", data=d.isoformat(), descricao="Almoço", valor="24")
add(tipo="manut", data=D(-9), descricao="Troca de óleo", valor="240")
add(kind="pnr", data=D(-4), codigo="BR4471", endereco="Rua Areolino de Abreu, 1210", motivo="Cliente diz que não recebeu", desconto="0", status="Contestado")
# hoje: uma rota já lançada
add(tipo="entrega", data=D(0), cd="CD Sul", cidade="Teresina", valor="168,00", pacotes="52", km="41", paradas="29", tempo="236")
# rotas agendadas
add(kind="agenda", data=D(1), hora="06:30", cd="CD Sul", cidade="Teresina", valor="182,00", pacotes="56", km="44", paradas="31")
add(kind="agenda", data=D(2), hora="07:00", cd="XD Centro", cidade="Teresina", valor="149,50", pacotes="48", km="52", paradas="27")
# paradas de hoje (para o mapa e o progresso do cronômetro)
paradas = [("Rua Breno Teodomiro de Carvalho, 1020", -5.0868, -42.7528, 3, "entregue"),
           ("Av. José Francisco de Almeida Neto, 450", -5.0905, -42.7480, 4, "entregue"),
           ("Rua Conselheiro Jaime Amorim, 210", -5.0950, -42.7560, 2, "entregue"),
           ("Quadra 239, casa 12", -5.0825, -42.7600, 5, "pendente"),
           ("Rua Leônidas Melo, 88", -5.0790, -42.7505, 2, "pendente"),
           ("Av. Prof. Valter Alencar, 1500", -5.0985, -42.7470, 3, "pendente"),
           ("Rua Desembargador Flávio Furtado, 75", -5.0930, -42.7625, 4, "pendente")]
for i, (e, la, lo, p, st) in enumerate(paradas):
    add(kind="parada", endereco=e, lat=la, lon=lo, geo="ok", pacotes=str(p), status=st, ordem=i + 1, data=D(0))
cfg = {"nome": "Davi", "cidade": "Teresina - PI", "gas": 6.29, "cons": 11, "trabalho": "CD Sul",
       "ruimPct": 2.6, "metaPct": 3.0, "ruimKm": 1.4, "metaKm": 1.9, "ruimHora": 25, "metaHora": 35,
       "custo": {"manut": [["Troca de óleo + filtro + aditivos", "250", "10000"], ["Pneus (jogo)", "1600", "40000"], ["Palhetas / lâmpadas", "120", "20000"],
                           ["Freios (pastilhas/lonas)", "300", "30000"], ["Revisões / imprevistos", "1500", "30000"]],
                 "vHoje": "48000", "vAno": "43000", "kmAno": "32000", "seguro": "2400", "ipva": "1600", "cel": "720", "equip": "300"}}
# cronômetro no meio da rota: 2h12 rodando, 23,8 km
agora_ms = int(time.time() * 1000)
trip = {"running": True, "paused": False, "startedAt": agora_ms - 7920000, "accMs": 0, "segStart": agora_ms - 7920000, "km": 23.8,
        "points": [[la, lo] for (_, la, lo, _, _) in paradas[:4]], "last": [-5.0880, -42.7570, 6, agora_ms], "valor": 182, "pacotes": 56, "gps": "ok"}

def seed(pg, extra=None):
    pg.evaluate("([i,c,t])=>{localStorage.clear();localStorage.setItem('rp_items',JSON.stringify(i));localStorage.setItem('rp_cfg',JSON.stringify(c));"
                "localStorage.setItem('rp_srv',JSON.stringify(''));if(t)localStorage.setItem('rp_trip',JSON.stringify(t));}", [items, cfg, extra])
    pg.reload(); pg.wait_for_timeout(900)

W, H, DPR = 412, 860, 1080 / 412
with sync_playwright() as pw:
    b = pw.chromium.launch()
    ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=DPR, locale="pt-BR", timezone_id="America/Sao_Paulo",
                        geolocation={"latitude": -5.0880, "longitude": -42.7570, "accuracy": 8}, permissions=["geolocation"])
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    # o servidor de contas fica de fora das imagens
    pg.route("**/rotapaga/**", lambda r: r.abort())
    pg.goto("http://127.0.0.1:8771/index.html")
    shot = lambda nome: (pg.wait_for_timeout(350), pg.screenshot(path=f"{out}/telas/{nome}.png"), log("tela", nome))

    # 1 — rota detectada: o cálculo antes de aceitar
    seed(pg)
    pg.click("#btnAlert")
    pg.fill("#detText", "Há novos percursos disponíveis! Rota para amanhã: R$ 182,00 · 56 pacotes · 41 km · 26 paradas · 270 min")
    pg.wait_for_timeout(300); pg.evaluate("window.scrollTo(0,0)"); shot("1-detectada")

    # 3 — cronômetro no meio da rota
    seed(pg, trip)
    pg.click("#tripbar"); pg.wait_for_timeout(500); shot("3-cronometro")
    pg.click("#shClose")

    # 7 — início com rotas agendadas
    seed(pg)
    pg.evaluate("window.scrollTo(0,0)"); shot("7-inicio")

    # 5 — custo real por km
    pg.click("[data-tab=ajustes]"); pg.click("#a_custo"); pg.wait_for_timeout(400)
    pg.eval_on_selector(".sheet-b", "e=>e.scrollTop=e.scrollHeight"); shot("5-custo")
    pg.click("#shClose")

    # 6 — controle da semana
    pg.click("[data-tab=historico]"); pg.click("#hSeg [data-p=semana]"); pg.wait_for_timeout(300)
    pg.evaluate("document.querySelector('#semBox').scrollIntoView({block:'start'});window.scrollBy(0,-12)"); shot("6-semana")

    # 4 — mapa com a escolha de rota (precisa de internet)
    if not SEM_MAPA:
        pg.click("[data-tab=rota]"); pg.wait_for_timeout(5000)
        pg.click("#calcRoutes"); pg.wait_for_timeout(9000)
        if pg.query_selector("[data-ropt='0']"):
            pg.evaluate("window.scrollTo(0,0)"); pg.wait_for_timeout(1500); shot("4-mapa")
        else:
            log("mapa: rotas não calcularam")
    log("erros:", errs)
    b.close()
srv.shutdown()
