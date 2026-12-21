# Chat Sabi Stays

Chat privado dos sócios da Sabi Stays, com convidados quando é preciso e o Claude como assistente.
Funciona no navegador do telemóvel ou do computador e pode instalar-se como app no ecrã inicial.

## Como funciona

- **Sócios** (Marco, Lisa, Fernando): cada um recebe um link pessoal. Abre-o uma vez e fica com sessão iniciada nesse dispositivo. Não há palavras-passe.
- **Convidados** (advogado, contabilista, fornecedor, proprietário): qualquer sócio cria um link no botão de membros, com prazo (7, 30, 90 dias ou sem prazo). O convidado só vê as mensagens a partir do momento em que entra. O acesso pode ser retirado a qualquer momento.
- **Claude**: lê a conversa, mas só responde quando alguém escreve **@claude** (ou toca no botão @claude). Tem em conta as últimas 120 mensagens e as notas em "O que o Claude sabe", que os sócios editam no painel de membros. Pode pesquisar na web quando a pergunta o pede (leis, voos, preços).
- **Ficheiros**: o clipe ao lado da caixa de texto envia fotos, vídeos, PDFs, zips e outros ficheiros (até 50 MB cada, 3 GB no total; ajustável no `/etc/sabi-chat.env`). Quando alguém chama o @claude, ele vê os últimos 4 anexos da conversa:
  - fotos (versão reduzida gerada no telemóvel);
  - vídeos através de 6 imagens tiradas ao longo do vídeo (o Claude não ouve o som);
  - PDFs até 25 MB;
  - ficheiros de texto e CSV;
  - zips até 50 MB: lista o conteúdo e lê os textos, até 8 fotos e 3 PDFs lá de dentro.
  Outros formatos (Word, Excel) ficam guardados e partilhados, mas o Claude ainda não os lê: exportem para PDF ou CSV.
- **Arquivo por temas** (só sócios, ícone de caixa no topo): a cada 25 mensagens novas, ou 10 minutos depois de a conversa parar, o Claude arquiva sozinho as mensagens por tema (Legal, Finanças, Proprietários, Marketing, Operações, Fornecedores, Sócios e empresa, Site e ferramentas, Geral; podem criar mais). Para cada tema guarda um resumo atualizado e os dados importantes: decisões, números, contactos, tarefas e ideias. Há pesquisa, e cada tema pode ser descarregado em Markdown.
- **Conselheiro**: o Claude não se limita a responder. Dá opinião e recomendações, aponta riscos e contradições com decisões anteriores e lembra prazos. Quando arquiva a conversa, pode ainda publicar um **alerta 💡** se detetar algo importante que ninguém disse (no máximo 3 por dia, só visível para os sócios; `CONSELHEIRO_ALERTAS_DIA=0` desliga).
- **Memória que evolui**: o arquivo também mantém uma "Memória do Claude" com os factos e decisões principais. Essa memória e os resumos entram em todas as respostas do Claude, por isso ele lembra-se do que foi decidido semanas antes, mesmo fora das últimas 120 mensagens. Se algo mudar na conversa (ex.: a comissão passa a 18%), a memória é corrigida no arquivo seguinte.
- As mensagens, ficheiros e arquivo ficam guardados no vosso servidor (`/var/lib/sabi-chat`). Para fazer cópia de segurança, basta copiar essa pasta.

## Custos

- Servidor: o VPS Hetzner que já têm (o chat é leve e cabe ao lado do site).
- Claude: pago por uso na API da Anthropic. Cada resposta custa em média 5 a 10 cêntimos (mais se pesquisar na web ou analisar PDFs e fotos). O arquivo automático custa cerca de 1 a 3 cêntimos por cada lote de 25 mensagens. Com uso normal entre sócios, contem com 10 a 25 € por mês.
- Há dois travões: o limite mensal do chat (`CLAUDE_LIMITE_MENSAL_USD`, 25 USD por omissão; o gasto aparece no painel de membros) e o limite de gasto que se define na própria consola da Anthropic.

## Instalar no servidor (uma vez, cerca de 20 minutos)

1. **Chave da API**: em https://console.anthropic.com criar conta, adicionar um cartão em *Billing*, definir um limite mensal em *Limits* e criar uma chave em *API keys*. A chave começa por `sk-ant-`. Não a partilhem no chat nem por email.
2. **DNS**: onde compraram `sabistays-sal.com`, criar um registo **A** com o nome `chat` a apontar para o IP do VPS Hetzner (está no painel da Hetzner).
3. **Servidor**: entrar por SSH (`ssh root@<IP do servidor>`) e correr:
   ```bash
   curl -fsSL https://raw.githubusercontent.com/mmsilva777/sabistays/main/chat-app/deploy/instalar.sh | bash
   ```
   O script instala o Node.js e o Caddy (HTTPS automático), descarrega o código, cria o serviço e liga o endereço `chat.sabistays-sal.com`.
