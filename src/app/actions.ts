"use server";

import { revalidatePath } from "next/cache";
import { closePeriod } from "@/lib/domain/close";
import { money, type Currency } from "@/lib/domain/money";
import { addExpense, approveAdjustment, confirmExpense, discardExpense, loadIndexValue } from "@/lib/domain/operations";
import { allocate, confirmPayment, recordPayment, reverseAllocation, voidPayment } from "@/lib/domain/payments";
import { approveSettlement, markSettlementInformed, registerExternalTransfer } from "@/lib/domain/settlements";
import { audit } from "@/lib/domain/store-ops";
import type { Expense, IndexName, PaymentMethod } from "@/lib/domain/types";
import type { Store } from "@/lib/domain/types";
import { saveStore, session, today } from "@/lib/server/store";
import { addContract, deleteContract, resetToEmpty } from "@/lib/domain/contracts";
import { redirect } from "next/navigation";
import { chargesFor as _chargesFor } from "@/lib/domain/charges";
import { clearCharges, restoreCharges } from "@/lib/domain/cleared";
import { hideItem, showItem } from "@/lib/domain/hidden";
import { addReceivable, deleteCollection, deleteInstallment, deleteReceivable, editInstallment, recordCollection, type ReceivableKind } from "@/lib/domain/receivables";
import { formatMoney } from "@/lib/domain/money";
import type { SheetKind } from "@/lib/domain/sheets";

export interface ActionResult {
  ok: boolean;
  message: string;
}

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Convierte "1.234,56" o "1234,56" o "1234" en centavos. Rechaza formatos ambiguos como "1,234.56". */
function parseAmount(raw: string): number {
  const v = raw.replace(/\s|\$/g, "");
  if (!v) throw new Error("Ingresá un importe.");
  if (/^\d{1,3}(\.\d{3})*(,\d{1,2})?$/.test(v) || /^\d+(,\d{1,2})?$/.test(v)) {
    return Math.round(Number(v.replace(/\./g, "").replace(",", ".")) * 100);
  }
  throw new Error(`No entiendo el importe "${raw}". Usá el formato 1.234,56 (punto para miles, coma para centavos).`);
}

/** Ejecuta un cambio sobre los datos de la cuenta con sesión iniciada. Si falla, no se guarda nada. */
async function run(fn: (s: Store, ACTOR: string, hoy: string) => string): Promise<ActionResult> {
  const ctx = await session();
  if (!ctx) return { ok: false, message: "Tu sesión venció. Volvé a ingresar." };
  const store = structuredClone(ctx.store);
  try {
    const message = fn(store, ctx.actor, today(store));
    await saveStore(store);
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "No se pudo completar la acción." };
  }
}

export async function approveAdjustmentAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => {
    approveAdjustment(s, str(f, "contractId"), str(f, "period"), ACTOR);
    return "Aumento aprobado. El nuevo importe rige desde este período.";
  });
}

export async function loadIndexAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => {
    const value = Number(str(f, "value").replace(",", "."));
    loadIndexValue(s, str(f, "index") as IndexName, str(f, "period"), value, str(f, "source"), ACTOR);
    return "Valor del índice guardado con su fuente.";
  });
}

export async function setLagAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => {
    const c = s.contracts.find((x) => x.id === str(f, "contractId"));
    if (!c?.adjustment) throw new Error("El contrato no tiene cláusula de actualización.");
    const lag = Number(str(f, "lag"));
    if (!Number.isInteger(lag) || lag < 0 || lag > 3) throw new Error("El rezago tiene que ser 0, 1, 2 o 3 meses.");
    if (!str(f, "basis")) throw new Error("Escribí en qué parte del contrato te basaste.");
    c.adjustment.referenceLagMonths = lag;
    c.adjustment.clauseText = `${c.adjustment.clauseText ?? ""} [Rezago definido: ${lag} mes(es). Base: ${str(f, "basis")}]`.trim();
    audit(s, ACTOR, "definió el rezago del índice", "contrato", c.id, `${lag} mes(es)`, str(f, "basis"));
    return "Regla guardada. El aumento ya se puede calcular si están los valores del índice.";
  });
}

