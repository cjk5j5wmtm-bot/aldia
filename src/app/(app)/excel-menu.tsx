import Link from "next/link";
import { formatPeriod, type Period } from "@/lib/domain/period";
import { CloseDetails } from "../ui";

type Item = { label: string; hint: string } & ({ importar: string } | { exportar: string });

const MENUS: Record<string, (p: Period) => Item[]> = {
  contratos: () => [
    { importar: "contratos", label: "Importar contratos", hint: "Desde tu planilla de Excel o CSV" },
    { exportar: "contratos", label: "Descargar contratos", hint: "Todos, en un Excel" },
  ],
  propietarios: (p) => [
    { importar: "propietarios", label: "Importar propietarios", hint: "Nombres, teléfonos y mails" },
    { exportar: "propietarios", label: "Descargar propietarios", hint: `Con lo cobrado y el neto de ${formatPeriod(p)}` },
  ],
  cobranzas: (p) => [
    { importar: "pagos", label: "Importar pagos", hint: "Tu planilla de cobros o el extracto del banco" },
    { exportar: "cobranzas", label: "Descargar cobranzas", hint: `Quién pagó y quién debe en ${formatPeriod(p)}` },
    { exportar: "pagos", label: "Descargar pagos", hint: "Todos los pagos registrados" },
  ],
  gastos: () => [
    { importar: "gastos", label: "Importar gastos", hint: "Arreglos, expensas y servicios" },
    { exportar: "gastos", label: "Descargar gastos", hint: "Todos los gastos cargados" },
  ],
  "a-cobrar": () => [
    { importar: "a-cobrar", label: "Importar operaciones", hint: "Ventas en cuotas o pagos a futuro" },
    { exportar: "a-cobrar", label: "Descargar A cobrar", hint: "Una fila por cuota, con lo cobrado" },
  ],
};

/** Botón "Excel" de cada sección: importar la planilla que ya tienen o descargar lo cargado. */
export function ExcelMenu({ section, period }: { section: keyof typeof MENUS; period: Period }) {
  return (
    <details className="pop excel-menu">
      <summary className="btn ghost" title="Importar o descargar en Excel">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M3 15h18M9 3v18" /></svg>
        Excel
      </summary>
      <div className="pop-body" role="menu">
        <CloseDetails />
        {MENUS[section](period).map((i) => "importar" in i
          ? <Link key={i.label} className="menu-item" role="menuitem" href={`/importar?que=${i.importar}`}><b>{i.label}</b><span>{i.hint}</span></Link>
          : <a key={i.label} className="menu-item" role="menuitem" href={`/exportar/${i.exportar}?periodo=${period}`} download><b>{i.label}</b><span>{i.hint}</span></a>)}
      </div>
    </details>
  );
}
