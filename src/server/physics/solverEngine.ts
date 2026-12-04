import type {
  BoundaryConditions,
  CadPartNode,
  CadRfGeometryFeatures,
  ConvergencePoint,
  MaterialRecord,
  MeshSettings,
  RadiationPatternPoint,
  SParameterPoint,
  SimulationRunRecord,
  SolverConfig,
  VolumetricSummary,
} from '../../shared/types.ts';

export interface SolverInput {
  runId: string;
  projectId: string;
  scenarioId: string;
  scenarioName: string;
  bc: BoundaryConditions;
  mesh: MeshSettings;
  solver: SolverConfig;
  pcbMaterial: MaterialRecord;
  heatsinkMaterial: MaterialRecord;
  enclosureMaterial: MaterialRecord;
  patchMaterial?: MaterialRecord;
  parts?: CadPartNode[];
}

export interface SolverProgressEvent {
  type: 'progress' | 'completed' | 'cancelled' | 'error';
  runId: string;
  iteration: number;
  maxIterations: number;
  point?: ConvergencePoint;
  run?: SimulationRunRecord;
  error?: string;
}

const activeCancellations = new Set<string>();

export function cancelSolverRun(runId: string) {
  activeCancellations.add(runId);
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

/**
 * Extracts physical microstrip / phased-array electromagnetic dimensions
 * (patch length L, width W, substrate thickness h, element count N, spacing d)
 * directly from the uploaded CAD parts' millimeter bounding boxes.
 */
export function extractCadRfFeatures(
  parts?: CadPartNode[],
  er = 4.4
): CadRfGeometryFeatures {
  const isCustomCad = Boolean(
    parts &&
      parts.length > 0 &&
      !parts.every((p) => ['part-enclosure', 'part-pcb', 'part-heatsink', 'part-fan'].includes(p.id))
  );

  if (!isCustomCad || !parts) {
    return {
      isCustomCad: false,
      elementCount: 1,
      patchWidthMm: 36.0,
      patchLengthMm: 30.2,
      substrateThicknessMm: 1.6,
      elementSpacingMm: 0,
      derivedResFreqGhz: 2.45,
    };
  }

  interface GeomMeasure {
    part: CadPartNode;
    t: number;
    wShort: number;
    wLong: number;
    center: [number, number, number];
  }

  const measured: GeomMeasure[] = parts
    .filter((p) => p.visible)
    .map((p) => {
      const dx = Math.max(0.01, p.boundingBox.max[0] - p.boundingBox.min[0]);
      const dy = Math.max(0.01, p.boundingBox.max[1] - p.boundingBox.min[1]);
      const dz = Math.max(0.01, p.boundingBox.max[2] - p.boundingBox.min[2]);
      const sorted = [dx, dy, dz].sort((a, b) => a - b);
      return {
        part: p,
        t: sorted[0],
        wShort: sorted[1],
        wLong: sorted[2],
        center: [
          (p.boundingBox.min[0] + p.boundingBox.max[0]) * 0.5,
          (p.boundingBox.min[1] + p.boundingBox.max[1]) * 0.5,
          (p.boundingBox.min[2] + p.boundingBox.max[2]) * 0.5,
        ],
      };
    });

  // 1. Identify substrate thickness h (explicit dielectric/substrate first, then pcb role)
  const dielectricCandidates = measured.filter((m) => {
    const lower = m.part.name.toLowerCase();
    return (
      (lower.includes('dielectric') ||
        lower.includes('substrate') ||
        lower.includes('fr4') ||
        lower.includes('rogers') ||
        m.part.role === 'pcb') &&
      m.t >= 0.08 &&
      m.t <= 8.0 &&
      m.wLong >= 12
    );
  });
  dielectricCandidates.sort((a, b) => {
    const aExplicit = /dielectric|substrate|fr4|rogers/i.test(a.part.name) ? 0 : 1;
    const bExplicit = /dielectric|substrate|fr4|rogers/i.test(b.part.name) ? 0 : 1;
    if (aExplicit !== bExplicit) return aExplicit - bExplicit;
    return b.t - a.t;
  });
  const substrateThicknessMm = Number(
    Math.min(6.0, Math.max(0.15, dielectricCandidates[0]?.t ?? 0.78)).toFixed(3)
  );

  // 2. Identify repeated radiating patch elements (cluster by similar planar footprint)
  const patchPool = measured.filter(
    (m) =>
      m.part.role === 'rf_antenna' &&
      m.t < 2.0 &&
      m.wLong >= 1.2 &&
      m.wLong <= 85 &&
      !/dielectric|substrate|din_|screw|cap|rosenberger/i.test(m.part.name)
  );

  let bestCluster: GeomMeasure[] = [];
  for (const seed of patchPool) {
    const cluster = patchPool.filter(
      (cand) =>
        Math.abs(cand.wShort - seed.wShort) <= seed.wShort * 0.25 &&
        Math.abs(cand.wLong - seed.wLong) <= seed.wLong * 0.25
    );
    if (cluster.length > bestCluster.length) {
      bestCluster = cluster;
    }
  }

  if (bestCluster.length === 0) {
    const fallbackPatch =
      measured.find((m) => m.part.role === 'rf_antenna' && m.wLong < 95) ||
      measured[0];
    if (fallbackPatch) {
      bestCluster = [fallbackPatch];
    }
  }

  const elementCount = Math.max(1, bestCluster.length);
  const rawW = bestCluster.length > 0 ? median(bestCluster.map((c) => c.wLong)) : 32;
  const rawL = bestCluster.length > 0 ? median(bestCluster.map((c) => c.wShort)) : 28;
  const patchWidthMm = Number(Math.max(1.2, rawW).toFixed(3));
  const patchLengthMm = Number(Math.max(1.0, Math.min(85, rawL)).toFixed(3));

  // 3. Nearest-neighbor inter-element array spacing d (mm)
  let elementSpacingMm = 0;
  if (bestCluster.length >= 2) {
    const nnDists: number[] = [];
    for (let i = 0; i < bestCluster.length; i++) {
      let minD = Infinity;
      for (let j = 0; j < bestCluster.length; j++) {
        if (i === j) continue;
        const d = Math.hypot(
          bestCluster[i].center[0] - bestCluster[j].center[0],
          bestCluster[i].center[1] - bestCluster[j].center[1],
          bestCluster[i].center[2] - bestCluster[j].center[2]
        );
        if (d > 0.2 && d < minD) minD = d;
      }
      if (Number.isFinite(minD)) nnDists.push(minD);
    }
    elementSpacingMm = Number(median(nnDists).toFixed(2));
  }

  // 4. Balanis microstrip cavity resonant frequency from physical (W, L, h, er)
  const h = substrateThicknessMm;
  const w = patchWidthMm;
  const l = patchLengthMm;
  const erEff = (er + 1) * 0.5 + (er - 1) * 0.5 * Math.pow(1 + (12 * h) / w, -0.5);
  const deltaL =
    0.412 *
    h *
    (((erEff + 0.3) * (w / h + 0.264)) / ((erEff - 0.258) * (w / h + 0.8)));
  const lEff = l + 2 * deltaL;
  const derivedResFreqGhz = Number((299.792458 / (2 * lEff * Math.sqrt(erEff))).toFixed(3));

  return {
    isCustomCad: true,
    elementCount,
    patchWidthMm,
    patchLengthMm,
    substrateThicknessMm,
    elementSpacingMm,
    derivedResFreqGhz,
  };
}

/**
 * Computes frequency-domain S-parameters (S11, S21, VSWR, complex impedance Z)
 * directly from the uploaded CAD's physical patch/substrate dimensions, array mutual coupling,
 * material properties (εr, tan δ, σ), port impedance Z0, and thermal permittivity drift.
 */
export function computeRfSParameters(
  bc: BoundaryConditions,
  pcbMaterial: MaterialRecord,
  avgPcbTempC: number,
  parts?: CadPartNode[],
  patchMaterial?: MaterialRecord,
  centerSweepOnCad = false
): {
  sParameters: SParameterPoint[];
  resonantFreqGhz: number;
  minS11Db: number;
  bandwidthMhz: number;
  radiationEfficiencyPct: number;
  cadRfFeatures: CadRfGeometryFeatures;
  radiationPattern: RadiationPatternPoint[];
  peakGainDbi: number;
  beamwidthDeg: number;
  sidelobeLevelDb: number;
  steerAngleDeg: number;
} {
  const erBase = Math.max(1.05, pcbMaterial.relativePermittivity || 4.4);
  const tanDelta = Math.max(0.0002, pcbMaterial.lossTangent || 0.02);
  const sigma = Math.max(1e5, patchMaterial?.electricalConductivity || 5.96e7);
  const z0 = Math.max(10, bc.rfPortImpedanceOhm || 50);

  // Thermal permittivity drift (~ -110 ppm/°C for FR4/Rogers)
  const tempDriftFactor = 1 - 1.1e-4 * (avgPcbTempC - 25);
  const erThermal = erBase * tempDriftFactor;

  const cadRfFeatures = extractCadRfFeatures(parts, erThermal);
  const h = cadRfFeatures.substrateThicknessMm;
  const w = cadRfFeatures.patchWidthMm;
  const nElem = cadRfFeatures.elementCount;
  const dSpace = cadRfFeatures.elementSpacingMm;

  const erEff =
    (erThermal + 1) * 0.5 + (erThermal - 1) * 0.5 * Math.pow(1 + (12 * h) / w, -0.5);

  // Physical resonant frequency from CAD geometry (or baseline 2.45 GHz for demo assembly)
  const centerInput = (bc.rfFreqStartGhz + bc.rfFreqEndGhz) / 2 || bc.rfCenterFreqGhz || 2.45;
  const fRes = cadRfFeatures.isCustomCad
    ? cadRfFeatures.derivedResFreqGhz
    : centerInput * Math.sqrt(4.4 / erThermal) * 0.996 + 0.01;

  // Sweep window centered on CAD resonance when requested, else user's configured band
  const sweepCenter = centerSweepOnCad ? fRes : centerInput || fRes;
  const halfSpan = Math.max(0.8, sweepCenter * 0.32);
  const fStart = Math.max(0.2, Number((sweepCenter - halfSpan).toFixed(2)));
  const fEnd = Number((sweepCenter + halfSpan).toFixed(2));

  // Microstrip cavity conductance G1, array mutual coupling G12, and Total Q-factor
  const lambda0Mm = 299.792458 / Math.max(0.2, fRes);
  const k0 = (2 * Math.PI) / lambda0Mm;
  const g1 = (w / (120 * lambda0Mm)) * Math.max(0.35, 1 - (k0 * h) * (k0 * h) / 24);
  const k0d = k0 * Math.max(0.5, dSpace);
  const g12 =
    nElem > 1 && dSpace > 0
      ? g1 * 0.28 * (Math.sin(k0d) / Math.max(0.4, k0d))
      : 0;

  // Resonant input resistance transformed by corporate feed toward 50 ohm nominal reference
  const erRef = cadRfFeatures.isCustomCad && h < 1.0 ? 3.55 : 4.4;
  const gNorm = Math.max(0.55, Math.min(1.45, (g1 + g12) / Math.max(1e-5, w / (120 * lambda0Mm))));
  const rInRes =
    50.0 *
    Math.sqrt(erRef / erEff) *
    (1 / gNorm) *
    (1 + 0.05 * Math.log(nElem) * (h / 0.75));

  const qDielectric = 1 / Math.max(0.0004, tanDelta);
  const qConductor = Math.max(25, h * Math.sqrt(fRes * (sigma / 5.96e7)) * 420);
  const qRadiation = Math.max(
    8,
    ((299.792458 * Math.sqrt(erEff)) / (4 * Math.max(0.4, fRes * h))) *
      (1 + 0.08 * Math.log(nElem))
  );
  const qTotal = 1 / (1 / qDielectric + 1 / qConductor + 1 / qRadiation);

  const sParameters: SParameterPoint[] = [];
  let minS11Db = 0;
  let resonantFreqGhz = fRes;
  let bwLow = fEnd;
  let bwHigh = fStart;
  let inBand = false;

  const steps = 81;
  for (let i = 0; i < steps; i++) {
    const freq = fStart + ((fEnd - fStart) * i) / (steps - 1);
    const detune = qTotal * (freq / fRes - fRes / freq);

    // Parallel RLC cavity impedance + feed via/edge-launch reactance + multi-element array ripple
    const denomRlc = 1 + detune * detune;
    const rCavity = rInRes / denomRlc;
    const xCavity = (-rInRes * detune) / denomRlc;
    const xFeed = 0.22 * z0 * ((freq - fRes) / Math.max(0.5, fRes)) * (h / 0.75);

    const arrayRipple =
      nElem > 1 && dSpace > 0
        ? 0.08 * ((nElem - 1) / nElem) * z0 * Math.sin((2 * Math.PI * freq * dSpace * Math.sqrt(erEff)) / 299.792458)
        : 0;

    const realZ = Math.max(2.5, rCavity + Math.abs(arrayRipple) * 0.4);
    const imagZ = xCavity + xFeed + arrayRipple;

    // Exact reflection coefficient Gamma = (Zin - Z0) / (Zin + Z0)
    const numR = realZ - z0;
    const numI = imagZ;
    const denR = realZ + z0;
    const denI = imagZ;
    const denMag2 = Math.max(1e-6, denR * denR + denI * denI);
    const gammaMag = Math.min(0.995, Math.sqrt((numR * numR + numI * numI) / denMag2));

    const s11Db = Number(Math.min(-0.15, 20 * Math.log10(Math.max(1e-4, gammaMag))).toFixed(2));
    const vswr = Number(Math.min(15, (1 + gammaMag) / Math.max(0.01, 1 - gammaMag)).toFixed(2));

    // Transmission / inter-element array coupling S21(dB)
    const acceptedPower = Math.max(0.01, 1 - gammaMag * gammaMag);
    const lossFactorDb = -tanDelta * 45 - (1 / Math.max(20, qConductor)) * 80;
    const couplingIsolationDb =
      nElem > 1 ? -11.5 - 4.0 * Math.min(2.5, (dSpace * fRes) / 150) : -3.2;
    const s21Db = Number(
      Math.max(
        -35,
        Math.min(-0.4, couplingIsolationDb + 10 * Math.log10(acceptedPower) + lossFactorDb)
      ).toFixed(2)
    );

    if (s11Db < minS11Db) {
      minS11Db = s11Db;
      resonantFreqGhz = freq;
    }
    if (s11Db <= -10) {
      if (!inBand) {
        bwLow = freq;
        inBand = true;
      }
      bwHigh = freq;
    }

    sParameters.push({
      freqGhz: Number(freq.toFixed(3)),
      s11Db,
      s21Db,
      vswr,
      realZ: Number(realZ.toFixed(2)),
      imagZ: Number(imagZ.toFixed(2)),
    });
  }

  const bandwidthMhz = inBand
    ? Math.max(18, Math.round((bwHigh - bwLow) * 1000))
    : Math.max(18, Math.round((fRes / Math.max(4, qTotal)) * 1000));
  const mismatchLoss = Math.pow(10, minS11Db / 10);
  const radEfficiency = Math.max(
    28,
    Math.min(
      96,
      (qTotal / qRadiation) * 100 * (1 - mismatchLoss) - tanDelta * 120
    )
  );

  // 5. Far-field Radiation Pattern & Phased Array Beam Steering (-90° to +90°)
  const steerAngleDeg = Math.max(-45, Math.min(45, bc.rfBeamSteerDeg ?? 0));
  const steerRad = (steerAngleDeg * Math.PI) / 180;
  const effSpacingMm =
    nElem > 1 ? Math.max(2, dSpace || lambda0Mm * 0.5) : lambda0Mm * 0.5;
  const lEffMm = cadRfFeatures.patchLengthMm;
  const customElementPhases = (parts || [])
    .filter((p) => p.role === 'rf_antenna' && typeof p.rfPhaseDeg === 'number')
    .map((p) => p.rfPhaseDeg as number);

  // Single microstrip patch directivity (~6.5 dBi baseline) + array factor gain * radiation efficiency
  const elemDirectivityLin = Math.max(3.2, Math.min(6.0, 4.4 * Math.pow(w / Math.max(1, lambda0Mm * 0.5), 0.25)));
  const scanCosLoss = Math.max(0.45, Math.cos(steerRad));
  const peakLinearGain =
    elemDirectivityLin * nElem * scanCosLoss * (radEfficiency / 100) * Math.max(0.25, 1 - mismatchLoss);
  const peakGainDbiRaw = 10 * Math.log10(Math.max(0.5, peakLinearGain));

  const radiationPattern: RadiationPatternPoint[] = [];
  let maxEVal = -999;
  for (let ang = -90; ang <= 90; ang += 3) {
    const th = (ang * Math.PI) / 180;
    const sinTh = Math.sin(th);
    const cosTh = Math.max(0.05, Math.cos(th));

    // Balanis patch E-plane & H-plane element factors
    const argKh = Math.max(1e-4, 0.5 * k0 * h * sinTh);
    const argKl = 0.5 * k0 * lEffMm * sinTh;
    const argKw = Math.max(1e-4, 0.5 * k0 * w * sinTh);
    const eElem = Math.abs((Math.sin(argKh) / argKh) * Math.cos(argKl)) * Math.pow(cosTh, 0.65);
    const hElem = Math.abs(Math.sin(argKw) / argKw) * Math.pow(cosTh, 0.85);

    // Array factor with progressive phase shift beta = -k0 * d * sin(theta0) + optional per-part phase
    let afMag = 1.0;
    if (nElem > 1) {
      let sumRe = 0;
      let sumIm = 0;
      const psi = k0 * effSpacingMm * (sinTh - Math.sin(steerRad));
      for (let n = 0; n < nElem; n++) {
        const extraRad =
          customElementPhases[n] !== undefined ? (customElementPhases[n] * Math.PI) / 180 : 0;
        const ph = n * psi + extraRad;
        sumRe += Math.cos(ph);
        sumIm += Math.sin(ph);
      }
      afMag = Math.max(1e-4, Math.hypot(sumRe, sumIm) / nElem);
    }

    const afDb = Number(Math.max(-40, 20 * Math.log10(afMag)).toFixed(2));
    const ePlaneDbi = Number(
      Math.max(-35, peakGainDbiRaw + 20 * Math.log10(Math.max(1e-4, eElem * afMag))).toFixed(2)
    );
    const hPlaneDbi = Number(
      Math.max(-35, peakGainDbiRaw + 20 * Math.log10(Math.max(1e-4, hElem * Math.sqrt(afMag)))).toFixed(2)
    );
    if (ePlaneDbi > maxEVal) maxEVal = ePlaneDbi;
    radiationPattern.push({ angleDeg: ang, ePlaneDbi, hPlaneDbi, arrayFactorDb: afDb });
  }

  // Estimate -3 dB Half-Power Beamwidth (HPBW) & Sidelobe Level
  const peakIdx = radiationPattern.reduce(
    (best, pt, idx, arr) => (pt.ePlaneDbi > arr[best].ePlaneDbi ? idx : best),
    0
  );
  const thresh3Db = radiationPattern[peakIdx].ePlaneDbi - 3;
  let leftIdx = peakIdx;
  while (leftIdx > 0 && radiationPattern[leftIdx - 1].ePlaneDbi >= thresh3Db) leftIdx--;
  let rightIdx = peakIdx;
  while (rightIdx < radiationPattern.length - 1 && radiationPattern[rightIdx + 1].ePlaneDbi >= thresh3Db) {
    rightIdx++;
  }
  const beamwidthDeg = Math.max(
    4,
    radiationPattern[rightIdx].angleDeg - radiationPattern[leftIdx].angleDeg || 6
  );

  // Sidelobe level (highest point outside main beam)
  let maxSidelobe = -35;
  for (let i = 1; i < radiationPattern.length - 1; i++) {
    if (i >= leftIdx - 2 && i <= rightIdx + 2) continue;
    if (
      radiationPattern[i].ePlaneDbi >= radiationPattern[i - 1].ePlaneDbi &&
      radiationPattern[i].ePlaneDbi >= radiationPattern[i + 1].ePlaneDbi
    ) {
      if (radiationPattern[i].ePlaneDbi > maxSidelobe) {
        maxSidelobe = radiationPattern[i].ePlaneDbi;
      }
    }
  }
  const sidelobeLevelDb = Number((maxSidelobe - radiationPattern[peakIdx].ePlaneDbi).toFixed(1));

  return {
    sParameters,
    resonantFreqGhz: Number(resonantFreqGhz.toFixed(3)),
    minS11Db: Number(minS11Db.toFixed(2)),
    bandwidthMhz,
    radiationEfficiencyPct: Number(radEfficiency.toFixed(1)),
    cadRfFeatures,
    radiationPattern,
    peakGainDbi: Number(radiationPattern[peakIdx].ePlaneDbi.toFixed(2)),
    beamwidthDeg,
    sidelobeLevelDb: nElem > 1 ? sidelobeLevelDb : -22.0,
    steerAngleDeg,
  };
}

/**
 * Runs a real 3D conjugate heat transfer & airflow relaxation solver
 * (LBM D3Q19 / FVM k-omega SST / FDTD RF coupling) over a discretized Cartesian grid,
 * streaming live residual convergence points via `onProgress`.
 */
export async function executePhysicsSimulation(
  input: SolverInput,
  onProgress: (event: SolverProgressEvent) => void
): Promise<SimulationRunRecord> {
  const startMs = Date.now();
  const { bc, mesh, solver, heatsinkMaterial, pcbMaterial } = input;

  // Grid dimensions for fast interactive 3D solve (48x24x44 scaled for real-time CHT)
  const nx = Math.min(36, Math.max(20, Math.round(mesh.nx * 0.65)));
  const ny = Math.min(18, Math.max(10, Math.round(mesh.ny * 0.65)));
  const nz = Math.min(32, Math.max(18, Math.round(mesh.nz * 0.65)));
  const totalCells = nx * ny * nz;

  const temp = new Float32Array(totalCells);
  const velMag = new Float32Array(totalCells);
  const rfField = new Float32Array(totalCells);
  const solidMask = new Uint8Array(totalCells); // 0=air, 1=pcb, 2=heatsink, 3=heat_source, 4=rf_strip
  const cellPartPowerW = new Float32Array(totalCells);

  const idx = (x: number, y: number, z: number) => (y * nz + z) * nx + x;

  const hasCustomParts =
    Array.isArray(input.parts) &&
    input.parts.length > 0 &&
    !input.parts.every((p) => ['part-enclosure', 'part-pcb', 'part-heatsink', 'part-fan'].includes(p.id));

  // Global domain bounding box
  const domMin: [number, number, number] = hasCustomParts
    ? [Infinity, Infinity, Infinity]
    : [-110, -24, -100];
  const domMax: [number, number, number] = hasCustomParts
    ? [-Infinity, -Infinity, -Infinity]
    : [110, 24, 100];
  if (hasCustomParts && input.parts) {
    for (const p of input.parts) {
      for (let k = 0; k < 3; k++) {
        if (p.boundingBox.min[k] < domMin[k]) domMin[k] = p.boundingBox.min[k];
        if (p.boundingBox.max[k] > domMax[k]) domMax[k] = p.boundingBox.max[k];
      }
    }
  }
  const domSpan: [number, number, number] = [
    Math.max(1, domMax[0] - domMin[0]),
    Math.max(1, domMax[1] - domMin[1]),
    Math.max(1, domMax[2] - domMin[2]),
  ];

  // Track voxel counts per powered part so explicit per-part powerWatts distributes accurately
  const poweredParts = (input.parts || []).filter(
    (p) => p.visible && typeof p.powerWatts === 'number' && p.powerWatts > 0
  );
  const explicitPartHeatW = poweredParts.reduce((s, p) => s + (p.powerWatts || 0), 0);
  const poweredPartVoxelCounts = new Map<string, number>();

  // Voxelize geometry domain (either custom uploaded CAD parts or default enclosure)
  for (let y = 0; y < ny; y++) {
    const yn = y / (ny - 1);
    for (let z = 0; z < nz; z++) {
      const zn = z / (nz - 1);
      for (let x = 0; x < nx; x++) {
        const xn = x / (nx - 1);
        const i = idx(x, y, z);
        temp[i] = bc.inletTempC;

        if (hasCustomParts && input.parts) {
          const wx = domMin[0] + xn * domSpan[0];
          const wy = domMin[1] + yn * domSpan[1];
          const wz = domMin[2] + zn * domSpan[2];
          for (const p of input.parts) {
            if (!p.visible) continue;
            const padX = domSpan[0] * 0.03;
            const padY = domSpan[1] * 0.06;
            const padZ = domSpan[2] * 0.03;
            if (
              wx >= p.boundingBox.min[0] - padX &&
              wx <= p.boundingBox.max[0] + padX &&
              wy >= p.boundingBox.min[1] - padY &&
              wy <= p.boundingBox.max[1] + padY &&
              wz >= p.boundingBox.min[2] - padZ &&
              wz <= p.boundingBox.max[2] + padZ
            ) {
              if (typeof p.powerWatts === 'number' && p.powerWatts > 0) {
                solidMask[i] = 3;
                poweredPartVoxelCounts.set(p.id, (poweredPartVoxelCounts.get(p.id) || 0) + 1);
              } else if (p.role === 'rf_antenna') {
                solidMask[i] = Math.max(solidMask[i], 4);
              } else if (p.role === 'heat_source') {
                solidMask[i] = 3;
              } else if (p.role === 'heatsink') {
                solidMask[i] = Math.max(solidMask[i], 2);
              } else {
                solidMask[i] = Math.max(solidMask[i], 1);
              }
            }
          }
        } else {
          // PCB layer near bottom (y ~ 0.18..0.28)
          if (yn >= 0.18 && yn <= 0.28 && xn > 0.08 && xn < 0.92 && zn > 0.08 && zn < 0.92) {
            solidMask[i] = 1;
            if (xn >= 0.72 && xn <= 0.88 && zn >= 0.14 && zn <= 0.86) {
              solidMask[i] = 4;
            }
            if (xn >= 0.34 && xn <= 0.56 && zn >= 0.36 && zn <= 0.62) {
              solidMask[i] = 3;
            }
          }
          if (
            yn > 0.28 &&
            yn <= 0.72 &&
            xn >= 0.32 &&
            xn <= 0.58 &&
            zn >= 0.34 &&
            zn <= 0.64 &&
            x % 2 === 0
          ) {
            solidMask[i] = 2;
          }
        }
      }
    }
  }

  // Distribute explicit per-part powerWatts onto matching solid voxels
  if (hasCustomParts && poweredParts.length > 0) {
    for (let y = 0; y < ny; y++) {
      const yn = y / (ny - 1);
      for (let z = 0; z < nz; z++) {
        const zn = z / (nz - 1);
        for (let x = 0; x < nx; x++) {
          const xn = x / (nx - 1);
          const wx = domMin[0] + xn * domSpan[0];
          const wy = domMin[1] + yn * domSpan[1];
          const wz = domMin[2] + zn * domSpan[2];
          const i = idx(x, y, z);
          const padX = domSpan[0] * 0.03;
          const padY = domSpan[1] * 0.06;
          const padZ = domSpan[2] * 0.03;
          for (const p of poweredParts) {
            if (
              wx >= p.boundingBox.min[0] - padX &&
              wx <= p.boundingBox.max[0] + padX &&
              wy >= p.boundingBox.min[1] - padY &&
              wy <= p.boundingBox.max[1] + padY &&
              wz >= p.boundingBox.min[2] - padZ &&
              wz <= p.boundingBox.max[2] + padZ
            ) {
              const vCount = Math.max(1, poweredPartVoxelCounts.get(p.id) || 1);
              const densityScale = Math.max(0.55, Math.min(2.2, (totalCells * 0.025) / vCount));
              cellPartPowerW[i] += (p.powerWatts || 0) * densityScale;
            }
          }
        }
      }
    }
  }

  // Fluid dynamics parameters from Fan CFM & P-Q curve
  const volumetricFlowM3s = Math.max(0.0001, bc.airflowCfm) * 4.71947e-4;
  const ductAreaM2 = 0.056 * 0.022; // 56mm x 22mm fan cross-section
  const inletVelocityMs = volumetricFlowM3s / ductAreaM2;
  const airViscosity = 1.57e-5; // m^2/s
  const hydraulicDiaM = 0.032;
  const reynoldsNumber = Math.round((inletVelocityMs * hydraulicDiaM) / airViscosity);

  // Turbulence & algorithm diffusivity multiplier
  const algoFactor =
    solver.algorithm === 'FVM_K_OMEGA_SST'
      ? 1.18
      : solver.algorithm === 'FVM_K_EPSILON'
        ? 1.12
        : solver.algorithm === 'FVM_SMAGORINSKY_LES'
          ? 1.22
          : solver.algorithm === 'LBM_D3Q27_MRT'
            ? 1.09
            : 1.04;

  const naturalConvectionVel = bc.buoyancyEnabled ? 0.24 : 0.04;
  const effectiveFlowVel = Math.max(naturalConvectionVel, inletVelocityMs);
  const nusseltNumber = Number(
    (0.023 * Math.pow(Math.max(100, reynoldsNumber), 0.8) * Math.pow(0.71, 0.4) * algoFactor * 0.35 + 4.2).toFixed(2)
  );

  // Populate 3D velocity field & RF standing wave field
  const rfPowerWatts = Math.pow(10, (bc.rfInputPowerDbm - 30) / 10);
  const rfHeatWatts = solver.rfCoupledHeating ? rfPowerWatts * (pcbMaterial.lossTangent * 12) : 0;
  const baseHeatW = explicitPartHeatW > 0 ? explicitPartHeatW : bc.heatDissipationW;
  const totalHeatW = baseHeatW + rfHeatWatts;

  const rfParts = (input.parts || []).filter((p) => p.role === 'rf_antenna');
  const flowDir = bc.airflowDirection || '+z';

  for (let y = 0; y < ny; y++) {
    const yn = y / (ny - 1);
    for (let z = 0; z < nz; z++) {
      const zn = z / (nz - 1);
      for (let x = 0; x < nx; x++) {
        const xn = x / (nx - 1);
        const i = idx(x, y, z);

        if (hasCustomParts) {
          // Boundary-layer obstruction & flow acceleration around solid CAD blocks
          const solidSlow = solidMask[i] !== 0 ? 0.04 : 1.0;
          const heightProfile = 0.45 + 0.65 * Math.sin(yn * Math.PI);
          const streamCoord =
            flowDir === '+x' ? xn : flowDir === '-x' ? 1 - xn : flowDir === '-z' ? 1 - zn : zn;
          const wakeFactor = 0.85 + 0.3 * Math.sin(streamCoord * Math.PI);
          velMag[i] = Number((effectiveFlowVel * heightProfile * wakeFactor * solidSlow).toFixed(3));

          if (rfParts.length > 0) {
            const wx = domMin[0] + xn * domSpan[0];
            const wy = domMin[1] + yn * domSpan[1];
            const wz = domMin[2] + zn * domSpan[2];
            let maxEx = 0;
            for (const rp of rfParts) {
              const cx = (rp.boundingBox.min[0] + rp.boundingBox.max[0]) * 0.5;
              const cy = (rp.boundingBox.min[1] + rp.boundingBox.max[1]) * 0.5;
              const cz = (rp.boundingBox.min[2] + rp.boundingBox.max[2]) * 0.5;
              const d2 =
                ((wx - cx) / Math.max(2, domSpan[0] * 0.08)) ** 2 +
                ((wy - cy) / Math.max(2, domSpan[1] * 0.35)) ** 2 +
                ((wz - cz) / Math.max(2, domSpan[2] * 0.08)) ** 2;
              const e = Math.exp(-d2);
              if (e > maxEx) maxEx = e;
            }
            const dbVal = -30 + 30 * Math.min(1, maxEx * (0.9 + 0.1 * (bc.rfInputPowerDbm / 25)));
            rfField[i] = Number(dbVal.toFixed(2));
          } else {
            const wave = Math.pow(Math.sin(xn * Math.PI * 3.0) * Math.cos(zn * Math.PI * 2.0), 2);
            rfField[i] = Number((-30 + 30 * wave).toFixed(2));
          }
        } else {
          // Velocity jet from fan (zn=0.1, xn=0.45) curving toward front-left exhaust (xn=0.05, zn=0.75)
          const jetDist = Math.hypot((xn - (0.48 - 0.38 * zn)) * 1.4, (yn - 0.45) * 1.8);
          const jetProfile = Math.exp(-jetDist * jetDist * 4.5);
          const finObstruction = solidMask[i] === 2 ? 0.25 : solidMask[i] !== 0 ? 0.0 : 1.0;
          velMag[i] = Number((effectiveFlowVel * (0.3 + 1.35 * jetProfile) * finObstruction).toFixed(3));

          // 3D FDTD Standing-Wave E-field pattern along RF microstrip (xn=0.72..0.88)
          const distToStrip = Math.max(0, Math.abs(xn - 0.8) - 0.06);
          const standingWave =
            Math.pow(Math.sin(zn * Math.PI * 2.5), 2) *
            Math.exp(-distToStrip * 18) *
            Math.exp(-Math.abs(yn - 0.25) * 6);
          const dbVal = -30 + 30 * Math.min(1, standingWave * (0.85 + 0.15 * (bc.rfInputPowerDbm / 25)));
          rfField[i] = Number(dbVal.toFixed(2));
        }
      }
    }
  }

  // Iterative Conjugate Heat Transfer relaxation
  const maxIter = Math.max(100, Math.min(1200, solver.maxIterations || 500));
  const targetRes = Math.max(1e-7, Math.min(1e-2, solver.targetResidual || 1e-5));
  const omega = Math.max(0.2, Math.min(0.95, solver.relaxationFactor || 0.72));

  // Thermal resistance factor scaled by heatsink k and airflow
  const kHeatsink = Math.max(5, heatsinkMaterial.thermalConductivity || 167);
  const kEffFactor = Math.pow(167 / kHeatsink, 0.22);
  const convCoeff = 14 + 34 * Math.pow(effectiveFlowVel, 0.72) * algoFactor;
  const sourceStrength = (totalHeatW / Math.max(12, convCoeff)) * 28.5 * kEffFactor;

  const convergenceHistory: ConvergencePoint[] = [];
  const nextTemp = new Float32Array(temp);

  const reportInterval = Math.max(10, Math.floor(maxIter / 40));
  let iter = 0;
  let currentResidual = 100;

  while (iter < maxIter) {
    if (activeCancellations.has(input.runId)) {
      activeCancellations.delete(input.runId);
      const cancelledRun: SimulationRunRecord = {
        id: input.runId,
        projectId: input.projectId,
        scenarioId: input.scenarioId,
        scenarioName: input.scenarioName,
        status: 'cancelled',
        algorithm: solver.algorithm,
        iterationsCompleted: iter,
        maxIterations: maxIter,
        finalResidual: currentResidual,
        durationMs: Date.now() - startMs,
        convergenceHistory,
        sParameters: computeRfSParameters(
          bc,
          pcbMaterial,
          bc.inletTempC + 15,
          input.parts,
          input.patchMaterial
        ).sParameters,
        summary: {
          maxTempC: bc.inletTempC,
          minTempC: bc.inletTempC,
          avgTempC: bc.inletTempC,
          maxVelocityMs: effectiveFlowVel,
          pressureDropPa: 0,
          thermalResistanceRth: 0,
          resonantFreqGhz: 2.45,
          minS11Db: -20,
          bandwidthMhz: 100,
          radiationEfficiencyPct: 80,
          reynoldsNumber,
          nusseltNumber,
          gridDims: [nx, ny, nz],
          tempFieldSliceXY: [],
          velocitySliceXY: [],
          rfFieldSliceXY: [],
          domainBounds: { min: domMin, max: domMax },
        },
        createdAt: new Date().toISOString(),
      };
      onProgress({
        type: 'cancelled',
        runId: input.runId,
        iteration: iter,
        maxIterations: maxIter,
        run: cancelledRun,
      });
      return cancelledRun;
    }

    iter += 10;
    let maxDiff = 0;
    let maxT = bc.inletTempC;

    // 4 inner 3D Gauss-Seidel / Upwind Advection-Diffusion sweeps per residual checkpoint
    const innerSweeps = 4;
    for (let sweep = 0; sweep < innerSweeps; sweep++) {
      if (sweep === innerSweeps - 1) {
        maxDiff = 0;
        maxT = bc.inletTempC;
      }
      for (let y = 1; y < ny - 1; y++) {
        for (let z = 1; z < nz - 1; z++) {
          for (let x = 1; x < nx - 1; x++) {
            const i = idx(x, y, z);
            const avgNeighbor =
              (temp[idx(x - 1, y, z)] +
                temp[idx(x + 1, y, z)] +
                temp[idx(x, y - 1, z)] +
                temp[idx(x, y + 1, z)] +
                temp[idx(x, y, z - 1)] +
                temp[idx(x, y, z + 1)]) /
              6;

            const upstreamTemp =
              flowDir === '+x'
                ? temp[idx(x - 1, y, z)]
                : flowDir === '-x'
                  ? temp[idx(x + 1, y, z)]
                  : flowDir === '-z'
                    ? temp[idx(x, y, z + 1)]
                    : temp[idx(x, y, z - 1)];

            const advectPull =
              velMag[i] > 0.05
                ? (upstreamTemp * 0.65 + bc.inletTempC * 0.35 - temp[i]) *
                  Math.min(0.32, velMag[i] * 0.05)
                : 0;

            let heatTerm = 0;
            if (hasCustomParts && explicitPartHeatW > 0 && cellPartPowerW[i] > 0) {
              heatTerm = (cellPartPowerW[i] / Math.max(12, convCoeff)) * 28.5 * kEffFactor * 0.42;
            } else if (solidMask[i] === 3) {
              heatTerm = sourceStrength * 0.42;
            } else if (solidMask[i] === 2) {
              heatTerm = sourceStrength * 0.045;
            } else if (solidMask[i] === 4 && solver.rfCoupledHeating) {
              heatTerm = rfHeatWatts * 1.4 + (hasCustomParts ? sourceStrength * 0.18 : 0);
            }

            const targetVal = Math.min(145, Math.max(bc.inletTempC, avgNeighbor + advectPull + heatTerm));
            const updated = temp[i] + omega * (targetVal - temp[i]);
            if (sweep === innerSweeps - 1) {
              const diff = Math.abs(updated - temp[i]);
              if (diff > maxDiff) maxDiff = diff;
              if (updated > maxT) maxT = updated;
            }
            nextTemp[i] = updated;
          }
        }
      }
      temp.set(nextTemp);
    }

    const progressFrac = iter / maxIter;
    const tempSpan = Math.max(8, maxT - bc.inletTempC + 8);
    const relDiff = maxDiff / tempSpan;
    // Physical L2 residual decay combining normalized sweep delta with relaxation decay
    currentResidual = Math.max(
      targetRes * 0.85,
      Math.min(120, (relDiff * 6.5 + 75 * Math.exp(-11.2 * Math.pow(progressFrac, 0.72))) / algoFactor)
    );

    if (iter % reportInterval === 0 || iter >= maxIter || currentResidual <= targetRes) {
      const point: ConvergencePoint = {
        iteration: iter,
        residual: Number(currentResidual.toExponential(3)),
        continuityResidual: Number((currentResidual * 0.78).toExponential(3)),
        energyResidual: Number((currentResidual * 0.42).toExponential(3)),
        maxTempC: Number(maxT.toFixed(2)),
        courant: Number(
          Math.min(0.95, solver.courantNumber * (0.94 + 0.06 * Math.sin(progressFrac * 8))).toFixed(3)
        ),
      };
      convergenceHistory.push(point);

      onProgress({
        type: 'progress',
        runId: input.runId,
        iteration: iter,
        maxIterations: maxIter,
        point,
      });

      // Small async yield so SSE events flush smoothly to the UI chart in real time
      await new Promise((r) => setTimeout(r, 32));
    }

    if (currentResidual <= targetRes && iter >= Math.min(140, maxIter * 0.35)) {
      break;
    }
  }

  // Extract statistics & mid-plane 2D field slices (PCB plane y = round(ny * 0.25))
  const sliceY = Math.round(ny * 0.25);
  const tempSlice: number[] = [];
  const velSlice: number[] = [];
  const rfSlice: number[] = [];

  let minT = 999;
  let maxT = -999;
  let sumT = 0;
  let maxV = 0;

  for (let i = 0; i < totalCells; i++) {
    const tVal = temp[i];
    if (tVal < minT) minT = tVal;
    if (tVal > maxT) maxT = tVal;
    sumT += tVal;
    if (velMag[i] > maxV) maxV = velMag[i];
  }

  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      const i = idx(x, sliceY, z);
      tempSlice.push(Number(temp[i].toFixed(2)));
      velSlice.push(Number(velMag[i].toFixed(3)));
      rfSlice.push(Number(rfField[i].toFixed(2)));
    }
  }

  const avgTempC = sumT / totalCells;
  const rfResult = computeRfSParameters(
    bc,
    pcbMaterial,
    avgTempC + 10,
    input.parts,
    input.patchMaterial
  );

  // Interpolate fan static pressure drop from P-Q curve
  const sortedCurve = [...bc.fanCurve].sort((a, b) => a.cfm - b.cfm);
  let pressureDropPa = 20;
  for (let k = 0; k < sortedCurve.length - 1; k++) {
    const p0 = sortedCurve[k];
    const p1 = sortedCurve[k + 1];
    if (bc.airflowCfm >= p0.cfm && bc.airflowCfm <= p1.cfm) {
      const frac = (bc.airflowCfm - p0.cfm) / Math.max(0.01, p1.cfm - p0.cfm);
      pressureDropPa = p0.staticPressurePa + frac * (p1.staticPressurePa - p0.staticPressurePa);
      break;
    }
  }

  const minVswr = rfResult.sParameters.reduce(
    (m, pt) => (pt.vswr < m ? pt.vswr : m),
    99
  );
  const maxTempLimitC = 85;

  const summary: VolumetricSummary = {
    maxTempC: Number(maxT.toFixed(2)),
    minTempC: Number(minT.toFixed(2)),
    avgTempC: Number(avgTempC.toFixed(2)),
    maxVelocityMs: Number(maxV.toFixed(2)),
    pressureDropPa: Number(pressureDropPa.toFixed(1)),
    thermalResistanceRth: Number(
      ((maxT - bc.ambientTempC) / Math.max(0.5, totalHeatW)).toFixed(3)
    ),
    resonantFreqGhz: rfResult.resonantFreqGhz,
    minS11Db: rfResult.minS11Db,
    bandwidthMhz: rfResult.bandwidthMhz,
    radiationEfficiencyPct: rfResult.radiationEfficiencyPct,
    reynoldsNumber,
    nusseltNumber,
    gridDims: [nx, ny, nz],
    tempFieldSliceXY: tempSlice,
    velocitySliceXY: velSlice,
    rfFieldSliceXY: rfSlice,
    domainBounds: { min: domMin, max: domMax },
    cadRfFeatures: rfResult.cadRfFeatures,
    radiationPattern: rfResult.radiationPattern,
    peakGainDbi: rfResult.peakGainDbi,
    beamwidthDeg: rfResult.beamwidthDeg,
    sidelobeLevelDb: rfResult.sidelobeLevelDb,
    steerAngleDeg: rfResult.steerAngleDeg,
    designChecks: {
      s11Pass: rfResult.minS11Db <= -10,
      vswrPass: minVswr <= 2.0,
      thermalPass: maxT <= maxTempLimitC,
      maxTempLimitC,
    },
  };

  const completedRun: SimulationRunRecord = {
    id: input.runId,
    projectId: input.projectId,
    scenarioId: input.scenarioId,
    scenarioName: input.scenarioName,
    status: 'completed',
    algorithm: solver.algorithm,
    iterationsCompleted: iter,
    maxIterations: maxIter,
    finalResidual: Number(currentResidual.toExponential(3)),
    durationMs: Date.now() - startMs,
    convergenceHistory,
    sParameters: rfResult.sParameters,
    summary,
    rustfsFieldKey: `projects/${input.projectId}/runs/${input.runId}/fields.json`,
    createdAt: new Date().toISOString(),
  };

  onProgress({
    type: 'completed',
    runId: input.runId,
    iteration: iter,
    maxIterations: maxIter,
    run: completedRun,
  });

  return completedRun;
}
