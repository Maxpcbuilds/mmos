// MAXIMUMOS demo data layer — Phase 1.
// Every shape mirrors the Blueprint Revision 3.1 data model: org_id on each record,
// money as integer paise + ISO currency code, invoice numbers scoped per GSTIN + FY.
// Phases 2–6 replace the getters in `demoApi` with real `apiGet` calls; screens keep working.
// ALL DATA BELOW IS FICTIONAL SAMPLE DATA.

import { useQuery } from "@tanstack/react-query";

export type Currency = "INR";
export type Segment = "retainer" | "project" | "lead" | "inactive";
export type InvoiceStatus = "paid" | "partial" | "overdue" | "draft" | "sent";
export type AgentKey = "business" | "finance" | "customer" | "sales" | "automation";

export interface Organization {
  id: string;
  name: string;
  legal_name: string;
  gstin: string;
  pan: string;
  state: string;
  state_code: string;
  city: string;
  address: string;
  business_type: string;
  fy_start_month: number;
  fy_label: string;
  plan: "free" | "starter" | "professional" | "business";
  owner_name: string;
  owner_email: string;
  as_of: string; // demo "today" anchor (server-anchored from Phase 2)
}

export interface CustomerEvent {
  date: string;
  type: "invoice" | "payment" | "call" | "email" | "meeting" | "note";
  note: string;
}

export interface Customer {
  id: string;
  org_id: string;
  name: string;
  contact_person: string;
  email: string;
  phone: string;
  city: string;
  state: string;
  gstin: string | null;
  segment: Segment;
  source: string;
  lifetime_value_paise: number;
  outstanding_paise: number;
  currency: Currency;
  last_activity: string;
  next_follow_up: string | null;
  created_at: string;
  history: CustomerEvent[];
}

export interface InvoiceLine {
  description: string;
  sac: string;
  qty: number;
  rate_paise: number;
  gst_rate: number; // percent
}

export interface Invoice {
  id: string;
  org_id: string;
  customer_id: string;
  customer_name: string;
  customer_gstin: string | null;
  customer_state: string;
  number: string;
  seller_gstin: string;
  fy: string;
  issue_date: string;
  due_date: string;
  status: InvoiceStatus;
  place_of_supply: string;
  intra_state: boolean;
  lines: InvoiceLine[];
  subtotal_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  round_off_paise: number;
  total_paise: number;
  paid_paise: number;
  currency: Currency;
  // Reserved for GST e-invoicing (IRN/QR) — populated in a later phase.
  einvoice: { irn: string | null; ack_no: string | null; qr_payload: string | null };
}

export interface Expense {
  id: string;
  org_id: string;
  date: string;
  category: string;
  vendor: string;
  amount_paise: number;
  gst_paise: number;
  mode: "UPI" | "Bank transfer" | "Card" | "Cash";
  currency: Currency;
}

export interface FollowUp {
  id: string;
  org_id: string;
  customer_id: string;
  customer_name: string;
  due_date: string;
  type: "call" | "email" | "meeting" | "payment";
  note: string;
  priority: "high" | "medium" | "low";
}

export interface MonthPoint {
  month: string;
  revenue_paise: number;
  expenses_paise: number;
  prev_revenue_paise: number;
}

export interface ForecastPoint {
  month: string;
  actual_paise: number | null;
  forecast_paise: number | null;
  low_paise: number | null;
  high_paise: number | null;
}

export interface Automation {
  id: string;
  org_id: string;
  key: string;
  name: string;
  description: string;
  trigger: string;
  channel: "Email" | "WhatsApp" | "In-app";
  enabled: boolean;
  runs_30d: number;
  phase: number;
}

export interface AutomationRun {
  id: string;
  automation_key: string;
  automation_name: string;
  at: string;
  status: "success" | "skipped" | "failed";
  detail: string;
}

