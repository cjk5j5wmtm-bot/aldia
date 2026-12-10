import { describe, expect, it } from "vitest";
import { emptyStore, resetToEmpty } from "@/lib/domain/contracts";
import {
  addMonthsToDate, addReceivable, deleteCollection, deleteInstallment, deleteReceivable, editInstallment,
  receivableTotals, recordCollection, splitInstallments, summarize, upcoming,
} from "@/lib/domain/receivables";

const U = "Tester";
const HOY = "2026-12-10";
const base = { kind: "venta" as const, title: "Venta depto Rivadavia", debtorName: "Ana Pérez", currency: "USD" as const };

describe("operaciones a cobrar", () => {
  it("una cuenta nueva no trae operaciones", () => {
    expect(emptyStore("o", "X").receivables).toEqual([]);
  });

  it("un solo pago a futuro queda como una cuota", () => {
    const s = emptyStore("o", "X");
    const r = addReceivable(s, { ...base, totalCents: 5_000_000, count: 1, firstDue: "2027-03-01" }, U);
    expect(r.installments).toHaveLength(1);
    const sm = summarize(r, HOY);
    expect(sm.balance.cents).toBe(5_000_000);
    expect(sm.next?.status).toBe("a_vencer");
  });

  it("reparte en cuotas iguales y la última se queda con los centavos", () => {
    expect(splitInstallments(1000, 3)).toEqual([333, 333, 334]);
    const s = emptyStore("o", "X");
    const r = addReceivable(s, { ...base, totalCents: 1000, count: 3, firstDue: "2027-01-31", everyMonths: 1 }, U);
    expect(r.installments.map((x) => x.dueDate)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
    expect(addMonthsToDate("2027-01-15", 3)).toBe("2027-04-15");
  });

  it("los cobros se aplican en orden y marcan vencidas, parciales y cobradas", () => {
    const s = emptyStore("o", "X");
    const r = addReceivable(s, { ...base, totalCents: 300_00, count: 3, firstDue: "2026-11-01" }, U);
    // Hoy 10/12: la 1 (1/11) y la 2 (1/12) vencieron; la 3 (1/1) vence en 22 días.
    expect(summarize(r, HOY).overdue.cents).toBe(200_00);
    recordCollection(s, r.id, { date: HOY, method: "transferencia" }, U, HOY); // "Cobrada": cuota 1 completa
    recordCollection(s, r.id, { date: HOY, amountCents: 50_00, method: "efectivo" }, U, HOY);
    const v = summarize(r, HOY).installments;
    expect(v.map((x) => x.status)).toEqual(["cobrada", "vencida", "a_vencer"]);
    expect(v[1].remaining.cents).toBe(50_00);
    expect(summarize(r, HOY).collected.cents).toBe(150_00);
  });

  it("no deja cobrar más de lo que se debe ni cobrar una operación terminada", () => {
    const s = emptyStore("o", "X");
    const r = addReceivable(s, { ...base, totalCents: 100_00, count: 1, firstDue: HOY }, U);
    expect(() => recordCollection(s, r.id, { date: HOY, amountCents: 200_00, method: "otro" }, U, HOY)).toThrow(/mayor a lo que falta/);
    recordCollection(s, r.id, { date: HOY, method: "otro" }, U, HOY);
    expect(summarize(r, HOY).done).toBe(true);
    expect(() => recordCollection(s, r.id, { date: HOY, method: "otro" }, U, HOY)).toThrow(/completa/);
  });

  it("borrar un cobro devuelve la cuota a pendiente; borrar la operación la saca entera", () => {
    const s = emptyStore("o", "X");
    const r = addReceivable(s, { ...base, totalCents: 100_00, count: 2, firstDue: "2027-01-10" }, U);
    const c = recordCollection(s, r.id, { date: HOY, method: "transferencia" }, U, HOY);
    deleteCollection(s, r.id, c.id, U);
    expect(summarize(r, HOY).collected.cents).toBe(0);
    deleteReceivable(s, r.id, U);
    expect(s.receivables).toEqual([]);
  });

  it("se puede mover o sacar una cuota, pero no una que ya tiene plata", () => {
    const s = emptyStore("o", "X");
    const r = addReceivable(s, { ...base, totalCents: 300_00, count: 3, firstDue: "2027-01-10" }, U);
    recordCollection(s, r.id, { date: HOY, method: "transferencia" }, U, HOY);
    expect(() => deleteInstallment(s, r.id, r.installments[0].id, U, HOY)).toThrow(/ya tiene plata/);
    editInstallment(s, r.id, r.installments[2].id, { dueDate: "2027-06-10", amountCents: 150_00 }, U);
    expect(summarize(r, HOY).total.cents).toBe(350_00);
    deleteInstallment(s, r.id, r.installments[1].id, U, HOY);
    expect(r.installments.map((x) => x.n)).toEqual([1, 2]);
  });

  it("valida los datos de entrada", () => {
    const s = emptyStore("o", "X");
    expect(() => addReceivable(s, { ...base, title: "", totalCents: 1, count: 1, firstDue: HOY }, U)).toThrow(/qué se vendió/);
    expect(() => addReceivable(s, { ...base, totalCents: 0, count: 1, firstDue: HOY }, U)).toThrow(/mayor a cero/);
    expect(() => addReceivable(s, { ...base, totalCents: 100, count: 0, firstDue: HOY }, U)).toThrow(/entre 1 y 120/);
  });

  it("los totales no mezclan monedas y los próximos vencimientos van en orden", () => {
    const s = emptyStore("o", "X");
    addReceivable(s, { ...base, totalCents: 100_00, count: 1, firstDue: "2027-01-05" }, U);
    addReceivable(s, { ...base, currency: "ARS", totalCents: 900_00, count: 3, firstDue: "2026-12-01" }, U);
    const t = receivableTotals(s, HOY);
    expect(t.map((x) => x.currency).sort()).toEqual(["ARS", "USD"]);
    expect(t.find((x) => x.currency === "ARS")!.overdue.cents).toBe(300_00);
    expect(upcoming(s, HOY).map((u) => u.x.dueDate)).toEqual(["2026-12-01", "2027-01-01", "2027-01-05", "2027-02-01"]);
  });

  it("empezar de cero borra también las operaciones a cobrar", () => {
    const s = emptyStore("o", "X");
    addReceivable(s, { ...base, totalCents: 100_00, count: 1, firstDue: HOY }, U);
    expect(resetToEmpty(s, U).receivables).toEqual([]);
  });
});
