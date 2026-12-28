const transitions = new WeakMap<HTMLElement, Animation>();

export function transitionSelect(menu: HTMLElement, open: boolean, onClosed?: () => void): void {
  const previous = transitions.get(menu);
  const rest = { opacity: "1", transform: "none" };
  const offset = menu.dataset.above ? "5px" : "-5px";
  const folded = { opacity: "0", transform: `translateY(${offset}) scale(.985)` };
  const style = getComputedStyle(menu);
  const from = previous ? { opacity: style.opacity, transform: style.transform } : open ? folded : rest;
  previous?.cancel();
  menu.inert = !open;
  menu.classList.add("is-visible");
  const finish = () => {
    transitions.delete(menu);
    if (!open) {
      menu.classList.remove("is-visible");
      onClosed?.();
    }
  };
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    finish();
    return;
  }
  const animation = menu.animate([from, open ? rest : folded], {
    duration: open ? 175 : 120,
    easing: open ? "cubic-bezier(.2,.8,.2,1)" : "ease-in",
  });
  transitions.set(menu, animation);
  animation.onfinish = () => {
    if (transitions.get(menu) === animation) finish();
  };
}
