"use client";

import { useActionState, useMemo, useState } from "react";
import { importSheetAction } from "../../actions";
import { splitTable } from "@/lib/domain/import";
import { detectKind, kindFields, kindLabel, kindRequired, kindTemplate, parseSheet, SECTION_HREF as SECTION, SHEET_KINDS, type SheetContext, type SheetKind } from "@/lib/domain/sheets";
import { readXlsx, type SheetData } from "@/lib/sheets/xlsx-read";

const TITLE: Record<SheetKind, string> = { contratos: "Contratos", propietarios: "Propietarios", pagos: "Pagos", gastos: "Gastos", "a-cobrar": "A cobrar" };
const WHAT: Record<SheetKind, string> = {
  contratos: "Un contrato por fila.",
  propietarios: "Un propietario por fila, con su teléfono o mail. Si ya existe, se completan sus datos.",
  pagos: "Pagos de alquiler que ya entraron: una fila por pago, o el extracto del banco.",
  gastos: "Arreglos, expensas o servicios que se descuentan o se cobran en la liquidación.",
  "a-cobrar": "Ventas u operaciones a cobrar: una fila por operación, o una fila por cuota.",
};
const col = (i: number) => { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

export function SheetImporter({ initial, ctx, contracts }: { initial?: SheetKind; ctx: SheetContext; contracts: { id: string; label: string }[] }) {
  const [sheets, setSheets] = useState<SheetData[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [fileName, setFileName] = useState("");
  const [pasted, setPasted] = useState("");
  const [readError, setReadError] = useState("");
  const [kind, setKind] = useState<SheetKind | undefined>(initial);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [contractFor, setContractFor] = useState<Record<number, string>>({});
  /** El usuario confirmó el tipo aunque la planilla parezca de otra cosa. */
  const [keepKind, setKeepKind] = useState(false);
  const [state, action, pending] = useActionState(importSheetAction, null);

  const table = useMemo(() => (pasted.trim() ? splitTable(pasted) : sheets[sheetIdx]?.rows ?? []), [pasted, sheets, sheetIdx]);
  const guess = useMemo(() => (table.length ? detectKind(table) : []), [table]);
  const active: SheetKind | undefined = kind ?? (guess[0]?.score >= 8 ? guess[0].kind : undefined);
  const parsed = useMemo(() => (active && table.length ? parseSheet(active, table, ctx, { mapping, contractFor }) : null), [active, table, ctx, mapping, contractFor]);
  const good = parsed?.rows.filter((r) => r.input && !r.duplicate).length ?? 0;
  const dups = parsed?.rows.filter((r) => r.duplicate).length ?? 0;
  const bad = parsed ? parsed.rows.length - good - dups : 0;
  const suggestion = !keepKind && kind && guess[0] && guess[0].kind !== kind && guess[0].score >= 10 && (guess.find((g) => g.kind === kind)?.score ?? 0) < guess[0].score - 3 ? guess[0].kind : undefined;

  function reset() { setMapping({}); setContractFor({}); setKeepKind(false); }

  async function onFile(f?: File) {
    if (!f) return;
    setReadError(""); setFileName(f.name); setPasted(""); reset();
    try {
      if (/\.xlsx$/i.test(f.name)) {
        const all = (await readXlsx(f)).filter((s) => s.rows.length > 0);
        if (!all.length) throw new Error("El archivo no tiene datos.");
        // Si hay varias hojas, arranca por la que más se parece a una planilla que conocemos.
        const best = all.map((s, i) => ({ i, score: detectKind(s.rows)[0]?.score ?? 0 })).sort((a, b) => b.score - a.score)[0];
        setSheets(all); setSheetIdx(best.i);
      } else if (/\.xls$/i.test(f.name)) {
        throw new Error("Ese es el formato viejo de Excel (.xls). Abrilo en Excel y guardalo como .xlsx o CSV.");
      } else {
        setSheets([{ name: f.name, rows: splitTable(await f.text()) }]); setSheetIdx(0);
      }
    } catch (e) {
      setSheets([]);
      setReadError(e instanceof Error ? e.message : "No pude leer el archivo.");
    }
  }

  const tpl = active ? kindTemplate(active) : null;
  const tplHref = tpl ? `data:text/csv;charset=utf-8,${encodeURIComponent(`﻿${tpl.map((r) => r.map((c) => `"${c}"`).join(";")).join("\r\n")}\r\n`)}` : "";
  const requiredKeys = active ? kindRequired(active).flat() : [];
  const headers = parsed?.headers ?? [];

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="section">
        <header><h2>1. Tu planilla</h2>{tpl && <a className="small" href={tplHref} download={`aldia-plantilla-${active}.csv`}>Descargar plantilla de ejemplo</a>}</header>
        <div className="body stack">
          <label className="drop">
            <input type="file" accept=".xlsx,.xls,.csv,.tsv,.txt" onChange={(e) => onFile(e.target.files?.[0])} />
            <b>{fileName || "Elegí tu archivo de Excel (.xlsx) o CSV"}</b>
            <span className="small muted">Puede tener los nombres de columna que uses: los reconocemos y te mostramos qué entendimos antes de guardar.</span>
          </label>
          {readError && <p className="msg err" role="alert">{readError}</p>}
          {sheets.length > 1 && !pasted && (
            <label className="field" style={{ maxWidth: 320 }}>Hoja del archivo
              <select value={sheetIdx} onChange={(e) => { setSheetIdx(Number(e.target.value)); reset(); }}>
                {sheets.map((s, i) => <option key={i} value={i}>{s.name} ({s.rows.length} filas)</option>)}
              </select>
            </label>
          )}
          <details>
            <summary className="small">O pegá las filas copiadas desde Excel o Google Sheets</summary>
            <textarea rows={6} value={pasted} onChange={(e) => { setPasted(e.target.value); setFileName(""); reset(); }} placeholder={tpl ? tpl[0].join("\t") : "Pegá acá, con la fila de títulos incluida"} style={{ width: "100%", fontFamily: "var(--f-mono)", fontSize: 12 }} />
          </details>
        </div>
      </section>

      <section className="section">
        <header><h2>2. ¿Qué tiene la planilla?</h2>{!kind && active && <span className="chip info">Reconocida automáticamente</span>}</header>
        <div className="body stack">
          <div className="kind-pick" role="radiogroup" aria-label="Tipo de planilla">
            {SHEET_KINDS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={active === k} className={active === k ? "on" : ""} onClick={() => { setKind(k); reset(); }}>{TITLE[k]}</button>
            ))}
          </div>
          {active ? <p className="small muted" style={{ margin: 0 }}>{WHAT[active]}</p> : table.length > 0 ? <p className="small missing" style={{ margin: 0 }}>No me doy cuenta qué planilla es. Elegí una de las opciones.</p> : <p className="small muted" style={{ margin: 0 }}>Subí el archivo y te decimos qué parece.</p>}
          {suggestion && (
            <div className="focus-note" style={{ margin: 0 }} role="alert">
              Ojo: esta planilla parece de <b>{kindLabel(suggestion)}</b>, no de {kindLabel(active!)}.{" "}
              <button type="button" className="linklike" onClick={() => { setKind(suggestion); reset(); }}>Importarla como {kindLabel(suggestion)}</button>
              {" · "}
              <button type="button" className="linklike" onClick={() => setKeepKind(true)}>No, son {kindLabel(active!)}</button>
            </div>
          )}
        </div>
      </section>

      {parsed && active && (
        <section className="section">
          <header><h2>3. Columnas</h2><span className="small muted">{Object.keys(parsed.mapping).length} reconocidas{parsed.headerRow > 0 ? ` · títulos en la fila ${parsed.headerRow + 1}` : ""}</span></header>
          <details className="more" open={parsed.missing.length > 0}>
            <summary>{parsed.missing.length ? `Falta indicar: ${parsed.missing.join(", ")}` : "Ver o corregir qué columna es cada dato"}</summary>
            <div className="body map-grid">
              {kindFields(active).map((f) => {
                const v = parsed.mapping[f.key];
                return (
                  <label key={f.key} className="field">
                    <span>{f.label}{requiredKeys.includes(f.key) && <span className="muted"> *</span>}</span>
                    <select value={v ?? -1} onChange={(e) => setMapping((m) => ({ ...m, [f.key]: Number(e.target.value) }))} className={v === undefined ? "unset" : ""}>
                      <option value={-1}>— No está en la planilla —</option>
                      {headers.map((h, i) => <option key={i} value={i}>Columna {col(i)}{h ? ` · ${h}` : ""}</option>)}
                    </select>
                  </label>
                );
              })}
              <p className="small muted" style={{ gridColumn: "1 / -1", margin: 0 }}>* Obligatorio (en los que dicen "o", alcanza con uno). Lo que no está en la planilla se puede completar después en la app.</p>
            </div>
          </details>
        </section>
      )}

      {parsed && active && !parsed.missing.length && (
        <section className="section">
          <header>
            <h2>4. Revisá lo que entendimos</h2>
            <span className="small muted">{good} para importar{dups ? ` · ${dups} ya cargad${dups === 1 ? "o" : "os"}` : ""}{bad ? ` · ${bad} con errores` : ""}</span>
          </header>
          {parsed.rows.length === 0 ? <div className="body"><p className="muted" style={{ margin: 0 }}>No encontré filas con datos debajo de los títulos.</p></div> : (
            <div className="body flush tbl">
              <table className="cards imp">
                <thead><tr><th>Fila</th>{parsed.previewHeaders.map((h) => <th key={h}>{h}</th>)}<th>Estado</th></tr></thead>
                <tbody>
                  {parsed.rows.slice(0, 300).map((r) => (
                    <tr key={r.line} className={r.input && !r.duplicate ? "" : "row-off"}>
                      <td className="muted line">{r.line}</td>
                      {r.cells.map((c, i) => <td key={i} data-label={parsed.previewHeaders[i]}>{c || <span className="muted">—</span>}</td>)}
                      <td className="state">
                        {r.duplicate ? <span className="chip">Ya estaba cargado</span> : r.input ? <span className="chip ok">Listo</span> : <span className="chip bad">No se importa</span>}
                        {!r.duplicate && r.errors.map((e) => <div key={e} className="small missing">{e}</div>)}
                        {r.notes.map((n) => <div key={n} className="small muted">{n}</div>)}
                        {(r.pickContract || contractFor[r.line]) && (
                          <select className="pick" value={contractFor[r.line] ?? ""} onChange={(e) => setContractFor((m) => ({ ...m, [r.line]: e.target.value }))} aria-label={`Contrato de la fila ${r.line}`}>
                            <option value="">Elegir contrato…</option>
                            {(r.pickContract?.length ? contracts.filter((c) => r.pickContract!.includes(c.id)) : contracts).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                          </select>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {parsed.rows.length > 300 && <p className="small muted" style={{ padding: "8px 16px" }}>Mostrando 300 de {parsed.rows.length} filas. Se importan todas las que están listas.</p>}
            </div>
          )}
        </section>
      )}

      {parsed && active && !parsed.missing.length && (good > 0 || state) && (
        <form action={action} className="aform">
          <input type="hidden" name="kind" value={active} />
          <input type="hidden" name="table" value={JSON.stringify(table)} />
          <input type="hidden" name="mapping" value={JSON.stringify(mapping)} />
          <input type="hidden" name="contractFor" value={JSON.stringify(contractFor)} />
          {good > 0 && <button className="btn" disabled={pending || !!suggestion} title={suggestion ? "Primero confirmá qué tiene la planilla (punto 2)" : undefined}>{pending ? "Importando…" : `Importar ${good} ${good === 1 ? singular(active) : kindLabel(active)}`}</button>}
          {bad > 0 && <span className="small muted">{bad === 1 ? "La fila con errores no se importa" : `Las ${bad} filas con errores no se importan`}: corregila{bad === 1 ? "" : "s"} en la planilla y volvé a subirla, o cargala{bad === 1 ? "" : "s"} a mano después.</span>}
          {state && <p className={state.ok ? "msg ok" : "msg err"} role={state.ok ? "status" : "alert"}>{state.message}{state.ok && <> <a href={SECTION[active]}>Ir a {TITLE[active]}</a></>}</p>}
        </form>
      )}
    </div>
  );
}

const singular = (k: SheetKind) => ({ contratos: "contrato", propietarios: "propietario", pagos: "pago", gastos: "gasto", "a-cobrar": "operación" })[k];