4. **Colar a chave**: `nano /etc/sabi-chat.env`, preencher `ANTHROPIC_API_KEY=`, guardar e `systemctl restart sabi-chat`.
5. **Criar os sócios**:
   ```bash
   sabi-chat novo-socio "Marco"
   sabi-chat novo-socio "Lisa"
   sabi-chat novo-socio "Fernando"
   ```
   Cada comando mostra um link. Enviem cada link só à pessoa respetiva.

Se o servidor já tiver um Caddyfile com o site, o script acrescenta só o bloco do chat (ver `deploy/Caddyfile.exemplo`).

### Quando as portas 80/443 já são de um Caddy em Docker (caso do VPS da Sabi Stays)

No VPS atual, o projeto guesttv (em `/opt/guesttv`, Docker Compose) já tem um Caddy em Docker com as portas da web. Nesse caso:

1. Desligar o Caddy do sistema: `systemctl disable --now caddy`.
2. Pôr o chat a ouvir no gateway da rede Docker do guesttv (`docker network inspect guesttv_internal` mostra o Gateway, ex. 172.18.0.1): em `/etc/sabi-chat.env`, `HOST=172.18.0.1`, e `systemctl restart sabi-chat`.
3. Acrescentar ao `/opt/guesttv/Caddyfile` o bloco de `deploy/Caddyfile.exemplo`, com `reverse_proxy 172.18.0.1:8787`.
4. Com o ufw ativo, deixar a rede Docker chegar ao chat: `ufw allow in on br-<id da rede> to 172.18.0.1 port 8787 proto tcp`.
5. Recarregar: `docker exec -w /etc/caddy guesttv-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile`.

## Gestão no dia a dia

| Para quê | Comando no servidor |
| --- | --- |
| Ver membros (e quem já entrou) | `sabi-chat lista` |
| Convidar alguém de fora com canal próprio (ex.: o contabilista) | `sabi-chat novo-convidado "José" 0 --canal jose` |
| Ver os canais | `sabi-chat canais` |
| Testar as notificações de alguém | `sabi-chat testar-notificacao Marco` (ou no chat: botão de membros → "Enviar notificação de teste") |
| Link novo para alguém que mudou de telemóvel | `sabi-chat novo-link <id>` |
| Retirar ou devolver o acesso | `sabi-chat desativar <id>` / `sabi-chat ativar <id>` |
| Atualizar o chat para a versão mais recente | `cd /opt/sabistays && git pull && bash chat-app/deploy/atualizar.sh` |
| Ver as atualizações automáticas | `journalctl -u sabi-chat-update -n 30 --no-pager` |
| Desligar a atualização automática | `systemctl disable --now sabi-chat-update.timer` |
| Ver erros | `journalctl -u sabi-chat -n 50` |

**Atualização automática:** depois de correr o `atualizar.sh` uma vez, o servidor procura código novo no ramo `main` do GitHub de 10 em 10 minutos e atualiza-se sozinho (`deploy/auto-atualizar.sh`, `sabi-chat-update.timer`).

Os convidados também se gerem diretamente no chat (botão de membros, no canto superior direito).

## Canais com pessoas de fora

Cada pessoa de fora (contabilista, advogado, fornecedor) tem por defeito um canal privado com os sócios:

- Só vê o seu canal: não vê o canal dos sócios, as Pastas, o arquivo, os resumos nem a memória. Na lista de membros só aparecem os sócios.
- **O convidado não sabe que o Claude existe.** O Claude nunca escreve nesse canal (um `@claude` lá não faz nada) e não aparece na lista de membros nem na ajuda do convidado.
- O Claude lê o canal em silêncio: o que lá se diz entra no arquivo e na memória dos sócios, marcado com o nome do canal, e o Claude recebe as mensagens recentes desses canais quando é chamado no canal dos sócios. Para perguntar algo sobre a conversa com o José, chama o Claude no canal dos sócios. Nada passa no sentido contrário.
- Os sócios veem todos os canais nas Pastas (no telemóvel, botão ☰), com um contador de mensagens novas.

Criar: no chat, botão de membros → Convidar alguém → "Canal próprio"; ou no servidor `sabi-chat novo-convidado "José" 0 --canal jose` (0 = sem prazo).

## Instalar como app (telemóvel e PC)

O chat é uma app web instalável: fica com o ícone da Sabi Stays, abre numa janela própria e mostra notificações. Não passa pelas lojas de apps.

