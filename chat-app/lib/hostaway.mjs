// Ligação ao Hostaway (PMS e motor de reservas da Sabi Stays).
// O site mostra as casas, a disponibilidade e o preço vindos do Hostaway; o hóspede reserva e paga
// no Booking Website do Hostaway. A chave da API fica só no servidor (/etc/sabi-chat.env).
//
// Variáveis:
//   HOSTAWAY_CONTA            ID da conta Hostaway (Settings → Hostaway API → Account ID)
//   HOSTAWAY_CHAVE            chave da API (Settings → Hostaway API → Create)
//   HOSTAWAY_RESERVA_URL      endereço do Booking Website para reservar uma casa, com marcadores
//                             {id} {entrada} {saida} {hospedes}. Ex.:
//                             https://reservar.sabi-stays.com/listings/{id}?start={entrada}&end={saida}&numberOfGuests={hospedes}
//   HOSTAWAY_WEBHOOK_SENHA    palavra-passe dos webhooks (a mesma posta no Hostaway, utilizador "sabi")
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const API = process.env.HOSTAWAY_API || "https://api.hostaway.com/v1";
const CACHE_CASAS_MS = 10 * 60_000;
const CACHE_CAL_MS = 5 * 60_000;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

export function dataValida(s) {
  if (!DATA.test(String(s || ""))) return false;
  const d = new Date(s + "T12:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
export const somarDias = (d, n) => new Date(new Date(d + "T12:00:00Z").getTime() + n * 86400_000).toISOString().slice(0, 10);
export const noitesEntre = (a, b) => Math.round((new Date(b + "T12:00:00Z") - new Date(a + "T12:00:00Z")) / 86400_000);
/** Hoje em Cabo Verde (UTC-1). */
export const hoje = () => new Date(Date.now() - 60 * 60_000).toISOString().slice(0, 10);

const textoSimples = (s, max) =>
  String(s ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\r/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

export class Hostaway {
  constructor(dir, { conta = process.env.HOSTAWAY_CONTA, chave = process.env.HOSTAWAY_CHAVE, fetcher = fetch } = {}) {
    this.conta = String(conta || "").trim();
    this.chave = String(chave || "").trim();
    this.fetch = fetcher;
    this.ficheiroToken = path.join(dir, "hostaway-token.json");
    this.token = null;
    try {
      const t = JSON.parse(fs.readFileSync(this.ficheiroToken, "utf8"));
      if (t.conta === this.conta && t.expira > Date.now() + 86400_000) this.token = t;
    } catch {}
    this.casasCache = null; // { at, casas }
    this.calCache = new Map(); // id -> { at, dias }
    this.reservaUrl = process.env.HOSTAWAY_RESERVA_URL || "";
  }

  get ligado() {
    return Boolean(this.conta && this.chave);
  }

  async #obterToken(forcar = false) {
    if (this.token && !forcar) return this.token.access_token;
    const corpo = new URLSearchParams({ grant_type: "client_credentials", client_id: this.conta, client_secret: this.chave, scope: "general" });
    const r = await this.fetch(`${API}/accessTokens`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Cache-control": "no-cache" },
      body: corpo,
      signal: AbortSignal.timeout(20_000),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.access_token) throw Object.assign(new Error("Hostaway recusou a chave da API (ver HOSTAWAY_CONTA e HOSTAWAY_CHAVE)"), { status: 502 });
    // Os tokens do Hostaway duram muito tempo (expires_in em segundos); guardar para não pedir outro a cada arranque.
    this.token = { access_token: d.access_token, expira: Date.now() + Number(d.expires_in || 86400) * 1000, conta: this.conta };
    try {
      fs.writeFileSync(this.ficheiroToken, JSON.stringify(this.token), { mode: 0o600 });
    } catch {}
    return this.token.access_token;
  }

  async #pedido(caminho, { method = "GET", body = null } = {}, tentativa = 0) {
    if (!this.ligado) throw Object.assign(new Error("reservas ainda não ligadas"), { status: 503, codigo: "desligado" });
    const token = await this.#obterToken(tentativa > 0);
    const r = await this.fetch(`${API}${caminho}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Cache-control": "no-cache", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    if (r.status === 403 || r.status === 401) {
      if (tentativa === 0) return this.#pedido(caminho, { method, body }, 1);
    }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.status === "fail") {
      console.error("Hostaway", method, caminho, r.status, String(d.message || "").slice(0, 200));
      throw Object.assign(new Error("o sistema de reservas não respondeu; tenta daqui a pouco"), { status: 502 });
    }
    return d.result;
  }

  // ----- casas -----

  /** Versão pública de um anúncio do Hostaway (só o que o site precisa). */
  static casaPublica(l) {
    const fotos = (Array.isArray(l.listingImages) ? l.listingImages : [])
      .slice()
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((f) => ({ url: String(f.url || ""), legenda: textoSimples(f.caption || f.airbnbCaption, 120) }))
      .filter((f) => /^https:\/\//.test(f.url))
      .slice(0, 30);
    const comodidades = (Array.isArray(l.listingAmenities) ? l.listingAmenities : []).map((a) => textoSimples(a.amenityName, 40)).filter(Boolean).slice(0, 40);
    return {
      id: Number(l.id),
      nome: textoSimples(l.externalListingName || l.name, 100),
      zona: textoSimples([l.city || "", l.state || ""].filter(Boolean)[0] || "", 60),
      descricao: textoSimples(l.description, 4000),
      resumo: textoSimples(l.description, 4000).split(/\n|(?<=\.)\s/)[0].slice(0, 180),
      hospedes: num(l.personCapacity) ?? num(l.guestsIncluded),
      quartos: num(l.bedroomsNumber),
      camas: num(l.bedsNumber),
      wc: num(l.bathroomsNumber),
      precoBase: num(l.price),
      moeda: String(l.currencyCode || "EUR").slice(0, 3),
      limpeza: num(l.cleaningFee),
      minNoites: num(l.minNights) ?? 1,
      checkin: num(l.checkInTimeStart),
      checkout: num(l.checkOutTime),
      lat: num(l.lat),
      lng: num(l.lng),
      fotos,
      comodidades,
    };
  }

  async casas({ fresco = false } = {}) {
    if (!fresco && this.casasCache && Date.now() - this.casasCache.at < CACHE_CASAS_MS) return this.casasCache.casas;
    const lista = await this.#pedido("/listings?limit=200&includeResources=1");
    const casas = (Array.isArray(lista) ? lista : [])
      .filter((l) => !l.isArchived)
      .map(Hostaway.casaPublica)
      .filter((c) => c.id && c.nome);
    this.casasCache = { at: Date.now(), casas };
    return casas;
  }

  async casa(id) {
    const c = (await this.casas()).find((x) => x.id === Number(id));
    if (!c) throw Object.assign(new Error("casa não encontrada"), { status: 404, codigo: "casa" });
    return c;
  }

  // ----- disponibilidade e preço -----

  /** Dias dos próximos ~12 meses: { data, livre, preco, minNoites }. */
  async calendario(id) {
    const casa = await this.casa(id);
    const c = this.calCache.get(casa.id);
    if (c && Date.now() - c.at < CACHE_CAL_MS) return c.dias;
    const de = hoje();
    const ate = somarDias(de, 365);
    const r = await this.#pedido(`/listings/${casa.id}/calendar?startDate=${de}&endDate=${ate}`);
    const dias = (Array.isArray(r) ? r : [])
      .filter((d) => dataValida(d.date))
      .map((d) => ({ data: d.date, livre: Number(d.isAvailable) === 1 && (!d.status || d.status === "available"), preco: num(d.price), minNoites: num(d.minimumStay) }));
    this.calCache.set(casa.id, { at: Date.now(), dias });
    return dias;
  }

  /** Verifica as datas e pede o preço ao Hostaway. Lança erro com `codigo` se não for possível. */
  async cotacao(id, { entrada, saida, hospedes = 2 }) {
    const casa = await this.casa(id);
    if (!dataValida(entrada) || !dataValida(saida)) throw Object.assign(new Error("datas inválidas"), { status: 400, codigo: "datas" });
    const n = noitesEntre(entrada, saida);
    if (n < 1) throw Object.assign(new Error("a saída tem de ser depois da entrada"), { status: 400, codigo: "datas" });
    if (entrada < hoje()) throw Object.assign(new Error("essa data já passou"), { status: 400, codigo: "datas" });
    hospedes = Math.max(1, Math.min(30, Math.round(Number(hospedes) || 1)));
    if (casa.hospedes && hospedes > casa.hospedes) throw Object.assign(new Error(`máximo de ${casa.hospedes} hóspedes`), { status: 400, codigo: "hospedes", max: casa.hospedes });
    const dias = new Map((await this.calendario(casa.id)).map((d) => [d.data, d]));
    let d = entrada;
    for (let i = 0; i < n; i++, d = somarDias(d, 1)) {
      const dia = dias.get(d);
      if (!dia || !dia.livre) throw Object.assign(new Error("a casa não está livre em todas essas noites"), { status: 409, codigo: "ocupada" });
    }
    const minimo = dias.get(entrada)?.minNoites || casa.minNoites || 1;
    if (n < minimo) throw Object.assign(new Error(`estadia mínima de ${minimo} noites nestas datas`), { status: 400, codigo: "minimo", minimo });
    let total = null;
    let componentes = [];
    try {
      const p = await this.#pedido(`/listings/${casa.id}/calendar/priceDetails`, { method: "POST", body: { startingDate: entrada, endingDate: saida, numberOfGuests: hospedes } });
      total = num(p?.totalPrice);
      componentes = (Array.isArray(p?.components) ? p.components : [])
        .filter((c) => c.isIncludedInTotalPrice !== 0 && num(c.total))
        .map((c) => ({ nome: textoSimples(c.title || c.name, 60), valor: num(c.total) }));
    } catch {
      // Sem preço exato: somar as noites do calendário + limpeza (o valor final é sempre o do checkout).
    }
    if (total === null) {
      let soma = 0;
      d = entrada;
      for (let i = 0; i < n; i++, d = somarDias(d, 1)) soma += dias.get(d)?.preco ?? casa.precoBase ?? 0;
      total = Math.round((soma + (casa.limpeza || 0)) * 100) / 100;
      componentes = [];
    }
    return { casa: casa.id, entrada, saida, noites: n, hospedes, total, moeda: casa.moeda, componentes, reservar: this.linkReserva(casa.id, { entrada, saida, hospedes }) };
  }

  linkReserva(id, { entrada = "", saida = "", hospedes = "" } = {}) {
    if (!this.reservaUrl) return null;
    return this.reservaUrl
      .replace(/\{id\}/g, encodeURIComponent(id))
      .replace(/\{entrada\}/g, encodeURIComponent(entrada))
      .replace(/\{saida\}/g, encodeURIComponent(saida))
      .replace(/\{hospedes\}/g, encodeURIComponent(hospedes));
  }

  // ----- webhooks (avisos de reservas novas no chat dos sócios) -----

  static webhookValido(req, senha = process.env.HOSTAWAY_WEBHOOK_SENHA) {
    if (!senha) return false;
    const m = String(req.headers.authorization || "").match(/^Basic\s+(.+)$/i);
    if (!m) return false;
    const recebido = Buffer.from(Buffer.from(m[1], "base64").toString("utf8").split(":").slice(1).join(":"));
    const esperado = Buffer.from(senha);
    return recebido.length === esperado.length && crypto.timingSafeEqual(recebido, esperado);
  }

  /** Resume um evento de reserva do Hostaway num texto para os sócios (ou null se não interessar). */
  static textoWebhook(ev) {
    const tipo = String(ev?.event || "");
    const r = ev?.data || {};
    if (ev?.object && ev.object !== "reservation") return null;
    if (!/reservation\.(created|updated)/.test(tipo) && !r.arrivalDate) return null;
    const bruto = String(r.channelName || "").toLowerCase();
    const canal = /airbnb/.test(bruto) ? "Airbnb" : /booking/.test(bruto) ? "Booking.com" : /vrbo|homeaway/.test(bruto) ? "Vrbo" : /expedia/.test(bruto) ? "Expedia" : !bruto || /direct|website|hostaway/.test(bruto) ? "pelo nosso site" : textoSimples(r.channelName, 30);
    const nome = textoSimples(r.guestName || [r.guestFirstName, r.guestLastName].filter(Boolean).join(" ") || "hóspede", 80);
    const casa = textoSimples(r.listingName || `casa ${r.listingMapId || ""}`, 80);
    const fmt = (d) => (dataValida(d) ? new Intl.DateTimeFormat("pt-PT", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(d + "T12:00:00Z")) : "?");
    const total = num(r.totalPrice);
    const valor = total !== null ? ` · ${new Intl.NumberFormat("pt-PT", { style: "currency", currency: String(r.currency || "EUR").slice(0, 3) }).format(total)}` : "";
    const pessoas = num(r.numberOfGuests) ? ` · ${r.numberOfGuests} hóspedes` : "";
    const estado = String(r.status || "");
    if (tipo === "reservation.updated") {
      if (!/cancel/i.test(estado)) return null; // só avisar alterações que importam: cancelamentos
      return `🚫 Reserva cancelada (${canal}): ${nome}, ${casa}, ${fmt(r.arrivalDate)} → ${fmt(r.departureDate)}${valor}`;
    }
    const pendente = /pending|inquiry|awaiting/i.test(estado) ? " (a aguardar confirmação no Hostaway)" : "";
    return `🏠 Nova reserva (${canal})${pendente}: ${nome}, ${casa}, ${fmt(r.arrivalDate)} → ${fmt(r.departureDate)}${pessoas}${valor}`;
  }
}
