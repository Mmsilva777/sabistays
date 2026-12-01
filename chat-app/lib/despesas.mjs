// Despesas da empresa: cada sócio aponta o que pagou (do seu bolso ou da conta da empresa).
// Totais por sócio, por mês e por categoria, e acertos para que todos fiquem com a mesma parte.
// Só os sócios têm acesso: os convidados nunca veem nada disto.
import fs from "node:fs";
import path from "node:path";
import { newId } from "./store.mjs";

// O escudo cabo-verdiano tem câmbio fixo com o euro.
export const CVE_POR_EUR = 110.265;
export const MOEDAS = ["EUR", "CVE"];
export const CATEGORIAS = [
  "Constituição e legal",
  "Contabilidade",
  "Marketing e publicidade",
  "Website e software",
  "Deslocações e viagens",
  "Equipamento e material",
  "Casas e manutenção",
  "Telefone e internet",
  "Outros",
];
// Despesas que se repetem (ex.: renda, software, contabilista). Meses entre cada lançamento.
export const RECORRENCIAS = { mensal: 1, trimestral: 3, semestral: 6, anual: 12 };
export const NOME_RECORRENCIA = { mensal: "todos os meses", trimestral: "a cada 3 meses", semestral: "a cada 6 meses", anual: "todos os anos" };

/** Soma n meses a uma data AAAA-MM-DD, mantendo o dia (ou o último dia do mês, se não existir). */
export function somarMeses(data, n, dia = Number(data.slice(8, 10))) {
  const [a, m] = data.split("-").map(Number);
  const total = a * 12 + (m - 1) + n;
  const ano = Math.floor(total / 12);
  const mes = (total % 12) + 1;
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return `${ano}-${String(mes).padStart(2, "0")}-${String(Math.min(dia, ultimo)).padStart(2, "0")}`;
}

// "empresa" = pago com dinheiro da empresa (não conta para os acertos entre sócios).
export const EMPRESA = "empresa";

const MAX = 20_000;
const limpar = (s, max) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const arred = (n) => Math.round(n * 100) / 100;

export function emEur(valor, moeda) {
  return moeda === "CVE" ? valor / CVE_POR_EUR : valor;
}

export class Despesas {
  constructor(dir) {
    this.ficheiro = path.join(dir, "despesas.json");
    try {
      this.data = JSON.parse(fs.readFileSync(this.ficheiro, "utf8"));
    } catch {
      this.data = { despesas: [] };
    }
    if (!Array.isArray(this.data.despesas)) this.data.despesas = [];
  }

  guardar() {
    const tmp = this.ficheiro + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    fs.renameSync(tmp, this.ficheiro);
  }

  get lista() {
    return this.data.despesas;
  }

  get(id) {
    return this.data.despesas.find((d) => d.id === id) || null;
  }

