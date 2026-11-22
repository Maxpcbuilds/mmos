import { Fragment, useEffect } from "react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Logo } from "@/components/common";
import { LEGAL_DOCS, LEGAL_LINKS } from "@/content/legal";
import type { Block, LegalDoc } from "@/content/legal";
import { useLegalDetails } from "@/lib/platform";
import type { LegalDetails } from "@/lib/platform";
import { cn } from "@/lib/utils";

const MISSING: Record<string, string> = {
  legal_name: "legal name", city: "city and state", contact_email: "contact email", grievance_officer: "Grievance Officer's name",
  grievance_email: "Grievance Officer's email", support_hours: "support hours",
};

/** Fill {{placeholders}} from the company details; anything not set yet shows as a visible amber marker. */
function fill(text: string, d: LegalDetails | undefined): ReactNode[] {
  const values: Record<string, string> = {
    ...(d ? Object.fromEntries(Object.entries(d).map(([k, v]) => [k, String(v ?? "")])) : {}),
    brand: d?.brand || "MAXIMUMOS",
    phone_line: d?.phone ? `Phone: ${d.phone}` : "",
    support_hours: (d?.support_hours ?? "").replace(/(\d) (am|pm)\b/gi, "$1 $2"), // "11 pm" never splits across lines
    ai_note: d?.ai_billing === "paid"
      ? "We use Google's paid service, under which Google does not use these requests to improve its products."
      : "We currently use Google's free service, under which Google may use these requests (but never your customers' contact details) to improve its products; we keep what is sent to a minimum.",
  };
  return text.split(/(\{\{\w+\}\})/g).map((part, i) => {
    const key = part.match(/^\{\{(\w+)\}\}$/)?.[1];
    if (!key) return <Fragment key={i}>{part}</Fragment>;
    if (values[key]) return <Fragment key={i}>{values[key]}</Fragment>;
    if (key === "phone_line") return null;
    return <mark key={i} className="rounded bg-amber-600/15 px-1 text-amber-800" data-testid="legal-missing">[{MISSING[key] ?? key} — to be added]</mark>;
  });
}

function BlockView({ block, d }: { block: Block; d: LegalDetails | undefined }) {
  if (Array.isArray(block)) {
    return <ul className="ml-5 list-disc space-y-2">{block.map((item) => <li key={item}>{fill(item, d)}</li>)}</ul>;
  }
  if (block === "{{phone_line}}" && !d?.phone) return null;
  return <p>{fill(block, d)}</p>;
}

export default function Legal() {
  const { pathname } = useLocation();
  const doc: LegalDoc = LEGAL_DOCS[(pathname.replace("/", "") || "privacy") as LegalDoc["slug"]] ?? LEGAL_DOCS.privacy;
  const { data } = useLegalDetails();
  useEffect(() => {
    document.title = `${doc.title} · MAXIMUMOS`;
    window.scrollTo(0, 0);
  }, [doc.title]);
  return (
    <div className="min-h-screen bg-app text-neutral-700" data-testid={`legal-${doc.slug}`}>
      <header className="border-b border-neutral-200/70">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4">
          <Logo />
          <Link to="/" className="flex items-center gap-1.5 text-sm text-neutral-600 hover:text-neutral-800"><ArrowLeft className="size-4" /> Home</Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-10 sm:py-14">
        <nav className="mb-8 flex flex-wrap gap-2 text-xs" aria-label="Legal pages">
          {LEGAL_LINKS.map((l) => (
            <Link key={l.to} to={l.to} className={cn("rounded-full border px-3 py-1", pathname === l.to ? "border-brand-600/50 bg-brand-600/10 text-brand-800" : "border-neutral-200 text-neutral-600 hover:text-neutral-800")}>{l.label}</Link>
          ))}
        </nav>
        <h1 className="font-heading text-3xl font-semibold text-neutral-900" data-testid="legal-title">{doc.title}</h1>
        {doc.slug !== "contact" && <p className="mt-2 text-xs text-neutral-500">Effective {data?.effective_date ?? "—"} · version {data?.version ?? "—"}</p>}
        <p className="mt-6 leading-relaxed">{fill(doc.intro, data)}</p>
        {doc.sections.map((s) => (
          <section key={s.heading} className="mt-9">
            <h2 className="mb-3 text-lg font-semibold text-neutral-900">{s.heading}</h2>
            <div className="space-y-3 text-base leading-relaxed">{s.blocks.map((b, i) => <BlockView key={i} block={b} d={data} />)}</div>
          </section>
        ))}
        <p className="mt-12 border-t border-neutral-200 pt-6 text-xs text-neutral-400">© {new Date().getFullYear()} {data?.legal_name || "MAXIMUMOS"}</p>
      </main>
    </div>
  );
}
