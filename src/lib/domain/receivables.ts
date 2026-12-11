import { money, type Currency, type Money } from "./money";
import { addDays, addMonths, daysBetween, daysInMonth, periodOf, SOON_DAYS, type ISODate } from "./period";
import { audit, nextId, now } from "./store-ops";
import type { Id, PaymentMethod, Store } from "./types";

/**
 * Operaciones ya cerradas que quedan a cobrar: una venta en cuotas, un saldo de precio a 90 días,
 * una comisión que se paga en la escritura. Puede ser un solo pago o varias cuotas.
 * Aldia solo lleva la cuenta: no cobra ni mueve dinero.
 */
export type ReceivableKind = "venta" | "comision" | "otro";

export const KIND_LABEL: Record<ReceivableKind, string> = {
  venta: "Venta",
  comision: "Comisión",
  otro: "Otro",
};

export interface Installment {
  id: Id;
  /** 1, 2, 3… en el orden en que vencen. */
  n: number;
  dueDate: ISODate;
  amount: Money;
}

/** Plata que ya entró. Se aplica a las cuotas en orden: primero la que vence antes. */
export interface Collection {
  id: Id;
  date: ISODate;
  amount: Money;
  method: PaymentMethod;
  note?: string;
  by: string;
  at: string;
}

export interface Receivable {
  id: Id;
  orgId: Id;
  kind: ReceivableKind;
  /** Qué se vendió o de qué es la plata. Ej.: "Venta depto Rivadavia 1234". */
  title: string;
  debtorName: string;
  debtorPhone?: string;
  currency: Currency;
  installments: Installment[];
  collections: Collection[];
  notes?: string;
  createdBy: string;
  createdAt: string;
}

