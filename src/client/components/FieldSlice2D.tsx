import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  BoundaryConditions,
  CadPartNode,
  SimulationRunRecord,
  VisualizationSettings,
} from '../../shared/types.ts';
import { computeRfDbAt, computeThermalTempAt } from '../engine/cadBuilder.ts';
import { sampleJetColor } from '../engine/colormap.ts';

interface FieldSlice2DProps {
  parts?: CadPartNode[];
  boundaryConditions: BoundaryConditions;
  visualization: VisualizationSettings;
  latestRun?: SimulationRunRecord;
}

type SliceQuantity = 'temperature' | 'velocity' | 'rf_field';
type SlicePlane = 'xz' | 'xy' | 'yz';

export const FieldSlice2D: React.FC<FieldSlice2DProps> = ({
  parts = [],
  boundaryConditions,
  visualization,
  latestRun,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [quantity, setQuantity] = useState<SliceQuantity>('temperature');
  const [plane, setPlane] = useState<SlicePlane>('xz');
  const [planeOffsetFrac, setPlaneOffsetFrac] = useState<number>(0.35);
  const [readout, setReadout] = useState<{ coordLabel: string; value: string } | null>(null);

  const isCustomCad = Boolean(
    parts.length > 0 &&
      !parts.every((p) => ['Enclosure', 'PCB_Main', 'Heatsink_Al', 'Fan_Inlet'].includes(p.name))
  );

  // Compute exact 3D bounding box from solved run or active CAD parts
  const bounds = useMemo(() => {
    if (latestRun?.summary?.domainBounds) {
      return latestRun.summary.domainBounds;
    }
    if (isCustomCad && parts.length > 0) {
      const min: [number, number, number] = [Infinity, Infinity, Infinity];
      const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
      for (const p of parts) {
        if (!p.visible) continue;
        for (let k = 0; k < 3; k++) {
          if (p.boundingBox.min[k] < min[k]) min[k] = p.boundingBox.min[k];
          if (p.boundingBox.max[k] > max[k]) max[k] = p.boundingBox.max[k];
        }
      }
      if (Number.isFinite(min[0])) return { min, max };
    }
    return {
      min: [-110, -24, -100] as [number, number, number],
      max: [110, 24, 100] as [number, number, number],
    };
  }, [latestRun, isCustomCad, parts]);

  const spanX = Math.max(1, bounds.max[0] - bounds.min[0]);
  const spanY = Math.max(1, bounds.max[1] - bounds.min[1]);
  const spanZ = Math.max(1, bounds.max[2] - bounds.min[2]);

  const sliceAxisInfo = useMemo(() => {
    if (plane === 'xz') {
      const yVal = bounds.min[1] + planeOffsetFrac * spanY;
      return {
        label: `XZ Top Slice (Y = ${yVal.toFixed(1)} mm)`,
        uLabel: 'X',
        vLabel: 'Z',
        uMin: bounds.min[0],
        uSpan: spanX,
        vMin: bounds.min[2],
        vSpan: spanZ,
        sliceCoordMm: yVal,
      };
    }
    if (plane === 'xy') {
      const zVal = bounds.min[2] + planeOffsetFrac * spanZ;
      return {
        label: `XY Front Slice (Z = ${zVal.toFixed(1)} mm)`,
        uLabel: 'X',
        vLabel: 'Y',
        uMin: bounds.min[0],
        uSpan: spanX,
        vMin: bounds.min[1],
        vSpan: spanY,
        sliceCoordMm: zVal,
      };
    }
    const xVal = bounds.min[0] + planeOffsetFrac * spanX;
    return {
      label: `YZ Side Slice (X = ${xVal.toFixed(1)} mm)`,
      uLabel: 'Z',
      vLabel: 'Y',
      uMin: bounds.min[2],
      uSpan: spanZ,
      vMin: bounds.min[1],
      vSpan: spanY,
      sliceCoordMm: xVal,
    };
  }, [plane, planeOffsetFrac, bounds, spanX, spanY, spanZ]);

  const evaluateAt = (uFrac: number, vFrac: number): { val: number; norm: number } => {
    const uMm = sliceAxisInfo.uMin + uFrac * sliceAxisInfo.uSpan;
    const vMm = sliceAxisInfo.vMin + vFrac * sliceAxisInfo.vSpan;
    const wx = plane === 'yz' ? sliceAxisInfo.sliceCoordMm : uMm;
    const wy = plane === 'xz' ? sliceAxisInfo.sliceCoordMm : vMm;
    const wz = plane === 'xz' ? vMm : plane === 'xy' ? sliceAxisInfo.sliceCoordMm : uMm;

    const hasRunSlice =
      plane === 'xz' &&
      latestRun?.summary?.tempFieldSliceXY &&
      latestRun.summary.tempFieldSliceXY.length > 0 &&
      latestRun.summary.gridDims;

    if (quantity === 'temperature') {
      let t = boundaryConditions.inletTempC;
      if (hasRunSlice) {
        const [gx, , gz] = latestRun!.summary.gridDims;
        const ix = Math.min(gx - 1, Math.max(0, Math.floor(uFrac * gx)));
        const iz = Math.min(gz - 1, Math.max(0, Math.floor(vFrac * gz)));
        const sVal = latestRun!.summary.tempFieldSliceXY[iz * gx + ix];
        if (Number.isFinite(sVal)) t = sVal;
      } else if (isCustomCad) {
        const powered = parts.filter(
          (p) => p.visible && ((p.powerWatts ?? 0) > 0 || p.role === 'heat_source' || p.role === 'rf_antenna')
        );
        let boost = 0;
        for (const hp of powered) {
          const cx = (hp.boundingBox.min[0] + hp.boundingBox.max[0]) * 0.5;
          const cy = (hp.boundingBox.min[1] + hp.boundingBox.max[1]) * 0.5;
          const cz = (hp.boundingBox.min[2] + hp.boundingBox.max[2]) * 0.5;
          const rx = Math.max(4, (hp.boundingBox.max[0] - hp.boundingBox.min[0]) * 1.1);
          const rz = Math.max(4, (hp.boundingBox.max[2] - hp.boundingBox.min[2]) * 1.1);
          const d2 = ((wx - cx) / rx) ** 2 + ((wz - cz) / rz) ** 2 + ((wy - cy) / Math.max(3, spanY * 0.4)) ** 2;
          const pScale = (hp.powerWatts && hp.powerWatts > 0 ? hp.powerWatts : boundaryConditions.heatDissipationW) / 15;
          boost = Math.max(boost, Math.exp(-d2) * 38 * pScale);
        }
        t = boundaryConditions.inletTempC + boost;
      } else {
        t = computeThermalTempAt(wx, wy, wz, boundaryConditions);
      }
      const norm =
        (t - visualization.tempMinC) / Math.max(1, visualization.tempMaxC - visualization.tempMinC);
      return { val: t, norm };
    }

    if (quantity === 'rf_field') {
      let db = -30;
      if (hasRunSlice && latestRun!.summary.rfFieldSliceXY.length > 0) {
        const [gx, , gz] = latestRun!.summary.gridDims;
        const ix = Math.min(gx - 1, Math.max(0, Math.floor(uFrac * gx)));
        const iz = Math.min(gz - 1, Math.max(0, Math.floor(vFrac * gz)));
        const sVal = latestRun!.summary.rfFieldSliceXY[iz * gx + ix];
        if (Number.isFinite(sVal)) db = sVal;
      } else if (isCustomCad) {
        const rfParts = parts.filter((p) => p.visible && p.role === 'rf_antenna');
        let maxE = 0;
        for (const rp of rfParts) {
          const cx = (rp.boundingBox.min[0] + rp.boundingBox.max[0]) * 0.5;
          const cy = (rp.boundingBox.min[1] + rp.boundingBox.max[1]) * 0.5;
          const cz = (rp.boundingBox.min[2] + rp.boundingBox.max[2]) * 0.5;
          const rx = Math.max(3, (rp.boundingBox.max[0] - rp.boundingBox.min[0]) * 0.85);
          const rz = Math.max(3, (rp.boundingBox.max[2] - rp.boundingBox.min[2]) * 0.85);
          const d2 = ((wx - cx) / rx) ** 2 + ((wz - cz) / rz) ** 2 + ((wy - cy) / Math.max(2, spanY * 0.45)) ** 2;
          maxE = Math.max(maxE, Math.exp(-d2));
        }
        db = -30 + 30 * maxE;
      } else {
        db = computeRfDbAt(wx, wz, boundaryConditions);
      }
      const norm = (db - visualization.rfMinDb) / Math.max(1, visualization.rfMaxDb - visualization.rfMinDb);
      return { val: db, norm };
    }

    // Velocity magnitude (m/s)
    let vel = (boundaryConditions.airflowCfm / 12.5) * 2.4;
    if (hasRunSlice && latestRun!.summary.velocitySliceXY.length > 0) {
      const [gx, , gz] = latestRun!.summary.gridDims;
      const ix = Math.min(gx - 1, Math.max(0, Math.floor(uFrac * gx)));
      const iz = Math.min(gz - 1, Math.max(0, Math.floor(vFrac * gz)));
      const sVal = latestRun!.summary.velocitySliceXY[iz * gx + ix];
      if (Number.isFinite(sVal)) vel = sVal;
    } else {
      vel =
        (boundaryConditions.airflowCfm / 12.5) *
        4.1 *
        Math.exp(-Math.hypot((wx - (bounds.min[0] + bounds.max[0]) * 0.5) * 0.5, 0) / Math.max(20, spanX * 0.4));
    }
    return { val: vel, norm: Math.min(1, vel / 5.0) };
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const nx = 176;
    const nv = 156;
    canvas.width = nx;
    canvas.height = nv;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = ctx.createImageData(nx, nv);
    const data = img.data;

    for (let iv = 0; iv < nv; iv++) {
      const vFrac = plane === 'xz' ? iv / (nv - 1) : 1 - iv / (nv - 1);
      for (let iu = 0; iu < nx; iu++) {
        const uFrac = iu / (nx - 1);
        const { norm } = evaluateAt(uFrac, vFrac);
        const c = sampleJetColor(norm);
        const p = (iv * nx + iu) * 4;
        data[p] = Math.round(c.r * 255);
        data[p + 1] = Math.round(c.g * 255);
        data[p + 2] = Math.round(c.b * 255);
        data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Overlay crisp CAD part wireframe footprints projected onto active slice plane
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 0.8;
    for (const part of parts) {
      if (!part.visible) continue;
      let puMin: number;
      let puMax: number;
      let pvMin: number;
      let pvMax: number;
      if (plane === 'xz') {
        puMin = part.boundingBox.min[0];
        puMax = part.boundingBox.max[0];
        pvMin = part.boundingBox.min[2];
        pvMax = part.boundingBox.max[2];
      } else if (plane === 'xy') {
        puMin = part.boundingBox.min[0];
        puMax = part.boundingBox.max[0];
        pvMin = part.boundingBox.min[1];
        pvMax = part.boundingBox.max[1];
      } else {
        puMin = part.boundingBox.min[2];
        puMax = part.boundingBox.max[2];
        pvMin = part.boundingBox.min[1];
        pvMax = part.boundingBox.max[1];
      }
      const x1 = ((puMin - sliceAxisInfo.uMin) / sliceAxisInfo.uSpan) * nx;
      const x2 = ((puMax - sliceAxisInfo.uMin) / sliceAxisInfo.uSpan) * nx;
      const y1Raw = ((pvMin - sliceAxisInfo.vMin) / sliceAxisInfo.vSpan) * nv;
      const y2Raw = ((pvMax - sliceAxisInfo.vMin) / sliceAxisInfo.vSpan) * nv;
      const y1 = plane === 'xz' ? y1Raw : nv - y2Raw;
      const y2 = plane === 'xz' ? y2Raw : nv - y1Raw;
      ctx.strokeRect(x1, y1, Math.max(1, x2 - x1), Math.max(1, y2 - y1));
    }
  });

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const uFrac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const vRaw = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const vFrac = plane === 'xz' ? vRaw : 1 - vRaw;

    const uMm = sliceAxisInfo.uMin + uFrac * sliceAxisInfo.uSpan;
    const vMm = sliceAxisInfo.vMin + vFrac * sliceAxisInfo.vSpan;
    const { val } = evaluateAt(uFrac, vFrac);
    const unit = quantity === 'temperature' ? '°C' : quantity === 'rf_field' ? 'dB' : 'm/s';

    setReadout({
      coordLabel: `${sliceAxisInfo.uLabel}=${uMm.toFixed(1)}, ${sliceAxisInfo.vLabel}=${vMm.toFixed(1)} mm`,
      value: `${val.toFixed(quantity === 'velocity' ? 2 : 1)} ${unit}`,
    });
  };

  const aspectRatio = Math.max(
    0.45,
    Math.min(3.2, sliceAxisInfo.uSpan / Math.max(1, sliceAxisInfo.vSpan))
  );

  return (
    <div className="w-full h-full flex flex-col viewport-radial-bg p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-[#E6EDF3] font-mono-tabular">
            {sliceAxisInfo.label}
          </span>

          <div className="flex items-center bg-[#161B22] border border-[#2D333B] rounded p-0.5 text-[11px]">
            {(
              [
                ['temperature', 'Temp (°C)'],
                ['velocity', 'Velocity (m/s)'],
                ['rf_field', 'RF E-Field (dB)'],
              ] as Array<[SliceQuantity, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setQuantity(id)}
                className={`px-2 py-0.5 rounded transition-colors ${
                  quantity === id
                    ? 'bg-[#0EA5E9]/20 text-[#38BDF8] font-medium'
                    : 'text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center bg-[#161B22] border border-[#2D333B] rounded p-0.5 text-[11px]">
            {(
              [
                ['xz', 'XZ'],
                ['xy', 'XY'],
                ['yz', 'YZ'],
              ] as Array<[SlicePlane, string]>
            ).map(([p, label]) => (
              <button
                key={p}
                type="button"
                onClick={() => setPlane(p)}
                className={`px-2 py-0.5 rounded transition-colors ${
                  plane === p
                    ? 'bg-[#0EA5E9]/20 text-[#38BDF8] font-medium'
                    : 'text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-[#8B949E]">
            <span>Offset</span>
            <input
              type="range"
              min={0.05}
              max={0.95}
              step={0.05}
              value={planeOffsetFrac}
              onChange={(e) => setPlaneOffsetFrac(parseFloat(e.target.value))}
              className="w-20 accent-[#0EA5E9] cursor-pointer"
            />
          </div>
        </div>

        {readout && (
          <div className="text-xs font-mono-tabular text-[#E6EDF3] bg-[#161B22] border border-[#2D333B] rounded px-2.5 py-1">
            {readout.coordLabel} · <span className="text-[#38BDF8]">{readout.value}</span>
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 flex items-center justify-center">
        <div
          className="relative w-full max-w-[780px] max-h-[380px] border border-[#2D333B] rounded overflow-hidden shadow-inner"
          style={{ aspectRatio: String(aspectRatio) }}
        >
          <canvas
            ref={canvasRef}
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setReadout(null)}
            className="w-full h-full object-fill cursor-crosshair"
            style={{ imageRendering: 'auto' }}
          />
        </div>
      </div>
    </div>
  );
};
