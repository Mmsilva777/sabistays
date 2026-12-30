// Chat interno da Sabi Stays: sócios, convidados e o Claude quando chamado com @claude.
// Sem frameworks: Node puro + a SDK da Anthropic. Mensagens em tempo real por Server-Sent Events.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Store, hashToken, newId } from "./lib/store.mjs";
import Anthropic from "@anthropic-ai/sdk";
import { ClaudeBot, MODEL, estimateCost } from "./lib/claude.mjs";
import { Arquivo, arquivarLote } from "./lib/arquivo.mjs";
import { Ficheiros, MAX_MB, TOTAL_MB } from "./lib/ficheiros.mjs";
import { Push } from "./lib/push.mjs";
import { Despesas, CATEGORIAS, MOEDAS, CVE_POR_EUR, EMPRESA, NOME_RECORRENCIA } from "./lib/despesas.mjs";
import { Brainstorm, claudeBrainstorm, mensagemResumo, resumoSimples } from "./lib/brainstorm.mjs";
import crypto from "node:crypto";
import { Hostaway } from "./lib/hostaway.mjs";
import { Visitas, diaDe, horaEm, textoResumo } from "./lib/visitas.mjs";
import { PortalSso } from "./lib/sso.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "127.0.0.1";
const DATA_DIR = process.env.DADOS || path.join(here, "data");
const CONTEXT_FILE = process.env.CONTEXTO || path.join(DATA_DIR, "contexto.md");
const MONTHLY_LIMIT_USD = Number(process.env.CLAUDE_LIMITE_MENSAL_USD || 25);
const COOKIE = "sabi_chat";
const PUBLIC_DIR = path.join(here, "public");

const store = new Store(DATA_DIR);
// Na primeira arrancada, copiar o contexto de exemplo para a pasta de dados (editável pelos sócios).
if (!fs.existsSync(CONTEXT_FILE)) {
  fs.copyFileSync(path.join(here, "contexto-exemplo.md"), CONTEXT_FILE);
}
const arquivo = new Arquivo(DATA_DIR);
const ficheiros = new Ficheiros(DATA_DIR);
const push = new Push(DATA_DIR);
const brainstorm = new Brainstorm(DATA_DIR);
const despesas = new Despesas(DATA_DIR);
const hostaway = new Hostaway(DATA_DIR);
const sociosAtivos = () => store.members.filter((m) => m.role === "socio" && m.active);
const CANAIS_DIR = path.join(DATA_DIR, "canais");
fs.mkdirSync(CANAIS_DIR, { recursive: true, mode: 0o700 });
// Contexto de um canal com convidado: o Claude lê só isto nesse canal (nunca o contexto nem a memória dos sócios).
function contextoCanalFile(canal) {
  return canal === "socios" ? CONTEXT_FILE : path.join(CANAIS_DIR, `${canal}.md`);
}
function garantirContextoCanal(canal, convidado) {
  const f = contextoCanalFile(canal.id);
  if (canal.id === "socios" || fs.existsSync(f)) return;
  const texto = `Canal privado da Sabi Stays com ${convidado || canal.nome}.

Sabi Stays: empresa em constituição, de gestão de alojamento de curta duração na Ilha do Sal, Cabo Verde.
Sócios: Marco, Lisa e Fernando.

Papel de ${convidado || canal.nome}: (os sócios escrevem aqui, por exemplo: contabilista e consultor em Cabo Verde, trata da constituição da empresa)

Assuntos em curso neste canal: (por exemplo: constituição, CAF, CAE, procurações, licenças)

Este texto é lido pelo Claude só neste canal. Não ponhas aqui números internos (margens, comissões, acordos entre sócios).
`;
  fs.writeFileSync(f, texto, { mode: 0o600 });
}
for (const c of store.canais) garantirContextoCanal(c);
const claude = new ClaudeBot({
  store,
  contextFile: CONTEXT_FILE,
  contextoCanal: (id) => {
    const c = store.getCanal(id);
    if (c) garantirContextoCanal(c);
    return contextoCanalFile(id);
  },
  arquivo,
  ficheiros,
  brainstorm,
  despesas,
  sociosAtivos,
  registarDespesa: (dados, autor) => registarDespesa(dados, autor),
  online: () => new Set([...clients].map((c) => c.member.id)),
});
// Arquivo automático: corre quando há ARQUIVO_LOTE mensagens novas ou ao fim de ARQUIVO_PAUSA_MIN minutos sem conversa.
const ARQUIVO_LOTE = Number(process.env.ARQUIVO_LOTE || 25);
const ARQUIVO_PAUSA_MIN = Number(process.env.ARQUIVO_PAUSA_MIN || 10);

// ---------- utilitários HTTP ----------

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json",
};

const MEDIA_MIME = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp",
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
  ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8",
};

// Entrada única a partir do portal (PORTAL_ORIGEM + PORTAL_SSO_SECRET); ver lib/sso.mjs.
const portalSso = new PortalSso({ segredo: process.env.PORTAL_SSO_SECRET, origem: process.env.PORTAL_ORIGEM });
const PORTAL_PODE_EMBUTIR = portalSso.ativo && /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(portalSso.origem);

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  // Só o portal Sabi Stays pode mostrar o chat dentro da sua página (X-Frame-Options não aceita listas, por isso sai nesse caso).
  ...(PORTAL_PODE_EMBUTIR ? {} : { "X-Frame-Options": "DENY" }),
  "Content-Security-Policy": `default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors ${PORTAL_PODE_EMBUTIR ? `'self' ${portalSso.origem}` : "'none'"}; base-uri 'none'; form-action 'self'`,
};

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== "string" && !Buffer.isBuffer(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": isJson ? "application/json; charset=utf-8" : "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function isHttps(req) {
  return req.headers["x-forwarded-proto"] === "https" || (process.env.URL_PUBLICO || "").startsWith("https://");
}

async function readJson(req, limit = 20_000) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("pedido demasiado grande"), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw Object.assign(new Error("JSON inválido"), { status: 400 });
  }
}

// Pedidos que mudam dados têm de vir da própria página (proteção CSRF).
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return req.headers["sec-fetch-site"] !== "cross-site";
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function currentMember(req) {
  return store.findByToken(parseCookies(req)[COOKIE]);
}

function publicMember(m, full = false) {
  const base = { id: m.id, name: m.name, role: m.role };
  if (m.canal) base.canal = m.canal;
  if (!full) return base;
  return { ...base, active: m.active, createdAt: m.createdAt, expiresAt: m.expiresAt, entrou: m.firstLoginAt || null, vistoEm: m.lastSeenAt || null };
}

function inviteLink(req, token) {
  const base = process.env.URL_PUBLICO || `${isHttps(req) ? "https" : "http"}://${req.headers.host}`;
  return `${base.replace(/\/$/, "")}/entrar#${token}`;
}

// ---------- limites simples ----------

const hits = new Map();
function rateLimited(key, max, windowMs) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  return list.length > max;
}

// ---------- tempo real (SSE) ----------

const clients = new Set(); // { res, member }

function broadcast(event, data, filter = () => true) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) {
    if (!filter(c.member)) continue;
    c.res.write(payload);
  }
}

function podeVer(m, msg) {
  // Convidados: só o seu canal, só depois de entrarem (no canal dos sócios) e nunca os alertas só para sócios.
  return Store.podeVer(m, msg);
}
const nomeCanal = (id) => store.getCanal(id || "socios")?.nome || id;

function broadcastMessage(msg) {
  broadcast("mensagem", msg, (m) => podeVer(m, msg));
  notificar(msg).catch((err) => console.error("notificações:", err.message));
}

// Notificação no telemóvel/PC para quem não tem o chat aberto à frente.
async function notificar(msg) {
  if (msg.kind === "sistema" || !push.subs.length) return;
  const aVer = new Set([...clients].filter((c) => c.visivel).map((c) => c.member.id));
  const corpoBase = (msg.text || "").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
  const corpo = (corpoBase || (msg.anexo ? "📎 " + msg.anexo.nome : "")).slice(0, 180);
  await push.enviar((memberId) => {
    if (memberId === msg.authorId || aVer.has(memberId)) return null;
    const m = store.getMember(memberId);
    if (!m || !m.active || (m.expiresAt && new Date(m.expiresAt) < new Date()) || !podeVer(m, msg)) return null;
    const primeiro = m.name.split(/\s+/)[0];
    const mencao = new RegExp(`(^|[^\\w@])@(${primeiro.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|todos)\\b`, "i").test(msg.text || "");
    return {
      titulo: (mencao ? `${msg.authorName} mencionou-te` : msg.kind === "claude" ? "Claude" : msg.authorName) + (msg.canal && m.role === "socio" ? ` · ${nomeCanal(msg.canal)}` : ""),
      corpo: msg.anexo && corpoBase ? `📎 ${corpo}` : corpo,
      urgente: mencao,
      id: msg.id,
    };
  });
}

