"use client";

import { useEffect, useRef, useState } from "react";

export interface TrendPoint { label: string; value: number | null; text: string; note?: string }
export interface TrendSeries { name: string; color: string; points: TrendPoint[] }

/** Monthly lines, read right to left like the page. Months without data leave a gap. */
export default function TrendChart({ title, series, min = 0, max, ticks, target, height = 150 }: {
  title: string; series: TrendSeries[]; min?: number; max: number; ticks: number[]; target?: number; height?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, entry.contentRect.width)));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  const labels = series[0].points.map((p) => p.label), last = labels.length - 1;
  const right = 40, left = 22, bottom = height - 26, step = last ? (width - right - left - 14) / last : 0;
  const x = (i: number) => width - right - 14 - i * step;
  const y = (v: number) => 10 + (bottom - 10) * (1 - (v - min) / (max - min));
  const summary = series.map((s) => `${s.name}: ${s.points.map((p) => `${p.label} ${p.text}`).join("، ")}`).join(". ");

  return (
    <div className="satr-chart" ref={box} style={{ height }} onMouseLeave={() => setHover(null)}>
      <svg width={width} height={height} role="img" aria-label={`${title}. ${summary}`}>
        {ticks.map((t) => <g key={t}><line x1={left - 14} x2={width - right} y1={y(t)} y2={y(t)} className="grid" /><text x={width - right + 8} y={y(t) + 4}>{t}</text></g>)}
        {labels.map((label, i) => <text key={label} x={x(i)} y={height - 6} textAnchor="middle">{label}</text>)}
        {target !== undefined && target <= max && target >= min && <line x1={left - 14} x2={width - right} y1={y(target)} y2={y(target)} className="target" />}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={10} y2={bottom} className="cross" />}
        {series.map((s) => <g key={s.name}>
          {s.points.map((p, i) => {
            const next = s.points[i + 1];
            return p.value !== null && next && next.value !== null
              ? <line key={i} x1={x(i)} y1={y(p.value)} x2={x(i + 1)} y2={y(next.value)} stroke={s.color} strokeWidth={2} strokeLinecap="round" /> : null;
          })}
          {s.points.map((p, i) => p.value === null ? null : <circle key={i} cx={x(i)} cy={y(p.value)} r={hover === i ? 6 : 4.5} fill={s.color} stroke="#fff" strokeWidth={2} />)}
        </g>)}
        {labels.map((label, i) => <rect key={label} x={x(i) - (step || width) / 2} width={step || width} y={0} height={height} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />)}
      </svg>
      {hover !== null && (
        <div className="satr-tip" style={x(hover) < width / 2 ? { left: x(hover) + 12 } : { right: width - x(hover) + 12 }}>
          <b>{labels[hover]}</b>
          {series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{series.length > 1 ? `${s.name} ` : ""}{s.points[hover].text}{s.points[hover].note && <small>{s.points[hover].note}</small>}</span>)}
        </div>
      )}
    </div>
  );
}
