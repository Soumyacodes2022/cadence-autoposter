/** A short, soft confetti burst. Skipped when the user prefers reduced motion. */
export function fireConfetti() {
  if (typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const canvas = document.createElement("canvas");
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  Object.assign(canvas.style, { position: "fixed", inset: "0", pointerEvents: "none", zIndex: "400" });
  document.body.append(canvas);
  const g = canvas.getContext("2d");
  if (!g) return canvas.remove();
  const colors = ["#2b6a4e", "#a9d3bb", "#cdbfe9", "#9cbfe6", "#f0d9a6", "#efc3cf"];
  const parts = Array.from({ length: 90 }, () => ({
    x: window.innerWidth / 2 + (Math.random() - 0.5) * 260,
    y: window.innerHeight * 0.62,
    vx: (Math.random() - 0.5) * 12,
    vy: -Math.random() * 14 - 5,
    s: Math.random() * 7 + 4,
    r: Math.random() * 6,
    vr: (Math.random() - 0.5) * 0.4,
    c: colors[Math.floor(Math.random() * colors.length)]!,
  }));
  const t0 = performance.now();
  const step = (now: number) => {
    const k = (now - t0) / 1900;
    g.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of parts) {
      p.vy += 0.4;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      p.vx *= 0.992;
      g.save();
      g.translate(p.x, p.y);
      g.rotate(p.r);
      g.globalAlpha = Math.max(0, 1 - k);
      g.fillStyle = p.c;
      g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      g.restore();
    }
    if (k < 1) requestAnimationFrame(step);
    else canvas.remove();
  };
  requestAnimationFrame(step);
}
