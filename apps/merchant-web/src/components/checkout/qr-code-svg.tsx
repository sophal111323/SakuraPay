'use client';

import * as QRCode from 'qrcode';
import * as React from 'react';

export interface QrCodeSvgProps {
  readonly previewOnly?: boolean;
  readonly payload: string;
  readonly size?: number;
  readonly label?: string;
}

export function QrCodeSvg({
  payload,
  size = 216,
  previewOnly = false,
  label = previewOnly ? 'ABA KHQR preview for inspection' : 'Scan payment QR code with ABA Mobile or a KHQR banking app',
}: QrCodeSvgProps): React.ReactElement {
  const qr = React.useMemo(
    () => QRCode.create(payload, { errorCorrectionLevel: 'M' }),
    [payload],
  );

  const moduleCount = qr.modules.size;
  const quietZone = 3;
  const viewBoxSize = moduleCount + quietZone * 2;
  const data = qr.modules.data;

  const darkCells: Array<{ x: number; y: number }> = [];
  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (data[row * moduleCount + col]) {
        darkCells.push({ x: col + quietZone, y: row + quietZone });
      }
    }
  }

  return (
    <div className="inline-flex flex-col items-center rounded-3xl border border-sakura-primary/15 bg-white p-4 shadow-soft">
      <div className="mb-2.5 flex w-full items-center justify-between rounded-xl bg-sakura-pill px-3 py-1.5 text-white">
        <span className="text-[11px] font-bold tracking-wider uppercase">
          KHQR · SakuraPay
        </span>
        <span className="text-[10px] font-medium opacity-90">{previewOnly ? 'Preview' : 'Scan to Pay'}</span>
      </div>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
        shapeRendering="crispEdges"
        role="img"
        aria-label={label}
        className="h-auto max-w-full rounded-xl"
      >
        <rect
          x={0}
          y={0}
          width={viewBoxSize}
          height={viewBoxSize}
          fill="#FFFFFF"
        />
        {darkCells.map((cell) => (
          <rect
            key={`${cell.x}-${cell.y}`}
            x={cell.x}
            y={cell.y}
            width={1}
            height={1}
            fill="#211B35"
          />
        ))}
      </svg>
    </div>
  );
}
