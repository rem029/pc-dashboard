// One time-series line chart (uPlot). Colours come from the CSS tokens, so it is rebuilt when the theme
// changes. Hovering reports the sample index to the parent (onHover) so it can show that value.
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import { cssVar, useTheme } from './prefs.ts';

type Props = {
  xs: number[];               // unix seconds
  ys: (number | null)[];      // null = no reading (gap)
  color: string;              // CSS variable, e.g. '--sky'
  unit: string;
  max: number | null;         // fixed top of the y axis, null = 1.2 x the highest value
  height: number;
  onHover: (idx: number | null) => void;
};

export function LineChart({ xs, ys, color, unit, max, height, onHover }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const data = useRef<uPlot.AlignedData>([xs, ys]);
  const hover = useRef(onHover);
  data.current = [xs, ys];
  hover.current = onHover;
  const theme = useTheme();

  useEffect(() => {
    const el = box.current!;
    const c = cssVar(color), muted = cssVar('--muted'), grid = cssVar('--card2');
    const axis: uPlot.Axis = { stroke: muted, font: '10px "JetBrains Mono", monospace', grid: { stroke: grid, width: 1 }, ticks: { show: false }, gap: 4 };
    const opts: uPlot.Options = {
      width: el.clientWidth,
      height,
      legend: { show: false },
      cursor: { drag: { x: false, y: false }, points: { size: 8, fill: c, stroke: c } },
      scales: {
        x: { time: true },
        y: { range: (_u, _min, top) => [0, max ?? Math.max(1, top ?? 0) * 1.2] },
      },
      axes: [
        { show: false }, // time: the footer says "1 min ago … now", hovering shows the exact time
        { ...axis, size: 46, values: (_u, vals) => vals.map((v) => `${Math.round(v)}${unit}`) },
      ],
      series: [{}, { stroke: c, width: 2.5, fill: `${c}2e`, points: { show: false } }],
      hooks: { setCursor: [(u) => hover.current(u.cursor.idx ?? null)] },
    };
    plot.current = new uPlot(opts, data.current, el);
    const ro = new ResizeObserver(() => plot.current?.setSize({ width: el.clientWidth, height }));
    ro.observe(el);
    return () => { ro.disconnect(); plot.current?.destroy(); plot.current = null; };
  }, [theme, color, unit, max, height]);

  useEffect(() => { plot.current?.setData([xs, ys]); }, [xs, ys]);

  return <div className="plot" ref={box} onPointerLeave={() => onHover(null)} />;
}
