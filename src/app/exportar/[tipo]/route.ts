import { EXPORT_KINDS, exportSheets, type ExportKind } from "@/lib/domain/exports";
import { buildXlsx } from "@/lib/sheets/xlsx-write";
import { periodFrom, session, today } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/** Descarga en Excel de cada sección: /exportar/contratos, /exportar/cobranzas?periodo=2026-11, /exportar/todo… */
export async function GET(req: Request, { params }: { params: Promise<{ tipo: string }> }) {
  const { tipo } = await params;
  if (!EXPORT_KINDS.includes(tipo as ExportKind)) return new Response("No existe esa planilla.", { status: 404 });
  const ctx = await session();
  if (!ctx) return Response.redirect(new URL("/ingresar", req.url), 303);
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const period = periodFrom(ctx.store, sp);
  const hoy = today(ctx.store);
  const body = buildXlsx(exportSheets(ctx.store, tipo as ExportKind, period, hoy));
  const name = `aldia-${tipo}${["propietarios", "cobranzas"].includes(tipo) ? `-${period}` : ""}-${hoy}.xlsx`;
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
