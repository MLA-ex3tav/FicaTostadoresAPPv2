import "./loading-state.css";

type LoadingLayout = "table" | "settings" | "catalog";

/** Composiciones de escritorio: tablas, ajustes y selector de productos. */
export function renderLoadingState(label: string, layout: LoadingLayout = "table"): string {
  const text = document.createElement("span");
  text.textContent = label;
  const line = '<span class="desktop-loading__line"></span>';
  const short = '<span class="desktop-loading__line desktop-loading__line--short"></span>';
  const content = layout === "table"
    ? `<div class="desktop-loading__table-head">${Array.from({ length: 5 }, () => `<div>${short}</div>`).join("")}</div>
       ${Array.from({ length: 5 }, () => `<div class="desktop-loading__table-row">
         <div class="desktop-loading__primary">${line}${short}</div>
         <div>${line}</div><div>${short}</div>
         <div><span class="desktop-loading__pill"></span></div>
         <div class="desktop-loading__actions"><i></i><i></i></div>
       </div>`).join("")}`
    : layout === "settings"
      ? `<div class="desktop-loading__settings">${Array.from({ length: 4 }, () => `<div class="desktop-loading__field">${short}<span class="desktop-loading__input"></span></div>`).join("")}</div>`
      : `<div class="desktop-loading__catalog">${Array.from({ length: 4 }, () => `<div class="desktop-loading__product"><span class="desktop-loading__image"></span><div>${line}${short}</div></div>`).join("")}</div>`;
  return `<div class="desktop-loading desktop-loading--${layout}" role="status" aria-live="polite" aria-busy="true">
    <div class="desktop-loading__heading"><span class="desktop-loading__activity" aria-hidden="true"><i></i><i></i><i></i></span><span>${text.innerHTML}</span></div>
    <div class="desktop-loading__preview" aria-hidden="true">${content}</div>
  </div>`;
}
