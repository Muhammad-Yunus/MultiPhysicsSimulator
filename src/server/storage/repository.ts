import { desc, eq } from 'drizzle-orm';
import fs from 'fs';
import path from 'path';
import { getDb, getPgPool } from '../../db/index.ts';
import {
  cadAssets,
  materials,
  projects,
  simulationRuns,
  simulationScenarios,
  workspaces,
} from '../../db/schema.ts';
import type {
  BoundaryConditions,
  CadAssetRecord,
  CadPartNode,
  MaterialRecord,
  MeshSettings,
  SimulationProject,
  SimulationRunRecord,
  SimulationScenario,
  SolverConfig,
  VisualizationSettings,
} from '../../shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STORE_FILE = path.join(DATA_DIR, 'multiphysics-sim-store.json');

export const BUILTIN_MATERIALS: MaterialRecord[] = [
  {
    id: 'mat-copper',
    name: 'Copper',
    category: 'conductor',
    thermalConductivity: 400,
    density: 8960,
    specificHeat: 385,
    relativePermittivity: 1.0,
    lossTangent: 0.02,
    electricalConductivity: 5.96e7,
    colorHex: '#D97736',
    isBuiltin: true,
  },
  {
    id: 'mat-aluminum-6061',
    name: 'Aluminum 6061',
    category: 'conductor',
    thermalConductivity: 167,
    density: 2700,
    specificHeat: 896,
    relativePermittivity: 1.0,
    lossTangent: 0.0004,
    electricalConductivity: 2.5e7,
    colorHex: '#A8B3C2',
    isBuiltin: true,
  },
  {
    id: 'mat-fr4',
    name: 'FR4 Epoxy',
    category: 'dielectric',
    thermalConductivity: 0.29,
    density: 1850,
    specificHeat: 1100,
    relativePermittivity: 4.4,
    lossTangent: 0.02,
    electricalConductivity: 1e-12,
    colorHex: '#2E7D32',
    isBuiltin: true,
  },
  {
    id: 'mat-rogers-ro4003c',
    name: 'Rogers RO4003C',
    category: 'dielectric',
    thermalConductivity: 0.71,
    density: 1790,
    specificHeat: 930,
    relativePermittivity: 3.55,
    lossTangent: 0.0027,
    electricalConductivity: 1e-14,
    colorHex: '#3B6E5C',
    isBuiltin: true,
  },
  {
    id: 'mat-anodized-al',
    name: 'Anodized Al 5052',
    category: 'conductor',
    thermalConductivity: 138,
    density: 2680,
    specificHeat: 880,
    relativePermittivity: 1.0,
    lossTangent: 0.001,
    electricalConductivity: 2.0e7,
    colorHex: '#4A5260',
    isBuiltin: true,
  },
  {
    id: 'mat-air',
    name: 'Air (28°C)',
    category: 'fluid',
    thermalConductivity: 0.0262,
    density: 1.17,
    specificHeat: 1005,
    relativePermittivity: 1.0006,
    lossTangent: 0.0,
    electricalConductivity: 0,
    colorHex: '#38BDF8',
    isBuiltin: true,
  },
  {
    id: 'mat-tim-pad',
    name: 'Silicone TIM Pad',
    category: 'tim',
    thermalConductivity: 6.5,
    density: 2400,
    specificHeat: 1050,
    relativePermittivity: 3.2,
    lossTangent: 0.015,
    electricalConductivity: 1e-11,
    colorHex: '#64748B',
    isBuiltin: true,
  },
];

export const DEFAULT_PARTS: CadPartNode[] = [
  {
    id: 'part-enclosure',
    name: 'Enclosure',
    role: 'enclosure',
    materialId: 'mat-anodized-al',
    visible: true,
    isolated: false,
    boundingBox: { min: [-110, -24, -100], max: [110, 24, 100] },
    triangleCount: 28400,
  },
  {
    id: 'part-pcb',
    name: 'PCB_Main',
    role: 'pcb',
    materialId: 'mat-copper',
    visible: true,
    isolated: false,
    boundingBox: { min: [-96, -10, -86], max: [96, -6, 86] },
    triangleCount: 18250,
  },
  {
    id: 'part-heatsink',
    name: 'Heatsink_Al',
    role: 'heatsink',
    materialId: 'mat-aluminum-6061',
    visible: true,
    isolated: false,
    boundingBox: { min: [-36, -4, -34], max: [26, 20, 32] },
    triangleCount: 14680,
  },
  {
    id: 'part-fan',
    name: 'Fan_Inlet',
    role: 'fan',
    materialId: 'mat-air',
    visible: true,
    isolated: false,
    boundingBox: { min: [-32, -2, -88], max: [32, 22, -44] },
    triangleCount: 21400,
  },
];

