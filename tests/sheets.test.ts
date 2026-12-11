import { describe, expect, it } from "vitest";
import { addContract, emptyStore } from "@/lib/domain/contracts";
import { chargeFor } from "@/lib/domain/charges";
import { splitTable } from "@/lib/domain/import";
import { collectedOf, receivablesOf, totalOf } from "@/lib/domain/receivables";
import { applySheet, autoMap, detectKind, kindFields, parsePeriodText, parseSheet, sheetContext } from "@/lib/domain/sheets";

const U = "Tester";
const HOY = "2026-12-10";
const t = (rows: string[][]) => rows;

function store() {
  const s = emptyStore("o", "Inmo");
  const base = { startDate: "2026-01-01", endDate: "2028-01-01", currency: "ARS" as const, dueDay: 10, commissionPct: 5, commissionPaidBy: "propietario" as const };
  addContract(s, { ...base, address: "Av. Rivadavia 1234", unit: "3° B", tenantName: "Laura Gómez", owners: [{ name: "Carlos Pérez", sharePct: 100 }], rentCents: 65_000_000 }, U);
  addContract(s, { ...base, address: "Cabildo 500", tenantName: "Pedro Paz", owners: [{ name: "Ana Ruiz", sharePct: 100 }], rentCents: 40_000_000 }, U);
  return s;
}

describe("reconoce la planilla", () => {
  it("adivina el tipo por las columnas", () => {
    expect(detectKind(t([["Dirección", "Inquilino", "Propietario", "Alquiler", "Vence el día", "Inicio", "Fin", "Índice"]]))[0].kind).toBe("contratos");
    expect(detectKind(t([["Fecha", "Inquilino", "Importe", "Medio de pago"]]))[0].kind).toBe("pagos");
    expect(detectKind(t([["Fecha", "Propiedad", "Concepto", "Importe", "Lo paga", "Proveedor"]]))[0].kind).toBe("gastos");
    expect(detectKind(t([["Comprador", "Concepto", "Cuota", "Vencimiento", "Importe", "Pagada"]]))[0].kind).toBe("a-cobrar");
    expect(detectKind(t([["Nombre", "Teléfono", "Mail"]]))[0].kind).toBe("propietarios");
    expect(detectKind(t([["Fecha", "Descripción", "Crédito"]]))[0].kind).toBe("pagos");
  });
  it("tolera nombres distintos y títulos arriba de la tabla", () => {
    const table = t([["Alquileres cobrados - Noviembre"], [], ["FECHA DE COBRO", "Locatario", "Monto ($)", "Forma de pago"], ["05/11/2026", "Laura Gómez", "650.000", "transf"]]);
    const p = parseSheet("pagos", splitTable(table.map((r) => r.join("\t")).join("\n")), sheetContext(store(), HOY));
    expect(p.headerRow).toBe(1);
    expect(p.missing).toEqual([]);
    expect(p.rows[0].input).toMatchObject({ cents: 65_000_000, method: "transferencia", period: "2026-11" });
  });
  it("una columna sirve para un solo dato y gana el nombre exacto", () => {
    const m = autoMap(["Alquiler vigente", "Alquiler inicial"], kindFields("contratos"));
    expect(m.rent).toBe(1);
  });
  it("deja corregir a mano qué columna es cada dato", () => {
    const table = t([["Fecha", "Quien", "Plata"], ["05/11/2026", "Pedro Paz", "400.000"]]);
    const ctx = sheetContext(store(), HOY);
    expect(parseSheet("pagos", table, ctx).missing.length).toBeGreaterThan(0);
    const p = parseSheet("pagos", table, ctx, { mapping: { tenant: 1, amount: 2 } });
    expect(p.missing).toEqual([]);
    expect(p.rows[0].input).toMatchObject({ cents: 40_000_000 });
  });
  it("entiende meses escritos de varias formas", () => {
    expect(parsePeriodText("11/2026", HOY)).toBe("2026-11");
    expect(parsePeriodText("Noviembre 2026", HOY)).toBe("2026-11");
    expect(parsePeriodText("nov-26", HOY)).toBe("2026-11");
    expect(parsePeriodText("setiembre", HOY)).toBe("2026-09");
    expect(parsePeriodText("2026-03", HOY)).toBe("2026-03");
  });
});

