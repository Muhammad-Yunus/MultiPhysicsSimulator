import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  ArrowLeft,
  Bell,
  Box,
  ChevronDown,
  Code2,
  Cpu,
  Folder,
  GitBranch,
  Grid3X3,
  HelpCircle,
  Layers,
  LineChart,
  LogOut,
  MessageSquare,
  MoreVertical,
  Pencil,
  PlayCircle,
  Search,
  Settings,
  Square,
  Upload,
  X,
} from 'lucide-react';
import type { CopilotAction } from './server/ai/copilot.ts';
import type {
  BoundaryConditions,
  CadAssetRecord,
  CadPartNode,
  CadRfGeometryFeatures,
  ConvergencePoint,
  MaterialRecord,
  MeshSettings,
  RadiationPatternPoint,
  SParameterPoint,
  SimulationProject,
  SimulationRunRecord,
  SimulationScenario,
  SolverAlgorithm,
  SolverConfig,
  TessellatedCadPayload,
  ViewportTab,
  VisualizationSettings,
  VolumetricSummary,
  WorkflowStep,
} from './shared/types.ts';
import { CopilotPanel } from './client/components/CopilotPanel.tsx';
import { FieldSlice2D } from './client/components/FieldSlice2D.tsx';
import {
  CommandPaletteModal,
  DocsModal,
  ImportCadModal,
  ScenariosModal,
  SolverSettingsModal,
  StorageProjectsModal,
} from './client/components/Modals.tsx';
import { PropertiesPanel } from './client/components/PropertiesPanel.tsx';
import { ScriptingIde } from './client/components/ScriptingIde.tsx';
import { SimulationTree, type SelectedTreeNode } from './client/components/SimulationTree.tsx';
import { TelemetryDrawer } from './client/components/TelemetryDrawer.tsx';
import { Viewport3D } from './client/components/Viewport3D.tsx';
import { loadCustomCadFromUrl, loadCustomCadObject } from './client/engine/cadBuilder.ts';

interface BundlePayload {
  project: SimulationProject;
  materials: MaterialRecord[];
  scenarios: SimulationScenario[];
  cadAssets: CadAssetRecord[];
  runs: SimulationRunRecord[];
}

