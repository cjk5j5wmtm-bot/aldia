import type { Currency } from "./money";
import type { ISODate } from "./period";
import type { IndexName } from "./types";
import type { NewContractInput } from "./contracts";

/**
 * Importación de contratos desde una planilla (Excel, Google Sheets o CSV).
 * Lee la primera fila como encabezados y reconoce nombres de columna habituales en español.
 * No inventa datos: si falta algo obligatorio, la fila queda con error y no se importa.
 */

export type ColumnKey =
  | "code" | "address" | "unit" | "tenant" | "tenantPhone" | "owner" | "ownerPhone" | "rent" | "currency"
  | "dueDay" | "startDate" | "endDate" | "index" | "everyMonths" | "commission" | "notes";

/** Encabezados que reconocemos, ya normalizados (minúsculas, sin acentos ni signos). */
const ALIASES: Record<ColumnKey, string[]> = {
  code: ["codigo", "cod", "contrato", "nro contrato", "numero de contrato", "id"],
  address: ["direccion", "propiedad", "domicilio", "inmueble", "calle"],
  unit: ["piso", "depto", "departamento", "unidad", "piso depto", "piso y depto", "uf"],
  tenant: ["inquilino", "locatario", "inquilinos"],
  tenantPhone: ["telefono inquilino", "tel inquilino", "celular inquilino", "whatsapp inquilino", "telefono del inquilino"],
  owner: ["propietario", "dueno", "locador", "propietarios"],
  ownerPhone: ["telefono propietario", "tel propietario", "celular propietario", "telefono dueno", "telefono del propietario"],
  rent: ["alquiler", "monto", "importe", "precio", "alquiler actual", "alquiler inicial", "valor"],
  currency: ["moneda"],
  dueDay: ["vencimiento", "dia de vencimiento", "vence", "dia vencimiento", "dia de pago", "vence el dia"],
  startDate: ["inicio", "fecha de inicio", "fecha inicio", "desde", "comienzo"],
  endDate: ["fin", "fecha de fin", "fecha fin", "hasta", "finalizacion", "vencimiento del contrato", "vencimiento contrato"],
  index: ["indice", "actualizacion", "ajuste", "indice de actualizacion"],
  everyMonths: ["cada cuantos meses", "cada", "frecuencia", "periodicidad", "meses entre aumentos", "aumento cada"],
  commission: ["comision", "comision %", "honorarios", "comision de administracion"],
  notes: ["notas", "observaciones", "nota", "comentarios"],
};

export const TEMPLATE_HEADERS = [
  "Dirección", "Piso/depto", "Inquilino", "Teléfono inquilino", "Propietario", "Teléfono propietario",
  "Alquiler", "Moneda", "Día de vencimiento", "Inicio", "Fin", "Índice", "Cada cuántos meses", "Comisión %",
];
export const TEMPLATE_EXAMPLE = [
  "Av. Rivadavia 1234", "3° B", "Laura Gómez", "11 5555 4444", "Carlos Pérez", "11 4444 3333",
  "650.000", "Pesos", "10", "01/03/2026", "28/02/2028", "IPC", "3", "5",
];

export const normalize = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9% ]+/g, " ").replace(/\s+/g, " ").trim();

/** Separa el texto en filas y celdas. Detecta tabulación (copiar y pegar desde Excel), punto y coma o coma. Respeta comillas. */
export function splitTable(text: string): string[][] {
  const clean = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const first = clean.split("\n").find((l) => l.trim()) ?? "";
  const sep = first.includes("\t") ? "\t" : (first.match(/;/g)?.length ?? 0) >= (first.match(/,/g)?.length ?? 0) && first.includes(";") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (q) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") q = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ""; }
    else if (ch === "\n") { row.push(cell.trim()); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some((c) => c !== ""));
}