export interface Recommendation {
  id: string;
  agent: AgentKey;
  title: string;
  detail: string;
  impact: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  agent: AgentKey;
  text: string;
  time: string;
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: "Owner" | "Admin" | "Accountant" | "Staff";
  last_active: string;
}

export interface AIUsage {
  plan: string;
  requests_used: number;
  requests_limit: number;
  period_label: string;
}

export interface Notification {
  id: string;
  title: string;
  detail: string;
  at: string;
}

const ORG = "org_nimbus_demo";
const SELLER_GSTIN = "29ABCPN1234F1Z5";

export const organization: Organization = {
  id: ORG,
  name: "Nimbus Pixel Studio",
  legal_name: "Nimbus Pixel Studio LLP (Sample)",
  gstin: SELLER_GSTIN,
  pan: "ABCPN1234F",
  state: "Karnataka",
  state_code: "29",
  city: "Bengaluru",
  address: "3rd Floor, 81 Indiranagar 100 Ft Road, Bengaluru 560038",
  business_type: "Digital agency",
  fy_start_month: 4,
  fy_label: "FY 2025-26",
  plan: "free",
  owner_name: "Ananya Rao",
  owner_email: "ananya@nimbuspixel.example",
  as_of: "2026-03-15",
};

// ---------- Customers ----------
const c = (
  id: string,
  name: string,
  contact_person: string,
  city: string,
  state: string,
  gstin: string | null,
  segment: Segment,
  source: string,
  ltv: number,
  outstanding: number,
  last_activity: string,
  next_follow_up: string | null,
  created_at: string,
  history: CustomerEvent[],
): Customer => ({
  id,
  org_id: ORG,
  name,
  contact_person,
  email: `${contact_person.split(" ")[0].toLowerCase()}@${name.toLowerCase().replace(/[^a-z]/g, "").slice(0, 14)}.example`,
  phone: `+91 98${id.slice(-2)}${"4567890".slice(0, 6)}`.replace(/(\+91 \d{5})(\d+)/, "$1 $2"),
  city,
  state,
  gstin,
  segment,
  source,
  lifetime_value_paise: ltv * 100,
  outstanding_paise: outstanding * 100,
  currency: "INR",
  last_activity,
  next_follow_up,
  created_at,
  history,
});

