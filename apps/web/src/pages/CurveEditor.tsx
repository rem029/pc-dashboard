// Graph profile editor: temperature (x) -> fan % (y) curve on a canvas. Drag points (mouse + touch via
// pointer events), tap to select, + / − to add or remove. Shows the live temperature and the % it gives.
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Point } from '../../../shared/commands.ts';
import { cssVar, useTheme } from '../prefs.ts';

const T_MIN = 20, T_MAX = 110; // x axis, °C
const PAD = { l: 34, r: 10, t: 10, b: 24 };
const MAX_POINTS = 12;

// Same reading as the agent: flat before the first and after the last point.
function interp(pts: Point[], t: number) {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i][0]) {
      const [t0, d0] = pts[i - 1], [t1, d1] = pts[i];
      return d0 + ((d1 - d0) * (t - t0)) / (t1 - t0);
    }
  }
  return pts.at(-1)![1];
}

function geom(cv: HTMLCanvasElement) {
  const w = cv.clientWidth, h = cv.clientHeight;
  return {
    w, h,
    x: (t: number) => PAD.l + ((t - T_MIN) / (T_MAX - T_MIN)) * (w - PAD.l - PAD.r),
    y: (d: number) => PAD.t + (1 - d / 100) * (h - PAD.t - PAD.b),
    t: (px: number) => T_MIN + ((px - PAD.l) / (w - PAD.l - PAD.r)) * (T_MAX - T_MIN),
    d: (py: number) => (1 - (py - PAD.t) / (h - PAD.t - PAD.b)) * 100,
  };
}

export function CurveEditor({ points, onChange, temp }: { points: Point[]; onChange: (p: Point[]) => void; temp: number | null }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [sel, setSel] = useState(-1);
  const dragging = useRef(-1);
  const theme = useTheme();

  function draw() {
    const c = cv.current;
    if (!c) return;
    const g = geom(c), dpr = devicePixelRatio;
    c.width = g.w * dpr; c.height = g.h * dpr;
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    const muted = cssVar('--muted'), accent = cssVar('--sky'), red = cssVar('--red');
    ctx.font = '11px system-ui'; ctx.fillStyle = muted; ctx.strokeStyle = muted; ctx.lineWidth = 1;
    for (let d = 0; d <= 100; d += 20) {
      ctx.beginPath(); ctx.moveTo(PAD.l, g.y(d)); ctx.lineTo(g.w - PAD.r, g.y(d)); ctx.stroke();
      ctx.fillText(`${d}%`, 2, g.y(d) + 4);
    }
    for (let t = 30; t <= T_MAX; t += 10) {
      ctx.beginPath(); ctx.moveTo(g.x(t), PAD.t); ctx.lineTo(g.x(t), g.h - PAD.b); ctx.stroke();
      ctx.fillText(`${t}°`, g.x(t) - 9, g.h - 8);
    }
    ctx.strokeStyle = accent; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(g.x(T_MIN), g.y(points[0][1]));
    for (const [t, d] of points) ctx.lineTo(g.x(t), g.y(d));
    ctx.lineTo(g.x(T_MAX), g.y(points.at(-1)![1]));
    ctx.stroke();
    points.forEach(([t, d], i) => {
      ctx.beginPath(); ctx.arc(g.x(t), g.y(d), i === sel ? 8 : 6, 0, 7);
      ctx.fillStyle = i === sel ? accent : cssVar('--card');
      ctx.fill(); ctx.strokeStyle = accent; ctx.stroke();
    });
    if (temp != null) {
      const tx = Math.min(T_MAX, Math.max(T_MIN, temp));
      const duty = interp(points, temp);
      ctx.strokeStyle = red; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(g.x(tx), PAD.t); ctx.lineTo(g.x(tx), g.h - PAD.b); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = red;
      ctx.beginPath(); ctx.arc(g.x(tx), g.y(duty), 4, 0, 7); ctx.fill();
      ctx.fillText(`${Math.round(temp)}°C → ${Math.round(duty)}%`, Math.min(g.x(tx) + 6, g.w - 90), PAD.t + 12);
    }
  }

  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => draw(), [points, sel, temp, theme]);
  useEffect(() => {
    const ro = new ResizeObserver(() => drawRef.current());
    ro.observe(cv.current!);
    return () => ro.disconnect();
  }, []);

  const pos = (e: PointerEvent) => { const r = cv.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    const g = geom(cv.current!), [px, py] = pos(e);
    const hit = points.findIndex(([t, d]) => Math.hypot(g.x(t) - px, g.y(d) - py) < 18);
    setSel(hit); dragging.current = hit;
    if (hit >= 0) cv.current!.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const i = dragging.current;
    if (i < 0) return;
    const g = geom(cv.current!), [px, py] = pos(e);
    // keep points in order: a point can't pass its neighbours
    const lo = i > 0 ? points[i - 1][0] + 1 : T_MIN;
    const hi = i < points.length - 1 ? points[i + 1][0] - 1 : T_MAX;
    const next = points.map((p) => [...p] as Point);
    next[i] = [Math.round(Math.min(hi, Math.max(lo, g.t(px)))), Math.round(Math.min(100, Math.max(0, g.d(py))))];
    onChange(next);
  };
  const up = () => { dragging.current = -1; };

  const add = () => {
    if (points.length >= MAX_POINTS) return;
    // between the selected point and the next one, else in the widest gap
    let i = sel;
    if (i < 0 || i >= points.length - 1) {
      i = 0;
      for (let j = 1; j < points.length - 1; j++) if (points[j + 1][0] - points[j][0] > points[i + 1][0] - points[i][0]) i = j;
    }
    const a = points[i], b = points[i + 1];
    if (!b || b[0] - a[0] < 2) return;
    const next = [...points];
    next.splice(i + 1, 0, [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)]);
    onChange(next); setSel(i + 1);
  };
  const del = () => {
    if (sel < 0 || points.length <= 2) return;
    onChange(points.filter((_, i) => i !== sel)); setSel(-1);
  };

  const p = points[sel];
  return (
    <>
      <canvas id="curve" ref={cv} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      <div className="row">
        <button type="button" className="small" onClick={add}>+ Point</button>
        <button type="button" className="small" onClick={del}>− Point</button>
        <span className="dim">{p ? `Point ${sel + 1}: ${p[0]}°C → ${p[1]}%` : 'Drag points. Tap a point to select it.'}</span>
      </div>
    </>
  );
}
