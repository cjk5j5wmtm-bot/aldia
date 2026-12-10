import Link from "next/link";
import { notFound } from "next/navigation";
import type { Currency } from "@/lib/domain/money";
import { formatMoney } from "@/lib/domain/money";
import { ownerSummaryDraft, whatsappLink } from "@/lib/domain/messages";
import { formatDate, formatPeriod } from "@/lib/domain/period";
import { computeSettlement, findSettlement, settlementLabel } from "@/lib/domain/settlements";
import { periodFrom, requireApp, today } from "@/lib/server/store";
import { Logo, M, personName, propertyLabel } from "@/lib/view";
import { PrintButton } from "../ui";

export const metadata = { title: "Resumen para el propietario · Aldia" };

/** Resumen de la liquidación para mandarle al propietario: se imprime o se guarda como PDF desde el navegador. */
export default async function Resumen({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { store } = await requireApp();
  const period = periodFrom(store, sp);
  const ownerId = typeof sp.propietario === "string" ? sp.propietario : "";
  const currency = (sp.moneda === "USD" ? "USD" : "ARS") as Currency;
  const owner = store.people.find((p) => p.id === ownerId);
  if (!owner) notFound();
  const rec = findSettlement(store, ownerId, period, currency);
  const s = rec ? rec.snapshot : computeSettlement(store, ownerId, period, currency, today(store));
  const draft = ownerSummaryDraft(store, s, !!rec);
  const contract = (id: string) => store.contracts.find((c) => c.id === id);

  return (
    <div className="doc-page">
      <div className="doc-tools no-print">
        <Link className="btn ghost" href={`/propietarios?periodo=${period}#${ownerId}`}>← Volver</Link>
        <div className="row">
          <a className="wa-btn" href={whatsappLink(draft.text, owner.phone)} target="_blank" rel="noopener noreferrer">Mandar por WhatsApp</a>
          <PrintButton />
        </div>
      </div>
      {!rec && <p className="doc-warn no-print">Esta liquidación todavía no está aprobada: los números pueden cambiar. Aprobala antes de mandársela al propietario.</p>}

      <article className="doc">
        <header className="doc-head">
          <div className="doc-brand"><Logo size={30} /><b>{store.org.name}</b></div>
          <div className="doc-meta"><span>Liquidación de alquileres</span><b>{formatPeriod(period)}</b></div>
        </header>

        <section className="doc-to">
          <span>Propietario</span>
          <b>{owner.name}</b>
          <span>{rec ? `${settlementLabel(rec)} el ${formatDate(rec.approvedAt.slice(0, 10))}` : "Borrador"} · {currency === "ARS" ? "Pesos" : "Dólares"}</span>
        </section>

        <table className="doc-table">
          <thead><tr><th>Propiedad</th><th className="r">Cobrado</th><th className="r">Comisión</th><th className="r">Gastos</th><th className="r">Neto</th></tr></thead>
          <tbody>
            {s.lines.map((l) => {
              const c = contract(l.contractId);
              const exp = l.expenses.reduce((a, e) => a + e.amount.cents, 0);
              return (
                <tr key={l.contractId}>
                  <td>
                    <b>{c ? propertyLabel(store, c.propertyId) : l.contractCode}</b>
                    <div className="doc-sub">{l.contractCode}{c ? ` · Inquilino: ${c.tenantIds.map((t) => personName(store, t)).join(", ")}` : ""}{l.shareBps !== 10000 ? ` · Su parte: ${l.shareBps / 100}%` : ""}</div>
                    {l.expenses.map((e) => <div key={e.id} className="doc-sub">Gasto: {e.description} ({formatMoney(e.amount)})</div>)}
                  </td>
                  <td className="r"><M m={l.collected} /></td>
                  <td className="r">−<M m={l.commission} /></td>
                  <td className="r">−<M m={{ cents: exp, currency }} /></td>
                  <td className="r"><M m={{ cents: l.collected.cents - l.commission.cents - exp, currency }} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <section className="doc-total">
          <div><span>Cobrado</span><M m={s.collected} /></div>
          <div><span>Comisión de administración</span><span>−<M m={s.commission} /></span></div>
          <div><span>Gastos a cargo del propietario</span><span>−<M m={s.expenses} /></span></div>
          <div className="net"><span>Neto a transferir</span><M m={s.net} /></div>
        </section>

        {rec?.externalTransfer && <p className="doc-note">Transferido el {formatDate(rec.externalTransfer.date)} · Operación {rec.externalTransfer.reference}</p>}
        <footer className="doc-foot">
          <span>Calculado con los pagos verificados y los gastos confirmados del mes.</span>
          <span>Hecho con Aldia</span>
        </footer>
      </article>
    </div>
  );
}