describe("pagos", () => {
  it("encuentra el contrato por inquilino, dirección o detalle del banco, y asigna el pago", () => {
    const s = store();
    const table = t([
      ["Fecha", "Inquilino", "Propiedad", "Detalle", "Importe"],
      ["05/11/2026", "Gómez Laura", "", "", "650.000"],
      ["06/11/2026", "", "Cabildo 500", "", "300.000"],
      ["07/11/2026", "", "", "TRANSF. DE PAZ PEDRO", "100.000"],
      ["07/11/2026", "Fulano", "", "", "1.000"],
    ]);
    const p = parseSheet("pagos", table, sheetContext(s, HOY));
    expect(p.rows.slice(0, 3).every((r) => r.input)).toBe(true);
    expect(p.rows[3].input).toBeUndefined();
    expect(p.rows[3].pickContract).toEqual([]);
    const res = applySheet(s, p, U, HOY);
    expect(res.added).toBe(3);
    const [laura, pedro] = s.contracts;
    expect(chargeFor(s, laura, "2026-11", HOY).status).toBe("pagado");
    expect(chargeFor(s, pedro, "2026-11", HOY).confirmed.cents).toBe(40_000_000);
  });
  it("con el contrato elegido a mano, la fila se importa", () => {
    const s = store();
    const table = t([["Fecha", "Inquilino", "Importe"], ["05/11/2026", "Fulano", "1.000"]]);
    const p = parseSheet("pagos", table, sheetContext(s, HOY), { contractFor: { 2: s.contracts[1].id } });
    expect(p.rows[0].input).toMatchObject({ contractId: s.contracts[1].id });
  });
  it("no duplica si se sube dos veces la misma planilla", () => {
    const s = store();
    const table = t([["Fecha", "Inquilino", "Importe"], ["05/11/2026", "Laura Gómez", "650.000"]]);
    applySheet(s, parseSheet("pagos", table, sheetContext(s, HOY)), U, HOY);
    const again = parseSheet("pagos", table, sheetContext(s, HOY));
    expect(again.rows[0].duplicate).toBe(true);
    expect(applySheet(s, again, U, HOY).duplicates).toBe(1);
    expect(s.payments).toHaveLength(1);
  });
  it("si pagó de más, asigna el saldo y deja el resto sin asignar", () => {
    const s = store();
    const table = t([["Fecha", "Inquilino", "Mes", "Importe"], ["05/11/2026", "Pedro Paz", "noviembre", "500.000"]]);
    const res = applySheet(s, parseSheet("pagos", table, sheetContext(s, HOY)), U, HOY);
    expect(res.notes[0]).toMatch(/de más/);
    expect(s.payments[0].allocations[0].amount.cents).toBe(40_000_000);
  });
});

describe("gastos", () => {
  it("carga gastos confirmados, adivina la categoría y quién lo paga", () => {
    const s = store();
    const table = t([
      ["Fecha", "Propiedad", "Concepto", "Importe", "A cargo de"],
      ["12/11/2026", "Rivadavia 1234 3° B", "Plomero: arreglo canilla", "45.000", "Propietario"],
      ["13/11/2026", "Cabildo 500", "Expensas noviembre", "80.000", "inquilino"],
      ["13/11/2026", "Cabildo 500", "", "80.000", "Vecino"],
    ]);
    const p = parseSheet("gastos", table, sheetContext(s, HOY));
    expect(p.rows[0].input).toMatchObject({ category: "arreglo", bornBy: "propietario", period: "2026-11" });
    expect(p.rows[1].input).toMatchObject({ category: "expensas", bornBy: "inquilino" });
    expect(p.rows[2].errors.length).toBe(2);
    applySheet(s, p, U, HOY);
    expect(s.expenses.map((e) => e.status)).toEqual(["confirmado", "confirmado"]);
  });
});

