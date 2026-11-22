import { Link, useSearchParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Logo, Panel } from '@/components/common';
import { errorMessage, useMe } from '@/lib/auth';
import { changeBusiness, endSession } from '@/lib/session';
import { toast } from 'sonner';

export default function JoinOrganization() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const me = useMe();
  const join = useMutation({ mutationFn: () => changeBusiness('/invitations/accept', { token }) });
  const next = `/join?token=${encodeURIComponent(token)}`;
  return <div className="min-h-screen bg-app px-5 py-8 sm:px-10"><Logo /><div className="mx-auto mt-20 max-w-lg"><Panel testId="join-business-panel">
    <h1 className="text-2xl font-semibold text-neutral-900" data-testid="join-title">Join your business team</h1>
    <p className="mt-3 text-sm text-neutral-600" data-testid="join-description">Invitations work once, expire after 3 days, and only grant access to the invited, verified email.</p>
    {!token ? <p className="mt-4 text-sm text-amber-700" data-testid="join-missing-token">Open the full link from your invitation.</p> : me.isPending ? <p className="mt-4 text-sm text-neutral-600" data-testid="join-loading">Checking your session…</p> : me.data ? <>
      <p className="mt-4 text-sm text-neutral-800" data-testid="join-current-email">Signed in as {me.data.user.email}</p>
      {!me.data.user.email_verified && <p className="mt-3 text-xs text-amber-700" data-testid="join-verify-required">Verify your email first. Open your dashboard to resend verification, then return to this invitation.</p>}
      <div className="mt-5 flex flex-wrap gap-3"><Button disabled={!me.data.user.email_verified || join.isPending} onClick={() => join.mutate()} className="bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="join-accept-button">{join.isPending ? 'Joining…' : 'Accept invitation'}</Button><Button variant="outline" onClick={() => endSession(`/login?next=${encodeURIComponent(next)}`).catch((e) => toast.error(errorMessage(e)))} data-testid="join-change-account">Use another account</Button></div>
      <Link to="/app/overview" className="mt-4 block text-sm text-brand-700" data-testid="join-dashboard-link">Back to dashboard</Link>
    </> : <div className="mt-5 flex flex-col gap-3"><Link to={`/login?next=${encodeURIComponent(next)}`} className="text-sm text-brand-700" data-testid="join-login-link">Log in to accept</Link><Link to={`/register?next=${encodeURIComponent(next)}`} className="text-sm text-brand-700" data-testid="join-register-link">Create an account first</Link></div>}
    {join.isError && <p role="alert" className="mt-4 text-sm text-red-700" data-testid="join-error">{errorMessage(join.error)}</p>}
  </Panel></div></div>;
}