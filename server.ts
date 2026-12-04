import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { isPostgresConfigured } from './src/db/index.ts';
import { runEngineeringCopilot } from './src/server/ai/copilot.ts';
import { parseCadBuffer } from './src/server/physics/cadParser.ts';
import {
  cancelSolverRun,
  computeRfSParameters,
  executePhysicsSimulation,
  type SolverProgressEvent,
} from './src/server/physics/solverEngine.ts';
import { DEFAULT_PARTS, repository } from './src/server/storage/repository.ts';
import { getObjectFromRustFs, getStorageStatus, putObjectToRustFs } from './src/server/storage/rustfs.ts';
import type { SimulationRunRecord, SimulationScenario, TessellatedCadPayload } from './src/shared/types.ts';

const PORT = 3000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

// Active SSE subscribers per solver runId
const runSubscribers = new Map<string, Set<express.Response>>();
const latestRunEvents = new Map<string, SolverProgressEvent[]>();

function emitRunEvent(runId: string, event: SolverProgressEvent) {
  const history = latestRunEvents.get(runId) || [];
  history.push(event);
  if (history.length > 100) history.shift();
  latestRunEvents.set(runId, history);

  const clients = runSubscribers.get(runId);
  if (clients) {
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of clients) {
      res.write(payload);
    }
  }
}

