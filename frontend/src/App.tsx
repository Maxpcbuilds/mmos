import { Navigate, Route, Routes } from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import AppShell from "@/components/AppShell";
import Landing from "@/pages/Landing";
import Auth from "@/pages/Auth";
import Blueprint from "@/pages/Blueprint";
import { ForgotPassword, ResetPassword, VerifyEmail } from "@/pages/Recovery";
import Overview from "@/pages/app/Overview";
import Assistant from "@/pages/app/Assistant";
import Customers from "@/pages/app/Customers";
import Finance from "@/pages/app/Finance";
import Analytics from "@/pages/app/Analytics";
import Automations from "@/pages/app/Automations";
import Reports from "@/pages/app/Reports";
import SupportPage from "@/pages/app/Support";
import SettingsPage from "@/pages/app/Settings";
import JoinOrganization from '@/pages/JoinOrganization';
import Unsubscribe from "@/pages/Unsubscribe";
import Pay from "@/pages/Pay";
import Bill from "@/pages/Bill";
import ReportPrint from "@/pages/ReportPrint";
import AdminShell from "@/components/admin/AdminShell";
import AdminLogin from "@/pages/admin/AdminLogin";
import AdminDashboard from "@/pages/admin/AdminDashboard";
import AdminBusinesses from "@/pages/admin/AdminBusinesses";
import AdminBusiness from "@/pages/admin/AdminBusiness";
import AdminUsers from "@/pages/admin/AdminUsers";
import AdminRevenue from "@/pages/admin/AdminRevenue";
import AdminAI from "@/pages/admin/AdminAI";
import AdminSupport from "@/pages/admin/AdminSupport";
import AdminHealth from "@/pages/admin/AdminHealth";
import AdminSettings from "@/pages/admin/AdminSettings";
import AdminAudit from "@/pages/admin/AdminAudit";

// One <Route> per page in src/pages; BrowserRouter already wraps this in main.tsx.
export default function App() {
  return (
    <>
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
          <Route path="settings" element={<AdminSettings />} />
          <Route path="audit" element={<AdminAudit />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster />
    </>
  );
}
