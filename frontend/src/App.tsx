import { lazy, Suspense } from "react";
import type { ComponentType } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import Landing from "@/pages/Landing";

// Every page except the landing page loads on demand, so a first visit downloads only what it shows.
const page = <T extends Record<string, unknown>>(load: () => Promise<T>, name: keyof T = "default") =>
  lazy(async () => ({ default: (await load())[name] as ComponentType }));

const Auth = lazy(() => import("@/pages/Auth"));
const Blueprint = page(() => import("@/pages/Blueprint"));
const ForgotPassword = page(() => import("@/pages/Recovery"), "ForgotPassword");
const ResetPassword = page(() => import("@/pages/Recovery"), "ResetPassword");
const VerifyEmail = page(() => import("@/pages/Recovery"), "VerifyEmail");
const JoinOrganization = page(() => import("@/pages/JoinOrganization"));
const Unsubscribe = page(() => import("@/pages/Unsubscribe"));
const Pay = page(() => import("@/pages/Pay"));
const Bill = page(() => import("@/pages/Bill"));
const ReportPrint = page(() => import("@/pages/ReportPrint"));
const Legal = page(() => import("@/pages/Legal"));
const AppShell = page(() => import("@/components/AppShell"));
const Overview = page(() => import("@/pages/app/Overview"));
const Assistant = page(() => import("@/pages/app/Assistant"));
const Customers = page(() => import("@/pages/app/Customers"));
const Finance = page(() => import("@/pages/app/Finance"));
const Analytics = page(() => import("@/pages/app/Analytics"));
const Automations = page(() => import("@/pages/app/Automations"));
const Reports = page(() => import("@/pages/app/Reports"));
const SupportPage = page(() => import("@/pages/app/Support"));
const SettingsPage = page(() => import("@/pages/app/Settings"));
const AdminShell = page(() => import("@/components/admin/AdminShell"));
const AdminLogin = page(() => import("@/pages/admin/AdminLogin"));
const AdminDashboard = page(() => import("@/pages/admin/AdminDashboard"));
const AdminBusinesses = page(() => import("@/pages/admin/AdminBusinesses"));
const AdminBusiness = page(() => import("@/pages/admin/AdminBusiness"));
const AdminUsers = page(() => import("@/pages/admin/AdminUsers"));
const AdminRevenue = page(() => import("@/pages/admin/AdminRevenue"));
const AdminAI = page(() => import("@/pages/admin/AdminAI"));
const AdminSupport = page(() => import("@/pages/admin/AdminSupport"));
const AdminHealth = page(() => import("@/pages/admin/AdminHealth"));
const AdminLaunch = page(() => import("@/pages/admin/AdminLaunch"));
const AdminSettings = page(() => import("@/pages/admin/AdminSettings"));
const AdminAudit = page(() => import("@/pages/admin/AdminAudit"));

function PageLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0B0F19]" role="status" aria-label="Loading" data-testid="page-loading">
      <span className="size-6 animate-spin rounded-full border-2 border-slate-700 border-t-sky-400" />
    </div>
  );
}

// One <Route> per page in src/pages; BrowserRouter already wraps this in main.tsx.
export default function App() {
  return (
    <>
      <Suspense fallback={<PageLoading />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Auth key="login" mode="login" />} />
          <Route path="/register" element={<Auth key="register" mode="register" />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/join" element={<JoinOrganization />} />
          <Route path="/unsubscribe" element={<Unsubscribe />} />
          <Route path="/pay/:token" element={<Pay />} />
          <Route path="/blueprint" element={<Blueprint />} />
          <Route path="/privacy" element={<Legal />} />
          <Route path="/terms" element={<Legal />} />
          <Route path="/refunds" element={<Legal />} />
          <Route path="/contact" element={<Legal />} />
          <Route path="/app/bills/:id" element={<Bill />} />
          <Route path="/reports/print/:key" element={<ReportPrint />} />
          <Route path="/app" element={<AppShell />}>
            <Route index element={<Navigate to="overview" replace />} />
            <Route path="overview" element={<Overview />} />
            <Route path="assistant" element={<Assistant />} />
            <Route path="customers" element={<Customers />} />
            <Route path="finance" element={<Finance />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="automations" element={<Automations />} />
            <Route path="reports" element={<Reports />} />
            <Route path="support" element={<SupportPage />} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>
          {/* Admin console for MAXIMUMOS staff (separate API, session and sign-in; see backend/lib/admin_auth.py) */}
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route path="/admin" element={<AdminShell />}>
            <Route index element={<AdminDashboard />} />
            <Route path="businesses" element={<AdminBusinesses />} />
            <Route path="businesses/:id" element={<AdminBusiness />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="revenue" element={<AdminRevenue />} />
            <Route path="ai" element={<AdminAI />} />
            <Route path="support" element={<AdminSupport />} />
            <Route path="support/:id" element={<AdminSupport />} />
            <Route path="health" element={<AdminHealth />} />
            <Route path="launch" element={<AdminLaunch />} />
            <Route path="settings" element={<AdminSettings />} />
            <Route path="audit" element={<AdminAudit />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      <Toaster />
    </>
  );
}