async function startServer() {
  await repository.bootstrap();

  const app = express();
  app.use(express.json({ limit: '15mb' }));

  // Health & Infrastructure Diagnostics
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      postgresConfigured: isPostgresConfigured(),
      rustfs: getStorageStatus(),
    });
  });

  // Projects
  app.get('/api/projects', async (_req, res) => {
    try {
      const list = await repository.listProjects();
      res.json(list);
    } catch (err: unknown) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/projects', async (req, res) => {
    try {
      const { name, description } = req.body || {};
      if (!name || typeof name !== 'string') {
        return res.status(400).json({ error: 'Project name is required' });
      }
      const created = await repository.createProject(name.trim(), description || '');
      res.status(201).json(created);
    } catch (err: unknown) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/projects/:id/bundle', async (req, res) => {
    try {
      const bundle = await repository.getProjectBundle(req.params.id);
      res.json(bundle);
    } catch (err: unknown) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/projects/:id', async (req, res) => {
    try {
      const updated = await repository.updateProject(req.params.id, req.body || {});
      if (!updated) return res.status(404).json({ error: 'Project not found' });
      res.json(updated);
    } catch (err: unknown) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Materials
  app.post('/api/materials', async (req, res) => {
    try {
      const mat = req.body;
      if (!mat?.id || !mat?.name) {
        return res.status(400).json({ error: 'Material id and name are required' });
      }
      const saved = await repository.upsertMaterial(mat);
      res.json(saved);
    } catch (err: unknown) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Scenarios
  app.post('/api/scenarios', async (req, res) => {
    try {
      const scen = req.body as SimulationScenario;
      if (!scen?.id || !scen?.projectId || !scen?.name) {
        return res.status(400).json({ error: 'Invalid scenario payload' });
      }
      const created = await repository.createScenario(scen);
      res.status(201).json(created);
    } catch (err: unknown) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/scenarios/:id', async (req, res) => {
    try {
      const updated = await repository.updateScenario(req.params.id, req.body || {});
      if (!updated) return res.status(404).json({ error: 'Scenario not found' });
      res.json(updated);
    } catch (err: unknown) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Restore default Panel_Thermal_RF_Assembly CAD
  app.post('/api/projects/:id/restore-default-cad', async (req, res) => {
    try {
      const updated = await repository.updateProject(req.params.id, {
        parts: DEFAULT_PARTS,
        activeCadAssetId: null,
        activeWorkflowStep: 'material_bc',
      });
      if (!updated) return res.status(404).json({ error: 'Project not found' });

      const bundle = await repository.getProjectBundle(req.params.id);
      for (const scen of bundle.scenarios) {
        await repository.updateScenario(scen.id, {
          boundaryConditions: {
            ...scen.boundaryConditions,
            rfCenterFreqGhz: 2.45,
            rfFreqStartGhz: 1.0,
            rfFreqEndGhz: 3.0,
          },
        });
      }

      res.json(updated);
    } catch (err: unknown) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // CAD Upload -> OCCT/Mesh Tessellation + RustFS S3 + DB
  app.post('/api/cad/upload', upload.single('file'), async (req, res) => {
    try {
      const projectId = String(req.body?.projectId || 'proj-panel-thermal-rf-v1');
      if (!req.file) {
        return res.status(400).json({ error: 'No CAD file provided' });
      }

      const fileName = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      const parsed = await parseCadBuffer(fileName, req.file.buffer);
      const ts = Date.now();
      const assetId = `asset-${ts}`;
      const rustfsKey = `projects/${projectId}/cad/${ts}_${fileName}`;
      const storedObj = await putObjectToRustFs(rustfsKey, req.file.buffer, req.file.mimetype);

      let meshJsonKey: string | undefined;
      let tessellated: TessellatedCadPayload | null = null;
      if (parsed.meshes.length > 0) {
        tessellated = {
          assetId,
          fileName,
          boundingBox: parsed.boundingBox,
          meshes: parsed.meshes,
        };
        meshJsonKey = `projects/${projectId}/cad/${ts}_${fileName}.mesh.json`;
        await putObjectToRustFs(meshJsonKey, JSON.stringify(tessellated), 'application/json');
      }

      const asset = await repository.saveCadAsset({
        id: assetId,
        projectId,
        fileName,
        format: parsed.format,
        sizeBytes: storedObj.sizeBytes,
        triangleCount: parsed.triangleCount,
        rustfsKey: storedObj.key,
        meshJsonKey,
        sha256: storedObj.sha256,
        boundingBox: parsed.boundingBox,
        parts: parsed.parts,
        createdAt: new Date().toISOString(),
      });

      await repository.updateProject(projectId, {
        parts: parsed.parts,
        activeCadAssetId: asset.id,
        activeWorkflowStep: 'material_bc',
      });

      const bundle = await repository.getProjectBundle(projectId);
      const activeScenario =
        bundle.scenarios.find((s) => s.id === bundle.project.activeScenarioId) ||
        bundle.scenarios[0];

      let rfPreview: ReturnType<typeof computeRfSParameters> | null = null;
      if (activeScenario) {
        const findMat = (id?: string) =>
          bundle.materials.find((m) => m.id === id) || bundle.materials[0];
        const pcbPart =
          parsed.parts.find(
            (p) => p.role === 'pcb' || /dielectric|substrate|fr4|rogers/i.test(p.name)
          ) ||
          parsed.parts.find((p) => p.role === 'rf_antenna') ||
          parsed.parts[0];
        const patchPart = parsed.parts.find((p) => p.role === 'rf_antenna') || pcbPart;
        const pcbMat = findMat(pcbPart?.materialId);
        const patchMat = findMat(patchPart?.materialId);
        const inletTemp = activeScenario.boundaryConditions.inletTempC ?? 28;

        rfPreview = computeRfSParameters(
          activeScenario.boundaryConditions,
          pcbMat,
          inletTemp + 15,
          parsed.parts,
          patchMat,
          true
        );

        if (rfPreview.cadRfFeatures.isCustomCad) {
          const fRes = rfPreview.cadRfFeatures.derivedResFreqGhz;
          const halfSpan = Math.max(0.8, fRes * 0.32);
          const fStart = Math.max(0.2, Number((fRes - halfSpan).toFixed(2)));
          const fEnd = Number((fRes + halfSpan).toFixed(2));
          for (const scen of bundle.scenarios) {
            await repository.updateScenario(scen.id, {
              boundaryConditions: {
                ...scen.boundaryConditions,
                rfCenterFreqGhz: fRes,
                rfFreqStartGhz: fStart,
                rfFreqEndGhz: fEnd,
              },
            });
          }
        }
      }

      res.status(201).json({
        asset,
        storage: storedObj,
        tessellated,
        rfPreview,
      });
    } catch (err: unknown) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // RustFS Object Download
  app.get('/api/storage/object', async (req, res) => {
    try {
      const key = String(req.query.key || '');
      if (!key) return res.status(400).json({ error: 'Object key required' });
      const obj = await getObjectFromRustFs(key);
      if (!obj) return res.status(404).json({ error: 'Object not found' });
      res.setHeader('Content-Type', obj.contentType);
      res.send(obj.buffer);
    } catch (err: unknown) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Quick RF S-Parameter recalculation endpoint (instant interactive response on BC/Material/CAD edits)
  app.post('/api/physics/rf-preview', async (req, res) => {
    try {
      const {
        boundaryConditions,
        pcbMaterial,
        avgTempC,
        parts,
        patchMaterial,
        centerSweepOnCad,
      } = req.body;
      const result = computeRfSParameters(
        boundaryConditions,
        pcbMaterial,
        typeof avgTempC === 'number' ? avgTempC : 44,
        Array.isArray(parts) ? parts : undefined,
        patchMaterial,
        Boolean(centerSweepOnCad)
      );
      res.json(result);
    } catch (err: unknown) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Start Async 3D CFD + RF Simulation Run with SSE Telemetry Streaming
  app.post('/api/solver/run', async (req, res) => {
    try {
      const { projectId, scenarioId } = req.body || {};
      const bundle = await repository.getProjectBundle(projectId || 'proj-panel-thermal-rf-v1');
      const scenario =
        bundle.scenarios.find((s) => s.id === scenarioId) ||
        bundle.scenarios.find((s) => s.id === bundle.project.activeScenarioId) ||
        bundle.scenarios[0];

      if (!scenario) {
        return res.status(404).json({ error: 'Scenario not found' });
      }

      const pcbPart =
        bundle.project.parts.find(
          (p) => p.role === 'pcb' || /dielectric|substrate|fr4|rogers/i.test(p.name)
        ) ||
        bundle.project.parts.find((p) => p.role === 'rf_antenna') ||
        bundle.project.parts[0];
      const patchPart =
        bundle.project.parts.find((p) => p.role === 'rf_antenna') || pcbPart;
      const hsPart = bundle.project.parts.find((p) => p.role === 'heatsink') || pcbPart;
      const encPart = bundle.project.parts.find((p) => p.role === 'enclosure') || pcbPart;

      const findMat = (id?: string) =>
        bundle.materials.find((m) => m.id === id) || bundle.materials[0];

      const runId = `run-${Date.now()}`;
      latestRunEvents.set(runId, []);

      res.status(202).json({
        runId,
        scenarioId: scenario.id,
        algorithm: scenario.solverConfig.algorithm,
        maxIterations: scenario.solverConfig.maxIterations,
      });

      // Execute physics solver asynchronously and stream progress
      executePhysicsSimulation(
        {
          runId,
          projectId: bundle.project.id,
          scenarioId: scenario.id,
          scenarioName: scenario.name,
          bc: scenario.boundaryConditions,
          mesh: scenario.meshSettings,
          solver: scenario.solverConfig,
          pcbMaterial: findMat(pcbPart?.materialId),
          patchMaterial: findMat(patchPart?.materialId),
          heatsinkMaterial: findMat(hsPart?.materialId),
          enclosureMaterial: findMat(encPart?.materialId),
          parts: bundle.project.parts,
        },
        (event) => emitRunEvent(runId, event)
      )
        .then(async (completedRun) => {
          if (completedRun.rustfsFieldKey) {
            await putObjectToRustFs(
              completedRun.rustfsFieldKey,
              JSON.stringify({
                runId: completedRun.id,
                summary: completedRun.summary,
                sParameters: completedRun.sParameters,
              }),
              'application/json'
            );
          }
          await repository.saveSimulationRun(completedRun);
        })
        .catch((err) => {
          emitRunEvent(runId, {
            type: 'error',
            runId,
            iteration: 0,
            maxIterations: scenario.solverConfig.maxIterations,
            error: (err as Error).message,
          });
        });
    } catch (err: unknown) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // SSE Telemetry Stream
  app.get('/api/solver/stream/:runId', (req, res) => {
    const { runId } = req.params;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const buffered = latestRunEvents.get(runId) || [];
    for (const ev of buffered) {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    }

    let set = runSubscribers.get(runId);
    if (!set) {
      set = new Set();
      runSubscribers.set(runId, set);
    }
    set.add(res);

    req.on('close', () => {
      set?.delete(res);
      if (set && set.size === 0) {
        runSubscribers.delete(runId);
      }
    });
  });

  app.post('/api/solver/cancel/:runId', (req, res) => {
    cancelSolverRun(req.params.runId);
    res.json({ cancelled: true, runId: req.params.runId });
  });

  // Batch Parametric Sweep Endpoint
  app.post('/api/solver/sweep', async (req, res) => {
    try {
      const { projectId, scenarioId, parameter, values } = req.body || {};
      if (!Array.isArray(values) || values.length === 0 || values.length > 8) {
        return res.status(400).json({ error: 'Provide 1 to 8 sweep values' });
      }
      const bundle = await repository.getProjectBundle(projectId || 'proj-panel-thermal-rf-v1');
      const baseScenario =
        bundle.scenarios.find((s) => s.id === scenarioId) || bundle.scenarios[0];

      const pcbPart =
        bundle.project.parts.find(
          (p) => p.role === 'pcb' || /dielectric|substrate|fr4|rogers/i.test(p.name)
        ) ||
        bundle.project.parts.find((p) => p.role === 'rf_antenna') ||
        bundle.project.parts[0];
      const patchPart =
        bundle.project.parts.find((p) => p.role === 'rf_antenna') || pcbPart;
      const hsPart = bundle.project.parts.find((p) => p.role === 'heatsink') || pcbPart;
      const encPart = bundle.project.parts.find((p) => p.role === 'enclosure') || pcbPart;
      const findMat = (id?: string) =>
        bundle.materials.find((m) => m.id === id) || bundle.materials[0];

      const sweepResults: Array<{
        paramValue: number;
        maxTempC: number;
        thermalResistanceRth: number;
        minS11Db: number;
        pressureDropPa: number;
        runId: string;
      }> = [];

      for (const val of values) {
        const numVal = Number(val);
        const bc = { ...baseScenario.boundaryConditions };
        if (parameter === 'airflowCfm') bc.airflowCfm = numVal;
        else if (parameter === 'heatDissipationW') bc.heatDissipationW = numVal;
        else if (parameter === 'inletTempC') bc.inletTempC = numVal;

        const runId = `run-sweep-${Date.now()}-${Math.round(numVal * 10)}`;
        const run: SimulationRunRecord = await executePhysicsSimulation(
          {
            runId,
            projectId: bundle.project.id,
            scenarioId: baseScenario.id,
            scenarioName: `${baseScenario.name} [${parameter}=${numVal}]`,
            bc,
            mesh: baseScenario.meshSettings,
            solver: { ...baseScenario.solverConfig, maxIterations: 180 },
            pcbMaterial: findMat(pcbPart?.materialId),
            patchMaterial: findMat(patchPart?.materialId),
            heatsinkMaterial: findMat(hsPart?.materialId),
            enclosureMaterial: findMat(encPart?.materialId),
            parts: bundle.project.parts,
          },
          () => {}
        );
        await repository.saveSimulationRun(run);
        sweepResults.push({
          paramValue: numVal,
          maxTempC: run.summary.maxTempC,
          thermalResistanceRth: run.summary.thermalResistanceRth,
          minS11Db: run.summary.minS11Db,
          pressureDropPa: run.summary.pressureDropPa,
          runId: run.id,
        });
      }

      res.json({ parameter, results: sweepResults });
    } catch (err: unknown) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // AI Engineering Copilot
  app.post('/api/ai/copilot', async (req, res) => {
    try {
      const { projectId, scenarioId, prompt } = req.body || {};
      if (!prompt || typeof prompt !== 'string') {
        return res.status(400).json({ error: 'Prompt is required' });
      }
      const bundle = await repository.getProjectBundle(projectId || 'proj-panel-thermal-rf-v1');
      const activeScenario =
        bundle.scenarios.find((s) => s.id === scenarioId) ||
        bundle.scenarios.find((s) => s.id === bundle.project.activeScenarioId) ||
        bundle.scenarios[0];

      const result = await runEngineeringCopilot(prompt, {
        projectName: bundle.project.name,
        parts: bundle.project.parts,
        materials: bundle.materials,
        activeScenario,
        latestRun: bundle.runs[0],
      });

      res.json(result);
    } catch (err: unknown) {
      const message = (err as Error).message || 'AI Copilot request failed';
      res.status(500).json({ error: message });
    }
  });

  // Vite Dev Middleware or Static Production Build
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Multi Physics Simulator server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
