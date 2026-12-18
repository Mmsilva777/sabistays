# Reservas diretas no site com o Hostaway

O site mostra as casas, as datas livres e o preço final, vindos do Hostaway. O hóspede escolhe as datas no nosso site e carrega em **Reservar e pagar**: segue para o checkout do Hostaway (Booking Website), onde paga e recebe a confirmação. Cada reserva nova ou cancelada (Airbnb, Booking ou site) aparece no chat dos sócios, com notificação no telemóvel.

Enquanto o Hostaway não estiver ligado, nada muda no site: continua a lista de espera dos viajantes. A secção **Reservar** aparece sozinha quando houver pelo menos uma casa ativa no Hostaway.

## Como funciona por dentro

- O site (`assets/reservas.js`) pergunta ao servidor da Sabi Stays (`chat.sabistays-sal.com/publico/...`) pelas casas, o calendário e o preço.
- O servidor (`chat-app/lib/hostaway.mjs`) fala com a API do Hostaway. A chave da API fica só no servidor, nunca no site.
- Casas guardadas em cache 10 minutos, calendário 5 minutos. O preço é sempre pedido na hora.
- O pagamento, os emails ao hóspede, a sincronização com Airbnb/Booking e os preços dinâmicos ficam todos no Hostaway.

## O que o Marco tem de fazer (uma vez)

### 1. Conta Hostaway

1. Pedir a demonstração e o preço em https://www.hostaway.com (o preço é por casa e negociado). Perguntar: preço com 1 a 5 casas, se o **Booking Website** está incluído e se aceitam empresa em Cabo Verde ou Portugal para receber pagamentos.
2. Criar as casas no Hostaway (fotos, descrição em PT e EN, preços, estadia mínima) e ligar o Airbnb e o Booking.com.
3. Ligar o processador de pagamentos no Hostaway (normalmente Stripe). Atenção: a Stripe não abre contas de empresas de Cabo Verde; com empresa em Portugal funciona.

### 2. Booking Website (checkout)

1. No Hostaway: **Booking Website** (ou Booking Engine) → criar o site e publicar as casas.
2. Ligar um subdomínio nosso, por exemplo `reservar.sabi-stays.com`: o Hostaway mostra o registo DNS a criar (normalmente um CNAME). Esse registo cria-se no sítio onde está o DNS do domínio.
3. Abrir uma casa nesse site, escolher datas e copiar o endereço da página. Serve para confirmar o formato do link (ver passo 3).

### 3. Ligar o servidor

No VPS, editar `/etc/sabi-chat.env` (`nano /etc/sabi-chat.env`) e acrescentar:

```
HOSTAWAY_CONTA=<Account ID>
HOSTAWAY_CHAVE=<API key>
HOSTAWAY_RESERVA_URL=https://reservar.sabi-stays.com/listings/{id}?start={entrada}&end={saida}&numberOfGuests={hospedes}
HOSTAWAY_WEBHOOK_SENHA=<uma palavra-passe longa à escolha>
```

- **Account ID** e **API key**: Hostaway → **Settings → Hostaway API → Create** (a chave só aparece uma vez).
- **HOSTAWAY_RESERVA_URL**: o link de uma casa do Booking Website, com `{id}` no lugar do número da casa e `{entrada}`, `{saida}`, `{hospedes}` no lugar das datas e das pessoas. Se o link do passo 2.3 tiver outro formato, usar esse formato; se não houver link com datas, basta `https://reservar.sabi-stays.com/listings/{id}`.

Depois: `systemctl restart sabi-chat`. No registo (`journalctl -u sabi-chat -n 5`) deve aparecer "Hostaway ligado".

### 4. Avisos de reservas no chat

Hostaway → **Settings → Webhooks** (Unified webhooks) → novo webhook:

- URL: `https://chat.sabistays-sal.com/publico/hostaway/webhook`
- Login: `sabi`
- Password: a mesma de `HOSTAWAY_WEBHOOK_SENHA`

Cada reserva nova aparece no canal dos sócios como "🏠 Nova reserva (Airbnb): …", e cada cancelamento como "🚫 Reserva cancelada …".

### 5. Testar

1. Abrir https://sabistays-sal.com, ir a **Reservar**, escolher uma casa e datas: deve aparecer o preço e o botão **Reservar e pagar**.
2. O botão deve abrir o checkout do Hostaway já com as datas.
3. Fazer uma reserva de teste (e cancelá-la) para ver os avisos no chat.

## Outros domínios

O servidor aceita pedidos de `sabistays-sal.com`, `sabi-stays.com`, `sabi-stays.pt` e `sabi-stays.cv` (com e sem `www`). Para outro domínio, acrescentar `SITE_ORIGENS=https://...` (separados por vírgulas) ao `/etc/sabi-chat.env`.
