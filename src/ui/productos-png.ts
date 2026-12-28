import {
  getPrecioLocal, getPrecioUsdLocal, getPrecioVariacion, getPrecioUsdVariacion,
  getVariaciones, type ProductoCatalogo,
} from "../services/catalog";
import { formatPrecio, formatPrecioUsd } from "./productos-format";

export async function crearCatalogoPng(productos: ProductoCatalogo[], moneda: "CLP" | "USD"): Promise<Blob> {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Canvas no disponible");

  const rows = productos.flatMap(p => {
    const nombre = String(p.name || p.nombre || "—");
    const precio = (id?: string) => {
      if (moneda === "CLP") return formatPrecio(id ? getPrecioVariacion(p, id) : getPrecioLocal(p));
      const usd = id ? getPrecioUsdVariacion(p, id) : getPrecioUsdLocal(p);
      return usd > 0 ? formatPrecioUsd(usd) : "—";
    };
    return [
      { nombre, precio: precio() },
      ...getVariaciones(p).map(v => ({ nombre: `${nombre} / ${v.name}`, precio: precio(v.id) })),
    ];
  });

  // Repartir las filas en columnas para evitar una imagen demasiado alta.
  const width = 860;
  const line = 54;
  const columns = Math.ceil(Math.sqrt(rows.length * line / (width * 4)));
  const perColumn = Math.ceil(rows.length / columns);
  const height = line * perColumn + 32;
  const scale = Math.min(1, 16000 / height, 16000 / (width * columns),
    Math.sqrt(64000000 / (height * width * columns)));
  canvas.width = Math.ceil(width * columns * scale);
  canvas.height = Math.ceil(height * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width * columns, height);
  ctx.textBaseline = "middle";

  rows.forEach((row, i) => {
    const x = Math.floor(i / perColumn) * width;
    const y = 16 + (i % perColumn) * line;
    if (i % 2 === 0) {
      ctx.fillStyle = "#f0f3f4";
      ctx.fillRect(x + 16, y, width - 32, line);
    }
    ctx.fillStyle = "#202a32";
    ctx.textAlign = "left";
    ctx.font = "22px Arial";
    ctx.fillText(row.nombre, x + 32, y + line / 2, 570);
    ctx.textAlign = "right";
    ctx.font = "bold 22px Arial";
    ctx.fillText(row.precio, x + width - 32, y + line / 2, 206);
  });

  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG inválido")), "image/png");
  });
}
