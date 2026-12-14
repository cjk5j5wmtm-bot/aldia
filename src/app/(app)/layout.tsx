import { Suspense } from "react";
import { requireApp } from "@/lib/server/store";
import { Logo, Wordmark } from "@/lib/view";
import { logoutAction } from "../(cuenta)/actions";
import { resetAllAction } from "../actions";
import { ConfirmButton } from "../ui";
import { Nav } from "../nav";

const initials = (name: string) => name.split(/\s+/).filter((w) => w.length > 2 || /^[A-ZÁÉÍÓÚÑ]/.test(w)).slice(-2).map((w) => w[0]).join("").toUpperCase() || "AL";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { store, user } = await requireApp();
  const Profile = () => (
    <details className="profile">
      <summary aria-label={`Tu cuenta: ${store.org.name}`} title={store.org.name}>{initials(store.org.name)}</summary>
      <div className="profile-menu" role="menu">
        <div className="profile-id"><b>{store.org.name}</b><span>{user.email}</span></div>
        <a className="menu-item" href="/bienvenida" role="menuitem">Cambiar mis respuestas</a>
        <a className="menu-item" href="/importar" role="menuitem">Importar planillas de Excel</a>
        <a className="menu-item" href="/exportar/todo" role="menuitem" download>Descargar todos mis datos (Excel)</a>
        <form action={resetAllAction}>
          <ConfirmButton className="menu-item" message="¿Borrar todos los datos de la cuenta? Se borran contratos, personas, pagos, gastos, índices y liquidaciones. Tu cuenta y tus respuestas quedan. No se puede deshacer.">
            {store.org.isDemo ? "Empezar de cero (borrar ejemplos)" : "Borrar todos mis datos"}
          </ConfirmButton>
        </form>
        <form action={logoutAction}><button className="menu-item danger" type="submit" role="menuitem">Cerrar sesión</button></form>
      </div>
    </details>
  );
  return (
    <>
      {store.org.isDemo && (
        <div className="demo-banner" role="note">
          Estás viendo datos de ejemplo: las personas son ficticias y los índices, inventados. Para cargar los tuyos, tocá tu perfil arriba a la derecha y elegí "Empezar de cero".
        </div>
      )}
      <div className="shell">
        <aside className="side">
          <div className="side-top">
            <a className="brand" href="/"><Logo size={26} /> <Wordmark /></a>
            <Profile />
          </div>
          <Suspense fallback={null}><Nav /></Suspense>
        </aside>
        <main><div className="topbar"><Profile /></div>{children}</main>
      </div>
      <Suspense fallback={null}><Nav variant="tabbar" /></Suspense>
    </>
  );
}
