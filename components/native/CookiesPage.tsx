import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { CopySectionView, PageIntro } from "@/components/site/PageSections";
import type { NativeRouteProps } from "./registry";

export default function CookiesPage({ content, config }: NativeRouteProps) {
  const sections = content.sections ?? [];
  return (
    <>
      <SiteHeader config={config} currentPath="/cookies/" />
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
