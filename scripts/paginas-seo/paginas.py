import json, os, sys
ROOT = sys.argv[1]
BASE = "https://sabi-stays.com"

def page(lang, chave, title, desc, h1, lead, body, faq=None):
    path = CAMINHOS[chave][lang]
    alts = CAMINHOS[chave]
    home = "/" if lang == "pt" else f"/{lang}/"
    t = {
      "pt": dict(cta="Inscrever casa", ctabox_h="Tens casa no Sal?", ctabox_p="Estamos a abrir as primeiras vagas para proprietários. Inscreve a tua casa na lista de pré-lançamento: sem compromisso, e falamos contigo primeiro.", ctabox_btn="Inscrever a minha casa", ctabox_sim="Simular quanto pode render", foot="Gestão de alojamento · Ilha do Sal, Cabo Verde", priv="Política de privacidade", pre="Projeto em pré-lançamento", nav="Principal", faq="Perguntas frequentes", aviso="Informação geral, atualizada em dezembro de 2026. Não substitui o conselho de um advogado ou contabilista em Cabo Verde."),
      "it": dict(cta="Iscrivi la casa", ctabox_h="Hai una casa a Sal?", ctabox_p="Stiamo aprendo i primi posti per i proprietari. Iscrivi la tua casa alla lista di pre-lancio: senza impegno, e ti contattiamo per primo.", ctabox_btn="Iscrivi la mia casa", ctabox_sim="Simula quanto può rendere", foot="Gestione case vacanza · Isola di Sal, Capo Verde", priv="Informativa sulla privacy", pre="Progetto in pre-lancio", nav="Principale", faq="Domande frequenti", aviso="Informazioni generali, aggiornate a dicembre 2026. Non sostituiscono il parere di un avvocato o commercialista a Capo Verde."),
      "en": dict(cta="List my home", ctabox_h="Own a home on Sal?", ctabox_p="We're opening the first spots for homeowners. Add your home to our pre-launch list: no commitment, and you'll hear from us first.", ctabox_btn="List my home", ctabox_sim="Estimate what it could earn", foot="Holiday home management · Sal Island, Cape Verde", priv="Privacy policy", pre="Pre-launch project", nav="Main", faq="Frequently asked questions", aviso="General information, updated December 2026. It is not a substitute for advice from a lawyer or accountant in Cape Verde."),
    }[lang]
    ld = [{
      "@context": "https://schema.org", "@type": "Article", "headline": h1, "description": desc,
      "inLanguage": {"pt": "pt-PT", "en": "en-GB", "it": "it-IT"}[lang], "mainEntityOfPage": BASE + path,
      "image": BASE + "/assets/img/og.jpg", "dateModified": "2026-12-21",
      "author": {"@type": "Organization", "name": "Sabi Stays", "url": BASE + "/"},
      "publisher": {"@id": BASE + "/#empresa", "@type": "Organization", "name": "Sabi Stays", "logo": {"@type": "ImageObject", "url": BASE + "/assets/img/icon-512.png"}},
    }]
    faq_html = ""
    if faq:
        ld.append({"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
            {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in faq]})
        faq_html = f'<h2>{t["faq"]}</h2>\n' + "\n".join(f"<h3>{q}</h3>\n<p>{a}</p>" for q, a in faq)
    HREFLANG = "\n".join(f'<link rel="alternate" hreflang="{l}" href="{BASE}{p}">' for l, p in alts.items()) + f'\n<link rel="alternate" hreflang="x-default" href="{BASE}{alts["pt"]}">'
    LANGS = "".join(f'<a href="{p}" hreflang="{l}"' + (' aria-current="page"' if l == lang else "") + f'>{l.upper()}</a>' for l, p in alts.items())
    ldtxt = "\n".join('<script type="application/ld+json">\n' + json.dumps(x, ensure_ascii=False) + '\n</script>' for x in ld)
    html = f'''<!doctype html>
<html lang="{lang}" data-lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title>
<meta name="description" content="{desc}">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:image" content="{BASE}/assets/img/og.jpg">
<meta property="og:url" content="{BASE}{path}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Sabi Stays">
<meta property="og:locale" content="{ {"pt": "pt_PT", "en": "en_GB", "it": "it_IT"}[lang] }">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="{BASE}{path}">
{HREFLANG}
<meta name="theme-color" content="#0B5F66">
<link rel="icon" type="image/svg+xml" href="/assets/img/logo-icone-circulo_cor.svg">
<link rel="apple-touch-icon" href="/assets/img/apple-touch-icon.png">
<link rel="preload" href="/assets/fonts/InterDisplay-Bold.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/site.css">
{ldtxt}
</head>
<body>
<header class="top" id="top"><div class="wrap">
<a class="logo" href="{home}" aria-label="Sabi Stays"><img src="/assets/img/logo-horizontal_cor.svg" alt="Sabi Stays" width="135" height="34"></a>
<nav aria-label="{t["nav"]}"><div class="langs" role="group" aria-label="Idioma / Language">{LANGS}</div>
<a class="btn small" href="{home}#proprietarios">{t["cta"]}</a></nav></div></header>
<main class="texto artigo">
<h1>{h1}</h1>
<p class="lead">{lead}</p>
{body}
<aside class="cta-caixa">
<h2>{t["ctabox_h"]}</h2>
<p>{t["ctabox_p"]}</p>
<p><a class="btn" href="{home}#proprietarios">{t["ctabox_btn"]}</a> <a class="btn ghost" href="{home}#simulacao">{t["ctabox_sim"]}</a></p>
</aside>
{faq_html}
<p class="nota">{t["aviso"]}</p>
</main>
<footer>
  <div class="wrap">
    <div>
      <img src="/assets/img/logo-horizontal_negativo.svg" alt="Sabi Stays" width="143" height="36">
      <p>{t["foot"]}<br><span class="tag">#SabiNoSal</span></p>
    </div>
    <div>
      <p><a href="mailto:info@sabi-stays.com">info@sabi-stays.com</a><br>
      <a href="/privacidade.html">{t["priv"]}</a></p>
      <p>{LINKS[lang]}</p>
      <p>© 2026 Sabi Stays · {t["pre"]}</p>
    </div>
  </div>
</footer>
</body>
</html>
'''
    out = os.path.join(ROOT, path.lstrip("/"))
    os.makedirs(os.path.dirname(out), exist_ok=True)
    open(out, "w").write(html)

