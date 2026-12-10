const canvas = document.querySelector("#hunter-particles");
const context = canvas?.getContext("2d");

if (context) {
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let width = 0;
  let height = 0;
  let particles = [];
  let frame = null;
  let lastTime = 0;

  function seed() {
    width = innerWidth;
    height = innerHeight;
    const ratio = Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    particles = Array.from({ length: width < 700 ? 18 : 42 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      size: 1 + Math.random() * 1.6,
      speed: 10 + Math.random() * 23,
      phase: Math.random() * Math.PI * 2,
      cyan: Math.random() > 0.6,
    }));
    draw(0, 0);
  }

  function draw(time, delta) {
    context.clearRect(0, 0, width, height);
    for (const p of particles) {
      p.y -= p.speed * delta;
      if (p.y < -20) {
        p.y = height + 20;
        p.x = Math.random() * width;
      }
      const x = p.x + Math.sin(time * 0.0003 + p.phase) * 16;
      const alpha = 0.22 + (Math.sin(time * 0.001 + p.phase) + 1) * 0.14;
      const rgb = p.cyan ? "0,255,255" : "255,0,127";
      context.fillStyle = `rgba(${rgb},${alpha})`;
      context.shadowColor = `rgba(${rgb},.65)`;
      context.shadowBlur = 8;
      context.fillRect(x, p.y, p.size, p.size);
      context.shadowBlur = 0;
      if (p.size > 2 && !reducedMotion.matches) {
        context.fillStyle = `rgba(${rgb},.09)`;
        context.fillRect(x, p.y + p.size, 1, 10);
      }
    }
  }

  function animate(time) {
    draw(time, Math.min((time - lastTime) / 1000, 0.05));
    lastTime = time;
    frame = requestAnimationFrame(animate);
  }

  function syncMotion() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    if (!reducedMotion.matches && !document.hidden) {
      lastTime = performance.now();
      frame = requestAnimationFrame(animate);
    } else draw(0, 0);
  }

  addEventListener("resize", seed, { passive: true });
  document.addEventListener("visibilitychange", syncMotion);
  reducedMotion.addEventListener("change", syncMotion);
  seed();
  syncMotion();
}
