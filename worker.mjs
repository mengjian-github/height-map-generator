// CSP script-src (CSP_SCRIPT_SRC wrangler var):
//   unset / anything else -> no script-src of either kind (the default). The
//                            enforced header still carries base-uri,
//                            object-src, frame-src, frame-ancestors and
//                            form-action on every response.
//   "enforce"             -> script-src joins the enforced header, by an
//                            explicit per-site decision.
// The default used to be Content-Security-Policy-Report-Only with no report
// endpoint: it enforced nothing, reported nowhere, and every browser logged a
// console error about it on every page, which the QA tester reported as the
// site's defect (Mashup Creator run_0a7bd2d5-2e9-infra-qa, 2026-11-14).
// Enforcing by default is not safe yet: the sites' ad and analytics tags load
// scripts the allowlist cannot foresee, and a blocked script is a broken tool
// or lost revenue that nothing on the page reports.
// The enforce allowlist comes from dist/__shipsite/csp.json (written by the
// postbuild generate-csp-manifest.mjs): per-route sha256 hashes for inline
// scripts plus the sanctioned external script hosts, with 'wasm-unsafe-eval'
// and blob: for the in-browser tools (WebAssembly decoders, blob-URL workers
// and audio worklets). A missing manifest or an unmapped route fails open: no
// script-src is sent for that response, with a console note so the gap is
// observable.
import siteConfig from "./lib/site-config.json" with { type: "json" };
import measurementMode from "./lib/shipsite-measure-mode.js";
import { handleShipsiteAuth } from "./lib/shipsite-auth.mjs";
import { handleShipsiteRelay } from "./lib/shipsite-relay.mjs";
import {
  handleMeFallback, handleLogoutFallback, handleAuthConfigFallback,
  handleGoogleStartFallback, handleGoogleCallbackFallback,
  handleStripeWebhook, handlePayPlan, handlePayStatus, offlineCheckoutHandler,
  fulfillStripeEvent,
} from "./backend/accounts.mjs";

const cspManifestCache = new WeakMap();

// The site's analytics report through its own Content-Security-Policy. A
// feature that reaches another host (sign-in, payments, a model download)
// adds that host to the header's connect-src or script-src; the measurement
// hosts stay beside it, whatever else the header names. Pitch Changer
// (2026-12-10): the build that turned sign-in on wrote `connect-src 'self'`
// plus Google's sign-in hosts, and every GA4 and Plausible hit was refused
// while the page still carried both tags. withMeasurementHosts runs on the
// final header, so the header can grow anywhere above it. A directive the
// header leaves out allows everything already; with default-src only, the
// directive is spelled out from it. Must stay a superset of what
// shared/measurement-csp.ts reads on the live page.
const MEASUREMENT_SCRIPT_HOSTS = [
  "https://www.googletagmanager.com", "https://*.googletagmanager.com",
  "https://www.google-analytics.com", "https://*.google-analytics.com",
  "https://www.clarity.ms", "https://*.clarity.ms",
  "https://static.cloudflareinsights.com",
  "https://plausible.io",
  "https://plausible.shipsolo.io",
  "https://scripts.clarity.ms",
];
const MEASUREMENT_CONNECT_HOSTS = [
  ...MEASUREMENT_SCRIPT_HOSTS,
  "https://*.analytics.google.com", "https://www.google.com",
  "https://cloudflareinsights.com",
  "https://scripts.clarity.ms",
  "https://plausible.shipsolo.io",
];

