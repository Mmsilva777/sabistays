# Sabi Stays branding for Sabistay Ops

Assets for the Ops app (`/opt/sabistay-ops`, `apps/frontend/public/`), taken from the official brand kit.

- `sabistays-logo.svg` / `sabistays-logo.png`: vertical colour logo for the login page.
- `icon-192.png`, `icon-512.png`: PWA icons (sun + sea app icon).
- `favicon.ico` (16 a 256 px), `favicon-32.png`, `apple-touch-icon.png` (180 px): ícone do separador do browser (sol e mar), o mesmo do site sabi-stays.com.

## Ícone do separador do portal

O portal ainda mostrava o ícone herdado do SmartSil. Para trocar no servidor (só com autorização escrita do Marco; fazer cópia dos ficheiros antigos antes):

1. Procurar todos os ícones do frontend: `find apps/frontend -path '*/node_modules' -prune -o \( -iname 'favicon*' -o -iname 'icon.*' -o -iname 'apple-icon*' -o -iname 'apple-touch-icon*' \) -print`, e também `grep -rn "icons\|favicon" apps/frontend/src apps/frontend/app 2>/dev/null` (metadata do Next.js e manifest).
2. Substituir `favicon.ico` (em `public/` e, se existir, em `app/`, que no Next.js tem prioridade), `apple-touch-icon` e os PNG do manifest pelos ficheiros desta pasta.
3. Reconstruir e reiniciar só o contentor `sabistay-frontend`, e confirmar que `https://portal.sabi-stays.com/favicon.ico` devolve o sol e mar.
