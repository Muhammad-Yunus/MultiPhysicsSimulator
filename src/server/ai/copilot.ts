import { FunctionDeclaration, GoogleGenAI, Type } from '@google/genai';
import type {
  CadPartNode,
  MaterialRecord,
  SimulationRunRecord,
  SimulationScenario,
} from '../../shared/types.ts';

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const copilotTools: FunctionDeclaration[] = [
  {
    name: 'set_boundary_conditions',
    description:
      'Update CFD thermal and RF electromagnetic boundary conditions on the active simulation scenario.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        airflowCfm: { type: Type.NUMBER, description: 'Fan airflow in CFM (0.1 to 60)' },
        inletTempC: { type: Type.NUMBER, description: 'Inlet air temperature in Celsius' },
        ambientTempC: { type: Type.NUMBER, description: 'Ambient enclosure temperature in Celsius' },
        heatDissipationW: { type: Type.NUMBER, description: 'Total IC heat source dissipation in Watts' },
        rfPortImpedanceOhm: { type: Type.NUMBER, description: 'RF Waveguide port impedance in Ohms (e.g. 50)' },
        rfFreqStartGhz: { type: Type.NUMBER, description: 'RF sweep start frequency in GHz' },
        rfFreqEndGhz: { type: Type.NUMBER, description: 'RF sweep end frequency in GHz' },
      },
    },
  },
  {
    name: 'assign_part_material',
    description: 'Assign a material from the library to a specific CAD part by name.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        partName: { type: Type.STRING, description: 'CAD part name, e.g. PCB_Main, Heatsink_Al, Enclosure' },
        materialName: {
          type: Type.STRING,
          description: 'Material name, e.g. Copper, Aluminum 6061, FR4 Epoxy, Rogers RO4003C',
        },
      },
      required: ['partName', 'materialName'],
    },
  },
  {
    name: 'configure_solver',
    description: 'Configure CFD/RF numerical solver algorithm, mesh resolution, or turbulence model.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        algorithm: {
          type: Type.STRING,
          description:
            'One of: LBM_D3Q19, LBM_D3Q27_MRT, FVM_K_OMEGA_SST, FVM_K_EPSILON, FVM_SMAGORINSKY_LES, FDTD_RF_CHT',
        },
        meshResolution: {
          type: Type.STRING,
          description: 'One of: coarse, medium, fine, ultra',
        },
        maxIterations: { type: Type.INTEGER, description: 'Maximum solver iterations (100-1200)' },
      },
    },
  },
  {
    name: 'create_and_run_scenario',
    description: 'Clone or create a new simulation scenario with custom parameters and run the solver.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'Descriptive scenario name' },
        description: { type: Type.STRING, description: 'Engineering goal of this scenario' },
        airflowCfm: { type: Type.NUMBER },
        inletTempC: { type: Type.NUMBER },
        heatDissipationW: { type: Type.NUMBER },
        runImmediately: { type: Type.BOOLEAN, description: 'True to run solver immediately' },
      },
      required: ['name'],
    },
  },
  {
    name: 'update_scripting_hook',
    description: 'Write or update a parametric JavaScript simulation hook in the Scripting IDE.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        scriptCode: { type: Type.STRING, description: 'Executable parametric physics script' },
      },
      required: ['scriptCode'],
    },
  },
];

export interface CopilotContext {
  projectName: string;
  parts: CadPartNode[];
  materials: MaterialRecord[];
  activeScenario: SimulationScenario;
  latestRun?: SimulationRunRecord;
}

export interface CopilotAction {
  tool: string;
  args: Record<string, unknown>;
}

export async function runEngineeringCopilot(
  prompt: string,
  context: CopilotContext
): Promise<{
  reply: string;
  actions: CopilotAction[];
}> {
  const ai = getAiClient();
  if (!ai) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Configure it in Settings > Secrets to enable the AI Engineering Copilot.'
    );
  }

  const systemSummary = {
    project: context.projectName,
    parts: context.parts.map((p) => ({
      name: p.name,
      role: p.role,
      material: context.materials.find((m) => m.id === p.materialId)?.name || p.materialId,
    })),
    scenario: {
      name: context.activeScenario.name,
      bc: context.activeScenario.boundaryConditions,
      mesh: {
        resolution: context.activeScenario.meshSettings.resolution,
        cellCount: context.activeScenario.meshSettings.cellCountLabel,
      },
      solver: context.activeScenario.solverConfig,
    },
    latestRunMetrics: context.latestRun
      ? {
          status: context.latestRun.status,
          algorithm: context.latestRun.algorithm,
          iterationsCompleted: context.latestRun.iterationsCompleted,
          finalResidual: context.latestRun.finalResidual,
          summary: {
            maxTempC: context.latestRun.summary.maxTempC,
            minTempC: context.latestRun.summary.minTempC,
            maxVelocityMs: context.latestRun.summary.maxVelocityMs,
            thermalResistanceRth: context.latestRun.summary.thermalResistanceRth,
            resonantFreqGhz: context.latestRun.summary.resonantFreqGhz,
            minS11Db: context.latestRun.summary.minS11Db,
            reynoldsNumber: context.latestRun.summary.reynoldsNumber,
            nusseltNumber: context.latestRun.summary.nusseltNumber,
          },
        }
      : null,
  };

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: `Current Live Simulation State:\n${JSON.stringify(systemSummary, null, 2)}\n\nEngineer Request: ${prompt}`,
          },
        ],
      },
    ],
    config: {
      systemInstruction:
        'You are a Principal CFD & RF Multiphysics Simulation Engineer integrated inside Multi Physics Simulator. ' +
        'Analyze thermal bottlenecks, Reynolds/Nusselt numbers, convergence residuals, and S11 impedance matching. ' +
        'Whenever the user asks to change boundary conditions, materials, solver algorithms, create scenarios, or generate scripts, ' +
        'INVOKE the provided function tools directly so the live 3D workspace updates immediately. Keep prose concise, quantitative, and practical.',
      tools: [{ functionDeclarations: copilotTools }],
    },
  });

  const actions: CopilotAction[] = (response.functionCalls || []).map((fc) => ({
    tool: fc.name || '',
    args: (fc.args || {}) as Record<string, unknown>,
  }));

  let reply = response.text || '';
  if (!reply && actions.length > 0) {
    reply =
      'Applied configuration updates: ' +
      actions.map((a) => `${a.tool}(${JSON.stringify(a.args)})`).join(', ') +
      '.';
  }

  return { reply, actions };
}
