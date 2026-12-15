/** Use a keyboard-accessible scroll region only for genuinely wide math. */
export function observeMathOverflow(root: HTMLElement): () => void {
  let active = true;
  const measure = () => {
    if (!active) return;
    for (const formula of root.querySelectorAll<HTMLElement>("[data-math-scroll]")) {
      const container = formula.parentElement?.clientWidth ? formula.parentElement : root;
      const style = getComputedStyle(container);
      const available = container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const scrolls = available > 0 && formula.scrollWidth > available + 1;
      formula.style.overflowX = scrolls ? "auto" : "visible";
      formula.style.overflowY = scrolls ? "hidden" : "visible";
      formula.style.paddingBlock = scrolls ? "0.25em" : "0";
      if (scrolls) {
        formula.tabIndex = 0;
        formula.setAttribute("role", "region");
        formula.setAttribute("aria-label", "Scrollable formula");
      } else {
        formula.removeAttribute("tabindex");
        formula.removeAttribute("role");
        formula.removeAttribute("aria-label");
      }
    }
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(root);
  void document.fonts.ready.then(measure);
  return () => { active = false; observer.disconnect(); };
}