function broadcastPresence() {
  const online = [...new Set([...clients].map((c) => c.member.id))];
  broadcast("presenca", { online });
}

setInterval(() => {
  for (const c of clients) c.res.write(": ping\n\n");
  // Desligar quem foi desativado entretanto.
  for (const c of clients) {
    const fresh = store.getMember(c.member.id);
    if (!fresh || !fresh.active || (fresh.expiresAt && new Date(fresh.expiresAt) < new Date())) {
      c.res.end();
      clients.delete(c);
    }
  }
}, 25_000).unref();

// ---------- Claude ----------

let claudeQueue = Promise.resolve();

function handleClaude(trigger, asker) {
  const canal = trigger.canal || "socios";
  const noCanal = (m) => m.role === "socio";
  if (!claude.enabled) {
    const msg = store.addMessage({
      authorId: null,
      authorName: "Sistema",
      kind: "sistema",
      canal,
      text: "O Claude ainda não está ligado: falta configurar a chave da API no servidor (ver LEIA-ME).",
    });
    broadcastMessage(msg);
    return;
  }
  if (store.monthUsage() >= MONTHLY_LIMIT_USD) {
    const msg = store.addMessage({
      authorId: null,
      authorName: "Sistema",
      kind: "sistema",
      canal,
      text: `O Claude atingiu o limite de gasto deste mês (${MONTHLY_LIMIT_USD} USD). Volta no início do próximo mês, ou aumentem o limite no servidor.`,
    });
    broadcastMessage(msg);
    return;
  }
  if (rateLimited(`claude:${asker.id}`, 20, 60 * 60_000)) {
    const msg = store.addMessage({
      authorId: null,
      authorName: "Sistema",
      kind: "sistema",
      canal,
      text: `${asker.name}, chamaste o Claude muitas vezes na última hora. Tenta daqui a pouco.`,
    });
    broadcastMessage(msg);
    return;
  }
  claudeQueue = claudeQueue.then(async () => {
    broadcast("claude", { escrevendo: true, canal }, noCanal);
    try {
      const { text, costUsd } = await claude.reply(trigger, asker);
      store.addUsage(costUsd);
      const msg = store.addMessage({ authorId: "claude", authorName: "Claude", kind: "claude", text, replyTo: trigger.id, canal });
      broadcastMessage(msg);
      agendarArquivo();
    } catch (err) {
      console.error("Erro do Claude:", err?.status, err?.message);
      const msg = store.addMessage({
        authorId: null,
        authorName: "Sistema",
        kind: "sistema",
      canal,
        text: "O Claude não conseguiu responder agora (erro na ligação à API). Tentem outra vez daqui a pouco.",
      });
      broadcastMessage(msg);
    } finally {
      broadcast("claude", { escrevendo: false, canal }, noCanal);
    }
  });
}

// ---------- arquivo automático por temas ----------

let arquivando = false;
let arquivoTimer = null;
const arquivoClient = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;

async function correrArquivo(motivo) {
  if (!arquivoClient || arquivando) return;
  if (store.monthUsage() >= MONTHLY_LIMIT_USD) return;
  arquivando = true;
  try {
    // Em lotes de 80 mensagens, até não haver pendentes.
    for (let volta = 0; volta < 20; volta++) {
      const pendentes = arquivo.pendentes(store.messages);
      if (!pendentes.length) break;
      const lote = pendentes.slice(0, 80);
      const idx = store.messages.findIndex((m) => m.id === lote[0].id);
      const anterior = store.messages.slice(Math.max(0, idx - 10), idx).filter((m) => m.kind !== "sistema");
      const { resultado, usage } = await arquivarLote({ client: arquivoClient, model: MODEL, arquivo, lote, contextoAnterior: anterior, nomeCanal });
      store.addUsage(estimateCost(usage));
      arquivo.aplicar(resultado, lote);
      publicarAlerta(resultado.alerta);
      const temas = Object.fromEntries(lote.map((m) => [m.id, arquivo.temasDe(m.id)]));
      broadcast("arquivo", { temas }, (m) => m.role === "socio");
    }
    console.log(`Arquivo atualizado (${motivo}).`);
  } catch (err) {
    console.error("Erro no arquivo:", err?.status, err?.message);
  } finally {
    arquivando = false;
  }
}

// Alertas proativos do conselheiro (no máximo CONSELHEIRO_ALERTAS_DIA por dia; 0 desliga).
const ALERTAS_DIA = Number(process.env.CONSELHEIRO_ALERTAS_DIA ?? 3);
function publicarAlerta(alerta) {
  if (!alerta?.mostrar || !String(alerta.texto || "").trim() || ALERTAS_DIA <= 0) return;
  const hoje = new Date().toISOString().slice(0, 10);
  const jaHoje = store.messages.filter((m) => m.kind === "claude" && m.soSocios && m.at.startsWith(hoje)).length;
  if (jaHoje >= ALERTAS_DIA) return;
  const msg = store.addMessage({ authorId: "claude", authorName: "Claude", kind: "claude", text: "💡 " + String(alerta.texto).trim(), soSocios: true });
  broadcastMessage(msg);
}

function agendarArquivo() {
  if (!arquivoClient) return;
  clearTimeout(arquivoTimer);
  if (arquivo.pendentes(store.messages).length >= ARQUIVO_LOTE) {
    correrArquivo("lote cheio");
    return;
  }
  arquivoTimer = setTimeout(() => correrArquivo("pausa na conversa"), ARQUIVO_PAUSA_MIN * 60_000);
  arquivoTimer.unref?.();
}

// Ao arrancar, arquivar o que tenha ficado pendente.
setTimeout(() => {
  if (arquivo.pendentes(store.messages).length) correrArquivo("arranque");
}, 15_000).unref();

// ---------- brainstorming (só sócios) ----------

const soSocios = (m) => m.role === "socio";
const brainstormOcupado = new Map(); // sessão -> "ideias" | "agrupar" | "resumo"

function publicarBrainstorm(s) {
  broadcast("brainstorm", { sessao: s, ocupado: brainstormOcupado.get(s.id) || null }, soSocios);
}

function contextoSocios() {
  try { return fs.readFileSync(CONTEXT_FILE, "utf8").trim(); } catch { return ""; }
}

const nomeMembro = (id) => (id === "claude" ? "Claude" : store.getMember(id)?.name || "?");

async function pedirClaudeBrainstorm(s, modo) {
  const { resultado, usage } = await claudeBrainstorm({
    client: arquivoClient,
    model: MODEL,
    modo,
    sessao: s,
    contexto: contextoSocios(),
    memoria: arquivo.memoriaParaClaude({ incluirItens: 30 }),
    nomeDe: nomeMembro,
  });
  store.addUsage(estimateCost(usage));
  return resultado;
}

function claudeDisponivel() {
  return Boolean(arquivoClient) && store.monthUsage() < MONTHLY_LIMIT_USD;
}

/** Corre uma tarefa do Claude num brainstorm, uma de cada vez por sessão. */
function tarefaBrainstorm(s, modo, fn) {
  if (brainstormOcupado.has(s.id)) throw Object.assign(new Error("o Claude já está a trabalhar neste brainstorm"), { status: 409 });
  brainstormOcupado.set(s.id, modo);
  publicarBrainstorm(s);
  return (async () => {
    try {
      await fn();
    } catch (err) {
      console.error(`Erro no brainstorm (${modo}):`, err?.status, err?.message);
      broadcast("brainstorm-erro", { id: s.id, erro: "O Claude não conseguiu responder agora. Tenta outra vez daqui a pouco." }, soSocios);
    } finally {
      brainstormOcupado.delete(s.id);
      const atual = brainstorm.get(s.id);
      if (atual) publicarBrainstorm(atual);
    }
  })();
}

async function fecharBrainstorm(s, quem) {
  let resumo;
  if (claudeDisponivel() && s.ideias.length) {
    resumo = await pedirClaudeBrainstorm(s, "resumo");
  } else {
    resumo = resumoSimples(s);
  }
  if (brainstorm.get(s.id)?.estado !== "aberta") return;
  const fechada = brainstorm.fechar(s.id, { ...resumo, fechadoPor: quem });
  // A mensagem do resumo fica no canal dos sócios: entra no arquivo por temas e na memória do Claude.
  const msg = store.addMessage({
    authorId: resumo.semClaude ? null : "claude",
    authorName: resumo.semClaude ? "Sistema" : "Claude",
    kind: resumo.semClaude ? "sistema" : "claude",
    text: resumo.semClaude ? `Brainstorm «${fechada.tema}» fechado por ${quem} (${fechada.ideias.length} ideias).` : mensagemResumo(fechada),
    brainstorm: fechada.id,
  });
  broadcastMessage(msg);
  agendarArquivo();
}

