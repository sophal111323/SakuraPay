'use client';

import { motion, useReducedMotion } from 'framer-motion';
import * as React from 'react';
import { cn } from '../lib/cn';

export interface VolumePoint {
  readonly label: string;
  readonly amount: number;
  readonly formattedValue?: string;
}

export interface PaymentVolumeChartProps {
  readonly data: readonly VolumePoint[];
  readonly currencySymbol?: string;
  readonly height?: number;
  readonly className?: string;
}

export function PaymentVolumeChart({
  data,
  currencySymbol = '$',
  height = 220,
  className,
}: PaymentVolumeChartProps): React.ReactElement {
  const prefersReducedMotion = useReducedMotion();
  const [hoveredIdx, setHoveredIdx] = React.useState<number | null>(null);
  const gradientId = React.useId();

  const width = 640;
  const padX = 28;
  const padTop = 20;
  const padBottom = 32;
  const chartW = width - padX * 2;
  const chartH = height - padTop - padBottom;

  const safeData = data.length > 0 ? data : [{ label: 'N/A', amount: 0 }];
  const maxVal = Math.max(...safeData.map((d) => d.amount), 1);

  const coords = safeData.map((point, index) => {
    const x =
      safeData.length === 1
        ? padX + chartW / 2
        : padX + (index / (safeData.length - 1)) * chartW;
    const y = padTop + chartH - (point.amount / maxVal) * chartH;
    return { x, y, point };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');

  const firstCoord = coords[0]!;
  const lastCoord = coords[coords.length - 1]!;
  const areaPath = `${linePath} L ${lastCoord.x.toFixed(1)} ${(padTop + chartH).toFixed(1)} L ${firstCoord.x.toFixed(1)} ${(padTop + chartH).toFixed(1)} Z`;

  const activePoint = hoveredIdx !== null ? coords[hoveredIdx] : null;

  return (
    <div className={cn('relative w-full select-none', className)}>
      {activePoint && (
        <div className="pointer-events-none absolute right-2 top-0 z-10 rounded-xl border border-sakura-primary/15 bg-white/95 px-3 py-1.5 text-xs shadow-soft backdrop-blur-md">
          <span className="font-medium text-sakura-muted">
            {activePoint.point.label}:{' '}
          </span>
          <span className="font-semibold text-sakura-deep">
            {activePoint.point.formattedValue ??
              `${currencySymbol}${activePoint.point.amount.toLocaleString()}`}
          </span>
        </div>
      )}

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full overflow-visible"
        role="img"
        aria-label="Payment volume trend chart"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.26" />
            <stop offset="100%" stopColor="#EDE9FE" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {[0, 0.5, 1].map((ratio) => {
          const y = padTop + chartH * ratio;
          return (
            <line
              key={ratio}
              x1={padX}
              x2={width - padX}
              y1={y}
              y2={y}
              stroke="#7C3AED"
              strokeOpacity="0.08"
              strokeDasharray="4 4"
            />
          );
        })}

        <path d={areaPath} fill={`url(#${gradientId})`} />

        <motion.path
          d={linePath}
          fill="none"
          stroke="#7C3AED"
          strokeWidth="2.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={prefersReducedMotion ? false : { pathLength: 0 }}
          animate={prefersReducedMotion ? undefined : { pathLength: 1 }}
          transition={{ duration: 0.7, ease: 'easeOut' }}
        />

        {coords.map((c, idx) => (
          <g
            key={c.point.label}
            onMouseEnter={() => setHoveredIdx(idx)}
            onMouseLeave={() => setHoveredIdx(null)}
            className="cursor-pointer"
          >
            <circle
              cx={c.x}
              cy={c.y}
              r={hoveredIdx === idx ? 5.5 : 3.5}
              fill="#FFFFFF"
              stroke="#7C3AED"
              strokeWidth="2.25"
            />
            <text
              x={c.x}
              y={height - 8}
              textAnchor="middle"
              className="fill-sakura-muted text-[11px]"
            >
              {c.point.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export interface SuccessTrendBar {
  readonly label: string;
  readonly paid: number;
  readonly pendingOrFailed: number;
}

export function PaymentSuccessTrendChart({
  data,
  className,
}: {
  readonly data: readonly SuccessTrendBar[];
  readonly className?: string;
}): React.ReactElement {
  const prefersReducedMotion = useReducedMotion();
  const maxTotal = Math.max(
    ...data.map((d) => d.paid + d.pendingOrFailed),
    1,
  );

  return (
    <div
      className={cn('flex h-48 items-end justify-between gap-3 pt-4', className)}
      role="img"
      aria-label="Payment success vs pending trend chart"
    >
      {data.map((bar) => {
        const paidPct = Math.round((bar.paid / maxTotal) * 100);
        const otherPct = Math.round((bar.pendingOrFailed / maxTotal) * 100);

        return (
          <div
            key={bar.label}
            className="flex h-full flex-1 flex-col items-center justify-end gap-2"
          >
            <div className="flex h-full w-full max-w-[32px] flex-col justify-end gap-1 rounded-xl bg-sakura-soft/70 p-1">
              {otherPct > 0 && (
                <div
                  style={{ height: `${Math.max(otherPct, 6)}%` }}
                  className="w-full rounded-md bg-sakura-lavender"
                  title={`${bar.label}: ${bar.pendingOrFailed} pending/other`}
                />
              )}
              <motion.div
                initial={prefersReducedMotion ? false : { height: 0 }}
                animate={
                  prefersReducedMotion
                    ? undefined
                    : { height: `${Math.max(paidPct, 8)}%` }
                }
                style={
                  prefersReducedMotion
                    ? { height: `${Math.max(paidPct, 8)}%` }
                    : undefined
                }
                transition={{ duration: 0.45, ease: 'easeOut' }}
                className="w-full rounded-md bg-sakura-pill"
                title={`${bar.label}: ${bar.paid} verified paid`}
              />
            </div>
            <span className="text-[11px] font-medium text-sakura-muted">
              {bar.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}