- **Android:** abrir o link pessoal no Chrome, menu ⋮ → **Instalar app**.
- **iPhone/iPad (iOS 16.4 ou mais recente):** abrir o link pessoal no **Safari**, Partilhar → **Adicionar ao ecrã principal**. Ao abrir a app pela primeira vez, colar o link pessoal no ecrã de entrada (no iPhone a app não partilha a sessão do Safari).
- **Windows/Mac:** abrir o link no Chrome ou no Edge e clicar no ícone de instalar na barra de endereço. Fica no menu Iniciar e na barra de tarefas.
- **Firefox e outros browsers:** o ecrã de boas-vindas deteta o browser. No Android (Firefox, Samsung Internet) mostra os passos do menu. No Windows, o Firefox não instala apps web, por isso há um botão que abre o link no Microsoft Edge (vem com o Windows) para instalar, ou um atalho para o ambiente de trabalho (`/atalho.url`). No Mac: Safari → Ficheiro → Adicionar à Dock, ou atalho `/atalho.webloc`. No Linux: atalho `/atalho.desktop`.
- **Notificações:** o ecrã de boas-vindas tem o botão "Ativar notificações" e, se a pessoa não carregar, a permissão é pedida ao continuar. Na app instalada, o aviso para ativar fica visível até estarem ativas.

Depois, no botão de membros → **App e notificações** → **Ativar notificações**. Cada pessoa recebe um aviso das mensagens novas quando não tem o chat aberto, e um aviso que fica no ecrã quando alguém escreve `@nome` ou `@todos`.

As chaves das notificações (VAPID) são criadas sozinhas no primeiro arranque, em `vapid.json` na pasta de dados. Não é preciso configurar nada. Um link novo (`novo-link`) ou um acesso retirado (`desativar`) desliga também as notificações dos aparelhos antigos dessa pessoa.

## Experimentar no computador

