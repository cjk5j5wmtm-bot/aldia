import { money, type Currency } from "./money";
import { addMonths, periodOf, type ISODate, type Period } from "./period";
import { audit, nextId } from "./store-ops";
import type { AdjustmentClause, Contract, IndexName, Person, Store } from "./types";

/** Cuenta nueva: sin contratos, personas ni índices. Todo lo carga la inmobiliaria. */
export function emptyStore(orgId: string, name: string): Store {
  return {
    org: { id: orgId, name, isDemo: false },
    people: [], properties: [], contracts: [], indexValues: [], adjustments: [],
    payments: [], expenses: [], settlements: [], closes: [], audit: [],
    clearedCharges: [], hiddenItems: [], receivables: [], seq: 1000,
  };
}

/** Borra todos los datos de la cuenta y deja solo la organización (nombre, suscripción y respuestas). */
export function resetToEmpty(store: Store, actor: string): Store {
  const s = emptyStore(store.org.id, store.org.name);
  s.org = { ...store.org, isDemo: false };
  audit(s, actor, "borró todos los datos de la cuenta", "cuenta", s.org.id);
  return s;
}

export interface NewContractInput {
  code?: string;
  address: string;
  unit?: string;
  tenantName: string;
  tenantPhone?: string;
  owners: { name: string; phone?: string; sharePct: number }[];
  startDate: ISODate;
  endDate: ISODate;
  currency: Currency;
  rentCents: number;
  dueDay: number;
  commissionPct: number;
  commissionPaidBy: "propietario" | "inquilino";
  adjustment?: { index: IndexName; everyMonths: number; firstPeriod?: Period; referenceLagMonths?: number; clauseText?: string } | null;
  lateFee?: { dailyRatePct: number; graceDays: number } | null;
  notes?: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Busca una persona por nombre (sin distinguir mayúsculas) para que el mismo dueño agrupe todos sus contratos. */
function personByName(store: Store, name: string, phone?: string): Person {
  const found = store.people.find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (found) {
    if (phone && !found.phone) found.phone = phone;
    return found;
  }
  const p: Person = { id: nextId(store, "per"), orgId: store.org.id, name: name.trim(), phone: phone || undefined };
  store.people.push(p);
  return p;
}

function nextCode(store: Store) {
  const nums = store.contracts.map((c) => Number(/^C-(\d+)$/.exec(c.code)?.[1] ?? 0));
  return `C-${String(Math.max(0, ...nums) + 1).padStart(3, "0")}`;
}

export function addContract(store: Store, i: NewContractInput, actor: string): Contract {
  if (!i.address.trim()) throw new Error("Escribí la dirección de la propiedad.");
  if (!i.tenantName.trim()) throw new Error("Escribí el nombre del inquilino.");
  const owners = i.owners.filter((o) => o.name.trim());
  if (!owners.length) throw new Error("Escribí el nombre del propietario.");
  const totalPct = owners.reduce((s, o) => s + o.sharePct, 0);
  if (Math.abs(totalPct - 100) > 0.001) throw new Error(`Los porcentajes de los propietarios tienen que sumar 100% (ahora suman ${totalPct}%).`);
  if (!DATE.test(i.startDate) || !DATE.test(i.endDate)) throw new Error("Completá las fechas de inicio y fin.");
  if (i.endDate <= i.startDate) throw new Error("La fecha de fin tiene que ser posterior a la de inicio.");
  if (!(i.rentCents > 0)) throw new Error("El alquiler tiene que ser mayor a cero.");
  if (!Number.isInteger(i.dueDay) || i.dueDay < 1 || i.dueDay > 31) throw new Error("El día de vencimiento tiene que estar entre 1 y 31.");
  if (!(i.commissionPct >= 0 && i.commissionPct <= 100)) throw new Error("La comisión tiene que estar entre 0% y 100%.");
  const code = i.code?.trim() || nextCode(store);
  if (store.contracts.some((c) => c.code.toLowerCase() === code.toLowerCase())) throw new Error(`Ya tenés un contrato con el código ${code}.`);

  let adjustment: AdjustmentClause | null = null;
  if (i.adjustment) {
    const a = i.adjustment;
    if (!Number.isInteger(a.everyMonths) || a.everyMonths < 1 || a.everyMonths > 36) throw new Error("Indicá cada cuántos meses se actualiza (entre 1 y 36).");
    adjustment = {
      index: a.index,
      everyMonths: a.everyMonths,
      firstPeriod: a.firstPeriod || addMonths(periodOf(i.startDate), a.everyMonths),
      referenceLagMonths: a.referenceLagMonths,
      clauseText: a.clauseText || undefined,
    };
  }
  let lateFee: Contract["lateFee"] = null;
  if (i.lateFee) {
    const { dailyRatePct, graceDays } = i.lateFee;
    if (!(dailyRatePct > 0 && dailyRatePct <= 5)) throw new Error("El interés punitorio diario tiene que estar entre 0% y 5%.");
    if (!Number.isInteger(graceDays) || graceDays < 0) throw new Error("Los días de gracia tienen que ser un número entero.");
    lateFee = {
      kind: "interes_diario_simple",
      dailyRateBps: Math.round(dailyRatePct * 100),
      graceDays,
      accrueFrom: "vencimiento",
      clauseText: `Cargado a mano: ${String(dailyRatePct).replace(".", ",")}% diario desde el vencimiento, con ${graceDays} días de gracia.`,
    };
  }

  const prop = { id: nextId(store, "prp"), orgId: store.org.id, address: i.address.trim(), unit: i.unit?.trim() || undefined };
  store.properties.push(prop);
  const tenant = personByName(store, i.tenantName, i.tenantPhone);
  const shares = owners.map((o) => ({ ownerId: personByName(store, o.name, o.phone).id, shareBps: Math.round(o.sharePct * 100) }));
  // Redondeo: el último propietario se queda con la diferencia para sumar exactamente 100%.
  shares[shares.length - 1].shareBps += 10000 - shares.reduce((s, o) => s + o.shareBps, 0);

  const c: Contract = {
    id: nextId(store, "ctr"), orgId: store.org.id, code, propertyId: prop.id, owners: shares, tenantIds: [tenant.id],
    startDate: i.startDate, endDate: i.endDate, currency: i.currency, initialRent: money(i.rentCents, i.currency), dueDay: i.dueDay,
    adjustment, commissionBps: Math.round(i.commissionPct * 100), commissionPaidBy: i.commissionPaidBy, lateFee,
    notes: i.notes?.trim() || undefined, status: "activo",
  };
  store.contracts.push(c);
  audit(store, actor, "cargó un contrato", "contrato", c.id, `${c.code} · ${prop.address}`);
  return c;
}

/**
 * Borra un contrato y lo que depende solo de él: sus pagos, gastos y aumentos aprobados.
 * No se puede si ya entró en una liquidación aprobada a un propietario: cambiaría lo que se le informó.
 */
export function deleteContract(store: Store, contractId: string, actor: string) {
  const c = store.contracts.find((x) => x.id === contractId);
  if (!c) throw new Error("No encontramos ese contrato.");
  if (store.settlements.some((r) => r.snapshot.lines.some((l) => l.contractId === c.id))) {
    throw new Error("Este contrato ya está en una liquidación aprobada a un propietario. No se puede borrar sin cambiar lo que se le informó.");
  }
  const mine = (key: string) => key.startsWith(`${c.id}:`);
  // Pagos: se sacan las asignaciones a este contrato; si el pago no queda asignado a nada más, se borra.
  store.payments = store.payments.filter((p) => {
    const touched = p.allocations.some((a) => mine(a.chargeKey));
    if (!touched) return true;
    p.allocations = p.allocations.filter((a) => !mine(a.chargeKey));
    return p.allocations.length > 0;
  });
  store.expenses = store.expenses.filter((e) => e.contractId !== c.id);
  store.adjustments = store.adjustments.filter((a) => a.contractId !== c.id);
  store.contracts = store.contracts.filter((x) => x.id !== c.id);
  store.clearedCharges = (store.clearedCharges ?? []).filter((k) => !mine(k));
  store.hiddenItems = (store.hiddenItems ?? []).filter((k) => k !== `contrato:${c.id}`);
  // Personas y propiedades que ya no aparecen en ningún contrato.
  const used = new Set(store.contracts.flatMap((x) => [...x.tenantIds, ...x.owners.map((o) => o.ownerId)]));
  store.people = store.people.filter((p) => used.has(p.id));
  store.properties = store.properties.filter((p) => store.contracts.some((x) => x.propertyId === p.id));
  audit(store, actor, "borró un contrato", "contrato", c.id, c.code);
}
