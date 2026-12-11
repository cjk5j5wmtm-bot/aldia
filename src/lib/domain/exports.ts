import { rentInForce } from "./adjustments";
import { CHARGE_LABEL, chargesFor } from "./charges";
import type { Money } from "./money";
import type { ISODate, Period } from "./period";
import { INSTALLMENT_LABEL, installmentsView, KIND_LABEL, receivablesOf } from "./receivables";
import { computeSettlement, findSettlement, ownersWithContracts, settlementLabel } from "./settlements";
import { INDEX_LABEL, METHOD_LABEL, type Store } from "./types";

/**
 * Planillas para descargar. Los encabezados son los mismos que reconoce la importación,
 * así un archivo descargado se puede volver a subir (por ejemplo, en otra cuenta).
 */

export type ExportKind = "contratos" | "propietarios" | "cobranzas" | "pagos" | "gastos" | "a-cobrar" | "todo";
export const EXPORT_KINDS: ExportKind[] = ["contratos", "propietarios", "cobranzas", "pagos", "gastos", "a-cobrar", "todo"];

type Cell = string | number | null | undefined | { date: string } | { money: number };
export interface SheetOut { name: string; rows: Cell[][] }

const $ = (m: Money): Cell => ({ money: m.cents / 100 });
const d = (iso?: ISODate): Cell => (iso ? { date: iso } : "");
const cur = (c: string) => (c === "USD" ? "Dólares" : "Pesos");
const mes = (p: Period) => p.split("-").reverse().join("/");

