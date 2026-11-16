import { useState, useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiPost, warmCsrf } from "@/lib/api";
import { prefetchPages } from "@/lib/pages";
import { MotionConfig } from "motion/react";
import type { MessageOut } from "@/lib/auth";
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { PHASE_LABEL, trialPlansOf, usePlans, useSubscription } from "@/lib/billing";
import {
  LayoutDashboard, Bot, Users, Wallet, BarChart3, Workflow, FileText, Settings, Search,
  PanelLeftClose, PanelLeftOpen, Menu, BookOpen, LogOut, MoreHorizontal, Loader2, MailWarning, Sparkles, LifeBuoy, Megaphone, ShieldAlert,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BrandMark, Logo } from "@/components/common";
import { cn } from "@/lib/utils";
import { usePlatformStatus } from "@/lib/platform";
import { NotificationBell } from "./NotificationBell";
import { ROLE_LABEL, errorMessage, useMe } from "@/lib/auth";
import { endSession } from "@/lib/session";
import { formatDate, initials } from "@/lib/format";
import { stateName } from "@/components/fields";
import { toast } from "sonner";
import { OrganizationSwitcher } from './OrganizationControls';
import { daysText, msg, useT } from "@/lib/i18n";
import { LanguageMenu, LanguageSync } from "./LanguageMenu";
import { useDocumentLanguage } from "@/lib/language";

// Labels are translated where they're shown. These names must match backend/lib/languages.py SCREENS, which the
// AI assistant uses to point people to a screen in their language.
export interface NavItem { to: string; label: string; short?: string; icon: LucideIcon; id: string }
export const NAV: NavItem[] = [
  { to: "/app/overview", label: msg("Overview"), icon: LayoutDashboard, id: "overview" },
  { to: "/app/assistant", label: msg("AI Assistant"), short: msg("Assistant"), icon: Bot, id: "ai-assistant" },
  { to: "/app/customers", label: msg("Customers"), icon: Users, id: "customers" },
  { to: "/app/finance", label: msg("Finance"), icon: Wallet, id: "finance" },
  { to: "/app/analytics", label: msg("Sales Analytics"), icon: BarChart3, id: "sales-analytics" },
  { to: "/app/automations", label: msg("Automations"), icon: Workflow, id: "automations" },
  { to: "/app/reports", label: msg("Reports"), icon: FileText, id: "reports" },
  { to: "/app/settings", label: msg("Settings"), icon: Settings, id: "settings" },
];