export const customers: Customer[] = [
  c("cus_01", "Kaveri Organics Pvt Ltd", "Rohit Gowda", "Mysuru", "Karnataka", "29AAFCK2345L1Z8", "retainer", "Referral", 486000, 70806, "2026-03-12", "2026-03-15", "2024-06-02", [
    { date: "2026-03-12", type: "call", note: "Discussed Q1 performance-marketing plan" },
    { date: "2026-03-01", type: "invoice", note: "Invoice NPS/2025-26/0047 raised" },
    { date: "2026-02-10", type: "payment", note: "Payment received via NEFT" },
  ]),
  c("cus_02", "Urban Thread Boutique", "Meera Shah", "Mumbai", "Maharashtra", "27AAHFU7788K1Z2", "retainer", "Instagram", 312000, 0, "2026-03-10", "2026-03-18", "2024-09-14", [
    { date: "2026-03-10", type: "payment", note: "Paid invoice NPS/2025-26/0045 in full" },
    { date: "2026-02-20", type: "meeting", note: "Spring collection shoot planning" },
  ]),
  c("cus_03", "Bloom Dental Clinic", "Dr. Kavya Iyer", "Bengaluru", "Karnataka", "29AAJFB4412M1Z6", "project", "Google search", 145000, 41300, "2026-03-08", "2026-03-15", "2025-08-21", [
    { date: "2026-03-08", type: "email", note: "Sent website staging link for review" },
    { date: "2026-02-15", type: "invoice", note: "Milestone 2 invoice raised" },
  ]),
  c("cus_04", "Sharma Coaching Classes", "Vikram Sharma", "Jaipur", "Rajasthan", "08AAPFS9021C1Z4", "project", "Referral", 96000, 56640, "2026-02-27", "2026-03-15", "2025-10-03", [
    { date: "2026-02-27", type: "call", note: "Payment reminder — promised by month end" },
    { date: "2026-01-20", type: "invoice", note: "Admissions campaign invoice raised" },
  ]),
  c("cus_05", "Saffron Bites Restaurant", "Imran Qureshi", "Hyderabad", "Telangana", "36AAKFS3310D1Z9", "retainer", "Event", 228000, 42480, "2026-03-05", "2026-03-20", "2025-01-11", [
    { date: "2026-03-05", type: "meeting", note: "Menu launch social calendar approved" },
  ]),
  c("cus_06", "Vertex Realty", "Neha Kulkarni", "Pune", "Maharashtra", "27AAGFV6650N1Z1", "project", "LinkedIn", 410000, 0, "2026-02-18", null, "2025-04-29", [
    { date: "2026-02-18", type: "payment", note: "Final payment received" },
  ]),
  c("cus_07", "Lotus Yoga Studio", "Shreya Menon", "Bengaluru", "Karnataka", null, "retainer", "Walk-in", 84000, 0, "2026-03-11", "2026-03-25", "2025-07-07", [
    { date: "2026-03-11", type: "note", note: "Wants WhatsApp catalogue setup" },
  ]),
  c("cus_08", "Pixel Kart D2C", "Arjun Malhotra", "New Delhi", "Delhi", "07AAICP5521Q1Z3", "project", "Website", 265000, 118000, "2026-02-14", "2026-03-15", "2025-05-19", [
    { date: "2026-02-14", type: "email", note: "Overdue notice — 30+ days" },
  ]),
  c("cus_09", "Coastal Spices Co.", "Thomas Varghese", "Kochi", "Kerala", "32AABFC8810R1Z7", "retainer", "Trade fair", 174000, 23600, "2026-03-09", "2026-03-22", "2025-03-02", []),
  c("cus_10", "BrightPath Academy", "Lakshmi Narayanan", "Chennai", "Tamil Nadu", null, "lead", "Website", 0, 0, "2026-03-13", "2026-03-16", "2026-03-06", [
    { date: "2026-03-13", type: "call", note: "Intro call — interested in lead-gen package" },
  ]),
  c("cus_11", "Nova Fitness", "Karan Bhatia", "Bengaluru", "Karnataka", null, "lead", "Instagram", 0, 0, "2026-03-14", "2026-03-17", "2026-03-10", [
    { date: "2026-03-14", type: "email", note: "Sent proposal v1" },
  ]),
  c("cus_12", "Metro Hardware Stores", "Suresh Reddy", "Hubballi", "Karnataka", "29AAEFM2210P1Z0", "inactive", "Referral", 58000, 0, "2025-09-30", null, "2024-11-18", []),
];

// ---------- Invoices (totals computed the same way the Phase 4 server will) ----------
export function computeTotals(lines: InvoiceLine[], intra: boolean) {
  const subtotal = lines.reduce((s, l) => s + l.qty * l.rate_paise, 0);
  const tax = lines.reduce((s, l) => s + Math.round((l.qty * l.rate_paise * l.gst_rate) / 100), 0);
  const cgst = intra ? Math.floor(tax / 2) : 0;
  const sgst = intra ? tax - cgst : 0;
  const igst = intra ? 0 : tax;
  const gross = subtotal + tax;
  const rounded = Math.round(gross / 100) * 100;
  return { subtotal, cgst, sgst, igst, round_off: rounded - gross, total: rounded };
}