export function exportSheets(store: Store, kind: ExportKind, period: Period, hoy: ISODate): SheetOut[] {
  if (kind === "todo") return (["contratos", "propietarios", "cobranzas", "pagos", "gastos", "a-cobrar"] as const).flatMap((k) => exportSheets(store, k, period, hoy));
  const person = (id: string) => store.people.find((p) => p.id === id);
  const prop = (id: string) => store.properties.find((p) => p.id === id);
  const contract = (id: string) => store.contracts.find((c) => c.id === id);

  switch (kind) {
    case "contratos":
      return [{
        name: "Contratos",
        rows: [
          ["Código", "Dirección", "Piso/depto", "Inquilino", "Teléfono inquilino", "Propietario", "Teléfono propietario", "Participación", "Alquiler inicial", "Alquiler vigente", "Moneda", "Día de vencimiento", "Inicio", "Fin", "Índice", "Cada cuántos meses", "Comisión %", "Estado", "Notas"],
          ...store.contracts.map((c) => [
            c.code, prop(c.propertyId)?.address, prop(c.propertyId)?.unit, person(c.tenantIds[0])?.name, person(c.tenantIds[0])?.phone,
            c.owners.map((o) => person(o.ownerId)?.name ?? "").join(" / "), c.owners.map((o) => person(o.ownerId)?.phone ?? "").join(" / ").replace(/^( \/ )+$/, ""),
            c.owners.length > 1 ? c.owners.map((o) => String(o.shareBps / 100).replace(".", ",")).join(" / ") : "",
            $(c.initialRent), $(rentInForce(c, period, store.adjustments)), cur(c.currency), c.dueDay, d(c.startDate), d(c.endDate),
            c.adjustment ? INDEX_LABEL[c.adjustment.index] : "Sin aumentos", c.adjustment?.everyMonths, c.commissionBps / 100,
            c.status === "activo" ? (c.endDate < hoy ? "Vencido" : "Activo") : c.status === "finalizado" ? "Finalizado" : "Archivado", c.notes,
          ]),
        ],
      }];

    case "propietarios": {
      const owners = new Set(store.contracts.flatMap((c) => c.owners.map((o) => o.ownerId)));
      return [{
        name: `Propietarios ${mes(period)}`,
        rows: [
          ["Nombre", "Teléfono", "Mail", "Propiedades", "Moneda", `Cobrado ${mes(period)}`, "Comisión", "Gastos", "Neto para el dueño", "Liquidación"],
          ...ownersWithContracts(store, period).map(({ ownerId, currency }) => {
            const rec = findSettlement(store, ownerId, period, currency);
            const s = rec ? rec.snapshot : computeSettlement(store, ownerId, period, currency, hoy);
            const p = person(ownerId);
            return [p?.name, p?.phone, p?.email, s.lines.map((l) => prop(contract(l.contractId)?.propertyId ?? "")?.address ?? l.contractCode).join(" · "), cur(currency), $(s.collected), $(s.commission), $(s.expenses), $(s.net), settlementLabel(rec)];
          }),
          // Propietarios sin contratos en el mes (por ejemplo, recién importados): solo sus datos.
          ...store.people.filter((p) => owners.has(p.id) && !ownersWithContracts(store, period).some((o) => o.ownerId === p.id)).map((p) => [p.name, p.phone, p.email]),
        ],
      }];
    }

    case "cobranzas":
      return [{
        name: `Cobranzas ${mes(period)}`,
        rows: [
          ["Contrato", "Propiedad", "Inquilino", "Teléfono", "Mes", "Vencimiento", "Alquiler", "Moneda", "Cobrado", "Informado sin confirmar", "Debe", "Punitorios calculados", "Estado"],
          ...chargesFor(store, period, hoy).map((ch) => {
            const t = person(ch.contract.tenantIds[0]);
            const p = prop(ch.contract.propertyId);
            return [ch.contract.code, [p?.address, p?.unit].filter(Boolean).join(", "), t?.name, t?.phone, mes(period), d(ch.dueDate), $(ch.amount), cur(ch.contract.currency), $(ch.confirmed), $(ch.informed), $(ch.balance), ch.lateFee ? $(ch.lateFee.amount) : "", CHARGE_LABEL[ch.status]];
          }),
        ],
      }];

    case "pagos":
      return [{
        name: "Pagos",
        rows: [
          ["Fecha", "Contrato", "Inquilino", "Propiedad", "Mes", "Importe", "Moneda", "Medio", "Referencia", "Estado", "Sin asignar", "Nota"],
          ...[...store.payments].filter((p) => p.status !== "anulado").sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate)).map((p) => {
            const a = p.allocations.filter((x) => !x.reversed);
            const cs = [...new Set(a.map((x) => x.chargeKey.split(":")[0]))].map(contract).filter(Boolean);
            const free = p.amount.cents - a.reduce((s, x) => s + x.amount.cents, 0);
            return [
              d(p.effectiveDate), cs.map((c) => c!.code).join(" / "), cs.map((c) => person(c!.tenantIds[0])?.name ?? "").join(" / "),
              cs.map((c) => prop(c!.propertyId)?.address ?? "").join(" / "), [...new Set(a.map((x) => mes(x.chargeKey.split(":")[1])))].join(" / "),
              $(p.amount), cur(p.amount.currency), METHOD_LABEL[p.method], p.reference, p.status === "confirmado" ? "Confirmado" : "Informado",
              free > 0 ? { money: free / 100 } : "", p.payerNote,
            ];
          }),
        ],
      }];

    case "gastos": {
      const CAT: Record<string, string> = { arreglo: "Arreglo", mantenimiento: "Mantenimiento", servicio: "Servicio", expensas: "Expensas", otro: "Otro" };
      return [{
        name: "Gastos",
        rows: [
          ["Fecha", "Contrato", "Propiedad", "Descripción", "Categoría", "Importe", "Moneda", "Lo paga", "Proveedor", "Mes", "Estado"],
          ...[...store.expenses].filter((e) => e.status !== "descartado").sort((a, b) => b.date.localeCompare(a.date)).map((e) => {
            const c = contract(e.contractId);
            return [d(e.date), c?.code, c ? prop(c.propertyId)?.address : "", e.description, CAT[e.category], $(e.amount), cur(e.amount.currency), e.bornBy === "propietario" ? "Propietario" : "Inquilino", e.provider, mes(e.period), e.status === "confirmado" ? "Confirmado" : "Pendiente"];
          }),
        ],
      }];
    }

    case "a-cobrar":
      return [{
        name: "A cobrar",
        rows: [
          ["Tipo", "Concepto", "Quién paga", "Teléfono", "Moneda", "Cuota", "Vencimiento", "Importe", "Cobrado", "Falta", "Estado", "Notas"],
          ...receivablesOf(store).flatMap((r) => installmentsView(r, hoy).map((x) => [
            KIND_LABEL[r.kind], r.title, r.debtorName, r.debtorPhone, cur(r.currency), `${x.n}/${r.installments.length}`, d(x.dueDate),
            $(x.amount), $(x.paid), $(x.remaining), INSTALLMENT_LABEL[x.status], x.n === 1 ? r.notes : "",
          ])),
        ],
      }];
  }
  return [];
}
