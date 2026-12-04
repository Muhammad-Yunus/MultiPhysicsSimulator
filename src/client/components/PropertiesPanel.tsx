import React from 'react';
import type {
  AirflowDirection,
  BoundaryConditions,
  CadPartNode,
  MaterialRecord,
  MeshResolution,
  MeshSettings,
  SolverAlgorithm,
  SolverConfig,
  VisualizationSettings,
} from '../../shared/types.ts';
import type { SelectedTreeNode } from './SimulationTree.tsx';

interface PropertiesPanelProps {
  selectedNode: SelectedTreeNode;
  parts: CadPartNode[];
  materials: MaterialRecord[];
  boundaryConditions: BoundaryConditions;
  meshSettings: MeshSettings;
  solverConfig: SolverConfig;
  visualization: VisualizationSettings;
  onAssignPartMaterial: (partId: string, materialId: string) => void;
  onUpdatePart: (partId: string, patch: Partial<CadPartNode>) => void;
  onUpdateMaterial: (material: MaterialRecord) => void;
  onUpdateBC: (patch: Partial<BoundaryConditions>) => void;
  onUpdateMesh: (patch: Partial<MeshSettings>) => void;
  onUpdateSolver: (patch: Partial<SolverConfig>) => void;
  onUpdateVisualization: (patch: Partial<VisualizationSettings>) => void;
  onRegenerateMesh: () => void;
}

const MESH_PRESETS: Record<
  MeshResolution,
  { nx: number; ny: number; nz: number; cellCount: number; label: string; sizeMm: number }
> = {
  coarse: { nx: 28, ny: 14, nz: 26, cellCount: 380000, label: '380K', sizeMm: 3.4 },
  medium: { nx: 38, ny: 18, nz: 36, cellCount: 780000, label: '780K', sizeMm: 2.4 },
  fine: { nx: 48, ny: 24, nz: 44, cellCount: 1240000, label: '1.24M', sizeMm: 1.8 },
  ultra: { nx: 64, ny: 32, nz: 58, cellCount: 2850000, label: '2.85M', sizeMm: 1.1 },
};

