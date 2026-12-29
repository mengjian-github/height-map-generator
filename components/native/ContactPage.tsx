import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { CopySectionView, PageIntro } from "@/components/site/PageSections";
import ContactForm from "./ContactForm";
import type { NativeRouteProps } from "./registry";

export default function ContactPage({ content, config }: NativeRouteProps) {
  const sections = content.sections ?? [];
  return (
    <>
      <a className="site-skip" href="#main">
        Skip to content
      </a>
      <SiteHeader config={config} currentPath="/contact/" />
      <main id="main">
        <PageIntro title={content.h1} lead={content.heroText} />
        <section className="site-contact" id="contact-form">
          <div className="ss-container">
            <ContactForm
              labels={{
                email: "Your email address",
                message: "Your message",
                submit: "Send message",
                sending: "Sending…",
                sent: "Thanks — your message was received and stored. We reply by email.",
                error: "Your message could not be sent right now. Please try again in a moment.",
              }}
            />
          </div>
        </section>
        {sections.map((section) => (
          <CopySectionView key={section.id} section={section} />
        ))}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