export async function recordPaymentAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => {
    const currency = str(f, "currency") as Currency;
    const { payment, duplicate } = recordPayment(s, {
      amount: money(parseAmount(str(f, "amount")), currency),
      method: str(f, "method") as PaymentMethod,
      effectiveDate: str(f, "date"),
      reference: str(f, "reference") || undefined,
      payerNote: str(f, "note") || undefined,
      source: "manual",
      status: str(f, "verified") === "si" ? "confirmado" : "informado",
    }, ACTOR);
    if (duplicate) throw new Error("Ya hay un pago registrado con esos datos. No lo cargué de nuevo para evitar duplicarlo.");
    const contractId = str(f, "contractId");
    if (contractId) {
      const period = str(f, "period");
      const c = s.contracts.find((x) => x.id === contractId);
      allocate(s, payment.id, contractId, period, Math.min(payment.amount.cents, parseAmount(str(f, "amount"))), ACTOR, hoy);
      return `Pago registrado y asignado a ${c?.code}.`;
    }
    return "Pago registrado. Quedó sin asignar: asignalo a un alquiler en la lista de pagos.";
  });
}

export async function confirmPaymentAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => (confirmPayment(s, str(f, "paymentId"), ACTOR), "Pago confirmado: ahora cuenta como cobrado."));
}

export async function allocateAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => {
    const [contractId, period] = str(f, "chargeKey").split(":");
    if (!contractId) throw new Error("Elegí a qué alquiler corresponde.");
    allocate(s, str(f, "paymentId"), contractId, period, parseAmount(str(f, "amount")), ACTOR, hoy);
    return "Pago asignado.";
  });
}

export async function reverseAllocationAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => (reverseAllocation(s, str(f, "paymentId"), str(f, "allocationId"), ACTOR, str(f, "reason")), "Asignación revertida. Queda en el historial."));
}

export async function voidPaymentAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => (voidPayment(s, str(f, "paymentId"), ACTOR, str(f, "reason")), "Pago anulado. Queda en el historial."));
}

export async function addExpenseAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => {
    const c = s.contracts.find((x) => x.id === str(f, "contractId"));
    if (!c) throw new Error("Elegí el contrato.");
    addExpense(s, {
      contractId: c.id, description: str(f, "description"), category: str(f, "category") as Expense["category"],
      amount: money(parseAmount(str(f, "amount")), c.currency), date: str(f, "date"), bornBy: str(f, "bornBy") as Expense["bornBy"],
      period: str(f, "period"), provider: str(f, "provider") || undefined,
    }, ACTOR);
    return "Gasto cargado como pendiente. Confirmalo para que se descuente.";
  });
}

export async function confirmExpenseAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => (confirmExpense(s, str(f, "expenseId"), ACTOR), "Gasto confirmado."));
}

export async function discardExpenseAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => (discardExpense(s, str(f, "expenseId"), ACTOR, str(f, "reason")), "Gasto descartado."));
}

export async function approveSettlementAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => (approveSettlement(s, str(f, "ownerId"), str(f, "period"), str(f, "currency") as Currency, ACTOR, hoy), "Liquidación aprobada. Quedó guardada tal como está ahora."));
}

export async function informSettlementAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => (markSettlementInformed(s, str(f, "id"), ACTOR), "Marcada como informada al propietario."));
}

export async function transferAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => (registerExternalTransfer(s, str(f, "id"), str(f, "date"), str(f, "reference"), ACTOR), "Transferencia registrada. Aldia no la ejecuta: solo deja constancia."));
}

export async function closePeriodAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => (closePeriod(s, str(f, "period"), ACTOR, hoy, str(f, "reason") || undefined), "Mes cerrado. Queda guardado quién y cuándo lo cerró."));
}

/** Borra todos los datos de la cuenta (contratos, personas, pagos, índices). Conserva la cuenta y la suscripción. */
export async function resetAllAction() {
  const ctx = await session();
  if (!ctx) return;
  await saveStore(resetToEmpty(ctx.store, ctx.actor));
  revalidatePath("/", "layout");
  redirect("/");
}

const num = (f: FormData, k: string) => Number(str(f, k).replace(",", "."));

