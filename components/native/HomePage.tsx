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
  const closing = sections.find((section) => section.id === "generate-next") ?? sections[sections.length - 1];
  const middle = sections.filter((section) => section !== closing);

  return (
    <>
      <SiteHeader config={config} currentPath="/" />
      <main id="main">
        <HeroTool id="terrain-studio-intro" title={content.h1} intro={content.heroText}>
          <TerrainStudio t={t} />
        </HeroTool>

        {middle.map((section) =>
          section.id === "faq" && content.faq?.length ? (
            <Section key="faq" id="faq" title={section.title}>
              <Faq items={content.faq} />
            </Section>
          ) : (
            <Section key={section.id} id={section.id} title={section.title}>
              {section.body ? <Paragraphs text={section.body} /> : null}
              {section.items?.length ? (
                <Points items={section.items.map((item) => ({ title: item.title, text: item.body }))} />
              ) : null}
              {section.steps?.length ? (
                <Points ordered items={section.steps.map((step) => ({ title: step.title, text: step.body }))} />
              ) : null}
            </Section>
          )
        )}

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
