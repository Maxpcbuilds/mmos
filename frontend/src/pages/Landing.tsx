import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight, BellRing, Calculator, Check, ChevronDown, Globe, IndianRupee, KeyRound, LayoutGrid, Lock, Menu, Play, Receipt,
  ShieldCheck, Smartphone, X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { BrandMark, Logo } from "@/components/common";
import { agentGlyph, agents } from "@/lib/agents";
import { PlanComparison } from "@/components/billing/Plans";
import { usePlans } from "@/lib/billing";
import type { Catalog, PlanOut } from "@/lib/billing";
import { prefetchPages } from "@/lib/pages";
import { cn } from "@/lib/utils";
import { EnglishOnly } from "@/lib/i18n";
import { IntroFilm } from "@/components/intro/IntroFilm";
import { FILM_LENGTH, PLAY_TOUR_EVENT, filmClock } from "@/components/intro/chapters";

// The Lime Night landing page (approved canvas, 22 Nov 2026): near-black, one lime accent, Geist titles.
// CSS only, so the first page needs no animation library; the moving light is in index.css (.lx-moving).
// Every figure in the dashboard picture and the examples belongs to a fictional shop, and says so.

const WRAP = "mx-auto w-full max-w-[1280px] px-4 sm:px-10";
const CARD = "rounded-[18px] border border-white/[0.07] bg-surface";

const navLinks = [
  { href: "#features", label: "Features", id: "features" },
  { href: "#agents", label: "AI workforce", id: "agents" },
  { href: "#pricing", label: "Pricing", id: "pricing" },
  { href: "#faq", label: "FAQ", id: "faq" },
];

const features: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: Receipt, title: "GST-ready invoicing", text: "GSTIN, HSN/SAC, CGST/SGST or IGST split and round-off, numbered per financial year." },
  { icon: IndianRupee, title: "Know your cash position", text: "Outstanding dues, ageing and a simple profit and loss, without spreadsheets." },
  { icon: BellRing, title: "Reminders on autopilot", text: "Payment nudges, follow-ups and weekly reports that run while you work." },
  { icon: Smartphone, title: "Built for your phone", text: "Every screen works on mobile first. Check dues from the shop counter." },
  { icon: ShieldCheck, title: "Your data stays yours", text: "Strict per-business isolation, encrypted secrets and audit logs by design." },
  { icon: Globe, title: "Indian by default", text: "₹ with lakh and crore grouping, DD/MM/YYYY dates, April to March years, and English, Tamil, Malayalam or Hindi." },
];

const security: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: LayoutGrid, title: "Separate for every business", text: "One business can never see another's data. Every change is kept in an audit log." },
  { icon: Lock, title: "Secrets stay locked", text: "Keys are encrypted and stay on our servers. Passwords are checked against known leaks." },
  { icon: KeyRound, title: "Passkeys and device alerts", text: "Log in with your fingerprint or face, and get an email when a new device signs in." },
  { icon: Calculator, title: "AI never does your sums", text: "Totals and taxes come from regular, checkable code. AI only explains them." },
];

// An example month for a fictional shop, in rupees; the bars are drawn to scale against the largest.
const spending = [
  { label: "Stock purchase", amount: 33_800 },
  { label: "Staff salaries", amount: 15_000 },
  { label: "Shop rent", amount: 8_000 },
  { label: "Electricity", amount: 4_210 },
];

const faqs = [
  { q: "Is it working software or a demo?", a: "It's working software. Accounts, customers, GST invoices, payment pages, reminder emails, reports and the AI assistant all run on your own data. The screens on this page show a fictional sample shop." },
  { q: "Do I need accounting knowledge?", a: "No. MAXIMUMOS is designed for owners, not accountants. The AI Finance Manager explains numbers in plain language, while totals and taxes are always calculated by regular, auditable server code." },
  { q: "Which businesses is it for?", a: "Small retail shops, coaching centres, freelancers, digital agencies and service companies first. Restaurants, clinics and manufacturers are planned for later." },
  { q: "How will payments work?", a: "Paid plans are billed monthly through Razorpay autopay (UPI Autopay, cards or e-mandate). Every business starts with a 14-day free trial of Starter, and no card is needed. If you don't choose a paid plan, you move to the Free plan and nothing is charged." },
  { q: "Will my business data be shared with AI providers?", a: "Only the minimum context needed for a request is sent, API keys stay on our servers, and usage is tracked against your plan limit." },
];

