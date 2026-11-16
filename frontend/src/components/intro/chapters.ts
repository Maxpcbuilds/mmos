// The landing-page tour film ("Market Street"): its chapters and their words. Shared by the React player
// (chapter list, progress bar) and the 3D engine (captions, camera, timing), so the two never disagree.
// No three.js here: the landing page imports this file, the engine loads only when someone presses play.

export type FilmShop = {
  name: string;
  sub: string;
  /** -1 = left side of the street (as the camera travels), 1 = right. */
  side: -1 | 1;
  z: number;
};

export type FilmChapter = {
  id: string;
  at: number;
  len: number;
  label: string;
  eyebrow?: string;
  title: string;
  sub: string;
  facts: string[];
  /** Which AI agent flies down from the hub to help in this chapter. */
  agent?: "business" | "finance" | "customer" | "sales" | "automation";
  shop?: FilmShop;
};

export type FilmPlan = { key: string; name: string; price: number; trialDays: number; tagline: string; popular: boolean };

export type FilmOptions = {
  /** Show WhatsApp in the reminders chapter only when the server can really send it. */
  whatsapp: boolean;
  trialDays: number;
  plans: FilmPlan[];
};

export const DEFAULT_PLANS: FilmPlan[] = [
  { key: "free", name: "Free", price: 0, trialDays: 0, tagline: "Run the basics, free forever", popular: false },
  { key: "starter", name: "Starter", price: 299, trialDays: 14, tagline: "For solo owners & freelancers", popular: false },
  { key: "professional", name: "Professional", price: 599, trialDays: 0, tagline: "For growing teams", popular: true },
  { key: "business", name: "Business", price: 1199, trialDays: 0, tagline: "For multi-team businesses", popular: false },
];

export const FILM_LENGTH = 168;
/**
 * The timeline above is in film seconds; the film plays 1.2x faster than that (the founder asked for it a
 * little quicker, 2026-11-16), so 2:48 of timeline takes 2:20. Everything a viewer reads uses real seconds.
 */
export const FILM_SPEED = 1.2;
/** Film seconds → the clock a viewer sees (real seconds). */
export const filmClock = (filmSeconds: number) => formatClock(filmSeconds / FILM_SPEED);
/** Fired by "Watch the tour" links elsewhere on the landing page; the player scrolls into view and starts. */
export const PLAY_TOUR_EVENT = "maximumos:play-tour";
/** The end card (logo and "Start free") starts here; the player shows its real buttons from this point. */
export const FILM_END_CARD = 160.6;

