// Mirrors backend/models/admin.py (tickets) and routers/support.py — keep in sync by hand.
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api";
import { useMe } from "./auth";

export type TicketCategory = "question" | "billing" | "bug" | "feature" | "account" | "privacy";
export type TicketStatus = "open" | "waiting" | "closed";
export interface TicketMessage { id: string; author: "customer" | "support"; author_name: string; text: string; at: string; internal?: boolean; }
export interface Ticket {
  id: string; number: string; subject: string; category: TicketCategory; status: TicketStatus; requester_name: string;
  created_at: string; updated_at: string; messages: TicketMessage[]; unread_by_customer: boolean;
}

export const CATEGORY_OPTIONS: { value: TicketCategory; label: string }[] = [
  { value: "question", label: "Question" }, { value: "billing", label: "Billing & plans" }, { value: "bug", label: "Something is broken" },
  { value: "feature", label: "Feature request" }, { value: "account", label: "Account & access" },
  { value: "privacy", label: "Privacy & my data" },
];
export const STATUS_LABEL: Record<TicketStatus, string> = { open: "Waiting for support", waiting: "Support replied", closed: "Closed" };

export const SUPPORT_KEY = ["support"] as const;

export function useTickets() {
  const me = useMe().data;
  return useQuery({ queryKey: [...SUPPORT_KEY, "tickets", me?.organization.id], queryFn: () => apiGet<Ticket[]>("/support/tickets"), enabled: !!me });
}

export function useTicket(id: string | null) {
  const me = useMe().data;
  return useQuery({ queryKey: [...SUPPORT_KEY, "ticket", id, me?.organization.id], queryFn: () => apiGet<Ticket>(`/support/tickets/${id}`), enabled: !!me && !!id });
}
