"use client";

import { useActionState, useMemo, useState } from "react";
import { importContractsAction } from "../../../actions";
import { parseContractsTable, TEMPLATE_EXAMPLE, TEMPLATE_HEADERS } from "@/lib/domain/import";
import { xlsxToText } from "./xlsx";
import { formatMoney, money } from "@/lib/domain/money";

const TEMPLATE = `﻿${[TEMPLATE_HEADERS, TEMPLATE_EXAMPLE].map((r) => r.map((c) => `"${c}"`).join(";")).join("\r\n")}\r\n`;

export function Importer() {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [readError, setReadError] = useState("");
  const [state, action, pending] = useActionState(importContractsAction, null);
  const parsed = useMemo(() => (text.trim() ? parseContractsTable(text) : null), [text]);
  const good = parsed?.rows.filter((r) => r.input).length ?? 0;
  const bad = parsed ? parsed.rows.length - good : 0;

  async function onFile(f?: File) {
    if (!f) return;
    setReadError("");
    setFileName(f.name);
    try {
      setText(/\.xlsx$/i.test(f.name) ? await xlsxToText(f) : await f.text());
    } catch (e) {
      setReadError(e instanceof Error ? e.message : "No pude leer el archivo.");
    }
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="section">
        <header><h2>1. Tu planilla</h2><a className="small" href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`} download="aldia-plantilla-contratos.csv">Descargar plantilla de ejemplo</a></header>
        <div className="body stack">
          <label className="drop">
            <input type="file" accept=".xlsx,.csv,.tsv,.txt" onChange={(e) => onFile(e.target.files?.[0])} />
            <b>{fileName || "Elegí el archivo de Excel (.xlsx) o CSV"}</b>
            <span className="small muted">Se lee la primera hoja. La primera fila tiene que tener los nombres de las columnas.</span>
          </label>
          {readError && <p className="msg err" role="alert">{readError}</p>}
          <details>
            <summary className="small">O pegá las filas copiadas desde Excel</summary>
            <textarea rows={6} value={text} onChange={(e) => { setText(e.target.value); setFileName(""); }} placeholder={TEMPLATE_HEADERS.join("\t")} style={{ width: "100%", fontFamily: "var(--f-mono)", fontSize: 12 }} />
          </details>
          <p className="small muted" style={{ margin: 0 }}>
            Columnas obligatorias: Dirección, Inquilino, Propietario, Alquiler, Día de vencimiento, Inicio y Fin. Opcionales: Piso/depto, teléfonos, Moneda, Índice, Cada cuántos meses, Comisión %, Código y Notas.
          </p>
        </div>
      </section>

      {parsed && (
        <section className="section">
          <header>
            <h2>2. Revisá lo que entendimos</h2>
            <span className="small muted">{parsed.missingColumns.length ? "" : `${good} listos${bad ? ` · ${bad} con errores` : ""}`}</span>
          </header>
          {parsed.missingColumns.length > 0 ? (
            <div className="body"><p className="missing" style={{ margin: 0 }}>No encontré estas columnas: {parsed.missingColumns.join(", ")}. Revisá que la primera fila tenga los nombres (podés usar la plantilla).</p></div>
          ) : (
            <div className="body flush tbl">
              <table className="cards">
                <thead><tr><th>Fila</th><th>Propiedad</th><th>Inquilino</th><th>Propietario</th><th className="r">Alquiler</th><th>Estado</th></tr></thead>
                <tbody>
                  {parsed.rows.slice(0, 200).map((r) => (
                    <tr key={r.line}>
                      <td className="muted">{r.line}</td>
                      <td>{r.preview.address || <span className="muted">—</span>}</td>
                      <td>{r.preview.tenant || <span className="muted">—</span>}</td>
                      <td>{r.preview.owner || <span className="muted">—</span>}</td>
                      <td className="r num">{r.input ? formatMoney(money(r.input.rentCents, r.input.currency)) : r.preview.rent}</td>
                      <td>{r.input ? <span className="chip ok">Listo</span> : <><span className="chip bad">No se importa</span>{r.errors.map((e) => <div key={e} className="small missing">{e}</div>)}</>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {parsed && !parsed.missingColumns.length && good > 0 && (
        <form action={action} className="aform">
          <input type="hidden" name="text" value={text} />
          <button className="btn" disabled={pending}>{pending ? "Importando…" : `Importar ${good} contrato${good === 1 ? "" : "s"}`}</button>
          {bad > 0 && <span className="small muted">{bad === 1 ? "La fila con errores no se importa: corregila" : `Las ${bad} filas con errores no se importan: corregilas`} en la planilla y volvé a subirla, o cargala a mano.</span>}
          {state && <p className={state.ok ? "msg ok" : "msg err"} role={state.ok ? "status" : "alert"}>{state.message}{state.ok && <> <a href="/contratos">Ver contratos</a></>}</p>}
        </form>
      )}
    </div>
  );
}