P_GEST, P_GUIA = "/gestao-alojamento-ilha-do-sal.html", "/guia-arrendar-casa-ilha-do-sal.html"
E_GEST, E_GUIA = "/en/holiday-rental-management-sal.html", "/en/guide-renting-out-your-home-in-sal.html"
I_GEST, I_GUIA = "/it/gestione-affitti-brevi-sal.html", "/it/guida-affittare-casa-sal.html"
CAMINHOS = {
 "gestao": {"pt": P_GEST, "en": E_GEST, "it": I_GEST},
 "guia": {"pt": P_GUIA, "en": E_GUIA, "it": I_GUIA},
}
LINKS = {
 "pt": f'<a href="/">Início</a> · <a href="{P_GEST}">Gestão de alojamento no Sal</a> · <a href="{P_GUIA}">Guia para proprietários</a>',
 "en": f'<a href="/en/">Home</a> · <a href="{E_GEST}">Holiday rental management on Sal</a> · <a href="{E_GUIA}">Owner\'s guide</a>',
 "it": f'<a href="/it/">Home</a> · <a href="{I_GEST}">Gestione affitti brevi a Sal</a> · <a href="{I_GUIA}">Guida per proprietari</a>',
}
exec(open(os.path.join(os.path.dirname(__file__), "textos.py")).read())

# ---------- sitemap.xml (todas as páginas, com as alternativas de língua) ----------
HOJE = "2026-12-21"
grupos = [({"pt": "/", "en": "/en/", "it": "/it/"}, "weekly", "1.0")] + [(CAMINHOS[k], "monthly", pr) for k, pr in (("gestao", "0.8"), ("guia", "0.7"))]
linhas = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">']
for alts, freq, prio in grupos:
    links = "".join(f'<xhtml:link rel="alternate" hreflang="{l}" href="{BASE}{p}"/>' for l, p in alts.items())
    for p in alts.values():
        linhas.append(f'  <url><loc>{BASE}{p}</loc><lastmod>{HOJE}</lastmod><changefreq>{freq}</changefreq><priority>{prio}</priority>\n    {links}</url>')
linhas.append(f'  <url><loc>{BASE}/privacidade.html</loc><lastmod>{HOJE}</lastmod><changefreq>yearly</changefreq><priority>0.2</priority></url>')
linhas.append('</urlset>')
open(os.path.join(ROOT, "sitemap.xml"), "w").write("\n".join(linhas) + "\n")
