import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { motion } from "motion/react";
import Markdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, Eye, EyeOff, Loader2, Lock, PlugZap, Send, ShieldCheck, Sparkles, Trash2, Workflow } from "lucide-react";
import { toast } from "sonner";
import { AgentIcon, PageHeader, Panel, agentMeta } from "@/components/common";
import { Button } from "@/components/ui/button";
import { ApiError, apiDelete, apiPost } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/auth";
import type { MeOut } from "@/lib/auth";
import { AGENTS, ASSISTANT_KEY, agentName, agentsForRole, formatMicroINR, useAgentContext, useAIUsage, useChatMessages } from "@/lib/assistant";
import { usePlanFeatures, useRequiredPlanName } from "@/lib/billing";
import { PlanLocked } from "@/components/billing/PlanLocked";
import type { AIUsage, AgentDef, AgentKey, ChatIn, ChatMessage, ChatReply } from "@/lib/assistant";
import { formatDate, initials } from "@/lib/format";
import { cn } from "@/lib/utils";

const meterInitial = { width: 0 };
const meterTransition = { duration: 0.8, ease: "easeOut" } as const;
const messageInitial = { opacity: 0, y: 8 };
const messageVisible = { opacity: 1, y: 0 };
const messageTransition = { duration: 0.25 };
const AGENT_KEYS = AGENTS.map((a) => a.key);
// Which plan feature each specialist needs (the Business Manager is on every plan).
const AGENT_FEATURE: Partial<Record<AgentKey, string>> = { finance: "ai_specialists", customer: "ai_specialists", sales: "ai_sales" };

function LockBadge({ feature }: { feature: string }) {
  const planName = useRequiredPlanName(feature);
  return <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-neutral-800 px-1.5 py-0.5 text-[10px] text-neutral-300"><Lock className="size-2.5" /> {planName ?? "Upgrade"}</span>;
}
const timeFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

// Model output is rendered as Markdown without raw HTML; links are shown as plain text, never followed.
const markdownComponents: Components = {
  p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="mb-2 list-disc space-y-1 pl-5 last:mb-0">{children}</ul>,
  ol: ({ children }) => <ol className="mb-2 list-decimal space-y-1 pl-5 last:mb-0">{children}</ol>,
  strong: ({ children }) => <strong className="font-semibold text-neutral-100">{children}</strong>,
  a: ({ children }) => <span className="text-mint-300">{children}</span>,
  h1: ({ children }) => <p className="mb-1.5 font-semibold text-neutral-100">{children}</p>,
  h2: ({ children }) => <p className="mb-1.5 font-semibold text-neutral-100">{children}</p>,
  h3: ({ children }) => <p className="mb-1.5 font-semibold text-neutral-100">{children}</p>,
  code: ({ children }) => <code className="rounded bg-neutral-800 px-1 font-mono text-xs text-neutral-200">{children}</code>,
  table: ({ children }) => <div className="mb-2 overflow-x-auto"><table className="w-full text-xs">{children}</table></div>,
  th: ({ children }) => <th className="border-b border-neutral-700 px-2 py-1 text-left font-medium text-neutral-300">{children}</th>,
  td: ({ children }) => <td className="border-b border-neutral-800 px-2 py-1">{children}</td>,
};

