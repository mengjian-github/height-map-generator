import { HeroTool, Section } from "@/components/Layout";
import { uiStringsFor } from "@/lib/ui-strings";
import { siteConfig } from "@/lib/site-config";
import HeightmapImageStudio from "./HeightmapImageStudio";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { CopySectionView, FaqSection } from "@/components/site/PageSections";
import type { NativeRouteProps } from "./registry";

export default function ImageToHeightmapPage({ content, config }: NativeRouteProps) {
  const t = uiStringsFor(siteConfig.language);
  const sections = content.sections ?? [];

  return (
    <>
      <SiteHeader config={config} currentPath="/image-to-heightmap/" />
      <main id="main">
        <HeroTool id="image-to-heightmap" title={content.h1} intro={content.heroText}>
          <HeightmapImageStudio t={t} />
        </HeroTool>

        {sections.map((section) =>
          section.id === "faq" ? (
            <FaqSection key={section.id} id="faq" title={section.title} faq={content.faq} />
          ) : (
            <CopySectionView key={section.id} section={section} />
          ),
        )}

        <Section id="bit-depth-guide" title="Choosing 8-bit or 16-bit output">
          <p>
            Not sure whether to export 8-bit or 16-bit grayscale for Blender, Unreal or Unity? Read{" "}
            <a href="/16-bit-vs-8-bit-heightmap/">16-bit vs 8-bit heightmap: what changes and when it matters</a>.
          </p>
        </Section>

        <Section id="try-tool" title={content.ctas?.find((c) => c.primary)?.label ?? "Open the converter"}>
          <p>
            <a className="ss-primary ss-button-link" href="#image-to-heightmap">
              {content.ctas?.find((c) => c.primary)?.label ?? "Convert a picture to a height map"}
            </a>
          </p>
        </Section>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
