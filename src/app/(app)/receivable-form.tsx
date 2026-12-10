import { addReceivableAction } from "../actions";
import { ActionForm } from "../ui";

/** Formulario corto para cargar una operación a cobrar: un pago o varias cuotas. */
export function ReceivableForm({ hoy }: { hoy: string }) {
  return (
    <ActionForm action={addReceivableAction} submit="Guardar" className="stack rform">
      <div className="row">
        <label className="field" style={{ flex: "2 1 200px" }}>Qué es<input name="title" required placeholder="Ej.: Venta depto Rivadavia 1234" /></label>
        <label className="field">Tipo<select name="kind" defaultValue="venta"><option value="venta">Venta</option><option value="comision">Comisión</option><option value="otro">Otro</option></select></label>
      </div>
      <div className="row">
        <label className="field" style={{ flex: "2 1 200px" }}>Quién paga<input name="debtor" required placeholder="Nombre y apellido" /></label>
        <label className="field">Teléfono (opcional)<input name="phone" inputMode="tel" /></label>
      </div>
      <div className="row">
        <label className="field">Total a cobrar<input name="total" inputMode="decimal" required placeholder="45.000,00" /></label>
        <label className="field">Moneda<select name="currency" defaultValue="USD"><option value="USD">Dólares</option><option value="ARS">Pesos</option></select></label>
      </div>
      <div className="seg-pick" role="radiogroup" aria-label="Cómo se cobra">
        <label><input type="radio" name="plan" value="unico" defaultChecked /> <span>Un solo pago</span></label>
        <label><input type="radio" name="plan" value="cuotas" /> <span>En cuotas</span></label>
      </div>
      <div className="row">
        <label className="field"><span className="plan-unico">Cuándo se cobra</span><span className="plan-cuotas">Vence la primera</span><input type="date" name="firstDue" required defaultValue={hoy} /></label>
        <label className="field plan-cuotas">Cuántas cuotas<input name="count" inputMode="numeric" placeholder="Ej.: 6" /></label>
        <label className="field plan-cuotas">Cada cuántos meses<input name="every" inputMode="numeric" placeholder="1" /></label>
      </div>
      <p className="small muted plan-cuotas" style={{ margin: 0 }}>El total se reparte en cuotas iguales. Después podés mover la fecha o el importe de cualquiera.</p>
      <label className="field">Nota (opcional)<input name="notes" placeholder="Ej.: saldo de precio, firma de escritura en marzo" /></label>
    </ActionForm>
  );
}