function UsagePanel({ usage }: { usage: AIUsage | undefined }) {
  const pct = usage ? Math.min(100, Math.round((usage.requests_used / Math.max(usage.requests_limit, 1)) * 100)) : 0;
  return (
    <Panel testId="ai-usage-meter">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-neutral-100">AI usage</p>
        <span className="text-[11px] text-neutral-500">{usage?.period_label ?? "…"}</span>
      </div>
      <p className="mt-3 font-mono text-xl text-white" data-testid="ai-usage-value">
        {usage?.requests_used ?? 0}<span className="text-sm text-neutral-500"> / {usage?.requests_limit ?? "—"} requests</span>
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-800">
        <motion.div initial={meterInitial} animate={{ width: `${pct}%` }} transition={meterTransition} className={cn("h-full rounded-full bg-gradient-to-r", pct >= 90 ? "from-amber-400 to-red-400" : "from-mint-400 to-teal-400")} />
      </div>
      {usage && (
        <div className="mt-3 flex flex-col gap-1 text-[11px] text-neutral-500" data-testid="ai-usage-details">
          <p><span className="capitalize">{usage.plan}</span> plan · resets {formatDate(usage.resets_on)}</p>
          <p className="font-mono">{usage.input_tokens.toLocaleString("en-IN")} in · {usage.output_tokens.toLocaleString("en-IN")} out tokens</p>
          <p data-testid="ai-usage-cost">
            {usage.billing === "free" ? `₹0 billed (Gemini free tier) · ${formatMicroINR(usage.estimated_cost_micros_inr)} at paid rates, estimated` : `${formatMicroINR(usage.estimated_cost_micros_inr)} estimated this month`}
          </p>
        </div>
      )}
    </Panel>
  );
}

function PrivacyPanel({ usage }: { usage: AIUsage | undefined }) {
  return (
    <Panel testId="ai-privacy-panel" className="p-4">
      <p className="flex items-center gap-1.5 text-sm font-medium text-neutral-100"><ShieldCheck className="size-4 text-emerald-300" /> What the AI receives</p>
      <p className="mt-2 text-xs leading-relaxed text-neutral-400">Only a short summary your role can already see: totals calculated by MAXIMUMOS, invoice numbers and customer names. Phone numbers, emails, GSTINs, addresses and notes are never sent.</p>
      {usage?.billing === "free" && (
        <p className="mt-2 text-xs leading-relaxed text-amber-300/90" data-testid="ai-free-tier-notice">Free Gemini tier: Google may use prompts and responses to improve its products.</p>
      )}
    </Panel>
  );
}

