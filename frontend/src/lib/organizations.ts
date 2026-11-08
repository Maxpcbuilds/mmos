import type { OrgUpdate, Role } from './auth';
export interface OrgCreate extends OrgUpdate {}
export interface OrgChoice { id: string; organization_id: string; name: string; role: Role; active: boolean }
export interface SwitchIn { membership_id: string }
export interface MemberOut { id: string; user_id: string; name: string; email: string; role: Role }
export interface RoleIn { role: Exclude<Role, 'owner'> }
export interface InviteIn extends RoleIn { email: string }
export interface InviteOut extends InviteIn { id: string; expires_at: string; delivery: 'pending' | 'accepted' | 'failed' }
export interface InviteCreated extends InviteOut { invitation_url: string }
export const ORGANIZATIONS_KEY = ['organizations'] as const;