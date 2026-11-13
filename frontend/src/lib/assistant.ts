// Mirrors backend/models/assistant.py and lib/ai_context.py agent roles — keep in sync by hand.
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";
import { useMe } from "./auth";
import type { Role } from "./auth";

export type AgentKey = "business" | "finance" | "customer" | "sales";

export interface ChatMessage { id: string; agent: AgentKey; author: "user" | "assistant"; text: string; at: string; model: string | null; }
export interface ChatIn { agent: AgentKey; text: string; }
export interface AIUsage {
  configured: boolean; paused?: boolean; provider: "gemini"; billing: "free" | "paid"; plan: string; period: string; period_label: string; resets_on: string;
  requests_used: number; requests_limit: number; requests_remaining: number; input_tokens: number; output_tokens: number;
  estimated_cost_micros_inr: number; models: { small: string; large: string };
}
export interface ChatReply { messages: ChatMessage[]; usage: AIUsage; }
export interface ContextOut {
  agent: AgentKey;
  sections: { key: string; title: string; facts: string[] }[];
  withheld: { key: string; title: string }[];
  excluded: string;
  as_of: string;
}

export interface AgentDef { key: AgentKey; name: string; role: string; skills: string[]; roles: Role[]; suggestions: string[]; }

export const AGENTS: AgentDef[] = [
  {
    key: "business", name: "Business Manager", roles: ["owner", "admin", "staff", "accountant"],
    role: "Your central AI — sees the whole business your role allows and suggests what to do next.",
    skills: ["Business Q&A", "Weekly priorities", "Actionable advice"],
    suggestions: ["What should I focus on this week?", "Give me a quick health check of the business", "What needs my attention today?"],
  },
  {
    key: "finance", name: "Finance Manager", roles: ["owner", "admin", "accountant"],
    role: "Explains invoices, collections, expenses, cash and GST figures in plain language.",
    skills: ["Collections", "Cash position", "GST summary"],
    suggestions: ["Who owes me money right now?", "Explain my GST position", "Where is most of my money going?"],
  },
  {
    key: "customer", name: "Customer Manager", roles: ["owner", "admin", "staff"],
    role: "Keeps clients, leads and follow-ups organised so nothing slips.",
    skills: ["Follow-ups", "Lead pipeline", "Segments"],
    suggestions: ["Which follow-ups are due this week?", "How many leads do I have and where do they come from?", "Who should I contact today?"],
  },
  {
    key: "sales", name: "Sales Analyst", roles: ["owner", "admin"],
    role: "Narrates billing trends and customer mix from your monthly figures.",
    skills: ["Monthly trends", "Top customers", "Customer mix"],
    suggestions: ["How has billing trended over the last 6 months?", "Who are my top customers?", "Is collection keeping up with billing?"],
  },
];

export const agentsForRole = (role: Role | undefined) => AGENTS.filter((agent) => role && agent.roles.includes(role));
export const agentName = (key: AgentKey) => AGENTS.find((agent) => agent.key === key)?.name ?? "Assistant";

export const ASSISTANT_KEY = ["assistant"] as const;

function useScoped() {
  const me = useMe().data;
  return { me, scope: [me?.user.id, me?.organization.id] as const };
}

export function useAIUsage() {
  const { me, scope } = useScoped();
  return useQuery({ queryKey: [...ASSISTANT_KEY, "usage", ...scope], queryFn: () => apiGet<AIUsage>("/assistant/usage"), enabled: !!me });
}

export function useChatMessages() {
  const { me, scope } = useScoped();
  return useQuery({ queryKey: [...ASSISTANT_KEY, "messages", ...scope], queryFn: () => apiGet<ChatMessage[]>("/assistant/messages"), enabled: !!me });
}

export function useAgentContext(agent: AgentKey, enabled: boolean) {
  const { me, scope } = useScoped();
  return useQuery({
    queryKey: [...ASSISTANT_KEY, "context", agent, ...scope],
    queryFn: () => apiGet<ContextOut>(`/assistant/context?agent=${agent}`),
    enabled: !!me && enabled,
    staleTime: 30_000,
  });
}

/** ₹ from millionths of a rupee, for estimated AI spend. */
export function formatMicroINR(micros: number): string {
  const rupees = micros / 1_000_000;
  return `₹${rupees < 10 ? rupees.toFixed(2) : Math.round(rupees).toLocaleString("en-IN")}`;
}
