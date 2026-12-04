import React, { useState } from 'react';
import {
  Activity,
  Box,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Flame,
  Focus,
  Grid,
  Waves,
} from 'lucide-react';
import type { BoundaryConditions, CadPartNode, MeshSettings } from '../../shared/types.ts';

export type SelectedTreeNode =
  | { type: 'part'; id: string }
  | { type: 'heat_source' }
  | { type: 'fan_curve' }
  | { type: 'waveguide_port' }
  | { type: 'mesh_settings' };

interface SimulationTreeProps {
  parts: CadPartNode[];
  boundaryConditions: BoundaryConditions;
  meshSettings: MeshSettings;
  selectedNode: SelectedTreeNode;
  onSelectNode: (node: SelectedTreeNode) => void;
  onTogglePartVisibility: (partId: string) => void;
  onTogglePartIsolate: (partId: string) => void;
}

export const SimulationTree: React.FC<SimulationTreeProps> = ({
  parts,
  boundaryConditions,
  meshSettings,
  selectedNode,
  onSelectNode,
  onTogglePartVisibility,
  onTogglePartIsolate,
}) => {
  const [openGroups, setOpenGroups] = useState({
    geometry: true,
    physics: true,
    mesh: true,
  });

  const toggleGroup = (key: keyof typeof openGroups) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <aside className="w-[260px] shrink-0 bg-[#161B22] border-r border-[#2D333B] flex flex-col h-full select-none">
      <div className="h-9 px-3 border-b border-[#2D333B] flex items-center justify-between shrink-0">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#9CA3AF]">
          SIMULATION TREE
        </span>
      </div>

      <div className="flex-1 overflow-y-auto py-1.5 px-1.5 space-y-1 text-[12.5px]">
        {/* Geometry (STEP) */}
        <div>
          <button
            type="button"
            onClick={() => toggleGroup('geometry')}
            className="w-full flex items-center gap-1.5 px-1.5 py-1.5 rounded text-[#E6EDF3] hover:bg-[#1F242D] font-medium"
          >
            {openGroups.geometry ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#8B949E]" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#8B949E]" />
            )}
            <Box className="w-3.5 h-3.5 text-[#8B949E]" />
            <span>Geometry (STEP)</span>
          </button>

          {openGroups.geometry && (
            <div className="pl-5 mt-0.5 space-y-0.5">
              {parts.map((part) => {
                const isSelected =
                  selectedNode.type === 'part' && selectedNode.id === part.id;
                return (
                  <div
                    key={part.id}
                    className={`group flex items-center justify-between px-2 py-1 rounded cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#1F242D] text-[#38BDF8]'
                        : 'text-[#C9D1D9] hover:bg-[#1F242D]/70 hover:text-[#E6EDF3]'
                    }`}
                    onClick={() => onSelectNode({ type: 'part', id: part.id })}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Box className="w-3.5 h-3.5 text-[#8B949E] shrink-0" />
                      <span className="truncate">{part.name}</span>
                      {typeof part.powerWatts === 'number' && part.powerWatts > 0 && (
                        <span className="text-[10px] font-mono-tabular text-[#F59E0B] shrink-0">
                          {part.powerWatts}W
                        </span>
                      )}
                      {part.rfPortNumber && part.rfPortNumber > 0 ? (
                        <span className="text-[10px] font-mono-tabular text-[#38BDF8] shrink-0">
                          P{part.rfPortNumber}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePartIsolate(part.id);
                        }}
                        title={part.isolated ? 'Un-isolate Part' : 'Isolate Part'}
                        className={`p-0.5 rounded hover:bg-[#2D333B] ${
                          part.isolated ? 'text-[#0EA5E9] opacity-100' : 'text-[#8B949E]'
                        }`}
                      >
                        <Focus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePartVisibility(part.id);
                        }}
                        title={part.visible ? 'Hide Part' : 'Show Part'}
                        className="p-0.5 rounded hover:bg-[#2D333B] text-[#8B949E]"
                      >
                        {part.visible ? (
                          <Eye className="w-3 h-3" />
                        ) : (
                          <EyeOff className="w-3 h-3 text-[#6B7280]" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Physics & BCs */}
        <div className="pt-1">
          <button
            type="button"
            onClick={() => toggleGroup('physics')}
            className="w-full flex items-center gap-1.5 px-1.5 py-1.5 rounded text-[#E6EDF3] hover:bg-[#1F242D] font-medium"
          >
            {openGroups.physics ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#8B949E]" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#8B949E]" />
            )}
            <Box className="w-3.5 h-3.5 text-[#8B949E]" />
            <span>Physics &amp; BCs</span>
          </button>

          {openGroups.physics && (
            <div className="pl-5 mt-0.5 space-y-0.5">
              <button
                type="button"
                onClick={() => onSelectNode({ type: 'heat_source' })}
                className={`w-full flex items-center gap-2 px-2 py-1 rounded text-left transition-colors ${
                  selectedNode.type === 'heat_source'
                    ? 'bg-[#1F242D] text-[#38BDF8]'
                    : 'text-[#C9D1D9] hover:bg-[#1F242D]/70 hover:text-[#E6EDF3]'
                }`}
              >
                <Flame className="w-3.5 h-3.5 text-[#8B949E] shrink-0" />
                <span className="truncate">
                  Heat Source ({boundaryConditions.heatDissipationW}W)
                </span>
              </button>

              <button
                type="button"
                onClick={() => onSelectNode({ type: 'fan_curve' })}
                className={`w-full flex items-center gap-2 px-2 py-1 rounded text-left transition-colors ${
                  selectedNode.type === 'fan_curve'
                    ? 'bg-[#1F242D] text-[#38BDF8]'
                    : 'text-[#C9D1D9] hover:bg-[#1F242D]/70 hover:text-[#E6EDF3]'
                }`}
              >
                <Activity className="w-3.5 h-3.5 text-[#8B949E] shrink-0" />
                <span className="truncate">Fan Curve</span>
              </button>

              <button
                type="button"
                onClick={() => onSelectNode({ type: 'waveguide_port' })}
                className={`w-full flex items-center gap-2 px-2 py-1 rounded text-left transition-colors ${
                  selectedNode.type === 'waveguide_port'
                    ? 'bg-[#1F242D] text-[#38BDF8]'
                    : 'text-[#C9D1D9] hover:bg-[#1F242D]/70 hover:text-[#E6EDF3]'
                }`}
              >
                <Waves className="w-3.5 h-3.5 text-[#8B949E] shrink-0" />
                <span className="truncate">
                  Waveguide Port ({boundaryConditions.rfCenterFreqGhz.toFixed(2)}GHz)
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Mesh Settings */}
        <div className="pt-1">
          <button
            type="button"
            onClick={() => toggleGroup('mesh')}
            className="w-full flex items-center gap-1.5 px-1.5 py-1.5 rounded text-[#E6EDF3] hover:bg-[#1F242D] font-medium"
          >
            {openGroups.mesh ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#8B949E]" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#8B949E]" />
            )}
            <Box className="w-3.5 h-3.5 text-[#8B949E]" />
            <span>Mesh Settings</span>
          </button>

          {openGroups.mesh && (
            <div className="pl-5 mt-0.5 space-y-0.5">
              <button
                type="button"
                onClick={() => onSelectNode({ type: 'mesh_settings' })}
                className={`w-full flex items-center gap-2 px-2 py-1 rounded text-left transition-colors ${
                  selectedNode.type === 'mesh_settings'
                    ? 'bg-[#1F242D] text-[#38BDF8]'
                    : 'text-[#C9D1D9] hover:bg-[#1F242D]/70 hover:text-[#E6EDF3]'
                }`}
              >
                <Grid className="w-3.5 h-3.5 text-[#8B949E] shrink-0" />
                <span className="truncate font-mono-tabular">
                  Cells ({meshSettings.cellCountLabel})
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
