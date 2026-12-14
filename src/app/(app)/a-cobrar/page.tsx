import Link from "next/link";
import { formatMoney } from "@/lib/domain/money";
import { dueText, formatDate } from "@/lib/domain/period";
import {
  collectionReminder, INSTALLMENT_LABEL, KIND_LABEL, receivablesOf, receivableTotals, summarize, upcoming,
  type InstallmentView, type Receivable, type ReceivableSummary,
} from "@/lib/domain/receivables";
import { METHOD_LABEL } from "@/lib/domain/types";
import { requireApp, today } from "@/lib/server/store";
import { whatsappLink } from "@/lib/domain/messages";
import { M } from "@/lib/view";
import { collectAction, deleteCollectionAction, deleteInstallmentAction, deleteReceivableAction, editInstallmentAction } from "../../actions";
import { ActionForm, CloseDetails, CopyText, IconAction } from "../../ui";
import { ReceivableForm } from "../receivable-form";
import { ExcelMenu } from "../excel-menu";


function Chip({ x }: { x: InstallmentView }) {
  // Mismo texto que los alquileres (Vence hoy, Vence en 3 días, Vencida hace 2 días, A vencer).
  if (x.status === "cobrada") return <span className="chip ok">{INSTALLMENT_LABEL.cobrada}</span>;
  const d = dueText(x.status === "vencida" ? -x.days : x.days, true);
  const text = x.status === "parcial" ? `${INSTALLMENT_LABEL.parcial} · ${d.text.toLowerCase()}` : d.text;
  return <span className={`chip ${d.tone}`}>{text}</span>;
}

const which = (r: Receivable, x: InstallmentView) => (r.installments.length > 1 ? `Cuota ${x.n} de ${r.installments.length}` : "Pago único");

/** Botón de un toque: registra que entró lo que falta de la próxima cuota, con fecha de hoy. */
function PaidButton({ r, ghost }: { r: Receivable; ghost?: boolean }) {
  return (
    <ActionForm action={collectAction} submit="Cobrada" variant={ghost ? "ghost" : "primary"} className="inline">
      <input type="hidden" name="id" value={r.id} />
    </ActionForm>
  );
}

