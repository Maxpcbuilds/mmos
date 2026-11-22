import { useState, useEffect, useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiPost, warmCsrf } from "@/lib/api";
import { prefetchPages } from "@/lib/pages";
import { MotionConfig } from "motion/react";
import type { MessageOut } from "@/lib/auth";
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { PHASE_LABEL, usePlans, useSubscription } from "@/lib/billing";
import {
  House, Bot, Users, Wallet, BarChart3, Settings, Search,
  PanelLeftClose, PanelLeftOpen, Menu, LogOut, MoreHorizontal, Loader2, MailWarning, Sparkles, LifeBuoy, Megaphone, ShieldAlert,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BrandMark, Logo } from "@/components/common";
import { businessTypes, stateName } from "@/components/fields";
import { cn } from "@/lib/utils";
import { usePlatformStatus } from "@/lib/platform";
import { NotificationBell } from "./NotificationBell";
import { ROLE_LABEL, errorMessage, useMe } from "@/lib/auth";
import { endSession } from "@/lib/session";
import { formatDate, initials } from "@/lib/format";
import { toast } from "sonner";
import { OrganizationSwitcher } from './OrganizationControls';
import { daysText, msg, useT } from "@/lib/i18n";
import { LanguageMenu, LanguageSync } from "./LanguageMenu";
import { useDocumentLanguage } from "@/lib/language";
import { useReminderQueue } from "@/lib/finance";
import { useLimeNight } from "@/lib/theme";

// Six places, so a new owner isn't faced with a wall of menu items. Sales Analytics now sits inside Reports and
// Automations inside Finance (`also`: their pages keep the parent item lit). Labels are translated where they're
// shown; they must match backend/lib/languages.py SCREENS, which the AI assistant uses to name a screen.
export interface NavItem { to: string; label: string; short?: string; icon: LucideIcon; id: string; also?: string[] }
export const NAV: NavItem[] = [
  { to: "/app/overview", label: msg("Home"), icon: House, id: "overview" },
  { to: "/app/assistant", label: msg("AI Assistant"), short: msg("Assistant"), icon: Bot, id: "ai-assistant" },
  { to: "/app/customers", label: msg("Customers"), icon: Users, id: "customers" },
  { to: "/app/finance", label: msg("Finance"), icon: Wallet, id: "finance", also: ["/app/automations"] },
  { to: "/app/reports", label: msg("Reports"), icon: BarChart3, id: "reports", also: ["/app/analytics"] },
  { to: "/app/settings", label: msg("Settings"), icon: Settings, id: "settings" },
];

