import Link from "next/link";
import { QuickAdd } from "./quick-add";
import { hideItemAction, showItemAction } from "../actions";
import { IconAction } from "../ui";
import { isHidden, taskKey } from "@/lib/domain/hidden";
import { chargesFor } from "@/lib/domain/charges";
import { closeStatus, type Task as CloseTask } from "@/lib/domain/close";
import { formatMoney } from "@/lib/domain/money";
import { formatPeriod } from "@/lib/domain/period";
import { periodFrom, requireApp, today } from "@/lib/server/store";
import { M, PeriodPicker, totalsByCurrency } from "@/lib/view";
import { receivableTotals } from "@/lib/domain/receivables";
import { weekAhead, type WeekDay } from "@/lib/domain/week";
import { formatDate } from "@/lib/domain/period";

const WD = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const dayLabel = (d: string, hoy: string) => (d === hoy ? "Hoy" : WD[new Date(`${d}T12:00:00Z`).getUTCDay()]);

/** Lo que tiene que entrar en los próximos 7 días, día por día (alquileres y cuotas juntos). */
function Week({ week, hoy }: { week: { overdue: WeekDay; days: WeekDay[] }; hoy: string }) {
  const any = week.overdue.items.length + week.days.reduce((n, d) => n + d.items.length, 0);
  if (!any) return null;
  const Cell = ({ d, label, sub, cls }: { d: WeekDay; label: string; sub: string; cls?: string }) => {
    const empty = d.items.length === 0;
    const body = (
      <>
        <span className="wk-day">{label}</span>
        <span className="wk-date">{sub}</span>
        <span className="wk-amt">{empty ? "—" : d.totals.map((t) => <M key={t.currency} m={t} />)}</span>
        <span className="wk-n">{empty ? "Nada" : `${d.items.length} ${d.items.length === 1 ? "cobro" : "cobros"}`}</span>
      </>
    );
    const title = d.items.map((i) => `${i.who}: ${i.what}`).join("\n");
    return empty ? <div className={`wk-cell empty ${cls ?? ""}`}>{body}</div>
      : <Link className={`wk-cell ${cls ?? ""}`} href={d.items[0].href} title={title}>{body}</Link>;
  };
  return (
    <section className="week" aria-label="Lo que entra esta semana">
      <div className="section-title"><h2>Lo que entra esta semana</h2><span className="small muted">Alquileres y cuotas a cobrar</span></div>
      <div className="wk-grid">
        {week.overdue.items.length > 0 && <Cell d={week.overdue} label="Atrasado" sub="ya venció" cls="late" />}
        {week.days.map((d) => <Cell key={d.date} d={d} label={dayLabel(d.date, hoy)} sub={formatDate(d.date).replace(/ de \d{4}$/, "").replace(/ \d{4}$/, "")} cls={d.date === hoy ? "today" : undefined} />)}
      </div>
    </section>
  );
}