export const DEFAULT_BOUNDARY_CONDITIONS: BoundaryConditions = {
  airflowCfm: 12.5,
  airflowDirection: '+z',
  inletTempC: 28,
  ambientTempC: 25,
  heatDissipationW: 15,
  rfPortImpedanceOhm: 50,
  rfFreqStartGhz: 2.4,
  rfFreqEndGhz: 2.5,
  rfCenterFreqGhz: 2.45,
  rfInputPowerDbm: 20,
  rfBeamSteerDeg: 0,
  buoyancyEnabled: true,
  fanCurve: [
    { cfm: 0, staticPressurePa: 48 },
    { cfm: 6.0, staticPressurePa: 36 },
    { cfm: 12.5, staticPressurePa: 22 },
    { cfm: 18.0, staticPressurePa: 11 },
    { cfm: 24.0, staticPressurePa: 0 },
  ],
};

export const DEFAULT_MESH_SETTINGS: MeshSettings = {
  resolution: 'fine',
  nx: 48,
  ny: 24,
  nz: 44,
  cellCount: 1240000,
  cellCountLabel: '1.24M',
  targetElementSizeMm: 1.8,
  boundaryLayerCount: 4,
  adaptiveRefinement: true,
  meshGenerated: true,
};

export const DEFAULT_SOLVER_CONFIG: SolverConfig = {
  algorithm: 'LBM_D3Q19',
  discretization: 'second_order_central',
  maxIterations: 500,
  targetResidual: 1e-5,
  relaxationFactor: 0.72,
  courantNumber: 0.45,
  rfCoupledHeating: true,
};

export const DEFAULT_VISUALIZATION: VisualizationSettings = {
  streamlines: true,
  surfaceTemp: true,
  rfField: true,
  meshWireframe: false,
  sectionCut: false,
  sectionCutPos: 0,
  tempMinC: 28,
  tempMaxC: 82,
  rfMinDb: -30,
  rfMaxDb: 0,
  customExpression: 'T_local',
};

export const DEFAULT_SCRIPT = `// Multi Physics Simulator Parametric & Physics Hook Script
// Available API: sim.setAirflow(cfm), sim.setHeatLoad(w),
// sim.setAmbientTemp(c), sim.setFreqRange(f1, f2), sim.runSweep(param, values)

function fanRPM(t) {
  // Smooth ramp up to nominal 3800 RPM for 12.5 CFM
  return 3800 * (1 - Math.exp(-t / 0.8));
}

function heatSourceQ(x, y, z) {
  // Localized 15W die hotspot under Heatsink_Al + RF PA losses
  const r2 = (x * x + z * z);
  return 15.0 * Math.exp(-r2 / 420.0);
}

// Custom post-processing expression rendered in 3D & summary
const Rth = (metrics.maxTempC - bc.ambientTempC) / bc.heatDissipationW;
log("Computed Thermal Resistance R_th = " + Rth.toFixed(3) + " C/W");
log("Resonant S11 Dip = " + metrics.minS11Db.toFixed(2) + " dB @ " + metrics.resonantFreqGhz.toFixed(3) + " GHz");
`;

interface LocalStoreData {
  projects: SimulationProject[];
  cadAssets: CadAssetRecord[];
  materials: MaterialRecord[];
  scenarios: SimulationScenario[];
  runs: SimulationRunRecord[];
}

function buildSeedConvergence(maxIter = 500, targetIter = 420) {
  const pts = [];
  for (let i = 0; i <= targetIter; i += 10) {
    const t = i / targetIter;
    const residual = Math.max(1.4e-5, 100 * Math.exp(-9.4 * Math.pow(t, 0.78)));
    pts.push({
      iteration: i === 0 ? 1 : i,
      residual: Number(residual.toExponential(3)),
      continuityResidual: Number((residual * 0.82).toExponential(3)),
      energyResidual: Number((residual * 0.45).toExponential(3)),
      maxTempC: Number((28 + 50.4 * (1 - Math.exp(-4.2 * t))).toFixed(2)),
      courant: Number((0.42 + 0.03 * Math.sin(t * 6)).toFixed(3)),
    });
  }
  return pts;
}