/** Qué columna de la planilla corresponde a cada dato. */
export function mapHeaders(headers: string[]): Partial<Record<ColumnKey, number>> {
  const out: Partial<Record<ColumnKey, number>> = {};
  const norm = headers.map(normalize);
  // Primero coincidencias exactas, después las que empiezan igual (ej.: "Alquiler ($)").
  for (const pass of ["exact", "prefix"] as const) {
    (Object.keys(ALIASES) as ColumnKey[]).forEach((k) => {
      if (out[k] !== undefined) return;
      const idx = norm.findIndex((h, i) => !Object.values(out).includes(i) && ALIASES[k].some((a) => (pass === "exact" ? h === a : h.startsWith(`${a} `))));
      if (idx >= 0) out[k] = idx;
    });
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Fecha en dd/mm/aaaa, d/m/aa, aaaa-mm-dd o número de serie de Excel. */
export function parseDate(raw: string): ISODate | null {
  const v = raw.trim();
  if (!v) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(v);
  if (m) return valid(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  if (/^\d{5}(\.\d+)?$/.test(v)) {
    // Serie de Excel: días desde el 30/12/1899.
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(v)) * 86400000);
    return valid(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  return null;
}
function valid(y: number, mo: number, d: number): ISODate | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

/** Importe en centavos: "650.000", "650.000,50", "$ 650000", "650000.50" (formato inglés de Excel). */
export function parseMoney(raw: string): number | null {
  const v = raw.replace(/US\$|U\$S|USD|ARS|\$|\s/gi, "");
  if (!v) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(v) || /^\d+(,\d{1,2})?$/.test(v)) return Math.round(Number(v.replace(/\./g, "").replace(",", ".")) * 100);
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(v)) return Math.round(Number(v.replace(/,/g, "")) * 100);
  if (/^\d+\.\d{1,2}$/.test(v)) return Math.round(Number(v) * 100);
  return null;
}

export function parseCurrency(raw: string, rentRaw = ""): Currency | null {
  const v = normalize(raw);
  if (!v) return /us\$|u\$s|usd/i.test(rentRaw) ? "USD" : "ARS";
  if (["ars", "pesos", "peso", "$", "ar$"].includes(v) || v.startsWith("peso")) return "ARS";
  if (["usd", "us$", "u$s", "dolares", "dolar", "us"].includes(v) || v.startsWith("dolar")) return "USD";
  return null;
}

export function parseIndex(raw: string): IndexName | null | "none" {
  const v = normalize(raw);
  if (!v || ["no", "ninguno", "sin", "sin aumento", "sin aumentos", "fijo", "-"].includes(v)) return "none";
  if (v.includes("icl")) return "ICL";
  if (v.includes("ipc") || v.includes("inflacion")) return "IPC";
  if (v.includes("casa propia")) return "CASA_PROPIA";
  return "OTRO";
}

const num = (raw: string) => {
  const v = raw.replace(",", ".").replace(/[%\s]/g, "");
  return v === "" ? NaN : Number(v);
};

export interface ImportRow {
  line: number;
  input?: NewContractInput;
  errors: string[];
  /** Datos que se leyeron, para mostrar en la vista previa. */
  preview: { address: string; tenant: string; owner: string; rent: string };
}

export interface ImportResult {
  rows: ImportRow[];
  /** Columnas obligatorias que no encontramos en los encabezados. */
  missingColumns: string[];
  recognized: ColumnKey[];
}

const REQUIRED: [ColumnKey, string][] = [["address", "Dirección"], ["tenant", "Inquilino"], ["owner", "Propietario"], ["rent", "Alquiler"], ["dueDay", "Día de vencimiento"], ["startDate", "Inicio"], ["endDate", "Fin"]];

export function parseContractsTable(text: string): ImportResult {
  const table = splitTable(text);
  if (table.length === 0) return { rows: [], missingColumns: REQUIRED.map((r) => r[1]), recognized: [] };
  const map = mapHeaders(table[0]);
  const missingColumns = REQUIRED.filter(([k]) => map[k] === undefined).map(([, l]) => l);
  const get = (r: string[], k: ColumnKey) => (map[k] === undefined ? "" : (r[map[k]!] ?? "").trim());
  const rows: ImportRow[] = table.slice(1).map((r, i) => {
    const errors: string[] = [];
    const address = get(r, "address");
    const tenant = get(r, "tenant");
    const owner = get(r, "owner");
    const rentRaw = get(r, "rent");
    const preview = { address: [address, get(r, "unit")].filter(Boolean).join(", "), tenant, owner, rent: rentRaw };
    if (missingColumns.length) return { line: i + 2, errors: [], preview };
    if (!address) errors.push("Falta la dirección.");
    if (!tenant) errors.push("Falta el inquilino.");
    if (!owner) errors.push("Falta el propietario.");
    const rentCents = parseMoney(rentRaw);
    if (!rentCents) errors.push(rentRaw ? `No entiendo el alquiler "${rentRaw}".` : "Falta el alquiler.");
    const currency = parseCurrency(get(r, "currency"), rentRaw);
    if (!currency) errors.push(`Moneda desconocida "${get(r, "currency")}": usá Pesos o Dólares.`);
    const dueRaw = get(r, "dueDay");
    const dueDay = /^\d{1,2}$/.test(dueRaw) ? Number(dueRaw) : (parseDate(dueRaw) ? Number(parseDate(dueRaw)!.slice(8)) : NaN);
    if (!(dueDay >= 1 && dueDay <= 31)) errors.push(dueRaw ? `El día de vencimiento "${dueRaw}" tiene que ser un número del 1 al 31.` : "Falta el día de vencimiento.");
    const startDate = parseDate(get(r, "startDate"));
    const endDate = parseDate(get(r, "endDate"));
    if (!startDate) errors.push(get(r, "startDate") ? `No entiendo la fecha de inicio "${get(r, "startDate")}" (usá dd/mm/aaaa).` : "Falta la fecha de inicio.");
    if (!endDate) errors.push(get(r, "endDate") ? `No entiendo la fecha de fin "${get(r, "endDate")}" (usá dd/mm/aaaa).` : "Falta la fecha de fin.");
    if (startDate && endDate && endDate <= startDate) errors.push("La fecha de fin es anterior a la de inicio.");
    const idx = parseIndex(get(r, "index"));
    const every = num(get(r, "everyMonths"));
    if (idx !== "none" && !(Number.isInteger(every) && every >= 1 && every <= 36)) errors.push("Tiene índice pero falta cada cuántos meses aumenta (1 a 36).");
    const commissionRaw = get(r, "commission");
    let commissionPct = commissionRaw ? num(commissionRaw) : 0;
    // Excel guarda "5%" como 0,05 cuando la celda tiene formato de porcentaje.
    if (commissionPct > 0 && commissionPct < 1 && !commissionRaw.includes("%")) commissionPct = Math.round(commissionPct * 10000) / 100;
    if (!(commissionPct >= 0 && commissionPct <= 100)) errors.push(`No entiendo la comisión "${commissionRaw}".`);
    if (errors.length) return { line: i + 2, errors, preview };
    return {
      line: i + 2, errors, preview,
      input: {
        code: get(r, "code") || undefined,
        address, unit: get(r, "unit") || undefined,
        tenantName: tenant, tenantPhone: get(r, "tenantPhone") || undefined,
        owners: [{ name: owner, phone: get(r, "ownerPhone") || undefined, sharePct: 100 }],
        startDate: startDate!, endDate: endDate!, currency: currency!, rentCents: rentCents!, dueDay,
        commissionPct, commissionPaidBy: "propietario",
        adjustment: idx === "none" ? null : { index: idx as IndexName, everyMonths: every, clauseText: get(r, "index") || undefined },
        lateFee: null,
        notes: get(r, "notes") || undefined,
      },
    };
  });
  return { rows, missingColumns, recognized: Object.keys(map) as ColumnKey[] };
}
