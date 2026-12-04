import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Download, MoreVertical, X } from 'lucide-react';
import type {
  CadRfGeometryFeatures,
  ConvergencePoint,
  RadiationPatternPoint,
  SParameterPoint,
  SimulationRunRecord,
  VolumetricSummary,
} from '../../shared/types.ts';

interface TelemetryDrawerProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  convergenceHistory: ConvergencePoint[];
  sParameters: SParameterPoint[];
  iterationsCompleted: number;
  maxIterations: number;
  finalResidual: number;
  isSolving: boolean;
  portImpedanceOhm?: number;
  cadRfFeatures?: CadRfGeometryFeatures | null;
  radiationPattern?: RadiationPatternPoint[];
  radiationMeta?: {
    peakGainDbi?: number;
    beamwidthDeg?: number;
    sidelobeLevelDb?: number;
    steerAngleDeg?: number;
  } | null;
  designChecks?: VolumetricSummary['designChecks'] | null;
  runs?: SimulationRunRecord[];
}

type RfPlotMode = 's11' | 's21' | 'vswr' | 'smith' | 'rad';

export const TelemetryDrawer: React.FC<TelemetryDrawerProps> = ({
  collapsed,
  onToggleCollapse,
  convergenceHistory,
  sParameters,
  iterationsCompleted,
  maxIterations,
  finalResidual,
  isSolving,
  portImpedanceOhm = 50,
  cadRfFeatures,
  radiationPattern = [],
  radiationMeta,
  designChecks,
  runs = [],
}) => {
  const convCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rfMode, setRfMode] = useState<RfPlotMode>('s11');
  const [menuOpen, setMenuOpen] = useState(false);
  const [compareRunId, setCompareRunId] = useState<string>('');
  const [convHover, setConvHover] = useState<{ x: number; pt: ConvergencePoint } | null>(null);
  const [rfHover, setRfHover] = useState<{ x: number; pt: SParameterPoint } | null>(null);
  const [radHover, setRadHover] = useState<{ pt: RadiationPatternPoint } | null>(null);

  const compareRun = useMemo(
    () => runs.find((r) => r.id === compareRunId) || null,
    [runs, compareRunId]
  );

  const exportCsv = () => {
    const lines = ['iteration,residual,continuity,energy,maxTempC,courant'];
    for (const p of convergenceHistory) {
      lines.push(
        `${p.iteration},${p.residual},${p.continuityResidual},${p.energyResidual},${p.maxTempC},${p.courant}`
      );
    }
    lines.push('');
    lines.push('freqGhz,s11Db,s21Db,vswr,realZ,imagZ');
    for (const s of sParameters) {
      lines.push(`${s.freqGhz},${s.s11Db},${s.s21Db},${s.vswr},${s.realZ},${s.imagZ}`);
    }
    if (radiationPattern.length > 0) {
      lines.push('');
      lines.push('angleDeg,ePlaneDbi,hPlaneDbi,arrayFactorDb');
      for (const r of radiationPattern) {
        lines.push(`${r.angleDeg},${r.ePlaneDbi},${r.hPlaneDbi},${r.arrayFactorDb}`);
      }
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MultiPhysicsSimulator_Telemetry_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setMenuOpen(false);
  };

  const exportTouchstone = () => {
    const z0 = Math.max(10, portImpedanceOhm || 50);
    const lines = [
      '! Multi Physics Simulator IEEE Touchstone v1.0 Two-Port S-Parameter Export',
      `! Port Impedance: ${z0} Ohm`,
      `# GHz S DB R ${z0}`,
    ];
    for (const s of sParameters) {
      const rn = s.realZ / z0;
      const xn = s.imagZ / z0;
      const denom = Math.max(1e-6, (rn + 1) * (rn + 1) + xn * xn);
      const gammaR = (rn * rn - 1 + xn * xn) / denom;
      const gammaI = (2 * xn) / denom;
      const ang11 = ((Math.atan2(gammaI, gammaR) * 180) / Math.PI).toFixed(2);
      const ang21 = (((-s.freqGhz * 42) % 360) - 180).toFixed(2);
      lines.push(
        `${s.freqGhz.toFixed(4)} ${s.s11Db.toFixed(2)} ${ang11} ${s.s21Db.toFixed(2)} ${ang21} ${s.s21Db.toFixed(2)} ${ang21} ${s.s11Db.toFixed(2)} ${ang11}`
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MultiPhysicsSimulator_RF_${Date.now()}.s2p`;
    a.click();
    URL.revokeObjectURL(url);
    setMenuOpen(false);
  };

  // Draw Logarithmic Convergence Chart
  useEffect(() => {
    if (collapsed) return;
    const canvas = convCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(240, Math.floor(rect.width));
    const h = Math.max(100, Math.floor(rect.height));
    canvas.width = w * dpr;
    canvas.height = h * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const pad = { top: 10, right: 16, bottom: 26, left: 52 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    const logMin = -5;
    const logMax = 3;
    const xMax = Math.max(800, maxIterations, compareRun?.maxIterations ?? 0);

    ctx.strokeStyle = '#252B34';
    ctx.lineWidth = 1;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#8B949E';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const yTicks = [3, 1, 0, -2, -5];
    const yLabels: Record<number, string> = {
      3: '10³',
      1: '10¹',
      0: '1.1',
      [-2]: '0.01',
      [-5]: '1E-5',
    };

    for (const exp of yTicks) {
      const y = pad.top + ((logMax - exp) / (logMax - logMin)) * plotH;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.fillText(yLabels[exp], pad.left - 6, y);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let xVal = 0; xVal <= xMax; xVal += 100) {
      const x = pad.left + (xVal / xMax) * plotW;
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + plotH);
      ctx.stroke();
      ctx.fillText(String(xVal), x, pad.top + plotH + 5);
    }

    ctx.strokeStyle = '#363E4A';
    ctx.strokeRect(pad.left, pad.top, plotW, plotH);

    ctx.save();
    ctx.translate(12, pad.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#8B949E';
    ctx.font = '10px "IBM Plex Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Logarithmic', 0, 0);
    ctx.restore();

    ctx.fillStyle = '#8B949E';
    ctx.font = '10px "IBM Plex Sans", sans-serif';
    ctx.fillText('Residual (Iter)', pad.left + plotW / 2, h - 11);

    // Optional overlay run curve
    if (compareRun && compareRun.convergenceHistory.length > 0) {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.4;
      compareRun.convergenceHistory.forEach((pt, idx) => {
        const logVal = Math.max(logMin, Math.min(logMax, Math.log10(Math.max(1e-7, pt.residual))));
        const x = pad.left + (pt.iteration / xMax) * plotW;
        const y = pad.top + ((logMax - logVal) / (logMax - logMin)) * plotH;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();
    }

    // Active curve
    if (convergenceHistory.length > 0) {
      ctx.beginPath();
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.75;
      convergenceHistory.forEach((pt, idx) => {
        const logVal = Math.max(logMin, Math.min(logMax, Math.log10(Math.max(1e-7, pt.residual))));
        const x = pad.left + (pt.iteration / xMax) * plotW;
        const y = pad.top + ((logMax - logVal) / (logMax - logMin)) * plotH;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }

    if (convHover) {
      const logVal = Math.max(
        logMin,
        Math.min(logMax, Math.log10(Math.max(1e-7, convHover.pt.residual)))
      );
      const hx = pad.left + (convHover.pt.iteration / xMax) * plotW;
      const hy = pad.top + ((logMax - logVal) / (logMax - logMin)) * plotH;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, pad.top);
      ctx.lineTo(hx, pad.top + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [collapsed, convergenceHistory, maxIterations, convHover, compareRun]);

  // Draw S-Parameter / VSWR / Smith / Radiation Pattern Chart
  useEffect(() => {
    if (collapsed) return;
    const canvas = rfCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(240, Math.floor(rect.width));
    const h = Math.max(100, Math.floor(rect.height));
    canvas.width = w * dpr;
    canvas.height = h * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    if (rfMode === 'smith') {
      const cx = w / 2;
      const cy = h / 2 - 4;
      const rad = Math.min(w, h) * 0.39;

      ctx.strokeStyle = '#363E4A';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.stroke();

      [0.5, 1, 2].forEach((r) => {
        const cr = rad / (1 + r);
        const centerX = cx + (r / (1 + r)) * rad;
        ctx.strokeStyle = '#252B34';
        ctx.beginPath();
        ctx.arc(centerX, cy, cr, 0, Math.PI * 2);
        ctx.stroke();
      });

      ctx.beginPath();
      ctx.moveTo(cx - rad, cy);
      ctx.lineTo(cx + rad, cy);
      ctx.stroke();

      const z0 = Math.max(10, portImpedanceOhm || 50);

      if (compareRun && compareRun.sParameters.length > 0) {
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 1.4;
        compareRun.sParameters.forEach((pt, idx) => {
          const rn = pt.realZ / z0;
          const xn = pt.imagZ / z0;
          const denom = (rn + 1) * (rn + 1) + xn * xn;
          const gammaR = (rn * rn - 1 + xn * xn) / denom;
          const gammaI = (2 * xn) / denom;
          const px = cx + gammaR * rad;
          const py = cy - gammaI * rad;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
        ctx.restore();
      }

      ctx.beginPath();
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.8;
      sParameters.forEach((pt, idx) => {
        const rn = pt.realZ / z0;
        const xn = pt.imagZ / z0;
        const denom = (rn + 1) * (rn + 1) + xn * xn;
        const gammaR = (rn * rn - 1 + xn * xn) / denom;
        const gammaI = (2 * xn) / denom;
        const px = cx + gammaR * rad;
        const py = cy - gammaI * rad;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();

      const fMin = sParameters[0]?.freqGhz ?? 1.0;
      const fMax = sParameters[sParameters.length - 1]?.freqGhz ?? 3.0;
      ctx.fillStyle = '#8B949E';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        `${z0}Ω Normalized Smith Chart (${fMin.toFixed(1)} – ${fMax.toFixed(1)} GHz)`,
        cx,
        h - 8
      );
      return;
    }

    if (rfMode === 'rad') {
      const pad = { top: 10, right: 16, bottom: 26, left: 46 };
      const plotW = w - pad.left - pad.right;
      const plotH = h - pad.top - pad.bottom;

      const peakG = radiationMeta?.peakGainDbi ?? 12;
      const yMax = Math.max(10, Math.ceil((peakG + 3) / 5) * 5);
      const yMin = -35;

      ctx.strokeStyle = '#252B34';
      ctx.lineWidth = 1;
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = '#8B949E';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      const yStep = yMax - yMin > 45 ? 15 : 10;
      for (let yv = yMax; yv >= yMin; yv -= yStep) {
        const y = pad.top + ((yMax - yv) / (yMax - yMin)) * plotH;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.stroke();
        ctx.fillText(String(yv), pad.left - 6, y);
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const ang of [-90, -45, 0, 45, 90]) {
        const x = pad.left + ((ang + 90) / 180) * plotW;
        ctx.beginPath();
        ctx.moveTo(x, pad.top);
        ctx.lineTo(x, pad.top + plotH);
        ctx.stroke();
        ctx.fillText(`${ang}°`, x, pad.top + plotH + 5);
      }

      ctx.strokeStyle = '#363E4A';
      ctx.strokeRect(pad.left, pad.top, plotW, plotH);

      ctx.save();
      ctx.translate(12, pad.top + plotH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = '#8B949E';
      ctx.font = '10px "IBM Plex Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Gain (dBi)', 0, 0);
      ctx.restore();

      ctx.fillStyle = '#8B949E';
      ctx.font = '10px "IBM Plex Sans", sans-serif';
      ctx.fillText('Elevation θ (deg) · Cyan: E-Plane / Green: H-Plane', pad.left + plotW / 2, h - 11);

      if (compareRun?.summary?.radiationPattern?.length) {
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 1.4;
        compareRun.summary.radiationPattern.forEach((pt, idx) => {
          const x = pad.left + ((pt.angleDeg + 90) / 180) * plotW;
          const y = pad.top + ((yMax - Math.max(yMin, pt.ePlaneDbi)) / (yMax - yMin)) * plotH;
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.restore();
      }

      if (radiationPattern.length > 0) {
        // H-plane
        ctx.beginPath();
        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 1.35;
        radiationPattern.forEach((pt, idx) => {
          const x = pad.left + ((pt.angleDeg + 90) / 180) * plotW;
          const y = pad.top + ((yMax - Math.max(yMin, pt.hPlaneDbi)) / (yMax - yMin)) * plotH;
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();

        // E-plane
        ctx.beginPath();
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 1.8;
        radiationPattern.forEach((pt, idx) => {
          const x = pad.left + ((pt.angleDeg + 90) / 180) * plotW;
          const y = pad.top + ((yMax - Math.max(yMin, pt.ePlaneDbi)) / (yMax - yMin)) * plotH;
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }

      if (radHover) {
        const hx = pad.left + ((radHover.pt.angleDeg + 90) / 180) * plotW;
        const hy = pad.top + ((yMax - Math.max(yMin, radHover.pt.ePlaneDbi)) / (yMax - yMin)) * plotH;
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, pad.top);
        ctx.lineTo(hx, pad.top + plotH);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    const pad = { top: 10, right: 16, bottom: 26, left: 46 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    const yMin = rfMode === 'vswr' ? 1 : -40;
    const yMax = rfMode === 'vswr' ? 10 : 0;
    const fMin = sParameters[0]?.freqGhz ?? 1.0;
    const fMax = Math.max(fMin + 0.2, sParameters[sParameters.length - 1]?.freqGhz ?? 3.0);

    ctx.strokeStyle = '#252B34';
    ctx.lineWidth = 1;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#8B949E';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const yTicks = rfMode === 'vswr' ? [1, 3, 5, 7, 10] : [0, -10, -20, -30, -40];
    for (const yv of yTicks) {
      const y = pad.top + ((yMax - yv) / (yMax - yMin)) * plotH;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.fillText(String(yv), pad.left - 6, y);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let k = 0; k <= 4; k++) {
      const fv = fMin + ((fMax - fMin) * k) / 4;
      const x = pad.left + ((fv - fMin) / (fMax - fMin)) * plotW;
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + plotH);
      ctx.stroke();
      ctx.fillText(fv.toFixed(1), x, pad.top + plotH + 5);
    }

    ctx.strokeStyle = '#363E4A';
    ctx.strokeRect(pad.left, pad.top, plotW, plotH);

    // Reference -10 dB return loss or VSWR=2 threshold line
    const refVal = rfMode === 'vswr' ? 2 : rfMode === 's11' ? -10 : null;
    if (refVal !== null) {
      const refY = pad.top + ((yMax - refVal) / (yMax - yMin)) * plotH;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)';
      ctx.beginPath();
      ctx.moveTo(pad.left, refY);
      ctx.lineTo(pad.left + plotW, refY);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(12, pad.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#8B949E';
    ctx.font = '10px "IBM Plex Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      rfMode === 'vswr' ? 'VSWR' : rfMode === 's21' ? 'S21 (dB)' : 'S11 (dB)',
      0,
      0
    );
    ctx.restore();

    ctx.fillStyle = '#8B949E';
    ctx.font = '10px "IBM Plex Sans", sans-serif';
    ctx.fillText('Freq (GHz)', pad.left + plotW / 2, h - 11);

    // Optional scenario compare overlay
    if (compareRun && compareRun.sParameters.length > 0) {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.4;
      compareRun.sParameters.forEach((pt, idx) => {
        const val =
          rfMode === 'vswr'
            ? Math.min(yMax, pt.vswr)
            : rfMode === 's21'
              ? pt.s21Db
              : pt.s11Db;
        const x = pad.left + ((pt.freqGhz - fMin) / (fMax - fMin)) * plotW;
        const y = pad.top + ((yMax - val) / (yMax - yMin)) * plotH;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();
    }

    // Active curve
    ctx.beginPath();
    ctx.strokeStyle = rfMode === 's21' ? '#10B981' : '#38BDF8';
    ctx.lineWidth = 1.75;
    sParameters.forEach((pt, idx) => {
      const val =
        rfMode === 'vswr'
          ? Math.min(yMax, pt.vswr)
          : rfMode === 's21'
            ? pt.s21Db
            : pt.s11Db;
      const x = pad.left + ((pt.freqGhz - fMin) / (fMax - fMin)) * plotW;
      const y = pad.top + ((yMax - val) / (yMax - yMin)) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    if (rfHover) {
      const val =
        rfMode === 'vswr'
          ? Math.min(yMax, rfHover.pt.vswr)
          : rfMode === 's21'
            ? rfHover.pt.s21Db
            : rfHover.pt.s11Db;
      const hx = pad.left + ((rfHover.pt.freqGhz - fMin) / (fMax - fMin)) * plotW;
      const hy = pad.top + ((yMax - val) / (yMax - yMin)) * plotH;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, pad.top);
      ctx.lineTo(hx, pad.top + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [
    collapsed,
    sParameters,
    radiationPattern,
    radiationMeta,
    rfMode,
    rfHover,
    radHover,
    portImpedanceOhm,
    compareRun,
  ]);

  const handleConvHover = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!convCanvasRef.current || convergenceHistory.length === 0) return;
    const rect = convCanvasRef.current.getBoundingClientRect();
    const xMax = Math.max(800, maxIterations);
    const padLeft = 52;
    const plotW = rect.width - padLeft - 16;
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left - padLeft) / plotW));
    const targetIter = relX * xMax;
    let nearest = convergenceHistory[0];
    let bestDist = Infinity;
    for (const pt of convergenceHistory) {
      const d = Math.abs(pt.iteration - targetIter);
      if (d < bestDist) {
        bestDist = d;
        nearest = pt;
      }
    }
    setConvHover({ x: e.clientX - rect.left, pt: nearest });
  };

  const handleRfHover = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!rfCanvasRef.current || rfMode === 'smith') return;
    const rect = rfCanvasRef.current.getBoundingClientRect();
    const padLeft = 46;
    const plotW = rect.width - padLeft - 16;
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left - padLeft) / plotW));

    if (rfMode === 'rad') {
      if (radiationPattern.length === 0) return;
      const targetAngle = -90 + relX * 180;
      let nearest = radiationPattern[0];
      let bestDist = Infinity;
      for (const pt of radiationPattern) {
        const d = Math.abs(pt.angleDeg - targetAngle);
        if (d < bestDist) {
          bestDist = d;
          nearest = pt;
        }
      }
      setRadHover({ pt: nearest });
      setRfHover(null);
      return;
    }

    if (sParameters.length === 0) return;
    const fMin = sParameters[0]?.freqGhz ?? 1.0;
    const fMax = sParameters[sParameters.length - 1]?.freqGhz ?? 3.0;
    const freq = fMin + relX * (fMax - fMin);
    let nearest = sParameters[0];
    let bestDist = Infinity;
    for (const pt of sParameters) {
      const d = Math.abs(pt.freqGhz - freq);
      if (d < bestDist) {
        bestDist = d;
        nearest = pt;
      }
    }
    setRfHover({ x: e.clientX - rect.left, pt: nearest });
    setRadHover(null);
  };

  return (
    <div
      className={`bg-[#161B22] border-t border-[#2D333B] flex flex-col shrink-0 transition-[height] duration-150 ${
        collapsed ? 'h-8' : 'h-[228px]'
      }`}
    >
      {/* Drawer Header */}
      <div className="h-8 px-2 border-b border-[#2D333B] flex items-center justify-between bg-[#161B22] gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 px-2.5 py-1 bg-[#1F242D] border-t-2 border-t-[#0EA5E9] border-x border-[#2D333B] text-[11px] font-medium tracking-wide uppercase text-[#E6EDF3] shrink-0">
            <span>Telemetry Drawer</span>
            <button
              type="button"
              onClick={onToggleCollapse}
              className="text-[#8B949E] hover:text-white"
              title={collapsed ? 'Expand Telemetry Drawer' : 'Collapse Telemetry Drawer'}
            >
              {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <X className="w-3 h-3" />}
            </button>
          </div>
          {isSolving && (
            <span className="text-[11px] font-mono-tabular text-[#10B981] shrink-0">
              Solving… {iterationsCompleted}/{maxIterations}
            </span>
          )}
          {designChecks && !isSolving && (
            <div className="hidden lg:flex items-center gap-2 text-[10.5px] font-mono-tabular text-[#8B949E] truncate">
              <span className={designChecks.s11Pass ? 'text-[#10B981]' : 'text-[#F87171]'}>
                S11 {designChecks.s11Pass ? 'PASS' : 'FAIL'}
              </span>
              <span aria-hidden="true">·</span>
              <span className={designChecks.vswrPass ? 'text-[#10B981]' : 'text-[#F87171]'}>
                VSWR {designChecks.vswrPass ? 'PASS' : 'FAIL'}
              </span>
              <span aria-hidden="true">·</span>
              <span className={designChecks.thermalPass ? 'text-[#10B981]' : 'text-[#F87171]'}>
                Thermal {designChecks.thermalPass ? 'PASS' : `>${designChecks.maxTempLimitC}°C`}
              </span>
            </div>
          )}
        </div>

        <div className="relative flex items-center gap-2 shrink-0">
          {runs.length > 1 && (
            <select
              aria-label="Compare Simulation Run"
              value={compareRunId}
              onChange={(e) => setCompareRunId(e.target.value)}
              className="h-6 px-1.5 bg-[#0D1117] border border-[#2D333B] rounded text-[10px] font-mono-tabular text-[#C9D1D9] focus:outline-none focus:border-[#F59E0B] max-w-[155px]"
              title="Overlay a previous run in dashed amber for comparison"
            >
              <option value="">Compare: Off</option>
              {runs.slice(0, 8).map((r) => (
                <option key={r.id} value={r.id}>
                  vs {r.scenarioName.slice(0, 22)} ({r.summary.minS11Db}dB)
                </option>
              ))}
            </select>
          )}

          <div className="flex items-center bg-[#0D1117] border border-[#2D333B] rounded p-0.5 text-[10px]">
            {(['s11', 's21', 'vswr', 'smith', 'rad'] as RfPlotMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setRfMode(mode)}
                className={`px-1.5 py-0.5 rounded uppercase transition-colors ${
                  rfMode === mode
                    ? 'bg-[#0EA5E9]/20 text-[#38BDF8] font-medium'
                    : 'text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleCollapse}
            className="p-1 text-[#8B949E] hover:text-[#E6EDF3]"
            title={collapsed ? 'Expand Drawer' : 'Collapse Drawer'}
          >
            {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            className="p-1 text-[#8B949E] hover:text-[#E6EDF3]"
            title="Export Telemetry & Touchstone"
          >
            <MoreVertical className="w-3.5 h-3.5" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-7 z-30 w-48 bg-[#1F242D] border border-[#2D333B] rounded shadow-lg py-1 text-xs">
              <button
                type="button"
                onClick={exportCsv}
                className="w-full px-3 py-1.5 text-left text-[#E6EDF3] hover:bg-[#2D333B] flex items-center gap-2"
              >
                <Download className="w-3.5 h-3.5 text-[#38BDF8]" />
                Export CSV Telemetry
              </button>
              <button
                type="button"
                onClick={exportTouchstone}
                className="w-full px-3 py-1.5 text-left text-[#E6EDF3] hover:bg-[#2D333B] flex items-center gap-2"
              >
                <Download className="w-3.5 h-3.5 text-[#10B981]" />
                Export Touchstone (.s2p)
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Dual Charts Body */}
      {!collapsed && (
        <div className="flex-1 grid grid-cols-2 divide-x divide-[#2D333B] min-h-0">
          {/* Left Chart: Logarithmic Convergence */}
          <div className="flex flex-col p-2 min-h-0 relative">
            <div className="flex items-center justify-between px-2 mb-1">
              <span className="text-[12px] font-medium text-[#E6EDF3]">
                Logarithmic Convergence
              </span>
              <span className="text-[11px] font-mono-tabular text-[#C9D1D9]">
                Iter: {iterationsCompleted}/{maxIterations} | Residual:{' '}
                {finalResidual.toExponential(1)}
              </span>
            </div>
            <div className="flex-1 min-h-0 relative">
              <canvas
                ref={convCanvasRef}
                onMouseMove={handleConvHover}
                onMouseLeave={() => setConvHover(null)}
                className="w-full h-full block"
              />
              {convergenceHistory.length === 0 && !isSolving && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <span className="text-[11px] font-mono-tabular text-[#8B949E]">
                    Pending solve — click Run Solver
                  </span>
                </div>
              )}
              {convHover && (
                <div className="absolute top-1 left-14 pointer-events-none bg-[#0D1117]/95 border border-[#2D333B] rounded px-2 py-0.5 text-[10px] font-mono-tabular text-[#E6EDF3]">
                  Iter {convHover.pt.iteration} · Res {convHover.pt.residual.toExponential(2)} · Tmax{' '}
                  {convHover.pt.maxTempC}°C
                </div>
              )}
            </div>
          </div>

          {/* Right Chart: S-Parameter / VSWR / Smith / Radiation Pattern */}
          <div className="flex flex-col p-2 min-h-0 relative">
            <div className="flex items-center justify-between gap-2 px-2 mb-1">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[12px] font-medium text-[#E6EDF3] shrink-0">
                  {rfMode === 'rad'
                    ? 'Far-Field Radiation Pattern'
                    : rfMode === 'smith'
                      ? 'Impedance Smith Chart'
                      : rfMode === 'vswr'
                        ? 'Voltage Standing Wave Ratio (VSWR)'
                        : rfMode === 's21'
                          ? 'Transmission S-Parameter (S21) RF'
                          : 'S-Parameter (S11) RF'}
                </span>
                {rfMode === 'rad' && radiationMeta?.peakGainDbi !== undefined ? (
                  <span className="text-[10.5px] font-mono-tabular text-[#8B949E] truncate">
                    Peak {radiationMeta.peakGainDbi} dBi · HPBW {radiationMeta.beamwidthDeg}° · SLL{' '}
                    {radiationMeta.sidelobeLevelDb} dB
                    {radiationMeta.steerAngleDeg ? ` · Steer ${radiationMeta.steerAngleDeg}°` : ''}
                  </span>
                ) : (
                  cadRfFeatures?.isCustomCad && (
                    <span
                      className="text-[10.5px] font-mono-tabular text-[#8B949E] truncate"
                      title={`CAD Cavity: ${cadRfFeatures.elementCount} element(s), L=${cadRfFeatures.patchLengthMm}mm, W=${cadRfFeatures.patchWidthMm}mm, h=${cadRfFeatures.substrateThicknessMm}mm, fr=${cadRfFeatures.derivedResFreqGhz}GHz`}
                    >
                      {cadRfFeatures.elementCount}-El · {cadRfFeatures.patchLengthMm}×
                      {cadRfFeatures.patchWidthMm}mm · h={cadRfFeatures.substrateThicknessMm}mm · fr=
                      {cadRfFeatures.derivedResFreqGhz}GHz
                    </span>
                  )
                )}
              </div>
              {rfMode === 'rad' && radHover ? (
                <span className="text-[11px] font-mono-tabular text-[#38BDF8] shrink-0">
                  {radHover.pt.angleDeg}° · E {radHover.pt.ePlaneDbi} dBi · H {radHover.pt.hPlaneDbi} dBi
                </span>
              ) : (
                rfHover && (
                  <span className="text-[11px] font-mono-tabular text-[#38BDF8] shrink-0">
                    {rfHover.pt.freqGhz.toFixed(2)} GHz ·{' '}
                    {rfMode === 'vswr'
                      ? `VSWR ${rfHover.pt.vswr}`
                      : rfMode === 's21'
                        ? `${rfHover.pt.s21Db} dB`
                        : `${rfHover.pt.s11Db} dB`}
                  </span>
                )
              )}
            </div>
            <div className="flex-1 min-h-0 relative">
              <canvas
                ref={rfCanvasRef}
                onMouseMove={handleRfHover}
                onMouseLeave={() => {
                  setRfHover(null);
                  setRadHover(null);
                }}
                className="w-full h-full block"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
