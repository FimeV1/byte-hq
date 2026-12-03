// iOS keyboard: Safari doesn't resize the page when the keyboard opens, it pans the whole page up and
// pushes the header off screen. While typing, size the
// app to the visible area above the keyboard and cancel the pan, so only the composer moves.
//
// Only pinned while a text field is focused. With no keyboard it falls back to 100dvh: on the foldable's
// inner screen iOS can leave visualViewport stuck at the keyboard-open height after it closes.

function typing() {
  const el = document.activeElement as HTMLInputElement | null;
  return matchMedia("(pointer: coarse)").matches && !!el &&
    (el.tagName === "TEXTAREA" || el.isContentEditable || (el.tagName === "INPUT" && !["file", "button", "checkbox", "radio"].includes(el.type)));
}

/** The large/small/dynamic viewport heights and the safe-area insets, measured with a hidden probe. */
function probeHeights() {
  const el = document.createElement("div");
  el.style.cssText = "position:fixed;left:0;top:0;width:1px;visibility:hidden;pointer-events:none;" +
    "padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
  document.body.appendChild(el);
  const h = (v: string) => { el.style.height = v; return Math.round(el.getBoundingClientRect().height); };
  const cs = getComputedStyle(el);
  const out = { lvh: h("100lvh"), svh: h("100svh"), dvh: h("100dvh"),
    safe: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map((x) => Math.round(parseFloat(x) || 0)) };
  el.remove();
  return out;
}

export function pinViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const update = () => {
    const box = document.querySelector<HTMLElement>(".scroll");
    const atBottom = !!box && box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    const kb = typing();
    root.classList.toggle("kb-open", kb);
    // iOS bug on foldable inner screens: with no keyboard and no browser bars, the small viewport (innerHeight,
    // 100dvh) can come up ~80 px short of the large one (100lvh), leaving a dark strip under the app. Then size the
    // app (and the fixed body, which would clip it) to the large viewport. Only when nothing is reserved at the top:
    // with a top inset the missing space is above the page, and a taller app would hide the composer.
    const p = kb ? null : probeHeights();
    const tall = !!p && p.safe[0] === 0 && p.lvh > innerHeight && p.lvh - innerHeight <= 120;
    root.classList.toggle("vv-tall", tall);
    // The other way round after rotating: space reserved at the top, innerHeight/100dvh taller than what is drawn
    // (the page's clientHeight), so the bottom of the app, the composer, sat under a dark strip. Then fit the app to
    // clientHeight.
    const short = !!p && !tall && p.safe[0] > 0 && root.clientHeight > 0 &&
      innerHeight - root.clientHeight > 0 && innerHeight - root.clientHeight <= 120;
    if (kb) root.style.setProperty("--vvh", vv.height + "px");
    else if (tall) root.style.setProperty("--vvh", p!.lvh + "px");
    else if (short) root.style.setProperty("--vvh", root.clientHeight + "px");
    else root.style.removeProperty("--vvh");
    window.scrollTo(0, 0);
    if (atBottom && box) box.scrollTop = box.scrollHeight; // keep the latest message in view
  };
  // Focus/blur as well as resizes: some iOS builds change heights late, so re-measure after the keyboard animates out.
  document.addEventListener("focusin", update);
  document.addEventListener("focusout", () => {
    for (const ms of [50, 350, 800]) setTimeout(update, ms);
  });
  window.addEventListener("resize", update);
  vv.addEventListener("resize", update);
  vv.addEventListener("scroll", update);
  update();
}