/** `policy` with the measurement hosts (plus `extraHosts`: the site's own Plausible and ad hosts from csp.json) in its connect-src and script-src. */
export function withMeasurementHosts(policy, extraHosts = []) {
  const parts = String(policy ?? "").split(";").map((part) => part.trim()).filter(Boolean);
  const named = (name) => parts.findIndex((part) => part.split(/\s+/)[0].toLowerCase() === name);
  const fallback = named("default-src");
  for (const [directive, hosts] of [["connect-src", MEASUREMENT_CONNECT_HOSTS], ["script-src", MEASUREMENT_SCRIPT_HOSTS]]) {
    let at = named(directive);
    if (at < 0) {
      if (fallback < 0) continue;
      parts.push(`${directive} ${parts[fallback].split(/\s+/).slice(1).join(" ")}`.trim());
      at = parts.length - 1;
    }
    const [name, ...sources] = parts[at].split(/\s+/);
    const kept = sources.filter((source) => source.toLowerCase() !== "'none'");
    const have = new Set(kept.map((source) => source.toLowerCase()));
    const added = [...hosts, ...extraHosts.filter((host) => /^https:\/\/[a-z0-9*.-]+$/i.test(String(host)))].filter((host) => !have.has(host.toLowerCase()) && have.add(host.toLowerCase()));
    if (!added.length && kept.length === sources.length) continue;
    parts[at] = [name, ...(kept.length || added.length ? [...kept, ...added] : ["'none'"])].join(" ");
  }
  return parts.join("; ");
}

function loadCspManifest(env, requestUrl) {
  let cached = cspManifestCache.get(env.ASSETS);
  if (!cached) {
    cached = env.ASSETS.fetch(new URL("/__shipsite/csp.json", requestUrl))
      .then(async (response) => {
        if (!response.ok) throw new Error(`status_${response.status}`);
        const manifest = await response.json();
        if (!manifest || typeof manifest !== "object" || typeof manifest.routes !== "object" || manifest.routes === null) {
          throw new Error("malformed_manifest");
        }
        return manifest;
      })
      .catch((error) => {
        console.warn(`csp-manifest-unavailable: withholding script-src (fail-open): ${error?.message ?? error}`);
        return null;
      });
    cspManifestCache.set(env.ASSETS, cached);
  }
  return cached;
}

// Request pathname -> manifest route key. Must stay behavior-identical to
// routeKeyForDistPath in scripts/generate-csp-manifest.mjs.
export function cspRouteKey(pathname) {
  let path = pathname;
  if (path.endsWith("/index.html")) path = path.slice(0, -"/index.html".length);
  else if (path.endsWith(".html")) path = path.slice(0, -".html".length);
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path === "" ? "/" : path;
}

// huggingface.co answers a model download whose Referer is a *.workers.dev
// page with a 404 and no CORS header, while the same request with no Referer,
// or with a custom-domain or pages.dev Referer, gets its CDN redirect and
// Access-Control-Allow-Origin (measured 2026-11-17). Under
// strict-origin-when-cross-origin every preview's on-device model failed to
// load and the tool fell back silently (Mashup Creator HTDemucs). A page on
// workers.dev (previews, dev Workers, a site with no domain yet) therefore
// sends no Referer off its own origin; a site on its own domain keeps the
// default policy, so ad networks, partners' referral reports and API keys
// restricted by referrer still see where the visitor came from. Must stay
// behavior-identical to referrerPolicyFor in worker.backend.mjs.
export function referrerPolicyFor(requestUrl) {
  let host = "";
  try { host = new URL(requestUrl).hostname.toLowerCase(); } catch { /* unparsable: strictest */ return "same-origin"; }
  return host === "workers.dev" || host.endsWith(".workers.dev") ? "same-origin" : "strict-origin-when-cross-origin";
}

// Search hygiene the asset layer leaves out (claude-seo audit of Beat Maker,
// 2026-11-18). Must stay behavior-identical to the same functions in
// worker.backend.mjs.
// - A visitor or crawler on plain http is sent to https once, permanently.
//   HSTS only works after a first https visit, and http answered 200, so
//   every page also existed at a second, insecure URL. Local hosts
//   (wrangler dev, the local stack) keep http.
export function httpsRedirectFor(requestUrl) {
  let url;
  try { url = new URL(requestUrl); } catch { return null; }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
  url.protocol = "https:";
  return url.toString();
}

// - A page or crawler request is moved with 301. Any other method (a
//   webhook or form POST sent to http) gets 308, because a 301 lets the
//   client resend it as a GET without its body.
export function httpsRedirectStatus(method) {
  return method === "GET" || method === "HEAD" ? 301 : 308;
}

