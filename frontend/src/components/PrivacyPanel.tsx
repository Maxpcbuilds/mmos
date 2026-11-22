import { useState } from "react";
import { Link } from "react-router-dom";
import { Download, FileText, Loader2, ShieldQuestion, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Panel, PanelTitle } from "@/components/common";
import { downloadFile } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/auth";
import { LEGAL_LINKS } from "@/content/legal";

function DownloadButton({ path, name, label, testId }: { path: string; name: string; label: string; testId: string }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await downloadFile(path, name);
      toast.success("Download started", { description: "The file is JSON: open it in any text editor, or give it to another app." });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button size="sm" variant="outline" onClick={() => void go()} disabled={busy} className="gap-1.5" data-testid={testId}>
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />} {label}
    </Button>
  );
}

/** Settings → Data & privacy: the DPDP Act rights people can use themselves, and the way to ask for the rest. */
export function PrivacyPanel() {
  const me = useMe().data;
  const manager = me?.user.role === "owner" || me?.user.role === "admin";
  return (
    <Panel testId="settings-data-privacy">
      <PanelTitle title="Data & privacy" sub="Your rights under India's Digital Personal Data Protection Act, 2023" />
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-neutral-200 p-4" data-testid="privacy-my-data">
          <UserRound className="size-5 text-brand-700" />
          <p className="mt-3 text-sm font-medium text-neutral-900">Download my data</p>
          <p className="mt-1 text-xs text-neutral-600">Everything MAXIMUMOS holds about you: profile, businesses and roles, AI assistant messages, notifications, your activity and support requests.</p>
          <div className="mt-3"><DownloadButton path="/auth/my-data" name="maximumos-my-data.json" label="Download my data" testId="download-my-data" /></div>
        </div>
        <div className="rounded-xl border border-neutral-200 p-4" data-testid="privacy-business-data">
          <FileText className="size-5 text-brand-700" />
          <p className="mt-3 text-sm font-medium text-neutral-900">Download all business data</p>
          <p className="mt-1 text-xs text-neutral-600">{me?.organization.name}'s customers, invoices, payments, expenses, settings, bills, support requests and activity log, in one file.</p>
          <div className="mt-3">
            {manager ? <DownloadButton path="/organization/export" name="maximumos-business-data.json" label="Download business data" testId="download-business-data" />
              : <p className="text-xs text-neutral-500" data-testid="business-export-restricted">Owners and admins can download the whole business.</p>}
          </div>
        </div>
        <div className="rounded-xl border border-neutral-200 p-4 md:col-span-2" data-testid="privacy-requests">
          <ShieldQuestion className="size-5 text-teal-700" />
          <p className="mt-3 text-sm font-medium text-neutral-900">Correct, delete or ask about your data</p>
          <p className="mt-1 text-xs text-neutral-600">
            You can fix most details yourself in Business profile. To delete your account or your business, withdraw consent, or raise a privacy concern, send us a privacy request — we confirm within 7 days and finish within 30.
            Invoices and other financial records are kept for 8 years after the financial year ends, as tax law requires; everything else is deleted.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Link to="/app/support?new=privacy" className="inline-flex h-8 items-center rounded-lg border border-neutral-300 px-3 text-sm text-neutral-800 hover:bg-neutral-200" data-testid="privacy-request-link">Make a privacy request</Link>
            <span className="text-xs text-neutral-500">
              {LEGAL_LINKS.map((l, i) => <span key={l.to}>{i > 0 && " · "}<a href={l.to} target="_blank" rel="noopener" className="text-brand-700 hover:underline">{l.label}</a></span>)}
            </span>
          </div>
        </div>
      </div>
    </Panel>
  );
}
