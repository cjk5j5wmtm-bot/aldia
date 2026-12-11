import { chargeFor } from "./charges";
import { addContract, type NewContractInput } from "./contracts";
import { normalize, splitTable, parseCurrency, parseDate, parseIndex, parseMoney } from "./import";
import { formatMoney, money, type Currency } from "./money";
import { addExpense } from "./operations";
import { allocate, assertOpen, recordPayment } from "./payments";
import { periodOf, type ISODate, type Period } from "./period";
import { addReceivablePlan, receivablesOf, recordCollection, splitInstallments, type ReceivableKind } from "./receivables";
import { audit, nextId } from "./store-ops";
import type { Expense, IndexName, PaymentMethod, Person, Store } from "./types";

/**
 * Importación de planillas para todas las secciones (contratos, propietarios, pagos, gastos y A cobrar).
 * 1. Busca la fila de encabezados (puede haber títulos arriba) y reconoce cada columna por su nombre,
 *    tolerando variantes ("Inquilino", "Locatario", "Nombre del inquilino"…).
 * 2. Si no se sabe qué planilla es, adivina el tipo por sus columnas.
 * 3. Arma una vista previa fila por fila con errores claros. Nunca inventa datos: lo que no entiende no se importa.
 * El mismo código corre en el navegador (vista previa) y en el servidor (al confirmar), así lo que se ve es lo que se guarda.
 */

export type SheetKind = "contratos" | "propietarios" | "pagos" | "gastos" | "a-cobrar";
export const SHEET_KINDS: SheetKind[] = ["contratos", "propietarios", "pagos", "gastos", "a-cobrar"];
/** Dónde se ve cada cosa después de importarla. */
export const SECTION_HREF: Record<SheetKind, string> = { contratos: "/contratos", propietarios: "/propietarios", pagos: "/cobranzas?ver=pagos", gastos: "/cierre", "a-cobrar": "/a-cobrar" };

export interface Field {
  key: string;
  label: string;
  /** Encabezados que reconocemos, ya normalizados (minúsculas, sin acentos ni signos). */
  aliases: string[];
}

/** Lo que hace falta saber de la cuenta para entender la planilla. Es liviano para mandarlo al navegador. */
export interface SheetContext {
  hoy: ISODate;
  contracts: { id: string; code: string; address: string; unit?: string; tenant: string; currency: Currency; active: boolean }[];
  people: { name: string; phone?: string; email?: string }[];
  contractCodes: string[];
  receivableKeys: string[];
  paymentKeys: string[];
  expenseKeys: string[];
  closedPeriods: string[];
}

export function sheetContext(store: Store, hoy: ISODate): SheetContext {
  const name = (id: string) => store.people.find((p) => p.id === id)?.name ?? "";
  return {
    hoy,
    contracts: store.contracts.filter((c) => c.status !== "archivado").map((c) => ({
      id: c.id, code: c.code, address: store.properties.find((p) => p.id === c.propertyId)?.address ?? "",
      unit: store.properties.find((p) => p.id === c.propertyId)?.unit, tenant: name(c.tenantIds[0]), currency: c.currency,
      active: c.status === "activo" && c.endDate >= hoy,
    })),
    people: store.people.map((p) => ({ name: p.name, phone: p.phone, email: p.email })),
    contractCodes: store.contracts.map((c) => c.code.toLowerCase()),
    receivableKeys: receivablesOf(store).map((r) => receivableKey(r.title, r.debtorName)),
    paymentKeys: store.payments.filter((p) => p.status !== "anulado").map((p) => p.dedupeKey),
    expenseKeys: store.expenses.filter((e) => e.status !== "descartado").map((e) => expenseDupKey(e.contractId, e.description, e.amount.cents, e.date)),
    closedPeriods: store.closes.map((c) => c.period),
  };
}

export interface SheetRow {
  /** Fila de la planilla (como la ve el usuario en Excel). */
  line: number;
  /** Lo que se va a guardar. Sin input, la fila no se importa. */
  input?: unknown;
  errors: string[];
  /** Avisos que no frenan la importación. */
  notes: string[];
  /** Celdas para la vista previa, en el orden de previewHeaders. */
  cells: string[];
  /** Para pagos y gastos: contratos posibles cuando no se pudo saber cuál es (vacío = ninguno coincide). */
  pickContract?: string[];
  /** Ya estaba cargado: se saltea sin error. */
  duplicate?: boolean;
}

export interface SheetParse {
  kind: SheetKind;
  headerRow: number;
  headers: string[];
  mapping: Record<string, number>;
  /** Datos obligatorios sin columna, por nombre. */
  missing: string[];
  previewHeaders: string[];
  rows: SheetRow[];
}

export interface ParseOptions {
  /** Columna elegida a mano para cada dato (-1 = no usar). Pisa al reconocimiento automático. */
  mapping?: Record<string, number>;
  headerRow?: number;
  /** Contrato elegido a mano para una fila (pagos y gastos), por número de fila. */
  contractFor?: Record<number, string>;
}

type Get = (key: string) => string;
interface Rec { line: number; get: Get; has: (key: string) => boolean }

interface KindDef {
  kind: SheetKind;
  /** "contratos", "pagos"… para los textos. */
  plural: string;
  singular: string;
  fields: Field[];
  /** Cada grupo necesita al menos una columna reconocida. */
  required: string[][];
  previewHeaders: string[];
  /** Columnas que solo tiene este tipo de planilla: ayudan a adivinar el tipo. */
  signature: string[];
  parse: (recs: Rec[], ctx: SheetContext, opts: ParseOptions) => SheetRow[];
  apply: (store: Store, input: unknown, actor: string, hoy: ISODate) => string | void;
  template: string[][];
}

// ── Reconocimiento de columnas ──

export function headerScore(header: string, aliases: string[]): number {
  const h = normalize(header);
  if (!h) return 0;
  let best = 0;
  for (const a of aliases) {
    if (h === a) return 100;
    if (h.startsWith(`${a} `)) best = Math.max(best, 80 - Math.min(10, h.length - a.length) / 2);
    else if (a.length >= 4 && ` ${h} `.includes(` ${a} `)) best = Math.max(best, 60 - Math.min(10, h.length - a.length) / 2);
  }
  return best;
}

/** Asigna cada dato a la columna que mejor coincide; una columna sirve para un solo dato. */
export function autoMap(headers: string[], fields: Field[]): Record<string, number> {
  const cand: { key: string; col: number; score: number; order: number }[] = [];
  fields.forEach((f, order) => headers.forEach((h, col) => {
    const score = headerScore(h, f.aliases);
    if (score > 0) cand.push({ key: f.key, col, score, order });
  }));
  cand.sort((a, b) => b.score - a.score || a.col - b.col || a.order - b.order);
  const out: Record<string, number> = {};
  const used = new Set<number>();
  for (const c of cand) {
    if (out[c.key] !== undefined || used.has(c.col)) continue;
    out[c.key] = c.col;
    used.add(c.col);
  }
  return out;
}