function Operation({ s, hoy, org }: { s: ReceivableSummary; hoy: string; org: string }) {
  const { r } = s;
  const pct = s.total.cents ? Math.min(100, Math.round((s.collected.cents / s.total.cents) * 100)) : 0;
  return (
    <details className="op" name="op">
      <summary>
        <div className="op-main">
          <b>{r.title}</b>
          <span className="small muted">{KIND_LABEL[r.kind]} · {r.debtorName}{r.installments.length > 1 ? ` · ${r.installments.length} cuotas` : " · un pago"}</span>
          <span className="op-progress">
            <span className="op-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
            <small>{r.installments.length > 1 ? `${s.installments.filter((x) => x.status === "cobrada").length} de ${r.installments.length} cuotas cobradas` : s.done ? "Cobrado" : `${pct}% cobrado`}</small>
          </span>
        </div>
        <div className="op-side">
          {s.done ? <span className="chip ok">Cobrada completa</span> : s.next && <Chip x={s.next} />}
          <span className="small muted">{s.done ? <>Total <M m={s.total} /></> : <>Falta <M m={s.balance} /></>}</span>
        </div>
      </summary>
      <div className="op-body">
        <div className="breakdown three">
          <div><span>Total</span><b><M m={s.total} /></b></div>
          <div><span>Cobrado</span><b><M m={s.collected} /></b></div>
          <div><span>Falta</span><b><M m={s.balance} /></b></div>
        </div>
        {r.notes && <p className="small muted" style={{ margin: 0 }}>{r.notes}</p>}

        <table className="mini">
          <thead><tr><th>{r.installments.length > 1 ? "Cuota" : "Pago"}</th><th>Vence</th><th className="r">Importe</th><th>Estado</th><th><span className="sr">Acciones</span></th></tr></thead>
          <tbody>
            {s.installments.map((x) => (
              <tr key={x.id}>
                <td>{r.installments.length > 1 ? x.n : "Único"}</td>
                <td>{formatDate(x.dueDate)}</td>
                <td className="r"><M m={x.amount} />{x.status === "parcial" || (x.status === "vencida" && x.paid.cents > 0) ? <div className="small muted">falta {formatMoney(x.remaining)}</div> : null}</td>
                <td><Chip x={x} /></td>
                <td className="act">
                  <div className="row-actions">
                    {x.paid.cents === 0 && (
                      <details className="pop mini-pop">
                        <summary className="link-btn small">Cambiar</summary>
                        <div className="pop-body">
                          <CloseDetails />
                          <b>{which(r, x)}</b>
                          <ActionForm action={editInstallmentAction} submit="Guardar cambio" className="stack">
                            <input type="hidden" name="id" value={r.id} /><input type="hidden" name="installmentId" value={x.id} />
                            <div className="row">
                              <label className="field">Vence<input type="date" name="dueDate" defaultValue={x.dueDate} /></label>
                              <label className="field">Importe<input name="amount" inputMode="decimal" defaultValue={formatMoney(x.amount).replace(/^US\$ |^\$ /, "")} /></label>
                            </div>
                          </ActionForm>
                        </div>
                      </details>
                    )}
                    {r.installments.length > 1 && x.paid.cents === 0 && (
                      <IconAction action={deleteInstallmentAction} fields={{ id: r.id, installmentId: x.id }} label="Borrar cuota" confirm={`¿Borrar la cuota ${x.n}? El total baja en ${formatMoney(x.amount)}.`} />
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {!s.done && (
          <div className="op-actions">
            <PaidButton r={r} />
            <details className="inline-more">
              <summary className="small">Cobré otro importe</summary>
              <ActionForm action={collectAction} submit="Registrar cobro" className="stack">
                <input type="hidden" name="id" value={r.id} />
                <div className="row">
                  <label className="field">Importe<input name="amount" inputMode="decimal" required placeholder={formatMoney(s.next!.remaining).replace(/^US\$ |^\$ /, "")} /></label>
                  <label className="field">Fecha<input type="date" name="date" defaultValue={hoy} /></label>
                  <label className="field">Medio<select name="method" defaultValue="transferencia">{Object.entries(METHOD_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                </div>
              </ActionForm>
            </details>
            {s.next && (
              <a className="wa-btn" href={whatsappLink(collectionReminder(r, s.next, org, formatMoney, formatDate), r.debtorPhone)} target="_blank" rel="noopener noreferrer">WhatsApp</a>
            )}
            {s.next && (
              <details className="inline-more">
                <summary className="small">Ver mensaje</summary>
                <CopyText text={collectionReminder(r, s.next, org, formatMoney, formatDate)} />
              </details>
            )}
          </div>
        )}

        {r.collections.length > 0 && (
          <div className="hidden-list">
            <span className="small muted">Cobros registrados</span>
            {[...r.collections].sort((a, b) => b.date.localeCompare(a.date)).map((c) => (
              <div key={c.id} className="coll">
                <span><M m={c.amount} /> <span className="small muted">· {formatDate(c.date)} · {METHOD_LABEL[c.method]}{c.note ? ` · ${c.note}` : ""}</span></span>
                <IconAction action={deleteCollectionAction} fields={{ id: r.id, collectionId: c.id }} label="Borrar cobro" confirm="¿Borrar este cobro? La cuota vuelve a figurar como pendiente." />
              </div>
            ))}
          </div>
        )}

        <div className="op-foot">
          <span className="small muted">{r.debtorPhone ? `Tel. ${r.debtorPhone} · ` : ""}Cargada por {r.createdBy}</span>
          <IconAction action={deleteReceivableAction} fields={{ id: r.id }} label="Borrar operación" confirm={`¿Borrar "${r.title}" con sus cuotas y cobros? No se puede deshacer.`} />
        </div>
      </div>
    </details>
  );
}

export default async function ACobrar() {
  const { store } = await requireApp();
  const hoy = today(store);
  const all = receivablesOf(store).map((r) => summarize(r, hoy));
  const open = all.filter((s) => !s.done).sort((a, b) => (a.next?.dueDate ?? "").localeCompare(b.next?.dueDate ?? ""));
  const done = all.filter((s) => s.done);
  const totals = receivableTotals(store, hoy).filter((t) => t.balance.cents > 0 || t.collected.cents > 0);
  const next = upcoming(store, hoy, 45);

  return (
    <>
      <div className="head">
        <div>
          <h1>A cobrar</h1>
          <p>Ventas y operaciones ya cerradas que se cobran más adelante, en un pago o en cuotas.</p>
        </div>
        <div className="head-actions">
          <ExcelMenu section="a-cobrar" period={hoy.slice(0, 7)} />
          <details className="pop">
            <summary className="btn">Nueva operación</summary>
            <div className="pop-body"><CloseDetails /><b>Nueva operación a cobrar</b><p className="small muted" style={{ margin: 0 }}>Aldia lleva la cuenta: no cobra ni mueve dinero.</p><ReceivableForm hoy={hoy} /></div>
          </details>
        </div>
      </div>

      {all.length === 0 ? (
        <section className="section">
          <div className="empty-state">
            <b>No tenés operaciones a cobrar.</b>
            <span className="muted small">Cargá una venta que se cobra en cuotas o un saldo que entra más adelante, y Aldia te avisa qué vence y cuánto falta.</span>
            <span className="small">¿Ya las tenés en una planilla? <Link href="/importar?que=a-cobrar">Importala desde Excel</Link>.</span>
          </div>
          <div className="body" style={{ justifyItems: "center" }}><ReceivableForm hoy={hoy} /></div>
        </section>
      ) : <>
        {totals.length > 0 && (
          <div className="kpis">
            <div className="kpi"><span>Falta cobrar</span>{totals.map((t) => <b key={t.currency}><M m={t.balance} /></b>)}<small>{open.length === 1 ? "1 operación abierta" : `${open.length} operaciones abiertas`}</small></div>
            <div className={`kpi ${totals.some((t) => t.overdue.cents) ? "alert" : ""}`}><span>Vencido</span>{totals.map((t) => <b key={t.currency}><M m={t.overdue} /></b>)}<small>{totals.some((t) => t.overdue.cents) ? "Cuotas que ya tendrían que haber entrado" : "Nada vencido"}</small></div>
            <div className="kpi"><span>Próximos 30 días</span>{totals.map((t) => <b key={t.currency}><M m={t.next30} /></b>)}<small>Lo que vence en el próximo mes</small></div>
          </div>
        )}

        <div className="section-title"><h2>Próximos vencimientos</h2>{next.length > 0 && <span className="small muted">{next.length}</span>}</div>
        <section className="section">
          {next.length === 0 ? (
            <div className="empty-state"><b>Nada vence en las próximas semanas.</b><span className="muted small">Cuando se acerque una cuota, aparece acá.</span></div>
          ) : (
            <ul className="tasks">
              {next.map(({ r, x }) => (
                <li key={x.id}>
                  <span className={`sev ${x.status === "vencida" ? "bloquea" : x.status === "a_vencer" ? "info" : ""}`} />
                  <div className="t">
                    <b>{r.debtorName} · <M m={x.remaining} /></b>
                    <span>{which(r, x)} · {r.title} · {formatDate(x.dueDate)}</span>
                  </div>
                  <div className="row-actions"><Chip x={x} /><PaidButton r={r} ghost={x.status !== "vencida"} /></div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="section-title"><h2>Operaciones</h2><span className="small muted">{open.length}</span></div>
        <section className="section ops">
          {open.length === 0 ? <div className="empty-state"><b>Todo cobrado.</b><span className="muted small">Las operaciones terminadas están abajo.</span></div>
            : open.map((s) => <Operation key={s.r.id} s={s} hoy={hoy} org={store.org.name} />)}
        </section>

        {done.length > 0 && (
          <details className="section">
            <summary>Cobradas completas ({done.length})</summary>
            <div className="ops">{done.map((s) => <Operation key={s.r.id} s={s} hoy={hoy} org={store.org.name} />)}</div>
          </details>
        )}
        <p className="small muted">¿Querés ver los alquileres? Están en <Link href="/cobranzas">Cobranzas</Link>.</p>
      </>}
    </>
  );
}
