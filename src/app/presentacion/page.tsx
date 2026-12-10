import Link from "next/link";
import type { Metadata } from "next";
import { Logo, Wordmark } from "@/lib/view";
import { priceLabel } from "@/lib/server/billing";
import "./landing.css";

export const metadata: Metadata = {
  title: "Aldia · El cierre de mes de tu cartera de alquileres",
  description: "Aumentos por IPC e ICL, cobranzas por WhatsApp y la liquidación de cada propietario en un solo lugar. Para inmobiliarias que administran alquileres.",
};

const PAINS = [
  ["Los aumentos", "Buscás el IPC o el ICL, armás la cuenta en una planilla y rezás para no haberte equivocado de mes. Contrato por contrato."],
  ["La cobranza", "Revisás el banco, anotás quién pagó, y le escribís uno por uno a los que no. A fin de mes ya no sabés a quién le reclamaste."],
  ["Las liquidaciones", "Cobrado menos comisión menos gastos, para cada dueño, en otro Excel. Y después el mensaje explicando de dónde sale cada número."],
];

const STEPS: { n: string; t: string; d: string; img: string; alt: string; h?: number }[] = [
  { n: "01", t: "Traés tu cartera", d: "Subís el Excel que ya tenés. Aldia te muestra fila por fila qué entendió antes de guardar nada.", img: "/presentacion/importar.webp", alt: "Pantalla de importación con la vista previa de cada contrato" },
  { n: "02", t: "Sabés qué hacer hoy", d: "Inicio te dice quién vence esta semana, qué aumento falta aprobar y qué liquidación ya podés mandar. Sin buscar.", img: "/presentacion/semana.webp", h: 707, alt: "Lo que entra esta semana y los pendientes del mes" },
  { n: "03", t: "Cobrás con un toque", d: "El recordatorio sale por WhatsApp con el monto y el vencimiento ya escritos. Cuando paga, lo registrás con un toque.", img: "/presentacion/cobranzas.webp", alt: "Cobranzas con los botones de registrar pago y WhatsApp" },
  { n: "04", t: "Liquidás sin planillas", d: "Cada propietario recibe un resumen claro, con el logo de tu inmobiliaria, listo para PDF o WhatsApp.", img: "/presentacion/resumen.webp", h: 1255, alt: "Resumen de liquidación para el propietario" },
];

const FAQ = [
  ["¿Aldia cobra o mueve plata?", "No. La plata sigue entrando a tu cuenta como hoy. Aldia lleva la cuenta: qué se cobró, qué falta y cuánto le toca a cada dueño."],
  ["¿Tengo que cargar todo a mano?", "No. Importás tu planilla de Excel o CSV. Si alguna fila tiene un dato raro, te lo marca y la cargás o corregís después."],
  ["¿Cómo calcula los aumentos?", "Con el índice y la frecuencia de cada contrato. Te muestra la cuenta completa y nada se aplica hasta que lo aprobás vos."],
  ["¿Sirve para alquileres en dólares?", "Sí. Pesos y dólares se llevan por separado y nunca se suman entre sí."],
  ["¿Y las ventas en cuotas?", "También. En \"A cobrar\" cargás una venta o una comisión que se cobra en un pago o en cuotas, y Aldia te avisa cuándo vence cada una."],
];

export default function Presentacion() {
  return (
    <div className="lp">
      <header className="lp-nav">
        <Link href="/presentacion" className="brand"><Logo size={26} /> <Wordmark /></Link>
        <nav>
          <a href="#como-funciona">Cómo funciona</a>
          <a href="#precio">Precio</a>
          <Link href="/ingresar">Ingresar</Link>
          <Link href="/registro" className="btn">Crear cuenta</Link>
        </nav>
      </header>

      <section className="lp-hero">
        <p className="lp-eyebrow">Para inmobiliarias que administran alquileres</p>
        <h1>El cierre de mes de tu cartera,<br /><span>en una tarde.</span></h1>
        <p className="lp-lead">Aumentos por IPC e ICL, cobranzas por WhatsApp y la liquidación de cada propietario, en un solo lugar. Sin planillas que se rompen.</p>
        <div className="lp-cta">
          <Link href="/registro" className="btn big">Crear mi cuenta</Link>
          <a href="#como-funciona" className="btn ghost big">Ver cómo funciona</a>
        </div>
        <figure className="lp-shot hero">
          <div className="lp-chrome" aria-hidden="true"><i /><i /><i /><span>aldia · Inicio</span></div>
          <picture><source media="(max-width: 640px)" srcSet="/presentacion/inicio-cel.webp" width={780} height={1328} /><img src="/presentacion/inicio.webp" alt="Inicio de Aldia: lo cobrado, lo que falta, lo que entra esta semana y los pendientes del mes" width={1600} height={1000} /></picture>
        </figure>
      </section>

      <section className="lp-pains">
        <h2>Todos los meses, lo mismo.</h2>
        <ol>
          {PAINS.map(([t, d], i) => (
            <li key={t}><span className="lp-num">0{i + 1}</span><div><h3>{t}</h3><p>{d}</p></div></li>
          ))}
        </ol>
      </section>

      <section className="lp-steps" id="como-funciona">
        <p className="lp-eyebrow">Cómo funciona</p>
        <h2>De la planilla al mes cerrado.</h2>
        {STEPS.map((s, i) => (
          <article key={s.n} className={`lp-step ${i % 2 ? "rev" : ""}`}>
            <div className="lp-step-text">
              <span className="lp-num">{s.n}</span>
              <h3>{s.t}</h3>
              <p>{s.d}</p>
            </div>
            <figure className="lp-shot">
              <img src={s.img} alt={s.alt} loading="lazy" width={1600} height={s.h ?? 1000} />
            </figure>
          </article>
        ))}
      </section>

      <section className="lp-trust">
        <div><b>No toca tu plata</b><span>Los pagos siguen entrando a tu cuenta. Aldia solo lleva la cuenta.</span></div>
        <div><b>No inventa datos</b><span>Si falta un índice o una cláusula, te lo pide. Nada se aplica sin tu aprobación.</span></div>
        <div><b>Pesos y dólares, separados</b><span>Cada moneda con sus totales. Nunca se mezclan.</span></div>
      </section>

      <section className="lp-price" id="precio">
        <div className="lp-price-card">
          <p className="lp-eyebrow">Precio</p>
          <div className="lp-amount"><span className="num">{priceLabel()}</span><span>por mes</span></div>
          <p className="muted">Un solo plan, con todo incluido. Se paga con Mercado Pago y lo cancelás cuando quieras.</p>
          <ul>
            <li>Contratos y propietarios ilimitados</li>
            <li>Aumentos por IPC, ICL y Casa Propia</li>
            <li>Recordatorios por WhatsApp</li>
            <li>Liquidaciones y resúmenes en PDF</li>
            <li>Ventas y comisiones en cuotas</li>
            <li>Importación desde Excel</li>
          </ul>
          <Link href="/registro" className="btn big">Crear mi cuenta</Link>
        </div>
      </section>

      <section className="lp-faq">
        <h2>Preguntas frecuentes</h2>
        {FAQ.map(([q, a]) => (
          <details key={q}><summary>{q}</summary><p>{a}</p></details>
        ))}
      </section>

      <footer className="lp-foot">
        <div className="brand"><Logo size={22} /> <Wordmark /></div>
        <span>Hecho en Argentina para inmobiliarias que administran alquileres.</span>
        <Link href="/ingresar">Ingresar</Link>
      </footer>
    </div>
  );
}
