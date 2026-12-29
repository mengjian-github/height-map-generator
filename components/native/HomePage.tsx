import { HeroTool, Section, Points, Faq, Closing, inline } from "@/components/Layout";
import { uiStringsFor } from "@/lib/ui-strings";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import TerrainStudio from "./TerrainStudio";
import type { NativeRouteProps } from "./registry";

function Paragraphs({ text }: { text: string }) {
  const parts = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  return (
    <>
      {parts.map((p, i) => (
        <p key={i}>{inline(p)}</p>
      ))}
    </>
  );
}

export default function HomePage({ content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language);
  const sections = content.sections ?? [];
  const closing = sections.length ? sections[sections.length - 1] : undefined;
  const middle = closing ? sections.slice(0, -1) : sections;

  return (
    <>
      <SiteHeader config={config} currentPath="/" />
      <main id="main">
        <HeroTool id="terrain-studio" title={content.h1} intro={content.heroText}>
          <TerrainStudio t={t} />
        </HeroTool>

        {middle.map((section) => (
          <Section key={section.id} id={section.id} title={section.title}>
            {section.body ? <Paragraphs text={section.body} /> : null}
            {section.items?.length ? (
              <Points items={section.items.map((item) => ({ title: item.title, text: item.body }))} />
            ) : null}
            {section.steps?.length ? (
              <Points ordered items={section.steps.map((step) => ({ title: step.title, text: step.body }))} />
            ) : null}
          </Section>
        ))}

        {sections.some((s) => s.id === "faq") ? null : null}
        {content.faq?.length ? (
          <Section id="faq" title="Questions">
            <Faq items={content.faq.map((f) => ({ question: f.question, answer: inline(f.answer) }))} />
          </Section>
        ) : null}

        {closing ? (
          <Closing
            id={closing.id}
            title={closing.title}
            line={closing.body}
            action={
              <a className="ss-primary ss-button-link" href="#terrain-studio">
                {content.ctas.find((c) => c.primary)?.label ?? "Generate terrain"}
              </a>
            }
          />
        ) : null}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