// - The asset layer's trailing-slash redirect (/pricing -> /pricing/) is a
//   307, which says "temporary"; the slash URL is the canonical one for
//   good, so the redirect says so (308 keeps the method like 307 does).
export function permanentRedirectStatus(status) {
  return status === 307 ? 308 : status;
}

// - Next's hashed build output (/_next/static/), and the platform files
//   emit-static-assets.mjs names by their hash (/__shipsite/static/), never
//   change under their name, yet they were served max-age=0, so every page
//   view re-checked every script and stylesheet. Hashed files are cached for
//   a year, on a 304 too, since a revalidation answer replaces the cached
//   headers.
export function cacheControlFor(pathname, status) {
  return (status === 200 || status === 304) && (pathname.startsWith("/_next/static/") || pathname.startsWith("/__shipsite/static/")) ? "public, max-age=31536000, immutable" : null;
}

export function publicHostRedirect(request, env) {
  if (env.SHIPSITE_ENVIRONMENT !== "production" || !["GET", "HEAD"].includes(request.method)) return null;
  const url = new URL(request.url);
  let site;
  try { site = new URL(env.NEXT_PUBLIC_SITE_URL); } catch { return null; }
  if (site.protocol !== "https:" || site.port || site.pathname !== "/" || url.port || url.protocol !== "https:" ||
      !site.hostname.includes(".") || /(?:^|\.)(?:workers\.dev|pages\.dev|localhost)$/.test(site.hostname)) return null;
  const twin = site.hostname.startsWith("www.") ? site.hostname.slice(4) : "www." + site.hostname;
  if (url.hostname !== twin || !/^\/(?:[a-z0-9-]+\/)*[a-z0-9-]*$|^\/(?:robots\.txt|sitemap\.xml)$/i.test(url.pathname) ||
      /\/(?:api|auth|oauth|callback|login|logout|sign-?in|sign-?up|account|billing|checkout|pay|payment|webhook|admin)(?:\/|$)/i.test(url.pathname) ||
      /(?:^|[?&])(?:code|token|state|session_id)=/i.test(url.search)) return null;
  url.hostname = site.hostname;
  return url.href;
}

// Keep only public content-addressed styles at the edge. Never substitute a
// different version for a replay, or cache the HTML of a missing asset.
async function retainedStyle(request, response, env, ctx) {
  const url = new URL(request.url);
  if (env.SHIPSITE_ENVIRONMENT !== "production" || request.method !== "GET" || url.search ||
      request.headers.has("Authorization") || request.headers.has("Range") ||
      !/^\/(?:_next\/static\/(?:chunks|css)|__shipsite\/static)\/(?:recipe\.)?[a-z0-9_-]{8,}\.css$/i.test(url.pathname)) return response;
  try {
    const cache = globalThis.caches?.default;
    if (!cache) return response;
    if (response.status === 404) {
      const old = await cache.match(url.href);
      if (old?.status === 200 && old.headers.get("X-Shipsite-Style") === "1" && /^text\/css\b/i.test(old.headers.get("Content-Type"))) return old;
    }
    if (ctx?.waitUntil && response.status === 200 && /^text\/css\b/i.test(response.headers.get("Content-Type")) &&
        !response.headers.has("Set-Cookie") && !/private|no-store/i.test(response.headers.get("Cache-Control"))) {
      const copy = new Response(response.clone().body, { headers: {
        "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=2592000, immutable", "X-Shipsite-Style": "1",
      } });
      ctx.waitUntil(cache.put(url.href, copy).catch(() => {}));
    }
  } catch { /* Cache availability never blocks asset delivery. */ }
  return response;
}

// POST /api/_site/contact — the contact form's endpoint. Keeps each message in
// the D1 bound as DB, table shipsite_contact_messages, and rate-limits per
// visitor (a small in-memory window per isolate is enough for a form).
const contactWindow = new Map(); // visitor key -> [count, windowStart]
const CONTACT_LIMIT = 5;
const CONTACT_WINDOW_MS = 10 * 60 * 1000;

