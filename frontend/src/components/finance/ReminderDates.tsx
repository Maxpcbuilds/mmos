import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { inputCls } from "@/components/fields";
import { apiPatch } from "@/lib/api";
import { errorMessage } from "@/lib/auth";
import { FINANCE_KEY } from "@/lib/finance";
import type { InvoiceOut } from "@/lib/finance";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

export const MAX_REMINDER_DATES = 5;

/** Up to five dates; used both when creating an invoice and from the invoice list. */
export function ReminderDatesInput({ dates, onChange, min, testId }: { dates: string[]; onChange: (dates: string[]) => void; min: string; testId: string }) {
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      {dates.map((d, i) => (
        <div key={i} className="flex items-center gap-2">
          <input type="date" min={min} value={d} onChange={(e) => onChange(dates.map((x, j) => (j === i ? e.target.value : x)))} className={cn(inputCls, "h-9 flex-1 [color-scheme:dark]")} aria-label={t("Reminder date {n}", { n: i + 1 })} data-testid={`${testId}-${i}`} />
          <button type="button" onClick={() => onChange(dates.filter((_, j) => j !== i))} className="grid size-9 shrink-0 place-items-center rounded-lg border border-neutral-200 text-neutral-500 hover:text-red-700" aria-label={t("Remove date")}><X className="size-4" /></button>
        </div>
      ))}
      {dates.length < MAX_REMINDER_DATES && (
        <Button type="button" variant="outline" size="sm" className="self-start gap-1.5" onClick={() => onChange([...dates, ""])} data-testid={`${testId}-add`}><CalendarPlus className="size-3.5" /> {t("Add a date")}</Button>
      )}
    </div>
  );
}

export function ReminderDatesDialog({ invoice, today, onClose }: { invoice: InvoiceOut | null; today: string; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [dates, setDates] = useState<string[]>(() => (invoice?.reminder_dates ?? []).filter((d) => d >= today));
  const save = useMutation({
    mutationFn: (body: { dates: string[] }) => apiPatch<InvoiceOut>(`/finance/invoices/${invoice?.id}/reminder-dates`, body),
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: FINANCE_KEY });
      toast.success(updated.reminder_dates.length ? t("Reminder dates saved") : t("Back to the standard reminder schedule"), { description: updated.number });
      onClose();
    },
  });
  if (!invoice) return null;
  const clean = [...new Set(dates.filter(Boolean))].sort();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="border-neutral-200 bg-sunken" data-testid="reminder-dates-dialog">
        <DialogHeader>
          <DialogTitle className="text-neutral-950">{t("When should we remind {name}?", { name: invoice.customer_name })}</DialogTitle>
          <DialogDescription>{invoice.number} · {t("due {date}", { date: formatDate(invoice.due_date) })}. {t("On each date at 9:00 AM IST the customer gets a reminder email with a link to pay. Leave empty to use the standard schedule (3 days before, then 1, 7, 15 and 30 days after the due date).")}</DialogDescription>
        </DialogHeader>
        <ReminderDatesInput dates={dates} onChange={setDates} min={today} testId="reminder-dates" />
        <p className="text-xs text-neutral-500">{t("Needs “Payment reminders” switched on in Automations. No reminders are sent once the invoice is paid.")}</p>
        {save.isError && <p className="text-xs text-red-700" data-testid="reminder-dates-error">{errorMessage(save.error)}</p>}
        <DialogFooter className="bg-transparent">
          <Button variant="outline" onClick={onClose}>{t("Cancel")}</Button>
          <Button disabled={save.isPending} onClick={() => save.mutate({ dates: clean })} className="bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="reminder-dates-save">{save.isPending ? t("Saving…") : t("Save dates")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