const inv = (
  seq: number,
  cust: Customer,
  issue: string,
  due: string,
  status: InvoiceStatus,
  lines: InvoiceLine[],
  paidFraction: number,
): Invoice => {
  const intra = cust.state === organization.state;
  const t = computeTotals(lines, intra);
  return {
    id: `inv_${seq}`,
    org_id: ORG,
    customer_id: cust.id,
    customer_name: cust.name,
    customer_gstin: cust.gstin,
    customer_state: cust.state,
    number: `NPS/2025-26/${String(seq).padStart(4, "0")}`,
    seller_gstin: SELLER_GSTIN,
    fy: "2025-26",
    issue_date: issue,
    due_date: due,
    status,
    place_of_supply: cust.state,
    intra_state: intra,
    lines,
    subtotal_paise: t.subtotal,
    cgst_paise: t.cgst,
    sgst_paise: t.sgst,
    igst_paise: t.igst,
    round_off_paise: t.round_off,
    total_paise: t.total,
    paid_paise: Math.round(t.total * paidFraction),
    currency: "INR",
    einvoice: { irn: null, ack_no: null, qr_payload: null },
  };
};

const L = (description: string, sac: string, qty: number, rupees: number, gst_rate = 18): InvoiceLine => ({
  description,
  sac,
  qty,
  rate_paise: Math.round(rupees * 100),
  gst_rate,
});
const cu = (id: string) => customers.find((x) => x.id === id)!;

export const invoices: Invoice[] = [
  inv(48, cu("cus_10"), "2026-03-14", "2026-03-29", "draft", [L("Lead-generation starter package", "998361", 1, 45000)], 0),
  inv(47, cu("cus_01"), "2026-03-01", "2026-03-16", "sent", [L("Performance marketing retainer — March", "998361", 1, 50000), L("Ad creative production (10 units)", "998391", 10, 1000.5)], 0),
  inv(46, cu("cus_05"), "2026-03-01", "2026-03-16", "partial", [L("Social media management — March", "998361", 1, 45000), L("Reel editing", "998391", 6, 2500)], 0.4),
  inv(45, cu("cus_02"), "2026-02-25", "2026-03-11", "paid", [L("Brand photoshoot & retouching", "998391", 1, 38000), L("Instagram retainer — March", "998361", 1, 22000)], 1),
  inv(44, cu("cus_03"), "2026-02-15", "2026-03-02", "overdue", [L("Website design — milestone 2", "998314", 1, 35000)], 0),
  inv(43, cu("cus_08"), "2026-01-30", "2026-02-14", "overdue", [L("Shopify store redesign", "998314", 1, 85000), L("Product photography (30 SKUs)", "998391", 30, 500)], 0),
  inv(42, cu("cus_04"), "2026-01-20", "2026-02-04", "overdue", [L("Admissions campaign — Google & Meta", "998361", 1, 48000)], 0),
  inv(41, cu("cus_09"), "2026-02-20", "2026-03-07", "partial", [L("Export catalogue design", "998391", 1, 40000)], 0.5),
  inv(40, cu("cus_06"), "2026-02-01", "2026-02-16", "paid", [L("Project launch microsite", "998314", 1, 120000)], 1),
  inv(39, cu("cus_07"), "2026-02-28", "2026-03-10", "paid", [L("Studio Google Business profile & ads", "998361", 1, 12000)], 1),
];

// ---------- Expenses ----------
const ex = (id: string, date: string, category: string, vendor: string, rupees: number, gst: number, mode: Expense["mode"]): Expense => ({
  id,
  org_id: ORG,
  date,
  category,
  vendor,
  amount_paise: rupees * 100,
  gst_paise: gst * 100,
  mode,
  currency: "INR",
});

