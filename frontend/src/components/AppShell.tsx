import { useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  LayoutDashboard, Bot, Users, Wallet, BarChart3, Workflow, FileText, Settings, Bell, Search,
  PanelLeftClose, PanelLeftOpen, Menu, BookOpen, LogOut, MoreHorizontal,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DemoBadge, Logo } from "@/components/common";
import { cn } from "@/lib/utils";
import { demoApi, notifications, useDemo } from "@/lib/demo-data";
import { toast } from "sonner";

export interface NavItem { to: string; label: string; icon: LucideIcon; id: string }
export const NAV: NavItem[] = [
  { to: "/app/overview", label: "Overview", icon: LayoutDashboard, id: "overview" },
  { to: "/app/assistant", label: "AI Assistant", icon: Bot, id: "ai-assistant" },
  { to: "/app/customers", label: "Customers", icon: Users, id: "customers" },
  { to: "/app/finance", label: "Finance", icon: Wallet, id: "finance" },
  { to: "/app/analytics", label: "Sales Analytics", icon: BarChart3, id: "sales-analytics" },
  { to: "/app/automations", label: "Automations", icon: Workflow, id: "automations" },
  { to: "/app/reports", label: "Reports", icon: FileText, id: "reports" },
  { to: "/app/settings", label: "Settings", icon: Settings, id: "settings" },
];

