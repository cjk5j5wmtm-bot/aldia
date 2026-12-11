import { redirect } from "next/navigation";

/** La importación ahora sirve para todas las secciones. */
export default function Importar() {
  redirect("/importar?que=contratos");
}