export default function App() {
  const [projectsList, setProjectsList] = useState<SimulationProject[]>([]);
  const [bundle, setBundle] = useState<BundlePayload | null>(null);
  const [loading, setLoading] = useState(true);

  const [selectedNode, setSelectedNode] = useState<SelectedTreeNode>({
    type: 'part',
    id: 'part-pcb',
  });
  const [activeTab, setActiveTab] = useState<ViewportTab>('3d_webgl');
  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const [drawerCollapsed, setDrawerCollapsed] = useState(false);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  // Live streaming telemetry states
  const [isSolving, setIsSolving] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [liveConvergence, setLiveConvergence] = useState<ConvergencePoint[]>([]);
  const [liveSParams, setLiveSParams] = useState<SParameterPoint[]>([]);
  const [liveIter, setLiveIter] = useState(420);
  const [liveResidual, setLiveResidual] = useState(1.4e-5);
  const eventSourceRef = useRef<EventSource | null>(null);

  // Modals & Popovers
  const [modal, setModal] = useState<
    null | 'import_cad' | 'solver_settings' | 'scenarios' | 'storage' | 'command' | 'docs'
  >(null);
  const [copilotDrawerOpen, setCopilotDrawerOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<string[]>([
    'Baseline 12.5 CFM converged in 420 iterations (Residual 1.4e-5).',
    'RF S11 resonance verified at 2.450 GHz (-36.0 dB).',
  ]);
  const [viewportMenuOpen, setViewportMenuOpen] = useState(false);
  const [resetCamSignal, setResetCamSignal] = useState(0);
  const [exportPngSignal, setExportPngSignal] = useState(0);
  const [tessellatedCad, setTessellatedCad] = useState<TessellatedCadPayload | null>(null);
  const [customCadGroup, setCustomCadGroup] = useState<THREE.Group | null>(null);
  const [cadRfFeatures, setCadRfFeatures] = useState<CadRfGeometryFeatures | null>(null);
  const [liveRadiationPattern, setLiveRadiationPattern] = useState<RadiationPatternPoint[]>([]);
  const [liveRadiationMeta, setLiveRadiationMeta] = useState<{
    peakGainDbi?: number;
    beamwidthDeg?: number;
    sidelobeLevelDb?: number;
    steerAngleDeg?: number;
  } | null>(null);
  const [liveDesignChecks, setLiveDesignChecks] = useState<
    VolumetricSummary['designChecks'] | null
  >(null);

  const loadProjectBundle = useCallback(async (projectId?: string) => {
    try {
      const listResp = await fetch('/api/projects');
      const list = (await listResp.json()) as SimulationProject[];
      setProjectsList(list);
      const targetId = projectId || list[0]?.id || 'proj-panel-thermal-rf-v1';

      const bResp = await fetch(`/api/projects/${encodeURIComponent(targetId)}/bundle`);
      const bData = (await bResp.json()) as BundlePayload;
      setBundle(bData);
      setTitleDraft(bData.project.name);

      // Restore active custom CAD geometry if project uses an uploaded CAD asset
      const activeAssetId = bData.project.activeCadAssetId;
      const activeAsset = activeAssetId
        ? bData.cadAssets.find((a) => a.id === activeAssetId)
        : undefined;
      if (activeAsset?.meshJsonKey) {
        try {
          const meshResp = await fetch(
            `/api/storage/object?key=${encodeURIComponent(activeAsset.meshJsonKey)}`
          );
          if (meshResp.ok) {
            const payload = (await meshResp.json()) as TessellatedCadPayload;
            setTessellatedCad(payload);
            setCustomCadGroup(null);
          } else {
            setTessellatedCad(null);
            setCustomCadGroup(null);
          }
        } catch {
          setTessellatedCad(null);
          setCustomCadGroup(null);
        }
      } else if (activeAsset && activeAsset.format === 'glb' && activeAsset.rustfsKey) {
        const obj = await loadCustomCadFromUrl(
          `/api/storage/object?key=${encodeURIComponent(activeAsset.rustfsKey)}`,
          activeAsset.fileName,
          []
        );
        setTessellatedCad(null);
        setCustomCadGroup(obj);
      } else {
        setTessellatedCad(null);
        setCustomCadGroup(null);
      }

      const latest = bData.runs[0];
      if (latest) {
        setLiveConvergence(latest.convergenceHistory);
        setLiveSParams(latest.sParameters);
        setLiveIter(latest.iterationsCompleted);
        setLiveResidual(latest.finalResidual);
        setCadRfFeatures(latest.summary.cadRfFeatures ?? null);
        setLiveRadiationPattern(latest.summary.radiationPattern ?? []);
        setLiveRadiationMeta(
          latest.summary.peakGainDbi !== undefined
            ? {
                peakGainDbi: latest.summary.peakGainDbi,
                beamwidthDeg: latest.summary.beamwidthDeg,
                sidelobeLevelDb: latest.summary.sidelobeLevelDb,
                steerAngleDeg: latest.summary.steerAngleDeg,
              }
            : null
        );
        setLiveDesignChecks(latest.summary.designChecks ?? null);
      }

      // If custom CAD is active or radiation pattern missing, refresh live S-parameters & far-field pattern
      if ((activeAssetId && !latest?.summary.cadRfFeatures?.isCustomCad) || !latest?.summary.radiationPattern?.length) {
        const scen =
          bData.scenarios.find((s) => s.id === bData.project.activeScenarioId) ||
          bData.scenarios[0];
        if (scen) {
          const pcbPart =
            bData.project.parts.find(
              (p) => p.role === 'pcb' || /dielectric|substrate|fr4|rogers/i.test(p.name)
            ) ||
            bData.project.parts.find((p) => p.role === 'rf_antenna') ||
            bData.project.parts[0];
          const patchPart =
            bData.project.parts.find((p) => p.role === 'rf_antenna') || pcbPart;
          const pcbMat =
            bData.materials.find((m) => m.id === pcbPart?.materialId) || bData.materials[0];
          const patchMat =
            bData.materials.find((m) => m.id === patchPart?.materialId) || bData.materials[0];
          try {
            const rfResp = await fetch('/api/physics/rf-preview', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                boundaryConditions: scen.boundaryConditions,
                pcbMaterial: pcbMat,
                patchMaterial: patchMat,
                parts: bData.project.parts,
                avgTempC: scen.boundaryConditions.inletTempC + 15,
                centerSweepOnCad: Boolean(activeAssetId),
              }),
            });
            if (rfResp.ok) {
              const rfData = await rfResp.json();
              if (Array.isArray(rfData.sParameters)) setLiveSParams(rfData.sParameters);
              if (rfData.cadRfFeatures) setCadRfFeatures(rfData.cadRfFeatures);
              if (Array.isArray(rfData.radiationPattern)) {
                setLiveRadiationPattern(rfData.radiationPattern);
                setLiveRadiationMeta({
                  peakGainDbi: rfData.peakGainDbi,
                  beamwidthDeg: rfData.beamwidthDeg,
                  sidelobeLevelDb: rfData.sidelobeLevelDb,
                  steerAngleDeg: rfData.steerAngleDeg,
                });
              }
            }
          } catch {
            // non-blocking preview refresh
          }
        }
      }
    } catch (err) {
      console.error('Failed to load project bundle:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProjectBundle();
    return () => {
      eventSourceRef.current?.close();
    };
  }, [loadProjectBundle]);

  // Global Ctrl+K shortcut for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setModal((m) => (m === 'command' ? null : 'command'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const activeScenario = useMemo(() => {
    if (!bundle) return null;
    return (
      bundle.scenarios.find((s) => s.id === bundle.project.activeScenarioId) ||
      bundle.scenarios[0] ||
      null
    );
  }, [bundle]);

  const latestRun = bundle?.runs[0];

  const updateProjectPatch = useCallback(
    async (patch: Partial<SimulationProject>) => {
      if (!bundle) return;
      setBundle((prev) =>
        prev ? { ...prev, project: { ...prev.project, ...patch } } : prev
      );
      await fetch(`/api/projects/${encodeURIComponent(bundle.project.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
    },
    [bundle]
  );

  const updateScenarioPatch = useCallback(
    async (patch: Partial<SimulationScenario>) => {
      if (!bundle || !activeScenario) return;
      const updatedScenario = { ...activeScenario, ...patch };
      setBundle((prev) =>
        prev
          ? {
              ...prev,
              scenarios: prev.scenarios.map((s) =>
                s.id === activeScenario.id ? updatedScenario : s
              ),
            }
          : prev
      );
      await fetch(`/api/scenarios/${encodeURIComponent(activeScenario.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
    },
    [bundle, activeScenario]
  );

  // Instant S-parameter recalculation when RF BC, material, or CAD parts change
  const refreshRfPreview = useCallback(
    async (
      bc: BoundaryConditions,
      mats: MaterialRecord[],
      partsOverride?: SimulationProject['parts']
    ) => {
      if (!bundle) return;
      const targetParts = partsOverride || bundle.project.parts;
      const pcbPart =
        targetParts.find(
          (p) => p.role === 'pcb' || /dielectric|substrate|fr4|rogers/i.test(p.name)
        ) ||
        targetParts.find((p) => p.role === 'rf_antenna') ||
        targetParts[0];
      const patchPart = targetParts.find((p) => p.role === 'rf_antenna') || pcbPart;
      const pcbMat = mats.find((m) => m.id === pcbPart?.materialId) || mats[0];
      const patchMat = mats.find((m) => m.id === patchPart?.materialId) || mats[0];
      try {
        const resp = await fetch('/api/physics/rf-preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            boundaryConditions: bc,
            pcbMaterial: pcbMat,
            patchMaterial: patchMat,
            parts: targetParts,
            avgTempC: latestRun?.summary.avgTempC ?? 44,
          }),
        });
        if (resp.ok) {
          const data = await resp.json();
          if (Array.isArray(data.sParameters)) {
            setLiveSParams(data.sParameters);
          }
          if (data.cadRfFeatures) {
            setCadRfFeatures(data.cadRfFeatures);
          }
          if (Array.isArray(data.radiationPattern)) {
            setLiveRadiationPattern(data.radiationPattern);
            setLiveRadiationMeta({
              peakGainDbi: data.peakGainDbi,
              beamwidthDeg: data.beamwidthDeg,
              sidelobeLevelDb: data.sidelobeLevelDb,
              steerAngleDeg: data.steerAngleDeg,
            });
          }
        }
      } catch {
        // non-blocking preview
      }
    },
    [bundle, latestRun]
  );

  const handleUpdateBC = useCallback(
    async (patch: Partial<BoundaryConditions>) => {
      if (!activeScenario || !bundle) return;
      const nextBc = { ...activeScenario.boundaryConditions, ...patch };
      await updateScenarioPatch({ boundaryConditions: nextBc });
      refreshRfPreview(nextBc, bundle.materials);
    },
    [activeScenario, bundle, updateScenarioPatch, refreshRfPreview]
  );

  const handleUpdateMaterial = useCallback(
    async (mat: MaterialRecord) => {
      if (!bundle || !activeScenario) return;
      const nextMats = bundle.materials.map((m) => (m.id === mat.id ? mat : m));
      setBundle((prev) => (prev ? { ...prev, materials: nextMats } : prev));
      await fetch('/api/materials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mat),
      });
      refreshRfPreview(activeScenario.boundaryConditions, nextMats);
    },
    [bundle, activeScenario, refreshRfPreview]
  );

  const handleAssignPartMaterial = useCallback(
    async (partId: string, materialId: string) => {
      if (!bundle || !activeScenario) return;
      const nextParts = bundle.project.parts.map((p) =>
        p.id === partId ? { ...p, materialId } : p
      );
      await updateProjectPatch({ parts: nextParts });
      refreshRfPreview(activeScenario.boundaryConditions, bundle.materials, nextParts);
    },
    [bundle, activeScenario, updateProjectPatch, refreshRfPreview]
  );

  const handleUpdatePart = useCallback(
    async (partId: string, patch: Partial<CadPartNode>) => {
      if (!bundle || !activeScenario) return;
      const nextParts = bundle.project.parts.map((p) =>
        p.id === partId ? { ...p, ...patch } : p
      );
      await updateProjectPatch({ parts: nextParts });
      if (
        patch.role !== undefined ||
        patch.rfPortNumber !== undefined ||
        patch.rfPhaseDeg !== undefined
      ) {
        refreshRfPreview(activeScenario.boundaryConditions, bundle.materials, nextParts);
      }
    },
    [bundle, activeScenario, updateProjectPatch, refreshRfPreview]
  );

  const handleRunSolver = useCallback(
    async (overrideScenarioId?: string) => {
      if (!bundle || !activeScenario) return;
      if (isSolving && activeRunId) {
        await fetch(`/api/solver/cancel/${encodeURIComponent(activeRunId)}`, {
          method: 'POST',
        });
        eventSourceRef.current?.close();
        setIsSolving(false);
        return;
      }

      setDrawerCollapsed(false);
      setIsSolving(true);
      setLiveConvergence([]);
      setLiveIter(0);
      setLiveResidual(100);
      await updateProjectPatch({ activeWorkflowStep: 'run_solver' });

      const resp = await fetch('/api/solver/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: bundle.project.id,
          scenarioId: overrideScenarioId || activeScenario.id,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setIsSolving(false);
        return;
      }

      const runId = data.runId as string;
      setActiveRunId(runId);

      eventSourceRef.current?.close();
      const es = new EventSource(`/api/solver/stream/${encodeURIComponent(runId)}`);
      eventSourceRef.current = es;

      es.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'progress' && msg.point) {
          setLiveIter(msg.iteration);
          setLiveResidual(msg.point.residual);
          setLiveConvergence((prev) => [...prev, msg.point]);
        } else if (msg.type === 'completed' && msg.run) {
          const run = msg.run as SimulationRunRecord;
          setLiveConvergence(run.convergenceHistory);
          setLiveSParams(run.sParameters);
          setLiveIter(run.iterationsCompleted);
          setLiveResidual(run.finalResidual);
          setCadRfFeatures(run.summary.cadRfFeatures ?? null);
          setLiveRadiationPattern(run.summary.radiationPattern ?? []);
          setLiveRadiationMeta(
            run.summary.peakGainDbi !== undefined
              ? {
                  peakGainDbi: run.summary.peakGainDbi,
                  beamwidthDeg: run.summary.beamwidthDeg,
                  sidelobeLevelDb: run.summary.sidelobeLevelDb,
                  steerAngleDeg: run.summary.steerAngleDeg,
                }
              : null
          );
          setLiveDesignChecks(run.summary.designChecks ?? null);
          const nextTempMax = Math.max(
            Math.ceil(run.summary.maxTempC + 4),
            Math.round(run.summary.minTempC + 20)
          );
          const nextTempMin = Math.floor(run.summary.minTempC);
          setBundle((prev) =>
            prev
              ? {
                  ...prev,
                  project: {
                    ...prev.project,
                    activeWorkflowStep: 'results',
                    visualization: {
                      ...prev.project.visualization,
                      tempMinC: nextTempMin,
                      tempMaxC: nextTempMax,
                    },
                  },
                  runs: [run, ...prev.runs.filter((r) => r.id !== run.id)],
                }
              : prev
          );
          setNotifications((prev) => [
            `${run.scenarioName} converged (${run.iterationsCompleted} iters, Tmax ${run.summary.maxTempC}°C, S11 ${run.summary.minS11Db} dB).`,
            ...prev.slice(0, 7),
          ]);
          setIsSolving(false);
          es.close();
        } else if (msg.type === 'cancelled' || msg.type === 'error') {
          setIsSolving(false);
          es.close();
        }
      };

      es.onerror = () => {
        setIsSolving(false);
        es.close();
      };
    },
    [bundle, activeScenario, isSolving, activeRunId, updateProjectPatch]
  );

  const handleUploadCad = async (file: File) => {
    if (!bundle) return;
    const form = new FormData();
    form.append('projectId', bundle.project.id);
    form.append('file', file);

    const resp = await fetch('/api/cad/upload', {
      method: 'POST',
      body: form,
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || 'CAD upload failed');
    }

    const asset = data.asset as CadAssetRecord;
    const tessellated = data.tessellated as TessellatedCadPayload | null;

    if (tessellated && tessellated.meshes.length > 0) {
      setTessellatedCad(tessellated);
      setCustomCadGroup(null);
    } else {
      const customObj = await loadCustomCadObject(file, []);
      if (!customObj) {
        throw new Error(
          `Unable to tessellate ${asset.fileName}. Ensure it is a valid STEP, IGES, STL, OBJ, or GLB geometry.`
        );
      }
      setTessellatedCad(null);
      setCustomCadGroup(customObj);
    }

    setBundle((prev) =>
      prev
        ? {
            ...prev,
            project: {
              ...prev.project,
              parts: asset.parts,
              activeCadAssetId: asset.id,
              activeWorkflowStep: 'material_bc',
            },
            cadAssets: [asset, ...prev.cadAssets],
          }
        : prev
    );

    // Clear stale demo run telemetry so user clearly sees this new CAD hasn't been solved yet,
    // and apply geometry-derived RF S-parameter preview from the uploaded CAD.
    setLiveConvergence([]);
    setLiveIter(0);
    setLiveResidual(100);
    setLiveDesignChecks(null);
    const rfPreview = data.rfPreview as
      | {
          sParameters: SParameterPoint[];
          cadRfFeatures: CadRfGeometryFeatures;
          resonantFreqGhz: number;
          radiationPattern?: RadiationPatternPoint[];
          peakGainDbi?: number;
          beamwidthDeg?: number;
          sidelobeLevelDb?: number;
          steerAngleDeg?: number;
        }
      | null
      | undefined;

    if (rfPreview) {
      if (Array.isArray(rfPreview.sParameters)) {
        setLiveSParams(rfPreview.sParameters);
      }
      setCadRfFeatures(rfPreview.cadRfFeatures ?? null);
      if (Array.isArray(rfPreview.radiationPattern)) {
        setLiveRadiationPattern(rfPreview.radiationPattern);
        setLiveRadiationMeta({
          peakGainDbi: rfPreview.peakGainDbi,
          beamwidthDeg: rfPreview.beamwidthDeg,
          sidelobeLevelDb: rfPreview.sidelobeLevelDb,
          steerAngleDeg: rfPreview.steerAngleDeg,
        });
      }
      if (activeScenario && rfPreview.cadRfFeatures?.isCustomCad) {
        const fRes = rfPreview.cadRfFeatures.derivedResFreqGhz;
        const halfSpan = Math.max(0.8, fRes * 0.32);
        const nextBc: BoundaryConditions = {
          ...activeScenario.boundaryConditions,
          rfCenterFreqGhz: fRes,
          rfFreqStartGhz: Math.max(0.2, Number((fRes - halfSpan).toFixed(2))),
          rfFreqEndGhz: Number((fRes + halfSpan).toFixed(2)),
        };
        setBundle((prev) =>
          prev
            ? {
                ...prev,
                scenarios: prev.scenarios.map((s) =>
                  s.id === activeScenario.id ? { ...s, boundaryConditions: nextBc } : s
                ),
              }
            : prev
        );
      }
    } else if (activeScenario) {
      refreshRfPreview(activeScenario.boundaryConditions, bundle.materials, asset.parts);
    }

    if (asset.parts[0]) {
      setSelectedNode({ type: 'part', id: asset.parts[0].id });
    }
    setActiveTab('3d_webgl');
    const rfTag = rfPreview?.cadRfFeatures?.isCustomCad
      ? ` Detected ${rfPreview.cadRfFeatures.elementCount}-el cavity (${rfPreview.cadRfFeatures.patchLengthMm}×${rfPreview.cadRfFeatures.patchWidthMm}mm, fr=${rfPreview.cadRfFeatures.derivedResFreqGhz} GHz).`
      : '';
    setNotifications((prev) => [
      `Uploaded ${asset.fileName} to RustFS (${asset.triangleCount.toLocaleString()} triangles).${rfTag} Click Run Solver to solve CFD+RF.`,
      ...prev.slice(0, 7),
    ]);
  };

  const handleCopilotActions = async (actions: CopilotAction[]) => {
    if (!bundle || !activeScenario) return;

    for (const act of actions) {
      if (act.tool === 'set_boundary_conditions') {
        const bcPatch: Partial<BoundaryConditions> = {};
        if (typeof act.args.airflowCfm === 'number') bcPatch.airflowCfm = act.args.airflowCfm;
        if (typeof act.args.inletTempC === 'number') bcPatch.inletTempC = act.args.inletTempC;
        if (typeof act.args.ambientTempC === 'number') bcPatch.ambientTempC = act.args.ambientTempC;
        if (typeof act.args.heatDissipationW === 'number')
          bcPatch.heatDissipationW = act.args.heatDissipationW;
        if (typeof act.args.rfPortImpedanceOhm === 'number')
          bcPatch.rfPortImpedanceOhm = act.args.rfPortImpedanceOhm;
        if (typeof act.args.rfFreqStartGhz === 'number')
          bcPatch.rfFreqStartGhz = act.args.rfFreqStartGhz;
        if (typeof act.args.rfFreqEndGhz === 'number') bcPatch.rfFreqEndGhz = act.args.rfFreqEndGhz;
        await handleUpdateBC(bcPatch);
      } else if (act.tool === 'assign_part_material') {
        const pName = String(act.args.partName || '').toLowerCase();
        const mName = String(act.args.materialName || '').toLowerCase();
        const part = bundle.project.parts.find((p) =>
          p.name.toLowerCase().includes(pName)
        );
        const mat = bundle.materials.find((m) => m.name.toLowerCase().includes(mName));
        if (part && mat) {
          await handleAssignPartMaterial(part.id, mat.id);
        }
      } else if (act.tool === 'configure_solver') {
        const sPatch: Partial<SolverConfig> = {};
        if (typeof act.args.algorithm === 'string') {
          sPatch.algorithm = act.args.algorithm as SolverAlgorithm;
        }
        if (typeof act.args.maxIterations === 'number') {
          sPatch.maxIterations = act.args.maxIterations;
        }
        await updateScenarioPatch({
          solverConfig: { ...activeScenario.solverConfig, ...sPatch },
        });
      } else if (act.tool === 'create_and_run_scenario') {
        const newId = `scen-${Date.now()}`;
        const newScenario: SimulationScenario = {
          ...activeScenario,
          id: newId,
          isBaseline: false,
          name: String(act.args.name || 'AI Copilot Scenario'),
          description: String(act.args.description || 'Generated by AI Engineering Copilot'),
          boundaryConditions: {
            ...activeScenario.boundaryConditions,
            ...(typeof act.args.airflowCfm === 'number'
              ? { airflowCfm: act.args.airflowCfm }
              : {}),
            ...(typeof act.args.inletTempC === 'number'
              ? { inletTempC: act.args.inletTempC, ambientTempC: act.args.inletTempC }
              : {}),
            ...(typeof act.args.heatDissipationW === 'number'
              ? { heatDissipationW: act.args.heatDissipationW }
              : {}),
          },
          createdAt: new Date().toISOString(),
        };
        await fetch('/api/scenarios', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(newScenario),
        });
        setBundle((prev) =>
          prev
            ? {
                ...prev,
                scenarios: [...prev.scenarios, newScenario],
                project: { ...prev.project, activeScenarioId: newId },
              }
            : prev
        );
        await updateProjectPatch({ activeScenarioId: newId });
        if (act.args.runImmediately) {
          await handleRunSolver(newId);
        }
      } else if (act.tool === 'update_scripting_hook' && typeof act.args.scriptCode === 'string') {
        await updateScenarioPatch({ scriptCode: act.args.scriptCode });
        setActiveTab('scripting_ide');
      }
    }
  };

  if (loading || !bundle || !activeScenario) {
    return (
      <div className="w-full h-full bg-[#161B22] flex items-center justify-center text-xs text-[#8B949E]">
        Loading Multi Physics Simulator Workspace…
      </div>
    );
  }

  const { project, materials, scenarios, cadAssets, runs } = bundle;
  const step = project.activeWorkflowStep;

  const commandItems = [
    {
      label: 'Import 3D CAD File (.step, .stl, .obj, .glb)',
      category: 'Workflow',
      action: () => setModal('import_cad'),
    },
    {
      label: 'Run 3D CFD + RF Solver',
      category: 'Compute',
      action: () => handleRunSolver(),
    },
    {
      label: 'Open Scripting IDE (Parametric Sweeps)',
      category: 'View',
      action: () => setActiveTab('scripting_ide'),
    },
    {
      label: 'Open 2D Field Slice Plane',
      category: 'View',
      action: () => setActiveTab('field_slice'),
    },
    {
      label: 'Open AI Engineering Copilot',
      category: 'AI',
      action: () => setCopilotDrawerOpen(true),
    },
    {
      label: 'Configure Solver Algorithm & Turbulence Model',
      category: 'Settings',
      action: () => setModal('solver_settings'),
    },
    ...project.parts.map((p) => ({
      label: `Inspect CAD Part: ${p.name}`,
      category: 'Geometry',
      action: () => setSelectedNode({ type: 'part', id: p.id }),
    })),
  ];

  const handleWorkflowStepClick = (targetStep: WorkflowStep) => {
    if (targetStep === 'import_cad') {
      updateProjectPatch({ activeWorkflowStep: 'import_cad' });
      setModal('import_cad');
    } else if (targetStep === 'material_bc') {
      updateProjectPatch({ activeWorkflowStep: 'material_bc' });
      setSelectedNode({ type: 'part', id: project.parts[1]?.id || project.parts[0]?.id });
    } else if (targetStep === 'generate_mesh') {
      updateProjectPatch({
        activeWorkflowStep: 'generate_mesh',
        visualization: { ...project.visualization, meshWireframe: true },
      });
      setSelectedNode({ type: 'mesh_settings' });
    } else if (targetStep === 'run_solver') {
      handleRunSolver();
    } else if (targetStep === 'results') {
      updateProjectPatch({ activeWorkflowStep: 'results' });
      setDrawerCollapsed(false);
    }
  };

  return (
    <div className="w-full h-full flex flex-col bg-[#161B22] text-[#E6EDF3] overflow-hidden">
      {/* 1. TOP NAVIGATION & LINEAR WORKFLOW BAR (48px) */}
      <header className="h-12 px-3 bg-[#161B22] border-b border-[#2D333B] flex items-center justify-between shrink-0 gap-4">
        {/* Left Zone: Brand Mark + Back + Editable Project Title */}
        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          <div className="w-8 h-8 flex items-center justify-center shrink-0" title="Multi Physics Simulator">
            <svg viewBox="0 0 36 36" className="w-7 h-7">
              <path
                d="M18 3L31 10.5V25.5L18 33L5 25.5V10.5L18 3Z"
                fill="none"
                stroke="#38BDF8"
                strokeWidth="2.4"
              />
              <path
                d="M18 3V18M18 18L31 10.5M18 18L5 10.5M18 18V33"
                stroke="#0EA5E9"
                strokeWidth="2"
              />
              <circle cx="18" cy="18" r="2.8" fill="#BAE6FD" />
            </svg>
          </div>

          <button
            type="button"
            onClick={() => setModal('storage')}
            className="p-1 text-[#8B949E] hover:text-[#E6EDF3] rounded hover:bg-[#1F242D]"
            title="Switch Project / RustFS Assets"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          {editingTitle ? (
            <input
              autoFocus
              type="text"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                setEditingTitle(false);
                if (titleDraft.trim() && titleDraft.trim() !== project.name) {
                  updateProjectPatch({ name: titleDraft.trim() });
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setEditingTitle(false);
                  if (titleDraft.trim()) updateProjectPatch({ name: titleDraft.trim() });
                }
              }}
              className="h-7 px-2 bg-[#0D1117] border border-[#0EA5E9] rounded text-sm font-medium text-[#E6EDF3] focus:outline-none w-48"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setTitleDraft(project.name);
                setEditingTitle(true);
              }}
              className="flex items-center gap-2 text-[14px] font-medium text-[#E6EDF3] hover:text-white whitespace-nowrap group"
              title="Click to rename project"
            >
              <span>{project.name}</span>
              <Pencil className="w-3.5 h-3.5 text-[#8B949E] group-hover:text-[#38BDF8]" />
            </button>
          )}
        </div>

        {/* Center Zone: Segmented Linear Workflow Pipeline */}
        <nav className="flex items-center gap-2 shrink-0" aria-label="Simulation Workflow">
          <button
            type="button"
            onClick={() => handleWorkflowStepClick('import_cad')}
            className={`h-8 px-3 rounded-[4px] border text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              step === 'import_cad'
                ? 'bg-[#0EA5E9]/20 border-[#0EA5E9] text-[#E6EDF3]'
                : 'bg-[#1F242D] border-[#2D333B] text-[#C9D1D9] hover:border-[#444C56]'
            }`}
          >
            <Upload className="w-3.5 h-3.5 text-[#8B949E]" />
            <span>Import CAD</span>
          </button>

          <button
            type="button"
            onClick={() => handleWorkflowStepClick('material_bc')}
            className={`h-8 px-3 rounded-[4px] border text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              step === 'material_bc'
                ? 'bg-[#0EA5E9]/20 border-[#0EA5E9] text-[#FFFFFF]'
                : 'bg-[#1F242D] border-[#2D333B] text-[#C9D1D9] hover:border-[#444C56]'
            }`}
          >
            <Layers
              className={`w-3.5 h-3.5 ${
                step === 'material_bc' ? 'text-[#38BDF8]' : 'text-[#8B949E]'
              }`}
            />
            <span>Material &amp; BC</span>
          </button>

          <button
            type="button"
            onClick={() => handleWorkflowStepClick('generate_mesh')}
            className={`h-8 px-3 rounded-[4px] border text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              step === 'generate_mesh'
                ? 'bg-[#0EA5E9]/20 border-[#0EA5E9] text-[#FFFFFF]'
                : 'bg-[#1F242D] border-[#2D333B] text-[#C9D1D9] hover:border-[#444C56]'
            }`}
          >
            <Grid3X3
              className={`w-3.5 h-3.5 ${
                step === 'generate_mesh' ? 'text-[#38BDF8]' : 'text-[#8B949E]'
              }`}
            />
            <span>Generate Mesh</span>
          </button>

          <button
            type="button"
            onClick={() => handleWorkflowStepClick('run_solver')}
            className={`h-8 px-3.5 rounded-[4px] text-[12px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              isSolving
                ? 'bg-[#DC2626] hover:bg-[#B91C1C] text-white'
                : 'bg-[#16A34A] hover:bg-[#15803D] text-white'
            }`}
          >
            {isSolving ? (
              <>
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop Solver</span>
              </>
            ) : (
              <>
                <PlayCircle className="w-4 h-4" />
                <span>Run Solver</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => handleWorkflowStepClick('results')}
            className={`h-8 px-3 rounded-[4px] border text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              step === 'results'
                ? 'bg-[#0EA5E9]/20 border-[#0EA5E9] text-[#FFFFFF]'
                : 'bg-[#1F242D] border-[#2D333B] text-[#C9D1D9] hover:border-[#444C56]'
            }`}
          >
            <LineChart
              className={`w-3.5 h-3.5 ${
                step === 'results' ? 'text-[#38BDF8]' : 'text-[#8B949E]'
              }`}
            />
            <span>Results</span>
          </button>
        </nav>

        {/* Right Zone: Search, Help, Settings */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setModal('command')}
            className="p-1.5 text-[#8B949E] hover:text-[#E6EDF3] rounded hover:bg-[#1F242D]"
            title="Search & Command Palette (Ctrl+K)"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setModal('docs')}
            className="p-1.5 text-[#8B949E] hover:text-[#E6EDF3] rounded hover:bg-[#1F242D]"
            title="Physics Solver Documentation"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setModal('solver_settings')}
            className="p-1.5 text-[#8B949E] hover:text-[#E6EDF3] rounded hover:bg-[#1F242D] flex items-center gap-0.5"
            title="Global Solver & Algorithm Settings"
          >
            <Settings className="w-4 h-4" />
            <ChevronDown className="w-3 h-3" />
          </button>
        </div>
      </header>

      {/* MAIN WORKSPACE BODY */}
      <div className="flex-1 flex min-h-0 relative">
        {/* 2. FAR-LEFT VERTICAL ACTIVITY RAIL (44px) */}
        <aside className="w-[44px] shrink-0 bg-[#161B22] border-r border-[#2D333B] flex flex-col items-center justify-between py-2.5 select-none">
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => setModal('storage')}
              className="w-8 h-8 rounded flex items-center justify-center text-[#8B949E] hover:text-[#E6EDF3] hover:bg-[#1F242D]"
              title="Project Storage & RustFS CAD Assets"
            >
              <Folder className="w-[18px] h-[18px]" />
            </button>

            <button
              type="button"
              onClick={() => setModal('scenarios')}
              className="w-8 h-8 rounded flex items-center justify-center text-[#8B949E] hover:text-[#E6EDF3] hover:bg-[#1F242D]"
              title="Scenarios & Parametric Comparisons"
            >
              <Layers className="w-[18px] h-[18px]" />
            </button>

            <button
              type="button"
              onClick={() => setTreeCollapsed((c) => !c)}
              className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
                !treeCollapsed
                  ? 'bg-[#0EA5E9]/15 text-[#38BDF8]'
                  : 'text-[#8B949E] hover:text-[#E6EDF3] hover:bg-[#1F242D]'
              }`}
              title="Toggle Simulation Tree"
            >
              <GitBranch className="w-[18px] h-[18px]" />
            </button>

            <button
              type="button"
              onClick={() =>
                setActiveTab((t) => (t === 'scripting_ide' ? '3d_webgl' : 'scripting_ide'))
              }
              className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
                activeTab === 'scripting_ide'
                  ? 'bg-[#0EA5E9]/15 text-[#38BDF8]'
                  : 'text-[#8B949E] hover:text-[#E6EDF3] hover:bg-[#1F242D]'
              }`}
              title="Programmable Scripting IDE"
            >
              <Code2 className="w-[18px] h-[18px]" />
            </button>

            <button
              type="button"
              onClick={() => setModal('solver_settings')}
              className="w-8 h-8 rounded flex items-center justify-center text-[#8B949E] hover:text-[#E6EDF3] hover:bg-[#1F242D]"
              title="Compute Cluster & Turbulence Algorithms"
            >
              <Cpu className="w-[18px] h-[18px]" />
            </button>
          </div>

          <div className="flex flex-col items-center gap-2 relative">
            <button
              type="button"
              onClick={() => setNotificationsOpen((o) => !o)}
              className="w-8 h-8 rounded flex items-center justify-center text-[#8B949E] hover:text-[#E6EDF3] hover:bg-[#1F242D]"
              title="Solver Convergence Alerts"
            >
              <Bell className="w-[18px] h-[18px]" />
            </button>

            {notificationsOpen && (
              <div className="absolute left-11 bottom-8 z-40 w-72 bg-[#161B22] border border-[#2D333B] rounded shadow-xl p-2.5 text-xs">
                <div className="flex items-center justify-between pb-1.5 mb-1.5 border-b border-[#2D333B] text-[11px] uppercase tracking-wider text-[#8B949E]">
                  <span>Solver Events</span>
                  <button
                    type="button"
                    onClick={() => setNotificationsOpen(false)}
                    className="hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="space-y-1.5 max-h-44 overflow-y-auto text-[11px] text-[#C9D1D9]">
                  {notifications.map((n, i) => (
                    <div key={i} className="border-b border-[#21262D] pb-1">
                      {n}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                const payload = JSON.stringify(bundle, null, 2);
                const blob = new Blob([payload], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${project.name}_bundle.json`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="w-8 h-8 rounded flex items-center justify-center text-[#8B949E] hover:text-[#E6EDF3] hover:bg-[#1F242D]"
              title="Export Project Bundle JSON"
            >
              <LogOut className="w-[18px] h-[18px]" />
            </button>
          </div>
        </aside>

        {/* 3. LEFT SIDEBAR — SIMULATION TREE (260px) */}
        {!treeCollapsed && (
          <SimulationTree
            parts={project.parts}
            boundaryConditions={activeScenario.boundaryConditions}
            meshSettings={activeScenario.meshSettings}
            selectedNode={selectedNode}
            onSelectNode={setSelectedNode}
            onTogglePartVisibility={(partId) => {
              const nextParts = project.parts.map((p) =>
                p.id === partId ? { ...p, visible: !p.visible } : p
              );
              updateProjectPatch({ parts: nextParts });
            }}
            onTogglePartIsolate={(partId) => {
              const nextParts = project.parts.map((p) =>
                p.id === partId ? { ...p, isolated: !p.isolated } : { ...p, isolated: false }
              );
              updateProjectPatch({ parts: nextParts });
            }}
          />
        )}

        {/* 4. CENTER MAIN CANVAS & TELEMETRY DRAWER */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#111418]">
          {/* Viewport Tab Bar */}
          <div className="h-9 px-2 bg-[#161B22] border-b border-[#2D333B] flex items-center justify-between shrink-0">
            <div className="flex items-center gap-1 h-full pt-1">
              <button
                type="button"
                onClick={() => setActiveTab('3d_webgl')}
                className={`h-full px-3 rounded-t flex items-center gap-2 text-[12px] border-t border-x transition-colors ${
                  activeTab === '3d_webgl'
                    ? 'bg-[#1F242D] border-[#2D333B] text-[#E6EDF3] font-medium'
                    : 'bg-transparent border-transparent text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                <Box className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span>3D WebGL</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('scripting_ide')}
                className={`h-full px-3 rounded-t flex items-center gap-2 text-[12px] border-t border-x transition-colors ${
                  activeTab === 'scripting_ide'
                    ? 'bg-[#1F242D] border-[#2D333B] text-[#E6EDF3] font-medium'
                    : 'bg-transparent border-transparent text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                <Code2 className="w-3.5 h-3.5 text-[#8B949E]" />
                <span>Scripting IDE</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('field_slice')}
                className={`h-full px-3 rounded-t flex items-center gap-2 text-[12px] border-t border-x transition-colors ${
                  activeTab === 'field_slice'
                    ? 'bg-[#1F242D] border-[#2D333B] text-[#E6EDF3] font-medium'
                    : 'bg-transparent border-transparent text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                <Grid3X3 className="w-3.5 h-3.5 text-[#8B949E]" />
                <span>2D Field Slice</span>
              </button>
            </div>

            <div className="relative flex items-center gap-2 text-[11px] text-[#8B949E]">
              <span className="hidden xl:inline font-mono-tabular">
                {activeScenario.name} · {activeScenario.solverConfig.algorithm}
              </span>
              <button
                type="button"
                onClick={() => setViewportMenuOpen((o) => !o)}
                className="p-1 text-[#8B949E] hover:text-[#E6EDF3]"
                title="Viewport Options"
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>

              {viewportMenuOpen && (
                <div className="absolute right-0 top-7 z-30 w-44 bg-[#1F242D] border border-[#2D333B] rounded shadow-xl py-1 text-xs text-[#E6EDF3]">
                  <button
                    type="button"
                    onClick={() => {
                      setResetCamSignal((s) => s + 1);
                      setViewportMenuOpen(false);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2D333B]"
                  >
                    Reset Isometric Camera
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportPngSignal((s) => s + 1);
                      setViewportMenuOpen(false);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2D333B]"
                  >
                    Export Viewport PNG
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTreeCollapsed((c) => !c);
                      setViewportMenuOpen(false);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[#2D333B]"
                  >
                    {treeCollapsed ? 'Show Simulation Tree' : 'Hide Simulation Tree'}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Primary Active Viewport */}
          <div className="flex-1 min-h-0 relative">
            {activeTab === '3d_webgl' && (
              <Viewport3D
                parts={project.parts}
                materials={materials}
                boundaryConditions={activeScenario.boundaryConditions}
                meshSettings={activeScenario.meshSettings}
                visualization={project.visualization}
                latestRun={latestRun}
                tessellatedCad={tessellatedCad}
                customCadGroup={customCadGroup}
                selectedPartId={selectedNode.type === 'part' ? selectedNode.id : null}
                onSelectPart={(partName) => {
                  const found = project.parts.find((p) => p.name === partName);
                  if (found) setSelectedNode({ type: 'part', id: found.id });
                }}
                onUpdateVisualization={(vizPatch) =>
                  updateProjectPatch({
                    visualization: { ...project.visualization, ...vizPatch },
                  })
                }
                resetCameraSignal={resetCamSignal}
                exportScreenshotSignal={exportPngSignal}
              />
            )}

            {activeTab === 'scripting_ide' && (
              <ScriptingIde
                scriptCode={activeScenario.scriptCode}
                boundaryConditions={activeScenario.boundaryConditions}
                latestRun={latestRun}
                onChangeScript={(code) =>
                  setBundle((prev) =>
                    prev
                      ? {
                          ...prev,
                          scenarios: prev.scenarios.map((s) =>
                            s.id === activeScenario.id ? { ...s, scriptCode: code } : s
                          ),
                        }
                      : prev
                  )
                }
                onSaveScript={(code) => updateScenarioPatch({ scriptCode: code })}
                onUpdateBC={handleUpdateBC}
                onUpdateCustomExpression={(expr) =>
                  updateProjectPatch({
                    visualization: { ...project.visualization, customExpression: expr },
                  })
                }
                onRunSweep={async (parameter, values) => {
                  const resp = await fetch('/api/solver/sweep', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      projectId: project.id,
                      scenarioId: activeScenario.id,
                      parameter,
                      values,
                    }),
                  });
                  const data = await resp.json();
                  return data.results || [];
                }}
              />
            )}

            {activeTab === 'field_slice' && (
              <FieldSlice2D
                parts={project.parts}
                boundaryConditions={activeScenario.boundaryConditions}
                visualization={project.visualization}
                latestRun={latestRun}
              />
            )}
          </div>

          {/* Bottom Telemetry & Plots Drawer */}
          <TelemetryDrawer
            collapsed={drawerCollapsed}
            onToggleCollapse={() => setDrawerCollapsed((c) => !c)}
            convergenceHistory={liveConvergence}
            sParameters={liveSParams}
            iterationsCompleted={liveIter}
            maxIterations={activeScenario.solverConfig.maxIterations}
            finalResidual={liveResidual}
            isSolving={isSolving}
            portImpedanceOhm={activeScenario.boundaryConditions.rfPortImpedanceOhm}
            cadRfFeatures={cadRfFeatures}
            radiationPattern={liveRadiationPattern}
            radiationMeta={liveRadiationMeta}
            designChecks={liveDesignChecks}
            runs={runs}
          />
        </main>

        {/* 5. RIGHT SIDEBAR — PROPERTIES INSPECTOR (280px) */}
        <PropertiesPanel
          selectedNode={selectedNode}
          parts={project.parts}
          materials={materials}
          boundaryConditions={activeScenario.boundaryConditions}
          meshSettings={activeScenario.meshSettings}
          solverConfig={activeScenario.solverConfig}
          visualization={project.visualization}
          onAssignPartMaterial={handleAssignPartMaterial}
          onUpdatePart={handleUpdatePart}
          onUpdateMaterial={handleUpdateMaterial}
          onUpdateBC={handleUpdateBC}
          onUpdateMesh={(meshPatch) =>
            updateScenarioPatch({
              meshSettings: { ...activeScenario.meshSettings, ...meshPatch },
            })
          }
          onUpdateSolver={(solverPatch) =>
            updateScenarioPatch({
              solverConfig: { ...activeScenario.solverConfig, ...solverPatch },
            })
          }
          onUpdateVisualization={(vizPatch) =>
            updateProjectPatch({
              visualization: { ...project.visualization, ...vizPatch },
            })
          }
          onRegenerateMesh={() => {
            updateProjectPatch({
              visualization: { ...project.visualization, meshWireframe: true },
            });
            setNotifications((prev) => [
              `Adaptive mesh rebuilt: ${activeScenario.meshSettings.cellCountLabel} cells (${activeScenario.meshSettings.nx}×${activeScenario.meshSettings.ny}×${activeScenario.meshSettings.nz}).`,
              ...prev.slice(0, 7),
            ]);
          }}
        />

        {/* Floating AI Engineering Copilot Drawer */}
        {copilotDrawerOpen && (
          <div className="fixed bottom-16 right-4 z-40 w-[390px] h-[480px] border border-[#2D333B] rounded-md shadow-2xl overflow-hidden">
            <CopilotPanel
              projectId={project.id}
              scenarioId={activeScenario.id}
              onExecuteActions={handleCopilotActions}
              onClose={() => setCopilotDrawerOpen(false)}
            />
          </div>
        )}

        {/* Bottom-Right Floating Cyan AI Copilot Button (matches reference image) */}
        <button
          type="button"
          onClick={() => setCopilotDrawerOpen((o) => !o)}
          className="fixed bottom-4 right-4 z-40 w-11 h-11 rounded-full bg-[#0EA5E9] hover:bg-[#0284C7] text-white shadow-lg flex items-center justify-center transition-transform active:scale-95"
          title="AI Engineering Copilot"
          aria-label="Open AI Engineering Copilot"
        >
          <MessageSquare className="w-5 h-5 fill-current" />
        </button>
      </div>

      {/* MODALS */}
      {modal === 'import_cad' && (
        <ImportCadModal
          onClose={() => setModal(null)}
          onUploadFile={handleUploadCad}
          onResetDefaultAssembly={async () => {
            setTessellatedCad(null);
            setCustomCadGroup(null);
            setCadRfFeatures(null);
            await fetch(`/api/projects/${encodeURIComponent(project.id)}/restore-default-cad`, {
              method: 'POST',
            });
            await loadProjectBundle(project.id);
          }}
        />
      )}

      {modal === 'solver_settings' && (
        <SolverSettingsModal
          solverConfig={activeScenario.solverConfig}
          onUpdate={(patch) =>
            updateScenarioPatch({
              solverConfig: { ...activeScenario.solverConfig, ...patch },
            })
          }
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'scenarios' && (
        <ScenariosModal
          scenarios={scenarios}
          activeScenarioId={activeScenario.id}
          runs={runs}
          onSelectScenario={(id) => {
            updateProjectPatch({ activeScenarioId: id });
            const matchedRun = runs.find((r) => r.scenarioId === id);
            if (matchedRun) {
              setLiveConvergence(matchedRun.convergenceHistory);
              setLiveSParams(matchedRun.sParameters);
              setLiveIter(matchedRun.iterationsCompleted);
              setLiveResidual(matchedRun.finalResidual);
              setCadRfFeatures(matchedRun.summary.cadRfFeatures ?? null);
              setLiveRadiationPattern(matchedRun.summary.radiationPattern ?? []);
              setLiveRadiationMeta(
                matchedRun.summary.peakGainDbi !== undefined
                  ? {
                      peakGainDbi: matchedRun.summary.peakGainDbi,
                      beamwidthDeg: matchedRun.summary.beamwidthDeg,
                      sidelobeLevelDb: matchedRun.summary.sidelobeLevelDb,
                      steerAngleDeg: matchedRun.summary.steerAngleDeg,
                    }
                  : null
              );
              setLiveDesignChecks(matchedRun.summary.designChecks ?? null);
            }
          }}
          onCloneScenario={async (name) => {
            const newId = `scen-${Date.now()}`;
            const cloned: SimulationScenario = {
              ...activeScenario,
              id: newId,
              name,
              isBaseline: false,
              createdAt: new Date().toISOString(),
            };
            await fetch('/api/scenarios', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(cloned),
            });
            setBundle((prev) =>
              prev ? { ...prev, scenarios: [...prev.scenarios, cloned] } : prev
            );
            await updateProjectPatch({ activeScenarioId: newId });
          }}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'storage' && (
        <StorageProjectsModal
          projects={projectsList}
          activeProjectId={project.id}
          cadAssets={cadAssets}
          runs={runs}
          onSwitchProject={(id) => loadProjectBundle(id)}
          onCreateProject={async (name) => {
            const resp = await fetch('/api/projects', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name }),
            });
            const created = (await resp.json()) as SimulationProject;
            await loadProjectBundle(created.id);
          }}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'command' && (
        <CommandPaletteModal items={commandItems} onClose={() => setModal(null)} />
      )}

      {modal === 'docs' && <DocsModal onClose={() => setModal(null)} />}
    </div>
  );
}