// Fechar sozinhos os brainstorms cujo prazo acabou.
setInterval(() => {
  for (const s of brainstorm.expiradas()) {
    if (brainstormOcupado.has(s.id)) continue;
    tarefaBrainstorm(s, "resumo", () => fecharBrainstorm(s, "prazo"));
  }
}, 60_000).unref();

async function apiBrainstorm(req, res, url, me) {
  const p = url.pathname;
  const method = req.method;
  if (p === "/api/brainstorm" && method === "GET") {
    return send(res, 200, { sessoes: brainstorm.lista(), claude: Boolean(arquivoClient) });
  }
  if (p === "/api/brainstorm" && method === "POST") {
    if (rateLimited(`bs-novo:${me.id}`, 10, 60 * 60_000)) return send(res, 429, { erro: "demasiados brainstorms numa hora" });
    const { tema, objetivo, prazo } = await readJson(req);
    let s;
    try {
      s = brainstorm.criar({ tema, objetivo, prazo, autor: me });
    } catch (e) {
      return send(res, 400, { erro: e.message });
    }
    publicarBrainstorm(s);
    const prazoTxt = s.prazo ? ` até ${new Date(s.prazo).toLocaleString("pt-PT", { timeZone: "Atlantic/Cape_Verde", dateStyle: "short", timeStyle: "short" })}` : "";
    const sys = store.addMessage({ authorId: null, authorName: "Sistema", kind: "sistema", text: `${me.name} abriu um brainstorm: «${s.tema}»${prazoTxt}. Está nas Pastas, em Brainstorm.`, brainstorm: s.id });
    broadcastMessage(sys);
    // As mensagens do sistema não notificam; este aviso sim (só para os outros sócios).
    if (push.subs.length) {
      const aVer = new Set([...clients].filter((c) => c.visivel).map((c) => c.member.id));
      push.enviar((id) => {
        const m = store.getMember(id);
        if (!m || m.role !== "socio" || !m.active || id === me.id || aVer.has(id)) return null;
        return { titulo: `${me.name} abriu um brainstorm`, corpo: s.tema + (s.objetivo ? ` · ${s.objetivo}` : ""), id: sys.id };
      }).catch(() => {});
    }
    return send(res, 201, { sessao: s });
  }

  const bm = p.match(/^\/api\/brainstorm\/([a-f0-9]{16})(?:\/(ideias|claude|fechar|reabrir)(?:\/([a-f0-9]{16})(?:\/(voto|comentarios))?)?)?$/);
  if (!bm) return send(res, 404, { erro: "não encontrado" });
  const s = brainstorm.get(bm[1]);
  if (!s) return send(res, 404, { erro: "brainstorm não encontrado" });
  const [, , acao, ideiaId, sub] = bm;

  if (!acao && method === "GET") return send(res, 200, { sessao: s, ocupado: brainstormOcupado.get(s.id) || null });
  if (method !== "GET" && rateLimited(`bs:${me.id}`, 120, 60_000)) return send(res, 429, { erro: "devagar, um momento" });

  try {
    if (acao === "ideias" && !ideiaId && method === "POST") {
      const { texto } = await readJson(req);
      publicarBrainstorm(brainstorm.addIdeia(s.id, { texto, autor: me }));
      return send(res, 201, { ok: true });
    }
    if (acao === "ideias" && ideiaId && !sub && method === "DELETE") {
      publicarBrainstorm(brainstorm.apagarIdeia(s.id, ideiaId, me));
      return send(res, 200, { ok: true });
    }
    if (acao === "ideias" && sub === "voto" && method === "POST") {
      publicarBrainstorm(brainstorm.votar(s.id, ideiaId, me.id));
      return send(res, 200, { ok: true });
    }
    if (acao === "ideias" && sub === "comentarios" && method === "POST") {
      const { texto } = await readJson(req);
      publicarBrainstorm(brainstorm.comentar(s.id, ideiaId, { texto, autor: me }));
      return send(res, 201, { ok: true });
    }
    if (acao === "claude" && method === "POST") {
      const { modo } = await readJson(req);
      if (!["ideias", "agrupar"].includes(modo)) return send(res, 400, { erro: "pedido inválido" });
      if (s.estado !== "aberta") return send(res, 409, { erro: "este brainstorm já está fechado" });
      if (!arquivoClient) return send(res, 400, { erro: "o Claude ainda não está ligado (falta a chave da API)" });
      if (!claudeDisponivel()) return send(res, 400, { erro: `o Claude atingiu o limite de gasto deste mês (${MONTHLY_LIMIT_USD} USD)` });
      if (modo === "agrupar" && s.ideias.length < 4) return send(res, 400, { erro: "precisas de pelo menos 4 ideias para agrupar" });
      if (rateLimited(`bs-claude:${me.id}`, 20, 60 * 60_000)) return send(res, 429, { erro: "pediste muitas vezes ao Claude na última hora" });
      tarefaBrainstorm(s, modo, async () => {
        const r = await pedirClaudeBrainstorm(s, modo);
        if (brainstorm.get(s.id)?.estado !== "aberta") return;
        if (modo === "ideias") {
          for (const texto of (r.ideias || []).slice(0, 6)) brainstorm.addIdeia(s.id, { texto, autor: { id: "claude", name: "Claude" } });
        } else {
          brainstorm.aplicarGrupos(s.id, r.grupos);
        }
      });
      return send(res, 202, { ok: true });
    }
    if (acao === "fechar" && method === "POST") {
      if (s.estado !== "aberta") return send(res, 409, { erro: "este brainstorm já está fechado" });
      tarefaBrainstorm(s, "resumo", () => fecharBrainstorm(s, me.name));
      return send(res, 202, { ok: true });
    }
    if (acao === "reabrir" && method === "POST") {
      if (brainstormOcupado.has(s.id)) return send(res, 409, { erro: "espera que o Claude acabe" });
      publicarBrainstorm(brainstorm.reabrir(s.id));
      return send(res, 200, { ok: true });
    }
  } catch (e) {
    return send(res, e.status || 400, { erro: e.message });
  }
  return send(res, 404, { erro: "não encontrado" });
}

// ---------- despesas da empresa (só sócios) ----------

function publicarDespesas() {
  broadcast("despesas", { quando: Date.now() }, (m) => m.role === "socio");
}

function reciboValido(me, id) {
  if (!id) return null;
  const f = ficheiros.get(String(id));
  if (!f || f.autorId !== me.id || f.mensagemId || f.despesaId) throw Object.assign(new Error("recibo inválido"), { status: 400 });
  return f.id;
}

/** Regista uma despesa (usado pela app e pelo Claude quando um sócio lhe pede no chat). */
function registarDespesa(dados, autor, reciboId = null) {
  const d = despesas.criar(dados, { autor, socios: sociosAtivos(), recibo: reciboId });
  if (reciboId) ficheiros.ligarDespesa(reciboId, d.id);
  lancarRecorrentes();
  publicarDespesas();
  return d;
}

// Despesas recorrentes: lançar as que chegaram à data (ao arrancar, de hora a hora e depois de cada alteração).
function lancarRecorrentes() {
  const criadas = despesas.lancarRecorrentes(hojeCaboVerde());
  if (criadas.length) {
    console.log(`Despesas recorrentes lançadas: ${criadas.length}`);
    publicarDespesas();
  }
  return criadas;
}
function hojeCaboVerde() {
  return new Date(Date.now() - 60 * 60_000).toISOString().slice(0, 10); // UTC-1
}
setTimeout(lancarRecorrentes, 5_000).unref();
setInterval(lancarRecorrentes, 60 * 60_000).unref();

