import Link from "next/link";
import { CHARGE_LABEL, type Charge } from "./domain/charges";
import { formatMoney, sum, type Currency, type Money } from "./domain/money";
import { addMonths, dueText, formatPeriod, type Period } from "./domain/period";
import type { Store } from "./domain/types";
import type { Step } from "./domain/close";

/** Logo de Aldia: casa en dos azules con un tilde adentro. El mismo dibujo está en src/app/icon.svg (favicon). */
export const Logo = ({ size = 28 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
    <defs>
      <linearGradient id="aldia-l" x1="0" y1="1" x2="0.6" y2="0"><stop offset="0" stopColor="#0A2FC2" /><stop offset="1" stopColor="#1F55F0" /></linearGradient>
      <linearGradient id="aldia-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3D86FF" /><stop offset="1" stopColor="#5AA9FF" /></linearGradient>
    </defs>
    <path d="M26 2 46 15.2V26L26 12.6Z" fill="url(#aldia-r)" stroke="url(#aldia-r)" strokeWidth="2" strokeLinejoin="round" />
    <path d="M26 2V12.6L13 21.4V46H2V17.6Z" fill="url(#aldia-l)" stroke="url(#aldia-l)" strokeWidth="2" strokeLinejoin="round" />
    <path d="M18 33.5 23.5 39.5 34 29" fill="none" stroke="#1766FF" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** Marca escrita como en el logo: "Aldia" con el punto de la i en azul. */
export const Wordmark = () => (
  <span className="wordmark" aria-label="Aldia">Ald<span className="wm-i">ı</span>a</span>
);

export const M = ({ m }: { m: Money }) => <span className="num">{formatMoney(m)}</span>;

export const personName = (s: Store, id: string) => s.people.find((p) => p.id === id)?.name ?? "Sin nombre";
export const propertyLabel = (s: Store, id: string) => {
  const p = s.properties.find((x) => x.id === id);
  return p ? `${p.address}${p.unit ? `, ${p.unit}` : ""}` : "Sin inmueble";
};

export function PeriodPicker({ period, base }: { period: Period; base: string }) {
  const sep = base.includes("?") ? "&" : "?";
  return (
    <div className="period" aria-label="Período activo">
      <Link href={`${base}${sep}periodo=${addMonths(period, -1)}`} aria-label="Mes anterior">←</Link>
      <span>{formatPeriod(period)}</span>
      <Link href={`${base}${sep}periodo=${addMonths(period, 1)}`} aria-label="Mes siguiente">→</Link>
    </div>
  );
}

export function ChargeChip({ c }: { c: Charge }) {
  if (c.status === "pagado") return <span className="chip ok">{CHARGE_LABEL.pagado}</span>;
  const d = dueText(c.daysUntilDue);
  // Pago parcial que todavía no venció: se aclara que pagó una parte.
  const text = c.status === "parcial" ? `${CHARGE_LABEL.parcial} · ${d.text.toLowerCase()}` : d.text;
  return <span className={`chip ${d.tone}`}>{text}</span>;
}

/** Totales por moneda: nunca se suman pesos con dólares. */
export function totalsByCurrency(charges: Charge[]) {
  const cur = [...new Set(charges.map((c) => c.contract.currency))] as Currency[];
  return cur.map((currency) => {
    const cs = charges.filter((c) => c.contract.currency === currency);
    return {
      currency,
      expected: sum(cs.map((c) => c.amount), currency),
      received: sum(cs.map((c) => c.confirmed), currency),
      pending: sum(cs.map((c) => (c.balance.cents > 0 ? c.balance : { cents: 0, currency })), currency),
      provisional: cs.some((c) => c.provisional),
    };
  });
}

/** Etapas del cierre como control segmentado: punto verde si está completa, ámbar si falta algo. Sin números. */
export function Stages({ steps, period, current }: { steps: Step[]; period: Period; current: string }) {
  return (
    <nav className="stages" aria-label="Etapas del cierre">
      {steps.map((s) => (
        <Link key={s.key} href={`/cierre?periodo=${period}&paso=${s.key}`} aria-current={s.key === current ? "step" : undefined}>
          <span className={`st ${s.complete ? "done" : ""}`} aria-label={s.complete ? "Completa" : "Con pendientes"} />
          {SHORT_STEP[s.key] ?? s.title}
        </Link>
      ))}
    </nav>
  );
}
const SHORT_STEP: Record<string, string> = { preparar: "Preparar", cobrar: "Cobrar", conciliar: "Conciliar", liquidar: "Liquidar", cerrar: "Cerrar" };
