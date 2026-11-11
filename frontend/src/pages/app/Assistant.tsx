import { useState } from "react";
import { motion } from "motion/react";
import { Send, Lock, Sparkles } from "lucide-react";
import { AgentIcon, PageHeader, Panel, PhaseTag, SampleNote, agentMeta } from "@/components/common";
import { agents, aiUsage, promptSuggestions, sampleConversation } from "@/lib/demo-data";
import type { AgentKey } from "@/lib/demo-data";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const meterInitial = { width: 0 };
const meterTransition = { duration: 0.8, ease: "easeOut" } as const;
const messageInitial = { opacity: 0, y: 8 };

export default function Assistant() {
  const [agent, setAgent] = useState<AgentKey>("business");
  const active = agents.find((a) => a.key === agent)!;
  const pct = Math.round((aiUsage.requests_used / aiUsage.requests_limit) * 100);

  return (
    <div>
      <PageHeader
        eyebrow="AI Assistant"
        title="Talk to your AI workforce"
        description="The Business Manager coordinates four specialists. This is a labelled sample conversation — no AI model is connected yet."
        actions={<PhaseTag phase={5} label="AI connects in" />}
      />
      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <div className="flex flex-col gap-4">
          <Panel className="p-3" testId="agent-picker">
            <p className="eyebrow px-2 pb-2 pt-1">Agents</p>
            <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
              {agents.map((a) => (
                <button
                  key={a.key}
                  type="button"
                  onClick={() => setAgent(a.key)}
                  data-testid={`agent-select-${a.key}`}
                  data-active={agent === a.key}
                  className={cn(
                    "flex min-w-[190px] items-center gap-3 rounded-xl border p-2.5 text-left transition-colors duration-200 lg:min-w-0",
                    agent === a.key ? "border-sky-500/40 bg-sky-500/[0.07]" : "border-transparent hover:bg-slate-800/50",
                  )}
                >
                  <AgentIcon agent={a.key} />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-100">{a.name}</p>
                    <p className="truncate text-[11px] text-slate-500">{a.skills[0]}</p>
                  </div>
                </button>
              ))}
            </div>
          </Panel>
          <Panel testId="ai-usage-meter">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-slate-100">AI usage</p>
              <span className="text-[11px] text-slate-500">{aiUsage.period_label}</span>
            </div>
            <p className="mt-3 font-mono text-xl text-white" data-testid="ai-usage-value">{aiUsage.requests_used}<span className="text-sm text-slate-500"> / {aiUsage.requests_limit} requests</span></p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
              <motion.div initial={meterInitial} animate={{ width: `${pct}%` }} transition={meterTransition} className="h-full rounded-full bg-gradient-to-r from-sky-400 to-violet-400" />
            </div>
            <p className="mt-2 text-[11px] text-slate-500">{aiUsage.plan} · monthly limits enforced server-side from Phase 5</p>
          </Panel>
        </div>

        <Panel className="flex min-h-[560px] flex-col p-0" testId="chat-panel">
          <div className="flex items-center gap-3 border-b border-slate-800 px-5 py-4">
            <AgentIcon agent={agent} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-100" data-testid="chat-active-agent">AI {active.name}</p>
              <p className="truncate text-xs text-slate-500">{active.role}</p>
            </div>
            <SampleNote testId="chat-sample-label">Sample conversation</SampleNote>
          </div>
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-6" data-testid="chat-messages">
            {sampleConversation.map((m, i) => (
              <motion.div
                key={m.id}
                initial={messageInitial}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.08, duration: 0.3 }}
                className={cn("flex gap-3", m.role === "user" && "flex-row-reverse")}
                data-testid={`chat-message-${m.id}`}
              >
                {m.role === "assistant" ? <AgentIcon agent={m.agent} className="size-8" /> : <span className="grid size-8 shrink-0 place-items-center rounded-full bg-slate-800 text-[11px] font-semibold text-slate-200">AR</span>}
                <div className={cn("max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-line", m.role === "user" ? "rounded-tr-sm bg-sky-500/15 text-slate-100" : "rounded-tl-sm border border-slate-800 bg-[#0F172A] text-slate-300")}>
                  {m.role === "assistant" && <p className={cn("mb-1 text-[11px] font-medium", agentMeta[m.agent].color)}>{agents.find((a) => a.key === m.agent)?.name} · sample</p>}
                  {m.text}
                  <p className="mt-1.5 text-[10px] text-slate-500">{m.time}</p>
                </div>
              </motion.div>
            ))}
          </div>
          <div className="border-t border-slate-800 p-4">
            <div className="mb-3 flex flex-wrap gap-2">
              {promptSuggestions.map((p, i) => (
                <button
                  key={p}
                  type="button"
                  data-testid={`prompt-suggestion-${i}`}
                  onClick={() => toast("AI connects in Phase 5", { description: `"${p}" will be answered by the ${active.name} once a model is connected.` })}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-[#0F172A] px-3 py-1.5 text-xs text-slate-300 transition-colors hover:border-sky-500/40 hover:text-white"
                >
                  <Sparkles className="size-3 text-violet-300" /> {p}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-[#0F172A] p-2 opacity-80">
              <Lock className="ml-1 size-4 text-slate-500" />
              <input disabled placeholder="AI connects in Phase 5 — messaging is disabled in this preview" className="flex-1 bg-transparent text-sm text-slate-400 outline-none placeholder:text-slate-500 disabled:cursor-not-allowed" data-testid="chat-input" />
              <button type="button" disabled className="grid size-9 place-items-center rounded-lg bg-slate-800 text-slate-500 disabled:cursor-not-allowed" data-testid="chat-send-button" aria-label="Send (disabled)">
                <Send className="size-4" />
              </button>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}
