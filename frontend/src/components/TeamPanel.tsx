import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Panel, PanelTitle } from '@/components/common';
import { Field, SimpleSelect, inputCls } from '@/components/fields';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { errorMessage, useMe } from '@/lib/auth';
import type { MessageOut } from '@/lib/auth';
import type { InviteCreated, InviteIn, InviteOut, MemberOut, RoleIn } from '@/lib/organizations';

const roles = [{ value: 'admin', label: 'Admin' }, { value: 'staff', label: 'Staff' }, { value: 'accountant', label: 'Accountant' }];
const descriptions: Record<string, string> = { owner: 'Business, team, customers and security activity', admin: 'Business and customers; manage Staff and Accountant access', staff: 'Customers and follow-ups; business profile is read-only', accountant: 'Business profile read-only; finance arrives in Phase 4' };

export default function TeamPanel() {
  const me = useMe().data;
  const qc = useQueryClient();
  const manager = me?.user.role === 'owner' || me?.user.role === 'admin';
  const key = ['team', me?.organization.id];
  const members = useQuery({ queryKey: [...key, 'members'], queryFn: () => apiGet<MemberOut[]>('/organization/members'), enabled: !!manager });
  const invitations = useQuery({ queryKey: [...key, 'invitations'], queryFn: () => apiGet<InviteOut[]>('/organization/invitations'), enabled: !!manager, refetchInterval: (q) => q.state.data?.some((i) => i.delivery === 'pending') ? 5000 : false });
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<RoleIn['role']>('staff');
  const [link, setLink] = useState('');
  const [removeId, setRemoveId] = useState<string | null>(null);
  const invalidate = () => qc.invalidateQueries({ queryKey: key });
  const invite = useMutation({ mutationFn: (body: InviteIn) => apiPost<InviteCreated>('/organization/invitations', body), onSuccess: (d) => { setLink(d.invitation_url); setEmail(''); invalidate(); toast.success('Invitation created', { description: 'Email delivery is shown below. You can also copy the email-bound link.' }); } });
  const update = useMutation({ mutationFn: ({ id, value }: { id: string; value: string }) => apiPatch<MessageOut>(`/organization/members/${id}`, { role: value }), onSuccess: (d) => { invalidate(); toast.success(d.message); }, onError: (e) => toast.error(errorMessage(e)) });
  const remove = useMutation({ mutationFn: (id: string) => apiDelete<MessageOut>(`/organization/members/${id}`), onSuccess: (d) => { invalidate(); setRemoveId(null); toast.success(d.message); }, onError: (e) => toast.error(errorMessage(e)) });
  const revoke = useMutation({ mutationFn: (id: string) => apiDelete<MessageOut>(`/organization/invitations/${id}`), onSuccess: () => { invalidate(); setLink(''); toast.success('Invitation revoked'); }, onError: (e) => toast.error(errorMessage(e)) });
  const submit = (e: FormEvent) => { e.preventDefault(); invite.mutate({ email, role }); };
  return <Panel testId="settings-team">
    <PanelTitle title="Team & roles" sub="Verified, invitation-only access · each role is enforced on the server" />
    {!manager && me && <div className="rounded-xl border border-slate-800 bg-[#111827] p-4" data-testid="team-role-summary"><p className="text-sm font-medium capitalize text-slate-100" data-testid="team-current-role">Your role: {me.user.role}</p><p className="mt-1 text-xs text-slate-400" data-testid="team-current-permissions">{descriptions[me.user.role]}. The team directory is visible to Owners and Admins.</p></div>}
    {members.isError && <p role="alert" className="text-sm text-red-300" data-testid="team-load-error">{errorMessage(members.error)}</p>}
    {members.data?.map((m) => {
      const canChange = manager && m.role !== 'owner' && m.user_id !== me?.user.id && (me?.user.role === 'owner' || m.role !== 'admin');
      return <div key={m.id} className="flex flex-wrap items-center gap-3 border-b border-slate-800 py-4" data-testid={`team-member-${m.id}`}>
        <div className="min-w-0 flex-1"><p className="truncate text-sm text-slate-100" data-testid={`team-name-${m.id}`}>{m.name}</p><p className="truncate text-xs text-slate-500" data-testid={`team-email-${m.id}`}>{m.email}</p><p className="mt-1 text-[11px] text-slate-500" data-testid={`team-permissions-${m.id}`}>{descriptions[m.role]}</p></div>
        {canChange ? <><SimpleSelect value={m.role} onChange={(value) => update.mutate({ id: m.id, value })} options={me?.user.role === 'owner' ? roles : roles.filter((r) => r.value !== 'admin')} testId={`team-role-${m.id}`} className="w-32" />
          {removeId === m.id ? <><Button size="sm" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(m.id)} data-testid={`team-confirm-remove-${m.id}`}>Remove access</Button><Button size="sm" variant="ghost" onClick={() => setRemoveId(null)} data-testid={`team-keep-${m.id}`}>Keep</Button></> : <Button size="sm" variant="outline" onClick={() => setRemoveId(m.id)} data-testid={`team-remove-${m.id}`}>Remove</Button>}</>
          : <span className="rounded-full border border-slate-700 px-2.5 py-0.5 text-xs capitalize text-slate-200" data-testid={`team-role-label-${m.id}`}>{m.role}</span>}
      </div>;
    })}
    {manager && <div className="mt-6">
      <h3 className="text-sm font-medium text-slate-100" data-testid="invite-heading">Invite a teammate</h3>
      {!me?.user.email_verified && <p className="mt-2 text-xs text-amber-300" data-testid="invite-verification-required">Verify your email using the banner before sending invitations.</p>}
      <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-3" data-testid="invite-form">
        <Field label="Email address" htmlFor="invite-email" className="min-w-48 flex-1"><input id="invite-email" type="email" required value={email} disabled={!me?.user.email_verified} onChange={(e) => setEmail(e.target.value)} className={inputCls} data-testid="invite-email-input" placeholder="teammate@business.in" /></Field>
        <Field label="Role" htmlFor="invite-role"><SimpleSelect id="invite-role" value={role} onChange={(v) => setRole(v as RoleIn['role'])} options={me?.user.role === 'owner' ? roles : roles.filter((r) => r.value !== 'admin')} testId="invite-role-select" className="w-36" /></Field>
        <Button type="submit" disabled={!me?.user.email_verified || invite.isPending} className="bg-sky-500 text-[#0B0F19] hover:bg-sky-400" data-testid="invite-submit">{invite.isPending ? 'Creating…' : 'Send invitation'}</Button>
      </form>
      {invite.isError && <p role="alert" className="mt-2 text-xs text-red-300" data-testid="invite-error">{errorMessage(invite.error)}</p>}
      {link && <div className="mt-3 rounded-xl border border-sky-500/30 bg-sky-500/5 p-3" data-testid="invite-link-panel"><p className="text-xs text-slate-300" data-testid="invite-link-notice">Only the invited, verified email can accept. This link is displayed once.</p><input readOnly value={link} aria-label="Invitation link" className={`${inputCls} mt-2 text-xs`} data-testid="invite-link" /><Button type="button" size="sm" variant="outline" className="mt-2" data-testid="invite-copy-link" onClick={() => navigator.clipboard.writeText(link).then(() => toast.success('Invitation link copied')).catch(() => toast.error('Select and copy the link above.'))}>Copy invitation link</Button></div>}
      <h3 className="mt-6 text-sm font-medium text-slate-100" data-testid="pending-invites-title">Pending invitations</h3>
      {invitations.isError && <p className="mt-2 text-xs text-red-300" data-testid="invitations-load-error">{errorMessage(invitations.error)}</p>}
      {invitations.data?.length === 0 && <p className="mt-2 text-xs text-slate-500" data-testid="invitations-empty">No pending invitations.</p>}
      {invitations.data?.map((i) => <div key={i.id} className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 p-3" data-testid={`invitation-${i.id}`}><div className="min-w-0 flex-1"><p className="truncate text-sm text-slate-200" data-testid={`invitation-email-${i.id}`}>{i.email}</p><p className="text-xs text-slate-500" data-testid={`invitation-status-${i.id}`}>{i.role} · expires {new Date(i.expires_at).toLocaleDateString('en-IN')} · {i.delivery === 'accepted' ? 'Email accepted by provider' : i.delivery === 'failed' ? 'Email failed — share the saved link or revoke and retry' : 'Email pending'}</p></div>{(me?.user.role === 'owner' || i.role !== 'admin') && <Button variant="outline" size="sm" disabled={revoke.isPending} onClick={() => revoke.mutate(i.id)} data-testid={`invitation-revoke-${i.id}`}>Revoke</Button>}</div>)}
    </div>}
  </Panel>;
}