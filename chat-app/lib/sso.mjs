// Entrada única a partir do portal Sabi Stays Ops.
//
// O portal (já com sessão iniciada) gera um bilhete de curta duração, assinado com o segredo
// partilhado PORTAL_SSO_SECRET, e abre <chat>/sso?t=<bilhete> (normalmente dentro de um iframe).
// O chat confirma a assinatura, procura o membro ligado a esse utilizador do portal
// (`sabi-chat ligar-portal <nome> <email>`) e abre-lhe uma sessão normal.
//
// Formato do bilhete:  v1.<payload base64url>.<assinatura base64url>
//   payload  = JSON {"sub": "<email no portal>", "exp": <segundos unix>, "jti": "<aleatório>"}
//   assinatura = HMAC-SHA256(segredo, "v1." + <payload base64url>)
import crypto from "node:crypto";

const DURACAO_MAX_S = 120;

export class PortalSso {
  constructor({ segredo = "", origem = "" } = {}) {
    this.segredo = String(segredo || "");
    // Origem do portal (ex.: https://portal.sabi-stays.com), para o deixar mostrar o chat num iframe.
    this.origem = String(origem || "").replace(/\/$/, "");
    this.usados = new Map(); // jti -> exp (cada bilhete só serve uma vez)
  }

  get ativo() {
    return this.segredo.length >= 32;
  }

  /** Devolve o email do portal se o bilhete for válido; senão null. */
  verificar(bilhete, agora = Date.now()) {
    if (!this.ativo) return null;
    const partes = String(bilhete || "").split(".");
    if (partes.length !== 3 || partes[0] !== "v1" || partes[1].length > 2000) return null;
    const esperado = crypto.createHmac("sha256", this.segredo).update(`v1.${partes[1]}`).digest();
    let recebido;
    try { recebido = Buffer.from(partes[2], "base64url"); } catch { return null; }
    if (recebido.length !== esperado.length || !crypto.timingSafeEqual(recebido, esperado)) return null;
    let p;
    try { p = JSON.parse(Buffer.from(partes[1], "base64url").toString("utf8")); } catch { return null; }
    const s = Math.floor(agora / 1000);
    if (!p || typeof p.sub !== "string" || !Number.isFinite(p.exp) || typeof p.jti !== "string" || !p.jti) return null;
    if (p.exp < s || p.exp > s + DURACAO_MAX_S) return null;
    for (const [j, e] of this.usados) if (e < s) this.usados.delete(j);
    if (this.usados.has(p.jti)) return null;
    this.usados.set(p.jti, p.exp);
    return p.sub.trim().toLowerCase();
  }

  /** Gera um bilhete (usado nos testes e como referência para o portal). */
  static assinar(segredo, sub, { duracaoS = 60, agora = Date.now() } = {}) {
    const payload = Buffer.from(JSON.stringify({ sub, exp: Math.floor(agora / 1000) + duracaoS, jti: crypto.randomBytes(12).toString("hex") })).toString("base64url");
    const sig = crypto.createHmac("sha256", segredo).update(`v1.${payload}`).digest("base64url");
    return `v1.${payload}.${sig}`;
  }
}