export interface NewReceivableInput {
  kind: ReceivableKind;
  title: string;
  debtorName: string;
  debtorPhone?: string;
  currency: Currency;
  /** Total a cobrar, en centavos. */
  totalCents: number;
  /** 1 = un solo pago. */
  count: number;
  /** Vencimiento del primer pago (o del único). */
  firstDue: ISODate;
  /** Cada cuántos meses vence la siguiente cuota. */
  everyMonths?: number;
  notes?: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const receivablesOf = (s: Store): Receivable[] => (s.receivables ??= []);

/** Misma fecha N meses después. Si el día no existe (31 en abril), usa el último día del mes. */
export function addMonthsToDate(d: ISODate, n: number): ISODate {
  const p = addMonths(periodOf(d), n);
  const day = Math.min(Number(d.slice(8, 10)), daysInMonth(p));
  return `${p}-${String(day).padStart(2, "0")}`;
}

/** Reparte el total en cuotas iguales; la última absorbe los centavos que sobran para que sume exacto. */
export function splitInstallments(totalCents: number, count: number): number[] {
  const base = Math.floor(totalCents / count);
  const out = Array.from({ length: count }, () => base);
  out[count - 1] += totalCents - base * count;
  return out;
}

export function addReceivable(store: Store, i: NewReceivableInput, actor: string): Receivable {
  if (!i.title.trim()) throw new Error("Escribí qué se vendió o de qué es la plata.");
  if (!i.debtorName.trim()) throw new Error("Escribí quién tiene que pagar.");
  if (!Number.isSafeInteger(i.totalCents) || i.totalCents <= 0) throw new Error("El total tiene que ser mayor a cero.");
  if (!Number.isInteger(i.count) || i.count < 1 || i.count > 120) throw new Error("La cantidad de pagos tiene que estar entre 1 y 120.");
  if (!DATE.test(i.firstDue)) throw new Error("Indicá cuándo vence el primer pago.");
  const every = i.everyMonths ?? 1;
  if (i.count > 1 && (!Number.isInteger(every) || every < 1 || every > 24)) throw new Error("Indicá cada cuántos meses vence cada cuota (entre 1 y 24).");
  if (i.totalCents < i.count) throw new Error("El total es muy chico para tantas cuotas.");

  const amounts = splitInstallments(i.totalCents, i.count);
  const r: Receivable = {
    id: nextId(store, "cob"),
    orgId: store.org.id,
    kind: i.kind,
    title: i.title.trim(),
    debtorName: i.debtorName.trim(),
    debtorPhone: i.debtorPhone?.trim() || undefined,
    currency: i.currency,
    installments: amounts.map((cents, k) => ({
      id: nextId(store, "cuo"),
      n: k + 1,
      dueDate: addMonthsToDate(i.firstDue, k * every),
      amount: money(cents, i.currency),
    })),
    collections: [],
    notes: i.notes?.trim() || undefined,
    createdBy: actor,
    createdAt: now(),
  };
  receivablesOf(store).push(r);
  audit(store, actor, "cargó una operación a cobrar", "a_cobrar", r.id, `${r.title} · ${i.count} pago(s)`);
  return r;
}

/**
 * Carga una operación con cuotas ya definidas (fechas e importes propios), por ejemplo desde una planilla
 * donde cada fila es una cuota. Las cuotas se numeran por fecha de vencimiento.
 */
export function addReceivablePlan(store: Store, i: { kind: ReceivableKind; title: string; debtorName: string; debtorPhone?: string; currency: Currency; notes?: string; installments: { dueDate: ISODate; cents: number }[] }, actor: string): Receivable {
  if (!i.title.trim()) throw new Error("Escribí qué se vendió o de qué es la plata.");
  if (!i.debtorName.trim()) throw new Error("Escribí quién tiene que pagar.");
  if (i.installments.length < 1 || i.installments.length > 120) throw new Error("La cantidad de pagos tiene que estar entre 1 y 120.");
  for (const x of i.installments) {
    if (!DATE.test(x.dueDate)) throw new Error("Cada cuota necesita una fecha de vencimiento.");
    if (!Number.isSafeInteger(x.cents) || x.cents <= 0) throw new Error("Cada cuota tiene que tener un importe mayor a cero.");
  }
  const sorted = [...i.installments].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const r: Receivable = {
    id: nextId(store, "cob"),
    orgId: store.org.id,
    kind: i.kind,
    title: i.title.trim(),
    debtorName: i.debtorName.trim(),
    debtorPhone: i.debtorPhone?.trim() || undefined,
    currency: i.currency,
    installments: sorted.map((x, k) => ({ id: nextId(store, "cuo"), n: k + 1, dueDate: x.dueDate, amount: money(x.cents, i.currency) })),
    collections: [],
    notes: i.notes?.trim() || undefined,
    createdBy: actor,
    createdAt: now(),
  };
  receivablesOf(store).push(r);
  audit(store, actor, "cargó una operación a cobrar", "a_cobrar", r.id, `${r.title} · ${r.installments.length} pago(s)`);
  return r;
}

export function getReceivable(store: Store, id: string): Receivable {
  const r = receivablesOf(store).find((x) => x.id === id);
  if (!r) throw new Error("No encontramos esa operación.");
  return r;
}

export const totalOf = (r: Receivable) => money(r.installments.reduce((s, x) => s + x.amount.cents, 0), r.currency);
export const collectedOf = (r: Receivable) => money(r.collections.reduce((s, x) => s + x.amount.cents, 0), r.currency);
export const balanceOf = (r: Receivable) => money(totalOf(r).cents - collectedOf(r).cents, r.currency);

export type InstallmentStatus = "cobrada" | "parcial" | "vencida" | "vence_pronto" | "a_vencer";

export const INSTALLMENT_LABEL: Record<InstallmentStatus, string> = {
  cobrada: "Cobrada",
  parcial: "Cobrada en parte",
  vencida: "Vencida",
  vence_pronto: "Vence pronto",
  a_vencer: "A vencer",
};

export interface InstallmentView extends Installment {
  paid: Money;
  remaining: Money;
  status: InstallmentStatus;
  /** Días de atraso (si venció) o días que faltan (si no). */
  days: number;
}

export { SOON_DAYS } from "./period";

/** Estado de cada cuota: lo cobrado se aplica en orden de vencimiento. */
export function installmentsView(r: Receivable, hoy: ISODate): InstallmentView[] {
  let pool = collectedOf(r).cents;
  return [...r.installments].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.n - b.n).map((x) => {
    const paid = Math.min(pool, x.amount.cents);
    pool -= paid;
    const remaining = x.amount.cents - paid;
    const until = daysBetween(hoy, x.dueDate);
    const status: InstallmentStatus = remaining === 0 ? "cobrada"
      : until < 0 ? "vencida"
      : paid > 0 ? "parcial"
      : until <= SOON_DAYS ? "vence_pronto" : "a_vencer";
    return { ...x, paid: money(paid, r.currency), remaining: money(remaining, r.currency), status, days: Math.abs(until) };
  });
}