describe("A cobrar", () => {
  it("una fila por operación: total, cuotas y lo ya cobrado", () => {
    const s = store();
    const table = t([
      ["Concepto", "Comprador", "Moneda", "Total", "Cuotas", "Primer vencimiento", "Cobrado"],
      ["Venta lote 5", "Martín López", "USD", "60.000", "12", "10/01/2026", "15.000"],
    ]);
    const p = parseSheet("a-cobrar", table, sheetContext(s, HOY));
    applySheet(s, p, U, HOY);
    const r = receivablesOf(s)[0];
    expect(r.installments).toHaveLength(12);
    expect(r.installments[11].dueDate).toBe("2026-12-10");
    expect(totalOf(r).cents).toBe(6_000_000);
    expect(collectedOf(r).cents).toBe(1_500_000);
  });
  it("una fila por cuota: las agrupa en una operación", () => {
    const s = store();
    const table = t([
      ["Comprador", "Concepto", "Cuota", "Vencimiento", "Importe", "Pagada"],
      ["Ana Díaz", "Venta depto Cabildo", "1", "10/10/2026", "1.000.000", "sí"],
      ["Ana Díaz", "Venta depto Cabildo", "2", "10/11/2026", "1.000.000", "500.000"],
      ["Ana Díaz", "Venta depto Cabildo", "3", "10/12/2026", "1.000.000", "no"],
      ["Juan Paz", "Comisión venta", "1", "20/12/2026", "300.000", ""],
    ]);
    const p = parseSheet("a-cobrar", table, sheetContext(s, HOY));
    expect(p.rows).toHaveLength(2);
    applySheet(s, p, U, HOY);
    const [a, b] = receivablesOf(s);
    expect(a.installments).toHaveLength(3);
    expect(collectedOf(a).cents).toBe(150_000_000);
    expect(b.installments).toHaveLength(1);
    // Volver a subirla no duplica.
    expect(parseSheet("a-cobrar", table, sheetContext(s, HOY)).rows.every((r) => r.duplicate)).toBe(true);
  });
});

describe("propietarios y contratos", () => {
  it("completa datos de propietarios existentes y agrega nuevos", () => {
    const s = store();
    const table = t([["Apellido y nombre", "Celular", "E-mail"], ["Carlos Pérez", "11 4444 3333", "carlos@x.com"], ["Rosa Paz", "", ""], ["Rosa Paz", "", ""]]);
    const p = parseSheet("propietarios", table, sheetContext(s, HOY));
    expect(p.rows[0].notes[0]).toMatch(/actualizan/);
    expect(p.rows[2].duplicate).toBe(true);
    applySheet(s, p, U, HOY);
    expect(s.people.find((x) => x.name === "Carlos Pérez")?.email).toBe("carlos@x.com");
    expect(s.people.some((x) => x.name === "Rosa Paz")).toBe(true);
  });
  it("contratos con varios dueños y códigos repetidos", () => {
    const s = store();
    const table = t([
      ["Código", "Dirección", "Inquilino", "Propietario", "Participación", "Alquiler", "Vencimiento", "Inicio", "Fin"],
      ["C-001", "Otra 1", "X", "Y", "", "1000", "5", "01/01/2026", "01/01/2027"],
      ["C-100", "Santa Fe 100", "Juan Sosa", "Ana Ruiz / Rosa Paz", "60 / 40", "500.000", "5", "01/01/2026", "01/01/2028"],
    ]);
    const p = parseSheet("contratos", table, sheetContext(s, HOY));
    expect(p.rows[0].duplicate).toBe(true);
    applySheet(s, p, U, HOY);
    const c = s.contracts.find((x) => x.code === "C-100")!;
    expect(c.owners.map((o) => o.shareBps)).toEqual([6000, 4000]);
  });
});

describe("exportar y volver a importar", () => {
  it("un Excel descargado se puede subir en otra cuenta", async () => {
    const { exportSheets } = await import("@/lib/domain/exports");
    const s = store();
    const asText = (c: unknown): string => c == null ? "" : typeof c === "object" ? ("date" in (c as object) ? (c as { date: string }).date : String((c as { money: number }).money)) : String(c);
    for (const kind of ["contratos", "a-cobrar"] as const) {
      if (kind === "a-cobrar") {
        const t1 = t([["Concepto", "Comprador", "Total", "Cuotas", "Vencimiento"], ["Venta lote", "Ana", "1000", "4", "10/01/2027"]]);
        applySheet(s, parseSheet("a-cobrar", t1, sheetContext(s, HOY)), U, HOY);
      }
      const rows = exportSheets(s, kind, "2026-11", HOY)[0].rows.map((r) => r.map(asText));
      const other = emptyStore("o2", "Otra");
      const p = parseSheet(kind, rows, sheetContext(other, HOY));
      expect(p.missing).toEqual([]);
      expect(p.rows.every((r) => r.input)).toBe(true);
      applySheet(other, p, U, HOY);
      if (kind === "contratos") expect(other.contracts.map((c) => c.code)).toEqual(s.contracts.map((c) => c.code));
      else expect(receivablesOf(other)[0].installments).toHaveLength(4);
    }
  });
});
