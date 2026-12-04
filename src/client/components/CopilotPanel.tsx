import React, { useState } from 'react';
import { Bot, Send, Sparkles, Terminal, X } from 'lucide-react';
import type { CopilotAction } from '../../server/ai/copilot.ts';

interface CopilotMessage {
  role: 'user' | 'assistant';
  text: string;
  actions?: CopilotAction[];
  isError?: boolean;
}

interface CopilotPanelProps {
  projectId: string;
  scenarioId: string;
  onExecuteActions: (actions: CopilotAction[]) => Promise<void>;
  onClose?: () => void;
}

export const CopilotPanel: React.FC<CopilotPanelProps> = ({
  projectId,
  scenarioId,
  onExecuteActions,
  onClose,
}) => {
  const [messages, setMessages] = useState<CopilotMessage[]>([
    {
      role: 'assistant',
      text: 'AI Engineering Copilot ready. Ask me to diagnose hotspots, tune airflow CFM, switch turbulence models (k-ω SST / LBM), optimize S11 impedance, or generate a parametric sweep.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  const sendPrompt = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || loading) return;

    setMessages((prev) => [...prev, { role: 'user', text: trimmed }]);
    setInput('');
    setLoading(true);

    try {
      const resp = await fetch('/api/ai/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, scenarioId, prompt: trimmed }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Copilot request failed');
      }

      const actions = (data.actions || []) as CopilotAction[];
      if (actions.length > 0) {
        await onExecuteActions(actions);
      }

      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: data.reply, actions },
      ]);
    } catch (err: unknown) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: (err as Error).message,
          isError: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const quickPrompts = [
    'Diagnose thermal bottlenecks and suggest optimal CFM',
    'Test fan failure at 40°C ambient and run solver',
    'Switch PCB to Rogers RO4003C and tune for 2.45 GHz',
  ];

  return (
    <div className="w-full h-full flex flex-col bg-[#161B22] text-[#E6EDF3]">
      <div className="h-9 px-3 border-b border-[#2D333B] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 text-xs font-medium">
          <Bot className="w-4 h-4 text-[#38BDF8]" />
          <span>AI Engineering Copilot</span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="text-[#8B949E] hover:text-white p-1"
            title="Close Copilot"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
        {messages.map((m, idx) => (
          <div
            key={idx}
            className={`p-2.5 rounded border ${
              m.role === 'user'
                ? 'bg-[#1F242D] border-[#2D333B] ml-6'
                : m.isError
                  ? 'bg-red-950/30 border-red-800/50 text-red-200 mr-4'
                  : 'bg-[#0D1117] border-[#2D333B] mr-4'
            }`}
          >
            <div className="whitespace-pre-wrap leading-relaxed">{m.text}</div>
            {m.actions && m.actions.length > 0 && (
              <div className="mt-2 pt-2 border-t border-[#2D333B] space-y-1">
                {m.actions.map((act, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-1.5 font-mono-tabular text-[10px] text-[#10B981]"
                  >
                    <Terminal className="w-3 h-3 shrink-0" />
                    <span>
                      Executed {act.tool}({JSON.stringify(act.args)})
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
        {loading && (
          <div className="text-[11px] text-[#8B949E] px-1">
            Analyzing physics state &amp; calling simulation tools…
          </div>
        )}
      </div>

      <div className="px-3 pb-2 flex flex-wrap gap-1.5">
        {quickPrompts.map((qp) => (
          <button
            key={qp}
            type="button"
            onClick={() => sendPrompt(qp)}
            className="text-[10px] px-2 py-1 bg-[#1F242D] hover:bg-[#282E38] border border-[#2D333B] rounded text-[#C9D1D9] flex items-center gap-1"
          >
            <Sparkles className="w-2.5 h-2.5 text-[#38BDF8]" />
            <span>{qp}</span>
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendPrompt(input);
        }}
        className="p-2.5 border-t border-[#2D333B] flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Copilot to tune BCs, materials, or run sweeps…"
          className="flex-1 h-8 px-2.5 bg-[#0D1117] border border-[#2D333B] rounded text-xs text-[#E6EDF3] focus:outline-none focus:border-[#0EA5E9]"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="h-8 px-3 bg-[#0EA5E9] hover:bg-[#0284C7] disabled:opacity-50 text-white rounded text-xs font-medium flex items-center gap-1.5"
        >
          <Send className="w-3.5 h-3.5" />
          Send
        </button>
      </form>
    </div>
  );
};
