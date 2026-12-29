// Site account and Stripe fulfillment handlers. Used by worker.mjs only when
// the platform modules return null (auth) or on the site's direct endpoints.

const SESSION_COOKIE = "shipsite_session";
const HINT_COOKIE = "shipsite_session_hint";
const OAUTH_COOKIE = "shipsite_oauth_state";

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

function wantsJson(request) {
  if (request.headers.get("Sec-Fetch-Mode") === "navigate") return false;
  const accept = request.headers.get("Accept") || "";
  if (accept.includes("application/json")) return true;
  if (accept.includes("text/html")) return false;
  return Boolean(request.headers.get("X-Requested-With")) || !request.headers.get("Sec-Fetch-Mode");
}

function readCookie(request, name) {
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(eq + 1).trim()); } catch { return part.slice(eq + 1).trim(); }
  }
  return "";
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomToken(bytes = 32) {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}
function safeNext(raw) {
  return typeof raw === "string" && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/";
}

async function sessionPlan(env, sub) {
  if (!env.DB || !sub) return { plan: "free", subscription: false };
  try {
    const { results } = await env.DB.prepare(
      "SELECT plan_key, subscription_id, current_period_end, status FROM shipsite_entitlements WHERE user_sub = ? AND status = 'active' LIMIT 1",
    ).bind(sub).all();
    const row = results?.[0];
    if (row && row.plan_key && row.plan_key !== "free") {
      if (row.current_period_end && Date.parse(row.current_period_end) <= Date.now()) return { plan: "free", subscription: false };
      return { plan: row.plan_key, subscription: Boolean(row.subscription_id) };
    }
  } catch { /* table may not exist yet */ }
  try {
    const row = await env.DB.prepare("SELECT tier, current_period_end FROM shipsite_plans WHERE user_id = ? AND status = 'active' LIMIT 1").bind(sub).first();
    if (row?.tier && (!row.current_period_end || Date.parse(row.current_period_end) > Date.now())) {
      return { plan: row.tier, subscription: true };
    }
  } catch { /* optional */ }
  return { plan: "free", subscription: false };
}

export async function handleMeFallback(request, env) {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  try {
    const token = readCookie(request, SESSION_COOKIE);
    if (!token || !env.DB) return json({ signedIn: false }, 401);
    const tokenHash = await sha256Hex(token);
    const row = await env.DB.prepare("SELECT * FROM shipsite_sessions WHERE token_hash = ? LIMIT 1").bind(tokenHash).first();
    if (!row || !row.expires_at || !(Date.parse(row.expires_at) > Date.now())) {
      return json({ signedIn: false }, 401);
    }
    let name = row.user_name || row.name || "";
    let picture = row.user_picture || row.picture || "";
    if (!name && row.user_sub) {
      try {
        const ident = await env.DB.prepare("SELECT name, picture FROM shipsite_auth_identities WHERE sub = ? OR user_sub = ? LIMIT 1").bind(row.user_sub, row.user_sub).first();
        name = name || ident?.name || "";
        picture = picture || ident?.picture || "";
      } catch { /* optional table */ }
    }
    const email = row.user_email || "";
    if (!name && email) name = email.split("@")[0];
    const { plan, subscription } = await sessionPlan(env, row.user_sub);
    return json({ signedIn: true, user: { email, name, picture }, plan, subscription });
  } catch {
    return json({ signedIn: false }, 401);
  }
}

export async function handleLogoutFallback(request, env) {
  if (request.method !== "GET" && request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const token = readCookie(request, SESSION_COOKIE);
    if (token && env.DB) {
      await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
    }
  } catch { /* clearing cookies still signs the browser out */ }
  const headers = new Headers();
  headers.append("Set-Cookie", `${SESSION_COOKIE}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax; Secure`);
  headers.append("Set-Cookie", `${HINT_COOKIE}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax; Secure`);
  if (wantsJson(request)) {
    headers.set("Content-Type", "application/json");
    headers.set("Cache-Control", "no-store");
    return new Response(JSON.stringify({ ok: true, signedIn: false }), { status: 200, headers });
  }
  headers.set("Location", "/");
  return new Response(null, { status: 303, headers });
}