```bash
cd chat-app
npm install
node admin.mjs novo-socio "Marco"      # mostra o link
ANTHROPIC_API_KEY=sk-ant-... node server.mjs
```
Abrir o link mostrado (http://localhost:8787/entrar#...).

## Ficheiros

- `server.mjs`: servidor (Node, sem frameworks). Mensagens em tempo real por Server-Sent Events.
- `lib/claude.mjs`: ligação ao Claude (modelo `claude-opus-5-5`, contexto do negócio em cache, pesquisa web, limite de gasto).
- `lib/store.mjs`: membros e mensagens em ficheiros na pasta de dados.
- `lib/arquivo.mjs`: arquivo automático por temas e memória do Claude.
- `lib/ficheiros.mjs`: envio de ficheiros, pré-visualizações e preparação dos anexos (fotos, vídeos, PDFs, zips) para o Claude.
- `admin.mjs`: comandos de gestão de membros.
- `contexto-exemplo.md`: notas iniciais do Claude; no servidor passam para `data/contexto.md` e editam-se no chat.
- `public/`: a app (HTML, CSS, JS).
- `deploy/`: instalação no servidor (script, serviço systemd, Caddy, exemplo de configuração).

## Brainstorm (só sócios)

Nas Pastas, secção **Brainstorm**, qualquer sócio abre uma sessão com tema, objetivo e prazo (1 hora, fim do dia, 3 dias, 1 semana ou sem prazo). Os outros sócios recebem uma notificação.

- Cada sócio junta ideias (post-its), vota 👍 e comenta. Tudo aparece em tempo real.
- **✨ Ideias do Claude** junta 3 a 5 ideias novas; **🗂 Agrupar** organiza as ideias por afinidade.
- **✅ Fechar e resumir** (ou o fim do prazo) faz o Claude resumir com destaques, decisões e próximas ações. O resumo é publicado no canal dos sócios e entra no arquivo e na memória.
- Os convidados nunca veem os brainstorms. Os dados ficam em `brainstorm.json`, na pasta de dados.

## Despesas da empresa (só sócios)

Nas Pastas, em **Contas → Despesas**, cada sócio aponta o que pagou: valor (EUR ou CVE, com o câmbio fixo de 110,265), data, descrição, categoria, quem pagou (um sócio ou a conta da empresa) e, se quiser, a foto ou o PDF do recibo.

- Totais por mês, por categoria e por sócio. Os valores em CVE são convertidos para euros.
- Saldos: todos os sócios suportam partes iguais do que foi pago pelos sócios. A app sugere os acertos ("Lisa paga X € ao Marco") e o botão **Já foi pago** regista-os.
- **Recorrentes:** no campo "Repetir" escolhe todos os meses, a cada 3 ou 6 meses ou todos os anos, com data de fim opcional. O servidor lança-as sozinho em cada data (verifica de hora a hora). Se a primeira data for no passado, lança também os meses em falta. O botão ⏹ para a repetição, e as despesas já lançadas ficam.
- **Exportar para Excel** descarrega um CSV com todos os movimentos.
- No chat: "@claude aponta 35 € de gasolina, paguei eu" e o Claude regista a despesa.
- Os convidados não veem nada disto. Os dados ficam em `despesas.json`, na pasta de dados; os recibos ficam com os outros ficheiros.

## Entrar com utilizador e palavra-passe

Além do link pessoal, cada pessoa pode definir um utilizador e uma palavra-passe no chat (botão de membros → **Entrar noutros aparelhos**). Depois entra em qualquer aparelho no endereço do chat, sem o link.

- As palavras-passe ficam guardadas com scrypt e sal; o servidor não as conhece.
- Máximo de 8 tentativas por utilizador e 20 por IP a cada 15 minutos.
- No servidor: `sabi-chat nova-senha <nome|id> [utilizador]` cria uma palavra-passe aleatória (útil para quem perdeu o link).
- Um **Novo link** termina também as sessões abertas com palavra-passe e apaga a palavra-passe dessa pessoa, por segurança.


## Site no mesmo servidor

O servidor do chat também serve o site (pasta raiz do repositório) quando o pedido chega por `sabistays-sal.com`, `sabi-stays.com` (com ou sem `www`, e `.pt`/`.cv`). O site atualiza-se sozinho com o resto (auto-atualização a cada 10 minutos). O domínio principal é `sabi-stays.com`: os outros (`www`, `sabistays-sal.com`, `.pt`, `.cv`) redirecionam para lá. Muda-se com `SITE_PRINCIPAL=` no `/etc/sabi-chat.env` (vazio = sem redirecionar).

- **Inscrições** dos formulários: guardadas em `/var/lib/sabi-chat/inscricoes.jsonl`. Cada uma aparece no canal dos sócios. A lista completa descarrega-se (só sócios, com sessão iniciada) em `https://chat.sabistays-sal.com/api/inscricoes.csv`.
- **Reservas**: ver `RESERVAS-HOSTAWAY.md` na raiz.

Para ligar os domínios (uma vez):
1. No servidor, como root: `bash /opt/sabistays/chat-app/deploy/ligar-site.sh` (acrescenta o bloco ao Caddyfile do guesttv, com cópia, valida e recarrega).
2. No DNS de `sabistays-sal.com` (Squarespace → Domains → DNS): apagar os registos A da Squarespace em `@` e o `www`, e criar `A @ → IP do VPS` e `A www → IP do VPS` (ou `CNAME www → sabistays-sal.com`). Não mexer no registo `chat`.
3. No DNS de `sabi-stays.com` (Nominus): `A @` e `A www` para o IP do VPS. Não mexer nos registos MX/TXT do email.

## Visitas do site (sem cookies)

O servidor conta as páginas do site vistas por pessoas (os robôs de pesquisa não contam) em `visitas.jsonl`, na pasta de dados: data, página, de onde veio (Google, Facebook, `utm_source` da campanha…), telemóvel ou computador e a língua do navegador. Não guarda IPs nem usa cookies; para contar visitantes diferentes num dia usa um código que muda todos os dias.

- Todos os dias por volta das 9h (Lisboa) aparece no canal dos sócios o resumo do dia anterior e dos últimos 7 dias. `VISITAS_RESUMO=0` no `/etc/sabi-chat.env` desliga.
- Sócios: `/api/visitas?dias=30` (resumo) e `/api/visitas.csv` (todas as visitas, para o Excel).

## Entrada única a partir do portal (Sabi Stays Ops)

O portal pode abrir o chat dentro da sua página, já com sessão iniciada, sem pedir outro login.

1. Gerar um segredo (`openssl rand -hex 32`) e pô-lo nos dois lados: no chat, `PORTAL_SSO_SECRET=` e `PORTAL_ORIGEM=https://portal.sabi-stays.com` em `/etc/sabi-chat.env`; no portal, `CHAT_SSO_SECRET=` (o mesmo valor) e `CHAT_URL=` com o endereço do chat. Depois, `systemctl restart sabi-chat`.
2. Ligar cada pessoa à sua conta do portal: `sabi-chat ligar-portal "Marco" email@usado-no-portal`.
3. O portal gera um bilhete `v1.<payload>.<assinatura>` (ver `lib/sso.mjs`), válido no máximo 2 minutos e só uma vez, e abre `<chat>/sso?t=<bilhete>` num iframe.

O portal e o chat têm de estar no mesmo domínio (ex.: `portal.sabi-stays.com` e `chat.sabi-stays.com`), senão o navegador não guarda a sessão dentro do iframe. Sem `PORTAL_SSO_SECRET`, nada disto fica ativo e o chat não pode ser mostrado dentro de outras páginas.
