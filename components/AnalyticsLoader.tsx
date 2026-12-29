"use client";

import { useEffect } from "react";
import siteConfig from "@/lib/site-config.json";

type AnalyticsTags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

type TagWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
};

export default function AnalyticsLoader() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const tags = (siteConfig as { analyticsTags?: AnalyticsTags }).analyticsTags;
    if (!tags || typeof tags !== "object") return;

    const w = window as TagWindow;

    const mount = (key: string, src: string, setup?: (el: HTMLScriptElement) => void, defer = false) => {
      if (document.querySelector(`script[data-shipsite-analytics="${key}"]`)) return;
      const existing = Array.from(document.scripts).some((s) => s.src && s.src === new URL(src, window.location.href).href);
      if (existing) return;
      const el = document.createElement("script");
      el.src = src;
      el.async = !defer;
      if (defer) el.defer = true;
      el.setAttribute("data-shipsite-analytics", key);
      setup?.(el);
      document.head.appendChild(el);
    };

    if (typeof tags.ga4 === "string" && tags.ga4.trim()) {
      const ga4 = tags.ga4.trim();
      w.dataLayer = w.dataLayer || [];
      if (!w.gtag) {
        w.gtag = function () { w.dataLayer!.push(arguments); };
      }
      w.gtag("js", new Date());
      w.gtag("config", ga4);
      mount("ga4", `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4)}`);
    }

    if (typeof tags.clarity === "string" && tags.clarity.trim()) {
      const clarity = tags.clarity.trim();
      if (!w.clarity) {
        const queue: ((...args: unknown[]) => void) & { q?: IArguments[] } = function () {
          queue.q = queue.q || [];
          queue.q.push(arguments);
        };
        w.clarity = queue;
      }
      mount("clarity", `https://www.clarity.ms/tag/${encodeURIComponent(clarity)}`);
    }

    if (typeof tags.gtm === "string" && tags.gtm.trim()) {
      const gtm = tags.gtm.trim();
      w.dataLayer = w.dataLayer || [];
      if (!w.dataLayer.some((entry) => entry && typeof entry === "object" && (entry as Record<string, unknown>).event === "gtm.js" && (entry as Record<string, unknown>)["gtm.start"])) {
        w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      }
      mount("gtm", `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtm)}`);
    }

    if (typeof tags.cloudflare === "string" && tags.cloudflare.trim()) {
      const token = tags.cloudflare.trim();
      mount("cloudflare", "https://static.cloudflareinsights.com/beacon.min.js", (el) => {
        el.setAttribute("data-cf-beacon", JSON.stringify({ token }));
      }, true);
    }

    const plausible = tags.plausible;
    if (plausible && typeof plausible.src === "string" && typeof plausible.domain === "string" && plausible.domain.trim()) {
      const plausibleDomain = plausible.domain.trim();
      try {
        const parsed = new URL(plausible.src);
        if (parsed.protocol === "https:") {
          mount("plausible", plausible.src, (el) => {
            el.setAttribute("data-domain", plausibleDomain);
          }, true);
        }
      } catch {
        // Skip an invalid Plausible URL.
      }
    }
  }, []);

  return null;
}
