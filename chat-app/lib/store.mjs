// Armazenamento simples em ficheiros: membros em JSON, mensagens em JSONL (uma por linha).
// Chega para um chat de poucas pessoas e é fácil de copiar como cópia de segurança.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function newToken() {
  return crypto.randomBytes(24).toString("base64url");
}

// Palavras-passe: scrypt com sal aleatório (só o resultado fica guardado).
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function derivar(senha, sal) {
  return crypto.scryptSync(String(senha).normalize("NFKC"), Buffer.from(sal, "hex"), 32, SCRYPT).toString("hex");
}
const SAL_FALSO = crypto.randomBytes(16).toString("hex");
const MAX_SESSOES = 15;

export function normalizarUtilizador(u) {
  return String(u || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
}

export function newId() {
  return crypto.randomBytes(8).toString("hex");
}

export class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.membersFile = path.join(dir, "membros.json");
    this.messagesFile = path.join(dir, "mensagens.jsonl");
    this.usageFile = path.join(dir, "uso-claude.json");
    this._members = this.#readJson(this.membersFile, []);
    this._membersMtime = this.#mtime(this.membersFile);
    this.usage = this.#readJson(this.usageFile, {});
    this.messages = [];
    if (fs.existsSync(this.messagesFile)) {
      for (const line of fs.readFileSync(this.messagesFile, "utf8").split("\n")) {
        if (!line.trim()) continue;
        try {
          this.messages.push(JSON.parse(line));
        } catch {
          // linha corrompida (ex.: corte de energia a meio da escrita): ignorar
        }
      }
    }
  }

  #mtime(file) {
    try {
      return fs.statSync(file).mtimeMs;
    } catch {
      return 0;
    }
  }

  // O admin.mjs pode alterar membros.json com o servidor a correr: reler se o ficheiro mudou.
  get members() {
    const mt = this.#mtime(this.membersFile);
    if (mt !== this._membersMtime) {
      this._members = this.#readJson(this.membersFile, this._members);
      this._membersMtime = mt;
    }
    return this._members;
  }

  #readJson(file, fallback) {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return fallback;
    }
  }

  #writeJson(file, value) {
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  // ---------- membros ----------

  saveMembers() {
    this.#writeJson(this.membersFile, this._members);
    this._membersMtime = this.#mtime(this.membersFile);
  }

  /** Cria um membro e devolve { member, token }. O token só existe aqui: guardamos apenas o hash.
   *  canal: só para convidados. Um convidado com canal próprio só vê esse canal; sem canal, entra no canal dos sócios. */
  addMember({ name, role, createdBy = null, expiresAt = null, canal = null }) {
    if (!["socio", "convidado"].includes(role)) throw new Error("papel inválido");
    const clean = String(name || "").trim().slice(0, 40);
    if (!clean) throw new Error("nome em falta");
    const token = newToken();
    const member = {
      id: newId(),
      name: clean,
      role,
      tokenHash: hashToken(token),
      active: true,
      createdAt: new Date().toISOString(),
      createdBy,
      expiresAt,
      // Convidados só veem mensagens a partir do momento em que entram.
      seesFrom: role === "convidado" && !canal ? new Date().toISOString() : null,
    };
    if (role === "convidado" && canal) member.canal = canal;
    this.members.push(member);
    this.saveMembers();
    return { member, token };
  }

  /** Gera um novo link para um membro existente (o antigo deixa de funcionar).
   *  Por segurança também termina as sessões abertas com palavra-passe e apaga a palavra-passe
   *  (se o link antigo foi parar a mãos erradas, quem o tinha podia ter definido uma). */
  resetToken(id) {
    const m = this.members.find((x) => x.id === id);
    if (!m) throw new Error("membro não encontrado");
    const token = newToken();
    m.tokenHash = hashToken(token);
    m.sessoes = [];
    delete m.senha;
    m.active = true;
    this.saveMembers();
    return { member: m, token };
  }

  setActive(id, active) {
    const m = this.members.find((x) => x.id === id);
    if (!m) throw new Error("membro não encontrado");
    m.active = active;
    this.saveMembers();
    return m;
  }

  findByToken(token) {
    if (!token) return null;
    const h = hashToken(token);
    const b = Buffer.from(h, "hex");
    const igual = (x) => {
      const a = Buffer.from(x || "", "hex");
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    };
    // O cookie tem o token do link pessoal ou o de uma sessão aberta com utilizador e palavra-passe.
    const m = this.members.find((x) => igual(x.tokenHash) || (x.sessoes || []).some((s) => igual(s.h)));
    if (!m || !m.active) return null;
    if (m.expiresAt && new Date(m.expiresAt) < new Date()) return null;
    return m;
  }

  // ---------- utilizador e palavra-passe ----------

  /** Define (ou muda) o utilizador e a palavra-passe de um membro. */
  definirSenha(id, { utilizador, senha }) {
    const m = this.getMember(id);
    if (!m) throw new Error("membro não encontrado");
    const u = normalizarUtilizador(utilizador);
    if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(u)) throw new Error("o utilizador deve ter 3 a 30 letras ou números, sem espaços (pode ter . _ -)");
    if (this.members.some((x) => x.id !== id && x.utilizador === u)) throw new Error("esse utilizador já existe; escolhe outro");
    const pw = String(senha || "");
    if (pw.length < 8) throw new Error("a palavra-passe deve ter pelo menos 8 caracteres");
    if (pw.length > 200) throw new Error("palavra-passe demasiado longa");
    if (pw.toLowerCase() === u || /^(12345678|password|palavrapasse|sabistays)/i.test(pw)) throw new Error("essa palavra-passe é demasiado fácil");
    const sal = crypto.randomBytes(16).toString("hex");
    m.utilizador = u;
    m.senha = { sal, hash: derivar(pw, sal), em: new Date().toISOString() };
    this.saveMembers();
    return m;
  }

  confirmaSenha(m, senha) {
    if (!m?.senha) return false;
    const a = Buffer.from(derivar(senha, m.senha.sal), "hex");
    const b = Buffer.from(m.senha.hash, "hex");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  /** Devolve o membro se o utilizador e a palavra-passe estiverem certos (e o acesso ativo). */
  loginSenha(utilizador, senha) {
    const u = normalizarUtilizador(utilizador);
    const m = u ? this.members.find((x) => x.utilizador === u && x.senha) : null;
    if (!m) {
      derivar(String(senha || ""), SAL_FALSO); // mesmo tempo de resposta, exista ou não
      return null;
    }
    if (!this.confirmaSenha(m, String(senha || ""))) return null;
    if (!m.active || (m.expiresAt && new Date(m.expiresAt) < new Date())) return null;
    return m;
  }

  /** Abre uma sessão (para o cookie) e devolve o token. Guardamos só o hash. */
  novaSessao(id, { aparelho = "" } = {}) {
    const m = this.getMember(id);
    if (!m) throw new Error("membro não encontrado");
    const token = newToken();
    m.sessoes = [...(m.sessoes || []), { h: hashToken(token), at: new Date().toISOString(), aparelho: String(aparelho).slice(0, 80) }].slice(-MAX_SESSOES);
    this.saveMembers();
    return token;
  }

  terminarSessao(token) {
    if (!token) return;
    const h = hashToken(token);
    for (const m of this.members) {
      const antes = (m.sessoes || []).length;
      m.sessoes = (m.sessoes || []).filter((s) => s.h !== h);
      if (m.sessoes.length !== antes) { this.saveMembers(); return; }
    }
  }

  /** Liga um membro a um utilizador do portal Sabi Stays Ops (pelo email), para a entrada única. */
  ligarPortal(id, email) {
    const m = this.getMember(id);
    if (!m) throw new Error("membro não encontrado");
    const e = String(email || "").trim().toLowerCase();
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error("email inválido");
    if (e && this.members.some((x) => x.id !== id && x.portal === e)) throw new Error("esse email do portal já está ligado a outro membro");
    if (e) m.portal = e; else delete m.portal;
    this.saveMembers();
    return m;
  }

  findByPortal(email) {
    const e = String(email || "").trim().toLowerCase();
    return e ? this.members.find((x) => x.portal === e) || null : null;
  }

  getMember(id) {
    return this.members.find((x) => x.id === id) || null;
  }

  /** Regista a primeira entrada e a última presença (para o Claude e os sócios saberem quem já entrou). */
  marcarPresenca(id, { entrada = false } = {}) {
    const m = this.getMember(id);
    if (!m) return;
    const agora = new Date().toISOString();
    if (entrada && !m.firstLoginAt) m.firstLoginAt = agora;
    if (!m.firstLoginAt) m.firstLoginAt = agora;
    // Não escrever o ficheiro a cada segundo: só se passaram 5 minutos desde a última marca.
    if (entrada || !m.lastSeenAt || Date.parse(agora) - Date.parse(m.lastSeenAt) > 5 * 60_000) {
      m.lastSeenAt = agora;
      this.saveMembers();
    }
  }

  // ---------- canais ----------
  // "socios" é o canal principal. Os outros são conversas privadas dos sócios com um convidado (ex.: o contabilista).

  get canais() {
    const f = path.join(this.dir, "canais.json");
    const mt = this.#mtime(f);
    if (mt !== this._canaisMtime) {
      this._canais = this.#readJson(f, []);
      this._canaisMtime = mt;
    }
    return [{ id: "socios", nome: "Sócios" }, ...this._canais];
  }

  getCanal(id) {
    return this.canais.find((c) => c.id === id) || null;
  }

  /** Cria (ou devolve, se já existe) um canal. id: letras minúsculas, números e hífenes. */
  addCanal({ id, nome }) {
    const limpo = String(id || nome || "")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30);
    if (!limpo) throw new Error("nome do canal em falta");
    const existente = this.getCanal(limpo);
    if (existente) return existente;
    const canal = { id: limpo, nome: String(nome || id).trim().slice(0, 40) || limpo, criadoEm: new Date().toISOString() };
    const lista = this.canais.slice(1);
    lista.push(canal);
    const f = path.join(this.dir, "canais.json");
    this.#writeJson(f, lista);
    this._canais = lista;
    this._canaisMtime = this.#mtime(f);
    return canal;
  }

  /** Canal de um membro convidado ("socios" se não tiver canal próprio). Os sócios veem todos. */
  static canalDe(member) {
    return member.role === "socio" ? null : member.canal || "socios";
  }

  // ---------- mensagens ----------

  addMessage({ authorId, authorName, kind = "humano", text, replyTo = null, anexo = null, soSocios = false, canal = "socios", brainstorm = null }) {
    const msg = {
      id: newId(),
      at: new Date().toISOString(),
      authorId,
      authorName,
      kind, // "humano" | "claude" | "sistema"
      text: String(text).slice(0, 8000),
      replyTo,
    };
    if (soSocios) msg.soSocios = true; // alertas do conselheiro: convidados não veem
    if (canal && canal !== "socios") msg.canal = canal; // sem campo = canal dos sócios
    if (brainstorm) msg.brainstorm = brainstorm; // ligação a uma sessão de brainstorming (só sócios)
    if (anexo) msg.anexo = anexo; // { id, nome, tipo, categoria, tamanho, previas }
    this.messages.push(msg);
    fs.appendFileSync(this.messagesFile, JSON.stringify(msg) + "\n", { mode: 0o600 });
    return msg;
  }

  /** Pode este membro ver esta mensagem? */
  static podeVer(member, msg) {
    if (member.role === "socio") return true;
    if ((msg.canal || "socios") !== Store.canalDe(member)) return false;
    if (msg.soSocios) return false;
    return !member.seesFrom || msg.at >= member.seesFrom;
  }

  /** Mensagens de um canal que um membro pode ver (convidados: só o seu canal e, no dos sócios, só desde que entraram). */
  visibleTo(member, { before = null, limit = 200, canal = "socios" } = {}) {
    const c = member.role === "socio" ? canal : Store.canalDe(member);
    let list = this.messages.filter((m) => (m.canal || "socios") === c && Store.podeVer(member, m));
    if (before) list = list.filter((m) => m.at < before);
    return list.slice(-limit);
  }

  recent(limit) {
    return this.messages.slice(-limit);
  }

  // ---------- uso do Claude (para o limite mensal) ----------

  addUsage(costUsd) {
    const month = new Date().toISOString().slice(0, 7);
    this.usage[month] = (this.usage[month] || 0) + costUsd;
    this.#writeJson(this.usageFile, this.usage);
  }

  monthUsage() {
    return this.usage[new Date().toISOString().slice(0, 7)] || 0;
  }
}