function ContextPreview({ agent }: { agent: AgentKey }) {
  const { data, isPending, isError, error } = useAgentContext(agent, true);
  return (
    <div className="max-h-72 overflow-y-auto border-b border-neutral-800 bg-canvas/70 px-5 py-4 text-xs" data-testid="ai-context-preview">
      <p className="mb-3 text-neutral-400">This is exactly what the {agentName(agent)} receives with your next question{data ? ` (as of ${formatDate(data.as_of)})` : ""}.</p>
      {isPending && <p className="text-neutral-500">Loading…</p>}
      {isError && <p className="text-red-300">{errorMessage(error)}</p>}
      {data && (
        <div className="grid gap-3 sm:grid-cols-2">
          {data.sections.map((section) => (
            <div key={section.key} data-testid={`ai-context-section-${section.key}`}>
              <p className="mb-1 font-medium text-neutral-200">{section.title}</p>
              <ul className="space-y-0.5 text-neutral-400">{section.facts.map((fact) => <li key={fact}>{fact}</li>)}</ul>
            </div>
          ))}
          {data.withheld.length > 0 && (
            <div data-testid="ai-context-withheld">
              <p className="mb-1 flex items-center gap-1 font-medium text-neutral-200"><Lock className="size-3" /> Not shared for your role</p>
              <ul className="space-y-0.5 text-neutral-500">{data.withheld.map((item) => <li key={item.key}>{item.title}</li>)}</ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function MessageBubble({ message, me }: { message: ChatMessage; me: MeOut }) {
  const isUser = message.author === "user";
  return (
    <motion.div initial={messageInitial} animate={messageVisible} transition={messageTransition} className={cn("flex gap-3", isUser && "flex-row-reverse")} data-testid={`chat-message-${message.id}`} data-author={message.author}>
      {isUser
        ? <span className="grid size-8 shrink-0 place-items-center rounded-full bg-neutral-800 text-[11px] font-semibold text-neutral-200">{initials(me.user.name)}</span>
        : <AgentIcon agent={message.agent} className="size-8" />}
      <div className={cn("max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[78%]", isUser ? "whitespace-pre-line rounded-tr-sm bg-mint-500/15 text-neutral-100" : "rounded-tl-sm border border-neutral-800 bg-sunken text-neutral-300")}>
        {!isUser && <p className={cn("mb-1 text-[11px] font-medium", agentMeta[message.agent].color)}>{agentName(message.agent)}</p>}
        {isUser ? message.text : <Markdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{message.text}</Markdown>}
        <p className="mt-1.5 text-[10px] text-neutral-500">{timeFormat.format(new Date(message.at))}</p>
      </div>
    </motion.div>
  );
}

function AgentPicker({ agents, active, onSelect, isLocked }: { agents: AgentDef[]; active: AgentKey; onSelect: (key: AgentKey) => void; isLocked: (key: AgentKey) => boolean }) {
  return (
    <Panel className="p-3" testId="agent-picker">
      <p className="eyebrow px-2 pb-2 pt-1">Agents</p>
      <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
        {agents.map((a) => (
          <button
            key={a.key}
            type="button"
            onClick={() => onSelect(a.key)}
            data-testid={`agent-select-${a.key}`}
            data-active={active === a.key}
            data-locked={isLocked(a.key)}
            className={cn(
              "flex min-w-[190px] items-center gap-3 rounded-xl border p-2.5 text-left transition-colors duration-200 lg:min-w-0",
              active === a.key ? "border-mint-500/40 bg-mint-500/[0.07]" : "border-transparent hover:bg-neutral-800/50",
            )}
          >
            <AgentIcon agent={a.key} />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-neutral-100">{a.name}</p>
              <p className="truncate text-[11px] text-neutral-500">{a.skills.join(" · ")}</p>
            </div>
            {isLocked(a.key) && AGENT_FEATURE[a.key] && <LockBadge feature={AGENT_FEATURE[a.key]!} />}
          </button>
        ))}
        <div className="flex min-w-[190px] items-center gap-3 rounded-xl border border-dashed border-neutral-800 p-2.5 opacity-70 lg:min-w-0" data-testid="agent-select-automation" aria-disabled="true">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-neutral-700 bg-neutral-800/40"><Workflow className="size-4 text-neutral-400" /></span>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-neutral-300">Automation Agent</p>
            <Link to="/app/automations" className="mt-0.5 block text-[11px] text-mint-300 hover:text-mint-200" data-testid="agent-automation-link">Runs in Automations</Link>
          </div>
        </div>
      </div>
    </Panel>
  );
}

function ChatNotice({ usage }: { usage: AIUsage | undefined }) {
  if (!usage) return null;
  if (!usage.configured) {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-4 text-sm" data-testid="ai-not-configured">
        <PlugZap className="mt-0.5 size-4 shrink-0 text-amber-300" />
        <div>
          <p className="font-medium text-amber-200">The AI isn't connected on this server yet</p>
          <p className="mt-1 text-xs text-neutral-400">The platform operator needs to add a Gemini API key (GEMINI_API_KEY) to the backend environment and restart it. Everything else in MAXIMUMOS keeps working.</p>
        </div>
      </div>
    );
  }
  if (usage.paused) {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-4 text-sm" data-testid="ai-paused">
        <PlugZap className="mt-0.5 size-4 shrink-0 text-amber-300" />
        <div>
          <p className="font-medium text-amber-200">The AI assistant is paused for maintenance</p>
          <p className="mt-1 text-xs text-neutral-400">MAXIMUMOS has paused AI for a short while. Your invoices, customers, reminders and reports keep working as usual.</p>
        </div>
      </div>
    );
  }
  if (usage.requests_remaining <= 0) {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/[0.06] p-4 text-sm" data-testid="ai-limit-reached">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-300" />
        <p className="text-neutral-300">Your business has used all {usage.requests_limit} AI requests for {usage.period_label}. The allowance resets on {formatDate(usage.resets_on)}. The owner can raise it from Settings → Plan & billing.</p>
      </div>
    );
  }
  return null;
}

export default function Assistant() {
  const me = useMe().data;
  const qc = useQueryClient();
  const available = agentsForRole(me?.user.role);
  // `?agent=sales&prompt=…` (from Analytics / Overview) preselects an agent and prefills — never auto-sends.
  const [searchParams] = useSearchParams();
  const [selected, setSelected] = useState<AgentKey>(() => (AGENT_KEYS.find((key) => key === searchParams.get("agent")) ?? "business"));
  const agent = available.find((a) => a.key === selected) ?? available[0];
  const usageQuery = useAIUsage();
  const messagesQuery = useChatMessages();
  const plan = usePlanFeatures();
  const isLocked = (key: AgentKey) => { const feature = AGENT_FEATURE[key]; return !!feature && plan.has(feature) === false; };
  const usage = usageQuery.data;
  const messages = messagesQuery.data ?? [];
  const [draft, setDraft] = useState(() => (searchParams.get("prompt") ?? "").slice(0, 2000));
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [showContext, setShowContext] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scope = [me?.user.id, me?.organization.id];

  const send = useMutation({
    mutationFn: (body: ChatIn) => apiPost<ChatReply>("/assistant/messages", body),
    onMutate: (body) => { setPendingText(body.text); setError(""); setDraft((current) => (current.trim() === body.text ? "" : current)); },
    onSuccess: (reply) => {
      qc.setQueryData<ChatMessage[]>([...ASSISTANT_KEY, "messages", ...scope], (old = []) => [...old, ...reply.messages]);
      qc.setQueryData<AIUsage>([...ASSISTANT_KEY, "usage", ...scope], reply.usage);
    },
    onError: (err, body) => {
      setError(errorMessage(err, "The AI assistant couldn't answer just now. Please try again."));
      setDraft((current) => current || body.text);
      if (err instanceof ApiError && (err.status === 429 || err.status === 503)) void qc.invalidateQueries({ queryKey: [...ASSISTANT_KEY, "usage"] });
    },
    onSettled: () => setPendingText(null),
  });
  const clear = useMutation({
    mutationFn: () => apiDelete<void>("/assistant/messages"),
    onSuccess: () => { qc.setQueryData([...ASSISTANT_KEY, "messages", ...scope], []); setConfirmClear(false); toast.success("Conversation cleared"); },
    onError: (err) => toast.error(errorMessage(err)),
  });

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, pendingText]);

  if (!me || !agent) return null;
  const agentLocked = isLocked(agent.key);
  const blocked = !usage?.configured || !!usage.paused || usage.requests_remaining <= 0 || agentLocked;
  const canSend = !blocked && !send.isPending && draft.trim().length > 0;
  const submit = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || blocked || send.isPending) return;
    send.mutate({ agent: agent.key, text: trimmed.slice(0, 2000) });
  };
  const onSubmit = (event: FormEvent) => { event.preventDefault(); submit(draft); };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(draft); }
  };

  return (
    <div>
      <PageHeader
        eyebrow="AI Assistant"
        title="Talk to your AI workforce"
        description="Ask about your invoices, collections, customers and follow-ups. Figures come from MAXIMUMOS's own calculations — the AI explains and suggests, it never calculates or changes your records."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <AgentPicker agents={available} active={agent.key} isLocked={isLocked} onSelect={(key) => { setSelected(key); setShowContext(false); }} />
          <UsagePanel usage={usage} />
          <PrivacyPanel usage={usage} />
        </div>

        <Panel className="flex min-h-[560px] flex-col p-0 lg:h-[calc(100vh-11rem)]" testId="chat-panel">
          <div className="flex flex-wrap items-center gap-3 border-b border-neutral-800 px-5 py-4">
            <AgentIcon agent={agent.key} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-neutral-100" data-testid="chat-active-agent">AI {agent.name}</p>
              <p className="truncate text-xs text-neutral-500">{agent.role}</p>
            </div>
            {!agentLocked && (
              <Button variant="ghost" size="sm" onClick={() => setShowContext((v) => !v)} data-testid="ai-context-toggle" aria-expanded={showContext}>
                {showContext ? <EyeOff /> : <Eye />} What it can see
              </Button>
            )}
            {messages.length > 0 && (confirmClear ? (
              <span className="flex items-center gap-1.5 text-xs text-neutral-400" data-testid="chat-clear-confirm">
                Clear conversation?
                <Button variant="destructive" size="sm" disabled={clear.isPending} onClick={() => clear.mutate()} data-testid="chat-clear-confirm-yes">Clear</Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmClear(false)} data-testid="chat-clear-confirm-no">Keep</Button>
              </span>
            ) : (
              <Button variant="ghost" size="icon-sm" onClick={() => setConfirmClear(true)} aria-label="Clear conversation" data-testid="chat-clear-button"><Trash2 className="size-4" /></Button>
            ))}
          </div>
          {showContext && !agentLocked && <ContextPreview agent={agent.key} />}

          <div ref={scrollRef} className="flex-1 space-y-5 overflow-y-auto px-5 py-6" data-testid="chat-messages">
            {messagesQuery.isPending && <p className="text-center text-sm text-neutral-500">Loading conversation…</p>}
            {!messagesQuery.isPending && messages.length === 0 && !pendingText && (
              <div className="mx-auto max-w-md py-8 text-center" data-testid="chat-empty">
                <Sparkles className="mx-auto size-6 text-teal-300" />
                <p className="mt-3 text-sm font-medium text-neutral-100">Ask the {agent.name} anything about {me.organization.name}</p>
                <p className="mt-1 text-xs text-neutral-500">Answers use your live data. Each question uses 1 of your monthly AI requests.</p>
              </div>
            )}
            {messages.map((m) => <MessageBubble key={m.id} message={m} me={me} />)}
            {pendingText && (
              <>
                <MessageBubble me={me} message={{ id: "pending", agent: agent.key, author: "user", text: pendingText, at: new Date().toISOString(), model: null }} />
                <div className="flex items-center gap-3" data-testid="chat-thinking">
                  <AgentIcon agent={agent.key} className="size-8" />
                  <span className="flex items-center gap-2 text-xs text-neutral-400"><Loader2 className="size-3.5 animate-spin" /> {agent.name} is thinking…</span>
                </div>
              </>
            )}
          </div>

          <div className="flex flex-col gap-3 border-t border-neutral-800 p-4">
            {agentLocked && AGENT_FEATURE[agent.key] && (
              <PlanLocked compact feature={AGENT_FEATURE[agent.key]!} title={`The AI ${agent.name}`} testId="chat-agent-locked"
                description="The AI Business Manager is available on every plan." />
            )}
            {!agentLocked && <ChatNotice usage={usage} />}
            {error && <p className="rounded-lg border border-red-500/30 bg-red-500/[0.06] px-3 py-2 text-xs text-red-200" data-testid="chat-error" role="alert">{error}</p>}
            {!blocked && (
              <div className="flex flex-wrap gap-2">
                {agent.suggestions.map((p, i) => (
                  <button
                    key={p}
                    type="button"
                    disabled={send.isPending}
                    data-testid={`prompt-suggestion-${i}`}
                    onClick={() => submit(p)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-neutral-800 bg-sunken px-3 py-1.5 text-xs text-neutral-300 transition-colors hover:border-mint-500/40 hover:text-white disabled:opacity-50"
                  >
                    <Sparkles className="size-3 text-teal-300" /> {p}
                  </button>
                ))}
              </div>
            )}
            <form onSubmit={onSubmit} className={cn("flex items-end gap-2 rounded-xl border border-neutral-800 bg-sunken p-2", blocked && "opacity-70")}>
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={onKeyDown}
                disabled={blocked}
                rows={1}
                maxLength={2000}
                placeholder={agentLocked ? `The ${agent.name} isn't part of your plan` : blocked ? "AI messaging is unavailable right now" : `Message the ${agent.name}… (Enter to send, Shift+Enter for a new line)`}
                className="field-sizing-content max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-sm text-neutral-100 outline-none placeholder:text-neutral-500 disabled:cursor-not-allowed"
                data-testid="chat-input"
                aria-label={`Message the ${agent.name}`}
              />
              <button type="submit" disabled={!canSend} className="grid size-9 shrink-0 place-items-center rounded-lg bg-mint-400 text-canvas transition-colors hover:bg-mint-300 disabled:cursor-not-allowed disabled:bg-neutral-800 disabled:text-neutral-500" data-testid="chat-send-button" aria-label="Send message">
                {send.isPending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              </button>
            </form>
          </div>
        </Panel>
      </div>
    </div>
  );
}