const rupees = (value: number) => `₹${value.toLocaleString("en-IN")}`;

function SectionHead({ eyebrow, title, children }: { eyebrow: string; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex max-w-[760px] flex-col gap-3.5">
      <p className="lx-eyebrow">{eyebrow}</p>
      <h2 className="lx-h2 text-neutral-900">{title}</h2>
      {children && <p className="text-[19px] leading-relaxed text-neutral-600">{children}</p>}
    </div>
  );
}

/** The five lines of moving light behind the hero (still when the visitor asks for less motion). */
function Streaks({ lines }: { lines: { top: string; len: string; line: number; glow: number; speed: string; delay: string; still: string }[] }) {
  return (
    <>
      {lines.map((l) => (
        <div key={l.top} aria-hidden="true" className="lx-streak" style={{ top: l.top, ["--line" as string]: l.line, ["--len" as string]: l.len, ["--glow" as string]: l.glow, ["--speed" as string]: l.speed, ["--delay" as string]: l.delay, ["--still" as string]: l.still }}>
          <span />
        </div>
      ))}
    </>
  );
}

const heroStreaks = [
  { top: "300px", len: "28%", line: 0.05, glow: 1, speed: "8s", delay: "0s", still: "150%" },
  { top: "420px", len: "22%", line: 0.04, glow: 0.8, speed: "11s", delay: "-3s", still: "60%" },
  { top: "540px", len: "18%", line: 0.03, glow: 0.6, speed: "14s", delay: "-6s", still: "210%" },
];

