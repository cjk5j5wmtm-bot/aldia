/**
 * Lector mínimo de .xlsx en el navegador, sin librerías: un .xlsx es un ZIP con XML adentro.
 * Lee todas las hojas y devuelve cada una como filas de texto.
 */

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate-raw");
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

async function unzip(buf: ArrayBuffer): Promise<Map<string, () => Promise<string>>> {
  const v = new DataView(buf);
  const u8 = new Uint8Array(buf);
  // Fin del directorio central: firma 0x06054b50, buscada desde el final.
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("El archivo no parece un Excel (.xlsx) válido.");
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const files = new Map<string, () => Promise<string>>();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extra = v.getUint16(p + 30, true);
    const comment = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    files.set(name, async () => {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const raw = u8.subarray(start, start + size);
      return dec.decode(method === 0 ? raw : await inflate(raw));
    });
    p += 46 + nameLen + extra + comment;
  }
  return files;
}

const colIndex = (ref: string) => {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  return [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
};

export interface SheetData { name: string; rows: string[][] }

/** Lee todas las hojas del archivo, con su nombre, como filas de texto. */
export async function readXlsx(file: File): Promise<SheetData[]> {
  const files = await unzip(await file.arrayBuffer());
  const xml = (s: string) => new DOMParser().parseFromString(s, "application/xml");
  const shared: string[] = [];
  const ss = files.get("xl/sharedStrings.xml");
  if (ss) for (const si of Array.from(xml(await ss()).getElementsByTagName("si"))) shared.push(Array.from(si.getElementsByTagName("t")).map((t) => t.textContent ?? "").join(""));

  // Hojas en el orden del libro, con su nombre (workbook.xml + sus relaciones).
  const sheets: { name: string; path: string }[] = [];
  const wb = files.get("xl/workbook.xml");
  const rels = files.get("xl/_rels/workbook.xml.rels");
  if (wb && rels) {
    const target = new Map(Array.from(xml(await rels()).getElementsByTagName("Relationship")).map((r) => [r.getAttribute("Id") ?? "", r.getAttribute("Target") ?? ""]));
    for (const sh of Array.from(xml(await wb()).getElementsByTagName("sheet"))) {
      const id = sh.getAttribute("r:id") ?? sh.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? "";
      const t = target.get(id);
      if (!t) continue;
      const path = t.startsWith("/") ? t.slice(1) : `xl/${t.replace(/^\.\//, "")}`;
      if (files.has(path)) sheets.push({ name: sh.getAttribute("name") ?? path, path });
    }
  }
  if (!sheets.length) {
    for (const k of [...files.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort((a, b) => Number(/\d+/.exec(a)![0]) - Number(/\d+/.exec(b)![0]))) sheets.push({ name: k.replace(/^.*\/|\.xml$/g, ""), path: k });
  }
  if (!sheets.length) throw new Error("No encontré ninguna hoja en el archivo.");

  const out: SheetData[] = [];
  for (const sh of sheets) {
    const doc = xml(await files.get(sh.path)!());
    const rows: string[][] = [];
    for (const row of Array.from(doc.getElementsByTagName("row"))) {
      const cells: string[] = [];
      for (const c of Array.from(row.getElementsByTagName("c"))) {
        const t = c.getAttribute("t");
        let val = "";
        if (t === "s") val = shared[Number(c.getElementsByTagName("v")[0]?.textContent ?? -1)] ?? "";
        else if (t === "inlineStr") val = Array.from(c.getElementsByTagName("t")).map((x) => x.textContent ?? "").join("");
        else val = c.getElementsByTagName("v")[0]?.textContent ?? "";
        const ref = c.getAttribute("r");
        cells[ref ? colIndex(ref) : cells.length] = val.replace(/[\t\n]/g, " ").trim();
      }
      // Se respeta el número de fila de Excel (las filas vacías no vienen en el archivo), así los errores dicen la fila real.
      const n = Number(row.getAttribute("r")) || rows.length + 1;
      while (rows.length < n - 1) rows.push([]);
      rows.push(Array.from(cells, (x) => x ?? ""));
    }
    while (rows.length && rows[rows.length - 1].every((x) => x === "")) rows.pop();
    out.push({ name: sh.name, rows });
  }
  return out;
}