function contactVisitorKey(request) {
  const ip = request.headers.get("cf-connecting-ip") ?? "";
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip + "|" + (request.headers.get("user-agent") ?? "")))
    .then((buf) => [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join(""))
    .catch(() => "unknown");
}

async function handleContact(request, env) {
  if (request.method !== "POST") {
    // A visitor who opens the endpoint in a browser gets the contact page,
    // not raw JSON or an error.
    return Response.redirect(new URL("/contact/", request.url).href, 302);
  }
  if (!env.DB) {
    return new Response(JSON.stringify({ error: "storage_unavailable" }), { status: 503, headers: { "Content-Type": "application/json" } });
  }
  let form = {};
  try {
    const type = (request.headers.get("Content-Type") ?? "").toLowerCase();
    if (type.includes("application/json")) form = await request.json();
    else form = Object.fromEntries((await request.formData()).entries());
  } catch { return new Response(JSON.stringify({ error: "invalid_body" }), { status: 400, headers: { "Content-Type": "application/json" } }); }
  const email = String(form.email ?? "").trim();
  const message = String(form.message ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !message) {
    return new Response(JSON.stringify({ error: "invalid_fields", stored: false }), { status: 400, headers: { "Content-Type": "application/json" } });
  }
  const visitorKey = await contactVisitorKey(request);
  const now = Date.now();
  const entry = contactWindow.get(visitorKey);
  if (entry && now - entry[1] < CONTACT_WINDOW_MS && entry[0] >= CONTACT_LIMIT) {
    return new Response(JSON.stringify({ error: "rate_limited", stored: false }), { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "600" } });
  }
  contactWindow.set(visitorKey, entry && now - entry[1] < CONTACT_WINDOW_MS ? [entry[0] + 1, entry[1]] : [1, now]);
  const id = "msg_" + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const payload = {};
  for (const [key, value] of Object.entries(form)) payload[String(key)] = String(value).slice(0, 10000);
  await env.DB.prepare("INSERT INTO shipsite_contact_messages (id, path, payload, created_at) VALUES (?, ?, ?, ?)")
    .bind(id, new URL(request.url).searchParams.get("path") ?? String(form.path ?? "/contact/"), JSON.stringify(payload), new Date().toISOString())
    .run();
  return new Response(JSON.stringify({ ok: true, stored: true, id }), { status: 200, headers: { "Content-Type": "application/json" } });
}

const SERVER_ONLY_EVENTS = new Set(["checkout_started", "purchase", "refund", "checkout_completed"]);
const EVENT_NAME = /^[a-z][a-z0-9_]{1,39}$/;
const eventBuckets = new Map();

