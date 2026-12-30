import { Section } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { CopySectionView, FaqSection, PageIntro } from "@/components/site/PageSections";
import type { NativeRouteProps } from "./registry";

export default function HeightmapVsDisplacementPage({ content, config }: NativeRouteProps) {
  const sections = content.sections ?? [];
  const ctas = content.ctas ?? [];
  const primary = ctas.find((c) => c.primary) ?? ctas[0];
  const secondary = ctas.find((c) => !c.primary);

  return (
    <>
      <SiteHeader config={config} currentPath="/heightmap-vs-displacement/" />
      <main id="main">
        <PageIntro title={content.h1} lead={content.heroText} />

        {sections.map((section) => (
          <CopySectionView key={section.id} section={section} />
        ))}

        <FaqSection id="faq" title="Heightmap vs displacement map questions" faq={content.faq} />

        {primary ? (
          <Section id="try-tool" title={primary.label}>
            <p>
              <a className="ss-primary ss-button-link" href={primary.href}>
                {primary.label}
              </a>
              {secondary ? (
                <>
                  {" "}
                  <a className="ss-secondary ss-button-link" href={secondary.href}>
                    {secondary.label}
                  </a>
                </>
              ) : null}
            </p>
          </Section>
        ) : null}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
