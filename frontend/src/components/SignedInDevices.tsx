import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Laptop, LogOut, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Panel, PanelTitle } from "@/components/common";
import { apiGet, apiPost } from "@/lib/api";
import { errorMessage } from "@/lib/auth";

interface DeviceSession { id: string; device: string; ip: string; signed_in_at: string; current: boolean }

const SESSIONS_KEY = ["auth", "sessions"];
const isPhone = (device: string) => /Android|iPhone|iPad/.test(device);
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

/** Settings → Security: every place this person is signed in, with a way to sign any of them out. */
export function SignedInDevices() {
  const qc = useQueryClient();
  const { data, isPending, error } = useQuery({ queryKey: SESSIONS_KEY, queryFn: () => apiGet<DeviceSession[]>("/auth/sessions") });
  const signOut = useMutation({
    mutationFn: (body: { id?: string; others?: boolean }) => apiPost<{ signed_out: number }>("/auth/sessions/sign-out", body),
    onSuccess: ({ signed_out }) => {
      toast.success(signed_out === 1 ? "Signed out 1 device" : `Signed out ${signed_out} devices`);
      void qc.invalidateQueries({ queryKey: SESSIONS_KEY });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const others = (data ?? []).filter((s) => !s.current);

  return (
    <Panel testId="signed-in-devices" className="mt-4">
      <PanelTitle
        title="Signed-in devices"
        sub="Where your account is signed in now. Don't recognise one? Sign it out, then change your password."
        right={others.length > 0 && (
          <Button variant="outline" size="sm" className="shrink-0 gap-1.5" disabled={signOut.isPending} onClick={() => signOut.mutate({ others: true })} data-testid="sign-out-others">
            <LogOut className="size-3.5" /> Sign out all others
          </Button>
        )}
      />
      {error && <p role="alert" className="text-sm text-red-300">{errorMessage(error)}</p>}
      {isPending ? <p className="text-sm text-neutral-500">Loading…</p> : (
        <ul className="divide-y divide-neutral-800/80">
          {(data ?? []).map((s, i) => {
            const Icon = isPhone(s.device) ? Smartphone : Laptop;
            return (
              <li key={s.id || `old-${i}`} className="flex items-center gap-3 py-3" data-testid={s.current ? "device-current" : "device-other"}>
                <Icon className="size-5 shrink-0 text-neutral-400" />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm text-neutral-100">
                    {s.device}
                    {s.current && <span className="rounded-full border border-mint-500/30 bg-mint-500/10 px-2 py-0.5 text-[10.5px] font-medium text-mint-300">This device</span>}
                  </p>
                  <p className="text-xs text-neutral-500">{[s.ip, `Signed in ${when(s.signed_in_at)}`].filter(Boolean).join(" · ")}</p>
                </div>
                {!s.current && s.id && (
                  <Button variant="ghost" size="sm" className="shrink-0 text-neutral-300" disabled={signOut.isPending} onClick={() => signOut.mutate({ id: s.id })} data-testid="device-sign-out">
                    Sign out
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