function directGoogleCreds(env) {
  const clientId = env.GOOGLE_CLIENT_ID || env.GOOGLE_OAUTH_CLIENT_ID || "";
  const clientSecret = env.GOOGLE_CLIENT_SECRET || env.GOOGLE_OAUTH_CLIENT_SECRET || "";
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

function unavailableResponse(request) {
  if (wantsJson(request)) return json({ error: "sign_in_unavailable", sign_in_ready: false }, 409);
  return Response.redirect(new URL("/?sign_in=unavailable", request.url).href, 302);
}

export function handleAuthConfigFallback(request, env) {
  return json({ sign_in_ready: Boolean(directGoogleCreds(env)), unified_broker: false });
}

export async function handleGoogleStartFallback(request, env) {
  const creds = directGoogleCreds(env);
  if (!creds) return unavailableResponse(request);
  const url = new URL(request.url);
  const origin = url.origin;
  const next = safeNext(url.searchParams.get("returnTo") || url.searchParams.get("next") || "/");
  const state = randomToken(24);
  const verifier = randomToken(48);
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const redirectUri = `${origin}/api/auth/google/callback`;
  const target = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  target.searchParams.set("client_id", creds.clientId);
  target.searchParams.set("redirect_uri", redirectUri);
  target.searchParams.set("response_type", "code");
  target.searchParams.set("scope", "openid email profile");
  target.searchParams.set("state", state);
  target.searchParams.set("code_challenge", challenge);
  target.searchParams.set("code_challenge_method", "S256");
  target.searchParams.set("prompt", "select_account");
  const payload = encodeURIComponent(JSON.stringify({ state, verifier, next }));
  return new Response(null, {
    status: 302,
    headers: {
      Location: target.href,
      "Set-Cookie": `${OAUTH_COOKIE}=${payload}; Path=/; Max-Age=600; HttpOnly; SameSite=Lax; Secure`,
      "Cache-Control": "no-store",
    },
  });
}

export async function handleGoogleCallbackFallback(request, env) {
  const creds = directGoogleCreds(env);
  if (!creds) return unavailableResponse(request);
  const fail = (code) => wantsJson(request)
    ? json({ error: code }, code === "auth_state_invalid" ? 400 : 503)
    : Response.redirect(new URL(`/?sign_in=${encodeURIComponent(code)}`, request.url).href, 302);
  try {
    const url = new URL(request.url);
    let saved = {};
    try { saved = JSON.parse(decodeURIComponent(readCookie(request, OAUTH_COOKIE) || "{}")); } catch { saved = {}; }
    const code = url.searchParams.get("code");
    if (!code || !saved.state || url.searchParams.get("state") !== saved.state) return fail("auth_state_invalid");
    const redirectUri = `${url.origin}/api/auth/google/callback`;
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, client_id: creds.clientId, client_secret: creds.clientSecret,
        redirect_uri: redirectUri, grant_type: "authorization_code", code_verifier: saved.verifier || "",
      }),
    });
    if (!tokenRes.ok) return fail("auth_callback_failed");
    const tokens = await tokenRes.json();
    if (!tokens.access_token) return fail("auth_callback_failed");
    const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    if (!infoRes.ok) return fail("auth_callback_failed");
    const profile = await infoRes.json();
    if (!profile.sub || !profile.email || profile.email_verified === false) return fail("auth_callback_failed");
    if (!env.DB) return fail("auth_callback_failed");
    const sessionToken = randomToken(32);
    const tokenHash = await sha256Hex(sessionToken);
    const expiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();
    await env.DB.prepare("INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind("ses_" + randomToken(12), tokenHash, String(profile.sub), String(profile.email), expiresAt).run();
    const headers = new Headers({ Location: `${url.origin}${safeNext(saved.next)}`, "Cache-Control": "no-store" });
    headers.append("Set-Cookie", `${SESSION_COOKIE}=${sessionToken}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure`);
    headers.append("Set-Cookie", `${HINT_COOKIE}=1; Path=/; Max-Age=2592000; SameSite=Lax; Secure`);
    headers.append("Set-Cookie", `${OAUTH_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure`);
    return new Response(null, { status: 303, headers });
  } catch {
    return fail("auth_callback_failed");
  }
}

// Offline-testable checkout mapping. Public sales remain closed for this site.
export function validateCheckoutSelection(plans, input = {}) {
  const planKey = input.planId || input.plan || input.tierId || input.tier;
  const period = input.period || input.interval || "month";
  const priceId = input.priceId || "";
  if (!Array.isArray(plans) || !plans.length) return { ok: false, error: "unknown_plan" };
  const tier = plans.find((p) => (p.id || p.tierId || p.tier) === planKey);
  if (!tier) return { ok: false, error: "unknown_plan" };
  const prices = tier.prices || (tier.priceId ? { [tier.period || tier.interval || "month"]: tier.priceId } : {});
  if (!Object.keys(prices).length && !priceId) return { ok: false, error: "missing_price" };
  const allowedPeriods = Object.keys(prices);
  if (!prices[period] && !priceId) return { ok: false, error: "wrong_interval" };
  if (priceId && !Object.values(prices).includes(priceId)) {
    return { ok: false, error: allowedPeriods.includes(period) ? "missing_price" : "wrong_interval" };
  }
  const chosenPrice = prices[period] || priceId;
  if (!chosenPrice) return { ok: false, error: "missing_price" };
  const unitAmount = tier.amounts?.[period] ?? tier.unitAmount ?? tier.amountMinor;
  if (!Number.isInteger(unitAmount) || unitAmount <= 0) return { ok: false, error: "missing_price" };
  return { ok: true, selection: { tierId: tier.id || tier.tierId || tier.tier, plan: tier.id || tier.tierId || tier.tier, period, priceId: chosenPrice, amountMinor: unitAmount, currency: "usd" } };
}

