import type { Currency } from "./money";
import type { ISODate } from "./period";
import type { IndexName } from "./types";

/**
 * Lectura de valores de planillas (Excel, Google Sheets o CSV): tablas, fechas, importes, monedas e índices.
 * El reconocimiento de columnas y la importación de cada sección están en sheets.ts.
 */

export const normalize = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9% ]+/g, " ").replace(/\s+/g, " ").trim();

/** Separa el texto en filas y celdas. Detecta tabulación (copiar y pegar desde Excel), punto y coma o coma. Respeta comillas. */
export function splitTable(text: string): string[][] {
  const clean = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  // El separador se elige mirando las primeras filas: arriba puede haber un título sin separadores.
  const head = clean.split("\n").filter((l) => l.trim()).slice(0, 15);
  const count = (ch: string) => Math.max(0, ...head.map((l) => l.split(ch).length - 1));
  const sep = count("\t") > 0 ? "\t" : count(";") > 0 && count(";") >= count(",") ? ";" : ",";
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