function LandingHeader() {
  const [open, setOpen] = useState(false);
  return (
    <header className="relative">
      <div className={cn(WRAP, "flex items-center gap-x-8 gap-y-4 py-[22px]")}>
        <Logo />
        <nav aria-label="Sections" className="hidden items-center gap-x-[26px] text-[15px] font-medium md:flex">
          {navLinks.map((link) => <a key={link.id} href={link.href} data-testid={`nav-landing-${link.id}`} className="lx-link">{link.label}</a>)}
        </nav>
        <div className="ml-auto hidden items-center gap-2.5 md:flex">
          <Link to="/login" data-testid="nav-landing-login" className="lx-link px-2.5 text-[15px] font-semibold !text-neutral-900">Log in</Link>
          <Link to="/register" data-testid="nav-landing-get-started" className="lx-btn lx-btn-lime inline-flex h-11 items-center rounded-xl px-[18px] text-[15px] font-bold">Get Started</Link>
        </div>
        <button type="button" className="ml-auto grid size-11 place-items-center rounded-xl border border-white/[0.12] text-neutral-900 md:hidden" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="landing-mobile-menu" data-testid="landing-mobile-menu-button" aria-label="Menu">
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>
      {open && (
        <div id="landing-mobile-menu" className={cn(WRAP, "pb-4 md:hidden")} data-testid="landing-mobile-menu">
          <div className="flex flex-col gap-1 rounded-2xl border border-white/[0.08] bg-surface p-3">
            {navLinks.map((link) => <a key={link.id} href={link.href} onClick={() => setOpen(false)} className="lx-link rounded-lg px-3 py-3 text-base">{link.label}</a>)}
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Link to="/login" className="lx-btn lx-btn-line flex h-12 items-center justify-center rounded-xl text-[15px] font-semibold">Log in</Link>
              <Link to="/register" className="lx-btn lx-btn-lime flex h-12 items-center justify-center rounded-xl text-[15px] font-bold">Get Started</Link>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

/** A picture of the app's Home for a fictional shop, so visitors see the product before they sign up. */
function DashboardPicture({ whatsapp }: { whatsapp: boolean }) {
  const now = new Date();
  const day = now.toLocaleDateString("en-IN", { weekday: "long" }).toUpperCase();
  const date = now.toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric" });
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1).toLocaleDateString("en-IN", { month: "long" });
  const hour = now.getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const tiles = [
    { label: "Sales this month", value: "₹1,84,250", note: `↑ 12% vs ${lastMonth}`, tone: "text-brand-500", featured: true },
    { label: "Customers owe you", value: "₹54,767", note: "₹21,017 overdue", tone: "text-bad", featured: false },
    { label: "Profit", value: "₹1,21,850", note: `↑ 15% vs ${lastMonth}`, tone: "text-brand-500", featured: false },
  ];
  return (
    <div className={cn(WRAP, "relative pb-[110px]")}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-[10%] bottom-[20%] top-[8%] bg-[radial-gradient(closest-side,rgb(198_255_53/0.22),rgb(198_255_53/0))]" />
      <figure className="relative m-0 rounded-3xl border border-brand-500/[0.22] bg-[linear-gradient(180deg,rgb(198_255_53/0.08),rgb(198_255_53/0.01))] p-2.5 shadow-[0_40px_120px_-40px_rgb(198_255_53/0.35)]" data-testid="hero-dashboard-picture">
        <div className="flex overflow-hidden rounded-2xl border border-white/[0.06] bg-canvas">
          <div aria-hidden="true" className="hidden w-[190px] shrink-0 flex-col gap-1.5 border-r border-white/[0.06] bg-[#070A07] px-3 py-[18px] sm:flex">
            <span className="flex items-center gap-2 px-2 pb-3">
              <BrandMark className="size-[22px]" />
              <span className="font-display text-[13px] font-semibold tracking-[0.14em] text-neutral-900">MAXIMUM<span className="text-brand-500">OS</span></span>
            </span>
            <span className="flex items-center justify-between rounded-[9px] bg-lagoon px-2.5 py-[9px] text-sm font-semibold text-neutral-900">Home<span className="nav-dot size-1.5 rounded-full" /></span>
            {["AI Assistant", "Customers", "Finance", "Reports", "Settings"].map((item) => <span key={item} className="px-2.5 py-[9px] text-sm text-neutral-600">{item}</span>)}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-6">
            <div>
              <p className="font-mono text-[13px] tracking-[0.1em] text-neutral-600">HOME · {day} {date}</p>
              <p className="mt-1 font-display text-[28px] font-semibold tracking-[-0.03em] text-neutral-900">{greeting}, Priya</p>
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
              {tiles.map((tile) => (
                <div key={tile.label} className={cn("flex flex-col gap-1 rounded-[14px] border p-4", tile.featured ? "border-brand-500/[0.26] bg-[radial-gradient(120%_110%_at_0%_0%,rgb(198_255_53/0.13),rgb(198_255_53/0)_55%),var(--color-surface)]" : "border-white/[0.07] bg-surface")}>
                  <span className="text-[13px] text-neutral-600">{tile.label}</span>
                  <span className="font-display text-2xl font-semibold tabular-nums text-neutral-900">{tile.value}</span>
                  <span className={cn("text-[13px] font-semibold", tile.tone)}>{tile.note}</span>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-3">
              <div className="min-w-0 flex-[3_1_340px] rounded-[14px] border border-white/[0.07] bg-surface p-4">
                <p className="mb-2 text-sm font-semibold text-neutral-900">Sales · last 6 months</p>
                <svg viewBox="0 0 640 200" aria-hidden="true" className="block h-auto w-full">
                  <defs><linearGradient id="landing-sales-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#C6FF35" stopOpacity="0.28" /><stop offset="1" stopColor="#C6FF35" stopOpacity="0" /></linearGradient></defs>
                  <g stroke="rgba(255,255,255,0.06)" fill="none"><path d="M0 40H640" /><path d="M0 90H640" /><path d="M0 140H640" /></g>
                  <path d="M0 190H640" stroke="rgba(255,255,255,0.14)" fill="none" />
                  <path d="M10 104 L132 96 L254 84 L376 87 L498 64 L620 46 L620 190 L10 190 Z" fill="url(#landing-sales-fill)" />
                  <path d="M10 104 L132 96 L254 84 L376 87 L498 64 L620 46" fill="none" stroke="#C6FF35" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                  <circle cx="620" cy="46" r="14" fill="#C6FF35" fillOpacity="0.16" />
                  <circle cx="620" cy="46" r="6" fill="#C6FF35" stroke="#0C110D" strokeWidth="2" />
                </svg>
              </div>
              <div className="ai-panel flex min-w-0 flex-[2_1_240px] flex-col gap-2.5 rounded-[14px] border p-4">
                <span className="flex items-center gap-2.5"><span aria-hidden="true" className="ai-orb size-[30px] rounded-full" /><span className="text-sm font-semibold text-neutral-900">Business Manager</span></span>
                <span className="text-[15px] text-neutral-900">Ravi Stores' ₹12,517 is 18 days late. {whatsapp ? "A WhatsApp reminder is ready to send." : "A reminder email is ready to send."}</span>
                <span className="self-start rounded-[10px] bg-brand-500 px-3 py-1.5 text-[13px] font-bold text-on-fill">Send reminder</span>
              </div>
            </div>
          </div>
        </div>
        <figcaption className="mt-3 text-center text-sm text-neutral-500">Sample screens with a fictional shop. Your own figures appear after you sign up.</figcaption>
      </figure>
    </div>
  );
}

function HeroSection({ whatsapp }: { whatsapp: boolean }) {
  const proofPoints = [["AI agents", "5"], ["To start", "₹0"], ["Invoices", "GST-ready"], ["Languages", "4"]];
  return (
    <section className="lx-moving relative overflow-hidden">
      <div aria-hidden="true" className="lx-hero-light" />
      <div aria-hidden="true" className="lx-hero-grid" />
      <Streaks lines={heroStreaks} />
      <LandingHeader />
      <div className={cn(WRAP, "relative flex flex-col gap-7 pb-16 pt-12 sm:pt-[72px]")}>
        <div className="flex flex-wrap gap-2">
          <span className="inline-flex items-center gap-2 rounded-full border border-brand-500/35 bg-brand-500/[0.08] px-3 py-[5px] text-sm font-semibold text-brand-500">
            <span aria-hidden="true" className="nav-dot size-1.5 rounded-full" />Made for Indian small businesses
          </span>
          <span className="inline-flex items-center rounded-full border border-white/[0.12] px-3 py-[5px] text-sm text-neutral-600" data-testid="hero-early-access-badge">Early access · Customers and accounts live</span>
        </div>
        <h1 className="lx-h1 max-w-[1000px] text-neutral-900" data-testid="hero-title">
          Your Business.<br />
          <span className="lx-lime-glow text-brand-500">Your AI Workforce.</span>
        </h1>
        <p className="max-w-[600px] text-[19px] leading-normal text-neutral-600 sm:text-[21px]">One intelligent platform to manage your business, automate operations and make smarter decisions.</p>
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/register" data-testid="hero-cta-get-started" className="lx-btn lx-btn-lime inline-flex h-14 items-center gap-2.5 rounded-[14px] px-[26px] text-[17px] font-bold shadow-[0_18px_44px_-16px_rgb(198_255_53/0.7)]">
            Get Started <ArrowRight className="size-[19px]" strokeWidth={2.2} />
          </Link>
          <a href="#features" data-testid="hero-cta-explore" className="lx-btn lx-btn-line inline-flex h-14 items-center rounded-[14px] px-6 text-[17px] font-semibold">Explore Platform</a>
          <a href="#about" onClick={() => window.dispatchEvent(new Event(PLAY_TOUR_EVENT))} data-testid="hero-cta-tour" className="lx-link inline-flex h-14 items-center gap-2.5 px-2 text-[15px] font-medium">
            <span className="grid size-8 place-items-center rounded-full border border-brand-500/40 text-brand-500"><Play className="size-3 fill-current" /></span>
            About MAXIMUMOS <span className="tabular-nums text-neutral-500">{filmClock(FILM_LENGTH)}</span>
          </a>
        </div>
        <dl className="mt-3 grid max-w-[760px] grid-cols-2 gap-5 border-t border-white/[0.08] pt-6 sm:grid-cols-4">
          {proofPoints.map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-neutral-500">{label}</dt>
              <dd className="mt-0.5 font-display text-[30px] font-semibold tabular-nums text-neutral-900">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <DashboardPicture whatsapp={whatsapp} />
    </section>
  );
}

function FeaturesSection() {
  return (
    <section id="features" className={cn(WRAP, "flex scroll-mt-4 flex-col gap-10 border-t border-white/[0.06] py-[100px]")}>
      <SectionHead eyebrow="PLATFORM" title="Simple for beginners. Powerful as you grow.">
        Invoices, customers, sales and reminders in one calm place, made for how Indian businesses already work.
      </SectionHead>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-4">
        {features.map((f) => (
          <article key={f.title} className={cn(CARD, "lx-card flex flex-col gap-3 p-7")} data-testid={`feature-card-${f.title.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
            <span className="grid size-[46px] place-items-center rounded-[13px] bg-brand-500/10 text-brand-500"><f.icon className="size-[22px]" strokeWidth={1.8} /></span>
            <h3 className="mt-1.5 text-[21px] font-semibold text-neutral-900">{f.title}</h3>
            <p className="text-base text-neutral-600">{f.text}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function AgentsSection() {
  const [lead, ...rest] = agents;
  const LeadIcon = agentGlyph[lead.key];
  return (
    <section id="agents" className="relative scroll-mt-4 overflow-hidden border-t border-white/[0.06]">
      <div aria-hidden="true" className="pointer-events-none absolute -left-[10%] top-[10%] h-[80%] w-[60%] bg-[radial-gradient(closest-side,rgb(198_255_53/0.1),rgb(198_255_53/0))]" />
      <div className={cn(WRAP, "relative flex flex-col gap-10 py-[100px]")}>
        <SectionHead eyebrow="AI WORKFORCE" title={<>Five specialists.<br />One business brain.</>}>
          Each agent explains your own numbers in plain language. Totals and taxes are always worked out by the app, never guessed by AI.
        </SectionHead>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <article className="lx-card flex flex-col gap-4 rounded-[20px] border border-brand-500/[0.28] bg-[radial-gradient(120%_80%_at_0%_0%,rgb(198_255_53/0.14),rgb(198_255_53/0)_60%),#0B100C] p-[30px] shadow-[0_30px_80px_-40px_rgb(198_255_53/0.45)] md:row-span-2" data-testid={`landing-agent-card-${lead.key}`}>
            <span aria-hidden="true" className="ai-orb grid size-16 place-items-center rounded-full !shadow-[0_0_40px_rgb(198_255_53/0.45)]"><LeadIcon className="size-7" strokeWidth={2} /></span>
            <h3 className="text-[28px] font-semibold tracking-[-0.02em] text-neutral-900">AI {lead.name}</h3>
            <p className="text-[17px] text-neutral-600">{lead.role}</p>
            <div className="flex flex-wrap gap-2">{lead.skills.map((s) => <span key={s} className="rounded-full border border-brand-500/25 px-3 py-1 text-sm text-brand-500">{s}</span>)}</div>
            <div className="mt-auto flex flex-col gap-2.5 rounded-[14px] border border-white/[0.08] bg-[#070A07] p-4">
              <span className="max-w-[85%] self-end rounded-[14px_14px_4px_14px] bg-white/[0.06] px-3.5 py-2.5 text-[15px] text-neutral-900">What should I focus on this week?</span>
              <span className="max-w-[92%] rounded-[14px_14px_14px_4px] border border-brand-500/[0.18] bg-brand-500/[0.06] px-3.5 py-2.5 text-[15px] text-neutral-900">Collect the two overdue invoices first. They add up to ₹21,017. Then follow up with Arun Kumar about his balance.</span>
              <span className="text-[13px] text-neutral-500">Sample conversation</span>
            </div>
          </article>
          {rest.map((a) => {
            const Icon = agentGlyph[a.key];
            return (
              <article key={a.key} className="lx-card flex flex-col gap-2.5 rounded-[20px] border border-white/[0.07] bg-surface p-[26px]" data-testid={`landing-agent-card-${a.key}`}>
                <span className="grid size-11 place-items-center rounded-xl bg-brand-500/10 text-brand-500"><Icon className="size-[21px]" strokeWidth={1.8} /></span>
                <h3 className="mt-1 text-xl font-semibold text-neutral-900">AI {a.name}</h3>
                <p className="text-base text-neutral-600">{a.role}</p>
                <p className="text-sm text-neutral-500">{a.skills.join(" · ")}</p>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function AnalyticsSection() {
  const largest = Math.max(...spending.map((s) => s.amount));
  const total = spending.reduce((sum, s) => sum + s.amount, 0);
  const stockShare = Math.round((spending[0].amount / total) * 100);
  return (
    <section className={cn(WRAP, "flex flex-wrap items-center gap-12 border-t border-white/[0.06] py-[100px]")}>
      <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-4">
        <p className="lx-eyebrow">ANALYTICS</p>
        <h2 className="lx-h2 text-neutral-900">See the whole month at a glance.</h2>
        <ul className="mt-2 flex flex-col gap-3.5 text-lg text-neutral-600">
          {["Sales, expenses and profit for any month or financial year.", "Who owes you money, and for how long.", "Profit and loss and GST summaries, ready for your accountant."].map((line) => (
            <li key={line} className="flex gap-3"><Check aria-hidden="true" className="mt-[3px] size-[22px] shrink-0 text-brand-500" strokeWidth={2} />{line}</li>
          ))}
        </ul>
      </div>
      <div className="flex min-w-0 flex-[1.2_1_440px] flex-col gap-3.5 rounded-[20px] border border-white/[0.08] bg-surface p-[26px]" data-testid="landing-spending-example">
        <div className="flex items-center justify-between gap-3">
          <span className="font-display text-[19px] font-semibold text-neutral-900">Where the money goes</span>
          <span className="rounded-full border border-white/[0.14] px-2.5 py-[3px] font-mono text-[13px] tracking-[0.08em] text-neutral-600">EXAMPLE</span>
        </div>
        {spending.map((s) => (
          <div key={s.label} className="flex flex-col gap-1.5">
            <div className="flex justify-between text-[15px]"><span className="text-neutral-600">{s.label}</span><span className="font-semibold tabular-nums text-neutral-900">{rupees(s.amount)}</span></div>
            <div className="h-2.5 rounded-full bg-white/[0.05]"><div className="h-full rounded-full bg-[#A8E62A]" style={{ width: `${((s.amount / largest) * 100).toFixed(1)}%` }} /></div>
          </div>
        ))}
        <p className="mt-1 text-[15px] text-neutral-600"><span className="font-semibold text-brand-500">Finance Manager:</span> Stock purchases are {stockShare}% of this month's expenses.</p>
      </div>
    </section>
  );
}

function AutomationSection({ whatsapp }: { whatsapp: boolean }) {
  const steps = [
    { title: "An invoice falls due", text: "MAXIMUMOS notices on the dates you choose, before and after the due date." },
    { title: "A reminder goes out", text: whatsapp ? "On WhatsApp from your shop's own number, or by email, with a link to pay." : "By email, with a link to a page where your customer can pay." },
    { title: "Your customer pays by UPI", text: "They tap “I've paid”. You check your bank and confirm it in one tap." },
  ];
  return (
    <section className="relative overflow-hidden border-t border-white/[0.06]">
      <div aria-hidden="true" className="pointer-events-none absolute -right-[10%] top-0 h-full w-[60%] bg-[radial-gradient(closest-side,rgb(198_255_53/0.09),rgb(198_255_53/0))]" />
      <div className={cn(WRAP, "relative flex flex-col gap-10 py-[100px]")}>
        <SectionHead eyebrow="AUTOMATION" title="Get paid without chasing.">
          Set a due date once. MAXIMUMOS handles the reminders, and you only confirm the money that arrives.
        </SectionHead>
        <ol className="grid grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-4">
          {steps.map((step, i) => (
            <li key={step.title} className={cn("flex flex-col gap-3 rounded-[18px] border p-7", i === steps.length - 1 ? "border-brand-500/[0.26] bg-[radial-gradient(120%_110%_at_100%_0%,rgb(198_255_53/0.12),rgb(198_255_53/0)_60%),var(--color-surface)]" : "border-white/[0.07] bg-surface")}>
              <span className="font-mono text-sm text-brand-500">STEP {i + 1}</span>
              <h3 className="text-[22px] font-semibold text-neutral-900">{step.title}</h3>
              <p className="text-base text-neutral-600">{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function SecuritySection() {
  return (
    <section className={cn(WRAP, "flex flex-col gap-10 border-t border-white/[0.06] py-[100px]")}>
      <SectionHead eyebrow="SECURITY" title="Your data stays yours." />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-4">
        {security.map((item) => (
          <div key={item.title} className={cn(CARD, "flex flex-col gap-2.5 p-[26px]")}>
            <item.icon aria-hidden="true" className="size-6 text-brand-500" strokeWidth={1.8} />
            <h3 className="mt-1 text-[19px] font-semibold text-neutral-900">{item.title}</h3>
            <p className="text-base text-neutral-600">{item.text}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/** What each plan's card lists: customers, WhatsApp reminders (when they're on offer), and the trial. */
function planLines(plan: PlanOut, catalog: Catalog): string[] {
  const lines = [plan.limits.customers == null ? "Unlimited customers" : `Up to ${plan.limits.customers.toLocaleString("en-IN")} customers`];
  if (catalog.whatsapp_available && plan.limits.whatsapp_per_month) lines.push(`${plan.limits.whatsapp_per_month.toLocaleString("en-IN")} WhatsApp reminders a month`);
  if (plan.trial_days) lines.push(`${plan.trial_days} days free to try`);
  if (plan.price_inr === 0) lines.push("Nothing to cancel");
  return lines;
}

function PricingSection() {
  const { data: catalog, isError } = usePlans();
  const trialName = catalog?.plans.find((p) => p.key === catalog.trial_plan)?.name ?? "Starter";
  return (
    <section id="pricing" className={cn(WRAP, "flex scroll-mt-4 flex-col gap-10 border-t border-white/[0.06] py-[100px]")}>
      <SectionHead eyebrow="PRICING" title="Fair prices in rupees.">
        Every business starts with a {catalog?.trial_days ?? 14}-day free trial of {trialName}. No card needed. If you don't choose a plan, you move to Free and nothing is charged.
      </SectionHead>
      {!catalog ? (
        <p className="text-base text-neutral-500" data-testid="pricing-loading">{isError ? "Plans couldn't load. Please refresh the page." : "Loading plans…"}</p>
      ) : (
        <div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(250px,100%),1fr))] items-stretch gap-4">
            {catalog.plans.map((p) => (
              <article
                key={p.key}
                data-testid={`pricing-card-${p.key}`}
                className={cn("relative flex flex-col gap-4 rounded-[20px] border p-7", p.popular ? "border-brand-500/45 bg-[radial-gradient(120%_80%_at_50%_0%,rgb(198_255_53/0.14),rgb(198_255_53/0)_60%),var(--color-surface)] shadow-[0_30px_80px_-40px_rgb(198_255_53/0.55)]" : "border-white/[0.08] bg-surface")}
              >
                {p.popular && <span className="absolute -top-[13px] left-7 rounded-full bg-brand-500 px-3 py-[3px] text-[13px] font-bold text-on-fill">Most popular</span>}
                <div>
                  <h3 className="text-xl font-semibold text-neutral-900">{p.name}</h3>
                  <p className="mt-1 text-[15px] text-neutral-500">{p.tagline}</p>
                </div>
                <p className="font-display text-[44px] font-semibold tracking-[-0.03em] tabular-nums text-neutral-900" data-testid={`pricing-price-${p.key}`}>
                  {rupees(p.price_inr)}{p.price_inr > 0 && <span className="font-sans text-base font-normal tracking-normal text-neutral-500"> / month</span>}
                </p>
                <ul className="flex flex-col gap-2 text-[15px] text-neutral-600">{planLines(p, catalog).map((line) => <li key={line}>{line}</li>)}</ul>
                <Link
                  to={`/register?plan=${p.key}`}
                  data-testid={`pricing-cta-${p.key}`}
                  className={cn("lx-btn mt-auto flex h-12 items-center justify-center rounded-xl text-[15px]", p.popular ? "lx-btn-lime font-bold" : "lx-btn-line font-semibold")}
                >
                  {p.price_inr === 0 ? "Start free" : p.trial_days ? "Start free trial" : `Choose ${p.name}`}
                </Link>
              </article>
            ))}
          </div>
          <PlanComparison catalog={catalog} />
        </div>
      )}
      <p className="-mt-4 flex items-center gap-2 text-sm text-neutral-500"><Lock className="size-4 shrink-0" /> {catalog && catalog.gst_rate_pct > 0 ? `Prices exclude ${catalog.gst_rate_pct}% GST.` : "No hidden charges: the price you see is what you pay."} Paid plans renew monthly by autopay and can be cancelled any time.</p>
    </section>
  );
}

function FaqSection() {
  return (
    <section id="faq" className={cn(WRAP, "flex scroll-mt-4 flex-wrap gap-10 border-t border-white/[0.06] py-[100px]")}>
      <div className="flex flex-[1_1_300px] flex-col gap-3.5">
        <p className="lx-eyebrow">FAQ</p>
        <h2 className="lx-h2 text-neutral-900">Honest answers.</h2>
      </div>
      <div className="flex min-w-0 flex-[2_1_520px] flex-col">
        {faqs.map((f, i) => (
          <details key={f.q} open={i === 0} className="lx-faq border-b border-white/[0.08]" data-testid={`faq-item-${i}`}>
            <summary className="flex min-h-16 items-center justify-between gap-4 py-4 text-[19px] font-semibold text-neutral-900" data-testid={`faq-trigger-${i}`}>
              {f.q}<ChevronDown aria-hidden="true" className="lx-chev size-5 shrink-0 text-brand-500" strokeWidth={2} />
            </summary>
            <p className="pb-[22px] text-[17px] text-neutral-600">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

function ClosingSection() {
  return (
    <section className={cn(WRAP, "pb-[100px] pt-5")}>
      <div className="lx-grid-48 relative flex flex-col items-start gap-5 overflow-hidden rounded-[28px] border border-brand-500/30 bg-[#080C08] px-[max(24px,5%)] py-16">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(80%_140%_at_100%_100%,rgb(198_255_53/0.22),rgb(198_255_53/0)_60%)]" />
        <h2 className="lx-h2 relative text-neutral-900">Hire your <span className="text-brand-500">AI workforce.</span></h2>
        <p className="relative max-w-[560px] text-[19px] text-neutral-600">Set up your business in about five minutes. Starter is free for 14 days.</p>
        <div className="relative flex flex-wrap gap-3">
          <Link to="/register" data-testid="footer-cta-get-started" className="lx-btn lx-btn-lime inline-flex h-14 items-center gap-2.5 rounded-[14px] px-[26px] text-[17px] font-bold">Get Started <ArrowRight className="size-[19px]" strokeWidth={2.2} /></Link>
          <Link to="/login" data-testid="footer-cta-login" className="lx-btn lx-btn-line inline-flex h-14 items-center rounded-[14px] px-6 text-[17px] font-semibold">Log in</Link>
        </div>
      </div>
    </section>
  );
}

function LandingFooter() {
  const links = [
    { to: "/privacy", label: "Privacy", id: "footer-privacy" },
    { to: "/terms", label: "Terms", id: "footer-terms" },
    { to: "/refunds", label: "Refunds", id: "footer-refunds" },
    { to: "/contact", label: "Contact", id: "footer-contact" },
    { to: "/blueprint", label: "Blueprint", id: "footer-blueprint" },
  ];
  return (
    <footer className="border-t border-white/[0.06]">
      <div className={cn(WRAP, "flex flex-wrap items-center justify-between gap-5 pb-10 pt-8")}>
        <div className="flex items-center gap-3">
          <BrandMark className="size-[26px]" />
          <span className="text-[15px] text-neutral-600">MAXIMUMOS by MAXIMUMLABS · © 2026</span>
        </div>
        <nav aria-label="Legal" className="flex flex-wrap gap-x-6 gap-y-2 text-[15px]">
          {links.map((link) => <Link key={link.to} to={link.to} data-testid={link.id} className="lx-link">{link.label}</Link>)}
        </nav>
      </div>
    </footer>
  );
}

export default function Landing() {
  // "Log in" / "Get Started" should open instantly: fetch the sign-in screen while the visitor reads.
  useEffect(() => prefetchPages(["auth"]), []);
  const whatsapp = Boolean(usePlans().data?.whatsapp_available);
  // The landing page stays English in every language.
  return (
    <EnglishOnly>
      <div className="min-h-screen overflow-x-hidden bg-canvas text-[17px] leading-[1.55] text-neutral-900">
        <HeroSection whatsapp={whatsapp} />
        <IntroFilm />
        <FeaturesSection />
        <AgentsSection />
        <AnalyticsSection />
        <AutomationSection whatsapp={whatsapp} />
        <SecuritySection />
        <PricingSection />
        <FaqSection />
        <ClosingSection />
        <LandingFooter />
      </div>
    </EnglishOnly>
  );
}