export const PropertiesPanel: React.FC<PropertiesPanelProps> = ({
  selectedNode,
  parts,
  materials,
  boundaryConditions,
  meshSettings,
  solverConfig,
  visualization,
  onAssignPartMaterial,
  onUpdatePart,
  onUpdateMaterial,
  onUpdateBC,
  onUpdateMesh,
  onUpdateSolver,
  onUpdateVisualization,
  onRegenerateMesh,
}) => {
  // Determine which CAD part material to edit (default to PCB_Main so Copper / 400 / 0.02 mirrors reference)
  const activePart =
    selectedNode.type === 'part'
      ? parts.find((p) => p.id === selectedNode.id) || parts[1] || parts[0]
      : parts.find((p) => p.role === 'pcb') || parts[0];

  const activeMaterial =
    materials.find((m) => m.id === activePart?.materialId) || materials[0];

  const freqLabel = `${boundaryConditions.rfFreqStartGhz.toFixed(1)} - ${boundaryConditions.rfFreqEndGhz.toFixed(1)} GHz`;

  return (
    <aside className="w-[280px] shrink-0 bg-[#161B22] border-l border-[#2D333B] flex flex-col h-full select-none">
      <div className="h-9 px-3 border-b border-[#2D333B] flex items-center justify-between shrink-0">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#9CA3AF]">
          PROPERTIES
        </span>
        {activePart && (
          <span className="text-[11px] text-[#38BDF8] truncate max-w-[140px]">
            {selectedNode.type === 'heat_source'
              ? 'Heat Source'
              : selectedNode.type === 'fan_curve'
                ? 'Fan Curve'
                : selectedNode.type === 'waveguide_port'
                  ? 'Waveguide Port'
                  : selectedNode.type === 'mesh_settings'
                    ? 'Mesh Grid'
                    : activePart.name}
          </span>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4 text-[12px]">
        {/* Material Inspector */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[12px] font-medium text-[#E6EDF3] shrink-0">Material</h3>
            {activePart && (
              <span
                className="text-[10px] text-[#8B949E] truncate text-right"
                title={activePart.name}
              >
                {activePart.name}
              </span>
            )}
          </div>

          <div className="grid grid-cols-[105px_1fr] items-center gap-2">
            <label className="text-[#9CA3AF] truncate">{activeMaterial.name}</label>
            <select
              aria-label="Select Material"
              value={activeMaterial.id}
              onChange={(e) => {
                if (activePart) {
                  onAssignPartMaterial(activePart.id, e.target.value);
                }
              }}
              className="h-7 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
            >
              {materials.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-[105px_1fr] items-center gap-2">
            <label className="text-[#9CA3AF]">Thermal Cond:</label>
            <input
              type="number"
              step="0.1"
              value={activeMaterial.thermalConductivity}
              onChange={(e) =>
                onUpdateMaterial({
                  ...activeMaterial,
                  thermalConductivity: Math.max(0.01, parseFloat(e.target.value) || 0.01),
                })
              }
              className="h-7 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] font-mono-tabular text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
            />
          </div>

          <div className="grid grid-cols-[105px_1fr] items-center gap-2">
            <label
              className="text-[#9CA3AF] truncate"
              title={`${activeMaterial.name} Loss Tangent (tan δ)`}
            >
              Loss Tangent:
            </label>
            <input
              type="number"
              step="0.001"
              value={activeMaterial.lossTangent}
              onChange={(e) =>
                onUpdateMaterial({
                  ...activeMaterial,
                  lossTangent: Math.max(0, parseFloat(e.target.value) || 0),
                })
              }
              className="h-7 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] font-mono-tabular text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
            />
          </div>

          {(selectedNode.type === 'waveguide_port' ||
            activePart?.role === 'pcb' ||
            activeMaterial.category === 'dielectric') && (
            <div className="grid grid-cols-[105px_1fr] items-center gap-2">
              <label className="text-[#9CA3AF]">Permittivity (εr):</label>
              <input
                type="number"
                step="0.05"
                value={activeMaterial.relativePermittivity}
                onChange={(e) =>
                  onUpdateMaterial({
                    ...activeMaterial,
                    relativePermittivity: Math.max(1, parseFloat(e.target.value) || 1),
                  })
                }
                className="h-7 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] font-mono-tabular text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
              />
            </div>
          )}

          {selectedNode.type === 'part' && activePart && (
            <div className="pt-2 mt-2 border-t border-[#21262D] space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#9CA3AF]">
                Part Physics Role
              </div>
              <div className="grid grid-cols-[105px_1fr] items-center gap-2">
                <label className="text-[#9CA3AF]">Domain Role</label>
                <select
                  aria-label="Part Physics Role"
                  value={activePart.role}
                  onChange={(e) =>
                    onUpdatePart(activePart.id, {
                      role: e.target.value as CadPartNode['role'],
                    })
                  }
                  className="h-7 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
                >
                  <option value="pcb">Dielectric / PCB</option>
                  <option value="rf_antenna">RF Antenna / Patch</option>
                  <option value="heat_source">Heat Source (IC/PA)</option>
                  <option value="heatsink">Heatsink / Fin</option>
                  <option value="enclosure">Enclosure / Ground</option>
                  <option value="fan">Fan / Inlet</option>
                  <option value="custom">Mechanical / Custom</option>
                </select>
              </div>

              <div className="grid grid-cols-[105px_1fr] items-center gap-2">
                <label className="text-[#9CA3AF]">Part Heat (W)</label>
                <div className="relative flex items-center">
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={activePart.powerWatts ?? 0}
                    onChange={(e) =>
                      onUpdatePart(activePart.id, {
                        powerWatts: Math.max(0, parseFloat(e.target.value) || 0),
                      })
                    }
                    className="w-full h-7 px-2 pr-6 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] font-mono-tabular text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
                  />
                  <span className="absolute right-2 text-[11px] text-[#8B949E] pointer-events-none">
                    W
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-[105px_1fr] items-center gap-2">
                <label className="text-[#9CA3AF]">RF Port</label>
                <select
                  aria-label="Part RF Port"
                  value={activePart.rfPortNumber ?? 0}
                  onChange={(e) =>
                    onUpdatePart(activePart.id, {
                      rfPortNumber: Number(e.target.value) as 0 | 1 | 2,
                    })
                  }
                  className="h-7 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
                >
                  <option value={0}>None</option>
                  <option value={1}>Port 1 (Excite)</option>
                  <option value={2}>Port 2 (Coupled)</option>
                </select>
              </div>

              {(activePart.role === 'rf_antenna' || (activePart.rfPortNumber ?? 0) > 0) && (
                <div className="grid grid-cols-[105px_1fr] items-center gap-2">
                  <label className="text-[#9CA3AF]">Element Phase</label>
                  <div className="relative flex items-center">
                    <input
                      type="number"
                      min="-180"
                      max="180"
                      step="5"
                      value={activePart.rfPhaseDeg ?? 0}
                      onChange={(e) =>
                        onUpdatePart(activePart.id, {
                          rfPhaseDeg: Math.max(-180, Math.min(180, parseFloat(e.target.value) || 0)),
                        })
                      }
                      className="w-full h-7 px-2 pr-6 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] font-mono-tabular text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
                    />
                    <span className="absolute right-2 text-[11px] text-[#8B949E] pointer-events-none">
                      °
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <div className="border-t border-[#2D333B]" />

        {/* BOUNDARY CONDITIONS */}
        <section className="space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#9CA3AF]">
            BOUNDARY CONDITIONS
          </h3>

          <div className="grid grid-cols-[105px_1fr] items-center gap-2">
            <label className="text-[#9CA3AF]">Airflow</label>
            <select
              aria-label="Fan Airflow CFM"
              value={
                [0.2, 6, 10, 12.5, 16, 20, 25].includes(boundaryConditions.airflowCfm)
                  ? String(boundaryConditions.airflowCfm)
                  : 'custom'
              }
              onChange={(e) => {
                if (e.target.value !== 'custom') {
                  onUpdateBC({ airflowCfm: parseFloat(e.target.value) });
                }
              }}
              className="h-7 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] font-mono-tabular text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
            >
              <option value="0.2">0.2 CFM (Stall)</option>
              <option value="6">6.0 CFM</option>
              <option value="10">10.0 CFM</option>
              <option value="12.5">12.5 CFM</option>
              <option value="16">16.0 CFM</option>
              <option value="20">20.0 CFM</option>
              <option value="25">25.0 CFM</option>
              <option value="custom">{boundaryConditions.airflowCfm} CFM</option>
            </select>
          </div>

          <div className="grid grid-cols-[105px_1fr] items-center gap-2">
            <label className="text-[#9CA3AF]">Inlet Temp</label>
            <div className="relative flex items-center">
              <input
                type="number"
                step="0.5"
                value={boundaryConditions.inletTempC}
                onChange={(e) =>
                  onUpdateBC({
                    inletTempC: parseFloat(e.target.value) || 28,
                    ambientTempC: parseFloat(e.target.value) || 28,
                  })
                }
                className="w-full h-7 px-2 pr-7 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] font-mono-tabular text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
              />
              <span className="absolute right-2 text-[11px] text-[#8B949E] pointer-events-none">
                °C
              </span>
            </div>
          </div>

          <div className="grid grid-cols-[105px_1fr] items-center gap-2">
            <label className="text-[#9CA3AF]">Flow Axis</label>
            <select
              aria-label="Airflow Direction"
              value={boundaryConditions.airflowDirection || '+z'}
              onChange={(e) =>
                onUpdateBC({ airflowDirection: e.target.value as AirflowDirection })
              }
              className="h-7 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] font-mono-tabular text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
            >
              <option value="+z">+Z (Front to Back)</option>
              <option value="-z">-Z (Back to Front)</option>
              <option value="+x">+X (Left to Right)</option>
              <option value="-x">-X (Right to Left)</option>
            </select>
          </div>

          {selectedNode.type === 'heat_source' && (
            <div className="grid grid-cols-[105px_1fr] items-center gap-2">
              <label className="text-[#9CA3AF]">Heat Load</label>
              <div className="relative flex items-center">
                <input
                  type="number"
                  step="0.5"
                  value={boundaryConditions.heatDissipationW}
                  onChange={(e) =>
                    onUpdateBC({
                      heatDissipationW: Math.max(0.5, parseFloat(e.target.value) || 15),
                    })
                  }
                  className="w-full h-7 px-2 pr-6 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] font-mono-tabular text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
                />
                <span className="absolute right-2 text-[11px] text-[#8B949E] pointer-events-none">
                  W
                </span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-[105px_1fr] items-center gap-2 pt-1">
            <label className="text-[#9CA3AF]">RF Port</label>
            <select
              aria-label="RF Port Impedance"
              value={boundaryConditions.rfPortImpedanceOhm}
              onChange={(e) =>
                onUpdateBC({ rfPortImpedanceOhm: parseFloat(e.target.value) || 50 })
              }
              className="h-7 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] font-mono-tabular text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
            >
              <option value={50}>50 Ω</option>
              <option value={75}>75 Ω</option>
              <option value={100}>100 Ω</option>
            </select>
          </div>

          <div className="grid grid-cols-[105px_1fr] items-center gap-2">
            <label className="text-[#9CA3AF]">Center Freq.</label>
            <div className="flex items-center gap-1">
              <input
                type="number"
                step="0.1"
                min="0.2"
                value={boundaryConditions.rfCenterFreqGhz}
                onChange={(e) => {
                  const c = Math.max(0.2, parseFloat(e.target.value) || 2.45);
                  const span = Math.max(0.8, c * 0.32);
                  onUpdateBC({
                    rfCenterFreqGhz: c,
                    rfFreqStartGhz: Math.max(0.2, Number((c - span).toFixed(2))),
                    rfFreqEndGhz: Number((c + span).toFixed(2)),
                  });
                }}
                className="w-full h-7 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] font-mono-tabular text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
              />
              <span className="text-[10px] text-[#8B949E]">GHz</span>
            </div>
          </div>

          <div className="grid grid-cols-[105px_1fr] items-center gap-2">
            <label className="text-[#9CA3AF]">Sweep Band</label>
            <span className="h-7 px-2 flex items-center bg-[#0D1117]/60 border border-[#2D333B]/70 rounded text-[11px] font-mono-tabular text-[#8B949E]">
              {freqLabel}
            </span>
          </div>

          <div className="grid grid-cols-[105px_1fr] items-center gap-2">
            <label className="text-[#9CA3AF]">Beam Steer</label>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={-45}
                max={45}
                step={5}
                value={boundaryConditions.rfBeamSteerDeg ?? 0}
                onChange={(e) =>
                  onUpdateBC({ rfBeamSteerDeg: parseInt(e.target.value, 10) || 0 })
                }
                className="w-full accent-[#0EA5E9] cursor-pointer"
                title="Phased Array Main Beam Scan Angle θ₀ (°)"
              />
              <span className="w-9 text-right text-[11px] font-mono-tabular text-[#E6EDF3]">
                {boundaryConditions.rfBeamSteerDeg ?? 0}°
              </span>
            </div>
          </div>
        </section>

        {/* Context Mesh / Solver Panel when Mesh Settings selected */}
        {selectedNode.type === 'mesh_settings' && (
          <>
            <div className="border-t border-[#2D333B]" />
            <section className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#9CA3AF]">
                MESH &amp; ALGORITHM
              </h3>
              <div className="grid grid-cols-[105px_1fr] items-center gap-2">
                <label className="text-[#9CA3AF]">Density</label>
                <select
                  value={meshSettings.resolution}
                  onChange={(e) => {
                    const res = e.target.value as MeshResolution;
                    const p = MESH_PRESETS[res];
                    onUpdateMesh({
                      resolution: res,
                      nx: p.nx,
                      ny: p.ny,
                      nz: p.nz,
                      cellCount: p.cellCount,
                      cellCountLabel: p.label,
                      targetElementSizeMm: p.sizeMm,
                    });
                  }}
                  className="h-7 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] text-[#E6EDF3]"
                >
                  <option value="coarse">Coarse (380K)</option>
                  <option value="medium">Medium (780K)</option>
                  <option value="fine">Fine (1.24M)</option>
                  <option value="ultra">Ultra (2.85M)</option>
                </select>
              </div>
              <div className="grid grid-cols-[105px_1fr] items-center gap-2">
                <label className="text-[#9CA3AF]">Solver</label>
                <select
                  value={solverConfig.algorithm}
                  onChange={(e) =>
                    onUpdateSolver({ algorithm: e.target.value as SolverAlgorithm })
                  }
                  className="h-7 px-2 bg-[#0D1117] border border-[#2D333B] rounded text-[12px] text-[#E6EDF3]"
                >
                  <option value="LBM_D3Q19">LBM D3Q19</option>
                  <option value="LBM_D3Q27_MRT">LBM D3Q27 MRT</option>
                  <option value="FVM_K_OMEGA_SST">FVM k-ω SST</option>
                  <option value="FVM_K_EPSILON">FVM k-ε</option>
                  <option value="FVM_SMAGORINSKY_LES">Smagorinsky LES</option>
                  <option value="FDTD_RF_CHT">FDTD RF + CHT</option>
                </select>
              </div>
              <button
                type="button"
                onClick={onRegenerateMesh}
                className="w-full h-7 bg-[#0EA5E9]/20 hover:bg-[#0EA5E9]/30 border border-[#0EA5E9] text-[#38BDF8] rounded text-[11px] font-medium"
              >
                Rebuild Adaptive Mesh ({meshSettings.cellCountLabel})
              </button>
            </section>
          </>
        )}

        <div className="border-t border-[#2D333B]" />

        {/* Visualization Toggles */}
        <section className="space-y-2">
          <h3 className="text-[12px] font-medium text-[#E6EDF3]">Visualization</h3>

          <label className="flex items-center gap-2.5 cursor-pointer text-[#E6EDF3] py-0.5">
            <input
              type="checkbox"
              className="cad-checkbox"
              checked={visualization.streamlines}
              onChange={(e) =>
                onUpdateVisualization({ streamlines: e.target.checked })
              }
            />
            <span>Streamlines</span>
          </label>

          <label className="flex items-center gap-2.5 cursor-pointer text-[#E6EDF3] py-0.5">
            <input
              type="checkbox"
              className="cad-checkbox"
              checked={visualization.surfaceTemp}
              onChange={(e) =>
                onUpdateVisualization({ surfaceTemp: e.target.checked })
              }
            />
            <span>Surface Temp</span>
          </label>

          <label className="flex items-center gap-2.5 cursor-pointer text-[#E6EDF3] py-0.5">
            <input
              type="checkbox"
              className="cad-checkbox"
              checked={visualization.meshWireframe}
              onChange={(e) =>
                onUpdateVisualization({ meshWireframe: e.target.checked })
              }
            />
            <span>Mesh</span>
          </label>

          <label className="flex items-center gap-2.5 cursor-pointer text-[#E6EDF3] py-0.5">
            <input
              type="checkbox"
              className="cad-checkbox"
              checked={visualization.rfField}
              onChange={(e) =>
                onUpdateVisualization({ rfField: e.target.checked })
              }
            />
            <span>RF Field</span>
          </label>

          <label className="flex items-center gap-2.5 cursor-pointer text-[#E6EDF3] py-0.5">
            <input
              type="checkbox"
              className="cad-checkbox"
              checked={visualization.sectionCut}
              onChange={(e) =>
                onUpdateVisualization({ sectionCut: e.target.checked })
              }
            />
            <span>Section Cut</span>
          </label>
        </section>
      </div>
    </aside>
  );
};