export function buildStripeCheckoutParams({ selection, orderId, projectId, origin, userSub = "", mode = "payment" }) {
  const body = new URLSearchParams({
    mode,
    "line_items[0][price]": selection.priceId,
    "line_items[0][quantity]": "1",
    client_reference_id: orderId,
    success_url: `${origin}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/?checkout=cancelled`,
    "metadata[shipsite_project_id]": projectId,
    "metadata[order_id]": orderId,
    "metadata[shipsite_tier_id]": selection.tierId,
  });
  if (userSub) body.set("metadata[user_sub]", userSub);
  for (const scope of ["subscription_data", "payment_intent_data"]) {
    body.set(`${scope}[metadata][shipsite_project_id]`, projectId);
    body.set(`${scope}[metadata][order_id]`, orderId);
    body.set(`${scope}[metadata][shipsite_tier_id]`, selection.tierId);
  }
  return body;
}

export function createCheckoutHandler(options = {}) {
  const plans = options.plans ?? [];
  const salesAllowed = options.publicSalesAllowed === true;
  const fetchImpl = options.fetchImpl || fetch;
  return async function checkout(request, env) {
    const cfg = options.env || env || {};
    const body = await request.json().catch(() => ({}));
    const parsed = validateCheckoutSelection(plans, body);
    if (!parsed.ok) return json({ error: parsed.error }, 400);
    if (!salesAllowed || !cfg.STRIPE_SECRET_KEY) return json({ error: "sales_paused" }, 403);
    const projectId = cfg.SHIPSITE_PROJECT_ID;
    const orderId = "ord_" + randomToken(12);
    const params = buildStripeCheckoutParams({ selection: parsed.selection, orderId, projectId, origin: new URL(request.url).origin, mode: parsed.selection.period === "one_time" ? "payment" : "subscription" });
    const res = await fetchImpl("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
    });
    if (!res.ok) return json({ error: "checkout_failed" }, 502);
    const session = await res.json();
    return json({ url: session.url, order_id: orderId });
  };
}

async function ensureBillingTables(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_pay_orders (
    id TEXT PRIMARY KEY, user_sub TEXT NOT NULL DEFAULT '', buyer_email TEXT, project_id TEXT,
    provider TEXT NOT NULL DEFAULT 'stripe', mode TEXT NOT NULL DEFAULT 'test',
    plan TEXT, price_id TEXT, currency TEXT, amount_minor INTEGER,
    status TEXT NOT NULL, session_id TEXT, payment_id TEXT, subscription_id TEXT,
    livemode INTEGER NOT NULL DEFAULT 0, refunded_amount_minor INTEGER NOT NULL DEFAULT 0,
    refund_id TEXT, metadata_json TEXT, created_at TEXT, updated_at TEXT
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_entitlements (
    id TEXT PRIMARY KEY, subject TEXT NOT NULL, user_sub TEXT NOT NULL, order_id TEXT NOT NULL,
    plan_key TEXT NOT NULL, provider TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL,
    subscription_id TEXT, current_period_end TEXT, updated_at TEXT
  )`).run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_ships_paid_ent ON shipsite_entitlements (subject, mode, status)").run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_stripe_events (
    event_id TEXT PRIMARY KEY, event_type TEXT NOT NULL, processed_at TEXT NOT NULL
  )`).run();
}

async function alreadyProcessed(db, eventId) {
  const row = await db.prepare("SELECT event_id FROM shipsite_stripe_events WHERE event_id = ?").bind(eventId).first();
  return Boolean(row);
}

function eventStatement(db, event) {
  return db.prepare("INSERT INTO shipsite_stripe_events (event_id, event_type, processed_at) VALUES (?, ?, ?)")
    .bind(event.id, String(event.type || ""), new Date().toISOString());
}

