import { describe, expect, it } from "vitest";
import { addContract, emptyStore } from "@/lib/domain/contracts";
import { closeStatus } from "@/lib/domain/close";
import { chargesFor } from "@/lib/domain/charges";
import { dueText } from "@/lib/domain/period";
import { recordPayment, allocate } from "@/lib/domain/payments";
import { money } from "@/lib/domain/money";
import { addReceivable } from "@/lib/domain/receivables";
import { weekAhead } from "@/lib/domain/week";
import { parseDate, parseMoney } from "@/lib/domain/import";
import { parseContractsTable } from "@/lib/domain/sheets";
import { whatsappLink } from "@/lib/domain/messages";

const U = "Tester";
const HOY = "2026-12-10";
const conContrato = () => {
  const s = emptyStore("o", "Inmo");
  addContract(s, {
    address: "Av. Rivadavia 1234", tenantName: "Laura Gómez", owners: [{ name: "Carlos Pérez", sharePct: 100 }],
    startDate: "2026-01-01", endDate: "2028-01-01", currency: "ARS", rentCents: 65_000_000, dueDay: 10,
    commissionPct: 5, commissionPaidBy: "propietario",
  }, U);
  return s;
};

describe("texto de vencimiento único", () => {
  it("usa las mismas palabras para alquileres y cuotas", () => {
    expect(dueText(0).text).toBe("Vence hoy");
    expect(dueText(1).text).toBe("Vence mañana");
    expect(dueText(5).text).toBe("Vence en 5 días");
    expect(dueText(40)).toEqual({ text: "A vencer", tone: "info" });
    expect(dueText(-3)).toEqual({ text: "Vencido hace 3 días", tone: "bad" });
    expect(dueText(-1, true).text).toBe("Vencida hace 1 día");
  });
  it("un alquiler que vence hoy dice 'Vence hoy'", () => {
    const ch = chargesFor(conContrato(), "2026-12", HOY)[0];
    expect(dueText(ch.daysUntilDue).text).toBe("Vence hoy");
  });
});

describe("cierre coherente", () => {
  it("no pide aprobar la liquidación si no entró plata, y muestra a quién cobrarle", () => {
    const st = closeStatus(conContrato(), "2026-12", HOY);
    expect(st.tasks.some((t) => t.step === "liquidar")).toBe(false);
    expect(st.tasks.find((t) => t.step === "cobrar")?.title).toMatch(/Laura Gómez: vence hoy/);
  });
  it("las etapas van en orden: sin cobrar no hay conciliación completa", () => {
    const st = closeStatus(conContrato(), "2026-12", HOY);
    const k = (key: string) => st.steps.find((s) => s.key === key)!.complete;
    expect(k("cobrar")).toBe(false);
    expect(k("conciliar")).toBe(false);
    expect(k("liquidar")).toBe(false);
  });
  it("cuando entra el pago aparece la liquidación", () => {
    const s = conContrato();
    const { payment } = recordPayment(s, { amount: money(65_000_000, "ARS"), method: "transferencia", effectiveDate: HOY, source: "manual", status: "confirmado" }, U);
    allocate(s, payment.id, s.contracts[0].id, "2026-12", 65_000_000, U, HOY);
    const st = closeStatus(s, "2026-12", HOY);
    expect(st.tasks.some((t) => t.step === "liquidar")).toBe(true);
    expect(st.steps.find((x) => x.key === "conciliar")!.complete).toBe(true);
  });
});

describe("lo que entra esta semana", () => {
  it("junta alquileres y cuotas por día, sin mezclar monedas", () => {
    const s = conContrato();
    addReceivable(s, { kind: "venta", title: "Venta Belgrano", debtorName: "Martín Ruiz", currency: "USD", totalCents: 4_500_000, count: 6, firstDue: "2026-12-12" }, U);
    const w = weekAhead(s, HOY);
    expect(w.days).toHaveLength(7);
    expect(w.days[0].totals).toEqual([money(65_000_000, "ARS")]);
    expect(w.days[2].totals).toEqual([money(750_000, "USD")]);
    expect(w.overdue.items).toHaveLength(0);
  });
});

describe("importar desde Excel", () => {
  const header = "Dirección\tPiso/depto\tInquilino\tPropietario\tAlquiler\tMoneda\tDía de vencimiento\tInicio\tFin\tÍndice\tCada cuántos meses\tComisión %";
  it("entiende formatos argentinos y de Excel", () => {
    expect(parseMoney("650.000")).toBe(65_000_000);
    expect(parseMoney("$ 650.000,50")).toBe(65_000_050);
    expect(parseMoney("650000.5")).toBe(65_000_050);
    expect(parseDate("01/03/2026")).toBe("2026-03-01");
    expect(parseDate("1/3/26")).toBe("2026-03-01");
    expect(parseDate("46082")).toBe("2026-03-01");
    expect(parseDate("31/02/2026")).toBeNull();
  });
  it("arma contratos válidos y marca las filas con errores", () => {
    const text = [header,
      "Av. Rivadavia 1234\t3° B\tLaura Gómez\tCarlos Pérez\t650.000\tPesos\t10\t01/03/2026\t28/02/2028\tIPC\t3\t5",
      "Cabildo 500\t\tPedro Paz\tAna Ruiz\t\tPesos\t10\t01/03/2026\t28/02/2028\t\t\t",
      "Santa Fe 100\t\tJuan Sosa\tAna Ruiz\t1200\tDólares\t5\t2026-01-01\t2027-01-01\tsin aumentos\t\t0,05",
    ].join("\n");
    const r = parseContractsTable(text);
    expect(r.missingColumns).toEqual([]);
    expect(r.rows[0].input).toMatchObject({ address: "Av. Rivadavia 1234", unit: "3° B", rentCents: 65_000_000, dueDay: 10, adjustment: { index: "IPC", everyMonths: 3 }, commissionPct: 5 });
    expect(r.rows[1].input).toBeUndefined();
    expect(r.rows[1].errors[0]).toMatch(/alquiler/);
    expect(r.rows[2].input).toMatchObject({ currency: "USD", adjustment: null, commissionPct: 5 });
    const s = emptyStore("o", "X");
    for (const row of r.rows) if (row.input) addContract(s, row.input, U);
    expect(s.contracts).toHaveLength(2);
    expect(s.people.filter((p) => p.name === "Ana Ruiz")).toHaveLength(1);
  });
  it("avisa si faltan columnas obligatorias", () => {
    expect(parseContractsTable("Barrio;Inquilino\nA;B").missingColumns).toContain("Dirección");
  });
  it("lee CSV con punto y coma y comillas", () => {
    const r = parseContractsTable('"Dirección";"Inquilino";"Propietario";"Alquiler";"Vencimiento";"Inicio";"Fin"\n"Av. Corrientes 1, 2° A";"Luz";"Rita";"100.000";"5";"01/01/2026";"01/01/2028"');
    expect(r.rows[0].input?.address).toBe("Av. Corrientes 1, 2° A");
  });
});

describe("WhatsApp", () => {
  it("arma el link con el número argentino y el texto", () => {
    expect(whatsappLink("Hola", "011 15-5555-4444")).toBe("https://wa.me/5491155554444?text=Hola");
    expect(whatsappLink("Hola", "+54 9 11 5555-4444")).toBe("https://wa.me/5491155554444?text=Hola");
    expect(whatsappLink("Hola que tal", "11 5555 4444")).toBe("https://wa.me/5491155554444?text=Hola%20que%20tal");
    expect(whatsappLink("Hola")).toBe("https://wa.me/?text=Hola");
  });
});
