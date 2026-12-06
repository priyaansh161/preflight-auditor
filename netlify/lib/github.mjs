// Shared helpers for the two web functions. The GitHub token lives only in Netlify's
// environment (GH_AUDIT_TOKEN): a fine-grained token limited to this repo's Actions.
export const REPO = process.env.GH_AUDIT_REPO || 'priyaansh161/preflight-auditor';
export const WORKFLOW = 'audit.yml';

// The public page audits any Shopify store (the shopper journey relies on Shopify's
// product and cart endpoints). Other sites: run the CLI yourself.
export const DAILY_LIMIT = Number(process.env.DAILY_LIMIT) || 40;

// Accepts "brand.com/products/x" as well as full links; public https hosts only.
export function normaliseUrl(raw) {
  let s = String(raw || '').trim();
  if (s && !/^[a-z]+:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch { throw new HttpError(400, 'That is not a valid link.'); }
  if (u.protocol === 'http:') u.protocol = 'https:';
  if (u.protocol !== 'https:') throw new HttpError(400, 'Paste a normal website link (https://...).');
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^[\d.]+$/.test(h) || h.includes(':') || u.port) {
    throw new HttpError(400, 'Paste the link of a public online store.');
  }
  u.username = ''; u.password = ''; u.hash = '';
  return u;
}

// Returns the final store URL (after redirects) when the site runs on Shopify, else null.
export async function isShopifyStore(u) {
  const get = (href, accept) => fetch(href, {
    redirect: 'follow',
    signal: AbortSignal.timeout(8000),
    headers: { accept, 'user-agent': 'Mozilla/5.0 (compatible; PreflightAuditor/1.0)' },
  });
  try {
    const res = await get(u.href, 'text/html');
    const final = new URL(res.url || u.href);
    if (res.headers.get('x-shopid') || res.headers.get('x-shopify-stage') || /shopify/i.test(res.headers.get('powered-by') || '')) return final;
    const html = (await res.text()).slice(0, 400000);
    if (/cdn\.shopify\.com|Shopify\.shop\s*=|myshopify\.com|shopify-features/i.test(html)) return final;
  } catch {}
  try {
    const res = await get(new URL('/products.json?limit=1', u).href, 'application/json');
    const data = await res.json();
    if (Array.isArray(data?.products)) return u;
  } catch {}
  return null;
}

export async function gh(path, init = {}) {
  const token = process.env.GH_AUDIT_TOKEN;
  if (!token) throw new HttpError(500, 'The server is missing its GitHub token (GH_AUDIT_TOKEN).');
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...init.headers },
  });
  // GitHub has brief 5xx / rate-limit blips; mark them retryable so the page keeps waiting.
  if (!res.ok && res.status !== 302) throw new HttpError(res.status >= 500 || res.status === 429 ? 503 : 502, `GitHub returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
}

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export const handle = fn => async req => {
  try { return await fn(req); }
  catch (e) { return json({ error: e.message }, e.status || 500); }
};