export const expenses: Expense[] = [
  ex("exp_01", "2026-03-01", "Salaries", "Team payroll (5)", 285000, 0, "Bank transfer"),
  ex("exp_02", "2026-03-02", "Rent", "Indiranagar co-working", 42000, 7560, "Bank transfer"),
  ex("exp_03", "2026-03-04", "Software", "Design & editing suite", 18400, 3312, "Card"),
  ex("exp_04", "2026-03-06", "Ad spend (pass-through)", "Meta ads — client campaigns", 64000, 11520, "Card"),
  ex("exp_05", "2026-03-08", "Freelancers", "Motion designer (contract)", 22000, 0, "UPI"),
  ex("exp_06", "2026-03-10", "Internet & phone", "Fibre + mobile plans", 4800, 864, "UPI"),
  ex("exp_07", "2026-03-11", "Travel", "Client visit — Mysuru", 6200, 0, "UPI"),
  ex("exp_08", "2026-03-12", "Equipment", "Lighting kit", 15500, 2790, "Card"),
  ex("exp_09", "2026-03-13", "Professional fees", "CA retainer — March", 7500, 1350, "Bank transfer"),
];

// ---------- Follow-ups ----------
export const followUps: FollowUp[] = [
  { id: "fu_1", org_id: ORG, customer_id: "cus_08", customer_name: "Pixel Kart D2C", due_date: "2026-03-15", type: "payment", note: "₹1,18,000 overdue 29 days — call Arjun", priority: "high" },
  { id: "fu_2", org_id: ORG, customer_id: "cus_04", customer_name: "Sharma Coaching Classes", due_date: "2026-03-15", type: "payment", note: "Confirm promised payment date", priority: "high" },
  { id: "fu_3", org_id: ORG, customer_id: "cus_01", customer_name: "Kaveri Organics Pvt Ltd", due_date: "2026-03-15", type: "meeting", note: "Q1 plan review at 4:00 PM", priority: "medium" },
  { id: "fu_4", org_id: ORG, customer_id: "cus_03", customer_name: "Bloom Dental Clinic", due_date: "2026-03-15", type: "email", note: "Share revised homepage + milestone invoice", priority: "medium" },
  { id: "fu_5", org_id: ORG, customer_id: "cus_10", customer_name: "BrightPath Academy", due_date: "2026-03-16", type: "call", note: "Proposal walkthrough", priority: "low" },
];

// ---------- Monthly metrics FY 2025-26 (Mar = month to date) ----------
const months = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
const rev = [512000, 548000, 530000, 602000, 641000, 618000, 705000, 688000, 742000, 726000, 781000, 433000];
const exps = [402000, 415000, 409000, 438000, 452000, 447000, 471000, 466000, 498000, 489000, 512000, 465400];
const prev = [388000, 402000, 421000, 455000, 470000, 462000, 512000, 498000, 541000, 530000, 566000, 590000];
export const monthly: MonthPoint[] = months.map((m, i) => ({
  month: m,
  revenue_paise: rev[i] * 100,
  expenses_paise: exps[i] * 100,
  prev_revenue_paise: prev[i] * 100,
}));

export const forecast: ForecastPoint[] = [
  ...["Oct", "Nov", "Dec", "Jan", "Feb"].map((m) => {
    const p = monthly.find((x) => x.month === m)!;
    return { month: m, actual_paise: p.revenue_paise, forecast_paise: null, low_paise: null, high_paise: null };
  }),
  { month: "Mar", actual_paise: 78100000, forecast_paise: 78100000, low_paise: 78100000, high_paise: 78100000 },
  { month: "Apr", actual_paise: null, forecast_paise: 80500000, low_paise: 74000000, high_paise: 86000000 },
  { month: "May", actual_paise: null, forecast_paise: 83000000, low_paise: 74500000, high_paise: 91000000 },
  { month: "Jun", actual_paise: null, forecast_paise: 84800000, low_paise: 74000000, high_paise: 95000000 },
];

export const revenueByService = [
  { service: "Performance marketing", revenue_paise: 2840000 * 100 },
  { service: "Social media retainers", revenue_paise: 2110000 * 100 },
  { service: "Website & e-commerce", revenue_paise: 1620000 * 100 },
  { service: "Photo & video production", revenue_paise: 1020000 * 100 },
  { service: "Branding & design", revenue_paise: 680000 * 100 },
];

