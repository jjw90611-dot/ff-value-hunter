// Native touch/keyboard scrolling plus mouse dragging on non-interactive table cells.
export function initTableNavigation(viewport) {
  const bar = document.createElement("div"), track = document.createElement("div");
  bar.className = "r-table-top-scroll"; bar.tabIndex = 0; bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", "표 가로 스크롤"); bar.append(track); viewport.before(bar);
  viewport.classList.add("r-table-navigate"); viewport.tabIndex = 0;
  viewport.setAttribute("role", "region"); viewport.setAttribute("aria-label", "기업 비교표 · 좌우로 스크롤 가능");
  const sync = (from, to) => { if (Math.abs(from.scrollLeft - to.scrollLeft) > 1) to.scrollLeft = from.scrollLeft; };
  bar.addEventListener("scroll", () => sync(bar, viewport));
  viewport.addEventListener("scroll", () => sync(viewport, bar));
  let frame;
  const refresh = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      track.style.width = `${viewport.scrollWidth}px`;
      bar.hidden = viewport.scrollWidth <= viewport.clientWidth + 1;
      sync(viewport, bar);
    });
  };
  const observer = new ResizeObserver(refresh);
  observer.observe(viewport); observer.observe(viewport.querySelector("table"));
  let finishDrag = null, blockClick = false, clickTimer;
  viewport.addEventListener("pointerdown", event => {
    if (event.pointerType !== "mouse") return;
    finishDrag?.(); clearTimeout(clickTimer); blockClick = false;
    if (event.button !== 0 || event.target.closest("a,button,input,select,textarea,summary,[contenteditable],[role=button]") || viewport.scrollWidth <= viewport.clientWidth) return;
    const startX = event.clientX, startY = event.clientY, startScroll = viewport.scrollLeft, pointerId = event.pointerId;
    let dragging = false;
    // Prevent browser text selection from competing with a horizontal drag.
    event.preventDefault();
    const move = e => {
      if (e.pointerId !== pointerId) return;
      const dx = e.clientX - startX;
      if (!dragging && Math.abs(dx) < 6) return;
      if (!dragging && Math.abs(e.clientY - startY) > Math.abs(dx)) { finish(); return; }
      dragging = true; viewport.classList.add("r-table-dragging");
      e.preventDefault(); viewport.scrollLeft = startScroll - dx;
    };
    const finish = e => {
      if (e?.pointerId !== undefined && e.pointerId !== pointerId) return;
      document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", finish); document.removeEventListener("pointercancel", finish);
      window.removeEventListener("blur", finish); viewport.classList.remove("r-table-dragging"); finishDrag = null;
      blockClick = dragging; clickTimer = setTimeout(() => { blockClick = false; }, 250);
    };
    finishDrag = finish;
    document.addEventListener("pointermove", move, { passive: false }); document.addEventListener("pointerup", finish); document.addEventListener("pointercancel", finish); window.addEventListener("blur", finish);
  });
  viewport.addEventListener("click", event => { if (blockClick) { event.preventDefault(); event.stopImmediatePropagation(); } }, true);
  refresh();
  return { refresh, dispose() { finishDrag?.(); clearTimeout(clickTimer); cancelAnimationFrame(frame); observer.disconnect(); bar.remove(); } };
}