function NavItems({ collapsed, prefix, onNavigate }: { collapsed: boolean; prefix: string; onNavigate?: () => void }) {
  return (
    <nav className="flex flex-col gap-1">
      {NAV.map((n) => (
        <NavLink
          key={n.to}
          to={n.to}
          onClick={onNavigate}
          title={collapsed ? n.label : undefined}
          data-testid={`${prefix}-nav-${n.id}`}
          className={({ isActive }) =>
            cn(
              "group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-200",
              collapsed && "justify-center px-0",
              isActive ? "bg-[#1E293B] text-sky-300" : "text-slate-400 hover:bg-[#141D33] hover:text-slate-100",
            )
          }
        >
          {({ isActive }) => (
            <>
              {isActive && <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-sky-400" />}
              <n.icon className="size-[18px] shrink-0" />
              {!collapsed && <span className="truncate">{n.label}</span>}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

function SidebarFooter({ collapsed, prefix, onNavigate }: { collapsed: boolean; prefix: string; onNavigate?: () => void }) {
  return (
    <div className="flex flex-col gap-2 border-t border-slate-800 pt-4">
      <NavLink
        to="/blueprint"
        onClick={onNavigate}
        data-testid={`${prefix}-nav-blueprint`}
        title={collapsed ? "Blueprint" : undefined}
        className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-400 transition-colors hover:bg-[#141D33] hover:text-slate-100", collapsed && "justify-center px-0")}
      >
        <BookOpen className="size-[18px]" />
        {!collapsed && <span>Blueprint v3.1</span>}
      </NavLink>
      {!collapsed && (
        <div className="rounded-xl border border-slate-800 bg-gradient-to-br from-sky-500/[0.07] to-violet-500/[0.07] p-3">
          <p className="text-xs font-medium text-slate-200">Free plan</p>
          <p className="mt-0.5 text-[11px] text-slate-500">Upgrades open in Phase 7</p>
        </div>
      )}
    </div>
  );
}

export default function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState("");
  const org = useDemo("organization", demoApi.organization);
  const location = useLocation();
  const navigate = useNavigate();

  const signOut = () => {
    toast("Signed out of demo", { description: "No real session existed — real sign-in arrives in Phase 2." });
    navigate("/");
  };

  return (
    <div className="flex min-h-screen bg-[#0B0F19]">
      {/* Desktop / tablet sidebar */}
      <aside
        data-testid="app-sidebar"
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col justify-between border-r border-slate-800 bg-[#0E1424] py-4 transition-[width] duration-300 ease-out md:flex",
          collapsed ? "w-20 px-3" : "w-20 px-3 lg:w-64 lg:px-4",
        )}
      >
        <div className="flex flex-col gap-6">
          <div className={cn("flex items-center", collapsed ? "justify-center" : "justify-center lg:justify-between")}>
            <div className={cn(collapsed ? "hidden" : "hidden lg:block")}><Logo to="/app/overview" /></div>
            <div className={cn(collapsed ? "block" : "lg:hidden")}>
              <span className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-sky-400 to-violet-500 font-heading font-bold text-[#0B0F19]">M</span>
            </div>
          </div>
          {/* Tablet always rail; desktop toggles */}
          <div className="lg:hidden"><NavItems collapsed prefix="sidebar" /></div>
          <div className="hidden lg:block"><NavItems collapsed={collapsed} prefix="sidebar" /></div>
        </div>
        <div>
          <div className="lg:hidden"><SidebarFooter collapsed prefix="sidebar-rail" /></div>
          <div className="hidden lg:block"><SidebarFooter collapsed={collapsed} prefix="sidebar-full" /></div>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            data-testid="sidebar-collapse-toggle"
            className="mt-3 hidden w-full items-center justify-center gap-2 rounded-lg py-2 text-xs text-slate-500 transition-colors hover:bg-[#141D33] hover:text-slate-200 lg:flex"
          >
            {collapsed ? <PanelLeftOpen className="size-4" /> : <><PanelLeftClose className="size-4" /> Collapse</>}
          </button>
        </div>
      </aside>

      {/* Mobile drawer */}
      <Sheet open={drawer} onOpenChange={setDrawer}>
        <SheetContent side="left" className="w-72 border-slate-800 bg-[#0E1424] p-4" data-testid="mobile-nav-drawer">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="mb-6 mt-1"><Logo to="/app/overview" /></div>
          <NavItems collapsed={false} prefix="drawer" onNavigate={() => setDrawer(false)} />
          <div className="mt-6"><SidebarFooter collapsed={false} prefix="drawer" onNavigate={() => setDrawer(false)} /></div>
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-slate-800 bg-[#0B0F19]/85 px-4 backdrop-blur-md sm:px-6">
          <button
            type="button"
            className="grid size-9 place-items-center rounded-lg border border-slate-800 text-slate-300 md:hidden"
            onClick={() => setDrawer(true)}
            data-testid="mobile-menu-button"
            aria-label="Open menu"
          >
            <Menu className="size-4" />
          </button>
          <div className="min-w-0">
            <p data-testid="topbar-business-name" className="truncate font-heading text-[15px] font-semibold text-slate-100">{org.name}</p>
            <p className="hidden truncate text-[11px] text-slate-500 sm:block">{org.city} · {org.fy_label} · GSTIN {org.gstin}</p>
          </div>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <div className="relative hidden md:block">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && search.trim()) toast("Search is a demo", { description: "Global search across your data arrives with the real database in Phase 2–3." });
                }}
                placeholder="Search customers, invoices…"
                data-testid="topbar-search-input"
                className="h-9 w-56 rounded-lg border border-slate-800 bg-[#111827] pl-9 pr-3 text-sm text-slate-200 placeholder:text-slate-500 outline-none transition-[border-color,width] duration-200 focus:w-72 focus:border-sky-500/60 lg:w-64"
              />
            </div>
            <DemoBadge className="hidden sm:inline-flex" />
            <DemoBadge compact className="sm:hidden" />
            <DropdownMenu>
              <DropdownMenuTrigger
                data-testid="notifications-button"
                className="relative grid size-9 place-items-center rounded-lg border border-slate-800 text-slate-300 transition-colors hover:border-slate-600 hover:text-white"
                aria-label="Notifications"
              >
                <Bell className="size-4" />
                <span className="absolute right-2 top-2 size-1.5 rounded-full bg-sky-400 animate-pulse-dot" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72 border-slate-800 bg-[#0F172A]">
                <DropdownMenuLabel className="text-xs text-slate-400">Notifications · sample</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {notifications.map((n) => (
                  <DropdownMenuItem key={n.id} data-testid={`notification-item-${n.id}`} className="flex flex-col items-start gap-0.5 py-2">
                    <span className="text-sm text-slate-100">{n.title}</span>
                    <span className="text-xs text-slate-500">{n.detail} · {n.at}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger
                data-testid="user-menu-button"
                className="grid size-9 place-items-center rounded-full bg-gradient-to-br from-sky-500/30 to-violet-500/30 text-xs font-semibold text-slate-100 ring-1 ring-slate-700"
              >
                AR
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 border-slate-800 bg-[#0F172A]">
                <DropdownMenuLabel className="text-xs text-slate-400">{org.owner_name} · Owner (sample)</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem data-testid="user-menu-settings" onClick={() => navigate("/app/settings")}><Settings className="size-4" /> Settings</DropdownMenuItem>
                <DropdownMenuItem data-testid="user-menu-blueprint" onClick={() => navigate("/blueprint")}><BookOpen className="size-4" /> Blueprint</DropdownMenuItem>
                <DropdownMenuItem data-testid="user-menu-signout" onClick={signOut}><LogOut className="size-4" /> Exit demo</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className="flex-1 px-4 pb-28 pt-6 sm:px-6 md:pb-10 lg:px-8">
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25, ease: "easeOut" }}
              className="mx-auto max-w-[1400px]"
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Mobile bottom nav */}
      <nav className="glass fixed inset-x-3 bottom-3 z-40 flex items-center justify-around rounded-2xl px-1 py-1.5 md:hidden" data-testid="mobile-bottom-nav">
        {NAV.slice(0, 4).map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            data-testid={`bottom-nav-${n.id}`}
            className={({ isActive }) => cn("flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] transition-colors", isActive ? "text-sky-300" : "text-slate-400")}
          >
            <n.icon className="size-5" />
            {n.label.replace("AI ", "")}
          </NavLink>
        ))}
        <button type="button" onClick={() => setDrawer(true)} data-testid="bottom-nav-more" className="flex flex-1 flex-col items-center gap-0.5 py-1.5 text-[10px] text-slate-400">
          <MoreHorizontal className="size-5" /> More
        </button>
      </nav>
    </div>
  );
}