export interface ReceivableSummary {
  r: Receivable;
  total: Money;
  collected: Money;
  balance: Money;
  overdue: Money;
  installments: InstallmentView[];
  /** Primera cuota con saldo. */
  next?: InstallmentView;
  done: boolean;
  /** Si sobra plata cobrada (se cobró de más). */
  overpaid: Money;
}

export function summarize(r: Receivable, hoy: ISODate): ReceivableSummary {
  const inst = installmentsView(r, hoy);
  const bal = balanceOf(r);
  return {
    r,
    total: totalOf(r),
    collected: collectedOf(r),
    balance: money(Math.max(0, bal.cents), r.currency),
    overpaid: money(Math.max(0, -bal.cents), r.currency),
    overdue: money(inst.filter((x) => x.status === "vencida").reduce((s, x) => s + x.remaining.cents, 0), r.currency),
    installments: inst,
    next: inst.find((x) => x.remaining.cents > 0),
    done: bal.cents <= 0,
  };
}

/**
 * Registra plata que entró. Sin importe, cobra completo lo que falta de la próxima cuota (el botón "Cobrada").
 * No deja cobrar más de lo que se debe: eso suele ser un error de tipeo.
 */
export function recordCollection(store: Store, receivableId: string, input: { date: ISODate; amountCents?: number; method: PaymentMethod; note?: string }, actor: string, hoy: ISODate): Collection {
  const r = getReceivable(store, receivableId);
  const s = summarize(r, hoy);
  if (s.done) throw new Error("Esta operación ya está cobrada completa.");
  if (!DATE.test(input.date)) throw new Error("Indicá la fecha en que entró la plata.");
  const cents = input.amountCents ?? s.next!.remaining.cents;
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error("El importe tiene que ser mayor a cero.");
  if (cents > s.balance.cents) throw new Error("Ese importe es mayor a lo que falta cobrar. Revisá el número.");
  const c: Collection = { id: nextId(store, "ing"), date: input.date, amount: money(cents, r.currency), method: input.method, note: input.note?.trim() || undefined, by: actor, at: now() };
  r.collections.push(c);
  audit(store, actor, "registró un cobro", "a_cobrar", r.id, `${cents / 100} ${r.currency}`);
  return c;
}

/** Borra un cobro mal cargado: la cuota vuelve a figurar como pendiente. */
export function deleteCollection(store: Store, receivableId: string, collectionId: string, actor: string) {
  const r = getReceivable(store, receivableId);
  const c = r.collections.find((x) => x.id === collectionId);
  if (!c) throw new Error("No encontramos ese cobro.");
  r.collections = r.collections.filter((x) => x.id !== collectionId);
  audit(store, actor, "borró un cobro", "a_cobrar", r.id, `${c.amount.cents / 100} ${c.amount.currency}`);
}

/** Borra la operación completa con sus cuotas y cobros. */
export function deleteReceivable(store: Store, receivableId: string, actor: string) {
  const r = getReceivable(store, receivableId);
  store.receivables = receivablesOf(store).filter((x) => x.id !== r.id);
  audit(store, actor, "borró una operación a cobrar", "a_cobrar", r.id, r.title);
}