function buildSeedSParams(centerFreq = 2.45, er = 4.4, lossTan = 0.02, z0 = 50) {
  const pts = [];
  const fRes = centerFreq * Math.sqrt(4.4 / er);
  const bw = 0.085 * (1 + lossTan * 8);
  const impedancePenalty = Math.abs(z0 - 50) * 0.28;
  for (let f = 1.0; f <= 3.001; f += 0.025) {
    const delta = (f - fRes) / bw;
    const lorentz = 1 / (1 + delta * delta * 3.8);
    const s11Db = Math.min(-0.6, -1.8 - (34.2 - impedancePenalty) * Math.pow(lorentz, 1.35));
    const s11Lin = Math.pow(10, s11Db / 20);
    const s21Db = Math.max(-28, -22 * (1 - lorentz * 0.88) - lossTan * 22);
    const vswr = (1 + s11Lin) / Math.max(0.01, 1 - s11Lin);
    pts.push({
      freqGhz: Number(f.toFixed(3)),
      s11Db: Number(s11Db.toFixed(2)),
      s21Db: Number(s21Db.toFixed(2)),
      vswr: Number(Math.min(12, vswr).toFixed(2)),
      realZ: Number((z0 * (1 + 0.35 * delta * lorentz)).toFixed(2)),
      imagZ: Number((-z0 * 0.65 * delta).toFixed(2)),
    });
  }
  return pts;
}

function createInitialStore(): LocalStoreData {
  const now = new Date().toISOString();
  const projectId = 'proj-panel-thermal-rf-v1';
  const baselineId = 'scen-baseline-125cfm';
  const fanFailureId = 'scen-fan-failure-natconv';
  const highAmbientId = 'scen-high-ambient-45c';

  const seedSummary = {
    maxTempC: 78.4,
    minTempC: 28.0,
    avgTempC: 44.6,
    maxVelocityMs: 4.18,
    pressureDropPa: 21.4,
    thermalResistanceRth: 3.56,
    resonantFreqGhz: 2.45,
    minS11Db: -36.0,
    bandwidthMhz: 112,
    radiationEfficiencyPct: 86.4,
    reynoldsNumber: 6840,
    nusseltNumber: 28.7,
    gridDims: [48, 24, 44] as [number, number, number],
    tempFieldSliceXY: [],
    velocitySliceXY: [],
    rfFieldSliceXY: [],
  };

  return {
    projects: [
      {
        id: projectId,
        name: 'Panel_Thermal_RF_v1',
        description:
          '2.45 GHz RF transceiver module enclosure with 15W SoC heatsink and 12.5 CFM forced convection fan.',
        activeWorkflowStep: 'material_bc',
        activeScenarioId: baselineId,
        activeCadAssetId: null,
        parts: DEFAULT_PARTS,
        visualization: DEFAULT_VISUALIZATION,
        cameraState: {
          position: [230, 185, 235],
          target: [0, 0, 0],
        },
        createdAt: now,
        updatedAt: now,
      },
    ],
    cadAssets: [
      {
        id: 'asset-panel-step',
        projectId,
        fileName: 'Panel_Thermal_RF_Assembly.step',
        format: 'step',
        sizeBytes: 2486910,
        triangleCount: 82730,
        rustfsKey: 'projects/proj-panel-thermal-rf-v1/cad/Panel_Thermal_RF_Assembly.step',
        sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        boundingBox: { min: [-110, -24, -100], max: [110, 24, 100] },
        parts: DEFAULT_PARTS,
        createdAt: now,
      },
    ],
    materials: [...BUILTIN_MATERIALS],
    scenarios: [
      {
        id: baselineId,
        projectId,
        name: 'Baseline 12.5 CFM (28°C)',
        description: 'Nominal forced-air cooling with 15W heat load and 2.45 GHz microstrip feed.',
        isBaseline: true,
        boundaryConditions: DEFAULT_BOUNDARY_CONDITIONS,
        meshSettings: DEFAULT_MESH_SETTINGS,
        solverConfig: DEFAULT_SOLVER_CONFIG,
        scriptCode: DEFAULT_SCRIPT,
        createdAt: now,
      },
      {
        id: fanFailureId,
        projectId,
        name: 'Fan Failure (Natural Convection)',
        description: 'Zero-CFM rotor stall condition with Boussinesq buoyancy natural convection.',
        isBaseline: false,
        boundaryConditions: {
          ...DEFAULT_BOUNDARY_CONDITIONS,
          airflowCfm: 0.2,
          buoyancyEnabled: true,
        },
        meshSettings: DEFAULT_MESH_SETTINGS,
        solverConfig: { ...DEFAULT_SOLVER_CONFIG, algorithm: 'FVM_K_OMEGA_SST' },
        scriptCode: DEFAULT_SCRIPT,
        createdAt: now,
      },
      {
        id: highAmbientId,
        projectId,
        name: 'High Ambient 45°C + 2.45 GHz',
        description: 'Industrial hot-cabinet stress test at 45°C inlet and coupled RF dielectric heating.',
        isBaseline: false,
        boundaryConditions: {
          ...DEFAULT_BOUNDARY_CONDITIONS,
          inletTempC: 45,
          ambientTempC: 45,
          airflowCfm: 16.0,
          rfInputPowerDbm: 27,
        },
        meshSettings: DEFAULT_MESH_SETTINGS,
        solverConfig: { ...DEFAULT_SOLVER_CONFIG, algorithm: 'FDTD_RF_CHT' },
        scriptCode: DEFAULT_SCRIPT,
        createdAt: now,
      },
    ],
    runs: [
      {
        id: 'run-seed-baseline-01',
        projectId,
        scenarioId: baselineId,
        scenarioName: 'Baseline 12.5 CFM (28°C)',
        status: 'completed',
        algorithm: 'LBM_D3Q19',
        iterationsCompleted: 420,
        maxIterations: 500,
        finalResidual: 1.4e-5,
        durationMs: 1840,
        convergenceHistory: buildSeedConvergence(500, 420),
        sParameters: buildSeedSParams(2.45, 4.4, 0.02, 50),
        summary: seedSummary,
        rustfsFieldKey: 'projects/proj-panel-thermal-rf-v1/runs/run-seed-baseline-01/fields.json',
        createdAt: now,
      },
    ],
  };
}

