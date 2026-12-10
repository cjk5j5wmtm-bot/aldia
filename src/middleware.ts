import { NextResponse, type NextRequest } from "next/server";

/** Quien entra a la raíz sin sesión ve la página de presentación en vez del formulario de ingreso. */
export function middleware(req: NextRequest) {
  if (!req.cookies.get("aldia_sesion")) return NextResponse.redirect(new URL("/presentacion", req.url));
  return NextResponse.next();
}

export const config = { matcher: ["/"] };
