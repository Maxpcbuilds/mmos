import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight, ShieldCheck, Receipt, Languages, Smartphone, BellRing, Sparkles, Menu, X, IndianRupee, Lock, BookOpen, Play, Gift,
} from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { AgentIcon, BrandMark, Logo, PhaseTag } from "@/components/common";
import { agents } from "@/lib/agents";
import { PlanCard, PlanComparison } from "@/components/billing/Plans";
import { usePlans } from "@/lib/billing";
import type { Catalog, LaunchOffer } from "@/lib/billing";
import { prefetchPages } from "@/lib/pages";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/format";
import { EnglishOnly } from "@/lib/i18n";
import { IntroFilm } from "@/components/intro/IntroFilm";
import { FILM_LENGTH, PLAY_TOUR_EVENT, formatClock } from "@/components/intro/chapters";

const navLinks = [
  { href: "#about", label: "About", id: "about" },
  { href: "#agents", label: "AI Workforce", id: "agents" },
  { href: "#features", label: "Features", id: "features" },
  { href: "#pricing", label: "Pricing", id: "pricing" },
  { href: "#faq", label: "FAQ", id: "faq" },
];

const features = [
  { icon: Receipt, title: "GST-ready invoicing", text: "GSTIN, HSN/SAC, CGST/SGST or IGST split and round-off — numbered per financial year.", phase: 4 },
  { icon: IndianRupee, title: "Know your cash position", text: "Outstanding dues, ageing and a simple profit & loss — without spreadsheets.", phase: 4 },
  { icon: BellRing, title: "Reminders on autopilot", text: "Payment nudges, follow-ups and weekly reports that run while you work.", phase: 8 },
  { icon: Smartphone, title: "Built for your phone", text: "Every screen works on mobile first — check dues from the shop counter.", phase: 1 },
  { icon: ShieldCheck, title: "Your data stays yours", text: "Strict per-business isolation, encrypted secrets and audit logs by design.", phase: 2 },
  { icon: Languages, title: "Indian by default", text: "₹ with lakh/crore grouping, DD/MM/YYYY dates and April–March financial years.", phase: 1 },
];

const faqs = [
  { q: "Is it working software or a demo?", a: "It's working software. Accounts, customers, GST invoices, payment pages, reminder emails, reports and the AI assistant all run on your own data. The screens on this page show a fictional sample business, Nimbus Pixel Studio." },
  { q: "Do I need accounting knowledge?", a: "No. MAXIMUMOS is designed for owners, not accountants. The AI Finance Manager explains numbers in plain language, while totals and taxes are always calculated by regular, auditable server code — never guessed by AI." },
  { q: "Which businesses is it for?", a: "Small retail shops, coaching centres, freelancers, digital agencies and service companies first. Restaurants, clinics and manufacturers are planned for later." },
  { q: "How will payments work?", a: "Paid plans are billed monthly through Razorpay autopay (UPI Autopay, cards or e-mandate). You can try a paid plan free first, and no card is needed to start." },
  { q: "Will my business data be shared with AI providers?", a: "Only the minimum context needed for a request is sent, API keys stay on our servers, and usage is tracked against your plan limit. Details are in the public blueprint." },
];

