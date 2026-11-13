import { useEffect } from "react";
import { Navigate, NavLink, Outlet, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Activity, Bot, Building2, FileClock, Gauge, IndianRupee, LifeBuoy, Loader2, LogOut, Rocket, Settings2, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ApiError } from "@/lib/api";
import { ADMIN_KEY, adminPost, can, useAdminMe } from "@/lib/admin";
import type { AdminRole } from "@/lib/admin";
import { formatDateTimeIST } from "@/lib/format";
import { cn } from "@/lib/utils";

interface Item { to: string; label: string; icon: LucideIcon; id: string; show: (role: AdminRole) => boolean }
const ITEMS: Item[] = [
  { to: "/admin", label: "Dashboard", icon: Gauge, id: "dashboard", show: () => true },
  { to: "/admin/businesses", label: "Businesses", icon: Building2, id: "businesses", show: () => true },
  { to: "/admin/users", label: "Users", icon: Users, id: "users", show: () => true },
  { to: "/admin/revenue", label: "Revenue", icon: IndianRupee, id: "revenue", show: (r) => can(r, "revenue") },
  { to: "/admin/ai", label: "AI usage", icon: Bot, id: "ai", show: () => true },
  { to: "/admin/support", label: "Support", icon: LifeBuoy, id: "support", show: (r) => can(r, "support") },
  { to: "/admin/health", label: "System health", icon: Activity, id: "health", show: () => true },
  { to: "/admin/launch", label: "Launch checklist", icon: Rocket, id: "launch", show: (r) => can(r, "settings") },
  { to: "/admin/settings", label: "Settings", icon: Settings2, id: "settings", show: (r) => can(r, "settings") },
  { to: "/admin/audit", label: "Audit log", icon: FileClock, id: "audit", show: (r) => can(r, "audit") },
];

/** Layout of the admin console: amber accents so it is never mistaken for a business's own app. */
export default function AdminShell() {
  const me = useAdminMe();
  const navigate = useNavigate();
  const qc = useQueryClient();
  useEffect(() => { document.title = "Admin console · MAXIMUMOS"; }, []);

  if (me.isPending) return <div className="grid min-h-screen place-items-center bg-[#0B0F19]"><Loader2 className="size-6 animate-spin text-amber-300" /></div>;
  if (me.isError) {
    const blocked = me.error instanceof ApiError && me.error.status === 403;
    return <div className="min-h-screen bg-[#0B0F19] p-8 text-sm text-slate-300" data-testid="admin-unavailable">{blocked ? "The admin console is not available from this network." : "The admin console couldn't load. Please refresh."}</div>;
  }
  if (!me.data) return <Navigate to="/admin/login" replace />;
  const admin = me.data;
  const signOut = async () => {
    await adminPost("/auth/logout").catch(() => undefined);
    qc.removeQueries({ queryKey: ADMIN_KEY });
    navigate("/admin/login", { replace: true });
  };
  const items = ITEMS.filter((i) => i.show(admin.role));

  return (
    <div className="flex min-h-screen flex-col bg-[#0B0F19] md:flex-row" data-testid="admin-shell">
      <aside className="border-b border-slate-800 bg-[#0E1424] md:sticky md:top-0 md:h-screen md:w-60 md:shrink-0 md:border-b-0 md:border-r">
        <div className="flex items-center gap-2 px-4 py-4">
          <span className="grid size-8 place-items-center rounded-lg bg-amber-400 font-heading font-bold text-[#0B0F19]">M</span>
          <div>
            <p className="font-heading text-sm font-semibold text-white">MAXIMUMOS</p>
            <p className="text-[10px] uppercase tracking-widest text-amber-300">Admin console</p>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:overflow-visible" data-testid="admin-nav">
          {items.map((i) => (
            <NavLink key={i.id} to={i.to} end={i.to === "/admin"} data-testid={`admin-nav-${i.id}`}
              className={({ isActive }) => cn("flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors", isActive ? "bg-amber-400/10 text-amber-100" : "text-slate-400 hover:bg-[#141D33] hover:text-slate-100")}>
              <i.icon className="size-4" /> {i.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3 sm:px-6">
          <p className="text-xs text-slate-400">Signed in as <b className="text-slate-200" data-testid="admin-who">{admin.name || admin.email}</b> · <span className="text-amber-200" data-testid="admin-role">{admin.role_label}</span> · session ends {formatDateTimeIST(admin.expires_at)}</p>
          <button type="button" onClick={() => void signOut()} className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-100" data-testid="admin-signout"><LogOut className="size-3.5" /> Sign out</button>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6">
          <Outlet context={admin} />
        </main>
      </div>
    </div>
  );
}
