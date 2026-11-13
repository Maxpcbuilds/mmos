import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { MailCheck, MailX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/common";
import { apiGet, apiPost } from "@/lib/api";
import { errorMessage } from "@/lib/auth";
import type { UnsubscribeInfo } from "@/lib/notifications";

/** Public page behind every "unsubscribe" link. Opening it changes nothing; the button does. */
export default function Unsubscribe() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const info = useQuery({
    queryKey: ["unsubscribe", token],
    queryFn: () => apiGet<UnsubscribeInfo>(`/notifications/unsubscribe?token=${encodeURIComponent(token)}`),
    enabled: token.length >= 16, retry: false,
  });
  const change = useMutation({ mutationFn: (unsubscribe: boolean) => apiPost<UnsubscribeInfo>("/notifications/unsubscribe", { token, unsubscribe }) });
  const data = change.data ?? info.data;

  return (
    <div className="grid min-h-screen place-items-center bg-[#0B0F19] px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0F172A] p-6" data-testid="unsubscribe-page">
        <Logo />
        {token.length < 16 || info.isError ? (
          <p className="mt-6 text-sm text-slate-300" data-testid="unsubscribe-invalid">This unsubscribe link isn't valid or has been replaced. If you keep getting emails you don't want, reply to one of them and ask the sender to stop.</p>
        ) : !data ? (
          <p className="mt-6 text-sm text-slate-400">Loading…</p>
        ) : (
          <>
            <div className="mt-6 flex items-center gap-2">
              {data.unsubscribed ? <MailX className="size-5 text-slate-400" /> : <MailCheck className="size-5 text-sky-300" />}
              <h1 className="text-lg font-semibold text-slate-50">{data.unsubscribed ? "You're unsubscribed" : "Unsubscribe?"}</h1>
            </div>
            <p className="mt-2 text-sm text-slate-300" data-testid="unsubscribe-summary">
              {data.unsubscribed
                ? <>{data.email_masked} won't receive {data.category_label.toLowerCase()} from {data.business} any more. Other messages from them aren't affected.</>
                : <>Stop {data.category_label.toLowerCase()} from <b className="text-slate-100">{data.business}</b> to {data.email_masked}?</>}
            </p>
            {change.isError && <p className="mt-3 text-sm text-red-300">{errorMessage(change.error)}</p>}
            <div className="mt-5 flex flex-wrap gap-2">
              {data.unsubscribed ? (
                <Button variant="outline" disabled={change.isPending} onClick={() => change.mutate(false)} data-testid="unsubscribe-undo">Subscribe again</Button>
              ) : (
                <Button disabled={change.isPending} onClick={() => change.mutate(true)} className="bg-sky-500 text-[#0B0F19] hover:bg-sky-400" data-testid="unsubscribe-confirm">
                  {change.isPending ? "Unsubscribing…" : "Unsubscribe"}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
