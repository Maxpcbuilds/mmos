import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Building2, ChevronDown, ChevronsUpDown, Check, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Panel, PanelTitle } from '@/components/common';
import { Field, SimpleSelect, businessTypes, indianStates, inputCls } from '@/components/fields';
import { apiGet } from '@/lib/api';
import { ROLE_LABEL, errorMessage, useMe } from '@/lib/auth';
import { ORGANIZATIONS_KEY } from '@/lib/organizations';
import type { OrgChoice, OrgCreate } from '@/lib/organizations';
import { changeBusiness } from '@/lib/session';
import { useT } from '@/lib/i18n';
import { initials } from '@/lib/format';

function useBusinesses() {
  const me = useMe().data;
  return useQuery({ queryKey: [...ORGANIZATIONS_KEY, me?.user.id, me?.organization.id], queryFn: () => apiGet<OrgChoice[]>('/organizations'), enabled: !!me });
}

function useSwitchBusiness() {
  return useMutation({ mutationFn: (id: string) => changeBusiness('/organizations/switch', { membership_id: id }), onError: (e) => toast.error(errorMessage(e)) });
}

/** The business you're working in, and the menu to switch. `card` is the Lime Night menu's box (initials, name, type
 *  and state); `rail` is the narrow menu's initials tile; `inline` is just the name. */
export function OrganizationSwitcher({ name, subtitle, variant = "inline", testId = "organization-switcher" }: { name: string; subtitle?: string; variant?: "inline" | "card" | "rail"; testId?: string }) {
  const { t } = useT();
  const businesses = useBusinesses();
  const change = useSwitchBusiness();
  const navigate = useNavigate();
  const tile = <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-brand-100 font-display text-sm font-bold text-brand-500" aria-hidden="true">{initials(name)}</span>;
  return <DropdownMenu>
    {variant === "card" ? (
      <DropdownMenuTrigger disabled={change.isPending} data-testid={testId} aria-label={t("Switch business")} className="flex w-full items-center gap-3 rounded-xl border border-neutral-200 bg-surface px-3 py-2.5 text-left transition-colors duration-200 hover:border-brand-300">
        {tile}
        <span className="min-w-0 flex-1">
          <span data-testid="topbar-business-name" className="block truncate text-[15px] font-semibold leading-snug text-neutral-900">{name}</span>
          {subtitle && <span className="block truncate text-xs text-menu-muted">{subtitle}</span>}
        </span>
        <ChevronsUpDown className="size-4 shrink-0 text-menu-muted" aria-hidden="true" />
      </DropdownMenuTrigger>
    ) : variant === "rail" ? (
      <DropdownMenuTrigger disabled={change.isPending} data-testid={testId} aria-label={`${t("Switch business")}: ${name}`} title={name} className="grid size-11 place-items-center rounded-xl border border-neutral-200 bg-surface transition-colors duration-200 hover:border-brand-300">
        {tile}
      </DropdownMenuTrigger>
    ) : (
      <DropdownMenuTrigger disabled={change.isPending} data-testid={testId} aria-label={t("Switch business")} className="flex max-w-[220px] items-center gap-1 text-left transition-colors hover:text-brand-700 sm:max-w-[320px]">
        <p data-testid="topbar-business-name" className="truncate text-base font-semibold text-neutral-900">{name}</p><ChevronDown className="size-3.5 shrink-0 text-neutral-500" />
      </DropdownMenuTrigger>
    )}
    <DropdownMenuContent align="start" className="w-64 border-neutral-200 bg-sunken" data-testid="organization-switcher-menu">
      {businesses.isError && <p data-testid="organization-list-error" className="p-3 text-xs text-red-700">{t("Could not load businesses. Open Settings to retry.")}</p>}
      {businesses.data?.map((b) => <DropdownMenuItem key={b.id} disabled={b.active || change.isPending} onClick={() => change.mutate(b.id)} data-testid={`switch-business-${b.id}`} className="justify-between">
        <span className="min-w-0"><span className="block truncate text-sm text-neutral-800">{b.name}</span><span className="text-xs text-neutral-500">{t(ROLE_LABEL[b.role])}</span></span>{b.active && <Check className="size-4 text-brand-700" />}
      </DropdownMenuItem>)}
      <DropdownMenuSeparator /><DropdownMenuItem data-testid="manage-businesses-link" onClick={() => navigate('/app/settings')}><Building2 className="size-4" />{t("Manage businesses")}</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}