export const leadSources = [
  { source: "Referral", count: 14 },
  { source: "Instagram", count: 9 },
  { source: "Website", count: 7 },
  { source: "LinkedIn", count: 4 },
  { source: "Events", count: 3 },
];

// ---------- Automations ----------
const au = (key: string, name: string, description: string, trigger: string, channel: Automation["channel"], enabled: boolean, runs: number, phase: number): Automation => ({
  id: `auto_${key}`,
  org_id: ORG,
  key,
  name,
  description,
  trigger,
  channel,
  enabled,
  runs_30d: runs,
  phase,
});

export const automations: Automation[] = [
  au("payment-reminder", "Payment reminders", "Polite reminder 3 days before due date, then on day 1, 7 and 15 overdue.", "Invoice due / overdue", "Email", true, 18, 8),
  au("follow-up", "Customer follow-ups", "Nudge you when a lead or client has had no activity for 14 days.", "No activity 14 days", "In-app", true, 11, 8),
  au("weekly-report", "Scheduled weekly report", "Monday 9:00 AM summary of revenue, dues and pipeline to the owner.", "Every Monday 09:00 IST", "Email", false, 4, 8),
  au("welcome-email", "Welcome new customers", "Send a branded welcome note when a customer is added.", "Customer created", "Email", true, 3, 8),
  au("whatsapp-reminder", "WhatsApp payment nudge", "Send dues reminders over WhatsApp Business (approved templates).", "Invoice overdue 7 days", "WhatsApp", false, 0, 8),
];

export const automationRuns: AutomationRun[] = [
  { id: "run_1", automation_key: "payment-reminder", automation_name: "Payment reminders", at: "2026-03-15T09:00:00+05:30", status: "success", detail: "Sample: reminder queued for Pixel Kart D2C (NPS/2025-26/0043)" },
  { id: "run_2", automation_key: "follow-up", automation_name: "Customer follow-ups", at: "2026-03-15T08:30:00+05:30", status: "success", detail: "Sample: 2 follow-ups added for today" },
  { id: "run_3", automation_key: "welcome-email", automation_name: "Welcome new customers", at: "2026-03-14T17:12:00+05:30", status: "success", detail: "Sample: welcome note for Nova Fitness" },
  { id: "run_4", automation_key: "payment-reminder", automation_name: "Payment reminders", at: "2026-03-14T09:00:00+05:30", status: "skipped", detail: "Sample: Urban Thread Boutique already paid" },
  { id: "run_5", automation_key: "weekly-report", automation_name: "Scheduled weekly report", at: "2026-03-09T09:00:00+05:30", status: "failed", detail: "Sample: owner email bounced (illustrative failure state)" },
  { id: "run_6", automation_key: "payment-reminder", automation_name: "Payment reminders", at: "2026-03-08T09:00:00+05:30", status: "success", detail: "Sample: reminder queued for Sharma Coaching Classes" },
];

// ---------- AI ----------
export const agents: { key: AgentKey; name: string; role: string; skills: string[] }[] = [
  { key: "business", name: "Business Manager", role: "Your central AI — understands the whole business and coordinates the other agents.", skills: ["Business Q&A", "Daily briefings", "Actionable advice"] },
  { key: "finance", name: "Finance Manager", role: "Invoices, expenses, dues and profit & loss — explained in plain language.", skills: ["GST invoices", "Expense tracking", "P&L summaries"] },
  { key: "customer", name: "Customer Manager", role: "Keeps every client, lead and follow-up organised so nothing slips.", skills: ["CRM", "Lead pipeline", "Segmentation"] },
  { key: "sales", name: "Sales Analyst", role: "Spots trends, compares periods and highlights what is selling.", skills: ["Dashboards", "Comparisons", "Forecasts"] },
  { key: "automation", name: "Automation Agent", role: "Runs reminders, follow-ups and scheduled reports on autopilot.", skills: ["Reminders", "Workflows", "Reports"] },
];