/** La fila de encabezados es la que más columnas reconocidas tiene entre las primeras 15 (puede haber títulos arriba). */
export function locateHeader(table: string[][], fields: Field[]): { row: number; mapping: Record<string, number> } {
  let best = { row: 0, mapping: {} as Record<string, number>, n: -1 };
  table.slice(0, 15).forEach((r, row) => {
    const mapping = autoMap(r, fields);
    const n = Object.keys(mapping).length;
    if (n > best.n) best = { row, mapping, n };
  });
  return { row: best.row, mapping: best.mapping };
}

/** Qué tipo de planilla parece, de más a menos probable. */
export function detectKind(table: string[][]): { kind: SheetKind; score: number }[] {
  return SHEET_KINDS.map((kind) => {
    const def = DEFS[kind];
    const { mapping } = locateHeader(table, def.fields);
    const ok = def.required.filter((g) => g.some((k) => mapping[k] !== undefined)).length;
    const score = (ok / def.required.length) * 10 + Object.keys(mapping).length + def.signature.filter((k) => mapping[k] !== undefined).length * 2;
    return { kind, score };
  }).sort((a, b) => b.score - a.score);
}

export function parseSheet(kind: SheetKind, table: string[][], ctx: SheetContext, opts: ParseOptions = {}): SheetParse {
  const def = DEFS[kind];
  const located = locateHeader(table, def.fields);
  const headerRow = opts.headerRow ?? located.row;
  const headers = table[headerRow] ?? [];
  const mapping = opts.headerRow !== undefined && opts.headerRow !== located.row ? autoMap(headers, def.fields) : { ...located.mapping };
  for (const [k, v] of Object.entries(opts.mapping ?? {})) {
    if (v < 0) delete mapping[k];
    else {
      for (const other of Object.keys(mapping)) if (mapping[other] === v) delete mapping[other];
      mapping[k] = v;
    }
  }
  const label = (k: string) => def.fields.find((f) => f.key === k)?.label ?? k;
  const missing = def.required.filter((g) => !g.some((k) => mapping[k] !== undefined)).map((g) => g.map(label).join(" o "));
  const base: SheetParse = { kind, headerRow, headers, mapping, missing, previewHeaders: def.previewHeaders, rows: [] };
  if (missing.length) return base;
  const recs: Rec[] = table.slice(headerRow + 1).map((r, i) => ({
    line: headerRow + i + 2,
    get: (k: string) => (mapping[k] === undefined ? "" : (r[mapping[k]] ?? "").trim()),
    has: (k: string) => mapping[k] !== undefined,
  })).filter((rec) => {
    const vals = Object.keys(mapping).map(rec.get).filter(Boolean);
    // Filas vacías y renglones de totales no son datos.
    return vals.length > 0 && !vals.some((v) => /^(total|totales|subtotal)\b/.test(normalize(v)));
  });
  base.rows = def.parse(recs, ctx, opts);
  return base;
}

export interface ApplyResult { added: number; duplicates: number; failed: string[]; notes: string[] }

/** Guarda las filas válidas. Cada fila es independiente: si una falla, las demás se guardan igual. */
export function applySheet(store: Store, parsed: SheetParse, actor: string, hoy: ISODate): ApplyResult {
  const def = DEFS[parsed.kind];
  const out: ApplyResult = { added: 0, duplicates: 0, failed: [], notes: [] };
  for (const r of parsed.rows) {
    if (r.duplicate) { out.duplicates++; continue; }
    if (!r.input) { out.failed.push(`fila ${r.line}`); continue; }
    const snapshot = JSON.stringify(store);
    try {
      const note = def.apply(store, r.input, actor, hoy);
      if (note) out.notes.push(`Fila ${r.line}: ${note}`);
      out.added++;
    } catch (e) {
      Object.assign(store, JSON.parse(snapshot));
      out.failed.push(`fila ${r.line} (${e instanceof Error ? e.message : "error"})`);
    }
  }
  if (out.added) audit(store, actor, `importó ${def.plural} desde una planilla`, "importación", parsed.kind, `${out.added} fila(s)`);
  return out;
}

export const kindLabel = (k: SheetKind) => DEFS[k].plural;
export const kindSingular = (k: SheetKind) => DEFS[k].singular;
export const kindFields = (k: SheetKind) => DEFS[k].fields;
export const kindRequired = (k: SheetKind) => DEFS[k].required;
export const kindTemplate = (k: SheetKind) => DEFS[k].template;

// ── Lectura de valores ──

