import Link from "next/link";
import { INDEX_LABEL } from "@/lib/domain/types";
import { addMonths } from "@/lib/domain/period";
import { requireApp, today } from "@/lib/server/store";
import { addContractAction } from "../../../actions";
import { ActionForm } from "../../../ui";

export default async function NuevoContrato() {
  const { store } = await requireApp();
  const hoy = today(store);
  const start = `${hoy.slice(0, 7)}-01`;
  const end = `${addMonths(hoy.slice(0, 7), 24)}-01`;
  const owners = store.people.filter((p) => store.contracts.some((c) => c.owners.some((o) => o.ownerId === p.id)));

  return (
    <>
      <div className="head">
        <div>
          <Link href="/contratos" className="small">← Contratos</Link>
          <h1>Nuevo contrato</h1>
          <p>Cargá los datos tal como figuran en el contrato. Lo que no sepas, dejalo vacío: Aldia no inventa datos.</p>
        </div>
      </div>

      <ActionForm action={addContractAction} submit="Guardar contrato" className="stack contract-form">
        <section className="section">
          <header><h2>Propiedad e inquilino</h2></header>
          <div className="body stack">
            <div className="row">
              <label className="field" style={{ flex: 2 }}>Dirección<input name="address" required placeholder="Ej.: Av. Rivadavia 1234" /></label>
              <label className="field">Piso / depto (opcional)<input name="unit" placeholder="Ej.: 3° B" /></label>
            </div>
            <div className="row">
              <label className="field" style={{ flex: 2 }}>Inquilino<input name="tenant" required placeholder="Nombre y apellido" /></label>
              <label className="field">Teléfono (opcional)<input name="tenantPhone" inputMode="tel" placeholder="Para los recordatorios" /></label>
            </div>
          </div>
        </section>

        <section className="section">
          <header><h2>Propietario</h2></header>
          <div className="body stack">
            {owners.length > 0 && <p className="small muted" style={{ margin: 0 }}>Si ya cargaste a este dueño en otro contrato, escribí el mismo nombre y se agrupan en Propietarios.</p>}
            <div className="row">
              <label className="field" style={{ flex: 2 }}>Nombre<input name="owner0" required placeholder="Nombre y apellido" list="duenos" /></label>
              <label className="field">Teléfono (opcional)<input name="ownerPhone0" inputMode="tel" /></label>
            </div>
            <datalist id="duenos">{owners.map((o) => <option key={o.id} value={o.name} />)}</datalist>
            <details>
              <summary className="small">Tiene más de un propietario</summary>
              <p className="small muted">Indicá el porcentaje de cada uno. Tienen que sumar 100%.</p>
              {[0, 1, 2].map((n) => (
                <div className="row" key={n}>
                  {n > 0 && <label className="field" style={{ flex: 2 }}>Propietario {n + 1}<input name={`owner${n}`} placeholder="Nombre y apellido" list="duenos" /></label>}
                  {n > 0 && <label className="field">Teléfono<input name={`ownerPhone${n}`} inputMode="tel" /></label>}
                  <label className="field">% {n === 0 ? "del primero" : ""}<input name={`ownerPct${n}`} inputMode="decimal" placeholder="50" /></label>
                </div>
              ))}
            </details>
          </div>
        </section>

        <section className="section">
          <header><h2>Alquiler</h2></header>
          <div className="body stack">
            <div className="row">
              <label className="field">Alquiler inicial<input name="rent" inputMode="decimal" required placeholder="650.000,00" /></label>
              <label className="field">Moneda<select name="currency"><option value="ARS">Pesos</option><option value="USD">Dólares</option></select></label>
              <label className="field">Vence el día<input name="dueDay" inputMode="numeric" required defaultValue="10" /></label>
            </div>
            <div className="row">
              <label className="field">Inicio<input type="date" name="startDate" required defaultValue={start} /></label>
              <label className="field">Fin<input type="date" name="endDate" required defaultValue={end} /></label>
              <label className="field">Código (opcional)<input name="code" placeholder="Se arma solo: C-001" /></label>
            </div>
            <div className="row">
              <label className="field">Comisión de administración (%)<input name="commission" inputMode="decimal" placeholder="Ej.: 5" /></label>
              <label className="field">La paga<select name="commissionPaidBy"><option value="propietario">El propietario</option><option value="inquilino">El inquilino</option></select></label>
            </div>
          </div>
        </section>

        <section className="section">
          <header><h2>Aumentos</h2></header>
          <div className="body stack">
            <div className="row">
              <label className="field">Índice<select name="index" defaultValue=""><option value="">Sin aumentos pactados</option>{Object.entries(INDEX_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <label className="field">Cada cuántos meses<input name="everyMonths" inputMode="numeric" placeholder="Ej.: 3" /></label>
              <label className="field">Primer aumento (opcional)<input type="month" name="firstPeriod" /></label>
            </div>
            <label className="field">¿Qué mes del índice se usa?<select name="lag" defaultValue=""><option value="">No lo dice el contrato (lo definís después)</option><option value="1">El mes anterior al aumento</option><option value="2">Dos meses antes</option><option value="0">El mismo mes del aumento</option></select></label>
            <label className="field">Texto de la cláusula (opcional)<input name="clause" placeholder="Copiala del contrato para tenerla a mano" /></label>
            <p className="small muted" style={{ margin: 0 }}>Si no completás el primer aumento, se calcula desde el inicio del contrato. Los valores del índice los cargás vos en Cierre del mes, con su fuente oficial.</p>
          </div>
        </section>

        <section className="section">
          <header><h2>Punitorios (opcional)</h2></header>
          <div className="body stack">
            <div className="row">
              <label className="field">Interés diario (%)<input name="lateRate" inputMode="decimal" placeholder="Ej.: 0,1" /></label>
              <label className="field">Días de gracia<input name="grace" inputMode="numeric" placeholder="Ej.: 3" /></label>
            </div>
            <p className="small muted" style={{ margin: 0 }}>Si el contrato no fija punitorios, dejalo vacío y Aldia no los calcula.</p>
            <label className="field">Notas (opcional)<input name="notes" placeholder="Garantía, depósito o lo que quieras recordar" /></label>
          </div>
        </section>
      </ActionForm>
    </>
  );
}
