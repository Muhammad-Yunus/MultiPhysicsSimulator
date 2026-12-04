import React, { useState } from 'react';
import {
  Check,
  Copy,
  Database,
  FileCode2,
  FolderPlus,
  HardDrive,
  Search,
  Upload,
  X,
} from 'lucide-react';
import type {
  CadAssetRecord,
  DiscretizationScheme,
  SimulationProject,
  SimulationRunRecord,
  SimulationScenario,
  SolverAlgorithm,
  SolverConfig,
} from '../../shared/types.ts';

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  widthClass?: string;
}

const ModalShell: React.FC<ModalShellProps> = ({
  title,
  onClose,
  children,
  widthClass = 'max-w-xl',
}) => (
  <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
    <div
      className={`w-full ${widthClass} bg-[#161B22] border border-[#2D333B] rounded-md shadow-2xl flex flex-col max-h-[85vh]`}
    >
      <div className="h-10 px-4 border-b border-[#2D333B] flex items-center justify-between shrink-0">
        <span className="text-xs font-semibold uppercase tracking-wider text-[#E6EDF3]">
          {title}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-[#8B949E] hover:text-white p-1"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="p-4 overflow-y-auto text-xs text-[#C9D1D9] space-y-4">
        {children}
      </div>
    </div>
  </div>
);

export const ImportCadModal: React.FC<{
  onClose: () => void;
  onUploadFile: (file: File) => Promise<void>;
  onResetDefaultAssembly: () => void;
}> = ({ onClose, onUploadFile, onResetDefaultAssembly }) => {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      await onUploadFile(file);
      onClose();
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <ModalShell title="Import 3D CAD Assembly (RustFS S3)" onClose={onClose}>
      <p className="text-[#8B949E] leading-relaxed">
        Upload `.step`, `.stp`, `.iges`, `.stl`, `.obj`, or `.glb` CAD models. Files are
        checksummed (SHA-256), stored in RustFS object storage, parsed into selectable sub-assemblies,
        and rendered directly in the 3D WebGL2 viewport.
      </p>

      <label className="flex flex-col items-center justify-center border border-dashed border-[#3D444D] hover:border-[#0EA5E9] rounded-md py-10 px-4 cursor-pointer bg-[#0D1117] transition-colors">
        <Upload className="w-7 h-7 text-[#38BDF8] mb-2" />
        <span className="text-sm font-medium text-[#E6EDF3]">
          {uploading ? 'Uploading & Tessellating CAD…' : 'Choose 3D CAD File'}
        </span>
        <span className="text-[11px] text-[#8B949E] mt-1">
          Supports STEP, IGES, STL (ASCII/Binary), OBJ, GLB/glTF
        </span>
        <input
          type="file"
          accept=".step,.stp,.iges,.igs,.stl,.obj,.glb,.gltf"
          className="hidden"
          disabled={uploading}
          onChange={(e) => handleFile(e.target.files?.[0])}
        />
      </label>

      {error && (
        <div className="p-2.5 bg-red-950/40 border border-red-800/60 rounded text-red-200">
          {error}
        </div>
      )}

      <div className="flex items-center justify-between pt-2 border-t border-[#2D333B]">
        <button
          type="button"
          onClick={() => {
            onResetDefaultAssembly();
            onClose();
          }}
          className="px-3 py-1.5 bg-[#1F242D] hover:bg-[#282E38] border border-[#2D333B] rounded text-[#E6EDF3]"
        >
          Restore Default Panel_Thermal_RF Assembly
        </button>
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 bg-[#0D1117] border border-[#2D333B] rounded text-[#8B949E] hover:text-white"
        >
          Cancel
        </button>
      </div>
    </ModalShell>
  );
};

export const SolverSettingsModal: React.FC<{
  solverConfig: SolverConfig;
  onUpdate: (patch: Partial<SolverConfig>) => void;
  onClose: () => void;
}> = ({ solverConfig, onUpdate, onClose }) => (
  <ModalShell title="Solver & Numerical Compute Configuration" onClose={onClose}>
    <div className="grid grid-cols-2 gap-3">
      <div>
        <label className="block text-[#8B949E] mb-1">CFD / RF Algorithm</label>
        <select
          value={solverConfig.algorithm}
          onChange={(e) => onUpdate({ algorithm: e.target.value as SolverAlgorithm })}
          className="w-full h-8 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[#E6EDF3]"
        >
          <option value="LBM_D3Q19">LBM D3Q19 + Thermal D3Q7</option>
          <option value="LBM_D3Q27_MRT">LBM D3Q27 MRT Collision</option>
          <option value="FVM_K_OMEGA_SST">FVM SIMPLE (k-ω SST)</option>
          <option value="FVM_K_EPSILON">FVM SIMPLE (Standard k-ε)</option>
          <option value="FVM_SMAGORINSKY_LES">FVM PIMPLE (Smagorinsky LES)</option>
          <option value="FDTD_RF_CHT">3D FDTD RF + CHT Coupled</option>
        </select>
      </div>

      <div>
        <label className="block text-[#8B949E] mb-1">Discretization Scheme</label>
        <select
          value={solverConfig.discretization}
          onChange={(e) =>
            onUpdate({ discretization: e.target.value as DiscretizationScheme })
          }
          className="w-full h-8 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[#E6EDF3]"
        >
          <option value="upwind">First-Order Upwind</option>
          <option value="second_order_central">Second-Order Central</option>
          <option value="quick">QUICK Bounded</option>
        </select>
      </div>

      <div>
        <label className="block text-[#8B949E] mb-1">Max Iterations</label>
        <input
          type="number"
          min={100}
          max={1200}
          step={50}
          value={solverConfig.maxIterations}
          onChange={(e) =>
            onUpdate({ maxIterations: Math.max(100, parseInt(e.target.value, 10) || 500) })
          }
          className="w-full h-8 px-2 bg-[#0D1117] border border-[#2D333B] rounded font-mono-tabular text-[#E6EDF3]"
        />
      </div>

      <div>
        <label className="block text-[#8B949E] mb-1">Target Residual</label>
        <select
          value={solverConfig.targetResidual}
          onChange={(e) => onUpdate({ targetResidual: parseFloat(e.target.value) })}
          className="w-full h-8 px-2 bg-[#0D1117] border border-[#2D333B] rounded font-mono-tabular text-[#E6EDF3]"
        >
          <option value={1e-3}>1.0e-3</option>
          <option value={1e-4}>1.0e-4</option>
          <option value={1e-5}>1.0e-5</option>
          <option value={1e-6}>1.0e-6</option>
        </select>
      </div>

      <div>
        <label className="block text-[#8B949E] mb-1">Relaxation Factor (ω)</label>
        <input
          type="number"
          step="0.05"
          min={0.2}
          max={0.95}
          value={solverConfig.relaxationFactor}
          onChange={(e) =>
            onUpdate({ relaxationFactor: parseFloat(e.target.value) || 0.72 })
          }
          className="w-full h-8 px-2 bg-[#0D1117] border border-[#2D333B] rounded font-mono-tabular text-[#E6EDF3]"
        />
      </div>

      <div>
        <label className="block text-[#8B949E] mb-1">Courant (CFL) Target</label>
        <input
          type="number"
          step="0.05"
          min={0.1}
          max={1.0}
          value={solverConfig.courantNumber}
          onChange={(e) =>
            onUpdate({ courantNumber: parseFloat(e.target.value) || 0.45 })
          }
          className="w-full h-8 px-2 bg-[#0D1117] border border-[#2D333B] rounded font-mono-tabular text-[#E6EDF3]"
        />
      </div>
    </div>

    <label className="flex items-center gap-2 cursor-pointer pt-1">
      <input
        type="checkbox"
        className="cad-checkbox"
        checked={solverConfig.rfCoupledHeating}
        onChange={(e) => onUpdate({ rfCoupledHeating: e.target.checked })}
      />
      <span className="text-[#E6EDF3]">
        Couple 3D RF Dielectric &amp; Joule Losses into Thermal CHT Solver
      </span>
    </label>

    <div className="flex justify-end pt-2 border-t border-[#2D333B]">
      <button
        type="button"
        onClick={onClose}
        className="px-4 py-1.5 bg-[#0EA5E9] hover:bg-[#0284C7] text-white rounded font-medium"
      >
        Done
      </button>
    </div>
  </ModalShell>
);

export const ScenariosModal: React.FC<{
  scenarios: SimulationScenario[];
  activeScenarioId: string;
  runs: SimulationRunRecord[];
  onSelectScenario: (id: string) => void;
  onCloneScenario: (name: string) => Promise<void>;
  onClose: () => void;
}> = ({ scenarios, activeScenarioId, runs, onSelectScenario, onCloneScenario, onClose }) => {
  const [newName, setNewName] = useState('');

  return (
    <ModalShell
      title="Scenario Manager & Multi-Run Delta Comparison"
      onClose={onClose}
      widthClass="max-w-2xl"
    >
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New scenario name (e.g. 20 CFM High-Flow)…"
          className="flex-1 h-8 px-2.5 bg-[#0D1117] border border-[#2D333B] rounded text-[#E6EDF3]"
        />
        <button
          type="button"
          onClick={async () => {
            if (!newName.trim()) return;
            await onCloneScenario(newName.trim());
            setNewName('');
          }}
          className="h-8 px-3 bg-[#0EA5E9] hover:bg-[#0284C7] text-white rounded font-medium flex items-center gap-1.5"
        >
          <Copy className="w-3.5 h-3.5" />
          Clone Active
        </button>
      </div>

      <div className="space-y-2">
        {scenarios.map((s) => {
          const run = runs.find((r) => r.scenarioId === s.id);
          const active = s.id === activeScenarioId;
          return (
            <div
              key={s.id}
              onClick={() => onSelectScenario(s.id)}
              className={`p-3 rounded border cursor-pointer flex items-center justify-between transition-colors ${
                active
                  ? 'bg-[#1F242D] border-[#0EA5E9]'
                  : 'bg-[#0D1117] border-[#2D333B] hover:border-[#444C56]'
              }`}
            >
              <div>
                <div className="flex items-center gap-2 font-medium text-[#E6EDF3]">
                  <span>{s.name}</span>
                  {active && <Check className="w-3.5 h-3.5 text-[#38BDF8]" />}
                </div>
                <div className="text-[11px] text-[#8B949E] mt-0.5">
                  {s.solverConfig.algorithm} · {s.boundaryConditions.airflowCfm} CFM ·{' '}
                  {s.boundaryConditions.inletTempC}°C · {s.boundaryConditions.heatDissipationW}W
                </div>
              </div>

              {run ? (
                <div className="text-right font-mono-tabular text-[11px]">
                  <div className="text-[#E6EDF3]">Tmax: {run.summary.maxTempC}°C</div>
                  <div className="text-[#38BDF8]">
                    S11: {run.summary.minS11Db} dB @ {run.summary.resonantFreqGhz} GHz
                  </div>
                </div>
              ) : (
                <span className="text-[11px] text-[#8B949E]">Not yet solved</span>
              )}
            </div>
          );
        })}
      </div>
    </ModalShell>
  );
};

export const StorageProjectsModal: React.FC<{
  projects: SimulationProject[];
  activeProjectId: string;
  cadAssets: CadAssetRecord[];
  runs: SimulationRunRecord[];
  onSwitchProject: (id: string) => void;
  onCreateProject: (name: string) => Promise<void>;
  onClose: () => void;
}> = ({
  projects,
  activeProjectId,
  cadAssets,
  runs,
  onSwitchProject,
  onCreateProject,
  onClose,
}) => {
  const [name, setName] = useState('');

  return (
    <ModalShell
      title="Projects, PostgreSQL & RustFS CAD Artifacts"
      onClose={onClose}
      widthClass="max-w-2xl"
    >
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Create new simulation project…"
          className="flex-1 h-8 px-2.5 bg-[#0D1117] border border-[#2D333B] rounded text-[#E6EDF3]"
        />
        <button
          type="button"
          onClick={async () => {
            if (!name.trim()) return;
            await onCreateProject(name.trim());
            setName('');
          }}
          className="h-8 px-3 bg-[#0EA5E9] hover:bg-[#0284C7] text-white rounded font-medium flex items-center gap-1.5"
        >
          <FolderPlus className="w-3.5 h-3.5" />
          New Project
        </button>
      </div>

      <div>
        <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#8B949E] mb-2">
          <Database className="w-3.5 h-3.5" />
          Saved Projects
        </div>
        <div className="space-y-1.5">
          {projects.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                onSwitchProject(p.id);
                onClose();
              }}
              className={`w-full px-3 py-2 rounded border text-left flex items-center justify-between ${
                p.id === activeProjectId
                  ? 'bg-[#1F242D] border-[#0EA5E9] text-[#E6EDF3]'
                  : 'bg-[#0D1117] border-[#2D333B] text-[#C9D1D9] hover:bg-[#1F242D]/50'
              }`}
            >
              <span className="font-medium">{p.name}</span>
              <span className="text-[11px] font-mono-tabular text-[#8B949E]">
                {p.parts.length} parts
              </span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#8B949E] mb-2">
          <HardDrive className="w-3.5 h-3.5" />
          RustFS S3 CAD &amp; Volumetric Field Objects
        </div>
        <div className="space-y-1.5 font-mono-tabular text-[11px]">
          {cadAssets.map((a) => (
            <div
              key={a.id}
              className="px-3 py-2 bg-[#0D1117] border border-[#2D333B] rounded flex items-center justify-between"
            >
              <div>
                <div className="text-[#E6EDF3]">{a.fileName}</div>
                <div className="text-[#8B949E] text-[10px]">
                  {a.rustfsKey} · {(a.sizeBytes / 1024).toFixed(1)} KB · {a.triangleCount.toLocaleString()} tris
                </div>
              </div>
              <a
                href={`/api/storage/object?key=${encodeURIComponent(a.rustfsKey)}`}
                download={a.fileName}
                className="text-[#38BDF8] hover:underline"
              >
                Download
              </a>
            </div>
          ))}
          {runs.slice(0, 3).map((r) =>
            r.rustfsFieldKey ? (
              <div
                key={r.id}
                className="px-3 py-2 bg-[#0D1117] border border-[#2D333B] rounded flex items-center justify-between"
              >
                <div>
                  <div className="text-[#E6EDF3]">Volumetric Run: {r.scenarioName}</div>
                  <div className="text-[#8B949E] text-[10px]">{r.rustfsFieldKey}</div>
                </div>
                <a
                  href={`/api/storage/object?key=${encodeURIComponent(r.rustfsFieldKey)}`}
                  download={`${r.id}.json`}
                  className="text-[#38BDF8] hover:underline"
                >
                  JSON Snapshot
                </a>
              </div>
            ) : null
          )}
        </div>
      </div>
    </ModalShell>
  );
};

