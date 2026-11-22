import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, CircleAlert, IndianRupee, UserPlus, CalendarCheck, CreditCard, Settings2, HandCoins, LifeBuoy } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { apiPost } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { useInbox, useNotificationsKey } from "@/lib/notifications";
import type { NotificationOut } from "@/lib/notifications";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

const categoryIcon: Record<string, LucideIcon> = {
  overdue: CircleAlert, payments: IndianRupee, leads: UserPlus, follow_ups: CalendarCheck, billing: CreditCard, system: CircleAlert, claims: HandCoins, support: LifeBuoy,
};

export function NotificationBell() {
  const { t } = useT();
  const inbox = useInbox();
  const qc = useQueryClient();
  const scope = useNotificationsKey();
  const navigate = useNavigate();
  const refresh = () => qc.invalidateQueries({ queryKey: scope });
  const markOne = useMutation({ mutationFn: (id: string) => apiPost<void>(`/notifications/${id}/read`), onSettled: refresh });
  const markAll = useMutation({ mutationFn: () => apiPost<void>("/notifications/read-all"), onSettled: refresh });
  const unread = inbox.data?.unread ?? 0;
  const items = inbox.data?.items ?? [];

  const open = (n: NotificationOut) => {
    if (!n.read) markOne.mutate(n.id);
    if (n.link.startsWith("/app/")) navigate(n.link);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-testid="notifications-button"
        className="relative grid size-11 place-items-center rounded-xl border border-neutral-200 text-neutral-600 transition-colors duration-200 hover:border-brand-300 hover:text-neutral-900"
        aria-label={unread ? t("Notifications, {n} unread", { n: unread }) : t("Notifications")}
      >
        <Bell className="size-4" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-bad px-1 tabular-nums text-xs font-semibold text-on-fill shadow-[0_0_0_2px_var(--color-canvas)]" data-testid="notifications-unread">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(22rem,calc(100vw-2rem))] border-neutral-200 bg-sunken p-0" data-testid="notifications-menu">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs text-neutral-600">
            <span>{t("Notifications")}{unread ? ` · ${t("{n} new", { n: unread })}` : ""}</span>
            {unread > 0 && (
              <button type="button" onClick={(e) => { e.preventDefault(); markAll.mutate(); }} className="inline-flex items-center gap-1 text-brand-700 hover:text-brand-800" data-testid="notifications-read-all">
                <CheckCheck className="size-3.5" /> {t("Mark all read")}
              </button>
            )}
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator className="m-0" />
        <div className="max-h-[60vh] overflow-y-auto">
          {items.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-neutral-500" data-testid="notifications-empty">{t("You're all caught up. Overdue invoices, payments, new leads and follow-ups will show here.")}</p>
          ) : items.map((n) => {
            const Icon = categoryIcon[n.category] ?? Bell;
            return (
              <DropdownMenuItem key={n.id} onClick={() => open(n)} data-testid={`notification-item-${n.id}`} className={cn("flex items-start gap-2.5 rounded-none px-3 py-2.5", !n.read && "bg-brand-500/[0.06]")}>
                <Icon className={cn("mt-0.5 size-4 shrink-0", n.category === "overdue" || n.category === "system" ? "text-red-700" : n.category === "payments" || n.category === "claims" ? "text-emerald-700" : "text-brand-700")} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-center gap-2 text-sm text-neutral-900">{n.title}{!n.read && <span className="size-1.5 shrink-0 rounded-full bg-brand-600" aria-label={t("unread")} />}</span>
                  <span className="break-words text-xs text-neutral-600">{n.detail}</span>
                  <span className="text-xs text-neutral-500">{timeAgo(n.created_at)}</span>
                </span>
              </DropdownMenuItem>
            );
          })}
        </div>
        <DropdownMenuSeparator className="m-0" />
        <DropdownMenuItem onClick={() => navigate("/app/settings?tab=notifications")} className="gap-2 rounded-none px-3 py-2.5 text-xs text-neutral-600" data-testid="notifications-settings-link">
          <Settings2 className="size-3.5" /> {t("Notification settings")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
