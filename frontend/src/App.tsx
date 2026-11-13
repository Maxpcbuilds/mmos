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
import SettingsPage from "@/pages/app/Settings";
import JoinOrganization from '@/pages/JoinOrganization';
import Unsubscribe from "@/pages/Unsubscribe";
import Pay from "@/pages/Pay";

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
        <Route path="/app" element={<AppShell />}>
          <Route index element={<Navigate to="overview" replace />} />
          <Route path="overview" element={<Overview />} />
          <Route path="assistant" element={<Assistant />} />
          <Route path="customers" element={<Customers />} />
          <Route path="finance" element={<Finance />} />
          <Route path="analytics" element={<Analytics />} />
          <Route path="automations" element={<Automations />} />
          <Route path="reports" element={<Reports />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster />
    </>
  );
}
