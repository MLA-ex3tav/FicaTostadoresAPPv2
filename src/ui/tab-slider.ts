import "./tab-slider.css";

export interface TabSlider {
  sync: () => void;
  destroy: () => void;
}

/**
 * Indicador naranja que se desliza entre las pestañas activas de una barra.
 * Usa `aria-selected="true"` para localizar la pestaña actual.
 */
export function createTabSlider(container: HTMLElement): TabSlider {
  container.classList.add("tab-slider-host");

  let indicator = container.querySelector<HTMLElement>(":scope > .tab-slider");
  if (!indicator) {
    indicator = document.createElement("span");
    indicator.className = "tab-slider";
    indicator.setAttribute("aria-hidden", "true");
    container.appendChild(indicator);
  }
  const el = indicator;

  const sync = (): void => {
    const active = container.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!active) {
      el.style.opacity = "0";
      return;
    }
    const containerRect = container.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    el.style.opacity = "1";
    el.style.width = `${Math.round(activeRect.width)}px`;
    el.style.transform = `translateX(${Math.round(activeRect.left - containerRect.left + container.scrollLeft)}px)`;
  };

  const observer = new ResizeObserver(() => sync());
  observer.observe(container);
  const onResize = (): void => sync();
  window.addEventListener("resize", onResize);
  requestAnimationFrame(sync);

  return {
    sync,
    destroy() {
      observer.disconnect();
      window.removeEventListener("resize", onResize);
      el.remove();
    },
  };
}