function HeroVisual() {
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[460px]" data-testid="hero-agent-visual">
      <div className="absolute inset-[14%] rounded-full border border-neutral-700/50" />
      <div className="absolute inset-[2%] rounded-full border border-dashed border-neutral-800" />
      <div className="absolute inset-0 animate-orbit will-change-transform">
        {agents.map((a, i) => {
          const angle = (i / agents.length) * Math.PI * 2 - Math.PI / 2;
          const x = 50 + Math.cos(angle) * 42;
          const y = 50 + Math.sin(angle) * 42;
          return (
            <div key={a.key} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${x}%`, top: `${y}%` }}>
              <div className="animate-orbit will-change-transform [animation-direction:reverse]">
                <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-surface px-2.5 py-2 shadow-xl">
                  <AgentIcon agent={a.key} className="size-7" />
                  <span className="hidden text-xs font-medium text-neutral-200 sm:block">{a.name}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="absolute inset-[30%] grid place-items-center rounded-full border border-mint-500/20 bg-[radial-gradient(circle,rgba(61,219,170,0.16),rgba(45,212,191,0.08)_55%,transparent_75%)]">
        <div className="text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-2xl border border-mint-500/30 bg-canvas shadow-[0_0_30px_rgba(61,219,170,0.3)]">
            <BrandMark className="size-10" />
          </span>
          <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.2em] text-neutral-400">Your business</p>
        </div>
      </div>
    </div>
  );
}

function LandingHeader({ open, onToggle, onClose }: { open: boolean; onToggle: () => void; onClose: () => void }) {
  return (
    <header className="fixed inset-x-0 top-0 z-50 border-b border-white/5 bg-canvas/95 md:bg-canvas/75 md:backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-6 px-5 lg:px-8">
        <Logo />
        <nav className="ml-6 hidden items-center gap-6 md:flex">
          {navLinks.map((link) => <a key={link.id} href={link.href} data-testid={`nav-landing-${link.id}`} className="text-sm text-neutral-400 transition-colors hover:text-white">{link.label}</a>)}
          <Link to="/blueprint" data-testid="nav-landing-blueprint" className="text-sm text-neutral-400 transition-colors hover:text-white">Blueprint</Link>
        </nav>
        <div className="ml-auto hidden items-center gap-3 md:flex">
          <Link to="/login" data-testid="nav-landing-login" className={buttonVariants({ variant: "ghost", size: "sm" })}>Log in</Link>
          <Link to="/register" data-testid="nav-landing-get-started" className={cn(buttonVariants({ size: "sm" }), "bg-mint-400 text-canvas hover:bg-mint-300")}>Get started</Link>
        </div>
        <button className="ml-auto text-neutral-300 md:hidden" onClick={onToggle} data-testid="landing-mobile-menu-button" aria-label="Menu">
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>
      {open && (
        <div className="border-t border-neutral-800 bg-canvas px-5 py-4 md:hidden" data-testid="landing-mobile-menu">
          <div className="flex flex-col gap-3">
            {navLinks.map((link) => <a key={link.id} href={link.href} onClick={onClose} className="text-sm text-neutral-300">{link.label}</a>)}
            <Link to="/blueprint" className="text-sm text-neutral-300">Blueprint</Link>
            <div className="flex gap-2 pt-2">
              <Link to="/login" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "flex-1")}>Log in</Link>
              <Link to="/register" className={cn(buttonVariants({ size: "sm" }), "flex-1 bg-mint-500 text-canvas")}>Get started</Link>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

function HeroSection() {
  const proofPoints = [["5", "AI agents"], ["₹0", "to start"], ["GST", "ready invoices"]];
  return (
    <section className="relative pt-28 pb-20 lg:pt-36 lg:pb-28">
        <div className="grid-bg absolute inset-0 [mask-image:radial-gradient(ellipse_70%_60%_at_50%_0%,black,transparent)]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_80%_70%_at_30%_-10%,rgba(61,219,170,0.14),transparent_60%),radial-gradient(ellipse_60%_50%_at_90%_10%,rgba(45,212,191,0.12),transparent_60%)]" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-14 px-5 lg:grid-cols-[1.1fr_1fr] lg:px-8">
          <div>
            <div className="rise mb-6 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-mint-500/30 bg-mint-500/10 px-3 py-1 text-xs text-mint-300">
                <Sparkles className="size-3.5" /> Made for Indian small businesses
              </span>
              <OfferPill />
              <span className="inline-flex items-center gap-1.5 rounded-full border border-neutral-700 bg-neutral-800/40 px-3 py-1 font-mono text-[11px] text-neutral-300" data-testid="hero-early-access-badge">Early access · Customers & accounts live</span>
            </div>
            <h1 style={{ animationDelay: "40ms" }} className="rise text-4xl font-bold leading-[1.05] tracking-tight text-neutral-50 sm:text-5xl lg:text-6xl" data-testid="hero-title">
              Your Business.<br />
              <span className="text-gradient">Your AI Workforce.</span>
            </h1>
            <p style={{ animationDelay: "80ms" }} className="rise mt-6 max-w-xl text-base leading-relaxed text-neutral-300 sm:text-lg">
              MAXIMUMOS brings invoices, customers, sales and reminders into one calm dashboard — with five specialised AI agents that explain your numbers and handle the follow-ups.
            </p>
            <div style={{ animationDelay: "120ms" }} className="rise mt-8 flex flex-wrap items-center gap-3">
              <Link to="/register" data-testid="hero-cta-get-started" className={cn(buttonVariants({ size: "lg" }), "h-11 gap-2 bg-mint-400 px-6 text-canvas transition-transform duration-200 hover:-translate-y-0.5 hover:bg-mint-300")}>
                Start free <ArrowRight className="size-4" />
              </Link>
              <Link to="/login" data-testid="hero-cta-login" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 border-neutral-700 px-6")}>
                Log in
              </Link>
              <a
                href="#about"
                onClick={() => window.dispatchEvent(new Event(PLAY_TOUR_EVENT))}
                data-testid="hero-cta-tour"
                className="inline-flex h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium text-neutral-300 transition-colors hover:text-white"
              >
                <span className="grid size-7 place-items-center rounded-full border border-mint-500/40 text-mint-300"><Play className="size-3 fill-current" /></span>
                About MAXIMUMOS <span className="font-mono text-xs text-neutral-500">{formatClock(FILM_LENGTH)}</span>
              </a>
            </div>
            <div style={{ animationDelay: "160ms" }} className="rise mt-10 grid max-w-lg grid-cols-3 gap-4 border-t border-neutral-800 pt-6">
              {proofPoints.map(([v, l]) => (
                <div key={l}>
                  <p className="font-heading text-2xl font-semibold text-white">{v}</p>
                  <p className="text-xs text-neutral-500">{l}</p>
                </div>
              ))}
            </div>
          </div>
          <div className="rise-scale">
            <HeroVisual />
          </div>
        </div>
      </section>
  );
}

const LIVE_THROUGH_PHASE = 8;

function LiveBadge() {
  return <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10.5px] text-emerald-300">Live</span>;
}

function AgentsSection() {
  return (
    <section id="agents" className="relative border-t border-neutral-800/70 py-20 lg:py-28">
        <div className="mx-auto max-w-7xl px-5 lg:px-8">
          <div className="max-w-2xl">
            <p className="eyebrow mb-3">Your AI workforce</p>
            <h2 className="text-3xl font-semibold tracking-tight text-neutral-50 sm:text-4xl">Five specialists. One business brain.</h2>
            <p className="mt-4 text-neutral-400">The Business Manager understands your whole business and hands work to the right specialist. Calculations stay in regular code — AI explains, drafts and recommends.</p>
            <div className="mt-4"><LiveBadge /></div>
          </div>
          <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-6">
            {agents.map((a, i) => (
              <div
                key={a.key}
                data-testid={`landing-agent-card-${a.key}`}
                className={cn(
                  "panel panel-hover group flex flex-col p-6 bg-raised border-neutral-800",
                  i === 0 ? "lg:col-span-3 lg:row-span-2 lg:p-8" : i < 3 ? "lg:col-span-3" : "lg:col-span-3",
                )}
              >
                <AgentIcon agent={a.key} className={i === 0 ? "size-12" : undefined} />
                <h3 className={cn("mt-5 font-semibold text-neutral-100", i === 0 ? "text-2xl" : "text-lg")}>AI {a.name}</h3>
                <p className="mt-2 text-sm leading-relaxed text-neutral-400">{a.role}</p>
                <div className="mt-auto flex flex-wrap gap-2 pt-5">
                  {a.skills.map((s) => (
                    <span key={s} className="rounded-md border border-neutral-800 bg-sunken px-2 py-1 text-[11px] text-neutral-300">{s}</span>
                  ))}
                </div>
                {i === 0 && (
                  <div className="mt-6 rounded-xl border border-neutral-800 bg-sunken p-4 text-sm">
                    <p className="text-neutral-500">You · sample</p>
                    <p className="text-neutral-200">“Who owes me money this week?”</p>
                    <p className="mt-3 text-neutral-500">Business Manager · sample</p>
                    <p className="text-neutral-300">“3 clients owe ₹2,15,940. Pixel Kart is 29 days overdue — I've drafted a reminder.”</p>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>
  );
}

function FeaturesSection() {
  return (
    <section id="features" className="border-t border-neutral-800/70 py-20 lg:py-28">
        <div className="mx-auto grid max-w-7xl gap-12 px-5 lg:grid-cols-[0.8fr_1.2fr] lg:px-8">
          <div className="lg:sticky lg:top-28 lg:self-start">
            <p className="eyebrow mb-3">Everything in one place</p>
            <h2 className="text-3xl font-semibold tracking-tight text-neutral-50 sm:text-4xl">Simple for beginners. Powerful as you grow.</h2>
            <p className="mt-4 text-neutral-400">Each capability shipped in its own tested phase, and all of them are live today.</p>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            {features.map((f) => (
              <div key={f.title} className="panel panel-hover p-6" data-testid={`feature-card-${f.title.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
                <div className="flex items-center justify-between">
                  <f.icon className="size-5 text-mint-300" />
                  {f.phase <= LIVE_THROUGH_PHASE ? <LiveBadge /> : <PhaseTag phase={f.phase} />}
                </div>
                <h3 className="mt-5 text-lg font-semibold text-neutral-100">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-neutral-400">{f.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
  );
}

/** "Starter or Professional": the plans in the launch offer, by name. */
function offerPlanNames(catalog: Catalog, offer: LaunchOffer) {
  return offer.plans.map((key) => catalog.plans.find((p) => p.key === key)?.name ?? key).join(" or ");
}

/** Hero pill: links to pricing while the launch offer runs. */
function OfferPill() {
  const { data: catalog } = usePlans();
  const offer = catalog?.launch_offer;
  if (!catalog || !offer) return null;
  return (
    <a href="#pricing" data-testid="hero-offer-pill" className="inline-flex items-center gap-1.5 rounded-full border border-teal-400/40 bg-teal-500/10 px-3 py-1 text-xs font-medium text-teal-200 transition-colors hover:border-teal-300/60 hover:text-teal-100">
      <Gift className="size-3.5" /> Launch offer: {offerPlanNames(catalog, offer)} free for 1 month
    </a>
  );
}

function PricingSection() {
  const { data: catalog, isError } = usePlans();
  const offer = catalog?.launch_offer;
  return (
    <section id="pricing" className="border-t border-neutral-800/70 py-20 lg:py-28">
        <div className="mx-auto max-w-7xl px-5 lg:px-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="eyebrow mb-3">Pricing</p>
              <h2 className="text-3xl font-semibold tracking-tight text-neutral-50 sm:text-4xl">Fair prices in rupees.</h2>
              <p className="mt-3 text-neutral-400">
                {offer && catalog ? `See exactly what you get. Start free, or try ${offerPlanNames(catalog, offer)} free for 1 month — no card needed.`
                  : `See exactly what you get. Start free${catalog?.trial_days ? `, or try Starter free for ${catalog.trial_days} days` : ""} — no card needed.`}
              </p>
            </div>
          </div>
          {offer && catalog && (
            <div className="mt-8 flex flex-col gap-3 rounded-2xl border border-teal-400/30 bg-gradient-to-r from-teal-500/[0.10] via-mint-500/[0.06] to-transparent p-5 sm:flex-row sm:items-center sm:justify-between" data-testid="pricing-offer">
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-teal-400/30 bg-canvas text-teal-200"><Gift className="size-5" /></span>
                <div>
                  <p className="text-[15px] font-semibold text-neutral-50">Launch offer: {offerPlanNames(catalog, offer)} free for 1 month</p>
                  <p className="mt-1 text-sm text-neutral-400">
                    No card needed. After {offer.days} days, keep your plan with autopay or do nothing and move to Free. Business is not part of the offer.
                    {" "}The free month includes up to {offer.ai_requests.toLocaleString("en-IN")} AI requests.
                  </p>
                </div>
              </div>
              <p className="shrink-0 font-mono text-xs text-teal-200 sm:text-right" data-testid="pricing-offer-ends">Offer ends<br className="hidden sm:block" /> {formatDate(offer.last_day)}</p>
            </div>
          )}
          {!catalog ? (
            <p className="mt-12 text-sm text-neutral-500" data-testid="pricing-loading">{isError ? "Plans couldn't load. Please refresh the page." : "Loading plans…"}</p>
          ) : (
            <>
              <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
                {catalog.plans.map((p) => (
                  <div key={p.key} data-testid={`pricing-card-${p.key}`} className="flex">
                    <PlanCard
                      plan={p}
                      footer={
                        <Link
                          to={`/register?plan=${p.key}`}
                          data-testid={`pricing-cta-${p.key}`}
                          className={cn(buttonVariants({ variant: p.trial_days || p.popular ? "default" : "outline" }), "w-full", p.trial_days ? "bg-mint-400 text-canvas hover:bg-mint-300" : p.popular && "bg-mint-400 text-canvas hover:bg-mint-300")}
                        >
                          {p.price_inr === 0 ? "Start free" : p.trial_days === 30 ? "Try free for 1 month" : p.trial_days ? `Start ${p.trial_days}-day free trial` : `Choose ${p.name}`}
                        </Link>
                      }
                    />
                  </div>
                ))}
              </div>
              <PlanComparison catalog={catalog} />
            </>
          )}
          <p className="mt-6 flex items-center gap-2 text-xs text-neutral-500"><Lock className="size-3.5" /> {catalog && catalog.gst_rate_pct > 0 ? `Prices exclude ${catalog.gst_rate_pct}% GST.` : "No hidden charges: the price you see is what you pay."} Paid plans renew monthly by autopay and can be cancelled any time.</p>
        </div>
      </section>
  );
}

function FaqSection() {
  return (
    <section id="faq" className="border-t border-neutral-800/70 py-20 lg:py-28">
        <div className="mx-auto grid max-w-7xl gap-10 px-5 lg:grid-cols-[0.8fr_1.2fr] lg:px-8">
          <div>
            <p className="eyebrow mb-3">FAQ</p>
            <h2 className="text-3xl font-semibold tracking-tight text-neutral-50 sm:text-4xl">Honest answers.</h2>
          </div>
          <Accordion className="flex flex-col gap-3" data-testid="faq-accordion">
            {faqs.map((f, i) => (
              <AccordionItem key={f.q} value={`faq-${i}`} className="panel border-b-0 px-5">
                <AccordionTrigger data-testid={`faq-trigger-${i}`} className="py-4 text-left text-[15px] text-neutral-100 hover:no-underline">{f.q}</AccordionTrigger>
                <AccordionContent className="pb-4 text-sm leading-relaxed text-neutral-400">{f.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>
  );
}

function LandingFooter() {
  return (
    <footer className="border-t border-neutral-800/70">
        <div className="mx-auto max-w-7xl px-5 py-20 lg:px-8">
          <div className="relative overflow-hidden rounded-3xl border border-neutral-800 bg-surface p-8 sm:p-12">
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_60%_80%_at_100%_0%,rgba(45,212,191,0.14),transparent_60%),radial-gradient(ellipse_50%_70%_at_0%_100%,rgba(61,219,170,0.12),transparent_60%)]" />
            <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">Hire your AI workforce.</h2>
                <p className="mt-2 text-neutral-400">Free to start. No card needed.</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <Link to="/register" data-testid="footer-cta-get-started" className={cn(buttonVariants({ size: "lg" }), "h-11 bg-mint-400 px-6 text-canvas hover:bg-mint-300")}>Create free account</Link>
                <Link to="/blueprint" data-testid="footer-cta-blueprint" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 gap-2 border-neutral-700 px-6")}><BookOpen className="size-4" /> Read the blueprint</Link>
              </div>
            </div>
          </div>
          <div className="mt-14 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <Logo />
              <p className="mt-3 text-sm text-neutral-500">Your Business. Your AI Workforce.</p>
            </div>
            <div className="text-sm">
              <p className="mb-3 font-medium text-neutral-300">Product</p>
              <div className="flex flex-col gap-2 text-neutral-500">
                <a href="#agents" className="hover:text-neutral-200">AI agents</a>
                <a href="#pricing" className="hover:text-neutral-200">Pricing</a>
                <Link to="/login" className="hover:text-neutral-200">Log in</Link>
              </div>
            </div>
            <div className="text-sm">
              <p className="mb-3 font-medium text-neutral-300">Help</p>
              <div className="flex flex-col gap-2 text-neutral-500">
                <Link to="/contact" className="hover:text-neutral-200" data-testid="footer-contact">Contact us</Link>
                <Link to="/refunds" className="hover:text-neutral-200" data-testid="footer-refunds">Refunds & cancellation</Link>
                <span>Customers: Help & support inside the app</span>
              </div>
            </div>
            <div className="text-sm">
              <p className="mb-3 font-medium text-neutral-300">Company</p>
              <div className="flex flex-col gap-2 text-neutral-500">
                <Link to="/privacy" className="hover:text-neutral-200" data-testid="footer-privacy">Privacy policy</Link>
                <Link to="/terms" className="hover:text-neutral-200" data-testid="footer-terms">Terms of service</Link>
                <Link to="/blueprint" className="hover:text-neutral-200">Blueprint Rev 3.1</Link>
              </div>
            </div>
          </div>
          <p className="mt-12 border-t border-neutral-800 pt-6 text-xs text-neutral-600">© 2026 MAXIMUMOS · Screens on this page show a fictional sample business.</p>
        </div>
      </footer>
  );
}

export default function Landing() {
  const [open, setOpen] = useState(false);
  // "Log in" / "Start free" should open instantly: fetch the sign-in screen while the visitor reads.
  useEffect(() => prefetchPages(["auth"]), []);
  // The landing page stays English in every language (the plan cards it shares with the app included).
  return (
    <EnglishOnly>
      <div className="min-h-screen overflow-x-hidden bg-app text-neutral-200">
        <LandingHeader open={open} onToggle={() => setOpen((value) => !value)} onClose={() => setOpen(false)} />
        <HeroSection />
        <IntroFilm />
        <AgentsSection />
        <FeaturesSection />
        <PricingSection />
        <FaqSection />
        <LandingFooter />
      </div>
    </EnglishOnly>
  );
}
