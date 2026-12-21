# Páginas para o Google (proprietários)

As páginas para proprietários (PT, EN e IT: gestão de alojamento e guia legal)
são geradas a partir de `textos.py` (conteúdo) e `paginas.py` (modelo da página).

Para mudar um texto: edita `textos.py` e corre, na raiz do repositório:

    python3 scripts/paginas-seo/paginas.py .

O script também refaz o `sitemap.xml`. Páginas novas: acrescenta-as também a `SITE_PAGINAS` em `chat-app/server.mjs`.
