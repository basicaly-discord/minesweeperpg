"use strict";
// Small board animations, for play and replays. Only for show: the squares have already changed.
const Fx = (() => {
  const still = matchMedia("(prefers-reduced-motion:reduce)");
  const move = (el, frames, ms, delay = 0) => el?.animate(frames, { duration: ms, delay, easing: "ease-out", fill: "backwards" });
  const pop = (el, delay) => move(el, [{ transform: "scale(.4)", opacity: 0 }, { transform: "scale(1.18)", opacity: 1, offset: 0.6 }, { transform: "none" }], 220, delay);
  const far = (i, j, w) => Math.max(Math.abs((i % w) - (j % w)), Math.abs(((i / w) | 0) - ((j / w) | 0)));

  function confetti(box) {
    const r = box.getBoundingClientRect(), colors = ["#ff5252", "#ffd92e", "#4caf50", "#448aff", "#e040fb"];
    for (let k = 0; k < 40; k++) {
      const bit = document.createElement("i");
      bit.className = "confetti";
      bit.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + 30}px;background:${colors[k % colors.length]}`;
      document.body.append(bit);
      const x = (Math.random() - 0.5) * r.width * 1.4, up = 40 + Math.random() * 90;
      bit.animate([{ transform: "none" }, { transform: `translate(${x * 0.6}px,${-up}px) rotate(${x}deg)`, offset: 0.35 }, { transform: `translate(${x}px,${r.height}px) rotate(${x * 3}deg)`, opacity: 0 }],
        { duration: 900 + Math.random() * 600, easing: "cubic-bezier(.25,.6,.6,1)", fill: "forwards" }).onfinish = () => bit.remove();
    }
  }

  // grid: the board; frame: the box around it; a: one action as the server reported it; state: "won", "lost" or "playing"
  function play(grid, frame, view, a, state) {
    if (still.matches) return;
    const cells = grid.children, w = view.w;
    if (a.a === "f") {
      if (a.on) move(cells[a.i], [{ transform: "translateY(-90%) scale(1.5) rotate(-25deg)" }, { transform: "translateY(8%) scale(.92)", offset: 0.7 }, { transform: "none" }], 260);
      else move(cells[a.i], [{ transform: "rotate(14deg)" }, { transform: "rotate(-9deg)" }, { transform: "none" }], 180);
    }
    // openings spread outwards from the click
    for (const [i] of a.c || []) pop(cells[i], Math.min(420, far(i, a.i, w) * 28));
    const face = frame.querySelector(".smiley");
    if (state === "lost") {
      move(frame, [0, -7, 6, -5, 4, -2, 0].map((x) => ({ transform: `translateX(${x}px)` })), 420);
      move(cells[a.hit], [{ transform: "scale(.6)", zIndex: 3 }, { transform: "scale(2)", zIndex: 3, offset: 0.4 }, { transform: "none", zIndex: 3 }], 420);
      for (const m of view.mines || []) if (m !== a.hit && !view.flags.has(m)) pop(cells[m], 160 + far(m, a.hit, w) * 35);
      move(face, [{ transform: "rotate(-18deg)" }, { transform: "rotate(14deg)" }, { transform: "none" }], 380);
    }
    if (state === "won") {
      [...cells].forEach((c, i) => move(c, [{ filter: "none" }, { filter: "brightness(1.6)", transform: "scale(.86)" }, { filter: "none" }], 300, 150 + ((i % w) + ((i / w) | 0)) * 22));
      (view.mines || []).forEach((m, k) => pop(cells[m], Math.min(700, k * 18)));
      move(face, [{ transform: "none" }, { transform: "translateY(-14px) rotate(-12deg)" }, { transform: "translateY(0) rotate(8deg)" }, { transform: "none" }], 500);
      confetti(frame);
    }
  }
  return { play };
})();
