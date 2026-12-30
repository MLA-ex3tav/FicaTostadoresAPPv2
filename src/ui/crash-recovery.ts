/**
 * Pantalla de recuperación ante fallos críticos de arranque o interfaz en PC.
 * Usa estilos inline para seguir funcionando aunque las hojas CSS no carguen.
 */

const OVERLAY_ID = "fica-crash-recovery-overlay";

/** Patrones seguros de caché regenerable; nunca borra borradores ni cola offline. */
const SAFE_CACHE_KEY_PATTERN = /(snapshot|cache|pdf_cache|catalog_cache)/i;
const PROTECTED_KEY_PATTERN = /(draft|borrador|queue|pending|pendiente|operador|secret|config|theme)/i;

export function clearSafeLocalCache(): number {
  let removed = 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k) keys.push(k);
    }
    for (const key of keys) {
      if (SAFE_CACHE_KEY_PATTERN.test(key) && !PROTECTED_KEY_PATTERN.test(key)) {
        localStorage.removeItem(key);
        removed += 1;
      }
    }
  } catch {
    // localStorage no disponible
  }
  return removed;
}

export function showCrashRecoveryOverlay(detail: string): void {
  if (typeof document === "undefined") return;
  if (document.getElementById(OVERLAY_ID)) return;

  const overlay = document.createElement("div");
  overlay.id = OVERLAY_ID;
  overlay.setAttribute("role", "alertdialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.style.cssText = [
    "position:fixed",
    "inset:0",
    "z-index:999999",
    "display:flex",
    "align-items:center",
    "justify-content:center",
    "padding:24px",
    "background:rgba(18,17,16,0.92)",
    "color:#f5f5f4",
    "font-family:system-ui,-apple-system,Segoe UI,sans-serif",
  ].join(";");

  const card = document.createElement("div");
  card.style.cssText = [
    "max-width:440px",
    "width:100%",
    "background:#1c1917",
    "border:1px solid rgba(255,255,255,0.12)",
    "border-radius:14px",
    "padding:24px",
    "display:flex",
    "flex-direction:column",
    "gap:14px",
    "box-shadow:0 20px 50px rgba(0,0,0,0.45)",
  ].join(";");

  const title = document.createElement("h2");
  title.textContent = "Ocurrió un fallo inesperado";
  title.style.cssText = "margin:0;font-size:18px;font-weight:700;";

  const desc = document.createElement("p");
  desc.textContent =
    "El error fue registrado automáticamente. Tus borradores y cambios pendientes siguen a salvo.";
  desc.style.cssText = "margin:0;font-size:13.5px;line-height:1.5;opacity:0.82;";

  const code = document.createElement("code");
  code.textContent = detail.slice(0, 220);
  code.style.cssText = [
    "font-size:12px",
    "padding:8px 10px",
    "border-radius:8px",
    "background:rgba(255,255,255,0.06)",
    "word-break:break-word",
    "opacity:0.85",
  ].join(";");

  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;margin-top:4px;";

  const mkBtn = (label: string, primary: boolean, onClick: () => void) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.style.cssText = primary
      ? "padding:9px 14px;border-radius:8px;border:none;background:#ea580c;color:#fff;font-weight:600;font-size:13px;cursor:pointer;"
      : "padding:9px 14px;border-radius:8px;border:1px solid rgba(255,255,255,0.18);background:transparent;color:#f5f5f4;font-weight:600;font-size:13px;cursor:pointer;";
    btn.addEventListener("click", onClick);
    return btn;
  };

  actions.append(
    mkBtn("Recargar app", true, () => window.location.reload()),
    mkBtn("Limpiar caché y recargar", false, () => {
      clearSafeLocalCache();
      window.location.reload();
    }),
    mkBtn("Continuar", false, () => overlay.remove()),
  );

  card.append(title, desc, code, actions);
  overlay.append(card);
  document.body.append(overlay);
}
