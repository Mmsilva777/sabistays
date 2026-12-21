// Contador de visitas do site, sem cookies e sem guardar IPs.
// Cada página vista fica numa linha de visitas.jsonl: data, página, de onde veio (Google, Facebook, campanha…),
// telemóvel ou computador e a língua do navegador. Para contar pessoas diferentes num dia usa-se um código
// tirado do IP + navegador com um "sal" que muda todos os dias e só existe em memória: no dia seguinte
// já não é possível ligar o código a ninguém.
import fs from "node:fs";
import crypto from "node:crypto";

const ROBOS = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|headless|lighthouse|monitor|uptime|curl|wget|python|node-fetch|axios|go-http|java\/|httpclient|scrapy/i;
const FUSO = "Europe/Lisbon";

/** Data (AAAA-MM-DD) em Lisboa. */
export function diaDe(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
export function horaEm(d = new Date()) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: FUSO, hour: "2-digit", hourCycle: "h23" }).format(d));
}

/** Nome simples da origem a partir do domínio que mandou a visita. */
export function nomeDaOrigem(host) {
  const h = String(host || "").toLowerCase().replace(/^www\./, "");
  if (!h) return "direto";
  if (/(^|\.)google\./.test(h)) return "Google";
  if (/(^|\.)bing\.com$/.test(h)) return "Bing";
  if (/duckduckgo\.com$/.test(h)) return "DuckDuckGo";
  if (/(^|\.)(facebook\.com|fb\.com|fb\.me)$/.test(h) || h === "l.facebook.com" || h === "m.facebook.com") return "Facebook";
  if (/(^|\.)instagram\.com$/.test(h)) return "Instagram";
  if (/(^|\.)(whatsapp\.com|wa\.me)$/.test(h)) return "WhatsApp";
  if (/(^|\.)linkedin\.com$|lnkd\.in$/.test(h)) return "LinkedIn";
  if (/(^|\.)(t\.co|twitter\.com|x\.com)$/.test(h)) return "X";
  if (/(^|\.)youtube\.com$/.test(h)) return "YouTube";
  if (/(^|\.)tiktok\.com$/.test(h)) return "TikTok";
  return h;
}

export class Visitas {
  constructor(ficheiro, { hostsDoSite = [] } = {}) {
    this.ficheiro = ficheiro;
    this.hostsDoSite = new Set(hostsDoSite);
    this.sal = { dia: "", valor: "" };
  }

  #codigoVisitante(req, dia, ip) {
    if (this.sal.dia !== dia) this.sal = { dia, valor: crypto.randomBytes(16).toString("hex") };
    return crypto.createHash("sha256").update(`${this.sal.valor}|${ip}|${req.headers["user-agent"] || ""}`).digest("hex").slice(0, 12);
  }

  /** Regista uma página vista (só páginas HTML pedidas por pessoas). Devolve o registo ou null. */
  registar(req, url, pagina, ip) {
    const ua = String(req.headers["user-agent"] || "");
    if (!ua || ROBOS.test(ua)) return null;
    const proposito = String(req.headers["sec-purpose"] || req.headers["purpose"] || "");
    if (/prefetch|prerender/i.test(proposito)) return null;
    const agora = new Date();
    const dia = diaDe(agora);
    let refHost = "";
    try { refHost = req.headers.referer ? new URL(req.headers.referer).hostname.toLowerCase() : ""; } catch {}
    const interna = refHost && this.hostsDoSite.has(refHost);
    const q = url.searchParams;
    const campanha = q.get("utm_source") || q.get("ref") || "";
    const registo = {
      at: agora.toISOString(),
      dia,
      pagina,
      origem: (campanha ? capitalizar(campanha) : interna ? "interna" : nomeDaOrigem(refHost)).slice(0, 60),
      campanha: [q.get("utm_medium"), q.get("utm_campaign")].filter(Boolean).join(" · ").slice(0, 80) || undefined,
      dispositivo: /Mobi|Android|iPhone|iPod/i.test(ua) ? "telemóvel" : /iPad|Tablet/i.test(ua) ? "tablet" : "computador",
      lingua: String(req.headers["accept-language"] || "").split(",")[0].trim().slice(0, 10) || undefined,
      v: this.#codigoVisitante(req, dia, ip),
    };
    try { fs.appendFileSync(this.ficheiro, JSON.stringify(registo) + "\n", { mode: 0o600 }); } catch (e) { console.error("visitas:", e.message); }
    return registo;
  }

  ler(desdeDia = "") {
    let txt = "";
    try { txt = fs.readFileSync(this.ficheiro, "utf8"); } catch { return []; }
    const out = [];
    for (const l of txt.split("\n")) {
      if (!l) continue;
      try { const r = JSON.parse(l); if (!desdeDia || r.dia >= desdeDia) out.push(r); } catch {}
    }
    return out;
  }

  /** Resumo entre dois dias (inclusive). */
  resumo(desdeDia, ateDia = desdeDia) {
    const lista = this.ler(desdeDia).filter((r) => r.dia <= ateDia);
    const contar = (f, so = () => true) => {
      const m = new Map();
      for (const r of lista) if (so(r)) m.set(f(r), (m.get(f(r)) || 0) + 1);
      return [...m].sort((a, b) => b[1] - a[1]);
    };
    // Origem e aparelho contam-se por visitante (a primeira página de cada um no dia).
    const primeiras = new Map();
    for (const r of lista) if (!primeiras.has(r.dia + r.v)) primeiras.set(r.dia + r.v, r);
    const entradas = [...primeiras.values()];
    const porVisitante = (f) => {
      const m = new Map();
      for (const r of entradas) m.set(f(r), (m.get(f(r)) || 0) + 1);
      return [...m].sort((a, b) => b[1] - a[1]);
    };
    return {
      desde: desdeDia, ate: ateDia,
      paginasVistas: lista.length,
      visitantes: primeiras.size,
      origens: porVisitante((r) => (r.origem === "interna" ? "direto" : r.origem)),
      paginas: contar((r) => r.pagina),
      dispositivos: porVisitante((r) => r.dispositivo),
      linguas: porVisitante((r) => (r.lingua || "?").slice(0, 2).toLowerCase()),
      campanhas: porVisitante((r) => r.campanha || "").filter(([c]) => c),
    };
  }

  csv() {
    const colunas = ["at", "pagina", "origem", "campanha", "dispositivo", "lingua", "v"];
    const esc = (v) => {
      let s = String(v ?? "");
      if (/^[=+\-@]/.test(s)) s = "'" + s;
      return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return "\ufeff" + [colunas.join(";"), ...this.ler().map((r) => colunas.map((c) => esc(r[c])).join(";"))].join("\n");
  }
}

