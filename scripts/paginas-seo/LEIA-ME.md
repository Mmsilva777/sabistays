# Páginas para o Google (proprietários)

As 4 páginas `gestao-alojamento-ilha-do-sal.html`, `guia-arrendar-casa-ilha-do-sal.html`,
`en/holiday-rental-management-sal.html` e `en/guide-renting-out-your-home-in-sal.html`
são geradas a partir de `textos.py` (conteúdo) e `paginas.py` (modelo da página).

Para mudar um texto: edita `textos.py` e corre, na raiz do repositório:

    python3 scripts/paginas-seo/paginas.py .

Páginas novas: acrescenta-as também a `SITE_PAGINAS` em `chat-app/server.mjs` e ao `sitemap.xml`.