/** Whether a menu item is the current place, counting the pages that now live inside it. */
function useNavActive() {
  const { pathname } = useLocation();
  return (n: NavItem, isActive: boolean) => isActive || !!n.also?.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** The Finance item's coral count: invoices past their due date (only for people who can see money). */
function useOverdueCount(): number {
  const role = useMe().data?.user.role;
  const queue = useReminderQueue().data;
  return role && role !== "staff" ? queue?.overdue_count ?? 0 : 0;
}

function NavItems({ collapsed, prefix, onNavigate }: { collapsed: boolean; prefix: string; onNavigate?: () => void }) {
  const { t } = useT();
  const navActive = useNavActive();
  const overdue = useOverdueCount();
  return (
    <nav className="flex flex-col gap-1" aria-label={t("Navigation")}>
      {!collapsed && <p className="px-3 pb-1.5 font-mono text-xs uppercase tracking-[0.12em] text-menu-muted" aria-hidden="true">{t("Menu")}</p>}
      {NAV.map((n) => {
        const count = n.id === "finance" ? overdue : 0;
        return (
          <NavLink
            key={n.to}
            to={n.to}
            onClick={onNavigate}
            title={collapsed ? t(n.label) : undefined}
            data-testid={`${prefix}-nav-${n.id}`}
            className={({ isActive }) =>
              cn(
                "group relative flex min-h-[46px] items-center gap-3 rounded-[10px] px-3 text-base font-medium transition-colors duration-200",
                collapsed && "justify-center px-0",
                navActive(n, isActive) ? "bg-lagoon font-semibold text-white [&_svg]:text-menu-icon" : "text-menu-text hover:bg-white/[0.05] hover:text-white",
              )
            }
          >
            {({ isActive }) => {
              const active = navActive(n, isActive);
              return (
                <>
                  <n.icon className="size-5 shrink-0" />
                  {!collapsed && <span className="min-w-0 flex-1 leading-snug">{t(n.label)}</span>}
                  {count > 0 && (collapsed
                    ? <span className="absolute right-2 top-2 size-2 rounded-full bg-bad" aria-label={t("{n} overdue invoices", { n: count })} />
                    : <span className="rounded-full bg-bad-bg px-2 py-px tabular-nums text-xs font-semibold text-bad" data-testid={`${prefix}-nav-finance-overdue`}>{count}<span className="sr-only"> {t("{n} overdue invoices", { n: count })}</span></span>)}
                  {active && !collapsed && count === 0 && <span className="nav-dot size-1.5 shrink-0 rounded-full" aria-hidden="true" />}
                </>
              );
            }}
          </NavLink>
        );
      })}
    </nav>
  );
}

/** Help, the plan (on a trial or Free) and who's signed in, at the foot of the menu. */
function SidebarFooter({ collapsed, prefix, onNavigate, userName, roleLabel, onSignOut }: { collapsed: boolean; prefix: string; onNavigate?: () => void; userName: string; roleLabel: string; onSignOut: () => void }) {
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      {!collapsed && <SidebarPlanCard onNavigate={onNavigate} prefix={prefix} />}
      <NavLink
        to="/app/support"
        onClick={onNavigate}
        data-testid={`${prefix}-nav-support`}
        title={collapsed ? t("Help & support") : undefined}
        className={({ isActive }) => cn("flex min-h-11 items-center gap-3 rounded-[10px] px-3 text-[15px] transition-colors duration-200 hover:bg-white/[0.05] hover:text-white", isActive ? "bg-lagoon text-white" : "text-menu-text", collapsed && "justify-center px-0")}
      >
        <LifeBuoy className="size-5" />
        {!collapsed && <span>{t("Help & support")}</span>}
      </NavLink>
      <div className={cn("flex items-center gap-3 border-t border-menu-line pt-3.5", collapsed ? "justify-center" : "px-1.5")} data-testid={`${prefix}-profile`}>
        {!collapsed && (
          <>
            <span className="grid size-[38px] shrink-0 place-items-center rounded-full bg-brand-100 text-sm font-bold text-brand-500" aria-hidden="true">{initials(userName)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold text-white">{userName}</span>
              <span className="block truncate text-xs text-menu-muted">{roleLabel}</span>
            </span>
          </>
        )}
        <AccountMenu userName={userName} collapsed={collapsed} onSignOut={onSignOut} testId={prefix === "sidebar-full" ? "user-menu-button" : `${prefix}-user-menu-button`} />
      </div>
    </div>
  );
}

/** Settings, help and sign-out for the person signed in (the "…" beside their name). */
function AccountMenu({ userName, collapsed, onSignOut, testId }: { userName: string; collapsed: boolean; onSignOut: () => void; testId: string }) {
  const { t } = useT();
  const navigate = useNavigate();
  const me = useMe().data;
  const role = me?.user.role;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-testid={testId}
        aria-label={t("Account menu")}
        className={cn("grid shrink-0 place-items-center transition-colors duration-200", collapsed ? "size-11 rounded-full bg-brand-100 text-sm font-bold text-brand-500 hover:bg-brand-200" : "size-9 rounded-[10px] text-menu-muted hover:bg-white/[0.05] hover:text-white")}
      >
        {collapsed ? initials(userName) : <MoreHorizontal className="size-[18px]" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="w-60 border-neutral-200 bg-sunken">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex flex-col text-xs text-neutral-600" data-testid="user-menu-identity"><span className="text-neutral-800">{userName} · {role ? t(ROLE_LABEL[role]) : ""}</span><span className="truncate">{me?.user.email}</span></DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem data-testid="user-menu-settings" onClick={() => navigate("/app/settings")}><Settings className="size-4" /> {t("Settings")}</DropdownMenuItem>
        <DropdownMenuItem data-testid="user-menu-support" onClick={() => navigate("/app/support")}><LifeBuoy className="size-4" /> {t("Help & support")}</DropdownMenuItem>
        <DropdownMenuItem data-testid="user-menu-signout" onClick={onSignOut}><LogOut className="size-4" /> {t("Sign out")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SidebarPlanCard({ onNavigate, prefix }: { onNavigate?: () => void; prefix: string }) {
  const { t } = useT();
  const sub = useSubscription().data;
  const catalog = usePlans().data;
  // Only when there's something to know or do (a trial, Free with a trial on offer, a failed payment). A plan that
  // simply renews lives in Settings → Plan & billing.
  if (!sub || sub.phase === "active" || sub.phase === "complimentary") return null;
  // An owner on a trial without autopay already sees the banner at the top of every page; don't say it twice.
  if (sub.phase === "trial" && sub.autopay_status !== "authorized" && sub.trial_ends_at && sub.can_manage) return null;
  const trialPlan = catalog?.plans.find((p) => p.key === catalog.trial_plan);
  const line = sub.phase === "trial"
    ? t("{days} left", { days: daysText(t, sub.trial_days_left ?? 0) }) + (sub.autopay_status === "authorized" ? ` · ${t("autopay on")}` : "")
    : sub.phase === "free" ? (sub.can_start_trial && trialPlan ? t("Try {plan} free for {n} days", { plan: trialPlan.name, n: trialPlan.trial_days }) : t("Upgrade any time"))
    : t(PHASE_LABEL[sub.phase]);
  // How much of the trial is used, as a bar (Lime Night's plan card).
  const total = sub.trial_days_total ?? trialPlan?.trial_days ?? catalog?.trial_days ?? 0;
  const used = sub.phase === "trial" && total > 0 ? Math.min(1, Math.max(0, (total - (sub.trial_days_left ?? 0)) / total)) : null;
  return (
    <Link to="/app/settings?tab=billing" onClick={onNavigate} data-testid={`${prefix}-plan-card`} className="flex flex-col gap-2.5 rounded-2xl border border-lagoon-line bg-[radial-gradient(140%_120%_at_100%_0%,rgb(198_255_53/0.10),rgb(198_255_53/0)_60%)] bg-surface px-3.5 py-3.5 transition-colors duration-200 hover:border-brand-300">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-white">{t(sub.phase === "trial" ? "{plan} trial" : "{plan} plan", { plan: sub.plan_name })}</span>
        <span className="text-xs text-menu-text">{line}</span>
      </span>
      {used !== null && (
        <span className="h-1.5 overflow-hidden rounded-full bg-white/[0.07]" aria-hidden="true"><span className="block h-full rounded-full bg-brand-500" style={{ width: `${used * 100}%` }} /></span>
      )}
      <span className="text-sm font-semibold text-brand-500">{t("See plans")} →</span>
    </Link>
  );
}

/** The banner MAXIMUMOS sets in the admin console (maintenance, news). */
function AnnouncementBanner() {
  const status = usePlatformStatus().data;
  const a = status?.announcement;
  if (!a) return null;
  return (
    <div className={cn("mx-auto mb-6 flex max-w-[1400px] items-start gap-3 rounded-xl border px-4 py-3 text-sm", a.tone === "warning" ? "border-amber-500/40 bg-amber-500/[0.08] text-amber-900" : "border-brand-500/30 bg-brand-500/[0.06] text-brand-900")} data-testid="announcement-banner">
      <Megaphone className="mt-0.5 size-4 shrink-0" />
      <p>{a.text}</p>
    </div>
  );
}

/** Shown instead of the page while MAXIMUMOS has suspended this business. Help & support still works. */
function SuspendedNotice({ message }: { message: string }) {
  const { t } = useT();
  return (
    <div className="rounded-2xl border border-red-500/30 bg-red-500/[0.05] p-6 sm:p-8" data-testid="suspended-notice">
      <ShieldAlert className="size-7 text-red-700" />
      <h1 className="mt-3 text-xl font-semibold text-neutral-900">{t("This business is suspended")}</h1>
      <p className="mt-2 max-w-2xl text-sm text-neutral-700">{message || t("MAXIMUMOS has paused this business while we look into something. Your data is safe and nothing has been deleted.")}</p>
      <p className="mt-2 max-w-2xl text-sm text-neutral-600">{t("While it's suspended, reminders and other automatic emails are paused and customer payment pages are offline. You can still switch to another business or sign out.")}</p>
      <Link to="/app/support" className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-on-fill hover:bg-brand-700" data-testid="suspended-contact-support"><LifeBuoy className="size-4" /> {t("Contact support")}</Link>
    </div>
  );
}

/** Owner-facing trial / payment nudges. Never shown to members who can't act on them. */
function BillingBanner() {
  const { t } = useT();
  const sub = useSubscription().data;
  if (!sub?.can_manage) return null;
  let tone = "", text = "", short = "", action = "";
  if (sub.phase === "trial" && sub.autopay_status !== "authorized" && sub.trial_ends_at) {
    const urgent = (sub.trial_days_left ?? 0) <= 3;
    tone = urgent ? "border-amber-500/40 bg-amber-500/[0.08] text-amber-900" : "border-teal-500/30 bg-teal-500/[0.07] text-teal-900";
    text = t("Your {plan} trial ends on {date} ({days} left). Set up autopay to keep it — or do nothing and you'll move to Free.", { plan: sub.plan_name, date: formatDate(sub.trial_ends_at), days: daysText(t, sub.trial_days_left ?? 0) });
    short = t("{plan} trial: {days} left", { plan: sub.plan_name, days: daysText(t, sub.trial_days_left ?? 0) });  // phones: one line
    action = t("Set up autopay");
  } else if (sub.phase === "past_due" && sub.access_until) {
    tone = "border-red-500/40 bg-red-500/[0.08] text-red-900";
    text = t("A payment failed. {plan} stays on until {date} while your bank or card is retried.", { plan: sub.plan_name, date: formatDate(sub.access_until) });
    action = t("View billing");
  } else {
    return null;
  }
  return (
    <div className={cn("mb-6 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm", tone)} data-testid="billing-banner">
      <Sparkles className="size-4 shrink-0" />
      <p className={cn("min-w-0 flex-1", short && "hidden sm:block")}>{text}</p>
      {short && <p className="min-w-0 flex-1 sm:hidden">{short}</p>}
      <Link to="/app/settings?tab=billing" className="text-xs font-medium underline-offset-4 hover:underline" data-testid="billing-banner-action">{action}</Link>
    </div>
  );
}

export default function AppShell() {
  const { t } = useT();
  useDocumentLanguage();
  useLimeNight();
  const me = useMe();
  if (me.isPending) {
    return (
      <div className="grid min-h-screen place-items-center bg-app" data-testid="app-auth-loading">
        <Loader2 className="size-6 animate-spin text-brand-600" />
      </div>
    );
  }
  if (me.isError) return <div className="min-h-screen bg-app p-8" data-testid="session-unavailable"><Logo /><p className="mt-8 text-sm text-neutral-700" data-testid="session-unavailable-message">{t("We couldn't reach your secure session. Your private data remains hidden.")}</p><button onClick={() => me.refetch()} className="mt-4 text-brand-700" data-testid="session-retry">{t("Try again")}</button></div>;
  if (!me.data) return <Navigate to="/login" replace />;
  const org = me.data.organization;
  const orgMeta = [stateName(org.state_code), org.fy_label, org.gstin ? `GSTIN ${org.gstin}` : t("GSTIN not added")].filter(Boolean).join(" · ");
  // Under the business's name in the menu: what kind of business and where ("Retail shop · Tamil Nadu").
  const kind = businessTypes.find((b) => b.value === org.business_type)?.label;
  const orgKind = [kind ? t(kind) : "", stateName(org.state_code)].filter(Boolean).join(" · ");
  return <ShellLayout key={`${me.data.user.id}:${org.id}`} orgName={org.name} orgMeta={orgMeta} orgKind={orgKind} userName={me.data.user.name} userEmail={me.data.user.email} emailVerified={me.data.user.email_verified} />;
}

function VerifyBanner({ email }: { email: string }) {
  const { t, tx } = useT();
  const resend = useMutation({
    mutationFn: () => apiPost<MessageOut>("/auth/resend-verification"),
    onSuccess: (d) => toast.success(t(d.message)),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="mx-auto mb-6 flex max-w-[1400px] flex-wrap items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-4 py-3 text-sm text-amber-900" data-testid="verify-email-banner">
      <MailWarning className="size-4 shrink-0 text-amber-700" />
      <p className="min-w-0 flex-1" data-testid="verify-email-message">{tx("Verify {email} to create another business, invite teammates, or join a team. Check your inbox, or request a fresh link.", { email: <b className="font-medium">{email}</b> })}</p>
      <button type="button" disabled={resend.isPending} onClick={() => resend.mutate()} className="text-xs font-medium text-amber-700 transition-colors hover:text-amber-800 disabled:opacity-60" data-testid="verify-email-resend">
        {resend.isPending ? t("Sending…") : t("Resend email")}
      </button>
    </div>
  );
}

function ShellLayout({ orgName, orgMeta, orgKind, userName, userEmail, emailVerified }: { orgName: string; orgMeta: string; orgKind: string; userName: string; userEmail: string; emailVerified: boolean }) {
  const { t } = useT();
  const meQuery = useMe();
  const role = meQuery.data?.user.role;
  const roleLabel = role ? t(ROLE_LABEL[role]) : "";
  // Ctrl K (⌘K on a Mac) jumps to the search box, as the hint inside it says.
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && searchRef.current && searchRef.current.offsetParent !== null) {
        e.preventDefault();
        searchRef.current.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const organization = meQuery.data?.organization;
  const refetchMe = meQuery.refetch;
  useEffect(() => {
    const onSuspended = () => { void refetchMe(); };
    window.addEventListener("mx:suspended", onSuspended);
    return () => window.removeEventListener("mx:suspended", onSuspended);
  }, [refetchMe]);
  // Once the dashboard is on screen: fetch the security token for saves, then the other pages' code while idle,
  // so the first save and the first visit to each page don't wait for a download.
  useEffect(() => {
    warmCsrf();
    prefetchPages(["customers", "finance", "assistant", "settings"], ["overview", "reports", "automations", "analytics", "support"]);
  }, []);
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState("");
  const location = useLocation();
  const navigate = useNavigate();
  const navActive = useNavActive();

  const signOut = () => {
    void endSession("/login").catch((e) => toast.error(errorMessage(e, 'Sign-out failed. Please try again.')));
  };

  return (
    // Animations inside the app follow the device's "reduce motion" setting.
    <MotionConfig reducedMotion="user">
    <div className="flex min-h-screen bg-app">
      <LanguageSync />
      {/* Desktop / tablet menu (Lime Night): Graphite, the logo, your business, the six places, then help and you.
          Tablets always get the narrow rail; desktops can collapse to it. */}
      <aside
        data-testid="app-sidebar"
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col gap-5 overflow-y-auto border-r border-menu-line bg-abyss py-5 text-menu-text transition-[width] duration-300 ease-out md:flex",
          collapsed ? "w-20 px-3" : "w-20 px-3 lg:w-64 lg:px-3.5",
        )}
      >
        <div className={cn("flex flex-col items-center gap-3", !collapsed && "lg:flex-row lg:justify-between lg:px-1.5")}>
          <div className={cn(collapsed ? "hidden" : "hidden lg:block")}><Logo to="/app/overview" onDark /></div>
          <Link to="/app/overview" aria-label="MAXIMUMOS" className={cn("rounded-lg", collapsed ? "block" : "lg:hidden")}><BrandMark className="size-8" /></Link>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            data-testid="sidebar-collapse-toggle"
            aria-label={collapsed ? t("Expand menu") : t("Collapse")}
            title={collapsed ? t("Expand menu") : t("Collapse")}
            className="hidden size-9 place-items-center rounded-[10px] text-menu-muted transition-colors duration-200 hover:bg-white/[0.05] hover:text-white lg:grid"
          >
            {collapsed ? <PanelLeftOpen className="size-[18px]" /> : <PanelLeftClose className="size-[18px]" />}
          </button>
        </div>
        <div className="flex justify-center lg:hidden"><OrganizationSwitcher name={orgName} variant="rail" testId="organization-switcher-rail" /></div>
        <div className="hidden lg:block">
          {collapsed
            ? <div className="flex justify-center"><OrganizationSwitcher name={orgName} variant="rail" testId="organization-switcher-collapsed" /></div>
            : <OrganizationSwitcher name={orgName} subtitle={orgKind} variant="card" />}
        </div>
        <div className="lg:hidden"><NavItems collapsed prefix="sidebar-rail" /></div>
        <div className="hidden lg:block"><NavItems collapsed={collapsed} prefix="sidebar" /></div>
        <div className="flex-1" />
        <div className="lg:hidden"><SidebarFooter collapsed prefix="sidebar-rail" userName={userName} roleLabel={roleLabel} onSignOut={signOut} /></div>
        <div className="hidden lg:block"><SidebarFooter collapsed={collapsed} prefix="sidebar-full" userName={userName} roleLabel={roleLabel} onSignOut={signOut} /></div>
      </aside>

      {/* Phone menu: the same as the desktop one, sliding in from the left. */}
      <Sheet open={drawer} onOpenChange={setDrawer}>
        <SheetContent side="left" className="flex w-[19rem] flex-col gap-5 overflow-y-auto border-menu-line bg-abyss p-4 text-menu-text [&_[data-slot=sheet-close]]:text-menu-text [&_[data-slot=sheet-close]]:hover:bg-white/10 [&_[data-slot=sheet-close]]:hover:text-white" data-testid="mobile-nav-drawer">
          <SheetTitle className="sr-only">{t("Navigation")}</SheetTitle>
          <div className="mt-1 px-1.5"><Logo to="/app/overview" onDark /></div>
          <OrganizationSwitcher name={orgName} subtitle={orgKind} variant="card" testId="organization-switcher-drawer" />
          <NavItems collapsed={false} prefix="drawer" onNavigate={() => setDrawer(false)} />
          <div className="flex-1" />
          <SidebarFooter collapsed={false} prefix="drawer" onNavigate={() => setDrawer(false)} userName={userName} roleLabel={roleLabel} onSignOut={signOut} />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar: the business and its details on the left; search, language and notifications on the right.
            Phones show the menu button and the logo instead (the business is in the menu). */}
        <header className="sticky top-0 z-30 flex min-h-16 items-center gap-2 border-b border-neutral-200 bg-canvas px-3 py-2.5 sm:gap-3 sm:px-6 lg:px-10">
          <button
            type="button"
            className="grid size-11 place-items-center rounded-xl text-neutral-900 transition-colors duration-200 hover:bg-white/[0.05] md:hidden"
            onClick={() => setDrawer(true)}
            data-testid="mobile-menu-button"
            aria-label={t("Open menu")}
          >
            <Menu className="size-[22px]" />
          </button>
          <div className="min-w-0 md:hidden"><Logo to="/app/overview" onDark /></div>
          <div className="hidden min-w-0 md:block">
            <p className="truncate text-[15px] font-semibold text-neutral-900" data-testid="header-business-name">{orgName}</p>
            {orgMeta && <p className="truncate text-xs text-neutral-500" data-testid="topbar-org-meta">{orgMeta}</p>}
          </div>
          <div className="ml-auto flex items-center gap-2">
            {/* Accountants can't open Customers, so the box would lead nowhere for them. */}
            {role !== "accountant" && <form
              role="search"
              className="relative hidden md:block"
              onSubmit={(e) => { e.preventDefault(); if (search.trim()) navigate(`/app/customers?q=${encodeURIComponent(search.trim())}`); }}
            >
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-[18px] -translate-y-1/2 text-neutral-500" aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label={t("Search customers")}
                placeholder={t("Search customers…")}
                data-testid="topbar-search-input"
                className="h-11 w-60 rounded-xl border border-neutral-200 bg-surface pl-11 pr-3 text-[15px] text-neutral-900 placeholder:text-neutral-500 outline-none transition-[border-color,box-shadow] duration-200 focus:border-brand-500 focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-brand-500)_16%,transparent)] lg:w-[22rem] lg:pr-16"
              />
              <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded-md border border-neutral-300 px-1.5 py-px font-mono text-xs text-neutral-500 lg:block" aria-hidden="true">Ctrl K</kbd>
            </form>}
            <LanguageMenu />
            <NotificationBell />
          </div>
        </header>

        <main className="relative flex-1 px-4 pb-28 pt-6 sm:px-6 md:pb-12 md:pt-9 lg:px-10">
          {/* Lime light and a faint grid behind the top of every page (still, never moving). */}
          <div className="page-glow" aria-hidden="true" />
          <div className="relative">
            <AnnouncementBanner />
            {!emailVerified && <VerifyBanner email={userEmail} />}
            {!organization?.suspended && <BillingBanner />}
            {/* Enter-only transition: an exit animation would render the next route's <Outlet /> inside the leaving node. */}
            <div key={location.pathname} className="page-enter mx-auto max-w-[1400px]">
              {organization?.suspended && location.pathname !== '/app/support' ? <SuspendedNotice message={organization.suspended_message ?? ''} /> : role === 'accountant' && location.pathname === '/app/customers' ? <div className="rounded-xl border border-neutral-200 bg-surface p-6" data-testid="customers-role-restricted"><h1 className="text-xl text-neutral-900" data-testid="customers-role-title">{t("Customer changes are restricted")}</h1><p className="mt-2 text-sm text-neutral-600" data-testid="customers-role-description">{t("Your Accountant role can view customers for invoice selection. Customer changes remain limited to business managers; finance tools are available in Finance.")}</p></div> : <Outlet />}
            </div>
          </div>
        </main>
      </div>

      {/* Phone bar: four places and More; the one you're on sits in a lime pill. */}
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-neutral-200 bg-abyss px-1.5 pb-[env(safe-area-inset-bottom)] md:hidden" data-testid="mobile-bottom-nav" aria-label={t("Navigation")}>
        {NAV.slice(0, 4).map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            data-testid={`bottom-nav-${n.id}`}
            className={({ isActive }) => cn("flex min-h-[62px] min-w-0 flex-col items-center justify-center gap-1 px-0.5 pb-2 pt-1.5 text-xs transition-colors duration-200", navActive(n, isActive) ? "font-semibold text-brand-500" : "font-medium text-neutral-600")}
          >
            {({ isActive }) => (
              <>
                <span className={cn("grid h-7 w-12 place-items-center rounded-full transition-colors duration-200", navActive(n, isActive) && "bg-brand-100")}><n.icon className="size-5" /></span>
                <span className="line-clamp-2 max-w-full text-center leading-[1.15]">{t(n.short ?? n.label)}</span>
              </>
            )}
          </NavLink>
        ))}
        <button type="button" onClick={() => setDrawer(true)} data-testid="bottom-nav-more" className="flex min-h-[62px] min-w-0 flex-col items-center justify-center gap-1 px-0.5 pb-2 pt-1.5 text-xs font-medium text-neutral-600 transition-colors duration-200 hover:text-neutral-900">
          <span className="grid h-7 w-12 place-items-center rounded-full"><MoreHorizontal className="size-5" /></span>
          <span className="line-clamp-2 max-w-full text-center leading-[1.15]">{t("More")}</span>
        </button>
      </nav>
    </div>
    </MotionConfig>
  );
}