export async function addContractAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  let id = "";
  const res = await run((s, ACTOR) => {
    const owners = [0, 1, 2]
      .map((n) => ({ name: str(f, `owner${n}`), phone: str(f, `ownerPhone${n}`) || undefined, sharePct: str(f, `ownerPct${n}`) ? num(f, `ownerPct${n}`) : NaN }))
      .filter((o) => o.name);
    if (owners.length === 1 && Number.isNaN(owners[0].sharePct)) owners[0].sharePct = 100;
    if (owners.some((o) => Number.isNaN(o.sharePct))) throw new Error("Con más de un propietario, indicá el porcentaje de cada uno.");
    const idx = str(f, "index");
    const lag = str(f, "lag");
    const c = addContract(s, {
      code: str(f, "code") || undefined,
      address: str(f, "address"), unit: str(f, "unit") || undefined,
      tenantName: str(f, "tenant"), tenantPhone: str(f, "tenantPhone") || undefined,
      owners,
      startDate: str(f, "startDate"), endDate: str(f, "endDate"),
      currency: (str(f, "currency") || "ARS") as Currency,
      rentCents: parseAmount(str(f, "rent")),
      dueDay: num(f, "dueDay"),
      commissionPct: str(f, "commission") ? num(f, "commission") : 0,
      commissionPaidBy: str(f, "commissionPaidBy") === "inquilino" ? "inquilino" : "propietario",
      adjustment: idx ? { index: idx as IndexName, everyMonths: num(f, "everyMonths"), firstPeriod: str(f, "firstPeriod") || undefined, referenceLagMonths: lag === "" ? undefined : Number(lag), clauseText: str(f, "clause") || undefined } : null,
      lateFee: str(f, "lateRate") ? { dailyRatePct: num(f, "lateRate"), graceDays: str(f, "grace") ? num(f, "grace") : 0 } : null,
      notes: str(f, "notes") || undefined,
    }, ACTOR);
    id = c.id;
    return `Contrato ${c.code} cargado.`;
  });
  if (res.ok) redirect(`/contratos/${id}`);
  return res;
}

export async function deleteContractAction(_: ActionResult | null, f: FormData) {
  const res = await run((s, ACTOR) => (deleteContract(s, str(f, "id"), ACTOR), "Contrato borrado."));
  if (res.ok && str(f, "volver")) redirect("/contratos");
  return res;
}

/** Saca de la lista de Cobranzas un alquiler pagado ("key"), o todos los pagados del período si no viene "key". */
export async function clearChargesAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => {
    const key = str(f, "key");
    const paid = _chargesFor(s, str(f, "period"), hoy).filter((c) => (key ? c.key === key : c.status === "pagado" && !s.clearedCharges?.includes(c.key)));
    if (key && paid.length === 0) throw new Error("No encontramos ese alquiler.");
    if (paid.length === 0) return "No había alquileres pagados para quitar.";
    clearCharges(s, paid, ACTOR);
    return paid.length === 1 ? "Lo sacamos de la lista. El pago sigue registrado." : `Sacamos ${paid.length} alquileres pagados de la lista. Los pagos siguen registrados.`;
  });
}

export async function restoreChargesAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR) => {
    const key = str(f, "key");
    restoreCharges(s, key ? [key] : [...(s.clearedCharges ?? [])].filter((k) => k.endsWith(`:${str(f, "period")}`)), ACTOR);
    return "Volvió a la lista.";
  });
}

export async function hideItemAction(_: ActionResult | null, f: FormData) {
  const key = str(f, "key");
  return run((s, ACTOR) => (hideItem(s, key, ACTOR), key.startsWith("pago:") || key.startsWith("gasto:") ? "Borrado." : "Lo sacamos de la lista."));
}

export async function showItemAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR) => (showItem(s, str(f, "key"), ACTOR), "Volvió a la lista."));
}

// ── Operaciones a cobrar (ventas en cuotas, saldos a cobrar más adelante) ──

export async function addReceivableAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR) => {
    const plan = str(f, "plan");
    const count = plan === "cuotas" ? num(f, "count") : 1;
    const r = addReceivable(s, {
      kind: (str(f, "kind") || "venta") as ReceivableKind,
      title: str(f, "title"),
      debtorName: str(f, "debtor"),
      debtorPhone: str(f, "phone") || undefined,
      currency: (str(f, "currency") || "ARS") as Currency,
      totalCents: parseAmount(str(f, "total")),
      count,
      firstDue: str(f, "firstDue"),
      everyMonths: plan === "cuotas" ? (str(f, "every") ? num(f, "every") : 1) : 1,
      notes: str(f, "notes") || undefined,
    }, ACTOR);
    return r.installments.length === 1 ? `"${r.title}" cargada: un pago a cobrar.` : `"${r.title}" cargada en ${r.installments.length} cuotas.`;
  });
}