function NavItems({ collapsed, prefix, onNavigate }: { collapsed: boolean; prefix: string; onNavigate?: () => void }) {
  const { t } = useT();
  return (
    <nav className="flex flex-col gap-1">
      {NAV.map((n) => (
        <NavLink
          key={n.to}
          to={n.to}
          onClick={onNavigate}
          title={collapsed ? t(n.label) : undefined}
          data-testid={`${prefix}-nav-${n.id}`}
          className={({ isActive }) =>
            cn(
              "group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors duration-200",
              collapsed && "justify-center px-0",
              isActive ? "bg-white/[0.06] text-white [&_svg]:text-mint-300" : "text-neutral-400 hover:bg-white/[0.04] hover:text-neutral-100",
            )
          }
        >
          {({ isActive }) => (
            <>
              {isActive && <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-mint-400" />}
              <n.icon className="size-[18px] shrink-0" />
              {!collapsed && <span className="truncate">{t(n.label)}</span>}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

function SidebarFooter({ collapsed, prefix, onNavigate }: { collapsed: boolean; prefix: string; onNavigate?: () => void }) {
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2 border-t border-neutral-800 pt-4">
      <NavLink
        to="/app/support"
        onClick={onNavigate}
        data-testid={`${prefix}-nav-support`}
        title={collapsed ? t("Help & support") : undefined}
        className={({ isActive }) => cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-raised hover:text-neutral-100", isActive ? "bg-raised text-neutral-100" : "text-neutral-400", collapsed && "justify-center px-0")}
      >
        <LifeBuoy className="size-[18px]" />
        {!collapsed && <span>{t("Help & support")}</span>}
      </NavLink>
      <NavLink
        to="/blueprint"
        onClick={onNavigate}
        data-testid={`${prefix}-nav-blueprint`}
        title={collapsed ? t("Blueprint") : undefined}
        className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-neutral-400 transition-colors hover:bg-raised hover:text-neutral-100", collapsed && "justify-center px-0")}
      >
        <BookOpen className="size-[18px]" />
        {!collapsed && <span>{t("Blueprint")} v3.1</span>}
      </NavLink>
      {!collapsed && <SidebarPlanCard onNavigate={onNavigate} prefix={prefix} />}
    </div>
  );
}

function SidebarPlanCard({ onNavigate, prefix }: { onNavigate?: () => void; prefix: string }) {
  const { t } = useT();
  const sub = useSubscription().data;
  const catalog = usePlans().data;
  if (!sub) return null;
  const firstTrial = trialPlansOf(catalog)[0];
  const line = sub.phase === "trial"
    ? t("{days} left", { days: daysText(t, sub.trial_days_left ?? 0) }) + (sub.autopay_status === "authorized" ? ` · ${t("autopay on")}` : "")
    : sub.phase === "free" ? (!sub.can_start_trial ? t("Upgrade any time") : catalog?.launch_offer ? t("Launch offer: 1 month free") : firstTrial ? t("Try {plan} free for {n} days", { plan: firstTrial.name, n: firstTrial.trial_days }) : t("Upgrade any time"))
    : sub.phase === "active" && sub.next_charge_at ? t("Renews {date}", { date: formatDate(sub.next_charge_at) })
    : sub.phase === "complimentary" && sub.comp_until ? t("Free until {date}", { date: formatDate(sub.comp_until) })
    : t(PHASE_LABEL[sub.phase]);
  return (
    <Link to="/app/settings?tab=billing" onClick={onNavigate} data-testid={`${prefix}-plan-card`} className={cn("block rounded-xl border p-3 transition-colors hover:border-neutral-600", sub.phase === "trial" ? "border-teal-500/40 bg-teal-500/[0.08]" : "border-neutral-800 bg-gradient-to-br from-mint-500/[0.07] to-teal-500/[0.07]")}>
      <p className="text-xs font-medium text-neutral-200">{t(sub.phase === "trial" ? "{plan} trial" : "{plan} plan", { plan: sub.plan_name })}</p>
      <p className="mt-0.5 text-[11px] text-neutral-400">{line}</p>
    </Link>
  );
}

/** The banner MAXIMUMOS sets in the admin console (maintenance, news). */
function AnnouncementBanner() {
  const status = usePlatformStatus().data;
  const a = status?.announcement;
  if (!a) return null;
  return (
    <div className={cn("mx-auto mb-6 flex max-w-[1400px] items-start gap-3 rounded-xl border px-4 py-3 text-sm", a.tone === "warning" ? "border-amber-500/40 bg-amber-500/[0.08] text-amber-100" : "border-mint-500/30 bg-mint-500/[0.06] text-mint-100")} data-testid="announcement-banner">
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
      <ShieldAlert className="size-7 text-red-300" />
      <h1 className="mt-3 text-xl font-semibold text-white">{t("This business is suspended")}</h1>
      <p className="mt-2 max-w-2xl text-sm text-neutral-300">{message || t("MAXIMUMOS has paused this business while we look into something. Your data is safe and nothing has been deleted.")}</p>
      <p className="mt-2 max-w-2xl text-sm text-neutral-400">{t("While it's suspended, reminders and other automatic emails are paused and customer payment pages are offline. You can still switch to another business or sign out.")}</p>
      <Link to="/app/support" className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-mint-400 px-4 py-2 text-sm font-medium text-canvas hover:bg-mint-300" data-testid="suspended-contact-support"><LifeBuoy className="size-4" /> {t("Contact support")}</Link>
    </div>
  );
}

/** Owner-facing trial / payment nudges. Never shown to members who can't act on them. */
function BillingBanner() {
  const { t } = useT();
  const sub = useSubscription().data;
  if (!sub?.can_manage) return null;
  let tone = "", text = "", action = "";
  if (sub.phase === "trial" && sub.autopay_status !== "authorized" && sub.trial_ends_at) {
    const urgent = (sub.trial_days_left ?? 0) <= 3;
    tone = urgent ? "border-amber-500/40 bg-amber-500/[0.08] text-amber-100" : "border-teal-500/30 bg-teal-500/[0.07] text-teal-100";
    text = t("Your {plan} trial ends on {date} ({days} left). Set up autopay to keep it — or do nothing and you'll move to Free.", { plan: sub.plan_name, date: formatDate(sub.trial_ends_at), days: daysText(t, sub.trial_days_left ?? 0) });
    action = t("Set up autopay");
  } else if (sub.phase === "past_due" && sub.access_until) {
    tone = "border-red-500/40 bg-red-500/[0.08] text-red-100";
    text = t("A payment failed. {plan} stays on until {date} while your bank or card is retried.", { plan: sub.plan_name, date: formatDate(sub.access_until) });
    action = t("View billing");
  } else {
    return null;
  }
  return (
    <div className={cn("mb-6 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm", tone)} data-testid="billing-banner">
      <Sparkles className="size-4 shrink-0" />
      <p className="min-w-[12rem] flex-1">{text}</p>
      <Link to="/app/settings?tab=billing" className="text-xs font-medium underline-offset-4 hover:underline" data-testid="billing-banner-action">{action}</Link>
    </div>
  );
}

export default function AppShell() {
  const { t } = useT();
  useDocumentLanguage();
  const me = useMe();
  const organization = me.data?.organization;
  const orgMeta = organization
    ? [stateName(organization.state_code), organization.fy_label, organization.gstin ? `GSTIN ${organization.gstin}` : t("GSTIN not added")].filter(Boolean).join(" · ")
    : "";
  if (me.isPending) {
    return (
      <div className="grid min-h-screen place-items-center bg-app" data-testid="app-auth-loading">
        <Loader2 className="size-6 animate-spin text-mint-400" />
      </div>
    );
  }
  if (me.isError) return <div className="min-h-screen bg-app p-8" data-testid="session-unavailable"><Logo /><p className="mt-8 text-sm text-neutral-300" data-testid="session-unavailable-message">{t("We couldn't reach your secure session. Your private data remains hidden.")}</p><button onClick={() => me.refetch()} className="mt-4 text-mint-300" data-testid="session-retry">{t("Try again")}</button></div>;
  if (!me.data) return <Navigate to="/login" replace />;
  return <ShellLayout key={`${me.data.user.id}:${me.data.organization.id}`} orgName={me.data.organization.name} orgMeta={orgMeta} userName={me.data.user.name} userEmail={me.data.user.email} emailVerified={me.data.user.email_verified} />;
}

function VerifyBanner({ email }: { email: string }) {
  const { t, tx } = useT();
  const resend = useMutation({
    mutationFn: () => apiPost<MessageOut>("/auth/resend-verification"),
    onSuccess: (d) => toast.success(t(d.message)),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="mx-auto mb-6 flex max-w-[1400px] flex-wrap items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-4 py-3 text-sm text-amber-100" data-testid="verify-email-banner">
      <MailWarning className="size-4 shrink-0 text-amber-300" />
      <p className="min-w-0 flex-1" data-testid="verify-email-message">{tx("Verify {email} to create another business, invite teammates, or join a team. Check your inbox, or request a fresh link.", { email: <b className="font-medium">{email}</b> })}</p>
      <button type="button" disabled={resend.isPending} onClick={() => resend.mutate()} className="text-xs font-medium text-amber-300 transition-colors hover:text-amber-200 disabled:opacity-60" data-testid="verify-email-resend">
        {resend.isPending ? t("Sending…") : t("Resend email")}
      </button>
    </div>
  );
}

function ShellLayout({ orgName, orgMeta, userName, userEmail, emailVerified }: { orgName: string; orgMeta: string; userName: string; userEmail: string; emailVerified: boolean }) {
  const { t } = useT();
  const meQuery = useMe();
  const role = meQuery.data?.user.role;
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

  const signOut = () => {
    void endSession("/login").catch((e) => toast.error(errorMessage(e, 'Sign-out failed. Please try again.')));
  };

  return (
    // Animations inside the app follow the device's "reduce motion" setting.
    <MotionConfig reducedMotion="user">
    <div className="flex min-h-screen bg-app">
      <LanguageSync />
      {/* Desktop / tablet sidebar */}
      <aside
        data-testid="app-sidebar"
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col justify-between border-r border-neutral-800/80 bg-sidebar py-4 transition-[width] duration-300 ease-out md:flex",
          collapsed ? "w-20 px-3" : "w-20 px-3 lg:w-64 lg:px-4",
        )}
      >
        <div className="flex flex-col gap-6">
          <div className={cn("flex items-center", collapsed ? "justify-center" : "justify-center lg:justify-between")}>
            <div className={cn(collapsed ? "hidden" : "hidden lg:block")}><Logo to="/app/overview" /></div>
            <div className={cn(collapsed ? "block" : "lg:hidden")}>
              <BrandMark className="size-8" />
            </div>
          </div>
          {/* Tablet always rail; desktop toggles */}
          <div className="lg:hidden"><NavItems collapsed prefix="sidebar-rail" /></div>
          <div className="hidden lg:block"><NavItems collapsed={collapsed} prefix="sidebar" /></div>
        </div>
        <div>
          <div className="lg:hidden"><SidebarFooter collapsed prefix="sidebar-rail" /></div>
          <div className="hidden lg:block"><SidebarFooter collapsed={collapsed} prefix="sidebar-full" /></div>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            data-testid="sidebar-collapse-toggle"
            className="mt-3 hidden w-full items-center justify-center gap-2 rounded-lg py-2 text-xs text-neutral-500 transition-colors hover:bg-raised hover:text-neutral-200 lg:flex"
          >
            {collapsed ? <PanelLeftOpen className="size-4" /> : <><PanelLeftClose className="size-4" /> {t("Collapse")}</>}
          </button>
        </div>
      </aside>

      {/* Mobile drawer */}
      <Sheet open={drawer} onOpenChange={setDrawer}>
        <SheetContent side="left" className="w-72 border-neutral-800 bg-sidebar p-4" data-testid="mobile-nav-drawer">
          <SheetTitle className="sr-only">{t("Navigation")}</SheetTitle>
          <div className="mb-6 mt-1"><Logo to="/app/overview" /></div>
          <NavItems collapsed={false} prefix="drawer" onNavigate={() => setDrawer(false)} />
          <div className="mt-6"><SidebarFooter collapsed={false} prefix="drawer" onNavigate={() => setDrawer(false)} /></div>
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-neutral-800 bg-canvas/95 px-4 sm:px-6 md:bg-canvas/85 md:backdrop-blur-md">
          <button
            type="button"
            className="grid size-9 place-items-center rounded-lg border border-neutral-800 text-neutral-300 md:hidden"
            onClick={() => setDrawer(true)}
            data-testid="mobile-menu-button"
            aria-label={t("Open menu")}
          >
            <Menu className="size-4" />
          </button>
          <div className="min-w-0">
            <OrganizationSwitcher name={orgName} />
            <p className="hidden truncate text-[11px] text-neutral-500 sm:block" data-testid="topbar-org-meta">{orgMeta}</p>
          </div>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            {/* Accountants can't open Customers, so the box would lead nowhere for them. */}
            {role !== "accountant" && <div className="relative hidden md:block">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-neutral-500" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && search.trim()) navigate(`/app/customers?q=${encodeURIComponent(search.trim())}`);
                }}
                aria-label={t("Search customers")}
                placeholder={t("Search customers…")}
                data-testid="topbar-search-input"
                className="h-9 w-56 rounded-lg border border-neutral-800 bg-surface pl-9 pr-3 text-sm text-neutral-200 placeholder:text-neutral-500 outline-none transition-[border-color,width] duration-200 focus:w-72 focus:border-mint-500/60 lg:w-64"
              />
            </div>}
            <LanguageMenu />
            <NotificationBell />
            <DropdownMenu>
              <DropdownMenuTrigger
                data-testid="user-menu-button"
                className="grid size-9 place-items-center rounded-full bg-mint-400/15 text-xs font-semibold text-mint-100 ring-1 ring-mint-400/30"
              >
                {initials(userName)}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 border-neutral-800 bg-sunken">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="flex flex-col text-xs text-neutral-400" data-testid="user-menu-identity"><span className="text-neutral-200">{userName} · {role ? t(ROLE_LABEL[role]) : ""}</span><span className="truncate">{userEmail}</span></DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem data-testid="user-menu-settings" onClick={() => navigate("/app/settings")}><Settings className="size-4" /> {t("Settings")}</DropdownMenuItem>
                <DropdownMenuItem data-testid="user-menu-support" onClick={() => navigate("/app/support")}><LifeBuoy className="size-4" /> {t("Help & support")}</DropdownMenuItem>
                <DropdownMenuItem data-testid="user-menu-blueprint" onClick={() => navigate("/blueprint")}><BookOpen className="size-4" /> {t("Blueprint")}</DropdownMenuItem>
                <DropdownMenuItem data-testid="user-menu-signout" onClick={signOut}><LogOut className="size-4" /> {t("Sign out")}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className="flex-1 px-4 pb-28 pt-6 sm:px-6 md:pb-10 lg:px-8">
          <AnnouncementBanner />
          {!emailVerified && <VerifyBanner email={userEmail} />}
          {!organization?.suspended && <BillingBanner />}
          {/* Enter-only transition: an exit animation would render the next route's <Outlet /> inside the leaving node. */}
          <div key={location.pathname} className="page-enter mx-auto max-w-[1400px]">
            {organization?.suspended && location.pathname !== '/app/support' ? <SuspendedNotice message={organization.suspended_message ?? ''} /> : role === 'accountant' && location.pathname === '/app/customers' ? <div className="rounded-xl border border-neutral-800 bg-surface p-6" data-testid="customers-role-restricted"><h1 className="text-xl text-white" data-testid="customers-role-title">{t("Customer changes are restricted")}</h1><p className="mt-2 text-sm text-neutral-400" data-testid="customers-role-description">{t("Your Accountant role can view customers for invoice selection. Customer changes remain limited to business managers; finance tools are available in Finance.")}</p></div> : <Outlet />}
          </div>
        </main>
      </div>

      {/* Mobile bottom nav */}
      <nav className="glass fixed inset-x-3 bottom-3 z-40 flex items-center justify-around rounded-2xl px-1 py-1.5 md:hidden" data-testid="mobile-bottom-nav">
        {NAV.slice(0, 4).map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            data-testid={`bottom-nav-${n.id}`}
            className={({ isActive }) => cn("flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] transition-colors", isActive ? "text-mint-300" : "text-neutral-400")}
          >
            <n.icon className="size-5" />
            {t(n.short ?? n.label)}
          </NavLink>
        ))}
        <button type="button" onClick={() => setDrawer(true)} data-testid="bottom-nav-more" className="flex flex-1 flex-col items-center gap-0.5 py-1.5 text-[10px] text-neutral-400">
          <MoreHorizontal className="size-5" /> {t("More")}
        </button>
      </nav>
    </div>
    </MotionConfig>
  );
}