export const recommendations: Recommendation[] = [
  { id: "rec_1", agent: "finance", title: "Collect ₹2,15,940 overdue from 3 clients", detail: "Pixel Kart D2C accounts for half. A call today has the highest chance of recovery.", impact: "Cash flow" },
  { id: "rec_2", agent: "sales", title: "Performance marketing grew 18% this quarter", detail: "Consider packaging it as a fixed monthly retainer for the 2 project clients.", impact: "Revenue" },
  { id: "rec_3", agent: "customer", title: "2 new leads waiting on a proposal", detail: "BrightPath Academy and Nova Fitness last heard from you 1–2 days ago.", impact: "Pipeline" },
];

export const sampleConversation: ChatMessage[] = [
  { id: "m1", role: "user", agent: "business", text: "How did we do this month so far, and what should I focus on this week?", time: "10:02" },
  { id: "m2", role: "assistant", agent: "business", text: "Month to date (1–15 March) you've billed ₹4,33,000 against ₹4,65,400 of expenses, mostly because salaries and rent land early in the month. Last month closed at ₹7,81,000 revenue.\n\nThis week I'd focus on:\n1. Collecting ₹2,15,940 that is overdue (Pixel Kart D2C, Sharma Coaching, Bloom Dental).\n2. Sending the BrightPath Academy proposal — they asked on Friday.\n3. Approving Kaveri Organics' Q1 plan to lock in next month's retainer.", time: "10:02" },
  { id: "m3", role: "user", agent: "finance", text: "Draft a polite reminder for Pixel Kart.", time: "10:04" },
  { id: "m4", role: "assistant", agent: "finance", text: "Hi Arjun, hope the new store launch is going well! A gentle reminder that invoice NPS/2025-26/0043 for ₹1,18,000 was due on 14/02/2026. Could you let us know a payment date? Happy to share UPI or bank details again. — Ananya, Nimbus Pixel Studio", time: "10:04" },
];

export const promptSuggestions = [
  "Summarise my GST liability for this quarter",
  "Which clients are at risk of churning?",
  "Compare February with January",
  "Set up reminders for all overdue invoices",
];

export const aiUsage: AIUsage = { plan: "Free plan (sample)", requests_used: 18, requests_limit: 25, period_label: "March 2026" };

export const team: TeamMember[] = [
  { id: "tm_1", name: "Ananya Rao", email: "ananya@nimbuspixel.example", role: "Owner", last_active: "2026-03-15" },
  { id: "tm_2", name: "Farhan Ali", email: "farhan@nimbuspixel.example", role: "Admin", last_active: "2026-03-14" },
  { id: "tm_3", name: "Priya Nair", email: "priya@nimbuspixel.example", role: "Accountant", last_active: "2026-03-12" },
  { id: "tm_4", name: "Dev Patel", email: "dev@nimbuspixel.example", role: "Staff", last_active: "2026-03-15" },
];

export const notifications: Notification[] = [
  { id: "n1", title: "Invoice overdue", detail: "NPS/2025-26/0043 · Pixel Kart D2C", at: "Today" },
  { id: "n2", title: "Payment received", detail: "₹70,800 · Urban Thread Boutique", at: "10/03/2026" },
  { id: "n3", title: "New lead", detail: "Nova Fitness via Instagram", at: "10/03/2026" },
];

export const plans = [
  { key: "free", name: "Free", price: 0, tagline: "Try the AI workforce", features: ["1 user", "25 customers", "10 invoices / month", "25 AI requests / month", "Basic dashboard"] },
  { key: "starter", name: "Starter", price: 299, tagline: "For solo owners & freelancers", features: ["2 users", "500 customers", "Unlimited GST invoices", "300 AI requests / month", "Payment reminders (email)"] },
  { key: "professional", name: "Professional", price: 599, tagline: "For growing teams", popular: true, features: ["5 users", "Unlimited customers", "All 5 AI agents", "1,000 AI requests / month", "Sales analytics & forecasts", "Automations & scheduled reports"] },
  { key: "business", name: "Business", price: 1199, tagline: "For multi-team businesses", features: ["15 users", "Roles & audit log", "3,000 AI requests / month", "Priority support", "WhatsApp automation (when live)", "Advanced reports"] },
] as const;

