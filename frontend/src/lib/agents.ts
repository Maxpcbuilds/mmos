// The five AI agents, as described on the landing and sign-in pages. A small module of its own so those pages
// don't load the sample-data module (lib/demo-data.ts) just for this list.
import type { AgentKey } from "./demo-data";

export const agents: { key: AgentKey; name: string; role: string; skills: string[] }[] = [
  { key: "business", name: "Business Manager", role: "Your central AI — understands the whole business and coordinates the other agents.", skills: ["Business Q&A", "Daily briefings", "Actionable advice"] },
  { key: "finance", name: "Finance Manager", role: "Invoices, expenses, dues and profit & loss — explained in plain language.", skills: ["GST invoices", "Expense tracking", "P&L summaries"] },
  { key: "customer", name: "Customer Manager", role: "Keeps every client, lead and follow-up organised so nothing slips.", skills: ["CRM", "Lead pipeline", "Segmentation"] },
  { key: "sales", name: "Sales Analyst", role: "Spots trends, compares periods and highlights what is selling.", skills: ["Dashboards", "Comparisons", "Forecasts"] },
  { key: "automation", name: "Automation Agent", role: "Runs reminders, follow-ups and scheduled reports on autopilot.", skills: ["Reminders", "Workflows", "Reports"] },
];
