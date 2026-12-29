import { Section, Points, Faq, inline } from "@/components/Layout";
import type { ReactNode } from "react";

export type CopySection = {
  id: string;
  title?: string;
  body?: string;
  items?: Array<{ title?: string; body?: string }>;
  steps?: Array<{ title?: string; body?: string }>;
  table?: {
    columns?: string[];
    rows?: Array<{ cells: string[] } | string[]>;
    caption?: string;
  };
};

export function Paragraphs({ text }: { text: string }) {
  const parts = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  return (
    <>
      {parts.map((p, i) => (
        <p key={i}>{inline(p)}</p>
      ))}
    </>
  );
}

function CopyTable({ table }: { table: NonNullable<CopySection["table"]> }) {
  const cols = table.columns ?? [];
  const rows = (table.rows ?? []).map((r) => (Array.isArray(r) ? r : r.cells));
  return (
    <div className="ss-scroll">
      <table className="ss-table">
        {table.caption ? <caption>{table.caption}</caption> : null}
        {cols.length ? (
          <thead>
            <tr>
              {cols.map((c, i) => (
                <th key={i} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
        ) : null}
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((cell, j) => (
                <td key={j}>{inline(cell)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One copy section: title, prose, optional list, steps or table. */
export function CopySectionView({
  section,
  children,
  className,
}: {
  section: CopySection;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <Section id={section.id} title={section.title ?? ""} className={className}>
      {section.body ? <Paragraphs text={section.body} /> : null}
      {section.items?.length ? (
        <Points items={section.items.map((item) => ({ title: item.title ?? "", text: item.body ?? "" }))} />
      ) : null}
      {section.steps?.length ? (
        <Points ordered items={section.steps.map((step) => ({ title: step.title ?? "", text: step.body ?? "" }))} />
      ) : null}
      {section.table ? <CopyTable table={section.table} /> : null}
      {children}
    </Section>
  );
}

export function FaqSection({
  id = "faq",
  title = "Questions",
  faq,
}: {
  id?: string;
  title?: string;
  faq?: Array<{ question: string; answer: string }>;
}) {
  if (!faq?.length) return null;
  return (
    <Section id={id} title={title}>
      <Faq items={faq.map((f) => ({ question: f.question, answer: inline(f.answer) }))} />
    </Section>
  );
}

export function PageIntro({ title, lead }: { title: string; lead?: string }) {
  return (
    <section className="site-page-intro">
      <div className="ss-container">
        <h1>{title}</h1>
        {lead ? (
          <div className="site-page-lead">
            <Paragraphs text={lead} />
          </div>
        ) : null}
      </div>
    </section>
  );
}
