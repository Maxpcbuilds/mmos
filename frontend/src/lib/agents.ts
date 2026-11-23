// The five AI agents, as described on the landing and sign-in pages. A small module of its own so those pages
// don't load the sample-data module (lib/demo-data.ts) just for this list.
import { IndianRupee, Sparkles, TrendingUp, Users, Zap } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { AgentKey } from "./demo-data";
import { msg } from "./i18n";

export const agents: { key: AgentKey; name: string; role: string; skills: string[] }[] = [
  { key: "business", name: msg("Business Manager"), role: "Your central AI. It understands the whole business and coordinates the other agents.", skills: [msg("Business Q&A"), msg("Daily briefings"), msg("Actionable advice")] },
  { key: "finance", name: msg("Finance Manager"), role: "Invoices, expenses, dues and profit and loss, explained in plain language.", skills: [msg("GST invoices"), msg("Expense tracking"), msg("P&L summaries")] },
  { key: "customer", name: msg("Customer Manager"), role: "Keeps every client, lead and follow-up organised so nothing slips.", skills: [msg("CRM"), msg("Lead pipeline"), msg("Segmentation")] },
  { key: "sales", name: msg("Sales Analyst"), role: "Spots trends, compares periods and highlights what is selling.", skills: [msg("Dashboards"), msg("Comparisons"), msg("Forecasts")] },
  { key: "automation", name: msg("Automation Agent"), role: "Runs reminders, follow-ups and scheduled reports on autopilot.", skills: [msg("Reminders"), msg("Workflows"), msg("Reports")] },
];

/** Each agent's icon on the landing and sign-in pages (Lime Night): the Business Manager is the glowing orb. */
export const agentGlyph: Record<AgentKey, LucideIcon> = { business: Sparkles, finance: IndianRupee, customer: Users, sales: TrendingUp, automation: Zap };
