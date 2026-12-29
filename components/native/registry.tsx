import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import ContactPage from "./ContactPage";
import CookiesPage from "./CookiesPage";
import ImageToHeightmapPage from "./ImageToHeightmapPage";
import PrivacyPage from "./PrivacyPage";
import TermsPage from "./TermsPage";
import BitDepthComparePage from "./BitDepthComparePage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/contact/": ContactPage,
  "/cookies/": CookiesPage,
  "/image-to-heightmap/": ImageToHeightmapPage,
  "/privacy/": PrivacyPage,
  "/terms/": TermsPage,
  "/16-bit-vs-8-bit-heightmap/": BitDepthComparePage,
  "/16-bit-vs-8-bit-heightmap": BitDepthComparePage,
};