async function apiDespesas(req, res, url, me) {
  const p = url.pathname;
  const method = req.method;
  if (p === "/api/despesas" && method === "GET") {
    const mes = /^\d{4}-\d{2}$/.test(url.searchParams.get("mes") || "") ? url.searchParams.get("mes") : null;
    const socios = sociosAtivos();
    return send(res, 200, {
      despesas: despesas.lista,
      resumo: despesas.resumo(socios, { mes }),
      socios: socios.map((s) => ({ id: s.id, nome: s.name })),
      categorias: CATEGORIAS,
      moedas: MOEDAS,
      cambio: CVE_POR_EUR,
      empresa: EMPRESA,
      recorrentes: despesas.recorrentes(),
      nomesRecorrencia: NOME_RECORRENCIA,
    });
  }
  if (p === "/api/despesas.csv" && method === "GET") {
    const nome = (id) => store.getMember(id)?.name || "?";
    return send(res, 200, despesas.csv(nome), {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="sabi-despesas-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    });
  }
  if (method !== "GET" && rateLimited(`desp:${me.id}`, 60, 10 * 60_000)) return send(res, 429, { erro: "demasiados pedidos; espera um pouco" });
  try {
    if (p === "/api/despesas" && method === "POST") {
      const dados = await readJson(req);
      const d = registarDespesa(dados, me, reciboValido(me, dados.recibo));
      return send(res, 201, { despesa: d });
    }
    const dm = p.match(/^\/api\/despesas\/([a-f0-9]{16})$/);
    if (dm && method === "PUT") {
      const dados = await readJson(req);
      const atual = despesas.get(dm[1]);
      if (!atual) return send(res, 404, { erro: "despesa não encontrada" });
      let recibo;
      if (dados.recibo === null) recibo = null;
      else if (dados.recibo && dados.recibo !== atual.recibo) recibo = reciboValido(me, dados.recibo);
      const d = despesas.editar(dm[1], dados, { socios: sociosAtivos(), recibo });
      if (recibo) ficheiros.ligarDespesa(recibo, d.id);
      lancarRecorrentes();
      publicarDespesas();
      return send(res, 200, { despesa: d });
    }
    const pm = p.match(/^\/api\/despesas\/([a-f0-9]{16})\/parar$/);
    if (pm && method === "POST") {
      despesas.pararRecorrencia(pm[1]);
      publicarDespesas();
      return send(res, 200, { ok: true });
    }
    if (dm && method === "DELETE") {
      despesas.apagar(dm[1]);
      publicarDespesas();
      return send(res, 200, { ok: true });
    }
  } catch (e) {
    return send(res, e.status || 400, { erro: e.message });
  }
  return send(res, 404, { erro: "não encontrado" });
}

// ---------- reservas no site (via Hostaway) ----------
// Rotas públicas /publico/... usadas por sabistays-sal.com / sabi-stays.com (sem sessão, com CORS).

const SITE_ORIGENS = (process.env.SITE_ORIGENS || "https://sabistays-sal.com,https://www.sabistays-sal.com,https://sabi-stays.com,https://www.sabi-stays.com,https://sabi-stays.pt,https://www.sabi-stays.pt,https://sabi-stays.cv,https://www.sabi-stays.cv")
  .split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
const ipDe = (req) => req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress;

/** Aviso aos sócios no canal dos sócios + notificação no telemóvel. */
function avisarSocios(texto, titulo, autor = "Reservas") {
  const msg = store.addMessage({ authorId: null, authorName: autor, kind: "sistema", text: texto, soSocios: true, canal: "socios" });
  broadcast("mensagem", msg, (m) => podeVer(m, msg));
  push.enviar((memberId) => {
    const m = store.getMember(memberId);
    return m && m.active && m.role === "socio" ? { titulo, corpo: texto.slice(0, 180), urgente: true, id: msg.id } : null;
  }).catch((err) => console.error("notificações:", err.message));
}

function cors(req) {
  const origin = String(req.headers.origin || "").replace(/\/$/, "");
  if (!origin || !SITE_ORIGENS.includes(origin)) return {};
  return { "Access-Control-Allow-Origin": origin, "Vary": "Origin", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" };
}

async function publico(req, res, url) {
  const p = url.pathname;
  const method = req.method;
  const h = cors(req);
  if (method === "OPTIONS") {
    res.writeHead(204, h);
    return res.end();
  }
  const ok = (status, body, extra = {}) => send(res, status, body, { ...h, ...extra });
  const falhou = (e) => {
    if (!e.status) console.error("reservas:", e.message);
    return ok(e.status || 502, { erro: e.status ? e.message : "o sistema de reservas não respondeu; tenta daqui a pouco", codigo: e.codigo || null, minimo: e.minimo, max: e.max });
  };

  // Webhook do Hostaway: avisa os sócios no chat de cada reserva nova ou cancelada (Airbnb, Booking, site…).
  if (p === "/publico/hostaway/webhook" && method === "POST") {
    if (!Hostaway.webhookValido(req)) return send(res, 401, { erro: "não autorizado" }, { "WWW-Authenticate": 'Basic realm="sabi"' });
    const ev = await readJson(req, 200_000);
    const texto = Hostaway.textoWebhook(ev);
    if (texto) avisarSocios(texto, texto.startsWith("🚫") ? "Reserva cancelada" : "Nova reserva");
    return send(res, 200, { ok: true });
  }

  if (!hostaway.ligado) return ok(503, { erro: "reservas ainda não abertas", codigo: "desligado" });
  if (method === "GET" && rateLimited(`pub:${ipDe(req)}`, 300, 10 * 60_000)) return ok(429, { erro: "demasiados pedidos; espera um pouco" });

  try {
    if (p === "/publico/casas" && method === "GET") {
      return ok(200, { casas: await hostaway.casas(), reservarUrl: hostaway.reservaUrl ? true : false }, { "Cache-Control": "public, max-age=120" });
    }
    let m = p.match(/^\/publico\/casas\/(\d{1,12})\/calendario$/);
    if (m && method === "GET") {
      const dias = await hostaway.calendario(m[1]);
      // Só livre/ocupado e mínimo de noites; o preço por noite vai na cotação.
      return ok(200, { dias: dias.map((d) => ({ d: d.data, l: d.livre ? 1 : 0, m: d.minNoites || undefined })) }, { "Cache-Control": "public, max-age=120" });
    }
    if (p === "/publico/cotacao" && method === "POST") {
      const origin = String(req.headers.origin || "").replace(/\/$/, "");
      if (origin && !SITE_ORIGENS.includes(origin) && !sameOrigin(req)) return ok(403, { erro: "origem não permitida" });
      if (rateLimited(`cot:${ipDe(req)}`, 60, 10 * 60_000)) return ok(429, { erro: "demasiados pedidos; espera um pouco" });
      const d = await readJson(req, 5_000);
      return ok(200, { cotacao: await hostaway.cotacao(String(d.casa || ""), d) });
    }
  } catch (e) {
    return falhou(e);
  }
  return ok(404, { erro: "não encontrado" });
}

// ---------- site público (sabistays-sal.com, sabi-stays.com) ----------
// O mesmo servidor serve o site estático da raiz do repositório quando o pedido chega por um destes domínios.

const SITE_HOSTS = new Set((process.env.SITE_HOSTS || "sabistays-sal.com,www.sabistays-sal.com,sabi-stays.com,www.sabi-stays.com,sabi-stays.pt,www.sabi-stays.pt,sabi-stays.cv,www.sabi-stays.cv")
  .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
const SITE_DIR = path.resolve(process.env.SITE_DIR || path.join(here, ".."));
const SITE_PAGINAS = new Set([
  "/index.html", "/obrigado.html", "/privacidade.html", "/robots.txt", "/sitemap.xml", "/favicon.ico",
  // páginas para quem pesquisa no Google (proprietários), em português e em inglês
  "/gestao-alojamento-ilha-do-sal.html", "/guia-arrendar-casa-ilha-do-sal.html",
  "/en/holiday-rental-management-sal.html", "/en/guide-renting-out-your-home-in-sal.html",
  "/it/gestione-affitti-brevi-sal.html", "/it/guida-affittare-casa-sal.html",
]);
// /en/ e /it/ são a página inicial em inglês e em italiano: o mesmo index.html, com essa língua visível
// e o cabeçalho (título, descrição, canonical) traduzido.
const SITE_LINGUAS = {
  en: {
    locale: "en_GB",
    title: "Sabi Stays · Holiday rental management on Sal Island, Cape Verde",
    description: "Sabi Stays manages short-term rentals on Sal Island, Cape Verde: listing, bookings, guests, cleaning and maintenance, with an always up-to-date owner platform. Join the pre-launch list.",
    ogTitle: "Sabi Stays · Your home on Sal, earning while you're away",
    ogDescription: "Holiday rental management on Sal Island, Cape Verde. Pre-launch: list your home.",
  },
  it: {
    locale: "it_IT",
    title: "Sabi Stays · Gestione affitti brevi sull'isola di Sal, Capo Verde",
    description: "Sabi Stays gestisce affitti brevi sull'isola di Sal, Capo Verde: annuncio, prenotazioni, ospiti, pulizie e manutenzione, con una piattaforma online sempre aggiornata per il proprietario. Iscriviti alla lista di pre-lancio.",
    ogTitle: "Sabi Stays · La tua casa a Sal rende mentre sei lontano",
    ogDescription: "Gestione affitti brevi sull'isola di Sal, Capo Verde. Pre-lancio: iscrivi la tua casa.",
  },
};
const escHtml = (v) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
function paginaInicialNaLingua(html, l) {
  const t = SITE_LINGUAS[l];
  const trocas = [
    ['<html lang="pt" data-lang="pt"', `<html lang="${l}" data-lang="${l}"`],
    [/<title>[^<]*<\/title>/, `<title>${escHtml(t.title)}</title>`],
    [/<meta name="description" content="[^"]*">/, `<meta name="description" content="${escHtml(t.description)}">`],
    [/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${escHtml(t.ogTitle)}">`],
    [/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${escHtml(t.ogDescription)}">`],
    ['<meta property="og:url" content="https://sabi-stays.com/">', `<meta property="og:url" content="https://sabi-stays.com/${l}/">`],
    ['<meta property="og:locale" content="pt_PT">\n<meta property="og:locale:alternate" content="en_GB">', `<meta property="og:locale" content="${t.locale}">\n<meta property="og:locale:alternate" content="pt_PT">`],
    ['<link rel="canonical" href="https://sabi-stays.com/">', `<link rel="canonical" href="https://sabi-stays.com/${l}/">`],
  ];
  for (const [de, para] of trocas) {
    const antes = html;
    html = html.replace(de, () => para);
    if (html === antes) console.warn(`Site /${l}/: não encontrei no index.html:`, String(de).slice(0, 60));
  }
  return html;
}
// Verificação do domínio no Google Search Console e no Meta (Facebook) por meta tag, sem mexer no HTML:
// GOOGLE_SITE_VERIFICATION=<código> e META_DOMAIN_VERIFICATION=<código> no /etc/sabi-chat.env (vários separados por vírgula).
const escAttr = (v) => v.replace(/[^A-Za-z0-9_\-.=+/]/g, "");
const SITE_VERIFICACAO = [
  ...String(process.env.GOOGLE_SITE_VERIFICATION || "").split(",").map((v) => escAttr(v.trim())).filter(Boolean).map((v) => `<meta name="google-site-verification" content="${v}">`),
  ...String(process.env.META_DOMAIN_VERIFICATION || "").split(",").map((v) => escAttr(v.trim())).filter(Boolean).map((v) => `<meta name="facebook-domain-verification" content="${v}">`),
].join("\n");
const SITE_HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", "X-Frame-Options": "SAMEORIGIN" };
const SITE_MIME = { ...MIME, ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml" };
const INSCRICOES = path.join(DATA_DIR, "inscricoes.jsonl");
const visitas = new Visitas(path.join(DATA_DIR, "visitas.jsonl"), { hostsDoSite: SITE_HOSTS });
// Resumo das visitas de ontem no canal dos sócios, todos os dias por volta das 9h (Lisboa). VISITAS_RESUMO=0 desliga.
const VISITAS_ULTIMO = path.join(DATA_DIR, "visitas-resumo-enviado.txt");
function resumoDiarioVisitas() {
  if (process.env.VISITAS_RESUMO === "0" || horaEm() < 9) return;
  const ontem = diaDe(new Date(Date.now() - 24 * 3600_000));
  let ultimo = "";
  try { ultimo = fs.readFileSync(VISITAS_ULTIMO, "utf8").trim(); } catch {}
  if (ultimo >= ontem) return;
  fs.writeFileSync(VISITAS_ULTIMO, ontem);
  const semana = visitas.resumo(diaDe(new Date(Date.now() - 7 * 24 * 3600_000)), ontem);
  const texto = textoResumo(visitas.resumo(ontem), semana);
  const msg = store.addMessage({ authorId: null, authorName: "Site", kind: "sistema", text: texto, soSocios: true, canal: "socios" });
  broadcast("mensagem", msg, (m) => podeVer(m, msg));
}
setTimeout(resumoDiarioVisitas, 60_000).unref();
setInterval(resumoDiarioVisitas, 15 * 60_000).unref();

function hostDe(req) {
  return String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase().replace(/:\d+$/, "");
}
const ehSite = (req) => SITE_HOSTS.has(hostDe(req));
// Domínio principal do site: os outros domínios redirecionam para aqui (vazio = não redirecionar).
const SITE_PRINCIPAL = (process.env.SITE_PRINCIPAL ?? "sabi-stays.com").trim().toLowerCase();

function servirSite(req, res, url) {
  if (SITE_PRINCIPAL && hostDe(req) !== SITE_PRINCIPAL) {
    res.writeHead(301, { ...SITE_HEADERS, Location: `https://${SITE_PRINCIPAL}${url.pathname}${url.search}`, "Cache-Control": "public, max-age=3600" });
    return res.end();
  }
  let p = decodeURIComponent(url.pathname);
  const m = p.match(/^\/(en|it)(\/index\.html)?$/);
  if (m) {
    res.writeHead(301, { ...SITE_HEADERS, Location: `/${m[1]}/${url.search}`, "Cache-Control": "public, max-age=3600" });
    return res.end();
  }
  const lingua = (p.match(/^\/(en|it)\/$/) || [])[1];
  if (p === "/" || lingua) p = "/index.html";
  if (!SITE_PAGINAS.has(p) && !p.startsWith("/assets/")) return siteNaoEncontrado(res);
  const file = path.normalize(path.join(SITE_DIR, p));
  if (!file.startsWith(SITE_DIR + path.sep) || file.includes(`${path.sep}.`)) return siteNaoEncontrado(res);
  if (SITE_VIDEO[path.extname(file)]) return servirVideoDoSite(req, res, file);
  fs.readFile(file, (err, buf) => {
    if (err) return siteNaoEncontrado(res);
    const ext = path.extname(file);
    const cache = ext === ".html" || ext === ".js" || ext === ".css" ? "no-cache" : "public, max-age=604800";
    if (lingua) buf = Buffer.from(paginaInicialNaLingua(buf.toString("utf8"), lingua));
    if (ext === ".html" && req.method === "GET") visitas.registar(req, url, lingua ? `/${lingua}/` : url.pathname === "/index.html" ? "/" : url.pathname, ipDe(req));
    if (ext === ".html" && SITE_VERIFICACAO) buf = Buffer.from(buf.toString("utf8").replace("<head>", `<head>\n${SITE_VERIFICACAO}`));
    res.writeHead(200, { ...SITE_HEADERS, "Content-Type": SITE_MIME[ext] || "application/octet-stream", "Cache-Control": cache });
    res.end(req.method === "HEAD" ? undefined : buf);
  });
}
// Vídeos do site: servidos aos bocados (Range), sem os ler para a memória; o Safari do iPhone exige-o.
const SITE_VIDEO = { ".mp4": "video/mp4", ".webm": "video/webm" };
function servirVideoDoSite(req, res, file) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return siteNaoEncontrado(res);
  }
  const headers = { ...SITE_HEADERS, "Content-Type": SITE_VIDEO[path.extname(file)], "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=604800" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  let start = 0;
  let end = stat.size - 1;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2]));
    if (range[1] && range[2]) end = Math.min(Number(range[2]), stat.size - 1);
    if (start >= stat.size || end < start) {
      res.writeHead(416, { ...headers, "Content-Range": `bytes */${stat.size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": end - start + 1 });
  } else {
    res.writeHead(200, { ...headers, "Content-Length": stat.size });
  }
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(file, { start, end }).pipe(res);
}
function siteNaoEncontrado(res) {
  res.writeHead(302, { ...SITE_HEADERS, Location: "/" });
  res.end();
}

/** Inscrições do site (proprietários e lista de espera dos viajantes): guardar e avisar os sócios. */
async function receberInscricao(req, res) {
  const ip = ipDe(req);
  if (rateLimited(`insc:${ip}`, 8, 60 * 60_000)) return send(res, 429, { erro: "demasiados envios; tenta mais tarde" });
  let size = 0;
  const partes = [];
  for await (const c of req) {
    size += c.length;
    if (size > 20_000) return send(res, 413, { erro: "pedido demasiado grande" });
    partes.push(c);
  }
  const bruto = Buffer.concat(partes).toString("utf8");
  let campos;
  try {
    campos = String(req.headers["content-type"] || "").includes("json") ? JSON.parse(bruto || "{}") : Object.fromEntries(new URLSearchParams(bruto));
  } catch {
    return send(res, 400, { erro: "pedido inválido" });
  }
  if (campos["bot-field"]) return send(res, 200, { ok: true }); // armadilha para robôs
  const tipo = campos["form-name"] === "proprietarios" ? "proprietarios" : campos["form-name"] === "hospedes" ? "hospedes" : null;
  if (!tipo) return send(res, 400, { erro: "formulário desconhecido" });
  const dados = {};
  for (const [k, v] of Object.entries(campos)) {
    if (k === "form-name" || k === "bot-field") continue;
    dados[String(k).slice(0, 40)] = String(v).replace(/\r/g, "").trim().slice(0, 1500);
  }
  if (!dados.email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(dados.email)) return send(res, 400, { erro: "email inválido" });
  const registo = { id: newId(), at: new Date().toISOString(), tipo, ...dados };
  fs.appendFileSync(INSCRICOES, JSON.stringify(registo) + "\n", { mode: 0o600 });
  const resumo = tipo === "proprietarios"
    ? `🔑 Nova inscrição de proprietário no site: ${dados.nome || "?"} · ${dados.email}${dados.telefone ? " · " + dados.telefone : ""}${dados.zona ? " · " + dados.zona : ""}${dados.quando ? " · " + dados.quando : ""}`
    : `✈️ Novo viajante na lista de espera: ${dados.nome || "?"} · ${dados.email}${dados.pais ? " · " + dados.pais : ""}${dados.quando ? " · " + dados.quando : ""}`;
  avisarSocios(resumo + (dados.origem && dados.origem !== "direto" ? ` (veio de ${dados.origem})` : ""), tipo === "proprietarios" ? "Novo proprietário inscrito" : "Novo viajante inscrito", "Site");
  // Sem JavaScript, o navegador envia o formulário normalmente: mostrar a página de agradecimento.
  if (String(req.headers.accept || "").includes("text/html")) {
    res.writeHead(303, { ...SITE_HEADERS, Location: "/obrigado.html" });
    return res.end();
  }
  return send(res, 200, { ok: true });
}

function lerInscricoes() {
  try {
    return fs.readFileSync(INSCRICOES, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch {
    return [];
  }
}

function csvInscricoes() {
  const lista = lerInscricoes();
  const colunas = ["at", "tipo", ...new Set(lista.flatMap((r) => Object.keys(r)).filter((k) => !["id", "at", "tipo"].includes(k)))];
  const esc = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@]/.test(s)) s = "'" + s; // evitar fórmulas no Excel
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\ufeff" + [colunas.join(";"), ...lista.map((r) => colunas.map((c) => esc(r[c])).join(";"))].join("\n");
}

// ---------- ficheiros: servir com suporte a Range (para vídeos) ----------

function podeVerFicheiro(me, f) {
  if (!f) return false;
  if (f.despesaId) return me.role === "socio"; // recibos das despesas
  if (!f.mensagemId) return f.autorId === me.id; // ainda não publicado: só quem enviou
  const msg = store.messages.find((m) => m.id === f.mensagemId);
  if (!msg) return false;
  return Store.podeVer(me, msg);
}

function servirFicheiro(req, res, file, tipo, nome, inline) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return send(res, 404, { erro: "ficheiro não encontrado" });
  }
  const headers = {
    ...SECURITY_HEADERS,
    "Content-Type": tipo,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(nome)}`,
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : stat.size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : stat.size - 1;
    if (start < 0) start = 0;
    if (start >= stat.size || end < start) {
      res.writeHead(416, { ...headers, "Content-Range": `bytes */${stat.size}` });
      return res.end();
    }
    end = Math.min(end, stat.size - 1);
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, "Content-Length": stat.size });
  fs.createReadStream(file).pipe(res);
}

// ---------- entrada pelo portal ----------

function entrarPeloPortal(req, res, url) {
  const ip = req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress;
  if (!portalSso.ativo) return send(res, 404, "não encontrado");
  if (rateLimited(`sso:${ip}`, 30, 15 * 60_000)) return send(res, 429, "demasiadas tentativas; espera 15 minutos");
  const email = portalSso.verificar(url.searchParams.get("t"));
  if (!email) return send(res, 401, "O link do portal expirou ou não é válido. Volta a abrir o chat a partir do portal.");
  const m = store.findByPortal(email);
  if (!m || !m.active || (m.expiresAt && new Date(m.expiresAt) < new Date())) {
    return send(res, 403, "A tua conta do portal ainda não está ligada ao chat. Pede a um sócio para a ligar.");
  }
  const token = store.novaSessao(m.id, { aparelho: `portal · ${String(req.headers["user-agent"] || "")}` });
  store.marcarPresenca(m.id, { entrada: true });
  const maxAge = m.expiresAt ? Math.max(60, Math.floor((new Date(m.expiresAt) - Date.now()) / 1000)) : 60 * 60 * 24 * 365;
  const cookie = `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isHttps(req) ? "; Secure" : ""}`;
  return send(res, 302, "", { "Set-Cookie": cookie, Location: "/" });
}

// ---------- rotas ----------

async function api(req, res, url) {
  const method = req.method;
  const p = url.pathname;

  if (method !== "GET" && !sameOrigin(req)) return send(res, 403, { erro: "origem não permitida" });

  if (p === "/api/entrar" && method === "POST") {
    if (rateLimited(`login:${req.socket.remoteAddress}`, 20, 15 * 60_000)) return send(res, 429, { erro: "demasiadas tentativas" });
    const { token } = await readJson(req);
    const m = store.findByToken(String(token || ""));
    if (!m) return send(res, 401, { erro: "link inválido ou expirado" });
    store.marcarPresenca(m.id, { entrada: true });
    const maxAge = m.expiresAt ? Math.max(60, Math.floor((new Date(m.expiresAt) - Date.now()) / 1000)) : 60 * 60 * 24 * 365;
    const cookie = `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isHttps(req) ? "; Secure" : ""}`;
    return send(res, 200, { ok: true, membro: publicMember(m) }, { "Set-Cookie": cookie });
  }

  if (p === "/api/entrar-senha" && method === "POST") {
    const ip = req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress;
    const { utilizador, senha } = await readJson(req);
    const u = String(utilizador || "").trim().toLowerCase().slice(0, 40);
    if (rateLimited(`login:${ip}`, 20, 15 * 60_000) || rateLimited(`login-u:${u}`, 8, 15 * 60_000)) {
      return send(res, 429, { erro: "demasiadas tentativas; espera 15 minutos" });
    }
    const m = store.loginSenha(u, String(senha || "").slice(0, 200));
    if (!m) return send(res, 401, { erro: "utilizador ou palavra-passe errados" });
    const token = store.novaSessao(m.id, { aparelho: String(req.headers["user-agent"] || "") });
    store.marcarPresenca(m.id, { entrada: true });
    const maxAge = m.expiresAt ? Math.max(60, Math.floor((new Date(m.expiresAt) - Date.now()) / 1000)) : 60 * 60 * 24 * 365;
    const cookie = `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isHttps(req) ? "; Secure" : ""}`;
    return send(res, 200, { ok: true, membro: publicMember(m) }, { "Set-Cookie": cookie });
  }

  if (p === "/api/sair" && method === "POST") {
    store.terminarSessao(parseCookies(req)[COOKIE]);
    return send(res, 200, { ok: true }, { "Set-Cookie": `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` });
  }

  const me = currentMember(req);
  if (!me) return send(res, 401, { erro: "sessão em falta" });

  if (p === "/api/eu" && method === "GET") {
    const canais = me.role === "socio" ? store.canais.map((c) => {
      const ultima = store.messages.findLast((m) => (m.canal || "socios") === c.id);
      return { id: c.id, nome: c.nome, ultima: ultima?.at || null };
    }) : [store.getCanal(Store.canalDe(me)) || { id: "socios", nome: "Sócios" }].map((c) => ({ id: c.id, nome: c.nome }));
    return send(res, 200, { membro: { ...publicMember(me), utilizador: me.utilizador || null, temSenha: Boolean(me.senha) }, claude: me.role === "socio" && claude.enabled, maxMb: MAX_MB, canais });
  }

  // Utilizador e palavra-passe (para entrar noutros aparelhos sem o link).
  if (p === "/api/senha" && method === "POST") {
    if (rateLimited(`senha:${me.id}`, 10, 60 * 60_000)) return send(res, 429, { erro: "demasiadas tentativas; tenta mais tarde" });
    const { utilizador, senha, senhaAtual } = await readJson(req);
    const tokenAtual = parseCookies(req)[COOKIE];
    const peloLink = hashToken(String(tokenAtual || "")) === me.tokenHash;
    // Quem entrou com palavra-passe tem de confirmar a atual; quem entrou pelo link pessoal não precisa.
    if (me.senha && !peloLink && !store.confirmaSenha(me, String(senhaAtual || ""))) {
      return send(res, 403, { erro: "a palavra-passe atual não está certa" });
    }
    try {
      store.definirSenha(me.id, { utilizador, senha });
    } catch (e) {
      return send(res, 400, { erro: e.message });
    }
    // Ao mudar a palavra-passe, terminar as outras sessões abertas com a antiga.
    const atual = (me.sessoes || []).find((x) => x.h === hashToken(String(tokenAtual || "")));
    me.sessoes = atual ? [atual] : [];
    store.saveMembers();
    return send(res, 200, { ok: true, utilizador: me.utilizador });
  }

  if (p === "/api/mensagens" && method === "GET") {
    const before = url.searchParams.get("antes");
    const canalPedido = url.searchParams.get("canal") || "socios";
    if (!store.getCanal(canalPedido)) return send(res, 404, { erro: "canal não encontrado" });
    let mensagens = store.visibleTo(me, { before, limit: 150, canal: canalPedido });
    if (me.role === "socio") mensagens = mensagens.map((m) => ({ ...m, temas: arquivo.temasDe(m.id) }));
    return send(res, 200, { mensagens });
  }

  if (p === "/api/mensagens" && method === "POST") {
    if (rateLimited(`msg:${me.id}`, 40, 60_000)) return send(res, 429, { erro: "estás a enviar mensagens demasiado depressa" });
    const { texto, anexo: anexoId, canal: canalPedido } = await readJson(req);
    const text = String(texto || "").trim();
    // Os convidados escrevem sempre no seu canal; os sócios escolhem.
    const canal = me.role === "socio" ? String(canalPedido || "socios") : Store.canalDe(me);
    if (!store.getCanal(canal)) return send(res, 400, { erro: "canal não encontrado" });
    let anexo = null;
    if (anexoId) {
      const f = ficheiros.get(String(anexoId));
      if (!f || f.autorId !== me.id || f.mensagemId) return send(res, 400, { erro: "anexo inválido" });
      anexo = ficheiros.publico(f);
    }
    if (!text && !anexo) return send(res, 400, { erro: "mensagem vazia" });
    if (text.length > 8000) return send(res, 400, { erro: "mensagem demasiado longa" });
    const msg = store.addMessage({ authorId: me.id, authorName: me.name, text, anexo, canal });
    if (anexo) ficheiros.ligarMensagem(anexo.id, msg.id);
    broadcastMessage(msg);
    // Nos canais com pessoas de fora o Claude nunca escreve (o convidado não sabe que ele existe):
    // lê tudo em silêncio e os sócios perguntam-lhe sobre esse canal no canal dos sócios.
    if (canal === "socios" && ClaudeBot.isMention(text)) handleClaude(msg, me);
    agendarArquivo();
    return send(res, 201, { mensagem: msg });
  }

  if (p === "/api/eventos" && method === "GET") {
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write("retry: 3000\n\n");
    const client = { res, member: me, cid: crypto.randomUUID(), visivel: url.searchParams.get("visivel") !== "0" };
    res.write(`event: ola\ndata: ${JSON.stringify({ cid: client.cid })}\n\n`);
    clients.add(client);
    store.marcarPresenca(me.id);
    broadcastPresence();
    req.on("close", () => {
      clients.delete(client);
      broadcastPresence();
    });
    return;
  }

  if (p === "/api/visivel" && method === "POST") {
    const { cid, visivel } = await readJson(req);
    for (const c of clients) if (c.cid === cid && c.member.id === me.id) c.visivel = !!visivel;
    return send(res, 200, { ok: true });
  }

  // ----- notificações push -----
  if (p === "/api/push" && method === "GET") {
    const endpoint = url.searchParams.get("endpoint");
    return send(res, 200, { chave: push.publica, ativo: endpoint ? push.tem(me.id, endpoint) : false });
  }
  if (p === "/api/push" && method === "POST") {
    const { sub } = await readJson(req);
    if (!push.subscrever(me.id, sub)) return send(res, 400, { erro: "subscrição inválida" });
    return send(res, 200, { ok: true });
  }
  if (p === "/api/push/teste" && method === "POST") {
    if (rateLimited(`pushteste:${me.id}`, 5, 10 * 60_000)) return send(res, 429, { erro: "espera um pouco antes de testar outra vez" });
    if (!push.contar(me.id)) return send(res, 400, { erro: "ainda não ativaste as notificações em nenhum aparelho" });
    const r = await push.testar(me.id, me.name.split(/\s+/)[0]);
    return send(res, 200, r);
  }
  if (p === "/api/push" && method === "DELETE") {
    const { endpoint } = await readJson(req);
    push.cancelar(me.id, endpoint ? String(endpoint) : null);
    return send(res, 200, { ok: true });
  }

  // ----- ficheiros -----
  if (p === "/api/ficheiros" && method === "POST") {
    if (rateLimited(`up:${me.id}`, 30, 10 * 60_000)) return send(res, 429, { erro: "demasiados envios; espera um pouco" });
    const nome = decodeURIComponent(String(req.headers["x-nome"] || "ficheiro"));
    const f = await ficheiros.receber(req, { nome, tipo: req.headers["content-type"], autorId: me.id });
    return send(res, 201, { ficheiro: ficheiros.publico(f) });
  }
  let fm = p.match(/^\/api\/ficheiros\/([a-f0-9]{16})\/previa$/);
  if (fm && method === "POST") {
    const f = await ficheiros.receberPrevia(req, fm[1], me.id);
    return send(res, 201, { ficheiro: ficheiros.publico(f) });
  }
  fm = p.match(/^\/api\/ficheiros\/([a-f0-9]{16})(?:\/previa\/(\d))?$/);
  if (fm && (method === "GET" || method === "HEAD")) {
    const f = ficheiros.get(fm[1]);
    if (!podeVerFicheiro(me, f)) return send(res, 404, { erro: "ficheiro não encontrado" });
    if (fm[2] !== undefined) {
      const n = Number(fm[2]);
      if (!f.previas.some((x) => x.n === n)) return send(res, 404, { erro: "sem pré-visualização" });
      return servirFicheiro(req, res, ficheiros.caminhoPrevia(f.id, n), "image/jpeg", `previa-${n}.jpg`, true);
    }
    const ext = path.extname(f.nome).toLowerCase();
    const seguro = MEDIA_MIME[ext];
    const download = url.searchParams.has("descarregar") || !seguro;
    return servirFicheiro(req, res, ficheiros.caminho(f.id), seguro || "application/octet-stream", f.nome, !download);
  }

  if (p === "/api/membros" && method === "GET") {
    // Convidados só veem os sócios e quem está no mesmo canal.
    const list = me.role === "socio" ? store.members : store.members.filter((m) => m.active && (m.role === "socio" || Store.canalDe(m) === Store.canalDe(me)));
    return send(res, 200, { membros: list.map((m) => publicMember(m, me.role === "socio")) });
  }

  // ----- a partir daqui, só sócios -----
  if (me.role !== "socio") return send(res, 403, { erro: "só os sócios podem fazer isto" });

  if (p === "/api/convidados" && method === "POST") {
    const { nome, dias, canal: tipoCanal } = await readJson(req);
    const days = Math.min(365, Math.max(0, Number(dias) || 0));
    const expiresAt = days ? new Date(Date.now() + days * 86_400_000).toISOString() : null;
    let created;
    let canal = null;
    try {
      // Por defeito, cada pessoa de fora tem o seu canal privado com os sócios.
      if (tipoCanal !== "socios") {
        canal = tipoCanal && tipoCanal !== "proprio" ? store.getCanal(String(tipoCanal)) : null;
        if (!canal || canal.id === "socios") canal = store.addCanal({ nome: String(nome || "").trim() });
        garantirContextoCanal(canal, String(nome || "").trim());
      }
      created = store.addMember({ name: nome, role: "convidado", createdBy: me.id, expiresAt, canal: canal?.id || null });
    } catch (e) {
      return send(res, 400, { erro: e.message });
    }
    const prazo = days ? ` (acesso por ${days} dias)` : "";
    const sys = canal
      ? store.addMessage({ authorId: null, authorName: "Sistema", kind: "sistema", canal: canal.id, text: `${me.name} abriu esta conversa com ${created.member.name}${prazo}.` })
      : store.addMessage({ authorId: null, authorName: "Sistema", kind: "sistema", text: `${me.name} convidou ${created.member.name} para o chat${prazo}. Os convidados só veem as mensagens a partir de agora.` });
    broadcastMessage(sys);
    if (canal) broadcast("canais", { canais: store.canais.map((c) => ({ id: c.id, nome: c.nome })) }, (m) => m.role === "socio");
    return send(res, 201, { membro: publicMember(created.member, true), link: inviteLink(req, created.token), canal });
  }

  const m = p.match(/^\/api\/membros\/([a-f0-9]{16})\/(desativar|ativar|novo-link)$/);
  if (m && method === "POST") {
    const target = store.getMember(m[1]);
    if (!target) return send(res, 404, { erro: "membro não encontrado" });
    if (m[2] === "novo-link") {
      const { token } = store.resetToken(target.id);
      push.cancelar(target.id);
      return send(res, 200, { link: inviteLink(req, token) });
    }
    // Retirar ou devolver o acesso a um sócio só no servidor (admin.mjs).
    if (target.role !== "convidado") return send(res, 403, { erro: "o acesso dos sócios gere-se no servidor" });
    store.setActive(target.id, m[2] === "ativar");
    if (m[2] === "desativar") {
      for (const c of clients) if (c.member.id === target.id) { c.res.end(); clients.delete(c); }
      push.cancelar(target.id);
      const sys = store.addMessage({ authorId: null, authorName: "Sistema", kind: "sistema", text: `${me.name} retirou o acesso a ${target.name}.` });
      broadcastMessage(sys);
    }
    return send(res, 200, { membro: publicMember(target, true) });
  }

  if (p === "/api/contexto" && method === "GET") {
    const c = store.getCanal(url.searchParams.get("canal") || "socios");
    if (!c) return send(res, 404, { erro: "canal não encontrado" });
    garantirContextoCanal(c);
    const f = contextoCanalFile(c.id);
    return send(res, 200, { texto: fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "", canal: c });
  }

  if (p === "/api/contexto" && method === "PUT") {
    const { texto, canal: canalId } = await readJson(req, 120_000);
    const c = store.getCanal(String(canalId || "socios"));
    if (!c) return send(res, 404, { erro: "canal não encontrado" });
    const t = String(texto || "");
    if (t.length > 100_000) return send(res, 400, { erro: "texto demasiado longo" });
    const f = contextoCanalFile(c.id);
    fs.writeFileSync(f + ".tmp", t, { mode: 0o600 });
    fs.renameSync(f + ".tmp", f);
    // O aviso fica no canal dos sócios: o convidado não precisa de saber que o contexto mudou.
    const sys = store.addMessage({ authorId: null, authorName: "Sistema", kind: "sistema", text: c.id === "socios" ? `${me.name} atualizou o que o Claude sabe sobre a Sabi Stays.` : `${me.name} atualizou o que o Claude sabe no canal ${c.nome}.` });
    broadcastMessage(sys);
    return send(res, 200, { ok: true });
  }

  // ----- despesas da empresa (só sócios) -----
  if (p === "/api/visitas" && method === "GET" && me.role === "socio") {
    const dias = Math.min(Math.max(Number(url.searchParams.get("dias")) || 30, 1), 400);
    return send(res, 200, visitas.resumo(diaDe(new Date(Date.now() - (dias - 1) * 24 * 3600_000)), diaDe()));
  }
  if (p === "/api/visitas.csv" && method === "GET" && me.role === "socio") {
    return send(res, 200, visitas.csv(), { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="sabi-visitas-${new Date().toISOString().slice(0, 10)}.csv"` });
  }
  if (p === "/api/inscricoes.csv" && method === "GET" && me.role === "socio") {
    return send(res, 200, csvInscricoes(), { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="sabi-inscricoes-${new Date().toISOString().slice(0, 10)}.csv"` });
  }
  if (p === "/api/despesas" || p === "/api/despesas.csv" || p.startsWith("/api/despesas/")) return apiDespesas(req, res, url, me);

  // ----- brainstorming (só sócios) -----
  if (p === "/api/brainstorm" || p.startsWith("/api/brainstorm/")) return apiBrainstorm(req, res, url, me);

  // ----- arquivo por temas (só sócios) -----
  if (p === "/api/arquivo" && method === "GET") {
    return send(res, 200, arquivo.resumoTemas(store.messages));
  }
  if (p === "/api/arquivo/agora" && method === "POST") {
    if (!arquivoClient) return send(res, 400, { erro: "falta a chave da API" });
    if (arquivando) return send(res, 409, { erro: "o arquivo já está a ser atualizado" });
    correrArquivo("pedido de " + me.name);
    return send(res, 202, { ok: true });
  }
  if (p === "/api/arquivo/temas" && method === "POST") {
    const { nome } = await readJson(req);
    try {
      return send(res, 201, { tema: arquivo.addTema(nome) });
    } catch (e) {
      return send(res, 400, { erro: e.message });
    }
  }
  if (p === "/api/arquivo/pesquisa" && method === "GET") {
    return send(res, 200, arquivo.pesquisar(url.searchParams.get("q"), store.messages));
  }
  const am = p.match(/^\/api\/arquivo\/temas\/([a-z0-9-]{1,40})(\.md)?$/);
  if (am && method === "GET") {
    if (am[2]) {
      const md = arquivo.markdown(am[1], store.messages);
      if (!md) return send(res, 404, { erro: "tema não encontrado" });
      return send(res, 200, md, {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="sabi-arquivo-${am[1]}.md"`,
      });
    }
    const t = arquivo.tema(am[1], store.messages);
    if (!t) return send(res, 404, { erro: "tema não encontrado" });
    return send(res, 200, { tema: t });
  }

  if (p === "/api/ficheiros-uso" && method === "GET") {
    return send(res, 200, { usadoMb: Math.round(ficheiros.usadoBytes() / 1048576), totalMb: TOTAL_MB, maxMb: MAX_MB });
  }

  if (p === "/api/claude/uso" && method === "GET") {
    return send(res, 200, { mesUsd: Number(store.monthUsage().toFixed(2)), limiteUsd: MONTHLY_LIMIT_USD });
  }

  return send(res, 404, { erro: "não encontrado" });
}

// Atalho para o ambiente de trabalho (para browsers que não instalam apps web, como o Firefox no PC).
function servirAtalho(req, res, tipo) {
  const base = (process.env.URL_PUBLICO || `${isHttps(req) ? "https" : "http"}://${req.headers.host}`).replace(/\/$/, "");
  const ficheiros = {
    url: ["Sabi Chat.url", "application/internet-shortcut", `[InternetShortcut]\r\nURL=${base}/\r\nIconFile=${base}/favicon.ico\r\nIconIndex=0\r\n`],
    webloc: ["Sabi Chat.webloc", "application/x-apple-plist", `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>URL</key><string>${base}/</string></dict></plist>\n`],
    desktop: ["sabi-chat.desktop", "application/x-desktop", `[Desktop Entry]\nType=Link\nName=Sabi Chat\nURL=${base}/\nIcon=web-browser\n`],
  };
  const f = ficheiros[tipo];
  if (!f) return send(res, 404, { erro: "não encontrado" });
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    "Content-Type": f[1],
    "Content-Disposition": `attachment; filename="${f[0]}"; filename*=UTF-8''${encodeURIComponent(f[0])}`,
    "Cache-Control": "no-cache",
  });
  res.end(f[2]);
}

function serveStatic(req, res, url) {
  let p = url.pathname;
  const atalho = p.match(/^\/atalho\.(url|webloc|desktop)$/);
  if (atalho) return servirAtalho(req, res, atalho[1]);
  if (p === "/" || p === "/entrar") p = "/index.html";
  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 404, "não encontrado");
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, "não encontrado");
    const ext = path.extname(file);
    const cache = [".html", ".webmanifest", ".js", ".css"].includes(ext) ? "no-cache" : "public, max-age=86400";
    res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": cache });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname === "/publico/inscricao" && req.method === "POST") return await receberInscricao(req, res);
    if (url.pathname.startsWith("/publico/")) return await publico(req, res, url);
    if (ehSite(req)) {
      if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "método não permitido");
      return servirSite(req, res, url);
    }
    if (url.pathname === "/sso" && req.method === "GET") return entrarPeloPortal(req, res, url);
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "método não permitido");
    return serveStatic(req, res, url);
  } catch (err) {
    if (!res.headersSent) send(res, err.status || 500, { erro: err.status ? err.message : "erro interno" });
    if (!err.status) console.error(err);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Chat Sabi Stays a correr em http://${HOST}:${PORT}`);
  console.log(hostaway.ligado ? "Hostaway ligado: reservas no site ativas." : "Hostaway desligado: falta HOSTAWAY_CONTA/HOSTAWAY_CHAVE (o site mostra a lista de espera).");
  console.log(claude.enabled ? `Claude ligado (limite mensal ${MONTHLY_LIMIT_USD} USD).` : "Claude desligado: falta ANTHROPIC_API_KEY.");
  if (!store.members.some((m) => m.role === "socio")) {
    console.log("Ainda não há sócios. Crie o primeiro com: node admin.mjs novo-socio \"Nome\"");
  }
});
