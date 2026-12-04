import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type {
  BoundaryConditions,
  CadPartNode,
  ConvergencePoint,
  MeshSettings,
  SParameterPoint,
  SolverConfig,
  VisualizationSettings,
  VolumetricSummary,
} from '../shared/types.ts';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default('Lead Thermal Engineer'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const workspaces = pgTable('workspaces', {
  id: text('id').primaryKey(),
  ownerUid: text('owner_uid').notNull(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const projects = pgTable(
  'projects',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    activeWorkflowStep: text('active_workflow_step').notNull().default('material_bc'),
    activeScenarioId: text('active_scenario_id').notNull(),
    activeCadAssetId: text('active_cad_asset_id'),
    parts: jsonb('parts').$type<CadPartNode[]>().notNull(),
    visualization: jsonb('visualization').$type<VisualizationSettings>().notNull(),
    cameraState: jsonb('camera_state')
      .$type<{ position: [number, number, number]; target: [number, number, number] }>()
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_projects_workspace').on(table.workspaceId)]
);

export const cadAssets = pgTable(
  'cad_assets',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    fileName: text('file_name').notNull(),
    format: text('format').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    triangleCount: integer('triangle_count').notNull(),
    rustfsKey: text('rustfs_key').notNull(),
    meshJsonKey: text('mesh_json_key'),
    sha256: text('sha256').notNull(),
    boundingBox: jsonb('bounding_box')
      .$type<{ min: [number, number, number]; max: [number, number, number] }>()
      .notNull(),
    parts: jsonb('parts').$type<CadPartNode[]>().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_cad_assets_project').on(table.projectId)]
);

export const materials = pgTable('materials', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  thermalConductivity: doublePrecision('thermal_conductivity').notNull(),
  density: doublePrecision('density').notNull(),
  specificHeat: doublePrecision('specific_heat').notNull(),
  relativePermittivity: doublePrecision('relative_permittivity').notNull(),
  lossTangent: doublePrecision('loss_tangent').notNull(),
  electricalConductivity: doublePrecision('electrical_conductivity').notNull(),
  colorHex: text('color_hex').notNull(),
  isBuiltin: boolean('is_builtin').notNull().default(false),
});

export const simulationScenarios = pgTable(
  'simulation_scenarios',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    isBaseline: boolean('is_baseline').notNull().default(false),
    boundaryConditions: jsonb('boundary_conditions').$type<BoundaryConditions>().notNull(),
    meshSettings: jsonb('mesh_settings').$type<MeshSettings>().notNull(),
    solverConfig: jsonb('solver_config').$type<SolverConfig>().notNull(),
    scriptCode: text('script_code').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_scenarios_project').on(table.projectId)]
);

export const simulationRuns = pgTable(
  'simulation_runs',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    scenarioId: text('scenario_id')
      .references(() => simulationScenarios.id, { onDelete: 'cascade' })
      .notNull(),
    scenarioName: text('scenario_name').notNull(),
    status: text('status').notNull(),
    algorithm: text('algorithm').notNull(),
    iterationsCompleted: integer('iterations_completed').notNull(),
    maxIterations: integer('max_iterations').notNull(),
    finalResidual: doublePrecision('final_residual').notNull(),
    durationMs: integer('duration_ms').notNull(),
    convergenceHistory: jsonb('convergence_history').$type<ConvergencePoint[]>().notNull(),
    sParameters: jsonb('s_parameters').$type<SParameterPoint[]>().notNull(),
    summary: jsonb('summary').$type<VolumetricSummary>().notNull(),
    rustfsFieldKey: text('rustfs_field_key'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_runs_project').on(table.projectId),
    index('idx_runs_scenario').on(table.scenarioId),
  ]
);

export const projectsRelations = relations(projects, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [projects.workspaceId],
    references: [workspaces.id],
  }),
  cadAssets: many(cadAssets),
  scenarios: many(simulationScenarios),
  runs: many(simulationRuns),
}));

export const scenariosRelations = relations(simulationScenarios, ({ one, many }) => ({
  project: one(projects, {
    fields: [simulationScenarios.projectId],
    references: [projects.id],
  }),
  runs: many(simulationRuns),
}));
