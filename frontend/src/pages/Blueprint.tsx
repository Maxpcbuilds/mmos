import { Children, isValidElement } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowLeft, BookOpen } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Logo } from "@/components/common";
import { cn } from "@/lib/utils";
import blueprint from "@/content/blueprint.md?raw";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

function textOf(node: ReactNode): string {
  return Children.toArray(node)
    .map((c) => (typeof c === "string" || typeof c === "number" ? String(c) : isValidElement<{ children?: ReactNode }>(c) ? textOf(c.props.children) : ""))
    .join("");
}

const toc = [...blueprint.matchAll(/^## (.+)$/gm)].map((m) => {
  const title = m[1].replace(/\*/g, "");
  return { title, id: slug(title) };
});

export default function Blueprint() {
  return (
    <div className="min-h-screen bg-app">
      <header className="sticky top-0 z-40 border-b border-neutral-200 bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-5 lg:px-8">
          <Logo />
          <span className="hidden items-center gap-1.5 rounded-full border border-neutral-300 px-2.5 py-1 tabular-nums text-xs text-neutral-700 sm:inline-flex" data-testid="blueprint-revision-badge">
            <BookOpen className="size-3" /> Blueprint · Rev 3.1 · read-only
          </span>
          <div className="ml-auto flex gap-2">
            <Link to="/" data-testid="blueprint-back-home" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "gap-1.5")}><ArrowLeft className="size-3.5" /> Home</Link>
            <Link to="/app/overview" data-testid="blueprint-open-demo" className={cn(buttonVariants({ size: "sm" }), "bg-brand-600 text-on-fill hover:bg-brand-700")}>Demo dashboard</Link>
          </div>
        </div>
      </header>
      <div className="mx-auto grid max-w-7xl gap-10 px-5 py-10 lg:grid-cols-[240px_1fr] lg:px-8">
        <aside className="hidden lg:block">
          <nav className="sticky top-24 flex max-h-[calc(100vh-8rem)] flex-col gap-0.5 overflow-y-auto pr-2" data-testid="blueprint-toc">
            <p className="eyebrow mb-3">Contents</p>
            {toc.map((t) => (
              <a key={t.id} href={`#${t.id}`} data-testid={`blueprint-toc-${t.id}`} className="rounded-md px-2 py-1.5 text-sm text-neutral-600 transition-colors hover:bg-neutral-200/50 hover:text-neutral-900">{t.title}</a>
            ))}
          </nav>
        </aside>
        <article className="min-w-0 max-w-3xl" data-testid="blueprint-document">
          <Markdown
            remarkPlugins={[remarkGfm]}
            components={{
              h1: ({ children }) => <h1 className="text-3xl font-bold tracking-tight text-neutral-900 sm:text-4xl">{children}</h1>,
              h2: ({ children }) => <h2 id={slug(textOf(children))} className="mt-14 scroll-mt-24 border-t border-neutral-200 pt-8 text-2xl font-semibold tracking-tight text-neutral-950">{children}</h2>,
              h3: ({ children }) => <h3 className="mt-8 text-lg font-semibold text-neutral-900">{children}</h3>,
              p: ({ children }) => <p className="mt-4 leading-relaxed text-neutral-700">{children}</p>,
              ul: ({ children }) => <ul className="mt-4 list-disc space-y-2 pl-5 text-neutral-700 marker:text-brand-600">{children}</ul>,
              ol: ({ children }) => <ol className="mt-4 list-decimal space-y-2 pl-5 text-neutral-700 marker:text-brand-600">{children}</ol>,
              li: ({ children }) => <li className="leading-relaxed">{children}</li>,
              strong: ({ children }) => <strong className="font-semibold text-neutral-900">{children}</strong>,
              em: ({ children }) => <em className="text-neutral-600">{children}</em>,
              a: ({ children, href }) => <a href={href} className="text-brand-600 hover:text-brand-700">{children}</a>,
              hr: () => <hr className="my-10 border-neutral-200" />,
              blockquote: ({ children }) => <blockquote className="mt-6 rounded-xl border border-sky-400/40 bg-sky-50/40 px-5 py-1 text-sky-900 [&_p]:text-sky-900">{children}</blockquote>,
              code: ({ children, className }) =>
                className ? <code className={cn(className, "tabular-nums text-xs")}>{children}</code> : <code className="rounded bg-neutral-200/80 px-1.5 py-0.5 tabular-nums text-xs text-brand-800">{children}</code>,
              pre: ({ children }) => <pre className="mt-5 overflow-x-auto rounded-xl border border-neutral-200 bg-sunken p-4 text-neutral-700">{children}</pre>,
              table: ({ children }) => <div className="mt-5 overflow-x-auto rounded-xl border border-neutral-200"><table className="w-full min-w-[560px] text-left text-sm">{children}</table></div>,
              thead: ({ children }) => <thead className="bg-surface text-xs text-neutral-600">{children}</thead>,
              th: ({ children }) => <th className="px-4 py-3 font-medium">{children}</th>,
              td: ({ children }) => <td className="border-t border-neutral-200 px-4 py-3 align-top text-neutral-700">{children}</td>,
            }}
          >
            {blueprint}
          </Markdown>
        </article>
      </div>
    </div>
  );
}
