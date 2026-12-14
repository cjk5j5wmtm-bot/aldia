import Link from "next/link";
import { chargesFor } from "@/lib/domain/charges";
import { formatMoney } from "@/lib/domain/money";
import { formatDate, formatPeriod } from "@/lib/domain/period";
import { reminderDraft, whatsappLink } from "@/lib/domain/messages";
import { unallocated } from "@/lib/domain/payments";
import { METHOD_LABEL } from "@/lib/domain/types";
import { periodFrom, requireApp, today } from "@/lib/server/store";
import { ChargeChip, M, PeriodPicker, personName, propertyLabel } from "@/lib/view";
import { isHidden, paymentKey } from "@/lib/domain/hidden";
import { allocateAction, recordPaymentAction, clearChargesAction, hideItemAction, confirmPaymentAction, restoreChargesAction, reverseAllocationAction } from "../../actions";
import { ActionForm, CloseDetails, CopyText, IconAction } from "../../ui";
import { QuickAdd } from "../quick-add";
import { ExcelMenu } from "../excel-menu";

export default async function Cobranzas({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { store } = await requireApp();
  const period = periodFrom(store, sp);
  const hoy = today(store);
  const prof = store.org.profile;
  const debtorsFirst = Boolean(prof && (prof.pains.includes("cobrar") || prof.late !== "pocos"));
  const filter = typeof sp.estado === "string" ? sp.estado : debtorsFirst ? "deben" : "todos";
  const ver = sp.ver === "pagos" ? "pagos" : "alquileres";
  // Medio con el que se registra el pago de un toque: el que nos dijo en la bienvenida, o transferencia.
  const method = prof && prof.pays !== "mezcla" ? prof.pays : "transferencia";
  const pendingPayments = store.payments.filter((p) => p.status === "informado" || (p.status !== "anulado" && unallocated(p).cents > 0)).length;
  const all = chargesFor(store, period, hoy);
  const cleared = new Set(store.clearedCharges ?? []);
  const visible = all.filter((c) => !cleared.has(c.key));
  const hidden = all.filter((c) => cleared.has(c.key));
  const paidVisible = visible.filter((c) => c.status === "pagado").length;
  const charges = filter === "quitados" ? hidden : visible.filter((c) => filter === "todos" || (filter === "deben" ? c.balance.cents > 0 : c.status === "pagado"));
  const open = all.filter((c) => c.balance.cents > 0);
  const payments = [...store.payments].sort((a, b) => (a.status === b.status ? b.effectiveDate.localeCompare(a.effectiveDate) : a.status === "informado" ? -1 : 1));
  const shownPayments = payments.filter((p) => !isHidden(store, paymentKey(p.id)));
  const hiddenPayments = payments.filter((p) => isHidden(store, paymentKey(p.id)));
  const chargeLabel = (key: string) => {
    const [cid, p] = key.split(":");
    const c = store.contracts.find((x) => x.id === cid);
    return `${c?.code ?? cid} · ${formatPeriod(p)}`;
  };

  return (
    <>
      <div className="head">
        <div><h1>Cobranzas</h1><p>{formatPeriod(period)}: {all.length - open.length} de {all.length} alquileres pagados.</p></div>
        <div className="head-actions"><PeriodPicker period={period} base={`/cobranzas?ver=${ver}`} /><ExcelMenu section="cobranzas" period={period} /><QuickAdd store={store} period={period} hoy={hoy} /></div>
      </div>
      <nav className="tabs" aria-label="Ver">
        <Link href={`/cobranzas?periodo=${period}`} aria-current={ver === "alquileres" ? "page" : undefined}>Alquileres</Link>
        <Link href={`/cobranzas?periodo=${period}&ver=pagos`} aria-current={ver === "pagos" ? "page" : undefined}>Pagos recibidos{pendingPayments ? <span className="badge">{pendingPayments}</span> : null}</Link>
      </nav>

      {ver === "alquileres" && debtorsFirst && typeof sp.estado !== "string" && (
        <p className="focus-note">Como nos contaste que cobrar te cuesta, te mostramos primero a los que deben. En cada uno tenés el botón de WhatsApp con el mensaje ya escrito.</p>
      )}
      {ver === "alquileres" && <section className="section">
        <header>
          <div className="seg" role="group" aria-label="Filtrar">
            {[["todos", "Todos"], ["deben", "Deben"], ["pagados", "Pagados"], ...(hidden.length ? [["quitados", `Quitados (${hidden.length})`]] : [])].map(([k, l]) => (
              k === filter ? <span key={k} aria-current="true">{l}</span> : <Link key={k} href={`/cobranzas?periodo=${period}&estado=${k}`}>{l}</Link>
            ))}
          </div>
          {filter !== "quitados" && paidVisible > 0 && (
            <ActionForm action={clearChargesAction} submit={`Quitar los pagados (${paidVisible})`} variant="ghost" confirm={`¿Sacar de la lista los ${paidVisible} alquileres pagados? Los pagos siguen registrados.`}>
              <input type="hidden" name="period" value={period} />
            </ActionForm>
          )}
        </header>
        <div className="body flush tbl">
          {charges.length === 0 ? <p className="empty">{filter === "pagados" && hidden.length ? "Los pagados de este mes ya los sacaste de la lista. Están en \"Quitados\"." : store.contracts.length === 0 ? <>Todavía no hay contratos. <Link href="/contratos/nuevo">Cargá el primero</Link> y sus alquileres aparecen acá.</> : "No hay alquileres en este filtro."}</p> : (
            <table className="cards cobros">
              <thead><tr><th>Inquilino</th><th>Estado</th><th className="r">Debe</th><th className="act"><span className="sr">Acciones</span></th></tr></thead>
              <tbody>
                {charges.map((ch) => {
                  const draft = reminderDraft(store, ch);
                  const owes = ch.balance.cents > 0;
                  return (
                    <tr key={ch.key} id={ch.contract.id}>
                      <td><b style={{ fontWeight: 500 }}>{ch.contract.tenantIds.map((t) => personName(store, t)).join(", ")}</b><div className="small muted"><Link href={`/contratos/${ch.contract.id}?periodo=${period}`}>{ch.contract.code}</Link> · {propertyLabel(store, ch.contract.propertyId)}</div></td>
                      <td><ChargeChip c={ch} /><div className="small muted">vence {formatDate(ch.dueDate)}</div></td>
                      <td className="r"><M m={owes ? ch.balance : { cents: 0, currency: ch.contract.currency }} />{ch.informed.cents > 0 && <div className="small muted">{formatMoney(ch.informed)} informado</div>}{ch.provisional && <div className="small missing">provisorio</div>}{ch.lateFee && <div className="small muted" title={ch.lateFee.explanation}>+ {formatMoney(ch.lateFee.amount)} punitorios calculados</div>}</td>
                      <td className="act">
                        <div className="row-actions">
                          {owes && !cleared.has(ch.key) && (
                            <>
                              {ch.informed.cents === 0 && (
                                <ActionForm action={recordPaymentAction} submit="Registrar pago" variant="ghost" className="inline"
                                  confirm={`¿Registrar que ${personName(store, ch.contract.tenantIds[0])} pagó ${formatMoney(ch.balance)} hoy por ${METHOD_LABEL[method].toLowerCase()}? Si pagó otro importe, usá el botón +.`}>
                                  <input type="hidden" name="amount" value={formatMoney(ch.balance).replace(/^US\$ |^\$ /, "")} />
                                  <input type="hidden" name="currency" value={ch.contract.currency} />
                                  <input type="hidden" name="method" value={method} />
                                  <input type="hidden" name="date" value={hoy} />
                                  <input type="hidden" name="verified" value="si" />
                                  <input type="hidden" name="note" value={`${ch.contract.code} ${formatPeriod(period)}`} />
                                  <input type="hidden" name="contractId" value={ch.contract.id} />
                                  <input type="hidden" name="period" value={period} />
                                </ActionForm>
                              )}
                              <a className="wa-btn" href={whatsappLink(draft.text, draft.phone)} target="_blank" rel="noopener noreferrer" title={draft.phone ? `Abrir WhatsApp con el mensaje para ${draft.phone}` : "Abrir WhatsApp con el mensaje (elegís el contacto)"}>
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.6-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.6-.3Z"/></svg>
                                  WhatsApp
                                </a>
                              <details className="pop more-menu">
                                <summary className="icon-btn" aria-label="Más acciones" title="Más acciones">
                                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
                                </summary>
                                <div className="pop-body">
                                  <CloseDetails />
                                  <b>Mensaje de recordatorio</b>
                                  {draft.warnings.map((w) => <p key={w} className="small missing">{w}</p>)}
                                  <CopyText text={draft.text} />
                                  <div className="menu-row">
                                    <span className="small muted">Sacarlo de la lista (sigue debiendo)</span>
                                    <IconAction action={clearChargesAction} fields={{ key: ch.key, period }} label="Borrar de la lista"
                                      confirm={`¿Borrar a ${personName(store, ch.contract.tenantIds[0])} de la lista? Todavía debe ${formatMoney(ch.balance)}: va a seguir contando en "Falta cobrar" hasta que registres el pago.`} />
                                  </div>
                                </div>
                              </details>
                            </>
                          )}
                          {cleared.has(ch.key) ? (
                            <IconAction action={restoreChargesAction} fields={{ key: ch.key }} label="Volver a mostrar" kind="restore" />
                          ) : !owes && (
                            <IconAction action={clearChargesAction} fields={{ key: ch.key, period }} label="Sacar de la lista" />
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>}

      {ver === "pagos" && <section className="section" id="pagos">
        <header><h2>Pagos</h2><span className="small muted">Los informados no cuentan como cobrados hasta que los confirmes.</span></header>
        <div className="body">
          {payments.length === 0 && <p className="muted">Todavía no hay pagos registrados.</p>}
          {payments.length > 0 && shownPayments.length === 0 && <p className="muted">No quedan pagos en la lista. Los borrados están abajo.</p>}
          {shownPayments.map((p) => {
            const left = unallocated(p);
            const candidates = open.filter((c) => c.contract.currency === p.amount.currency);
            const match = candidates.find((c) => c.balance.cents === left.cents);
            return (
              <div key={p.id} className="calc">
                <div className="calc-head">
                  <b><M m={p.amount} /> · {METHOD_LABEL[p.method]} · {formatDate(p.effectiveDate)}</b>
                  <div className="row-actions">
                    <span className={`chip ${p.status === "confirmado" ? "ok" : p.status === "informado" ? "warn" : "info"}`}>{p.status === "confirmado" ? "Verificado" : p.status === "informado" ? "Informado, sin verificar" : "Anulado"}</span>
                    <IconAction action={hideItemAction} fields={{ key: paymentKey(p.id) }} label="Borrar pago"
                      confirm={p.status === "anulado" ? undefined : `¿Borrar este pago de ${formatMoney(p.amount)}? ${p.allocations.some((a) => !a.reversed) ? "El alquiler al que estaba asignado vuelve a figurar como impago. " : ""}Queda registrado en el historial.`} />
                  </div>
                </div>
                <div className="muted">{p.reference ? `Ref. ${p.reference} · ` : ""}{p.payerNote ? `${p.payerNote} · ` : ""}cargado por {p.recordedBy}</div>
                {p.allocations.map((a) => (
                  <div key={a.id} className="row" style={{ alignItems: "center" }}>
                    <span>{a.reversed ? <s>{chargeLabel(a.chargeKey)}: {formatMoney(a.amount)}</s> : <>{chargeLabel(a.chargeKey)}: <M m={a.amount} /></>}</span>
                    {a.reversed ? <span className="small muted">Revertida: {a.reversed.reason}</span> : p.status !== "anulado" && (
                      <details><summary className="small">Revertir</summary>
                        <ActionForm action={reverseAllocationAction} submit="Revertir asignación" variant="ghost">
                          <input type="hidden" name="paymentId" value={p.id} /><input type="hidden" name="allocationId" value={a.id} />
                          <label className="field">Motivo<input name="reason" required /></label>
                        </ActionForm>
                      </details>
                    )}
                  </div>
                ))}
                {p.status !== "anulado" && left.cents > 0 && (
                  <>
                    <div className="missing">Sin asignar: {formatMoney(left)}{match ? `. Coincide con el saldo de ${match.contract.code}.` : ""}</div>
                    {candidates.length > 0 && (
                      <ActionForm action={allocateAction} submit="Asignar" variant="ghost">
                        <input type="hidden" name="paymentId" value={p.id} />
                        <label className="field">Alquiler<select name="chargeKey" defaultValue={match?.key ?? ""}><option value="" disabled>Elegí uno</option>{candidates.map((c) => <option key={c.key} value={c.key}>{c.contract.code} · {personName(store, c.contract.tenantIds[0])} · saldo {formatMoney(c.balance)}</option>)}</select></label>
                        <label className="field">Importe<input name="amount" defaultValue={(Math.min(left.cents, match?.balance.cents ?? left.cents) / 100).toFixed(2).replace(".", ",")} /></label>
                      </ActionForm>
                    )}
                  </>
                )}
                {p.status === "informado" && (
                  <div className="row">
                    <ActionForm action={confirmPaymentAction} submit="Confirmar: la plata está en la cuenta"><input type="hidden" name="paymentId" value={p.id} /></ActionForm>
                  </div>
                )}
              </div>
            );
          })}
          {hiddenPayments.length > 0 && (
            <details>
              <summary>Borrados ({hiddenPayments.length})</summary>
              <div className="hidden-list">
                {hiddenPayments.map((p) => (
                  <div key={p.id} className="calc row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                    <span><M m={p.amount} /> · {METHOD_LABEL[p.method]} · {formatDate(p.effectiveDate)} · borrado</span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      </section>}
    </>
  );
}