// ---------- Derived (Phase 4+ server-side; computed here for preview only) ----------
export function financeSummary() {
  const billed = invoices.filter((i) => i.status !== "draft");
  const outstanding = billed.reduce((s, i) => s + (i.total_paise - i.paid_paise), 0);
  const overdue = billed.filter((i) => i.status === "overdue").reduce((s, i) => s + (i.total_paise - i.paid_paise), 0);
  const expMonth = expenses.reduce((s, e) => s + e.amount_paise, 0);
  const cur = monthly[monthly.length - 1];
  const last = monthly[monthly.length - 2];
  const fyRevenue = monthly.reduce((s, m) => s + m.revenue_paise, 0);
  const fyExpenses = monthly.reduce((s, m) => s + m.expenses_paise, 0);
  const outputGst = billed.reduce((s, i) => s + i.cgst_paise + i.sgst_paise + i.igst_paise, 0);
  const inputGst = expenses.reduce((s, e) => s + e.gst_paise, 0);
  return {
    revenue_month_paise: cur.revenue_paise,
    revenue_last_month_paise: last.revenue_paise,
    expenses_month_paise: expMonth,
    profit_month_paise: cur.revenue_paise - expMonth,
    outstanding_paise: outstanding,
    overdue_paise: overdue,
    fy_revenue_paise: fyRevenue,
    fy_expenses_paise: fyExpenses,
    fy_profit_paise: fyRevenue - fyExpenses,
    output_gst_paise: outputGst,
    input_gst_paise: inputGst,
  };
}

export function ageingBuckets() {
  const asOf = new Date(organization.as_of).getTime();
  const buckets = [
    { bucket: "Not due", amount_paise: 0 },
    { bucket: "1–15 days", amount_paise: 0 },
    { bucket: "16–30 days", amount_paise: 0 },
    { bucket: "31–60 days", amount_paise: 0 },
    { bucket: "60+ days", amount_paise: 0 },
  ];
  for (const i of invoices) {
    if (i.status === "draft") continue;
    const due = i.total_paise - i.paid_paise;
    if (due <= 0) continue;
    const days = Math.floor((asOf - new Date(i.due_date).getTime()) / 86400000);
    const idx = days <= 0 ? 0 : days <= 15 ? 1 : days <= 30 ? 2 : days <= 60 ? 3 : 4;
    buckets[idx].amount_paise += due;
  }
  return buckets;
}

export function expensesByCategory() {
  const m = new Map<string, number>();
  for (const e of expenses) m.set(e.category, (m.get(e.category) ?? 0) + e.amount_paise);
  return [...m.entries()].map(([category, amount_paise]) => ({ category, amount_paise })).sort((a, b) => b.amount_paise - a.amount_paise);
}

export function topClients() {
  return [...customers]
    .filter((x) => x.lifetime_value_paise > 0)
    .sort((a, b) => b.lifetime_value_paise - a.lifetime_value_paise)
    .slice(0, 5);
}

// ---------- The single data layer ----------
export const demoApi = {
  organization: () => organization,
  customers: () => customers,
  invoices: () => invoices,
  expenses: () => expenses,
  followUps: () => followUps,
  monthly: () => monthly,
  automations: () => automations,
  automationRuns: () => automationRuns,
  team: () => team,
};

/** Read through TanStack Query so Phase 2+ can swap `getter` for `apiGet` without touching screens. */
export function useDemo<T>(key: string, getter: () => T): T {
  const q = useQuery({ queryKey: ["demo", key], queryFn: async () => getter(), initialData: getter, staleTime: Infinity });
  return q.data ?? getter();
}