const num = (raw: string) => {
  const v = raw.replace(",", ".").replace(/[%\s]/g, "");
  return v === "" ? NaN : Number(v);
};

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Mes: "11/2026", "2026-11", "noviembre 2026", "nov-26", "Noviembre" (año de la fecha de referencia) o una fecha. */
export function parsePeriodText(raw: string, refDate: ISODate): Period | null {
  const v = normalize(raw.replace(/[/.-]/g, " "));
  if (!v) return null;
  let m = /^(\d{4}) (\d{1,2})$/.exec(v);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${m[2].padStart(2, "0")}`;
  m = /^(\d{1,2}) (\d{4}|\d{2})$/.exec(v);
  if (m && +m[1] >= 1 && +m[1] <= 12) return `${m[2].length === 2 ? `20${m[2]}` : m[2]}-${m[1].padStart(2, "0")}`;
  m = /^([a-z]+)(?: de)?(?: (\d{4}|\d{2}))?$/.exec(v);
  if (m) {
    const w = m[1] === "set" || m[1] === "setiembre" ? "sep" : m[1];
    const idx = w.length >= 3 ? MONTHS.findIndex((x) => x.startsWith(w)) : -1;
    if (idx >= 0) {
      const y = m[2] ? (m[2].length === 2 ? `20${m[2]}` : m[2]) : refDate.slice(0, 4);
      return `${y}-${String(idx + 1).padStart(2, "0")}`;
    }
  }
  const d = parseDate(raw);
  return d ? periodOf(d) : null;
}

export function parseMethod(raw: string): PaymentMethod {
  const v = normalize(raw);
  if (!v) return "otro";
  if (/mercado ?pago|^mp\b/.test(v)) return "mercado_pago";
  if (/efectivo|cash|contado|caja/.test(v)) return "efectivo";
  if (/transf|banco|cbu|cvu|deposito/.test(v)) return "transferencia";
  return "otro";
}

/** Columnas "Pagada" o "Cobrado": sí/no, una fecha o un importe. null = nada cobrado; undefined = no se entiende. */
export function parsePaid(raw: string): { full: boolean; cents?: number; date?: ISODate } | null | undefined {
  const v = normalize(raw);
  if (!v || ["no", "pendiente", "debe", "impaga", "impago", "0", "-"].includes(v)) return null;
  if (["si", "x", "ok", "pagada", "pagado", "cobrada", "cobrado", "abonada", "abonado"].includes(v) || raw.trim() === "✓" || raw.trim() === "✔") return { full: true };
  const d = /^\d{5}$/.test(v) ? null : parseDate(raw);
  if (d) return { full: true, date: d };
  const cents = parseMoney(raw);
  if (cents !== null) return cents > 0 ? { full: false, cents } : null;
  return undefined;
}

// ── Buscar el contrato de una fila (pagos y gastos) ──

const tokens = (s: string) => normalize(s).split(" ").filter((t) => t.length >= 3);
const sameName = (a: string, b: string) => {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.length || !tb.length) return false;
  const [small, big] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  return small.every((t) => big.includes(t));
};
const STREET_WORDS = new Set(["av", "avda", "avenida", "calle", "pasaje", "pje", "bv", "boulevard", "n", "nro", "numero", "piso", "depto", "dto", "dpto"]);
const addrNorm = (s: string) => normalize(s).split(" ").filter((w) => w && !STREET_WORDS.has(w)).join(" ");
const sameAddress = (input: string, c: SheetContext["contracts"][number]) => {
  const v = addrNorm(input);
  if (v.length < 4) return false;
  const full = addrNorm(`${c.address} ${c.unit ?? ""}`);
  const addr = addrNorm(c.address);
  return v === full || v === addr || full.startsWith(`${v} `) || (addr.length >= 6 && v.startsWith(`${addr} `));
};

export function findContracts(ctx: SheetContext, q: { code?: string; address?: string; tenant?: string; text?: string }): string[] {
  const list = ctx.contracts;
  if (q.code) {
    const hit = list.filter((c) => c.code.toLowerCase() === q.code!.trim().toLowerCase());
    if (hit.length) return hit.map((c) => c.id);
  }
  const sets: string[][] = [];
  if (q.address) sets.push(list.filter((c) => sameAddress(q.address!, c)).map((c) => c.id));
  if (q.tenant) sets.push(list.filter((c) => sameName(q.tenant!, c.tenant)).map((c) => c.id));
  if (!sets.length && q.text) {
    // Extracto bancario: el nombre del inquilino suele estar dentro del detalle.
    const t = ` ${normalize(q.text)} `;
    sets.push(list.filter((c) => {
      const tk = tokens(c.tenant);
      return tk.length > 0 && (t.includes(` ${normalize(c.tenant)} `) || (tk.length >= 2 && tk.every((x) => t.includes(` ${x} `))));
    }).map((c) => c.id));
  }
  if (!sets.length) return [];
  let ids = sets[0];
  for (const s of sets.slice(1)) {
    const both = ids.filter((x) => s.includes(x));
    ids = both.length ? both : ids.length === 1 ? ids : s.length === 1 ? s : both;
  }
  // Si hay varios y uno solo está vigente, es ese.
  if (ids.length > 1) {
    const act = ids.filter((id) => list.find((c) => c.id === id)?.active);
    if (act.length === 1) return act;
  }
  return ids;
}

function resolveContract(rec: Rec, ctx: SheetContext, opts: ParseOptions, errors: string[]): { contract?: SheetContext["contracts"][number]; pick?: string[] } {
  const manual = opts.contractFor?.[rec.line];
  if (manual) {
    const c = ctx.contracts.find((x) => x.id === manual);
    if (c) return { contract: c };
  }
  const q = { code: rec.get("code"), address: [rec.get("address"), rec.get("unit")].filter(Boolean).join(" "), tenant: rec.get("tenant"), text: rec.get("detail") };
  if (!q.code && !q.address && !q.tenant && !q.text) {
    errors.push("No dice de qué contrato es: elegilo.");
    return { pick: [] };
  }
  const ids = findContracts(ctx, q);
  if (ids.length === 1) return { contract: ctx.contracts.find((c) => c.id === ids[0]) };
  const who = q.code || q.tenant || q.address || q.text;
  errors.push(ids.length ? `Hay ${ids.length} contratos que coinciden con "${who}": elegí cuál.` : `No encontré el contrato de "${who}": elegilo.`);
  return { pick: ids };
}

const dmy = (d: ISODate) => d.split("-").reverse().join("/");
const contractLabel = (c: SheetContext["contracts"][number]) => `${c.code} · ${c.tenant || c.address}`;

// ── Contratos ──

const CONTRACT_FIELDS: Field[] = [
  { key: "code", label: "Código", aliases: ["codigo", "cod", "contrato", "nro contrato", "numero de contrato", "n contrato", "id", "n", "nro", "numero"] },
  { key: "address", label: "Dirección", aliases: ["direccion", "propiedad", "domicilio", "inmueble", "calle", "direccion de la propiedad", "ubicacion"] },
  { key: "unit", label: "Piso/depto", aliases: ["piso", "depto", "departamento", "unidad", "piso depto", "piso y depto", "uf", "dpto"] },
  { key: "tenant", label: "Inquilino", aliases: ["inquilino", "locatario", "inquilinos", "nombre del inquilino", "inquilino nombre", "arrendatario"] },
  { key: "tenantPhone", label: "Teléfono inquilino", aliases: ["telefono inquilino", "tel inquilino", "celular inquilino", "whatsapp inquilino", "telefono del inquilino", "cel inquilino", "telefono locatario", "cel locatario", "celular locatario"] },
  { key: "owner", label: "Propietario", aliases: ["propietario", "dueno", "locador", "propietarios", "nombre del propietario", "duenos", "arrendador"] },
  { key: "ownerPhone", label: "Teléfono propietario", aliases: ["telefono propietario", "tel propietario", "celular propietario", "telefono dueno", "telefono del propietario", "cel propietario", "telefono locador", "cel locador", "celular locador"] },
  { key: "shares", label: "Participación", aliases: ["participacion", "porcentaje propietario", "porcentajes", "parte"] },
  { key: "rent", label: "Alquiler", aliases: ["alquiler", "monto", "importe", "precio", "alquiler inicial", "valor", "canon", "monto alquiler", "valor alquiler", "alquiler mensual"] },
  { key: "currency", label: "Moneda", aliases: ["moneda"] },
  { key: "dueDay", label: "Día de vencimiento", aliases: ["vencimiento", "dia de vencimiento", "vence", "dia vencimiento", "dia de pago", "vence el dia", "dia"] },
  { key: "startDate", label: "Inicio", aliases: ["inicio", "fecha de inicio", "fecha inicio", "desde", "comienzo", "inicio contrato", "inicio del contrato"] },
  { key: "endDate", label: "Fin", aliases: ["fin", "fecha de fin", "fecha fin", "hasta", "finalizacion", "vencimiento del contrato", "vencimiento contrato", "fin contrato", "fin del contrato"] },
  { key: "index", label: "Índice", aliases: ["indice", "actualizacion", "ajuste", "indice de actualizacion", "tipo de ajuste"] },
  { key: "everyMonths", label: "Cada cuántos meses", aliases: ["cada cuantos meses", "cada", "frecuencia", "periodicidad", "meses entre aumentos", "aumento cada", "frecuencia de ajuste"] },
  { key: "commission", label: "Comisión %", aliases: ["comision", "comision %", "honorarios", "comision de administracion", "honorarios %"] },
  { key: "notes", label: "Notas", aliases: ["notas", "observaciones", "nota", "comentarios", "obs"] },
];

function parseContractRec(rec: Rec, ctx: SheetContext, seenCodes: Set<string>): SheetRow {
  const { get } = rec;
  const errors: string[] = [];
  const address = get("address"), tenant = get("tenant"), ownerRaw = get("owner"), rentRaw = get("rent");
  const cells = [[address, get("unit")].filter(Boolean).join(", "), tenant, ownerRaw, rentRaw];
  if (!address) errors.push("Falta la dirección.");
  if (!tenant) errors.push("Falta el inquilino.");
  if (!ownerRaw) errors.push("Falta el propietario.");
  const rentCents = parseMoney(rentRaw);
  if (!rentCents) errors.push(rentRaw ? `No entiendo el alquiler "${rentRaw}".` : "Falta el alquiler.");
  const currency = parseCurrency(get("currency"), rentRaw);
  if (!currency) errors.push(`Moneda desconocida "${get("currency")}": usá Pesos o Dólares.`);
  const dueRaw = get("dueDay");
  const dueDay = /^\d{1,2}$/.test(dueRaw) ? Number(dueRaw) : (parseDate(dueRaw) ? Number(parseDate(dueRaw)!.slice(8)) : NaN);
  if (!(dueDay >= 1 && dueDay <= 31)) errors.push(dueRaw ? `El día de vencimiento "${dueRaw}" tiene que ser un número del 1 al 31.` : "Falta el día de vencimiento.");
  const startDate = parseDate(get("startDate"));
  const endDate = parseDate(get("endDate"));
  if (!startDate) errors.push(get("startDate") ? `No entiendo la fecha de inicio "${get("startDate")}" (usá dd/mm/aaaa).` : "Falta la fecha de inicio.");
  if (!endDate) errors.push(get("endDate") ? `No entiendo la fecha de fin "${get("endDate")}" (usá dd/mm/aaaa).` : "Falta la fecha de fin.");
  if (startDate && endDate && endDate <= startDate) errors.push("La fecha de fin es anterior a la de inicio.");
  const idx = parseIndex(get("index"));
  const every = num(get("everyMonths"));
  if (idx !== "none" && !(Number.isInteger(every) && every >= 1 && every <= 36)) errors.push("Tiene índice pero falta cada cuántos meses aumenta (1 a 36).");
  const commissionRaw = get("commission");
  let commissionPct = commissionRaw ? num(commissionRaw) : 0;
  // Excel guarda "5%" como 0,05 cuando la celda tiene formato de porcentaje.
  if (commissionPct > 0 && commissionPct < 1 && !commissionRaw.includes("%")) commissionPct = Math.round(commissionPct * 10000) / 100;
  if (!(commissionPct >= 0 && commissionPct <= 100)) errors.push(`No entiendo la comisión "${commissionRaw}".`);
  // Varios dueños: "Ana Ruiz / Juan Paz", con "50 / 50" en Participación (si no, partes iguales).
  const names = ownerRaw.split(/\s*[/;]\s*/).filter(Boolean);
  const pcts = get("shares").split(/\s*[/;]\s*/).filter(Boolean).map(num);
  let shares = names.map(() => Math.round(10000 / Math.max(1, names.length)) / 100);
  if (names.length > 1 && pcts.length === names.length && pcts.every((p) => p > 0)) shares = pcts;
  if (names.length > 1) shares[shares.length - 1] = Math.round((100 - shares.slice(0, -1).reduce((a, b) => a + b, 0)) * 100) / 100;
  const phones = get("ownerPhone").split(/\s*[/;]\s*/);
  const code = get("code");
  const dup = !!code && (ctx.contractCodes.includes(code.toLowerCase()) || seenCodes.has(code.toLowerCase()));
  if (code) seenCodes.add(code.toLowerCase());
  if (errors.length) return { line: rec.line, errors, notes: [], cells };
  const input: NewContractInput = {
    code: code || undefined,
    address, unit: get("unit") || undefined,
    tenantName: tenant, tenantPhone: get("tenantPhone") || undefined,
    owners: names.map((name, k) => ({ name, phone: phones[k] || undefined, sharePct: shares[k] })),
    startDate: startDate!, endDate: endDate!, currency: currency!, rentCents: rentCents!, dueDay,
    commissionPct, commissionPaidBy: "propietario",
    adjustment: idx === "none" ? null : { index: idx as IndexName, everyMonths: every, clauseText: get("index") || undefined },
    lateFee: null,
    notes: get("notes") || undefined,
  };
  cells[3] = formatMoney(money(rentCents!, currency!));
  return { line: rec.line, errors, notes: [], cells, input, duplicate: dup || undefined };
}

// ── Propietarios ──

export interface OwnerImport { name: string; phone?: string; email?: string }

const OWNER_FIELDS: Field[] = [
  { key: "name", label: "Nombre", aliases: ["propietario", "nombre", "nombre y apellido", "apellido y nombre", "dueno", "locador", "propietarios", "nombre completo", "razon social", "titular"] },
  { key: "phone", label: "Teléfono", aliases: ["telefono", "tel", "celular", "whatsapp", "cel", "movil", "telefono propietario"] },
  { key: "email", label: "Mail", aliases: ["mail", "email", "e mail", "correo", "correo electronico"] },
];

// ── Pagos ──

export interface PaymentImport { contractId: string; currency: Currency; cents: number; date: ISODate; period: Period; method: PaymentMethod; reference?: string; note: string }

const PAYMENT_FIELDS: Field[] = [
  { key: "date", label: "Fecha", aliases: ["fecha", "fecha de pago", "fecha pago", "fecha de cobro", "fecha cobro", "pagado el", "cobrado el", "dia de pago", "fecha valor"] },
  { key: "amount", label: "Importe", aliases: ["importe", "monto", "importe pagado", "monto pagado", "pagado", "pago", "pago", "cobrado", "importe cobrado", "ingreso", "credito", "haber", "abono", "abonado", "pago"] },
  { key: "code", label: "Contrato", aliases: ["contrato", "codigo", "cod", "nro contrato", "codigo contrato"] },
  { key: "address", label: "Propiedad", aliases: ["propiedad", "direccion", "domicilio", "inmueble", "unidad funcional"] },
  { key: "unit", label: "Piso/depto", aliases: ["piso", "depto", "departamento", "unidad", "piso depto", "dpto"] },
  { key: "tenant", label: "Inquilino", aliases: ["inquilino", "locatario", "pagador", "quien pago", "nombre", "nombre y apellido", "cliente", "ordenante"] },
  { key: "detail", label: "Detalle", aliases: ["detalle", "descripcion", "leyenda", "movimiento"] },
  { key: "period", label: "Mes", aliases: ["mes", "periodo", "mes que paga", "corresponde a", "mes abonado", "mes de alquiler"] },
  { key: "method", label: "Medio", aliases: ["medio", "medio de pago", "forma de pago", "forma", "metodo", "via"] },
  { key: "reference", label: "Referencia", aliases: ["referencia", "comprobante", "nro de operacion", "n de operacion", "numero de operacion", "operacion", "nro comprobante", "recibo"] },
  { key: "currency", label: "Moneda", aliases: ["moneda"] },
];

// ── Gastos ──

export interface ExpenseImport { contractId: string; currency: Currency; cents: number; date: ISODate; period: Period; description: string; category: Expense["category"]; bornBy: Expense["bornBy"]; provider?: string; reference?: string }

const EXPENSE_FIELDS: Field[] = [
  { key: "description", label: "Descripción", aliases: ["descripcion", "concepto", "detalle", "gasto", "motivo", "trabajo", "que fue", "item"] },
  { key: "amount", label: "Importe", aliases: ["importe", "monto", "costo", "total", "valor", "precio", "gasto $"] },
  { key: "date", label: "Fecha", aliases: ["fecha", "fecha del gasto", "fecha de pago", "fecha factura"] },
  { key: "code", label: "Contrato", aliases: ["contrato", "codigo", "cod", "nro contrato"] },
  { key: "address", label: "Propiedad", aliases: ["propiedad", "direccion", "domicilio", "inmueble", "edificio"] },
  { key: "unit", label: "Piso/depto", aliases: ["piso", "depto", "departamento", "unidad", "piso depto", "dpto", "uf"] },
  { key: "tenant", label: "Inquilino", aliases: ["inquilino", "locatario"] },
  { key: "category", label: "Categoría", aliases: ["categoria", "tipo", "rubro", "tipo de gasto"] },
  { key: "bornBy", label: "Lo paga", aliases: ["lo paga", "a cargo de", "a cargo", "paga", "quien paga", "lo asume", "asume", "cargo", "imputar a", "se descuenta a"] },
  { key: "provider", label: "Proveedor", aliases: ["proveedor", "empresa", "prestador", "quien lo hizo", "contratista"] },
  { key: "period", label: "Mes", aliases: ["mes", "periodo", "mes de liquidacion", "liquidacion"] },
  { key: "reference", label: "Factura", aliases: ["factura", "comprobante", "nro factura", "n factura", "referencia"] },
];

function parseCategory(raw: string, description: string): Expense["category"] | null {
  const v = normalize(raw);
  const pick = (t: string): Expense["category"] | null =>
    /expensa/.test(t) ? "expensas"
      : /arreglo|reparac|plomer|gasista|electricist|pintur|cerrajer|rotura/.test(t) ? "arreglo"
      : /manten|limpieza|jardin|fumigac|ascensor/.test(t) ? "mantenimiento"
      : /servicio|luz|gas\b|agua|aysa|edenor|edesur|metrogas|abl|internet|telefono|impuesto|tasa/.test(t) ? "servicio"
      : /otro/.test(t) ? "otro" : null;
  if (v) return pick(v) ?? "otro";
  return pick(normalize(description)) ?? "otro";
}

function parseBornBy(raw: string): Expense["bornBy"] | null {
  const v = normalize(raw);
  if (!v || /propietario|dueno|locador/.test(v)) return "propietario";
  if (/inquilino|locatario/.test(v)) return "inquilino";
  return null;
}

export const expenseDupKey = (contractId: string, description: string, cents: number, date: ISODate) => `${contractId}|${normalize(description)}|${cents}|${date}`;

// ── A cobrar ──

export interface ReceivableImport {
  kind: ReceivableKind; title: string; debtorName: string; debtorPhone?: string; currency: Currency; notes?: string;
  installments: { dueDate: ISODate; cents: number }[];
  collected: { cents: number; date: ISODate }[];
}

export const receivableKey = (title: string, debtor: string) => `${normalize(title)}|${normalize(debtor)}`;

const RECEIVABLE_FIELDS: Field[] = [
  { key: "title", label: "Concepto", aliases: ["concepto", "operacion", "detalle", "descripcion", "que se vendio", "propiedad", "inmueble", "lote", "unidad"] },
  { key: "debtor", label: "Quién paga", aliases: ["deudor", "comprador", "cliente", "quien paga", "nombre", "nombre y apellido", "apellido y nombre", "debe", "titular"] },
  { key: "phone", label: "Teléfono", aliases: ["telefono", "tel", "celular", "whatsapp", "cel"] },
  { key: "kind", label: "Tipo", aliases: ["tipo", "tipo de operacion"] },
  { key: "currency", label: "Moneda", aliases: ["moneda"] },
  { key: "total", label: "Importe", aliases: ["importe", "monto", "total", "precio", "monto total", "importe total", "saldo", "saldo a cobrar", "a cobrar", "valor", "precio total"] },
  { key: "installmentAmount", label: "Valor de la cuota", aliases: ["valor cuota", "importe cuota", "monto cuota", "valor de la cuota", "importe de la cuota", "monto de la cuota"] },
  { key: "count", label: "Cantidad de cuotas", aliases: ["cuotas", "cantidad de cuotas", "cant cuotas", "n de cuotas", "nro de cuotas", "plan", "pagos"] },
  { key: "installmentNo", label: "N° de cuota", aliases: ["cuota", "n cuota", "nro cuota", "numero de cuota", "cuota n", "cuota nro"] },
  { key: "due", label: "Vencimiento", aliases: ["vencimiento", "vence", "fecha de vencimiento", "primer vencimiento", "fecha", "vto", "fecha vto", "fecha vencimiento", "vencimiento primera cuota"] },
  { key: "every", label: "Cada cuántos meses", aliases: ["cada cuantos meses", "frecuencia", "periodicidad", "cada"] },
  { key: "collected", label: "Cobrado", aliases: ["cobrado", "ya cobrado", "pagado", "abonado", "pagada", "cobrada", "monto cobrado", "estado", "pago"] },
  { key: "paidDate", label: "Fecha de cobro", aliases: ["fecha de cobro", "fecha de pago", "cobrado el", "pagado el", "fecha cobro", "fecha pago"] },
  { key: "notes", label: "Notas", aliases: ["notas", "observaciones", "nota", "comentarios", "obs"] },
];

function parseKind(raw: string): ReceivableKind {
  const v = normalize(raw);
  if (/comision|honorario/.test(v)) return "comision";
  if (!v || /venta|boleto|lote|cuota/.test(v)) return "venta";
  return "otro";
}

function parseEvery(raw: string): number | null {
  const v = normalize(raw);
  if (!v) return 1;
  const words: Record<string, number> = { mensual: 1, bimestral: 2, trimestral: 3, cuatrimestral: 4, semestral: 6, anual: 12 };
  for (const [w, n] of Object.entries(words)) if (v.includes(w)) return n;
  const n = Number(v.replace(/meses?/, "").trim());
  return Number.isInteger(n) && n >= 1 && n <= 24 ? n : null;
}

// ── Definiciones ──

const DEFS: Record<SheetKind, KindDef> = {
  contratos: {
    kind: "contratos", plural: "contratos", singular: "contrato",
    fields: CONTRACT_FIELDS,
    required: [["address"], ["tenant"], ["owner"], ["rent"], ["dueDay"], ["startDate"], ["endDate"]],
    previewHeaders: ["Propiedad", "Inquilino", "Propietario", "Alquiler"],
    signature: ["startDate", "endDate", "index", "dueDay"],
    parse: (recs, ctx) => { const seen = new Set<string>(); return recs.map((r) => parseContractRec(r, ctx, seen)); },
    apply: (store, input, actor) => { addContract(store, input as NewContractInput, actor); },
    template: [
      ["Código", "Dirección", "Piso/depto", "Inquilino", "Teléfono inquilino", "Propietario", "Teléfono propietario", "Alquiler", "Moneda", "Día de vencimiento", "Inicio", "Fin", "Índice", "Cada cuántos meses", "Comisión %"],
      ["", "Av. Rivadavia 1234", "3° B", "Laura Gómez", "11 5555 4444", "Carlos Pérez", "11 4444 3333", "650.000", "Pesos", "10", "01/03/2026", "28/02/2028", "IPC", "3", "5"],
    ],
  },

  propietarios: {
    kind: "propietarios", plural: "propietarios", singular: "propietario",
    fields: OWNER_FIELDS,
    required: [["name"]],
    previewHeaders: ["Nombre", "Teléfono", "Mail"],
    signature: ["email"],
    parse: (recs, ctx) => {
      const seen = new Set<string>();
      return recs.map((r) => {
        const name = r.get("name"), phone = r.get("phone"), email = r.get("email");
        const errors: string[] = [];
        const notes: string[] = [];
        if (!name) errors.push("Falta el nombre.");
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push(`El mail "${email}" no parece válido.`);
        const cells = [name, phone, email];
        if (errors.length) return { line: r.line, errors, notes, cells };
        const k = normalize(name);
        const existing = ctx.people.find((p) => normalize(p.name) === k);
        const changes = existing && ((phone && phone !== existing.phone) || (email && email !== existing.email));
        const dup = seen.has(k) || (!!existing && !changes);
        seen.add(k);
        if (existing && changes) notes.push("Ya existe: se actualizan sus datos.");
        return { line: r.line, errors, notes, cells, input: { name, phone: phone || undefined, email: email || undefined } satisfies OwnerImport, duplicate: dup || undefined };
      });
    },
    apply: (store, input, actor) => {
      const o = input as OwnerImport;
      const found = store.people.find((p) => normalize(p.name) === normalize(o.name));
      if (found) {
        if (o.phone) found.phone = o.phone;
        if (o.email) found.email = o.email;
        audit(store, actor, "actualizó datos de una persona", "persona", found.id, o.name);
        return;
      }
      const p: Person = { id: nextId(store, "per"), orgId: store.org.id, name: o.name.trim(), phone: o.phone, email: o.email };
      store.people.push(p);
      audit(store, actor, "cargó una persona", "persona", p.id, o.name);
    },
    template: [["Nombre", "Teléfono", "Mail"], ["Carlos Pérez", "11 4444 3333", "carlos@ejemplo.com"]],
  },

  pagos: {
    kind: "pagos", plural: "pagos", singular: "pago",
    fields: PAYMENT_FIELDS,
    required: [["date"], ["amount"], ["code", "address", "tenant", "detail"]],
    previewHeaders: ["Fecha", "De quién", "Mes", "Importe"],
    signature: ["method", "reference"],
    parse: (recs, ctx, opts) => {
      const seen = new Set<string>();
      return recs.map((r) => {
        const errors: string[] = [];
        const rawAmount = r.get("amount");
        const date = parseDate(r.get("date"));
        const who = r.get("code") || r.get("tenant") || [r.get("address"), r.get("unit")].filter(Boolean).join(" ") || r.get("detail");
        const cells = [r.get("date"), who, r.get("period"), rawAmount];
        if (!date) errors.push(r.get("date") ? `No entiendo la fecha "${r.get("date")}".` : "Falta la fecha.");
        else cells[0] = dmy(date);
        const cents = parseMoney(rawAmount.replace(/^-/, ""));
        if (!cents) errors.push(rawAmount ? `No entiendo el importe "${rawAmount}".` : "Falta el importe.");
        const { contract, pick } = resolveContract(r, ctx, opts, errors);
        if (contract) cells[1] = contractLabel(contract);
        const cur = r.get("currency") ? parseCurrency(r.get("currency")) : contract?.currency;
        if (contract && cur && cur !== contract.currency) errors.push(`El pago es en ${cur === "USD" ? "dólares" : "pesos"} y el contrato en ${contract.currency === "USD" ? "dólares" : "pesos"}.`);
        const period = r.get("period") ? parsePeriodText(r.get("period"), date ?? ctx.hoy) : date ? periodOf(date) : null;
        if (r.get("period") && !period) errors.push(`No entiendo el mes "${r.get("period")}" (usá 11/2026 o noviembre 2026).`);
        if (period) cells[2] = period.split("-").reverse().join("/");
        if (errors.length || !contract || !date || !cents || !period) return { line: r.line, errors, notes: [], cells, pickContract: pick };
        cells[3] = formatMoney(money(cents, contract.currency));
        const input: PaymentImport = {
          contractId: contract.id, currency: contract.currency, cents, date, period, method: parseMethod(r.get("method")),
          reference: r.get("reference") || undefined, note: `Importado · ${contract.code}${r.get("detail") ? ` · ${r.get("detail")}` : ""}`,
        };
        const key = paymentDupKey(input);
        const dup = ctx.paymentKeys.includes(key) || seen.has(key);
        seen.add(key);
        const notes = ctx.closedPeriods.includes(period) ? [`El mes ${cells[2]} está cerrado: el pago queda sin asignar.`] : [];
        return { line: r.line, errors, notes, cells, input, duplicate: dup || undefined };
      });
    },
    apply: (store, input, actor, hoy) => {
      const i = input as PaymentImport;
      const { payment, duplicate } = recordPayment(store, {
        amount: money(i.cents, i.currency), method: i.method, effectiveDate: i.date, reference: i.reference,
        source: "importado", status: "confirmado", payerNote: i.note,
      }, actor);
      if (duplicate) return "ya estaba cargado.";
      const c = store.contracts.find((x) => x.id === i.contractId)!;
      if (store.closes.some((x) => x.period === i.period)) return "el mes está cerrado, quedó sin asignar.";
      const charge = chargeFor(store, c, i.period, hoy);
      const room = charge.balance.cents - charge.informed.cents;
      if (room <= 0) return `el alquiler de ${i.period.split("-").reverse().join("/")} ya estaba pagado: quedó sin asignar para que lo revises.`;
      allocate(store, payment.id, c.id, i.period, Math.min(room, i.cents), actor, hoy);
      if (i.cents > room) return `pagó ${formatMoney(money(i.cents - room, i.currency))} de más: ese resto quedó sin asignar.`;
    },
    template: [["Fecha", "Inquilino", "Propiedad", "Mes", "Importe", "Medio", "Referencia"], ["05/11/2026", "Laura Gómez", "Av. Rivadavia 1234", "11/2026", "650.000", "Transferencia", ""]],
  },

  gastos: {
    kind: "gastos", plural: "gastos", singular: "gasto",
    fields: EXPENSE_FIELDS,
    required: [["description"], ["amount"], ["code", "address", "tenant"]],
    previewHeaders: ["Contrato", "Descripción", "Lo paga", "Importe"],
    signature: ["category", "bornBy", "provider"],
    parse: (recs, ctx, opts) => {
      const seen = new Set<string>();
      return recs.map((r) => {
        const errors: string[] = [];
        const description = r.get("description");
        const rawAmount = r.get("amount");
        const cells = [r.get("code") || r.get("address") || r.get("tenant"), description, r.get("bornBy") || "Propietario", rawAmount];
        if (!description) errors.push("Falta la descripción.");
        const cents = parseMoney(rawAmount.replace(/^-/, ""));
        if (!cents) errors.push(rawAmount ? `No entiendo el importe "${rawAmount}".` : "Falta el importe.");
        const date = r.get("date") ? parseDate(r.get("date")) : ctx.hoy;
        if (!date) errors.push(`No entiendo la fecha "${r.get("date")}".`);
        const bornBy = parseBornBy(r.get("bornBy"));
        if (!bornBy) errors.push(`"${r.get("bornBy")}": escribí Propietario o Inquilino.`);
        else cells[2] = bornBy === "propietario" ? "Propietario" : "Inquilino";
        const { contract, pick } = resolveContract(r, ctx, opts, errors);
        if (contract) cells[0] = contractLabel(contract);
        const period = r.get("period") ? parsePeriodText(r.get("period"), date ?? ctx.hoy) : date ? periodOf(date) : null;
        if (r.get("period") && !period) errors.push(`No entiendo el mes "${r.get("period")}".`);
        if (period && ctx.closedPeriods.includes(period)) errors.push(`El mes ${period.split("-").reverse().join("/")} ya está cerrado.`);
        if (errors.length || !contract || !cents || !date || !period || !bornBy) return { line: r.line, errors, notes: [], cells, pickContract: pick };
        cells[3] = formatMoney(money(cents, contract.currency));
        const input: ExpenseImport = {
          contractId: contract.id, currency: contract.currency, cents, date, period, description, bornBy,
          category: parseCategory(r.get("category"), description)!, provider: r.get("provider") || undefined, reference: r.get("reference") || undefined,
        };
        const key = expenseDupKey(contract.id, description, cents, date);
        const dup = ctx.expenseKeys.includes(key) || seen.has(key);
        seen.add(key);
        return { line: r.line, errors, notes: [], cells, input, duplicate: dup || undefined };
      });
    },
    apply: (store, input, actor) => {
      const i = input as ExpenseImport;
      assertOpen(store, i.period);
      const e = addExpense(store, {
        contractId: i.contractId, description: i.description, category: i.category, amount: money(i.cents, i.currency),
        date: i.date, bornBy: i.bornBy, period: i.period, provider: i.provider, reference: i.reference,
      }, actor);
      // Ya se revisó en la vista previa: entra confirmado para no tener que confirmar uno por uno.
      e.status = "confirmado";
    },
    template: [["Fecha", "Propiedad", "Descripción", "Categoría", "Importe", "Lo paga", "Proveedor"], ["12/11/2026", "Av. Rivadavia 1234", "Arreglo de canilla", "Arreglo", "45.000", "Propietario", "Plomería Sur"]],
  },

  "a-cobrar": {
    kind: "a-cobrar", plural: "operaciones a cobrar", singular: "operación",
    fields: RECEIVABLE_FIELDS,
    required: [["debtor", "title"], ["total", "installmentAmount"], ["due"]],
    previewHeaders: ["Concepto", "Quién paga", "Pagos", "Total", "Ya cobrado"],
    signature: ["count", "installmentNo", "installmentAmount", "every", "collected"],
    parse: (recs, ctx) => {
      // Las filas con el mismo concepto y deudor son cuotas de una misma operación.
      const groups = new Map<string, Rec[]>();
      for (const r of recs) {
        const k = `${normalize(r.get("title"))}|${normalize(r.get("debtor"))}|${normalize(r.get("currency"))}`;
        groups.set(k, [...(groups.get(k) ?? []), r]);
      }
      return [...groups.values()].map((rows) => {
        const first = rows[0];
        const errors: string[] = [];
        const notes: string[] = [];
        const debtor = first.get("debtor") || first.get("title");
        const title = first.get("title") || `Operación de ${debtor}`;
        if (!first.get("title")) notes.push("Sin concepto: le pusimos el nombre de quien paga.");
        const lines = rows.length > 1 ? `filas ${rows[0].line} a ${rows[rows.length - 1].line}` : "";
        const tag = (l: number, msg: string) => (rows.length > 1 ? `Fila ${l}: ${msg}` : msg);
        const curRaw = first.get("currency");
        const currency = parseCurrency(curRaw, first.get("total") || first.get("installmentAmount"));
        if (!currency) errors.push(`Moneda desconocida "${curRaw}": usá Pesos o Dólares.`);
        const installments: { dueDate: ISODate; cents: number }[] = [];
        const collected: { cents: number; date: ISODate }[] = [];
        if (rows.length === 1) {
          const r = first;
          const count = r.get("count") ? num(r.get("count")) : 1;
          if (!(Number.isInteger(count) && count >= 1 && count <= 120)) errors.push(`No entiendo la cantidad de cuotas "${r.get("count")}".`);
          const each = r.get("installmentAmount") ? parseMoney(r.get("installmentAmount")) : null;
          const total = r.get("total") ? parseMoney(r.get("total")) : each && count >= 1 ? each * count : null;
          if (!total) errors.push(r.get("total") ? `No entiendo el importe "${r.get("total")}".` : r.get("installmentAmount") ? `No entiendo el valor de la cuota "${r.get("installmentAmount")}".` : "Falta el importe.");
          const due = parseDate(r.get("due"));
          if (!due) errors.push(r.get("due") ? `No entiendo la fecha "${r.get("due")}" (usá dd/mm/aaaa).` : "Falta la fecha de vencimiento.");
          const every = parseEvery(r.get("every"));
          if (count > 1 && !every) errors.push(`No entiendo cada cuántos meses vence "${r.get("every")}".`);
          if (total && due && every && count >= 1 && count <= 120 && Number.isInteger(count)) {
            const amounts = each && !r.get("total") ? Array.from({ length: count }, () => each) : splitInstallments(total, count);
            amounts.forEach((cents, k) => installments.push({ dueDate: addMonthsTo(due, k * every), cents }));
          }
          const paid = r.get("collected") ? parsePaid(r.get("collected")) : null;
          if (paid === undefined) errors.push(`No entiendo lo cobrado "${r.get("collected")}" (poné un importe, sí o no).`);
          else if (paid && total) {
            const cents = paid.full ? total : paid.cents!;
            if (cents > total) errors.push("Lo cobrado es más que el total.");
            else collected.push({ cents, date: parseDate(r.get("paidDate")) ?? paid.date ?? ctx.hoy });
          }
        } else {
          for (const r of rows) {
            const raw = r.get("installmentAmount") || r.get("total");
            const cents = parseMoney(raw);
            const due = parseDate(r.get("due"));
            if (!cents) errors.push(tag(r.line, raw ? `no entiendo el importe "${raw}".` : "falta el importe."));
            if (!due) errors.push(tag(r.line, r.get("due") ? `no entiendo la fecha "${r.get("due")}".` : "falta el vencimiento."));
            if (cents && due) installments.push({ dueDate: due, cents });
            const paid = r.get("collected") ? parsePaid(r.get("collected")) : null;
            if (paid === undefined) errors.push(tag(r.line, `no entiendo lo cobrado "${r.get("collected")}".`));
            else if (paid && cents) {
              const c = paid.full ? cents : paid.cents!;
              if (c > cents) errors.push(tag(r.line, "lo cobrado es más que la cuota."));
              else collected.push({ cents: c, date: parseDate(r.get("paidDate")) ?? paid.date ?? ctx.hoy });
            }
          }
        }
        if (installments.length > 120) errors.push("Tiene más de 120 cuotas.");
        const total = installments.reduce((a, x) => a + x.cents, 0);
        const got = collected.reduce((a, x) => a + x.cents, 0);
        const fmt = (c: number) => (currency ? formatMoney(money(c, currency)) : String(c / 100));
        const cells = [title + (lines ? ` (${lines})` : ""), debtor, installments.length > 1 ? `${installments.length} cuotas` : installments.length ? "1 pago" : "—", total ? fmt(total) : first.get("total"), got ? fmt(got) : "—"];
        if (!debtor) errors.push("Falta quién paga.");
        if (errors.length || !currency) return { line: first.line, errors, notes, cells };
        const input: ReceivableImport = {
          kind: parseKind(first.get("kind")), title, debtorName: debtor, debtorPhone: first.get("phone") || undefined, currency,
          notes: first.get("notes") || undefined, installments, collected,
        };
        const dup = ctx.receivableKeys.includes(receivableKey(title, debtor));
        return { line: first.line, errors, notes, cells, input, duplicate: dup || undefined };
      });
    },
    apply: (store, input, actor, hoy) => {
      const i = input as ReceivableImport;
      const r = addReceivablePlan(store, i, actor);
      for (const c of i.collected) recordCollection(store, r.id, { date: c.date, amountCents: c.cents, method: "otro", note: "Cobrado antes de pasarlo a Al Día (importado)" }, actor, hoy);
    },
    template: [
      ["Tipo", "Concepto", "Quién paga", "Teléfono", "Moneda", "Importe", "Cuotas", "Vencimiento", "Cada cuántos meses", "Cobrado"],
      ["Venta", "Venta depto Rivadavia 1234", "Martín López", "11 5555 1111", "Dólares", "60.000", "12", "10/01/2027", "1", "0"],
    ],
  },
};

export const paymentDupKey = (i: PaymentImport) => (i.reference?.trim()
  ? `${i.method}:ref:${i.reference.trim().toLowerCase()}`
  : `${i.method}:${i.date}:${i.currency}:${i.cents}:${i.note.trim().toLowerCase()}`);

function addMonthsTo(d: ISODate, n: number): ISODate {
  const [y, m, day] = d.split("-").map(Number);
  const idx = y * 12 + (m - 1) + n;
  const yy = Math.floor(idx / 12), mm = (idx % 12) + 1;
  const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  return `${yy}-${String(mm).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}


/** Compatibilidad: contratos desde texto (CSV o filas pegadas de Excel). */
export function parseContractsTable(text: string, ctx: SheetContext = EMPTY_CTX) {
  const p = parseSheet("contratos", splitTable(text), ctx);
  return { rows: p.rows.map((r) => ({ ...r, input: r.input as NewContractInput | undefined })), missingColumns: p.missing, recognized: Object.keys(p.mapping) };
}

export const EMPTY_CTX: SheetContext = { hoy: "2026-01-01", contracts: [], people: [], contractCodes: [], receivableKeys: [], paymentKeys: [], expenseKeys: [], closedPeriods: [] };
