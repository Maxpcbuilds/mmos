// Indian formatting helpers. All money in the data layer is integer paise.
// Numbers, ₹ amounts and DD/MM/YYYY dates look the same in every language; only words (like "min ago") are translated.
import { t } from "./i18n";

const inr2 = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const inr0 = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

/** ₹1,23,456.00 from paise */
export const formatINR = (paise: number) => inr2.format(paise / 100);
/** ₹1,23,456 from paise (no decimals, for KPIs/charts) */
export const formatINR0 = (paise: number) => inr0.format(paise / 100);

/** Compact Indian units: ₹4.2L, ₹1.1Cr */
export function formatINRCompact(paise: number): string {
  const r = paise / 100;
  if (Math.abs(r) >= 1e7) return `₹${(r / 1e7).toFixed(2)}Cr`;
  if (Math.abs(r) >= 1e5) return `₹${(r / 1e5).toFixed(1)}L`;
  if (Math.abs(r) >= 1e3) return `₹${(r / 1e3).toFixed(1)}K`;
  return `₹${r.toFixed(0)}`;
}

/** DD/MM/YYYY from an ISO date string (YYYY-MM-DD...) */
export function formatDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const PHONE_REGEX = /^(\+91[\s-]?)?[6-9]\d{9}$/;

/** 0–4 password strength score */
export function passwordStrength(pw: string): number {
  let s = 0;
  if (pw.length >= 8) s++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  return s;
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

const istDateTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

/** "12/11/2026, 9:05 am IST" from a full ISO timestamp, always in India time. */
export function formatDateTimeIST(iso: string): string {
  return `${istDateTime.format(new Date(iso))} IST`;
}

/** "just now", "5 min ago", "3 h ago", then DD/MM/YYYY (India time). */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const minutes = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return t("just now");
  if (minutes < 60) return t("{n} min ago", { n: minutes });
  if (minutes < 24 * 60) return t("{n} h ago", { n: Math.round(minutes / 60) });
  return formatDateTimeIST(iso).split(",")[0];
}
