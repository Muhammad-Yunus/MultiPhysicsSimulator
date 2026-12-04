import React, { useEffect, useRef, useState } from 'react';
import { javascript } from '@codemirror/lang-javascript';
import { EditorState } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap } from '@codemirror/commands';
import { Play, Save, Sparkles, Terminal } from 'lucide-react';
import type { BoundaryConditions, SimulationRunRecord } from '../../shared/types.ts';

interface ScriptingIdeProps {
  scriptCode: string;
  boundaryConditions: BoundaryConditions;
  latestRun?: SimulationRunRecord;
  onChangeScript: (code: string) => void;
  onSaveScript: (code: string) => void;
  onUpdateBC: (patch: Partial<BoundaryConditions>) => void;
  onUpdateCustomExpression: (expr: string) => void;
  onRunSweep: (
    parameter: 'airflowCfm' | 'heatDissipationW' | 'inletTempC',
    values: number[]
  ) => Promise<Array<{ paramValue: number; maxTempC: number; minS11Db: number; thermalResistanceRth: number }>>;
}

export const ScriptingIde: React.FC<ScriptingIdeProps> = ({
  scriptCode,
  boundaryConditions,
  latestRun,
  onChangeScript,
  onSaveScript,
  onUpdateBC,
  onUpdateCustomExpression,
  onRunSweep,
}) => {
  const editorContainerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [logs, setLogs] = useState<string[]>([
    'Multi Physics Simulator Parametric Runtime ready. Press "Execute Script" or Ctrl+Enter.',
  ]);
  const [sweepResults, setSweepResults] = useState<
    Array<{ paramValue: number; maxTempC: number; minS11Db: number; thermalResistanceRth: number }>
  >([]);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const container = editorContainerRef.current;
    if (!container) return;

    const state = EditorState.create({
      doc: scriptCode,
      extensions: [
        lineNumbers(),
        javascript(),
        oneDark,
        keymap.of(defaultKeymap),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeScript(update.state.doc.toString());
          }
        }),
        EditorView.theme({
          '&': { height: '100%', fontSize: '12px', backgroundColor: '#0D1117' },
          '.cm-scroller': { fontFamily: '"JetBrains Mono", monospace' },
          '.cm-gutters': { backgroundColor: '#161B22', borderRight: '1px solid #2D333B' },
        }),
      ],
    });

    const view = new EditorView({ state, parent: container });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Sync external updates (e.g. from AI Copilot)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== scriptCode) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: scriptCode },
      });
    }
  }, [scriptCode]);

  const executeScript = async () => {
    const code = viewRef.current?.state.doc.toString() || scriptCode;
    const collectedLogs: string[] = [];
    const log = (msg: unknown) => {
      collectedLogs.push(String(msg));
    };

    const pendingSweeps: Array<{
      parameter: 'airflowCfm' | 'heatDissipationW' | 'inletTempC';
      values: number[];
    }> = [];

    const sim = {
      setAirflow: (cfm: number) => {
        onUpdateBC({ airflowCfm: Number(cfm) });
        log(`sim.setAirflow(${cfm} CFM) applied.`);
      },
      setHeatLoad: (w: number) => {
        onUpdateBC({ heatDissipationW: Number(w) });
        log(`sim.setHeatLoad(${w} W) applied.`);
      },
      setAmbientTemp: (c: number) => {
        onUpdateBC({ ambientTempC: Number(c), inletTempC: Number(c) });
        log(`sim.setAmbientTemp(${c} °C) applied.`);
      },
      setFreqRange: (f1: number, f2: number) => {
        onUpdateBC({
          rfFreqStartGhz: Number(f1),
          rfFreqEndGhz: Number(f2),
          rfCenterFreqGhz: (Number(f1) + Number(f2)) / 2,
        });
        log(`sim.setFreqRange(${f1}, ${f2} GHz) applied.`);
      },
      setCustomExpression: (expr: string) => {
        onUpdateCustomExpression(expr);
        log(`Post-processing expression set: ${expr}`);
      },
      runSweep: (
        parameter: 'airflowCfm' | 'heatDissipationW' | 'inletTempC',
        values: number[]
      ) => {
        pendingSweeps.push({ parameter, values });
        log(`Queued parametric sweep on ${parameter}: [${values.join(', ')}]`);
      },
    };

    const metrics = latestRun?.summary || {
      maxTempC: 78.4,
      minTempC: 28.0,
      avgTempC: 44.6,
      maxVelocityMs: 4.18,
      thermalResistanceRth: 3.56,
      resonantFreqGhz: 2.45,
      minS11Db: -36.0,
    };

    setRunning(true);
    try {
      const fn = new Function('sim', 'bc', 'metrics', 'log', code);
      fn(sim, boundaryConditions, metrics, log);

      for (const sw of pendingSweeps) {
        const res = await onRunSweep(sw.parameter, sw.values);
        setSweepResults(res);
        for (const r of res) {
          log(
            `Sweep[${sw.parameter}=${r.paramValue}] -> Tmax=${r.maxTempC}°C, Rth=${r.thermalResistanceRth}°C/W, S11=${r.minS11Db}dB`
          );
        }
      }
      if (collectedLogs.length === 0) {
        collectedLogs.push('Script executed cleanly with 0 errors.');
      }
    } catch (err: unknown) {
      collectedLogs.push(`Runtime Error: ${(err as Error).message}`);
    } finally {
      setLogs((prev) => [...prev.slice(-12), ...collectedLogs]);
      setRunning(false);
    }
  };

  const insertSweepTemplate = () => {
    const snippet = `// Airflow Parametric Sweep (5 to 25 CFM)
sim.runSweep("airflowCfm", [5, 10, 12.5, 18, 25]);
sim.setCustomExpression("(T_local - T_amb) / P_total");
`;
    onChangeScript(snippet);
  };

  return (
    <div className="w-full h-full flex flex-col bg-[#0D1117]">
      {/* Toolbar */}
      <div className="h-9 px-3 bg-[#161B22] border-b border-[#2D333B] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 text-xs text-[#8B949E]">
          <Terminal className="w-3.5 h-3.5 text-[#38BDF8]" />
          <span className="text-[#E6EDF3] font-medium">parametric_hooks.js</span>
          <span>·</span>
          <span>Sandboxed Physics Runtime</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={insertSweepTemplate}
            className="px-2.5 py-1 text-[11px] bg-[#1F242D] hover:bg-[#282E38] border border-[#2D333B] rounded text-[#E6EDF3] flex items-center gap-1.5"
          >
            <Sparkles className="w-3 h-3 text-[#38BDF8]" />
            Load CFM Sweep
          </button>
          <button
            type="button"
            onClick={() => onSaveScript(viewRef.current?.state.doc.toString() || scriptCode)}
            className="px-2.5 py-1 text-[11px] bg-[#1F242D] hover:bg-[#282E38] border border-[#2D333B] rounded text-[#E6EDF3] flex items-center gap-1.5"
          >
            <Save className="w-3 h-3" />
            Save
          </button>
          <button
            type="button"
            disabled={running}
            onClick={executeScript}
            className="px-3 py-1 text-[11px] font-medium bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 rounded text-white flex items-center gap-1.5"
          >
            <Play className="w-3 h-3 fill-current" />
            {running ? 'Running Sweep…' : 'Execute Script'}
          </button>
        </div>
      </div>

      {/* CodeMirror + Console/Sweep Output Split */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 min-h-0">
        <div ref={editorContainerRef} className="lg:col-span-2 h-full overflow-hidden border-r border-[#2D333B]" />

        <div className="flex flex-col bg-[#161B22] min-h-0">
          <div className="px-3 py-2 border-b border-[#2D333B] text-[11px] uppercase tracking-wider text-[#8B949E]">
            Execution Console &amp; Sweep Pareto
          </div>
          <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5 font-mono-tabular text-[11px] text-[#C9D1D9]">
            {logs.map((line, i) => (
              <div key={i} className="leading-relaxed border-b border-[#21262D] pb-1">
                {line}
              </div>
            ))}
          </div>

          {sweepResults.length > 0 && (
            <div className="border-t border-[#2D333B] p-2.5 bg-[#0D1117]">
              <div className="text-[11px] font-medium text-[#E6EDF3] mb-1.5">
                Parametric Sweep Summary
              </div>
              <table className="w-full text-[11px] font-mono-tabular">
                <thead>
                  <tr className="text-[#8B949E] border-b border-[#2D333B]">
                    <th className="text-left py-1">Param</th>
                    <th className="text-right py-1">Tmax</th>
                    <th className="text-right py-1">Rth</th>
                    <th className="text-right py-1">S11</th>
                  </tr>
                </thead>
                <tbody>
                  {sweepResults.map((r, idx) => (
                    <tr key={idx} className="border-b border-[#1F242D]">
                      <td className="py-1 text-[#38BDF8]">{r.paramValue}</td>
                      <td className="py-1 text-right">{r.maxTempC}°C</td>
                      <td className="py-1 text-right">{r.thermalResistanceRth}</td>
                      <td className="py-1 text-right">{r.minS11Db} dB</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
