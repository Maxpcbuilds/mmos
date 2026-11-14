import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Clock, MessageCircle, Smartphone, Users, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Panel } from "@/components/common";
import { inputCls } from "@/components/fields";
import { apiPost } from "@/lib/api";
import { errorMessage } from "@/lib/auth";
import { useAutomationsKey } from "@/lib/automations";
import { PHONE_REGEX, formatDate } from "@/lib/format";
import { preloadMetaSdk, runEmbeddedSignup, useWhatsApp } from "@/lib/whatsapp";
import type { WhatsAppConnectIn, WhatsAppOut } from "@/lib/whatsapp";
import { cn } from "@/lib/utils";

const MONTH = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "Asia/Kolkata" });

function statusPill(data: WhatsAppOut): { label: string; tone: string } {
  if (!data.entitled) return { label: `${data.required_plan} plan +`, tone: "border-neutral-700 text-neutral-400" };
  if (!data.connected) return { label: "Not connected", tone: "border-neutral-700 text-neutral-400" };
  if (data.status === "needs_reconnect") return { label: "Connect again", tone: "border-amber-500/40 text-amber-200" };
  if (data.template_status === "pending") return { label: "Waiting for Meta", tone: "border-teal-500/40 text-teal-200" };
  if (data.template_status !== "approved") return { label: "Not approved", tone: "border-red-500/40 text-red-200" };
  return data.reminders_on ? { label: "Sending", tone: "border-mint-500/40 text-mint-200" } : { label: "Ready", tone: "border-mint-500/30 text-mint-300" };
}

/** The preview text comes as "body\n\nfooter\n[button]" (lib/whatsapp.render_text). */
function MessagePreview({ text }: { text: string }) {
  const lines = text.split("\n");
  const button = (lines.pop() ?? "").replace(/^\[|\]$/g, "");
  const footer = lines.pop() ?? "";
  const body = lines.join("\n").trim();
  return (
    <div className="min-w-0 rounded-2xl border border-neutral-800 bg-[#0b141a] p-3" data-testid="whatsapp-preview">
      <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-neutral-500">What your customer sees</p>
      <div className="max-w-[300px] overflow-hidden rounded-lg rounded-tl-none bg-[#202c33] text-[13px] leading-relaxed text-[#e9edef]">
        <p className="whitespace-pre-line break-words px-3 pt-2">{body}</p>
        <p className="px-3 pb-2 pt-1 text-[11px] text-[#8696a0]">{footer}</p>
        <p className="border-t border-white/5 py-2 text-center text-[13px] font-medium text-[#53bdeb]">{button}</p>
      </div>
      <p className="mt-2 text-[11px] text-neutral-500">Sample invoice. Real reminders use each invoice's number, amount and dates.</p>
    </div>
  );
}