class LocalRepository {
  private data: LocalStoreData;

  constructor() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(STORE_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf-8')) as LocalStoreData;
        this.data = parsed;
      } catch {
        this.data = createInitialStore();
        this.flush();
      }
    } else {
      this.data = createInitialStore();
      this.flush();
    }
  }

  private flush() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STORE_FILE, JSON.stringify(this.data, null, 2), 'utf-8');
  }

  private async ensurePostgresSchema() {
    const pool = getPgPool();
    if (!pool) return;
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        uid TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL,
        display_name TEXT NOT NULL DEFAULT 'Lead Thermal Engineer',
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        owner_uid TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        active_workflow_step TEXT NOT NULL DEFAULT 'material_bc',
        active_scenario_id TEXT NOT NULL,
        active_cad_asset_id TEXT,
        parts JSONB NOT NULL,
        visualization JSONB NOT NULL,
        camera_state JSONB NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
      ALTER TABLE projects ADD COLUMN IF NOT EXISTS active_cad_asset_id TEXT;
      CREATE INDEX IF NOT EXISTS idx_projects_workspace ON projects(workspace_id);
      CREATE TABLE IF NOT EXISTS cad_assets (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        file_name TEXT NOT NULL,
        format TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        triangle_count INTEGER NOT NULL,
        rustfs_key TEXT NOT NULL,
        mesh_json_key TEXT,
        sha256 TEXT NOT NULL,
        bounding_box JSONB NOT NULL,
        parts JSONB NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
      ALTER TABLE cad_assets ADD COLUMN IF NOT EXISTS mesh_json_key TEXT;
      CREATE INDEX IF NOT EXISTS idx_cad_assets_project ON cad_assets(project_id);
      CREATE TABLE IF NOT EXISTS materials (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        thermal_conductivity DOUBLE PRECISION NOT NULL,
        density DOUBLE PRECISION NOT NULL,
        specific_heat DOUBLE PRECISION NOT NULL,
        relative_permittivity DOUBLE PRECISION NOT NULL,
        loss_tangent DOUBLE PRECISION NOT NULL,
        electrical_conductivity DOUBLE PRECISION NOT NULL,
        color_hex TEXT NOT NULL,
        is_builtin BOOLEAN NOT NULL DEFAULT FALSE
      );
      CREATE TABLE IF NOT EXISTS simulation_scenarios (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        is_baseline BOOLEAN NOT NULL DEFAULT FALSE,
        boundary_conditions JSONB NOT NULL,
        mesh_settings JSONB NOT NULL,
        solver_config JSONB NOT NULL,
        script_code TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_scenarios_project ON simulation_scenarios(project_id);
      CREATE TABLE IF NOT EXISTS simulation_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        scenario_id TEXT NOT NULL REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
        scenario_name TEXT NOT NULL,
        status TEXT NOT NULL,
        algorithm TEXT NOT NULL,
        iterations_completed INTEGER NOT NULL,
        max_iterations INTEGER NOT NULL,
        final_residual DOUBLE PRECISION NOT NULL,
        duration_ms INTEGER NOT NULL,
        convergence_history JSONB NOT NULL,
        s_parameters JSONB NOT NULL,
        summary JSONB NOT NULL,
        rustfs_field_key TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_runs_project ON simulation_runs(project_id);
      CREATE INDEX IF NOT EXISTS idx_runs_scenario ON simulation_runs(scenario_id);
    `);
  }

  async bootstrap() {
    const db = getDb();
    if (db) {
      try {
        await this.ensurePostgresSchema();
        const existingProjects = await db.select().from(projects);
        if (existingProjects.length === 0) {
          const seed = createInitialStore();
          await db
            .insert(workspaces)
            .values({ id: 'ws-default', ownerUid: 'local-engineer', name: 'Default Workspace' })
            .onConflictDoNothing();
          for (const mat of seed.materials) {
            await db.insert(materials).values(mat).onConflictDoNothing();
          }
          for (const proj of seed.projects) {
            await db
              .insert(projects)
              .values({
                id: proj.id,
                workspaceId: 'ws-default',
                name: proj.name,
                description: proj.description,
                activeWorkflowStep: proj.activeWorkflowStep,
                activeScenarioId: proj.activeScenarioId,
                activeCadAssetId: proj.activeCadAssetId ?? null,
                parts: proj.parts,
                visualization: proj.visualization,
                cameraState: proj.cameraState,
              })
              .onConflictDoNothing();
          }
          for (const asset of seed.cadAssets) {
            await db
              .insert(cadAssets)
              .values({
                id: asset.id,
                projectId: asset.projectId,
                fileName: asset.fileName,
                format: asset.format,
                sizeBytes: asset.sizeBytes,
                triangleCount: asset.triangleCount,
                rustfsKey: asset.rustfsKey,
                meshJsonKey: asset.meshJsonKey ?? null,
                sha256: asset.sha256,
                boundingBox: asset.boundingBox,
                parts: asset.parts,
              })
              .onConflictDoNothing();
          }
          for (const scen of seed.scenarios) {
            await db
              .insert(simulationScenarios)
              .values({
                id: scen.id,
                projectId: scen.projectId,
                name: scen.name,
                description: scen.description,
                isBaseline: scen.isBaseline,
                boundaryConditions: scen.boundaryConditions,
                meshSettings: scen.meshSettings,
                solverConfig: scen.solverConfig,
                scriptCode: scen.scriptCode,
              })
              .onConflictDoNothing();
          }
          for (const run of seed.runs) {
            await db
              .insert(simulationRuns)
              .values({
                id: run.id,
                projectId: run.projectId,
                scenarioId: run.scenarioId,
                scenarioName: run.scenarioName,
                status: run.status,
                algorithm: run.algorithm,
                iterationsCompleted: run.iterationsCompleted,
                maxIterations: run.maxIterations,
                finalResidual: run.finalResidual,
                durationMs: run.durationMs,
                convergenceHistory: run.convergenceHistory,
                sParameters: run.sParameters,
                summary: run.summary,
                rustfsFieldKey: run.rustfsFieldKey,
              })
              .onConflictDoNothing();
          }
        }
      } catch (err) {
        console.warn('Postgres bootstrap unavailable, using local store:', err);
      }
    }
  }

  async listProjects(): Promise<SimulationProject[]> {
    const db = getDb();
    if (db) {
      try {
        const rows = await db.select().from(projects).orderBy(desc(projects.updatedAt));
        if (rows.length > 0) {
          return rows.map((r) => ({
            id: r.id,
            name: r.name,
            description: r.description,
            activeWorkflowStep: r.activeWorkflowStep as SimulationProject['activeWorkflowStep'],
            activeScenarioId: r.activeScenarioId,
            activeCadAssetId: r.activeCadAssetId ?? null,
            parts: r.parts,
            visualization: r.visualization,
            cameraState: r.cameraState,
            createdAt: r.createdAt.toISOString(),
            updatedAt: r.updatedAt.toISOString(),
          }));
        }
      } catch {
        // fallback to local
      }
    }
    return this.data.projects;
  }

  async getProjectBundle(projectId: string) {
    const db = getDb();
    if (db) {
      try {
        const [proj] = await db.select().from(projects).where(eq(projects.id, projectId));
        if (proj) {
          const [mats, scens, assets, runs] = await Promise.all([
            db.select().from(materials),
            db.select().from(simulationScenarios).where(eq(simulationScenarios.projectId, projectId)),
            db
              .select()
              .from(cadAssets)
              .where(eq(cadAssets.projectId, projectId))
              .orderBy(desc(cadAssets.createdAt)),
            db
              .select()
              .from(simulationRuns)
              .where(eq(simulationRuns.projectId, projectId))
              .orderBy(desc(simulationRuns.createdAt)),
          ]);
          return {
            project: {
              id: proj.id,
              name: proj.name,
              description: proj.description,
              activeWorkflowStep: proj.activeWorkflowStep as SimulationProject['activeWorkflowStep'],
              activeScenarioId: proj.activeScenarioId,
              activeCadAssetId: proj.activeCadAssetId ?? null,
              parts: proj.parts,
              visualization: proj.visualization,
              cameraState: proj.cameraState,
              createdAt: proj.createdAt.toISOString(),
              updatedAt: proj.updatedAt.toISOString(),
            },
            materials: mats as MaterialRecord[],
            scenarios: scens.map((s) => ({
              ...s,
              createdAt: s.createdAt.toISOString(),
            })) as SimulationScenario[],
            cadAssets: assets.map((a) => ({
              ...a,
              meshJsonKey: a.meshJsonKey ?? undefined,
              format: a.format as CadAssetRecord['format'],
              createdAt: a.createdAt.toISOString(),
            })),
            runs: runs.map((r) => ({
              ...r,
              status: r.status as SimulationRunRecord['status'],
              algorithm: r.algorithm as SimulationRunRecord['algorithm'],
              rustfsFieldKey: r.rustfsFieldKey ?? undefined,
              createdAt: r.createdAt.toISOString(),
            })),
          };
        }
      } catch {
        // fallback
      }
    }

    const project = this.data.projects.find((p) => p.id === projectId) || this.data.projects[0];
    return {
      project,
      materials: this.data.materials,
      scenarios: this.data.scenarios.filter((s) => s.projectId === project.id),
      cadAssets: this.data.cadAssets.filter((a) => a.projectId === project.id),
      runs: this.data.runs
        .filter((r) => r.projectId === project.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    };
  }

  async updateProject(projectId: string, patch: Partial<SimulationProject>): Promise<SimulationProject | null> {
    const db = getDb();
    if (db) {
      try {
        const [updated] = await db
          .update(projects)
          .set({
            ...(patch.name !== undefined ? { name: patch.name } : {}),
            ...(patch.description !== undefined ? { description: patch.description } : {}),
            ...(patch.activeWorkflowStep !== undefined
              ? { activeWorkflowStep: patch.activeWorkflowStep }
              : {}),
            ...(patch.activeScenarioId !== undefined
              ? { activeScenarioId: patch.activeScenarioId }
              : {}),
            ...(patch.activeCadAssetId !== undefined
              ? { activeCadAssetId: patch.activeCadAssetId }
              : {}),
            ...(patch.parts !== undefined ? { parts: patch.parts } : {}),
            ...(patch.visualization !== undefined ? { visualization: patch.visualization } : {}),
            ...(patch.cameraState !== undefined ? { cameraState: patch.cameraState } : {}),
            updatedAt: new Date(),
          })
          .where(eq(projects.id, projectId))
          .returning();
        if (updated) {
          return {
            id: updated.id,
            name: updated.name,
            description: updated.description,
            activeWorkflowStep: updated.activeWorkflowStep as SimulationProject['activeWorkflowStep'],
            activeScenarioId: updated.activeScenarioId,
            activeCadAssetId: updated.activeCadAssetId ?? null,
            parts: updated.parts,
            visualization: updated.visualization,
            cameraState: updated.cameraState,
            createdAt: updated.createdAt.toISOString(),
            updatedAt: updated.updatedAt.toISOString(),
          };
        }
      } catch {
        // fallback
      }
    }

    const idx = this.data.projects.findIndex((p) => p.id === projectId);
    if (idx === -1) return null;
    this.data.projects[idx] = {
      ...this.data.projects[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.flush();
    return this.data.projects[idx];
  }

  async createProject(name: string, description = ''): Promise<SimulationProject> {
    const now = new Date().toISOString();
    const projectId = `proj-${Date.now()}`;
    const baselineId = `scen-${Date.now()}`;
    const newProject: SimulationProject = {
      id: projectId,
      name,
      description: description || 'Custom 3D Multiphysics CFD & RF Project',
      activeWorkflowStep: 'import_cad',
      activeScenarioId: baselineId,
      activeCadAssetId: null,
      parts: DEFAULT_PARTS,
      visualization: DEFAULT_VISUALIZATION,
      cameraState: { position: [230, 185, 235], target: [0, 0, 0] },
      createdAt: now,
      updatedAt: now,
    };
    const newScenario: SimulationScenario = {
      id: baselineId,
      projectId,
      name: 'Baseline Scenario',
      description: 'Initial CFD & RF setup',
      isBaseline: true,
      boundaryConditions: DEFAULT_BOUNDARY_CONDITIONS,
      meshSettings: DEFAULT_MESH_SETTINGS,
      solverConfig: DEFAULT_SOLVER_CONFIG,
      scriptCode: DEFAULT_SCRIPT,
      createdAt: now,
    };

    const db = getDb();
    if (db) {
      try {
        await db.insert(projects).values({
          id: newProject.id,
          workspaceId: 'ws-default',
          name: newProject.name,
          description: newProject.description,
          activeWorkflowStep: newProject.activeWorkflowStep,
          activeScenarioId: newProject.activeScenarioId,
          activeCadAssetId: null,
          parts: newProject.parts,
          visualization: newProject.visualization,
          cameraState: newProject.cameraState,
        });
        await db.insert(simulationScenarios).values({
          id: newScenario.id,
          projectId: newScenario.projectId,
          name: newScenario.name,
          description: newScenario.description,
          isBaseline: newScenario.isBaseline,
          boundaryConditions: newScenario.boundaryConditions,
          meshSettings: newScenario.meshSettings,
          solverConfig: newScenario.solverConfig,
          scriptCode: newScenario.scriptCode,
        });
        return newProject;
      } catch {
        // fallback
      }
    }

    this.data.projects.unshift(newProject);
    this.data.scenarios.push(newScenario);
    this.flush();
    return newProject;
  }

  async upsertMaterial(material: MaterialRecord): Promise<MaterialRecord> {
    const db = getDb();
    if (db) {
      try {
        await db
          .insert(materials)
          .values(material)
          .onConflictDoUpdate({
            target: materials.id,
            set: {
              name: material.name,
              category: material.category,
              thermalConductivity: material.thermalConductivity,
              density: material.density,
              specificHeat: material.specificHeat,
              relativePermittivity: material.relativePermittivity,
              lossTangent: material.lossTangent,
              electricalConductivity: material.electricalConductivity,
              colorHex: material.colorHex,
            },
          });
        return material;
      } catch {
        // fallback
      }
    }

    const idx = this.data.materials.findIndex((m) => m.id === material.id);
    if (idx === -1) {
      this.data.materials.push(material);
    } else {
      this.data.materials[idx] = material;
    }
    this.flush();
    return material;
  }

  async createScenario(scenario: SimulationScenario): Promise<SimulationScenario> {
    const db = getDb();
    if (db) {
      try {
        await db.insert(simulationScenarios).values({
          id: scenario.id,
          projectId: scenario.projectId,
          name: scenario.name,
          description: scenario.description,
          isBaseline: scenario.isBaseline,
          boundaryConditions: scenario.boundaryConditions,
          meshSettings: scenario.meshSettings,
          solverConfig: scenario.solverConfig,
          scriptCode: scenario.scriptCode,
        });
        return scenario;
      } catch {
        // fallback
      }
    }

    this.data.scenarios.push(scenario);
    this.flush();
    return scenario;
  }

  async updateScenario(
    scenarioId: string,
    patch: Partial<SimulationScenario>
  ): Promise<SimulationScenario | null> {
    const db = getDb();
    if (db) {
      try {
        const [updated] = await db
          .update(simulationScenarios)
          .set({
            ...(patch.name !== undefined ? { name: patch.name } : {}),
            ...(patch.description !== undefined ? { description: patch.description } : {}),
            ...(patch.boundaryConditions !== undefined
              ? { boundaryConditions: patch.boundaryConditions }
              : {}),
            ...(patch.meshSettings !== undefined ? { meshSettings: patch.meshSettings } : {}),
            ...(patch.solverConfig !== undefined ? { solverConfig: patch.solverConfig } : {}),
            ...(patch.scriptCode !== undefined ? { scriptCode: patch.scriptCode } : {}),
          })
          .where(eq(simulationScenarios.id, scenarioId))
          .returning();
        if (updated) {
          return {
            ...updated,
            createdAt: updated.createdAt.toISOString(),
          } as SimulationScenario;
        }
      } catch {
        // fallback
      }
    }

    const idx = this.data.scenarios.findIndex((s) => s.id === scenarioId);
    if (idx === -1) return null;
    this.data.scenarios[idx] = { ...this.data.scenarios[idx], ...patch };
    this.flush();
    return this.data.scenarios[idx];
  }

  async saveCadAsset(asset: CadAssetRecord): Promise<CadAssetRecord> {
    const db = getDb();
    if (db) {
      try {
        await db.insert(cadAssets).values({
          id: asset.id,
          projectId: asset.projectId,
          fileName: asset.fileName,
          format: asset.format,
          sizeBytes: asset.sizeBytes,
          triangleCount: asset.triangleCount,
          rustfsKey: asset.rustfsKey,
          meshJsonKey: asset.meshJsonKey ?? null,
          sha256: asset.sha256,
          boundingBox: asset.boundingBox,
          parts: asset.parts,
        });
        return asset;
      } catch {
        // fallback
      }
    }

    this.data.cadAssets.unshift(asset);
    this.flush();
    return asset;
  }

  async saveSimulationRun(run: SimulationRunRecord): Promise<SimulationRunRecord> {
    const db = getDb();
    if (db) {
      try {
        await db
          .insert(simulationRuns)
          .values({
            id: run.id,
            projectId: run.projectId,
            scenarioId: run.scenarioId,
            scenarioName: run.scenarioName,
            status: run.status,
            algorithm: run.algorithm,
            iterationsCompleted: run.iterationsCompleted,
            maxIterations: run.maxIterations,
            finalResidual: run.finalResidual,
            durationMs: run.durationMs,
            convergenceHistory: run.convergenceHistory,
            sParameters: run.sParameters,
            summary: run.summary,
            rustfsFieldKey: run.rustfsFieldKey,
          })
          .onConflictDoUpdate({
            target: simulationRuns.id,
            set: {
              status: run.status,
              iterationsCompleted: run.iterationsCompleted,
              finalResidual: run.finalResidual,
              durationMs: run.durationMs,
              convergenceHistory: run.convergenceHistory,
              sParameters: run.sParameters,
              summary: run.summary,
              rustfsFieldKey: run.rustfsFieldKey,
            },
          });
        return run;
      } catch {
        // fallback
      }
    }

    const idx = this.data.runs.findIndex((r) => r.id === run.id);
    if (idx === -1) {
      this.data.runs.unshift(run);
    } else {
      this.data.runs[idx] = run;
    }
    if (this.data.runs.length > 50) {
      this.data.runs = this.data.runs.slice(0, 50);
    }
    this.flush();
    return run;
  }
}

export const repository = new LocalRepository();
