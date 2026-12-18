#!/usr/bin/env bash
# Liga o site (sabistays-sal.com e sabi-stays.com) ao servidor do chat, no Caddy em Docker do guesttv.
# Corre uma vez como root:  bash /opt/sabistays/chat-app/deploy/ligar-site.sh
# Faz cópia do Caddyfile, acrescenta o bloco do site (se ainda não existir), valida e recarrega o Caddy.
set -euo pipefail
CADDYFILE=${CADDYFILE:-/opt/guesttv/Caddyfile}
CONTENTOR=${CONTENTOR:-guesttv-caddy-1}
DESTINO=${DESTINO:-172.18.0.1:8787}
DOMINIOS=${DOMINIOS:-"sabistays-sal.com, www.sabistays-sal.com, sabi-stays.com, www.sabi-stays.com"}

[ -f "$CADDYFILE" ] || { echo "Não encontrei $CADDYFILE"; exit 1; }
if grep -q "# site Sabi Stays" "$CADDYFILE"; then
  echo "O bloco do site já está no $CADDYFILE. Nada a fazer."
else
  cp "$CADDYFILE" "$CADDYFILE.antes-do-site"
  cat >> "$CADDYFILE" <<BLOCO

# site Sabi Stays (servido pelo sabi-chat)
$DOMINIOS {
	encode gzip
	reverse_proxy $DESTINO
}
BLOCO
  echo "Bloco acrescentado (cópia em $CADDYFILE.antes-do-site)."
fi

if ! docker exec -w /etc/caddy "$CONTENTOR" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
  echo "O Caddyfile ficou inválido. A repor a cópia."
  [ -f "$CADDYFILE.antes-do-site" ] && cp "$CADDYFILE.antes-do-site" "$CADDYFILE"
  exit 1
fi
docker exec -w /etc/caddy "$CONTENTOR" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
echo "Caddy recarregado. Assim que o DNS apontar para este servidor, o HTTPS é ativado sozinho."
curl -s -o /dev/null -w "Teste local: %{http_code}\n" -H "Host: sabistays-sal.com" "http://$DESTINO/" || true
