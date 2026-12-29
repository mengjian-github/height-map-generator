import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { CopySectionView, PageIntro } from "@/components/site/PageSections";
import type { NativeRouteProps } from "./registry";

export default function PrivacyPage({ content, config }: NativeRouteProps) {
  const sections = content.sections ?? [];
  return (
    <>
      <a className="site-skip" href="#main">
        Skip to content
      </a>
      <SiteHeader config={config} currentPath="/privacy/" />
      <main id="main">
        <PageIntro title={content.h1} lead={content.heroText} />
        {sections.map((section) => (
          <CopySectionView key={section.id} section={section} />
        ))}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
