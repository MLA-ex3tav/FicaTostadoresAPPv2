/** Id del logo incrustado en el mensaje (`cid:`), para que se vea sin conexión a la web. */
export const LOGO_CORREO_CID = "logo-fica";

/** Dato que se destaca bajo el texto: «Documento», «Productos»… */
export interface FilaResumenCorreo {
  etiqueta: string;
  valor: string;
}

const FUENTE = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

function escapar(texto: string): string {
  return texto
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Correo con el logo, el texto, un resumen y los datos de la empresa. Sale del
 * mismo texto que va como versión simple, así las dos dicen siempre lo mismo.
 * La web y el PC tienen su copia: si cambias una, cambia la otra.
 */
export function correoHtml(
  texto: string,
  { resumen = [], adjunto }: { resumen?: FilaResumenCorreo[]; adjunto?: string } = {},
): string {
  const parrafos = texto
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\n{2,}/)
    .map((parrafo) => `<p style="margin:0 0 16px;">${escapar(parrafo).replace(/\n/g, "<br>")}</p>`);

  const filas = [...resumen, ...(adjunto ? [{ etiqueta: "Adjunto", valor: adjunto }] : [])]
    .filter((fila) => fila.valor.trim())
    .map(
      (fila) => `<tr>
<td valign="top" style="padding:11px 16px 11px 0;border-top:1px solid #e8e8e8;color:#6b6b6b;font-size:14px;line-height:1.45;white-space:nowrap;">${escapar(fila.etiqueta)}</td>
<td valign="top" style="padding:11px 0;border-top:1px solid #e8e8e8;color:#252525;font-size:14px;line-height:1.45;width:100%;">${escapar(fila.valor)}</td>
</tr>`,
    );
  const tabla = filas.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 24px;border-bottom:1px solid #e8e8e8;">${filas.join("")}</table>`
    : "";
  // El resumen va antes de la despedida.
  const despedida = /^<p[^>]*>(saludos|atentamente)/i.test(parrafos[parrafos.length - 1]) ? parrafos.pop() : "";

  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#ffffff;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;">
<tr><td align="center" style="padding:32px 20px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;font-family:${FUENTE};text-align:left;">
<tr><td style="padding:0 0 28px;"><img src="cid:${LOGO_CORREO_CID}" width="140" alt="Fica Tostadores" style="display:block;border:0;width:140px;height:auto;margin-left:-4px;font-size:18px;font-weight:600;color:#c24c00;"></td></tr>
<tr><td style="font-size:16px;line-height:1.6;color:#252525;">${parrafos.join("")}${tabla}${despedida}</td></tr>
<tr><td style="padding:20px 0 0;border-top:1px solid #e8e8e8;font-size:13px;line-height:1.6;color:#6b6b6b;">
Empresas Fica Tostadores Ltda.<br>
Ruta Huichahue Km. 20, Padre Las Casas, Chile<br>
<a href="tel:+56985088171" style="color:#c24c00;text-decoration:none;">+56 9 8508 8171</a> · <a href="https://www.tostadoresfica.cl" style="color:#c24c00;text-decoration:none;">tostadoresfica.cl</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
