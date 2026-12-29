"use client";

import { usePathname } from "next/navigation";
import type { SiteConfig } from "@/lib/site-config";
import { SiteEvents } from "@/components/SiteEvents";

function norm(path: string): string {
  if (!path) return "/";
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

export function SiteHeader({ config, currentPath }: { config: SiteConfig; currentPath?: string }) {
  const pathname = usePathname();
  const path = norm(currentPath ?? pathname ?? "/");
  const nav = config.nav ?? [];
  const brandName = config.brandName || "Height Map Generator";
  const logo = config.brandLogo || null;
  const isActive = (href: string) => norm(href) === path;

  return (
    <>
      <a className="ss-skip" href="#main">
        Skip to content
      </a>
      <header className="site-header" data-chrome="site">
        <div className="ss-container site-header-inner">
          <a className="site-brand" href="/" aria-label={brandName}>
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="brand-logo" src={logo} alt="" width={36} height={36} />
            ) : null}
            <span className="site-brand-name">{brandName}</span>
          </a>
          <nav className="site-nav" aria-label="Primary">
            {nav.filter((item) => norm(item.href) !== "/").map((item) => (
              <a key={item.href} href={item.href} aria-current={isActive(item.href) ? "page" : undefined}>
                {item.label}
              </a>
            ))}
          </nav>
          <details className="site-menu">
            <summary aria-label="Menu">
              <svg
                aria-hidden="true"
                width="22"
                height="22"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <path d="M3 6h14M3 10h14M3 14h14" />
              </svg>
            </summary>
            <nav className="site-drawer" aria-label="Menu">
              {nav.map((item) => (
                <a key={item.href} href={item.href} aria-current={isActive(item.href) ? "page" : undefined}>
                  {item.label}
                </a>
              ))}
            </nav>
          </details>
        </div>
      </header>
    </>
  );
}

export function SiteFooter({ config }: { config: SiteConfig }) {
  const groups = config.footerGroups ?? [];
  const footerNote = config.footerNote || "";
  return (
    <footer className="site-footer" data-chrome="site">
      <SiteEvents />
      <div className="ss-container">
        <div className="site-footer-inner">
          {groups.map((group) => (
            <div key={group.title} className="site-footer-group">
              <p className="site-footer-title">{group.title}</p>
              <ul>
                {group.links.map((link) => (
                  <li key={link.href}>
                    <a href={link.href}>{link.label}</a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        {footerNote ? <p className="site-footer-note">{footerNote}</p> : null}
      </div>
    </footer>
  );
}
