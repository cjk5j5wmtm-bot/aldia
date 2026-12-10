import { chargesFor } from "./charges";
import { money, type Currency, type Money } from "./money";
import { addDays, periodOf, type ISODate } from "./period";
import { receivablesOf, installmentsView } from "./receivables";
import type { Store } from "./types";

export interface WeekItem {
  kind: "alquiler" | "cuota";
  who: string;
  what: string;
  amount: Money;
  href: string;
}

export interface WeekDay {
  date: ISODate;
  /** Totales por moneda: nunca se suman pesos con dólares. */
  totals: Money[];
  items: WeekItem[];
}

const totalsOf = (items: WeekItem[]): Money[] => {
  const cur = [...new Set(items.map((i) => i.amount.currency))] as Currency[];
  return cur.map((c) => money(items.filter((i) => i.amount.currency === c).reduce((s, i) => s + i.amount.cents, 0), c));
};

/**
 * Lo que tiene que entrar en los próximos 7 días (alquileres + cuotas de A cobrar), día por día,
 * y lo que ya está atrasado. Solo cuenta saldos: lo cobrado no aparece.
 */
export function weekAhead(store: Store, hoy: ISODate, days = 7): { overdue: WeekDay; days: WeekDay[] } {
  const end = addDays(hoy, days - 1);
  // Solo el mes en curso (y el siguiente si la semana lo cruza): los meses viejos que nunca se cargaron no son deuda real.
  const periods = [...new Set([periodOf(hoy), periodOf(end)])];
  const name = (id?: string) => store.people.find((p) => p.id === id)?.name ?? "Sin nombre";
  const all: (WeekItem & { date: ISODate })[] = [];
  for (const p of periods) {
    for (const ch of chargesFor(store, p, hoy)) {
      if (ch.balance.cents <= 0 || ch.dueDate > end) continue;
      all.push({ kind: "alquiler", date: ch.dueDate, who: name(ch.contract.tenantIds[0]), what: `Alquiler ${ch.contract.code}`, amount: ch.balance, href: `/cobranzas?periodo=${p}` });
    }
  }
  for (const r of receivablesOf(store)) {
    for (const x of installmentsView(r, hoy)) {
      if (x.remaining.cents <= 0 || x.dueDate > end) continue;
      all.push({ kind: "cuota", date: x.dueDate, who: r.debtorName, what: r.installments.length > 1 ? `Cuota ${x.n} · ${r.title}` : r.title, amount: x.remaining, href: "/a-cobrar" });
    }
  }
  const late = all.filter((i) => i.date < hoy);
  const out: WeekDay[] = [];
  for (let k = 0; k < days; k++) {
    const date = addDays(hoy, k);
    const items = all.filter((i) => i.date === date);
    out.push({ date, items, totals: totalsOf(items) });
  }
  return { overdue: { date: hoy, items: late, totals: totalsOf(late) }, days: out };
}