function SimulatedSignupDialog({ keepsApp, onClose, onConnect, busy }: { keepsApp: boolean | null; onClose: () => void; onConnect: (body: WhatsAppConnectIn) => void; busy: boolean }) {
  const [phone, setPhone] = useState("");
  const digits = phone.replace(/\s/g, "");
  return (
    <Dialog open={keepsApp !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="border-neutral-800 bg-sunken sm:max-w-md" data-testid="whatsapp-sim-dialog">
        <DialogHeader>
          <DialogTitle className="text-neutral-50">Connect WhatsApp (preview)</DialogTitle>
          <DialogDescription>This preview doesn't open Meta. On the live site, this step opens Meta's sign-up window, where you log in with Facebook and pick your number.</DialogDescription>
        </DialogHeader>
        <label htmlFor="wa-sim-phone" className="flex flex-col gap-1.5 text-sm text-neutral-300">
          Your business WhatsApp number
          <input id="wa-sim-phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="98450 12345" className={inputCls} data-testid="whatsapp-sim-phone" />
        </label>
        <DialogFooter className="bg-transparent">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!PHONE_REGEX.test(digits) || busy} className="bg-mint-400 text-canvas hover:bg-mint-300" data-testid="whatsapp-sim-connect"
            onClick={() => onConnect({ code: `simulated:${digits.slice(-10)}`, waba_id: `sim-waba-${digits.slice(-10)}`, phone_number_id: `sim-${digits.slice(-10)}`, keeps_app: !!keepsApp })}>
            {busy ? "Connecting…" : "Connect"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DisconnectDialog({ open, onClose, data }: { open: boolean; onClose: () => void; data: WhatsAppOut }) {
  const qc = useQueryClient();
  const scope = useAutomationsKey();
  const disconnect = useMutation({
    mutationFn: () => apiPost<WhatsAppOut>("/whatsapp/disconnect"),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: scope });
      toast.success("WhatsApp disconnected", { description: "Payment reminders continue by email." });
      onClose();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="border-neutral-800 bg-sunken sm:max-w-md" data-testid="whatsapp-disconnect-dialog">
        <DialogHeader>
          <DialogTitle className="text-neutral-50">Disconnect {data.display_phone ?? "WhatsApp"}?</DialogTitle>
          <DialogDescription>Reminders stop going out on WhatsApp and continue by email. Your number and your Meta account don't change, and you can connect again at any time.</DialogDescription>
        </DialogHeader>
        <DialogFooter className="bg-transparent">
          <Button variant="outline" onClick={onClose}>Keep connected</Button>
          <Button variant="destructive" disabled={disconnect.isPending} onClick={() => disconnect.mutate()} data-testid="whatsapp-disconnect-confirm">
            {disconnect.isPending ? "Disconnecting…" : "Disconnect"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConnectButtons({ data, busy, onStart }: { data: WhatsAppOut; busy: boolean; onStart: (keepsApp: boolean) => void }) {
  if (!data.can_manage) return <p className="mt-4 text-xs text-neutral-500">Ask the business owner or an admin to connect WhatsApp.</p>;
  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => onStart(true)} className="gap-1.5 bg-mint-400 text-canvas hover:bg-mint-300" data-testid="whatsapp-connect-app">
          <Smartphone className="size-4" /> Use my WhatsApp Business app number
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => onStart(false)} data-testid="whatsapp-connect-new">Use a new number</Button>
      </div>
      <p className="mt-2 text-xs text-neutral-500">
        {busy ? "Finishing the connection with Meta…" : "Opens Meta's sign-up in a new window. Keep your Facebook login and the phone with that number nearby."}
      </p>
    </div>
  );
}

export function WhatsAppPanel() {
  const wa = useWhatsApp();
  const data = wa.data;
  const qc = useQueryClient();
  const scope = useAutomationsKey();
  const [simulating, setSimulating] = useState<boolean | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [opening, setOpening] = useState(false);
  const wantsSignup = !!data && data.available && data.mode === "meta" && data.can_manage && data.entitled && (!data.connected || data.status === "needs_reconnect");

  useEffect(() => {
    if (wantsSignup && data?.app_id && data.graph_version) preloadMetaSdk(data.app_id, data.graph_version).catch(() => undefined);
  }, [wantsSignup, data?.app_id, data?.graph_version]);

  const connect = useMutation({
    mutationFn: (body: WhatsAppConnectIn) => apiPost<WhatsAppOut>("/whatsapp/connect", body),
    onSuccess: (out) => {
      qc.invalidateQueries({ queryKey: scope });
      setSimulating(null);
      toast.success(`WhatsApp connected: ${out.display_phone ?? "your number"}`, {
        description: out.template_status === "approved" ? "Switch on WhatsApp in Payment reminders to start sending." : "Meta is reviewing your reminder message. This usually takes from a few minutes to a day.",
      });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  if (!data?.available) return null;
  const pill = statusPill(data);
  const busy = connect.isPending || opening;

  const start = async (keepsApp: boolean) => {
    if (data.mode === "simulated") return setSimulating(keepsApp);
    if (!data.app_id || !data.config_id || !data.graph_version) return;
    setOpening(true);
    try {
      const sdk = window.FB ?? (await preloadMetaSdk(data.app_id, data.graph_version));
      const result = await runEmbeddedSignup(sdk, data.config_id, keepsApp);
      if (result) connect.mutate(result);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Meta's sign-up didn't finish. Please try again.");
    } finally {
      setOpening(false);
    }
  };

  const percent = data.allowance ? Math.min(100, Math.round((data.used_this_month / data.allowance) * 100)) : 0;
  const approved = data.template_status === "approved";

  return (
    <Panel className="mt-6" testId="whatsapp-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl border", data.connected ? "border-mint-500/30 bg-mint-500/10" : "border-neutral-800 bg-neutral-800/40")}>
            <MessageCircle className={cn("size-5", data.connected ? "text-mint-300" : "text-neutral-500")} />
          </span>
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-neutral-100">WhatsApp reminders</h3>
            <p className="mt-0.5 text-sm text-neutral-400">Payment reminders from your own WhatsApp number, with a View and pay button.</p>
          </div>
        </div>
        <span className={cn("rounded-full border px-2.5 py-1 text-[11px] font-medium", pill.tone)} data-testid="whatsapp-status">{pill.label}</span>
      </div>

      {!data.entitled ? (
        <p className="mt-4 rounded-lg border border-teal-500/30 bg-teal-500/[0.07] p-3 text-xs text-teal-100" data-testid="whatsapp-upgrade">
          Included in {data.required_plan} and higher plans.{data.can_manage && <Link to="/app/settings?tab=billing" className="ml-1 font-medium text-teal-200 underline-offset-2 hover:underline">See plans</Link>}
        </p>
      ) : !data.connected ? (
        <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
          <div className="min-w-0">
            <ul className="flex flex-col gap-2 text-sm text-neutral-300">
              <li className="flex gap-2"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-mint-300" />Customers see your business name and number, not MAXIMUMOS.</li>
              <li className="flex gap-2"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-mint-300" />Only customers who agreed to WhatsApp messages get them, and a reply of STOP ends them.</li>
              <li className="flex gap-2"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-mint-300" />Your plan includes {data.allowance.toLocaleString("en-IN")} WhatsApp reminders a month. Meta charges your WhatsApp account a small fee for each one; you add a payment card during Meta's sign-up.</li>
            </ul>
            <ConnectButtons data={data} busy={busy} onStart={start} />
          </div>
          <MessagePreview text={data.message_preview} />
        </div>
      ) : (
        <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
          <div className="flex min-w-0 flex-col gap-4">
            <div>
              <p className="font-mono text-sm text-neutral-100" data-testid="whatsapp-number">{data.display_phone}{data.verified_name && <span className="font-sans text-neutral-400"> · {data.verified_name}</span>}</p>
              <p className="mt-0.5 text-xs text-neutral-500">
                {data.keeps_app ? "You keep using the WhatsApp Business app on this number; customer replies arrive there." : "Used through MAXIMUMOS only; customer replies show up in your notifications."}
                {data.connected_at && ` Connected ${formatDate(data.connected_at)}.`}
              </p>
            </div>

            {data.status === "needs_reconnect" ? (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/[0.07] p-3 text-xs text-amber-100" data-testid="whatsapp-reconnect">
                <p className="flex gap-2"><AlertTriangle className="size-4 shrink-0" />Meta stopped accepting this connection{data.error ? ` (${data.error})` : ""}. Reminders go by email until you connect again.</p>
                <ConnectButtons data={data} busy={busy} onStart={start} />
              </div>
            ) : (
              <p className={cn("flex gap-2 text-sm", approved ? "text-mint-200" : data.template_status === "pending" ? "text-teal-100" : "text-red-200")} data-testid="whatsapp-template">
                {approved ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : data.template_status === "pending" ? <Clock className="mt-0.5 size-4 shrink-0" /> : <XCircle className="mt-0.5 size-4 shrink-0" />}
                <span>
                  {approved ? "Meta approved your reminder message."
                    : data.template_status === "pending" ? "Meta is reviewing your reminder message. This usually takes from a few minutes to a day; reminders go by email until then."
                    : `Meta didn't approve your reminder message${data.template_reason ? ` (${data.template_reason.toLowerCase().replace(/_/g, " ")})` : ""}. Reminders go by email. Contact support and we'll sort it out with Meta.`}
                </span>
              </p>
            )}

            <div data-testid="whatsapp-allowance">
              <div className="flex justify-between gap-3 text-xs">
                <span className="text-neutral-400">WhatsApp reminders in {MONTH.format(new Date())}</span>
                <span className="font-mono tabular-nums text-neutral-200">{data.used_this_month.toLocaleString("en-IN")} of {data.allowance.toLocaleString("en-IN")}</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-neutral-800">
                <div className={cn("h-full rounded-full", percent >= 100 ? "bg-amber-400" : "bg-mint-400")} style={{ width: `${percent}%` }} />
              </div>
              {percent >= 100 && <p className="mt-1 text-xs text-amber-200/90">This month's WhatsApp reminders are used up. Email reminders keep going; WhatsApp starts again on the 1st.</p>}
            </div>

            <p className="flex items-start gap-2 text-sm text-neutral-300" data-testid="whatsapp-consent">
              <Users className="mt-0.5 size-4 shrink-0 text-neutral-500" />
              <span>
                {data.customers_agreed} of {data.customers_total} customers agreed to WhatsApp messages.{" "}
                <Link to="/app/customers" className="whitespace-nowrap text-mint-300 hover:text-mint-200">Mark who agreed</Link>
              </span>
            </p>

            {approved && data.status === "connected" && !data.reminders_on && (
              <p className="text-xs text-neutral-400" data-testid="whatsapp-turn-on-hint">Switch on WhatsApp in the Payment reminders card above to start sending.</p>
            )}
            {data.can_manage && (
              <div><Button variant="outline" size="sm" onClick={() => setDisconnecting(true)} data-testid="whatsapp-disconnect">Disconnect</Button></div>
            )}
          </div>
          <MessagePreview text={data.message_preview} />
        </div>
      )}

      <SimulatedSignupDialog keepsApp={simulating} busy={connect.isPending} onClose={() => setSimulating(null)} onConnect={(body) => connect.mutate(body)} />
      {disconnecting && <DisconnectDialog open={disconnecting} onClose={() => setDisconnecting(false)} data={data} />}
    </Panel>
  );
}
