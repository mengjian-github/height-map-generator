import type { ReactNode } from "react";
import copy from "@/content/16-bit-vs-8-bit-heightmap.json";
import { Section, Cards, Points, inline } from "@/components/Layout";
import { PageIntro, type CopySection } from "@/components/site/PageSections";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import type { NativeRouteProps } from "./registry";

function renderBody(body: string): ReactNode[] {
  return body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block, index) => {
      if (block.startsWith("|")) {
        const lines = block
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        const cells = (line: string) =>
          line.replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
        const head = cells(lines[0] ?? "");
        const rows = lines
          .slice(1)
          .filter((line) => !/^\|[\s:|-]+\|$/.test(line))
          .map(cells);
        return (
          <table key={`table-${index}`}>
            <thead>
              <tr>
                {head.map((cell, cellIndex) => (
                  <th key={cellIndex} scope="col">
                    {inline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex}>{inline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        );
      }
      return block;
    });
}

export default function BitDepthComparePage({ config }: NativeRouteProps) {
  const sections = copy.sections as CopySection[];
  const [first, ...rest] = sections;
  const ctas = copy.ctas ?? [];

  return (
    <>
      <SiteHeader config={config} currentPath="/16-bit-vs-8-bit-heightmap/" />
      <main id="main">
        <PageIntro title={copy.h1} lead={copy.heroText} />

        {first ? (
          <Section id={first.id} title={first.title}>
            {ctas.length ? (
              <div className="ss-action">
                {ctas.map((cta) => (
                  <a
                    key={cta.href + cta.label}
                    className={cta.primary ? "ss-primary" : "ss-secondary"}
                    href={cta.href}
                  >
                    {cta.label}
                  </a>
                ))}
              </div>
            ) : null}
            {renderBody(first.body ?? "")}
            {first.items?.length ? (
              <Points
                items={first.items.map((item) => ({
                  title: item.title ?? "",
                  body: item.body ?? "",
                }))}
              />
            ) : null}
          </Section>
        ) : null}

        {rest.map((section) => {
          const items = section.items ?? [];
          return (
            <Section key={section.id} id={section.id} title={section.title}>
              {renderBody(section.body ?? "")}
              {items.length >= 3 ? (
                <Cards>
                  {items.map((item) => (
                    <article key={item.title}>
                      {item.title ? <h3>{item.title}</h3> : null}
                      {item.body ? <p>{inline(item.body)}</p> : null}
                    </article>
                  ))}
                </Cards>
              ) : items.length ? (
                <Points
                  items={items.map((item) => ({
                    title: item.title ?? "",
                    body: item.body ?? "",
                  }))}
                />
              ) : null}
            </Section>
          );
        })}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
