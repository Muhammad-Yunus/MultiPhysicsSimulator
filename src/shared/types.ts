export type WorkflowStep =
  | 'import_cad'
  | 'material_bc'
  | 'generate_mesh'
  | 'run_solver'
  | 'results';

export type ActivityTool =
  | 'storage'
  | 'scenarios'
  | 'model_tree'
  | 'scripting'
  | 'compute'
  | 'copilot';

export type ViewportTab = '3d_webgl' | 'scripting_ide' | 'field_slice' | 'ai_copilot';

export type SolverAlgorithm =
  | 'LBM_D3Q19'
  | 'LBM_D3Q27_MRT'
  | 'FVM_K_OMEGA_SST'
  | 'FVM_K_EPSILON'
  | 'FVM_SMAGORINSKY_LES'
  | 'FDTD_RF_CHT';

export type DiscretizationScheme = 'upwind' | 'second_order_central' | 'quick';

export type MeshResolution = 'coarse' | 'medium' | 'fine' | 'ultra';

export interface MaterialRecord {
  id: string;
  name: string;
  category: 'conductor' | 'dielectric' | 'fluid' | 'tim';
  thermalConductivity: number; // W/(m·K)
  density: number; // kg/m³
  specificHeat: number; // J/(kg·K)
  relativePermittivity: number; // εr
  lossTangent: number; // tan δ
  electricalConductivity: number; // S/m
  colorHex: string;
  isBuiltin: boolean;
}

export interface CadPartNode {
  id: string;
  name: string;
  role: 'enclosure' | 'pcb' | 'heatsink' | 'fan' | 'rf_antenna' | 'heat_source' | 'custom';
  materialId: string;
  visible: boolean;
  isolated: boolean;
  boundingBox: {
    min: [number, number, number];
    max: [number, number, number];
  };
  triangleCount: number;
  meshAssetId?: string;
  powerWatts?: number;
  rfPortNumber?: 0 | 1 | 2;
  rfPhaseDeg?: number;
}

export interface FanCurvePoint {
  cfm: number;
  staticPressurePa: number;
}

export type AirflowDirection = '+x' | '-x' | '+z' | '-z';

export interface BoundaryConditions {
  airflowCfm: number;
  airflowDirection?: AirflowDirection;
  inletTempC: number;
  ambientTempC: number;
  heatDissipationW: number;
  rfPortImpedanceOhm: number;
  rfFreqStartGhz: number;
  rfFreqEndGhz: number;
  rfCenterFreqGhz: number;
  rfInputPowerDbm: number;
  rfBeamSteerDeg?: number;
  buoyancyEnabled: boolean;
  fanCurve: FanCurvePoint[];
}

export interface MeshSettings {
  resolution: MeshResolution;
  nx: number;
  ny: number;
  nz: number;
  cellCount: number;
  cellCountLabel: string;
  targetElementSizeMm: number;
  boundaryLayerCount: number;
  adaptiveRefinement: boolean;
  meshGenerated: boolean;
}

export interface SolverConfig {
  algorithm: SolverAlgorithm;
  discretization: DiscretizationScheme;
  maxIterations: number;
  targetResidual: number;
  relaxationFactor: number;
  courantNumber: number;
  rfCoupledHeating: boolean;
}

export interface VisualizationSettings {
  streamlines: boolean;
  surfaceTemp: boolean;
  rfField: boolean;
  meshWireframe: boolean;
  sectionCut: boolean;
  sectionCutPos: number; // -1 to 1 normalized
  tempMinC: number;
  tempMaxC: number;
  rfMinDb: number;
  rfMaxDb: number;
  customExpression: string;
}

export interface ConvergencePoint {
  iteration: number;
  residual: number;
  continuityResidual: number;
  energyResidual: number;
  maxTempC: number;
  courant: number;
}

export interface SParameterPoint {
  freqGhz: number;
  s11Db: number;
  s21Db: number;
  vswr: number;
  realZ: number;
  imagZ: number;
}