/** Cambia la fecha o el importe de una cuota (se renegoció). El total cambia con ella. */
export function editInstallment(store: Store, receivableId: string, installmentId: string, change: { dueDate?: ISODate; amountCents?: number }, actor: string) {
  const r = getReceivable(store, receivableId);
  const x = r.installments.find((i) => i.id === installmentId);
  if (!x) throw new Error("No encontramos esa cuota.");
  if (change.dueDate !== undefined) {
    if (!DATE.test(change.dueDate)) throw new Error("La fecha no es válida.");
    x.dueDate = change.dueDate;
  }
  if (change.amountCents !== undefined) {
    if (!Number.isSafeInteger(change.amountCents) || change.amountCents <= 0) throw new Error("El importe tiene que ser mayor a cero.");
    if (totalOf(r).cents - x.amount.cents + change.amountCents < collectedOf(r).cents) throw new Error("Con ese importe, lo ya cobrado superaría el total. Borrá primero el cobro que sobra.");
    x.amount = money(change.amountCents, r.currency);
  }
  // Se renumeran por fecha para que "cuota 1, 2, 3" siga el orden de vencimiento.
  r.installments.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.n - b.n).forEach((i, k) => (i.n = k + 1));
  audit(store, actor, "cambió una cuota", "a_cobrar", r.id, `cuota ${x.n}`);
}

/** Saca una cuota que no se va a cobrar (por ejemplo, se perdonó). No se puede si ya hay plata aplicada a ella. */
export function deleteInstallment(store: Store, receivableId: string, installmentId: string, actor: string, hoy: ISODate) {
  const r = getReceivable(store, receivableId);
  if (r.installments.length === 1) throw new Error("Es el único pago: borrá la operación completa.");
  const v = installmentsView(r, hoy).find((i) => i.id === installmentId);
  if (!v) throw new Error("No encontramos esa cuota.");
  if (v.paid.cents > 0) throw new Error("Esta cuota ya tiene plata cobrada. Borrá primero ese cobro.");
  r.installments = r.installments.filter((i) => i.id !== installmentId).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  r.installments.forEach((i, k) => (i.n = k + 1));
  audit(store, actor, "borró una cuota", "a_cobrar", r.id, `cuota ${v.n}`);
}

/** Próximos vencimientos de todas las operaciones: primero lo vencido, después lo que vence antes. */
export function upcoming(store: Store, hoy: ISODate, horizonDays = 60) {
  const limit = addDays(hoy, horizonDays);
  return receivablesOf(store)
    .flatMap((r) => installmentsView(r, hoy).filter((x) => x.remaining.cents > 0 && x.dueDate <= limit).map((x) => ({ r, x })))
    .sort((a, b) => a.x.dueDate.localeCompare(b.x.dueDate));
}

/** Totales por moneda: nunca se suman pesos con dólares. */
export function receivableTotals(store: Store, hoy: ISODate) {
  const list = receivablesOf(store).map((r) => summarize(r, hoy));
  const cur = [...new Set(list.map((s) => s.r.currency))] as Currency[];
  const soon = addDays(hoy, 30);
  return cur.map((currency) => {
    const xs = list.filter((s) => s.r.currency === currency);
    const c = (f: (s: ReceivableSummary) => number) => money(xs.reduce((t, s) => t + f(s), 0), currency);
    return {
      currency,
      balance: c((s) => s.balance.cents),
      overdue: c((s) => s.overdue.cents),
      next30: c((s) => s.installments.filter((x) => x.status !== "vencida" && x.dueDate <= soon).reduce((t, x) => t + x.remaining.cents, 0)),
      collected: c((s) => s.collected.cents),
    };
  });
}

/** Texto de recordatorio para mandar por WhatsApp desde el teléfono. */
export function collectionReminder(r: Receivable, x: InstallmentView, org: string, fmt: (m: Money) => string, date: (d: ISODate) => string): string {
  const which = r.installments.length > 1 ? `la cuota ${x.n} de ${r.installments.length}` : "el pago";
  const when = x.status === "vencida" ? `venció el ${date(x.dueDate)}` : `vence el ${date(x.dueDate)}`;
  return `Hola ${r.debtorName.split(" ")[0]}, te escribimos de ${org}. Te recordamos que ${which} de "${r.title}" ${when}. Importe: ${fmt(x.remaining)}. Cuando lo abones, avisanos así lo registramos. ¡Gracias!`;
}