function hex16() {
  return [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function rateLimitEvent(request) {
  const qaVisit = request.headers.get("x-shipsite-qa-visit") || "";
  const key = qaVisit ? `qa:${qaVisit.slice(0, 80)}` : `ip:${request.headers.get("cf-connecting-ip") || "unknown"}`;
  const now = Date.now();
  let bucket = eventBuckets.get(key);
  if (!bucket || now - bucket.start >= 60_000) bucket = { start: now, count: 0 };
  bucket.count += 1;
  eventBuckets.set(key, bucket);
  if (eventBuckets.size > 5000) {
    for (const [k, v] of eventBuckets) if (now - v.start >= 60_000) eventBuckets.delete(k);
  }
  return bucket.count <= 600;
}

async function handleSiteEvent(request, env) {
  const jsonHeaders = { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), { status: 405, headers: { ...jsonHeaders, Allow: "POST" } });
  }
  if (!rateLimitEvent(request)) {
    return new Response(JSON.stringify({ ok: false, error: "rate_limited" }), { status: 429, headers: jsonHeaders });
  }
  let body;
  try {
    const text = await request.text();
    if (text.length > 32768) throw new Error("too_large");
    body = JSON.parse(text);
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "invalid_json" }), { status: 400, headers: jsonHeaders });
  }
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!EVENT_NAME.test(name)) {
    return new Response(JSON.stringify({ ok: false, error: "invalid_name" }), { status: 400, headers: jsonHeaders });
  }
  if (SERVER_ONLY_EVENTS.has(name)) {
    return new Response(JSON.stringify({ ok: false, error: "server_only_event" }), { status: 400, headers: jsonHeaders });
  }
  if (!env.DB) {
    return new Response(JSON.stringify({ ok: false, error: "events_unavailable" }), { status: 503, headers: jsonHeaders });
  }
  const aggregate = measurementMode !== "session";
  const rawPath = typeof body.path === "string" && body.path.startsWith("/") ? body.path.slice(0, 512) : "/";
  const path = rawPath.split("?")[0].split("#")[0] || "/";
  const rawProps = body.props && typeof body.props === "object" && !Array.isArray(body.props) ? body.props : {};
  const props = {};
  for (const [k, v] of Object.entries(rawProps)) {
    if (aggregate && (k === "sid" || k === "attempt_id" || k === "ref")) continue;
    if (["string", "number", "boolean"].includes(typeof v)) props[k] = typeof v === "string" ? v.slice(0, 500) : v;
  }
  if (request.headers.get("x-shipsite-probe") === "1" || request.headers.get("x-shipsite-qa-visit")) props.probe = 1;
  const occurredAt = typeof body.occurred_at === "string" && !Number.isNaN(Date.parse(body.occurred_at))
    ? new Date(body.occurred_at).toISOString()
    : new Date().toISOString();
  const sid = aggregate ? "" : (typeof body.sid === "string" && /^[0-9a-f]{16}$/.test(body.sid) ? body.sid : "");
  try {
    await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
      .bind("evt_" + hex16(), name, path, JSON.stringify(props).slice(0, 8000), occurredAt, sid)
      .run();
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: jsonHeaders });
  } catch (err) {
    console.error("shipsite_events insert failed", err?.message || String(err));
    return new Response(JSON.stringify({ ok: false, error: "store_failed" }), { status: 500, headers: jsonHeaders });
  }
}

