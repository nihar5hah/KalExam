"use client";

import { useEffect, useRef } from "react";

import styles from "@/app/landing.module.css";

export function EmberField(): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const scene = canvas?.parentElement;
    const context = canvas?.getContext("2d");
    if (!canvas || !scene || !context) return;

    const motion = matchMedia("(prefers-reduced-motion: no-preference)");
    let visible = false;
    let frame = 0;
    let last = 0;
    let phase = 0;
    let activeUntil = 0;
    let pointer: { x: number; y: number } | undefined;
    let ripple: { x: number; y: number; time: number } | undefined;

    const draw = (time: number) => {
      frame = time < activeUntil ? requestAnimationFrame(draw) : 0;
      if (frame && time - last < 1000 / 30) return;
      phase += Math.min(time - last, 50) * .0007 * Math.max(0, Math.min(1, (activeUntil - time) / 1100));
      last = time;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const age = ripple ? (time - ripple.time) / 1100 : 1;
      if (age >= 1) ripple = undefined;
      context.clearRect(0, 0, w, h);
      context.fillStyle = "#ffe3b2";

      // Sample a travelling wave in columns so the work stays bounded on wide screens.
      const spacing = Math.max(12, w / 110);
      const t = phase;
      for (let x = 0; x < w; x += spacing) {
        const u = x / w;
        const crest = h * (w < 1024 ? .62 : .56) + Math.sin(u * 4.7 + .34) * h * .2;
        for (let row = -10; row <= 10; row++) {
          const y = crest + row * spacing + 23 * Math.sin(t + u * 7 + row * .16);
          const shine = Math.pow((1 + Math.cos(u * 10 - t * 2 + row * .21)) / 2, 5);
          const heat = pointer ? Math.max(0, 1 - Math.hypot(x - pointer.x, y - pointer.y) / 155) : 0;
          const ring = ripple ? Math.max(0, 1 - Math.abs(Math.hypot(x - ripple.x, y - ripple.y) - age * 580) / 42) * (1 - age) : 0;
          const light = Math.min(1, heat + ring);
          const size = 1.4 + shine * .85 + light * 2;
          context.globalAlpha = (1 - Math.abs(row) / 11) * Math.min(1, .13 + shine * .36 + light * .8);
          context.fillRect(x, y - light * 12, size, size);
        }
      }
    };

    const wake = () => {
      if (!visible || !motion.matches || document.hidden) return;
      activeUntil = performance.now() + 4500;
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      pointer = ripple = undefined;
      context.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
      wake();
    };
    const interact = (event: PointerEvent) => {
      if (!visible || !motion.matches) return;
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left) * canvas.clientWidth / rect.width;
      const y = (event.clientY - rect.top) * canvas.clientHeight / rect.height;
      if (event.type === "pointerdown") ripple = { x, y, time: performance.now() };
      if (event.pointerType === "mouse") pointer = { x, y };
      wake();
    };
    const resize = new ResizeObserver(() => {
      const scale = Math.min(devicePixelRatio, 1.5);
      canvas.width = Math.round(canvas.clientWidth * scale);
      canvas.height = Math.round(canvas.clientHeight * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      wake();
    });
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    resize.observe(canvas);
    observer.observe(canvas);
    const events = new AbortController();
    const { signal } = events;
    scene.addEventListener("pointermove", interact, { signal });
    scene.addEventListener("pointerdown", interact, { signal });
    scene.addEventListener("pointerleave", () => { pointer = undefined; wake(); }, { signal });
    document.addEventListener("visibilitychange", sync, { signal });
    motion.addEventListener("change", sync, { signal });
    return () => {
      observer.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      events.abort();
    };
  }, []);

  return <canvas ref={ref} className={styles.embers} aria-hidden />;
}