export function filmChapters({ whatsapp, trialDays, plans }: Pick<FilmOptions, "whatsapp" | "trialDays" | "plans">): FilmChapter[] {
  const trialName = plans.find((p) => p.trialDays > 0)?.name ?? "Starter";
  return [
    {
      id: "opening", at: 0, len: 15, label: "Opening",
      title: "Every small business runs on a hundred small jobs.",
      sub: "A market street at dusk. Then one place lights up every shop on it.",
      facts: [],
    },
    {
      id: "agents", at: 15, len: 12, label: "Five AI agents",
      eyebrow: "Your AI workforce", title: "Five AI specialists. One business brain.",
      sub: "The Business Manager understands your whole business and hands each job to the right specialist.",
      facts: ["AI Business Manager on every plan", "Finance and Customer Managers from Starter", "Sales Analyst from Professional"],
    },
    {
      id: "leads", at: 27, len: 13, label: "Customers & leads", agent: "customer",
      shop: { name: "Nova Fitness", sub: "Gym and yoga", side: -1, z: 14 },
      eyebrow: "Nova Fitness · Customers & leads", title: "Never miss a lead.",
      sub: "Every enquiry gets a source, a type and a follow-up date, so nobody is forgotten.",
      facts: ["Calls, emails, meetings and notes in one history", "Follow-ups due today show up in your bell", "Leads, active accounts and one-time clients, kept apart"],
    },
    {
      id: "invoices", at: 40, len: 13, label: "GST invoices", agent: "finance",
      shop: { name: "Nimbus Pixel Studio", sub: "Design and websites", side: 1, z: 8 },
      eyebrow: "Nimbus Pixel Studio · GST invoices", title: "GST invoices in seconds.",
      sub: "CGST and SGST inside your state, IGST across states. Worked out for you.",
      facts: ["HSN and SAC codes, with round-off", "Numbered per financial year: INV/2026-27/0042", "Every invoice carries its own payment link"],
    },
    {
      id: "paid", at: 53, len: 13, label: "Getting paid", agent: "finance",
      shop: { name: "Kaveri Organics", sub: "Organic groceries", side: -1, z: 2 },
      eyebrow: "Kaveri Organics · Getting paid", title: "Get paid on UPI.",
      sub: "Every invoice has a payment page with a UPI QR code, bank details and an “I've paid” button.",
      facts: ["You confirm the payment, then it's marked paid", "Part payments and balances tracked for you", "A thank-you email goes out by itself"],
    },
    {
      id: "reminders", at: 66, len: 14, label: "Automatic reminders", agent: "automation",
      shop: { name: "Sharma Coaching Classes", sub: "Classes 6 to 12", side: 1, z: -4 },
      eyebrow: "Sharma Coaching Classes · Reminders", title: "Fee reminders that send themselves.",
      sub: whatsapp
        ? "Every morning at 9:00, by email and on WhatsApp from your own number."
        : "Every morning at 9:00 by email, friendly at first and firmer later.",
      facts: ["3 days early, then 1, 7, 15 and 30 days late", "Pick your own reminder dates for any invoice", "They stop the moment the invoice is paid"],
    },
    {
      id: "cash", at: 80, len: 12, label: "Cash & expenses", agent: "finance",
      shop: { name: "Lakshmi Hardware", sub: "Paints · Tools · Electricals", side: -1, z: -10 },
      eyebrow: "Lakshmi Hardware · Cash & expenses", title: "Know your cash position.",
      sub: "See who owes you, for how long, and what's left after expenses.",
      facts: ["Dues by age: 1–30, 31–60, 61–90 and over 90 days", "Expenses by category, with the GST you paid", "A simple profit & loss for April to March"],
    },
    {
      id: "sales", at: 92, len: 12, label: "Sales insights", agent: "sales",
      shop: { name: "Urban Thread Boutique", sub: "Sarees · Kurtis · Tailoring", side: 1, z: -16 },
      eyebrow: "Urban Thread Boutique · Sales insights", title: "Know what's selling.",
      sub: "Monthly trends, a sales forecast and the regular customers who have gone quiet.",
      facts: ["Compare this month with the last", "Top customers and top services", "Where your new customers come from"],
    },
    {
      id: "ask", at: 104, len: 13, label: "Ask the AI", agent: "business",
      shop: { name: "Pixel Kart D2C", sub: "Online store · Dispatch", side: -1, z: -22 },
      eyebrow: "Pixel Kart D2C · AI assistant", title: "Ask your business anything.",
      sub: "Plain-language answers from your own records, in seconds.",
      facts: ["Totals are calculated, never guessed by the AI", "Drafts reminders and checks every figure", "Only the data a question needs is sent to the AI"],
    },
    {
      id: "reports", at: 117, len: 12, label: "Reports & summaries", agent: "automation",
      shop: { name: "City Medicals", sub: "Open till 10 PM", side: 1, z: -28 },
      eyebrow: "City Medicals · Reports", title: "Reports ready for your CA.",
      sub: "Profit & loss, GST summary, dues, sales and customers. Download for Excel or print to PDF.",
      facts: ["Month, quarter, financial year or your own dates", "A weekly business summary every Monday at 9:00", "Alerts in your bell when an invoice goes overdue"],
    },
    {
      id: "team", at: 129, len: 12, label: "Team & security", agent: "business",
      shop: { name: "Speed Mobile Service", sub: "Repairs · Recharge", side: -1, z: -34 },
      eyebrow: "Speed Mobile Service · Team & security", title: "Bring your team. Keep control.",
      sub: "Give each person only what they need, and keep your business data to yourself.",
      facts: ["Owner, Admin, Staff and Accountant roles", "Two-step sign-in and a recent activity log", "Download all your data whenever you like"],
    },
    {
      id: "phone", at: 141, len: 11, label: "Phone & languages", agent: "business",
      shop: { name: "Murugan Tea Stall", sub: "Tea · Coffee · Snacks", side: 1, z: -40 },
      eyebrow: "Murugan Tea Stall · On your phone", title: "Run your business from your pocket.",
      sub: "Every screen works on a phone first, in English, தமிழ், മലയാളം or हिन्दी.",
      facts: ["₹ with lakh and crore grouping", "DD/MM/YYYY dates and April–March years", "The AI replies in your language too"],
    },
    {
      id: "plans", at: 152, len: FILM_LENGTH - 152, label: "Plans",
      eyebrow: "Pricing", title: "Free to start. Fair prices in rupees.",
      sub: `Every business starts with ${trialDays} days of ${trialName} free, then Free for ₹0. No card needed.`,
      facts: [],
    },
  ];
}

export function chapterAt(chapters: FilmChapter[], t: number): number {
  let index = 0;
  for (let i = 0; i < chapters.length; i++) if (t >= chapters[i].at - 1e-6) index = i;
  return index;
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds + 1e-6));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