  /** Valida e normaliza os campos (para criar ou editar). `socios`: lista de membros sócios. */
  #campos(dados, socios, base = {}) {
    const valor = Number(String(dados.valor ?? base.valor ?? "").toString().replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(valor) || valor <= 0 || valor > 100_000_000) throw new Error("valor inválido");
    const moeda = MOEDAS.includes(dados.moeda) ? dados.moeda : base.moeda || "EUR";
    const data = String(dados.data ?? base.data ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number.isNaN(new Date(data + "T12:00:00Z").getTime())) throw new Error("data inválida");
    if (data > new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10)) throw new Error("a data não pode ser no futuro");
    const tipo = (dados.tipo ?? base.tipo) === "acerto" ? "acerto" : "despesa";
    const pagoPor = String(dados.pagoPor ?? base.pagoPor ?? "");
    const ehSocio = (id) => socios.some((s) => s.id === id);
    if (!(ehSocio(pagoPor) || (tipo === "despesa" && pagoPor === EMPRESA))) throw new Error("escolhe quem pagou");
    const out = { tipo, valor: arred(valor), moeda, data, pagoPor };
    if (tipo === "acerto") {
      const para = String(dados.para ?? base.para ?? "");
      if (!ehSocio(para) || para === pagoPor) throw new Error("escolhe a quem foi pago o acerto");
      out.para = para;
      out.descricao = limpar(dados.descricao ?? base.descricao ?? "", 200) || "Acerto entre sócios";
      out.categoria = null;
    } else {
      out.descricao = limpar(dados.descricao ?? base.descricao, 200);
      if (!out.descricao) throw new Error("falta a descrição");
      const cat = dados.categoria ?? base.categoria;
      out.categoria = CATEGORIAS.includes(cat) ? cat : "Outros";
    }
    out.notas = limpar(dados.notas ?? base.notas ?? "", 500);
    // Recorrência (só despesas, e não nas cópias lançadas automaticamente).
    if (tipo === "despesa" && !base.origem) {
      const freq = dados.recorrencia !== undefined ? dados.recorrencia : base.recorrencia?.freq ?? null;
      if (freq && !RECORRENCIAS[freq]) throw new Error("repetição inválida");
      if (freq) {
        const ate = String((dados.recorrenciaAte !== undefined ? dados.recorrenciaAte : base.recorrencia?.ate) || "").slice(0, 10) || null;
        if (ate && (!/^\d{4}-\d{2}-\d{2}$/.test(ate) || ate < data)) throw new Error("a data de fim da repetição tem de ser depois da primeira");
        const mudouInicio = !base.recorrencia || base.data !== data || base.recorrencia.freq !== freq;
        out.recorrencia = {
          freq,
          ate,
          ativa: true,
          ultima: mudouInicio ? data : base.recorrencia.ultima,
        };
      } else out.recorrencia = null;
    }
    return out;
  }

  criar(dados, { autor, socios, recibo = null }) {
    if (this.data.despesas.length >= MAX) throw new Error("demasiadas despesas registadas");
    const d = {
      id: newId(),
      ...this.#campos(dados, socios),
      recibo,
      registadoPor: autor.id,
      registadoPorNome: autor.name,
      at: new Date().toISOString(),
    };
    this.data.despesas.push(d);
    this.guardar();
    return d;
  }

  editar(id, dados, { socios, recibo }) {
    const d = this.get(id);
    if (!d) throw Object.assign(new Error("despesa não encontrada"), { status: 404 });
    Object.assign(d, this.#campos(dados, socios, d));
    if (recibo !== undefined) d.recibo = recibo;
    d.editadoAt = new Date().toISOString();
    this.guardar();
    return d;
  }

  /** Para de repetir uma despesa recorrente (as já lançadas ficam). */
  pararRecorrencia(id) {
    const d = this.get(id);
    if (!d?.recorrencia) throw Object.assign(new Error("esta despesa não se repete"), { status: 400 });
    d.recorrencia.ativa = false;
    d.recorrencia.paradaEm = new Date().toISOString();
    this.guardar();
    return d;
  }

  /** Lança as despesas recorrentes que já chegaram à data. Devolve as criadas. */
  lancarRecorrentes(hoje = new Date().toISOString().slice(0, 10)) {
    const criadas = [];
    let mudou = false;
    for (const d of this.data.despesas.slice()) {
      const r = d.recorrencia;
      if (!r?.ativa || d.tipo !== "despesa") continue;
      const dia = Number(d.data.slice(8, 10));
      for (let i = 0; i < 120; i++) {
        const proxima = somarMeses(r.ultima, RECORRENCIAS[r.freq], dia);
        if (proxima > hoje) break;
        if (r.ate && proxima > r.ate) break;
        const copia = {
          id: newId(),
          tipo: "despesa",
          valor: d.valor,
          moeda: d.moeda,
          data: proxima,
          pagoPor: d.pagoPor,
          descricao: d.descricao,
          categoria: d.categoria,
          notas: d.notas,
          recibo: null,
          origem: d.id,
          registadoPor: "auto",
          registadoPorNome: "Automático",
          at: new Date().toISOString(),
        };
        this.data.despesas.push(copia);
        criadas.push(copia);
        r.ultima = proxima;
      }
      // Chegou à data de fim: deixa de se repetir.
      if (r.ate && somarMeses(r.ultima, RECORRENCIAS[r.freq], dia) > r.ate) { r.ativa = false; mudou = true; }
    }
    if (criadas.length || mudou) this.guardar();
    return criadas;
  }

  /** Despesas recorrentes ativas, com o custo médio por mês em euros. */
  recorrentes() {
    return this.data.despesas
      .filter((d) => d.recorrencia?.ativa)
      .map((d) => ({
        id: d.id,
        descricao: d.descricao,
        categoria: d.categoria,
        valor: d.valor,
        moeda: d.moeda,
        pagoPor: d.pagoPor,
        freq: d.recorrencia.freq,
        ate: d.recorrencia.ate,
        proxima: somarMeses(d.recorrencia.ultima, RECORRENCIAS[d.recorrencia.freq], Number(d.data.slice(8, 10))),
        porMes: arred(emEur(d.valor, d.moeda) / RECORRENCIAS[d.recorrencia.freq]),
      }));
  }

  apagar(id) {
    const d = this.get(id);
    if (!d) throw Object.assign(new Error("despesa não encontrada"), { status: 404 });
    this.data.despesas = this.data.despesas.filter((x) => x.id !== id);
    this.guardar();
    return d;
  }

  /**
   * Totais (em euros, com o câmbio fixo) e acertos entre sócios.
   * Cada sócio deve suportar uma parte igual das despesas pagas pelos sócios;
   * o saldo positivo é o que os outros lhe devem.
   */
  resumo(socios, { mes = null } = {}) {
    const despesas = this.data.despesas.filter((d) => d.tipo !== "acerto");
    const doPeriodo = mes ? despesas.filter((d) => d.data.startsWith(mes)) : despesas;
    const total = arred(doPeriodo.reduce((n, d) => n + emEur(d.valor, d.moeda), 0));
    const porCategoria = {};
    const porMes = {};
    const porPagador = {};
    for (const d of doPeriodo) {
      const e = emEur(d.valor, d.moeda);
      porCategoria[d.categoria] = arred((porCategoria[d.categoria] || 0) + e);
      porPagador[d.pagoPor] = arred((porPagador[d.pagoPor] || 0) + e);
    }
    for (const d of despesas) {
      const m = d.data.slice(0, 7);
      porMes[m] = arred((porMes[m] || 0) + emEur(d.valor, d.moeda));
    }

    // Saldos de sempre (os acertos não dependem do mês escolhido).
    const ids = socios.map((s) => s.id);
    const pagoSocios = despesas.filter((d) => ids.includes(d.pagoPor));
    const totalSocios = pagoSocios.reduce((n, d) => n + emEur(d.valor, d.moeda), 0);
    const parte = ids.length ? totalSocios / ids.length : 0;
    const saldos = socios.map((s) => {
      const pagou = pagoSocios.filter((d) => d.pagoPor === s.id).reduce((n, d) => n + emEur(d.valor, d.moeda), 0);
      const acertos = this.data.despesas.filter((d) => d.tipo === "acerto");
      const enviou = acertos.filter((a) => a.pagoPor === s.id).reduce((n, a) => n + emEur(a.valor, a.moeda), 0);
      const recebeu = acertos.filter((a) => a.para === s.id).reduce((n, a) => n + emEur(a.valor, a.moeda), 0);
      return { id: s.id, nome: s.name, pagou: arred(pagou), parte: arred(parte), saldo: arred(pagou + enviou - recebeu - parte) };
    });

    // Transferências mínimas para pôr todos os saldos a zero.
    const devedores = saldos.filter((s) => s.saldo < -0.5).map((s) => ({ ...s, falta: -s.saldo })).sort((a, b) => b.falta - a.falta);
    const credores = saldos.filter((s) => s.saldo > 0.5).map((s) => ({ ...s, falta: s.saldo })).sort((a, b) => b.falta - a.falta);
    const acertos = [];
    let i = 0;
    let j = 0;
    while (i < devedores.length && j < credores.length) {
      const v = Math.min(devedores[i].falta, credores[j].falta);
      if (v >= 0.5) acertos.push({ de: devedores[i].id, deNome: devedores[i].nome, para: credores[j].id, paraNome: credores[j].nome, valor: arred(v) });
      devedores[i].falta -= v;
      credores[j].falta -= v;
      if (devedores[i].falta < 0.5) i++;
      if (credores[j].falta < 0.5) j++;
    }

    return {
      mes,
      total,
      totalCve: Math.round(total * CVE_POR_EUR),
      n: doPeriodo.length,
      porCategoria,
      porMes,
      porPagador,
      pagoEmpresa: arred(despesas.filter((d) => d.pagoPor === EMPRESA).reduce((n, d) => n + emEur(d.valor, d.moeda), 0)),
      saldos,
      acertos,
    };
  }

  /** CSV (separador ;, para o Excel em português abrir bem). */
  csv(nomeDe) {
    const esc = (v) => {
      const s = String(v ?? "");
      return /[";\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : "") + s.replace(/"/g, '""')}"` : s;
    };
    const num = (n) => String(n).replace(".", ",");
    const linhas = [["Data", "Tipo", "Descrição", "Categoria", "Valor", "Moeda", "Valor em EUR", "Pago por", "Para", "Notas", "Recibo", "Repete", "Registado por", "Registado em"]];
    for (const d of this.data.despesas.slice().sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0))) {
      linhas.push([
        d.data,
        d.tipo === "acerto" ? "Acerto entre sócios" : "Despesa",
        d.descricao,
        d.categoria || "",
        num(d.valor),
        d.moeda,
        num(arred(emEur(d.valor, d.moeda))),
        d.pagoPor === EMPRESA ? "Conta da empresa" : nomeDe(d.pagoPor),
        d.para ? nomeDe(d.para) : "",
        d.notas || "",
        d.recibo ? "sim" : "",
        d.recorrencia ? NOME_RECORRENCIA[d.recorrencia.freq] + (d.recorrencia.ativa ? "" : " (terminou)") : d.origem ? "lançamento automático" : "",
        d.registadoPorNome,
        d.at.slice(0, 16).replace("T", " "),
      ]);
    }
    return "﻿" + linhas.map((l) => l.map(esc).join(";")).join("\r\n") + "\r\n";
  }

  /** Texto curto para o Claude, quando é chamado no canal dos sócios. */
  paraClaude(socios, nomeDe) {
    if (!this.data.despesas.length) return "";
    const r = this.resumo(socios);
    const mesAtual = new Date().toISOString().slice(0, 7);
    const eur = (n) => `${n.toFixed(2)} €`;
    const ultimas = this.data.despesas
      .slice()
      .sort((a, b) => (a.data < b.data ? 1 : -1))
      .slice(0, 15)
      .map((d) =>
        d.tipo === "acerto"
          ? `- ${d.data}: acerto, ${nomeDe(d.pagoPor)} pagou ${d.valor} ${d.moeda} a ${nomeDe(d.para)}`
          : `- ${d.data}: ${d.descricao} (${d.categoria}), ${d.valor} ${d.moeda}, pago por ${d.pagoPor === EMPRESA ? "conta da empresa" : nomeDe(d.pagoPor)}`,
      );
    return [
      `Total de sempre: ${eur(r.total)} (${r.n} despesas). Este mês (${mesAtual}): ${eur(r.porMes[mesAtual] || 0)}.`,
      `Por categoria: ${Object.entries(r.porCategoria).map(([c, v]) => `${c} ${eur(v)}`).join("; ")}.`,
      `Saldos entre sócios (positivo = os outros devem-lhe): ${r.saldos.map((s) => `${s.nome} pagou ${eur(s.pagou)}, saldo ${eur(s.saldo)}`).join("; ")}.`,
      r.acertos.length ? `Acertos sugeridos: ${r.acertos.map((a) => `${a.deNome} paga ${eur(a.valor)} a ${a.paraNome}`).join("; ")}.` : "Contas entre sócios acertadas.",
      this.recorrentes().length
        ? `Despesas recorrentes ativas (lançadas sozinhas): ${this.recorrentes().map((x) => `${x.descricao} ${x.valor} ${x.moeda} ${NOME_RECORRENCIA[x.freq]}, próxima ${x.proxima}`).join("; ")}. Custo fixo ≈ ${eur(this.recorrentes().reduce((n, x) => n + x.porMes, 0))} por mês.`
        : "Sem despesas recorrentes.",
      `Últimas despesas:\n${ultimas.join("\n")}`,
    ].join("\n");
  }
}
