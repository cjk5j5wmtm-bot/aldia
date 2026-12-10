import Link from "next/link";
import { requireApp } from "@/lib/server/store";
import { Importer } from "./importer";

export default async function Importar() {
  await requireApp();
  return (
    <>
      <div className="head">
        <div>
          <Link href="/contratos" className="small">← Contratos</Link>
          <h1>Importar contratos desde Excel</h1>
          <p>Subí tu planilla o pegá las filas. Antes de guardar te mostramos qué entendimos de cada contrato.</p>
        </div>
      </div>
      <Importer />
    </>
  );
}