export async function fulfillStripeEvent(event, env) {
  if (!event || typeof event.id !== "string" || !event.type || !env?.DB) throw new Error("invalid_stripe_event");
  const db = env.DB;
  await ensureBillingTables(db);
  if (await alreadyProcessed(db, event.id)) return { received: true, duplicate: true };
  const obj = event.data?.object || {};
  const project = env.SHIPSITE_PROJECT_ID || "prj_fe47c97c-ef9";
  const mode = event.livemode ? "live" : "test";
  const nowIso = new Date().toISOString();

  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const meta = obj.metadata || {};
    const metaProject = meta.ships_site_project_id || meta.shipsite_project_id || "";
    const existing = meta.order_id
      ? await db.prepare("SELECT * FROM shipsite_pay_orders WHERE id = ?").bind(meta.order_id).first()
      : (obj.id ? await db.prepare("SELECT * FROM shipsite_pay_orders WHERE session_id = ? LIMIT 1").bind(obj.id).first() : null);
    if ((metaProject && metaProject !== project) || (existing?.project_id && existing.project_id !== project)) {
      // Unrelated project notification: acknowledge without side effects.
      await db.batch([eventStatement(db, event)]);
      return { received: true };
    }
    const orderId = String(meta.order_id || existing?.id || "").trim();
    if (!orderId) {
      await db.batch([eventStatement(db, event)]);
      return { received: true };
    }
    const paid = obj.payment_status === "paid";
    const plan = String(meta.shipsite_tier_id || existing?.plan || "").trim();
    const userSub = String(meta.user_sub || existing?.user_sub || "").trim();
    const amountMinor = Number.isInteger(obj.amount_total) ? obj.amount_total : (existing?.amount_minor ?? null);
    const currency = String(obj.currency || existing?.currency || "usd").toLowerCase();
    if (existing && ((Number.isInteger(existing.amount_minor) && Number.isInteger(obj.amount_total) && existing.amount_minor !== obj.amount_total) ||
        (existing.currency && obj.currency && existing.currency.toLowerCase() !== obj.currency.toLowerCase()))) {
      // Conflicting saved checkout amount/currency: never grant.
      await db.batch([eventStatement(db, event)]);
      return { received: true };
    }
    const paymentId = typeof obj.payment_intent === "string" ? obj.payment_intent : (existing?.payment_id || null);
    const subscriptionId = typeof obj.subscription === "string" ? obj.subscription : (existing?.subscription_id || null);
    const priceId = meta.price_id || meta.ships_price_id || existing?.price_id || null;
    const periodEnd = meta.current_period_end
      ? new Date(meta.current_period_end).toISOString()
      : new Date(Date.now() + 31 * 86400_000).toISOString();
    const grant = paid && Boolean(plan && plan !== "free" && userSub && amountMinor > 0 && currency === "usd");
    const statements = [
      eventStatement(db, event),
      db.prepare(`INSERT INTO shipsite_pay_orders
        (id, user_sub, buyer_email, project_id, provider, mode, plan, price_id, currency, amount_minor, status, session_id, payment_id, subscription_id, livemode, metadata_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'stripe', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          user_sub=excluded.user_sub, buyer_email=COALESCE(excluded.buyer_email, buyer_email), project_id=excluded.project_id,
          mode=excluded.mode, plan=COALESCE(excluded.plan, plan), price_id=COALESCE(excluded.price_id, price_id),
          currency=excluded.currency, amount_minor=COALESCE(excluded.amount_minor, amount_minor),
          status=excluded.status, session_id=excluded.session_id, payment_id=COALESCE(excluded.payment_id, payment_id),
          subscription_id=COALESCE(excluded.subscription_id, subscription_id), livemode=excluded.livemode, updated_at=excluded.updated_at`)
        .bind(orderId, userSub, obj.customer_email || obj.customer_details?.email || existing?.buyer_email || null, project, mode, plan || existing?.plan || null,
          priceId, currency, amountMinor, paid ? "paid" : "pending", obj.id || existing?.session_id || null, paymentId, subscriptionId,
          event.livemode ? 1 : 0, JSON.stringify(meta).slice(0, 8000), existing?.created_at || nowIso, nowIso),
    ];
    if (grant) {
      statements.push(db.prepare(`INSERT INTO shipsite_entitlements
        (id, subject, user_sub, order_id, plan_key, provider, mode, status, subscription_id, current_period_end, updated_at)
        VALUES (?, ?, ?, ?, ?, 'stripe', ?, 'active', ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          order_id=excluded.order_id, plan_key=excluded.plan_key, provider='stripe', status='active',
          subscription_id=excluded.subscription_id, current_period_end=excluded.current_period_end, updated_at=excluded.updated_at`)
        .bind("ent_" + userSub + "_" + mode, "user:" + userSub, userSub, orderId, plan, mode, subscriptionId, periodEnd, nowIso));
    }
    await db.batch(statements);
    return { received: true };
  }

  if (event.type === "charge.refunded" || event.type === "refund.created" || event.type === "refund.updated") {
    if (obj.status === "failed" || obj.status === "canceled") return { received: true };
    const paymentId = typeof obj.payment_intent === "string" ? obj.payment_intent : (typeof obj.payment_id === "string" ? obj.payment_id : "");
    const chargeId = typeof obj.charge === "string" ? obj.charge : "";
    const order = paymentId
      ? await db.prepare("SELECT * FROM shipsite_pay_orders WHERE payment_id = ? LIMIT 1").bind(paymentId).first()
      : (chargeId ? await db.prepare("SELECT * FROM shipsite_pay_orders WHERE session_id = ? LIMIT 1").bind(chargeId).first() : null);
    if (!order || (order.project_id && order.project_id !== project)) {
      await db.batch([eventStatement(db, event)]);
      return { received: true };
    }
    const refundId = event.type === "charge.refunded" ? (obj.refunds?.data?.[0]?.id || obj.id) : obj.id;
    const refundedAmount = Number.isInteger(obj.amount_refunded) ? obj.amount_refunded : (Number.isInteger(obj.amount) ? obj.amount : order.amount_minor);
    const full = Boolean(obj.refunded) || (order.amount_minor != null && refundedAmount >= order.amount_minor);
    const statements = [
      eventStatement(db, event),
      db.prepare("UPDATE shipsite_pay_orders SET status = ?, refunded_amount_minor = ?, refund_id = ?, updated_at = ? WHERE id = ?")
        .bind(full ? "refunded" : order.status, refundedAmount, refundId || null, nowIso, order.id),
    ];
    if (full) {
      statements.push(db.prepare("UPDATE shipsite_entitlements SET status = 'refunded', updated_at = ? WHERE order_id = ?").bind(nowIso, order.id));
    }
    await db.batch(statements);
    return { received: true };
  }

  if (event.type === "customer.subscription.deleted" || event.type === "customer.subscription.updated") {
    if (obj.id && (event.type === "customer.subscription.deleted" || obj.cancel_at_period_end === true)) {
      const status = event.type === "customer.subscription.deleted" ? "canceled" : "active";
      await db.batch([
        eventStatement(db, event),
        db.prepare("UPDATE shipsite_entitlements SET status = ?, updated_at = ? WHERE subscription_id = ?").bind(status, nowIso, obj.id),
      ]);
    } else {
      await db.batch([eventStatement(db, event)]);
    }
    return { received: true };
  }

  await db.batch([eventStatement(db, event)]);
  return { received: true };
}