export const CommandPaletteModal: React.FC<{
  items: Array<{ label: string; category: string; action: () => void }>;
  onClose: () => void;
}> = ({ items, onClose }) => {
  const [query, setQuery] = useState('');
  const filtered = items.filter(
    (it) =>
      it.label.toLowerCase().includes(query.toLowerCase()) ||
      it.category.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-start justify-center pt-20 p-4">
      <div className="w-full max-w-lg bg-[#161B22] border border-[#2D333B] rounded-md shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2 px-3 h-10 border-b border-[#2D333B]">
          <Search className="w-4 h-4 text-[#8B949E]" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search CAD parts, boundary conditions, algorithms, or actions…"
            className="flex-1 bg-transparent text-xs text-[#E6EDF3] focus:outline-none"
          />
          <button type="button" onClick={onClose} className="text-[#8B949E] hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="max-h-72 overflow-y-auto divide-y divide-[#21262D]">
          {filtered.map((it, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => {
                it.action();
                onClose();
              }}
              className="w-full px-3 py-2 text-left hover:bg-[#1F242D] flex items-center justify-between text-xs"
            >
              <span className="text-[#E6EDF3]">{it.label}</span>
              <span className="text-[10px] text-[#8B949E] uppercase">{it.category}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

export const DocsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <ModalShell title="Multiphysics Solver Reference & Shortcuts" onClose={onClose}>
    <div className="space-y-3 leading-relaxed">
      <div>
        <h4 className="font-semibold text-[#E6EDF3] flex items-center gap-1.5 mb-1">
          <FileCode2 className="w-3.5 h-3.5 text-[#38BDF8]" />
          Coupled CFD &amp; Thermal Formulations
        </h4>
        <p className="text-[#8B949E]">
          Supports Lattice Boltzmann (D3Q19 / D3Q27 MRT) and Finite Volume SIMPLE/PIMPLE with
          Laminar, Standard k-ε, k-ω SST, and Smagorinsky LES turbulence closures coupled with
          solid conjugate heat conduction (Fourier equation).
        </p>
      </div>
      <div>
        <h4 className="font-semibold text-[#E6EDF3] mb-1">3D RF Electromagnetic FDTD</h4>
        <p className="text-[#8B949E]">
          Computes port reflection S11(dB), insertion S21(dB), VSWR, and complex impedance across
          1.0–3.0 GHz with temperature-dependent substrate permittivity drift and dielectric Joule
          heating feedback.
        </p>
      </div>
      <div className="p-2.5 bg-[#0D1117] border border-[#2D333B] rounded font-mono-tabular text-[11px] space-y-1">
        <div>Ctrl+K — Open Global Command Palette</div>
        <div>Click 3D Part — Inspect Material &amp; Physics Properties</div>
        <div>ViewCube (X/Y/Z) — Smooth Orthographic / Iso Camera Snap</div>
      </div>
    </div>
  </ModalShell>
);