const Task = ({ t, period, hidden, next }: { t: CloseTask; period: string; hidden?: boolean; next?: boolean }) => (
  <li className={next ? "next" : undefined}>
    <span className={`sev ${hidden ? "off" : t.severity}`} aria-label={t.severity === "bloquea" ? "Frena el cierre" : "Para revisar"} />
    <div className="t"><b>{t.title}</b><span>{t.detail}</span></div>
    <div className="row-actions">
      {hidden ? (
        <IconAction action={showItemAction} fields={{ key: taskKey(period, t.id) }} label="Volver a mostrar" kind="restore" />
      ) : (
        <>
          <Link className={next ? "btn" : "btn ghost"} href={t.href}>Resolver</Link>
          <IconAction action={hideItemAction} fields={{ key: taskKey(period, t.id) }} label="Quitar de pendientes"
            confirm="¿Quitarlo de tus pendientes? No se resuelve: el cierre del mes lo sigue contando." />
        </>
      )}
    </div>
  </li>
);

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { store } = await requireApp();
  const period = periodFrom(store, sp);
  const hoy = today(store);
  const st = closeStatus(store, period, hoy);
  const charges = chargesFor(store, period, hoy);
  const totals = totalsByCurrency(charges);
  const week = weekAhead(store, hoy);
  const late = charges.filter((c) => c.status === "vencido").length;
  const shown = st.tasks.filter((t) => !isHidden(store, taskKey(period, t.id)));
  const hiddenTasks = st.tasks.filter((t) => isHidden(store, taskKey(period, t.id)));
  // En el orden de las etapas (primero preparar, después cobrar...). Dentro de cada etapa, lo que frena el cierre primero.
  const STEP_ORDER = ["preparar", "cobrar", "conciliar", "liquidar", "cerrar"];
  const ordered = [...shown].sort((a, b) => STEP_ORDER.indexOf(a.step) - STEP_ORDER.indexOf(b.step) || (a.severity === b.severity ? 0 : a.severity === "bloquea" ? -1 : 1));
  const doneSteps = st.steps.filter((s) => s.complete).length;
  const current = st.steps.find((s) => !s.complete);
  const aCobrar = receivableTotals(store, hoy).filter((t) => t.balance.cents > 0);

  return (
    <>
      <div className="head">
        <div>
          <h1>Hola, {store.org.name}</h1>
          <p>{st.closed ? `${formatPeriod(period)} está cerrado.` : `Así va ${formatPeriod(period)}.`}</p>
        </div>
        <div className="head-actions"><PeriodPicker period={period} base="/" /><QuickAdd store={store} period={period} hoy={hoy} /></div>
      </div>

      {aCobrar.length > 0 && (
        <Link href="/a-cobrar" className="strip">
          <span><b>A cobrar</b> <span className="muted">· ventas y operaciones en cuotas</span></span>
          <span className="strip-nums">
            {aCobrar.map((t) => (
              <span key={t.currency}>{t.overdue.cents > 0 && <span className="chip bad">Vencido {formatMoney(t.overdue)}</span>} Falta <M m={t.balance} /></span>
            ))}
          </span>
        </Link>
      )}

      {store.contracts.length === 0 && (
        <section className="section">
          <div className="empty-state">
            <b>Tu cuenta está lista y vacía.</b>
            <span className="muted small">Cargá tu primer contrato y Aldia arma solo las cobranzas, los aumentos y la liquidación de cada mes.</span>
            <div className="row" style={{ marginTop: 8, justifyContent: "center" }}><Link className="btn" href="/contratos/nuevo">Cargar mi primer contrato</Link><Link className="btn ghost" href="/contratos/importar">Importar desde Excel</Link></div>
          </div>
        </section>
      )}

      {store.contracts.length > 0 && <div className="home-order">
      {totals.length > 0 && (
        <div className="kpis">
          <div className="kpi">
            <span>Cobrado</span>
            {totals.map((t) => <b key={t.currency}><M m={t.received} /></b>)}
            {(() => {
              const t = totals[0];
              const pct = t.expected.cents > 0 ? Math.min(100, Math.round((t.received.cents / t.expected.cents) * 100)) : 0;
              return <>
                <span className="kpi-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
                <small>{pct}% de lo esperado en {t.currency === "ARS" ? "pesos" : "dólares"} · pagos verificados</small>
              </>;
            })()}
          </div>
          <div className="kpi">
            <span>Falta cobrar</span>
            {totals.map((t) => <b key={t.currency}><M m={t.pending} /></b>)}
            <small>{totals.some((t) => t.provisional) ? "Incluye alquileres con aumento sin aprobar" : "Saldo de los alquileres del mes"}</small>
          </div>
          <div className={`kpi ${late ? "alert" : ""}`}>
            <span>Vencidos</span>
            <b className="num">{late}</b>
            <small>{late ? `alquiler${late === 1 ? "" : "es"} sin pagar después del vencimiento` : "Nadie está atrasado"}</small>
          </div>
        </div>
      )}

      <div className="progress" aria-label="Avance del cierre">
        <span><b>Cierre de {formatPeriod(period)}</b> <span className="muted">· {st.closed ? "cerrado" : `${doneSteps} de ${st.steps.length} etapas completas`}</span></span>
        <span className="progress-bar" aria-hidden="true">{st.steps.map((s) => <i key={s.key} className={s.complete ? "on" : s === current ? "now" : ""} />)}</span>
        <Link href={`/cierre?periodo=${period}`} className="small">{current && !st.closed ? `Seguir: ${current.title.toLowerCase()}` : "Ver el cierre"}</Link>
      </div>

      {!st.closed && <Week week={week} hoy={hoy} />}

      <div className="home-tasks">
      <div className="section-title">
        <h2>Pendientes</h2>
        {ordered.length > 0 && <span className="small muted">{ordered.length}</span>}
      </div>
      <section className="section">
        {st.closed ? (
          <div className="empty-state"><b>El mes está cerrado.</b><span className="muted small">Pasá al mes siguiente con la flecha de arriba.</span></div>
        ) : ordered.length === 0 ? (
          <div className="empty-state"><b>No tenés pendientes.</b><span className="muted small">{hiddenTasks.length ? `Quitaste ${hiddenTasks.length} de la lista; están abajo y siguen sin resolver.` : "Cuando haya algo para hacer, aparece acá."}</span></div>
        ) : (
          <>
            <ul className="tasks">{ordered.slice(0, 6).map((t, i) => <Task key={t.id} t={t} period={period} next={i === 0} />)}</ul>
            {ordered.length > 6 && (
              <details className="more">
                <summary>Ver los {ordered.length - 6} restantes</summary>
                <ul className="tasks">{ordered.slice(6).map((t) => <Task key={t.id} t={t} period={period} />)}</ul>
              </details>
            )}
          </>
        )}
      </section>

      </div>

      {hiddenTasks.length > 0 && (
        <details className="section">
          <summary>Quitados de la lista ({hiddenTasks.length})</summary>
          <ul className="tasks">{hiddenTasks.map((t) => <Task key={t.id} t={t} period={period} hidden />)}</ul>
        </details>
      )}
      </div>}
    </>
  );
}