function capitalizar(s) {
  const nomes = { facebook: "Facebook", fb: "Facebook", instagram: "Instagram", ig: "Instagram", google: "Google", whatsapp: "WhatsApp", wa: "WhatsApp", linkedin: "LinkedIn", tiktok: "TikTok", youtube: "YouTube", email: "Email", newsletter: "Email" };
  return nomes[String(s).toLowerCase()] || String(s);
}

const NOMES_PAGINAS = {
  "/": "Início (PT)", "/en/": "Início (EN)", "/it/": "Início (IT)",
  "/gestao-alojamento-ilha-do-sal.html": "Gestão no Sal (PT)", "/en/holiday-rental-management-sal.html": "Gestão no Sal (EN)", "/it/gestione-affitti-brevi-sal.html": "Gestão no Sal (IT)",
  "/guia-arrendar-casa-ilha-do-sal.html": "Guia proprietários (PT)", "/en/guide-renting-out-your-home-in-sal.html": "Guia proprietários (EN)", "/it/guida-affittare-casa-sal.html": "Guia proprietários (IT)",
  "/privacidade.html": "Privacidade", "/obrigado.html": "Obrigado (inscrição)",
};

/** Texto curto para o chat dos sócios. */
export function textoResumo(r, semana) {
  if (!r.paginasVistas) return `📊 Site ontem (${r.desde}): sem visitas.` + (semana ? ` Últimos 7 dias: ${semana.visitantes} visitantes.` : "");
  const lista = (pares, n = 4, nome = (x) => x) => pares.slice(0, n).map(([k, v]) => `${nome(k)} ${v}`).join(", ");
  const linhas = [
    `📊 Site ontem (${r.desde}): ${r.visitantes} ${r.visitantes === 1 ? "visitante" : "visitantes"}, ${r.paginasVistas} páginas vistas.`,
    `De onde: ${lista(r.origens)}.`,
    `Páginas: ${lista(r.paginas, 4, (p) => NOMES_PAGINAS[p] || p)}.`,
    `Aparelho: ${lista(r.dispositivos, 3)}. Língua do navegador: ${lista(r.linguas, 4)}.`,
  ];
  if (r.campanhas.length) linhas.push(`Campanhas: ${lista(r.campanhas, 3)}.`);
  if (semana) linhas.push(`Últimos 7 dias: ${semana.visitantes} visitantes, ${semana.paginasVistas} páginas.`);
  return linhas.join("\n");
}
