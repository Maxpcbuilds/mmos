// Mirrors backend/models/customer.py — keep in sync by hand.
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";
import { useMe } from './auth';
import { msg } from "./i18n";

export type Segment = "retainer" | "project" | "lead" | "inactive";
/** What each segment is called on screen. The stored values (retainer, project, lead, inactive) never change. */
export const SEGMENT_LABELS: Record<Segment, string> = {
  lead: msg("Lead"),
  retainer: msg("Active Account"),
  project: msg("One-time Client"),
  inactive: msg("Inactive"),
};
export type NoteType = "call" | "email" | "meeting" | "note";

export interface CustomerNote {
  id: string;
  date: string;
  type: NoteType;
  note: string;
}

export interface CustomerIn {
  name: string;
  contact_person: string;
  email: string;
  phone: string;
  city: string;
  state_code: string;
  gstin: string | null;
  segment: Segment;
  source: string;
  next_follow_up: string | null;
  /** The customer agreed to WhatsApp messages from this business (needed for WhatsApp reminders). Omit to leave unchanged. */
  whatsapp_ok?: boolean;
}

export interface CustomerOut extends CustomerIn {
  id: string;
  whatsapp_ok: boolean;
  whatsapp_opted_out_at: string | null;
  notes: CustomerNote[];
  created_at: string;
  updated_at: string;
}

export interface NoteIn {
  type: NoteType;
  note: string;
}

export const CUSTOMERS_KEY = ["customers"] as const;

export function useCustomers() {
  const me = useMe().data;
  return useQuery({ queryKey: [...CUSTOMERS_KEY, me?.user.id, me?.organization.id], queryFn: () => apiGet<CustomerOut[]>("/customers"), enabled: !!me });
}
