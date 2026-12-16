/** Arrastre del acceso DEV con mouse/táctil, sin convertir un arrastre en clic. */
export function makeDevButtonDraggable(button: HTMLButtonElement): () => void {
  const root = button.parentElement!;
  const key = "fica:dev-button-position";
  let position: { x: number; y: number } | null = null;
  let drag: { id: number; x: number; y: number; left: number; top: number } | null = null;
  let moved = false;
  const place = () => {
    if (!position) return;
    const bounds = root.getBoundingClientRect();
    const width = button.offsetWidth, height = button.offsetHeight;
    position.x = Math.max(8, Math.min(position.x, bounds.width - width - 8));
    position.y = Math.max(8, Math.min(position.y, bounds.height - height - 8));
    Object.assign(button.style, { left: `${position.x}px`, top: `${position.y}px`, right: "auto", bottom: "auto" });
    const below = position.y < bounds.height / 2;
    root.style.setProperty("--dev-panel-left", `${Math.max(8, Math.min(position.x, bounds.width - Math.min(380, bounds.width - 32) - 8))}px`);
    root.style.setProperty("--dev-panel-top", below ? `${position.y + height + 8}px` : "auto");
    root.style.setProperty("--dev-panel-bottom", below ? "auto" : `${bounds.height - position.y + 8}px`);
    root.style.setProperty("--dev-panel-height", `${Math.max(80, below ? bounds.height - position.y - height - 24 : position.y - 24)}px`);
    root.classList.add("devtools--positioned");
  };
  try { const saved = JSON.parse(localStorage.getItem(key) ?? "null"); if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) position = saved; } catch { /* almacenamiento opcional */ }
  place();
  const down = (event: PointerEvent) => {
    if (!event.isPrimary || event.button !== 0) return;
    const rect = button.getBoundingClientRect(), bounds = root.getBoundingClientRect();
    moved = false;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left - bounds.left, top: rect.top - bounds.top };
    button.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) < 6) return;
    moved = true;
    position = { x: drag.left + dx, y: drag.top + dy };
    button.classList.add("is-dragging");
    place();
  };
  const end = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    button.classList.remove("is-dragging");
    if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId);
    if (moved) try { localStorage.setItem(key, JSON.stringify(position)); } catch { /* opcional */ }
  };
  const click = (event: MouseEvent) => { if (moved && event.detail !== 0) { event.preventDefault(); event.stopImmediatePropagation(); moved = false; } };
  button.addEventListener("pointerdown", down);
  button.addEventListener("pointermove", move);
  button.addEventListener("pointerup", end);
  button.addEventListener("pointercancel", end);
  button.addEventListener("click", click, true);
  window.addEventListener("resize", place);
  const resize = new ResizeObserver(place);
  resize.observe(button);
  resize.observe(root);
  return () => {
    resize.disconnect();
    window.removeEventListener("resize", place);
    button.removeEventListener("pointerdown", down);
    button.removeEventListener("pointermove", move);
    button.removeEventListener("pointerup", end);
    button.removeEventListener("pointercancel", end);
    button.removeEventListener("click", click, true);
  };
}