const blank: OrgCreate = { name: '', legal_name: '', gstin: null, pan: '', state_code: '', city: '', address: '', business_type: '' };

export function OrganizationPanel() {
  const me = useMe().data;
  const businesses = useBusinesses();
  const change = useSwitchBusiness();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<OrgCreate>(blank);
  const create = useMutation({ mutationFn: () => changeBusiness('/organizations', form) });
  const submit = (e: FormEvent) => { e.preventDefault(); create.mutate(); };
  return <>
    <Panel testId="settings-organizations" className="mb-4">
      <PanelTitle title="Your businesses" sub="Separate workspaces, one login · one free trial per person, then a new business starts on Free" right={<Button size="sm" variant="outline" disabled={!me?.user.email_verified} onClick={() => { setForm(blank); create.reset(); setOpen(true); }} data-testid="create-business-button"><Plus className="size-3.5" /> New business</Button>} />
      {!me?.user.email_verified && <p className="mb-3 text-xs text-amber-700" data-testid="create-business-verification-required">Verify your email before creating another business workspace.</p>}
      {businesses.isError ? <Button variant="outline" size="sm" onClick={() => businesses.refetch()} data-testid="businesses-retry">Retry loading businesses</Button> : businesses.data?.map((b) => <div key={b.id} className="flex items-center gap-3 border-t border-neutral-200 py-3" data-testid={`business-card-${b.id}`}>
        <Building2 className="size-4 shrink-0 text-brand-700" /><div className="min-w-0 flex-1"><p className="truncate text-sm text-neutral-900">{b.name}</p><p className="text-xs capitalize text-neutral-500">{b.role} · INR</p></div>
        <Button variant="outline" size="sm" disabled={b.active || change.isPending} onClick={() => change.mutate(b.id)} data-testid={`business-switch-button-${b.id}`}>{b.active ? 'Current' : 'Switch'}</Button>
      </div>)}
    </Panel>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-h-[90vh] overflow-y-auto border-neutral-200 bg-sunken sm:max-w-lg" data-testid="create-business-dialog">
      <DialogHeader><DialogTitle data-testid="create-business-title">Create a business</DialogTitle><DialogDescription data-testid="create-business-description">A private workspace with you as Owner. Currency INR; Indian financial year.</DialogDescription></DialogHeader>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" data-testid="create-business-form">
        <Field label="Business name" htmlFor="new-business-name"><input id="new-business-name" required minLength={2} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} data-testid="new-business-name" /></Field>
        <Field label="Business type" htmlFor="new-business-type"><SimpleSelect id="new-business-type" value={form.business_type} onChange={(v) => setForm({ ...form, business_type: v })} options={businessTypes} placeholder="Choose type" testId="new-business-type" /></Field>
        <Field label="State" htmlFor="new-business-state"><SimpleSelect id="new-business-state" value={form.state_code} onChange={(v) => setForm({ ...form, state_code: v })} options={indianStates} placeholder="Choose state" testId="new-business-state" /></Field>
        <Field label="GSTIN (optional)" htmlFor="new-business-gstin"><input id="new-business-gstin" maxLength={15} value={form.gstin ?? ''} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() || null })} className={inputCls} data-testid="new-business-gstin" /></Field>
        {create.isError && <p role="alert" className="text-sm text-red-700 sm:col-span-2" data-testid="create-business-error">{errorMessage(create.error)}</p>}
        <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="outline" onClick={() => setOpen(false)} data-testid="create-business-cancel">Cancel</Button><Button type="submit" disabled={create.isPending} className="bg-brand-600 text-on-fill hover:bg-brand-700" data-testid="create-business-submit">{create.isPending ? 'Creating…' : 'Create business'}</Button></div>
      </form>
    </DialogContent></Dialog>
  </>;
}