export async function collectAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => {
    const amount = str(f, "amount");
    const c = recordCollection(s, str(f, "id"), {
      date: str(f, "date") || hoy,
      amountCents: amount ? parseAmount(amount) : undefined,
      method: (str(f, "method") || "transferencia") as PaymentMethod,
      note: str(f, "note") || undefined,
    }, ACTOR, hoy);
    return `Cobro de ${formatMoney(c.amount)} registrado.`;
  });
}

export async function deleteCollectionAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR) => (deleteCollection(s, str(f, "id"), str(f, "collectionId"), ACTOR), "Cobro borrado."));
}

export async function deleteReceivableAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR) => (deleteReceivable(s, str(f, "id"), ACTOR), "Operación borrada."));
}

export async function deleteInstallmentAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR, hoy) => (deleteInstallment(s, str(f, "id"), str(f, "installmentId"), ACTOR, hoy), "Cuota borrada."));
}

export async function editInstallmentAction(_: ActionResult | null, f: FormData) {
  return run((s, ACTOR) => {
    const amount = str(f, "amount");
    editInstallment(s, str(f, "id"), str(f, "installmentId"), { dueDate: str(f, "dueDate") || undefined, amountCents: amount ? parseAmount(amount) : undefined }, ACTOR);
    return "Cuota actualizada.";
  });
}

/**
 * Importa una planilla de cualquier sección. Se vuelve a leer acá con las mismas reglas de la vista previa
 * (y con los datos actuales de la cuenta), así lo que se guarda es exactamente lo que se mostró.
 */
export async function importSheetAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const { applySheet, parseSheet, sheetContext, SHEET_KINDS, kindLabel } = await import("@/lib/domain/sheets");
  const kind = str(f, "kind") as SheetKind;
  if (!SHEET_KINDS.includes(kind)) return { ok: false, message: "Elegí qué tipo de planilla es." };
  let table: string[][];
  let mapping: Record<string, number>;
  let contractFor: Record<number, string>;
  try {
    table = JSON.parse(str(f, "table"));
    mapping = JSON.parse(str(f, "mapping") || "{}");
    contractFor = JSON.parse(str(f, "contractFor") || "{}");
    if (!Array.isArray(table) || !table.every((r) => Array.isArray(r) && r.every((c) => typeof c === "string"))) throw new Error();
  } catch {
    return { ok: false, message: "No pude leer la planilla. Volvé a subirla." };
  }
  if (table.length > 5001) return { ok: false, message: "La planilla tiene más de 5.000 filas. Dividila en partes." };
  const headerRow = str(f, "headerRow") ? Number(str(f, "headerRow")) : undefined;
  let summary = "";
  const res = await run((s, ACTOR, hoy) => {
    const parsed = parseSheet(kind, table, sheetContext(s, hoy), { mapping, headerRow, contractFor });
    if (parsed.missing.length) throw new Error(`Faltan columnas: ${parsed.missing.join(", ")}.`);
    const r = applySheet(s, parsed, ACTOR, hoy);
    if (!r.added) throw new Error(r.duplicates ? `No había nada nuevo: ${r.duplicates === 1 ? "esa fila ya estaba cargada" : `las ${r.duplicates} filas ya estaban cargadas`}.` : "No se importó nada. Revisá los errores de la vista previa.");
    summary = [
      `Importé ${r.added} ${r.added === 1 ? kindSingularText(kind) : kindLabel(kind)}.`,
      r.duplicates ? `${r.duplicates} ya ${r.duplicates === 1 ? "estaba cargada" : "estaban cargadas"} y no ${r.duplicates === 1 ? "la" : "las"} dupliqué.` : "",
      r.failed.length ? `No se importaron: ${r.failed.join(", ")}.` : "",
      ...r.notes,
    ].filter(Boolean).join(" ");
    return summary;
  });
  return res;
}

const kindSingularText = (k: SheetKind) => ({ contratos: "contrato", propietarios: "propietario", pagos: "pago", gastos: "gasto", "a-cobrar": "operación a cobrar" })[k];