export interface RadiationPatternPoint {
  angleDeg: number;
  ePlaneDbi: number;
  hPlaneDbi: number;
  arrayFactorDb: number;
}

export interface CadRfGeometryFeatures {
  isCustomCad: boolean;
  elementCount: number;
  patchWidthMm: number;
  patchLengthMm: number;
  substrateThicknessMm: number;
  elementSpacingMm: number;
  derivedResFreqGhz: number;
}

export interface VolumetricSummary {
  maxTempC: number;
  minTempC: number;
  avgTempC: number;
  maxVelocityMs: number;
  pressureDropPa: number;
  thermalResistanceRth: number; // °C/W
  resonantFreqGhz: number;
  minS11Db: number;
  bandwidthMhz: number;
  radiationEfficiencyPct: number;
  reynoldsNumber: number;
  nusseltNumber: number;
  /** Compact 3D flattened grid (nx * ny * nz) of temperatures in °C */
  gridDims: [number, number, number];
  tempFieldSliceXY: number[]; // nx * nz at mid-plane
  velocitySliceXY: number[]; // nx * nz magnitude m/s
  rfFieldSliceXY: number[]; // nx * nz in dB
  domainBounds?: {
    min: [number, number, number];
    max: [number, number, number];
  };
  cadRfFeatures?: CadRfGeometryFeatures;
  radiationPattern?: RadiationPatternPoint[];
  peakGainDbi?: number;
  beamwidthDeg?: number;
  sidelobeLevelDb?: number;
  steerAngleDeg?: number;
  designChecks?: {
    s11Pass: boolean;
    vswrPass: boolean;
    thermalPass: boolean;
    maxTempLimitC: number;
  };
}

export interface SimulationScenario {
  id: string;
  projectId: string;
  name: string;
  description: string;
  isBaseline: boolean;
  boundaryConditions: BoundaryConditions;
  meshSettings: MeshSettings;
  solverConfig: SolverConfig;
  scriptCode: string;
  createdAt: string;
}

export interface SimulationRunRecord {
  id: string;
  projectId: string;
  scenarioId: string;
  scenarioName: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  algorithm: SolverAlgorithm;
  iterationsCompleted: number;
  maxIterations: number;
  finalResidual: number;
  durationMs: number;
  convergenceHistory: ConvergencePoint[];
  sParameters: SParameterPoint[];
  summary: VolumetricSummary;
  rustfsFieldKey?: string;
  createdAt: string;
}

export interface TessellatedMeshPart {
  partId: string;
  name: string;
  color?: [number, number, number];
  positions: number[];
  normals: number[];
  indices: number[];
}

export interface TessellatedCadPayload {
  assetId: string;
  fileName: string;
  boundingBox: {
    min: [number, number, number];
    max: [number, number, number];
  };
  meshes: TessellatedMeshPart[];
}

export interface CadAssetRecord {
  id: string;
  projectId: string;
  fileName: string;
  format: 'step' | 'iges' | 'stl' | 'obj' | 'glb' | 'procedural';
  sizeBytes: number;
  triangleCount: number;
  rustfsKey: string;
  meshJsonKey?: string;
  sha256: string;
  boundingBox: {
    min: [number, number, number];
    max: [number, number, number];
  };
  parts: CadPartNode[];
  createdAt: string;
}

export interface SimulationProject {
  id: string;
  name: string;
  description: string;
  activeWorkflowStep: WorkflowStep;
  activeScenarioId: string;
  activeCadAssetId?: string | null;
  parts: CadPartNode[];
  visualization: VisualizationSettings;
  cameraState: {
    position: [number, number, number];
    target: [number, number, number];
  };
  createdAt: string;
  updatedAt: string;
}

export interface ProbeReading {
  xMm: number;
  yMm: number;
  zMm: number;
  partName: string;
  tempC: number;
  velocityMs: number;
  pressurePa: number;
  eFieldDb: number;
  eFieldVm: number;
  customExprValue?: number;
}
