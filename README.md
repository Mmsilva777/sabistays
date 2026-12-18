# Sabi Stays · site de pré-lançamento

Site estático (PT/EN) de sabistays-sal.com e sabi-stays.com: gestão de alojamento de curta duração na Ilha do Sal.
Servido pelo mesmo servidor do chat (`chat-app/`, no VPS), que responde com o site quando o pedido chega por um dos domínios do site. Os formulários (`proprietarios`, `hospedes`) são guardados no servidor (`/var/lib/sabi-chat/inscricoes.jsonl`), cada inscrição aparece no chat dos sócios e a lista completa descarrega-se em `https://chat.sabistays-sal.com/api/inscricoes.csv` (só sócios). Fora dos nossos domínios os formulários funcionam em modo de pré-visualização. Ver `chat-app/LEIA-ME.md` → "Site no mesmo servidor".

## Chat interno

A pasta `chat-app/` tem o chat privado dos sócios (com convidados e o Claude quando chamado com @claude). Corre no VPS, não no GitHub Pages. Ver `chat-app/LEIA-ME.md`.

## Reservas diretas

A secção **Reservar** mostra as casas do Hostaway (datas livres e preço) e leva o hóspede ao checkout do Hostaway para pagar. Aparece sozinha quando o Hostaway estiver ligado ao servidor; até lá fica a lista de espera. Ver `RESERVAS-HOSTAWAY.md`.
