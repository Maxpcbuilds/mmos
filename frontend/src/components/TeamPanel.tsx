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
const descriptions: Record<string, string> = { owner: 'Business, team, customers and security activity', admin: 'Business and customers; manage Staff and Accountant access', staff: 'Customers and follow-ups; business profile is read-only', accountant: 'Invoices, payments, expenses and reports; business profile read-only' };

function useTeamManagement() {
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
  return { me, manager, members, invitations, email, setEmail, role, setRole, link, setLink, removeId, setRemoveId, invite, update, remove, revoke };
}

type TeamState = ReturnType<typeof useTeamManagement>;

function availableRoles(owner: boolean) {
  return owner ? roles : roles.filter((role) => role.value !== 'admin');
}

function MemberControls({ member, team }: { member: MemberOut; team: TeamState }) {
  const owner = team.me?.user.role === 'owner';
  const canChange = team.manager && member.role !== 'owner' && member.user_id !== team.me?.user.id && (owner || member.role !== 'admin');
  if (!canChange) return <span className="rounded-full border border-neutral-300 px-2.5 py-0.5 text-xs capitalize text-neutral-800" data-testid={`team-role-label-${member.id}`}>{member.role}</span>;
  return (
    <>
      <SimpleSelect value={member.role} onChange={(value) => team.update.mutate({ id: member.id, value })} options={availableRoles(owner)} testId={`team-role-${member.id}`} className="w-32" />
      {team.removeId === member.id ? (
        <>
          <Button size="sm" variant="destructive" disabled={team.remove.isPending} onClick={() => team.remove.mutate(member.id)} data-testid={`team-confirm-remove-${member.id}`}>Remove access</Button>
          <Button size="sm" variant="ghost" onClick={() => team.setRemoveId(null)} data-testid={`team-keep-${member.id}`}>Keep</Button>
        </>
      ) : (
        <Button size="sm" variant="outline" onClick={() => team.setRemoveId(member.id)} data-testid={`team-remove-${member.id}`}>Remove</Button>
      )}
    </>
  );
}

function MemberList({ team }: { team: TeamState }) {
  if (team.members.isError) return <p role="alert" className="text-sm text-red-700" data-testid="team-load-error">{errorMessage(team.members.error)}</p>;
  return team.members.data?.map((member) => (
    <div key={member.id} className="flex flex-wrap items-center gap-3 border-b border-neutral-200 py-4" data-testid={`team-member-${member.id}`}>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-neutral-900" data-testid={`team-name-${member.id}`}>{member.name}</p>
        <p className="truncate text-xs text-neutral-500" data-testid={`team-email-${member.id}`}>{member.email}</p>
        <p className="mt-1 text-xs text-neutral-500" data-testid={`team-permissions-${member.id}`}>{descriptions[member.role]}</p>
      </div>
      <MemberControls member={member} team={team} />
    </div>
  ));
}

function InvitationRow({ invitation, team }: { invitation: InviteOut; team: TeamState }) {
  let status = 'Email pending';
  if (invitation.delivery === 'accepted') status = 'Email accepted by provider';
  else if (invitation.delivery === 'failed') status = 'Email failed — share the saved link or revoke and retry';
  const canRevoke = team.me?.user.role === 'owner' || invitation.role !== 'admin';
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-neutral-200 p-3" data-testid={`invitation-${invitation.id}`}>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-neutral-800" data-testid={`invitation-email-${invitation.id}`}>{invitation.email}</p>
        <p className="text-xs text-neutral-500" data-testid={`invitation-status-${invitation.id}`}>{invitation.role} · expires {new Date(invitation.expires_at).toLocaleDateString('en-IN')} · {status}</p>
      </div>
      {canRevoke && <Button variant="outline" size="sm" disabled={team.revoke.isPending} onClick={() => team.revoke.mutate(invitation.id)} data-testid={`invitation-revoke-${invitation.id}`}>Revoke</Button>}
    </div>
  );
}

function InviteSection({ team }: { team: TeamState }) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    team.invite.mutate({ email: team.email, role: team.role });
  };
  const verified = !!team.me?.user.email_verified;
  return (
    <div className="mt-6">
      <h3 className="text-sm font-medium text-neutral-900" data-testid="invite-heading">Invite a teammate</h3>
      {!verified && <p className="mt-2 text-xs text-amber-700" data-testid="invite-verification-required">Verify your email using the banner before sending invitations.</p>}
      <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-3" data-testid="invite-form">
        <Field label="Email address" htmlFor="invite-email" className="min-w-48 flex-1"><input id="invite-email" type="email" required value={team.email} disabled={!verified} onChange={(e) => team.setEmail(e.target.value)} className={inputCls} data-testid="invite-email-input" placeholder="teammate@business.in" /></Field>
        <Field label="Role" htmlFor="invite-role"><SimpleSelect id="invite-role" value={team.role} onChange={(value) => team.setRole(value as RoleIn['role'])} options={availableRoles(team.me?.user.role === 'owner')} testId="invite-role-select" className="w-36" /></Field>
        <Button type="submit" disabled={!verified || team.invite.isPending} className="bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="invite-submit">{team.invite.isPending ? 'Creating…' : 'Send invitation'}</Button>
      </form>
      {team.invite.isError && <p role="alert" className="mt-2 text-xs text-red-700" data-testid="invite-error">{errorMessage(team.invite.error)}</p>}
      {team.link && <div className="mt-3 rounded-xl border border-brand-500/30 bg-brand-500/5 p-3" data-testid="invite-link-panel"><p className="text-xs text-neutral-700" data-testid="invite-link-notice">Only the invited, verified email can accept. This link is displayed once.</p><input readOnly value={team.link} aria-label="Invitation link" className={`${inputCls} mt-2 text-xs`} data-testid="invite-link" /><Button type="button" size="sm" variant="outline" className="mt-2" data-testid="invite-copy-link" onClick={() => navigator.clipboard.writeText(team.link).then(() => toast.success('Invitation link copied')).catch(() => toast.error('Select and copy the link above.'))}>Copy invitation link</Button></div>}
      <h3 className="mt-6 text-sm font-medium text-neutral-900" data-testid="pending-invites-title">Pending invitations</h3>
      {team.invitations.isError && <p className="mt-2 text-xs text-red-700" data-testid="invitations-load-error">{errorMessage(team.invitations.error)}</p>}
      {team.invitations.data?.length === 0 && <p className="mt-2 text-xs text-neutral-500" data-testid="invitations-empty">No pending invitations.</p>}
      {team.invitations.data?.map((invitation) => <InvitationRow key={invitation.id} invitation={invitation} team={team} />)}
    </div>
  );
}

export default function TeamPanel() {
  const team = useTeamManagement();
  return (
    <Panel testId="settings-team">
      <PanelTitle title="Team & roles" sub="Verified, invitation-only access · each role is enforced on the server" />
      {!team.manager && team.me && <div className="rounded-xl border border-neutral-200 bg-surface p-4" data-testid="team-role-summary"><p className="text-sm font-medium capitalize text-neutral-900" data-testid="team-current-role">Your role: {team.me.user.role}</p><p className="mt-1 text-xs text-neutral-600" data-testid="team-current-permissions">{descriptions[team.me.user.role]}. The team directory is visible to Owners and Admins.</p></div>}
      <MemberList team={team} />
      {team.manager && <InviteSection team={team} />}
    </Panel>
  );
}