async function verifyStripeSignature(rawBody, header, secret) {
  if (!header || !secret) return false;
  const parts = header.split(",");
  const ts = parts.find((p) => p.startsWith("t="))?.slice(2);
  const sigs = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!ts || !sigs.length) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${rawBody}`)));
  const expected = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  return sigs.some((s) => s === expected);
}

export async function handleStripeWebhook(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const rawBody = await request.text();
  if (!await verifyStripeSignature(rawBody, request.headers.get("Stripe-Signature"), env.STRIPE_WEBHOOK_SECRET)) {
    return json({ received: false, error: "invalid_signature" }, 400);
  }
  let event;
  try { event = JSON.parse(rawBody); } catch { return json({ received: false, error: "invalid_json" }, 400); }
  try {
    const out = await fulfillStripeEvent(event, env);
    return json(out, 200);
  } catch (err) {
    return json({ received: false, error: "fulfillment_failed" }, 500);
  }
}

export async function handlePayPlan(request, env) {
  const res = await handleMeFallback(request, env);
  const data = await res.json();
  return json({ plan: data.plan || "free", subscription: Boolean(data.subscription), signedIn: Boolean(data.signedIn) }, res.status);
}

export function handlePayStatus(request, env) {
  const key = env.STRIPE_SECRET_KEY || "";
  const live = key.startsWith("sk_live_") || key.startsWith("rk_live_");
  const mode = env.SHIPSITE_ENVIRONMENT === "production" ? "live" : (live ? "live" : "test");
  return json({
    keysBound: Boolean(key), mode, project: env.SHIPSITE_PROJECT_ID || null,
    products: [], ready: false, publicSalesAllowed: false, requiresBilling: false,
  });
}

export const offlineCheckoutHandler = createCheckoutHandler({ plans: [], publicSalesAllowed: false });
