// Gestão dos membros a partir do servidor.
//   node admin.mjs novo-socio "Marco"      cria um sócio e mostra o link pessoal
//   node admin.mjs novo-convidado "Ana" 30 cria um convidado no canal dos sócios, com acesso por 30 dias (0 = sem prazo)
//   node admin.mjs novo-convidado "José" 0 --canal jose
//                                          cria um convidado com canal privado só dele e dos sócios
//   node admin.mjs canais                  mostra os canais
//   node admin.mjs lista                   mostra todos os membros
//   node admin.mjs novo-link <id>          gera um link novo (o antigo deixa de funcionar)
//   node admin.mjs nova-senha <nome|id> [utilizador]
//                                          cria uma palavra-passe aleatória para entrar sem o link
//   node admin.mjs ligar-portal <nome|id> <email>
//                                          liga o membro à conta dele no portal Sabi Stays Ops (entrada única); sem email desliga
//   node admin.mjs desativar <id>          retira o acesso
//   node admin.mjs ativar <id>             devolve o acesso
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import { Store, normalizarUtilizador } from "./lib/store.mjs";
import { Push } from "./lib/push.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const dados = process.env.DADOS || path.join(here, "data");
const store = new Store(dados);
// Um link novo ou um acesso retirado também desliga as notificações dos aparelhos antigos.
const desligarNotificacoes = (id) => new Push(dados).cancelar(id);
const base = (process.env.URL_PUBLICO || `http://localhost:${process.env.PORT || 8787}`).replace(/\/$/, "");
const link = (token) => `${base}/entrar#${token}`;

const args = process.argv.slice(2);
const iCanal = args.indexOf("--canal");
const canalArg = iCanal >= 0 ? args.splice(iCanal, 2)[1] : null;
const [cmd, a, b] = args;
try {
  switch (cmd) {
    case "novo-socio": {
      const { member, token } = store.addMember({ name: a, role: "socio" });
      console.log(`Sócio ${member.name} criado (id ${member.id}).\nLink pessoal (enviar só a esta pessoa; ao abri-lo, o chat guia a instalação da app):\n${link(token)}`);
      break;
    }
    case "novo-convidado": {
      const days = Number(b) || 0;
      const expiresAt = days ? new Date(Date.now() + days * 86_400_000).toISOString() : null;
      const canal = canalArg ? store.addCanal({ id: canalArg, nome: a }) : null;
      const { member, token } = store.addMember({ name: a, role: "convidado", expiresAt, canal: canal?.id || null });
      console.log(`Convidado ${member.name} criado (id ${member.id})${canal ? `, com canal próprio "${canal.nome}" (${canal.id})` : ", no canal dos sócios"}.\nLink (enviar só a esta pessoa; ao abri-lo, o chat guia a instalação da app):\n${link(token)}`);
      if (canal) console.log(`As notas do Claude para este canal editam-se no chat (botão de membros, com o canal ${canal.nome} aberto).`);
      break;
    }
    case "testar-notificacao": {
      const alvo = store.members.find((m) => m.id === a || m.name.toLowerCase() === String(a || "").toLowerCase());
      if (!alvo) throw new Error("membro não encontrado (usa o nome ou o id de 'lista')");
      const push = new Push(dados);
      const n = push.contar(alvo.id);
      if (!n) { console.log(`${alvo.name} ainda não ativou as notificações em nenhum aparelho.`); break; }
      const r = await push.testar(alvo.id, alvo.name.split(/\s+/)[0]);
      console.log(`Notificação de teste para ${alvo.name}: ${r.enviadas} de ${n} aparelho(s) OK${r.falhadas ? `, ${r.falhadas} falharam (${r.erros.join(", ")})` : ""}.`);
      break;
    }
    case "canais":
      for (const c of store.canais) console.log(`${c.id.padEnd(20)}  ${c.nome}`);
      break;
    case "lista":
      for (const m of store.members) {
        const entrou = m.firstLoginAt ? `entrou ${m.firstLoginAt.slice(0, 10)}` : "ainda não entrou";
        console.log(`${m.id}  ${m.role.padEnd(9)}  ${m.active ? "ativo   " : "inativo "}  ${m.name}${m.canal ? `  [canal ${m.canal}]` : ""}${m.portal ? `  [portal ${m.portal}]` : ""}${m.expiresAt ? `  (até ${m.expiresAt.slice(0, 10)})` : ""}  · ${entrou}`);
      }
      if (!store.members.length) console.log("Ainda não há membros.");
      break;
    case "novo-link": {
      const { member, token } = store.resetToken(a);
      desligarNotificacoes(member.id);
      console.log(`Novo link para ${member.name} (o antigo deixou de funcionar; ao abri-lo, o chat guia a instalação da app):\n${link(token)}`);
      break;
    }
    case "nova-senha": {
      const alvo = store.members.find((m) => m.id === a || m.name.toLowerCase() === String(a || "").toLowerCase());
      if (!alvo) throw new Error("membro não encontrado (usa o nome ou o id de 'lista')");
      const utilizador = b || alvo.utilizador || normalizarUtilizador(alvo.name.split(/\s+/)[0]).replace(/[^a-z0-9._-]/g, "");
      // Fácil de ditar: 3 grupos de 4 letras/números, sem caracteres que se confundem.
      const abc = "abcdefghjkmnpqrstuvwxyz23456789";
      const senha = Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => abc[crypto.randomInt(abc.length)]).join("")).join("-");
      store.definirSenha(alvo.id, { utilizador, senha });
      alvo.sessoes = [];
      store.saveMembers();
      console.log(`${alvo.name} já pode entrar em ${base}/ com:\n  utilizador: ${utilizador}\n  palavra-passe: ${senha}\nEnvia só a essa pessoa. Ela pode mudar a palavra-passe no chat (botão de membros). O link pessoal continua a funcionar.`);
      break;
    }
    case "ligar-portal": {
      const alvo = store.members.find((m) => m.id === a || m.name.toLowerCase() === String(a || "").toLowerCase());
      if (!alvo) throw new Error("membro não encontrado (usa o nome ou o id de 'lista')");
      store.ligarPortal(alvo.id, b || "");
      console.log(b ? `${alvo.name} passa a entrar no chat a partir do portal com a conta ${String(b).toLowerCase()}.` : `${alvo.name} deixou de estar ligado ao portal.`);
      break;
    }
    case "desativar":
    case "ativar": {
      const m = store.setActive(a, cmd === "ativar");
      if (!m.active) desligarNotificacoes(m.id);
      console.log(`${m.name}: ${m.active ? "ativo" : "sem acesso"}.`);
      break;
    }
    default:
      console.log("Comandos: novo-socio <nome> | novo-convidado <nome> [dias] [--canal <id>] | lista | canais | testar-notificacao <nome> | novo-link <id> | nova-senha <nome|id> [utilizador] | ligar-portal <nome|id> <email> | desativar <id> | ativar <id>");
  }
} catch (e) {
  console.error("Erro:", e.message);
  process.exit(1);
}
