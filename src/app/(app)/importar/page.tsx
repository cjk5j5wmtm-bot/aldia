import Link from "next/link";
import { SECTION_HREF as SECTION, SHEET_KINDS, sheetContext, type SheetKind } from "@/lib/domain/sheets";
import { requireApp, today } from "@/lib/server/store";
import { SheetImporter } from "./importer";

const BACK: Record<SheetKind, string> = { contratos: "Contratos", propietarios: "Propietarios", pagos: "Cobranzas", gastos: "Cierre del mes", "a-cobrar": "A cobrar" };
const H1: Record<SheetKind, string> = { contratos: "Importar contratos", propietarios: "Importar propietarios", pagos: "Importar pagos", gastos: "Importar gastos", "a-cobrar": "Importar operaciones a cobrar" };

export default async function Importar({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { store } = await requireApp();
  const que = SHEET_KINDS.includes(sp.que as SheetKind) ? (sp.que as SheetKind) : undefined;
  const ctx = sheetContext(store, today(store));
  const contracts = ctx.contracts.map((c) => ({ id: c.id, label: `${c.code} · ${c.tenant} · ${[c.address, c.unit].filter(Boolean).join(" ")}${c.active ? "" : " (terminado)"}` }));
  return (
    <>
      <div className="head">
        <div>
          {que && <Link href={SECTION[que]} className="small">← {BACK[que]}</Link>}
          <h1>{que ? `${H1[que]} desde Excel` : "Importar desde Excel"}</h1>
          <p>Subí la planilla que ya usás, como esté. Reconocemos las columnas, te mostramos qué entendimos de cada fila y recién ahí se guarda.</p>
        </div>
      </div>
      <SheetImporter key={que ?? "auto"} initial={que} ctx={ctx} contracts={contracts} />
    </>
  );
}