export default {
  async fetch(request, env, ctx) {
    const secureUrl = httpsRedirectFor(request.url);
    if (secureUrl) return new Response(null, { status: httpsRedirectStatus(request.method), headers: { Location: secureUrl, "Cache-Control": "public, max-age=3600" } });
    const canonical = publicHostRedirect(request, env);
    if (canonical) return Response.redirect(canonical, 308);
    const url = new URL(request.url);
    const apiPath = url.pathname.replace(/\/+$/, "") || "/";
    const authResponse = await handleShipsiteAuth(request, env, { projectId: env.SHIPSITE_PROJECT_ID }); if (authResponse) return authResponse;
    const relayResponse = await handleShipsiteRelay(request, env, { projectId: env.SHIPSITE_PROJECT_ID, fulfill: (event, e) => fulfillStripeEvent(event, e) }); if (relayResponse) return relayResponse;
    if (apiPath.startsWith("/api/auth") || apiPath.startsWith("/api/pay")) {
      if (apiPath === "/api/auth/me") return handleMeFallback(request, env);
      if (apiPath === "/api/auth/logout") return handleLogoutFallback(request, env);
      if (apiPath === "/api/auth/config" && request.method === "GET") return handleAuthConfigFallback(request, env);
      if (apiPath === "/api/auth/google/start" && request.method === "GET") return handleGoogleStartFallback(request, env);
      if (apiPath === "/api/auth/google/callback" && request.method === "GET") return handleGoogleCallbackFallback(request, env);
      if (apiPath === "/api/pay/webhook") return handleStripeWebhook(request, env);
      if (apiPath === "/api/pay/plan" && request.method === "GET") return handlePayPlan(request, env);
      if (apiPath === "/api/pay/status" && request.method === "GET") return handlePayStatus(request, env);
      if (apiPath === "/api/pay/checkout" && request.method === "POST") return offlineCheckoutHandler(request, env);
      return Response.json({ error: "not_found" }, { status: 404 });
    }
    if (url.pathname === "/api/_site/events") {
      return handleSiteEvent(request, env);
    }
    if (url.pathname === "/api/_site/contact") {
      const apiResponse = await handleContact(request, env);
      const apiHeaders = new Headers(apiResponse.headers);
      apiHeaders.set("X-Content-Type-Options", "nosniff");
      apiHeaders.set("Cache-Control", "no-store");
      return new Response(apiResponse.body, { status: apiResponse.status, headers: apiHeaders });
    }
    const response = await retainedStyle(request, await env.ASSETS.fetch(request), env, ctx);
    const headers = new Headers(response.headers);
    const cacheControl = cacheControlFor(new URL(request.url).pathname, response.status);
    if (cacheControl) headers.set("Cache-Control", cacheControl);
    // The assets layer answers a miss (404) with no Content-Type header at
    // all. Paired with the nosniff header this worker always sets, firefox
    // reports any such script/style miss as `blocked due to MIME type ("")
    // mismatch` — which reads like a serving bug and buried a propagation
    // 404 behind a MIME mystery (run_2873ca24-9c0-infra, 2026-08-12). A body
    // without a declared type is served as plain text, so the block message
    // names an honest type and the 404 stays diagnosable as a 404.
    if (!headers.has("Content-Type")) headers.set("Content-Type", "text/plain; charset=utf-8");
    const preview = env.SHIPSITE_ENVIRONMENT === "preview";
    headers.set("Content-Security-Policy", `base-uri 'self'; object-src 'none'; frame-src 'self' https://www.youtube-nocookie.com; frame-ancestors ${preview ? "https://shipsite.ai https://www.shipsite.ai" : "'none'"}; form-action 'self' https://accounts.google.com https://connect.stripe.com`);
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    headers.set("X-Content-Type-Options", "nosniff");
    if (!preview) headers.set("X-Frame-Options", "DENY");
    else headers.delete("X-Frame-Options");
    headers.set("Referrer-Policy", referrerPolicyFor(request.url));
    headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
    if (env.CF_VERSION_METADATA?.id) headers.set("X-Shipsite-Worker-Version", env.CF_VERSION_METADATA.id);
    const enforceScriptSrc = String(env.CSP_SCRIPT_SRC ?? "").toLowerCase() === "enforce";
    if (enforceScriptSrc && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      // Unknown paths serve the exported 404 page, so its hashes are the
      // right ones for every 404 response regardless of the requested path.
      const routeKey = response.status === 404 ? "/404" : cspRouteKey(new URL(request.url).pathname);
      const hashes = manifest?.routes?.[routeKey];
      if (Array.isArray(hashes)) {
        const hosts = Array.isArray(manifest.hosts) ? manifest.hosts : [];
        const scriptSrc = ["script-src 'self' 'wasm-unsafe-eval' blob:", ...hosts, ...hashes.map((hash) => `'${hash}'`)].join(" ");
        headers.set("Content-Security-Policy", `${headers.get("Content-Security-Policy")}; ${scriptSrc}; worker-src 'self' blob:`);
      } else if (manifest) {
        console.warn(`csp-route-unmapped:${routeKey} — withholding script-src (fail-open)`);
      }
    }
    const policy = headers.get("Content-Security-Policy") ?? "";
    if ((headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      const plausibleSrc = siteConfig?.analyticsTags?.plausible?.src;
      let plausibleOrigin = "https://plausible.shipsolo.io";
      try { if (plausibleSrc) plausibleOrigin = new URL(plausibleSrc).origin; } catch { /* keep default */ }
      const extraHosts = [...(Array.isArray(manifest?.hosts) ? manifest.hosts : []), plausibleOrigin];
      let nextPolicy = withMeasurementHosts(policy, extraHosts);
      if (!/(^|;)\s*connect-src\s/i.test(nextPolicy)) {
        const connectHosts = ["'self'", ...MEASUREMENT_CONNECT_HOSTS, ...MEASUREMENT_SCRIPT_HOSTS, ...extraHosts].filter(Boolean);
        nextPolicy = `${nextPolicy}; connect-src ${connectHosts.join(" ")}`;
      }
      headers.set("Content-Security-Policy", nextPolicy);
    }
    const status = permanentRedirectStatus(response.status);
    return new Response(response.body, { status, statusText: status === response.status ? response.statusText : "Permanent Redirect", headers });
  },
};
