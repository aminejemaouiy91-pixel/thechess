/* review-skin.js — tags review icons with data-k="<quality>" so review.css can colour them.
   Reads class names / titles / nearby labels. Never edits text and never touches analysis.js. */
(() => {
  const NAMES = /(brilliant|great|best|excellent|good|book|inaccuracy|mistake|blunder|miss)/i;
  const MARKS = { "??": "blunder", "?!": "inaccuracy", "!!": "brilliant" };
  const SEL = ".rv-chip, .rv-dot, .rv-badge, .rv-cls, .rv-mvcell i";

  function keyFor(el) {
    const own = [el.className, el.title, el.getAttribute("aria-label"), el.dataset.cls, el.dataset.q].join(" ");
    let m = own.match(NAMES);
    if (m) return m[1].toLowerCase();
    const t = (el.textContent || "").trim();
    if (MARKS[t]) return MARKS[t];
    if (t === "?") return "mistake";
    const ctx = el.closest("li, .rv-coach-top");
    if (ctx) {
      const label = ctx.querySelector(".rv-cls, span:not(.rv-dot)");
      m = ((label && label.textContent) || "").match(NAMES);
      if (m) return m[1].toLowerCase();
    }
    return "";
  }

  let queued = false, lastKey = "";
  function skin() {
    queued = false;
    const chip = document.querySelector(".rv-chip");
    document.querySelectorAll(SEL).forEach(el => {
      const k = keyFor(el);
      if (k) el.dataset.k = k;
      // no grade found: reuse the colour analysis.js painted (the old circle colour)
      else if (!el.style.getPropertyValue("--kc")) {
        const c = el.style.backgroundColor;
        if (c) el.style.setProperty("--kc", c);
      }
    });
    // the board badge has no label of its own: it mirrors the coach chip
    const k = chip && chip.dataset.k;
    if (k) { lastKey = k; document.querySelectorAll(".rv-badge:not([data-k])").forEach(b => b.dataset.k = k); }
  }
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(skin); } };
  new MutationObserver(queue).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  queue();
})();
