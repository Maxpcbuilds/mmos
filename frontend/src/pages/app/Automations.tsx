import { useState } from "react";
import { motion } from "motion/react";
import { BellRing, UserCheck, CalendarClock, MailPlus, MessageCircle, CheckCircle2, MinusCircle, XCircle, Info } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { PageHeader, Panel, PanelTitle, PhaseTag, SampleNote, fadeUp, stagger } from "@/components/common";
import { demoApi, useDemo } from "@/lib/demo-data";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const icons: Record<string, LucideIcon> = {
  "payment-reminder": BellRing,
  "follow-up": UserCheck,
  "weekly-report": CalendarClock,
  "welcome-email": MailPlus,
  "whatsapp-reminder": MessageCircle,
};
const statusIcon = { success: CheckCircle2, skipped: MinusCircle, failed: XCircle };
const statusColor = { success: "text-emerald-300", skipped: "text-slate-400", failed: "text-red-300" };

export default function Automations() {
  const automations = useDemo("automations", demoApi.automations);
  const runs = useDemo("automationRuns", demoApi.automationRuns);
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => Object.fromEntries(automations.map((a) => [a.key, a.enabled])));

  const toggle = (key: string, name: string, v: boolean) => {
    setEnabled((s) => ({ ...s, [key]: v }));
    toast(`${name} ${v ? "switched on" : "switched off"} (demo)`, { description: "Nothing is sent in this preview — automations run for real from Phase 8." });
  };

  return (
    <div>
      <PageHeader
        eyebrow="AI Automation Agent"
        title="Automations"
        description="Reminders, follow-ups and reports that run on schedule. Toggles here are demo only — nothing is sent."
        actions={<PhaseTag phase={8} label="Live sending in" />}
      />
      <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-indigo-600/40 bg-[#1E1B4B]/40 p-3 text-xs text-indigo-200" data-testid="automations-demo-notice">
        <Info className="mt-0.5 size-4 shrink-0" />
        <p>Demo mode: switching an automation only changes this screen. No emails or WhatsApp messages are sent, and settings reset when you reload.</p>
      </div>
      <motion.div variants={stagger} initial="hidden" animate="show" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {automations.map((a) => {
          const Icon = icons[a.key] ?? BellRing;
          const on = enabled[a.key];
          return (
            <motion.div key={a.key} variants={fadeUp} className={cn("panel panel-hover flex flex-col p-5", on && "border-sky-500/25")} data-testid={`automation-card-${a.key}`}>
              <div className="flex items-start justify-between gap-3">
                <span className={cn("grid size-10 place-items-center rounded-xl border transition-colors duration-200", on ? "border-sky-500/30 bg-sky-500/10" : "border-slate-800 bg-slate-800/40")}>
                  <Icon className={cn("size-5", on ? "text-sky-300" : "text-slate-500")} />
                </span>
                <Switch checked={on} onCheckedChange={(v: boolean) => toggle(a.key, a.name, v)} data-testid={`automation-toggle-${a.key}`} aria-label={`Toggle ${a.name}`} />
              </div>
              <h3 className="mt-4 text-base font-semibold text-slate-100">{a.name}</h3>
              <p className="mt-1 text-sm leading-relaxed text-slate-400">{a.description}</p>
              <div className="mt-auto flex flex-wrap items-center gap-2 pt-5 text-[11px]">
                <span className="rounded-md border border-slate-800 bg-[#0F172A] px-2 py-1 text-slate-300">{a.trigger}</span>
                <span className="rounded-md border border-slate-800 bg-[#0F172A] px-2 py-1 text-slate-300">{a.channel}</span>
                {a.channel === "WhatsApp" ? <PhaseTag phase="8+" label="WhatsApp" /> : <span className="text-slate-500" data-testid={`automation-runs-${a.key}`}>{a.runs_30d} sample runs · 30d</span>}
              </div>
              <p className={cn("mt-3 text-[11px] font-medium", on ? "text-sky-300" : "text-slate-500")} data-testid={`automation-state-${a.key}`}>{on ? "On (demo)" : "Off"}</p>
            </motion.div>
          );
        })}
      </motion.div>

      <Panel className="mt-6 p-0" testId="automation-activity-log">
        <div className="px-5 pt-5"><PanelTitle title="Activity log" sub="Sample runs — illustrative only" right={<SampleNote>Sample data</SampleNote>} /></div>
        <div className="divide-y divide-slate-800/80">
          {runs.map((r) => {
            const S = statusIcon[r.status];
            return (
              <div key={r.id} className="flex items-start gap-3 px-5 py-3" data-testid={`automation-run-${r.id}`}>
                <S className={cn("mt-0.5 size-4 shrink-0", statusColor[r.status])} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-slate-100">{r.automation_name}</p>
                  <p className="text-xs text-slate-400">{r.detail}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-400">{formatDate(r.at)}</p>
                  <p className="font-mono text-[11px] text-slate-500">{r.at.slice(11, 16)} IST</p>
                </div>
              </div>
            );
          })}
        </div>
      </Panel>
    </div>
  );
}
