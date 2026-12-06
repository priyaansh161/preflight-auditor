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

// Returns the store URL when the site runs on Shopify, else null.
// 1) DNS: Shopify storefronts point at Shopify's own addresses (23.227.38.x / *.myshopify.com).
// 2) The page itself. Many stores sit behind bot protection that answers server requests with
//    403/429, so a blocked check is let through (the real-browser robot gets in); only a page
//    that loads and shows no sign of Shopify is turned away.
export async function isShopifyStore(u) {
  const dns = async (name, type) => {
    const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`, { signal: AbortSignal.timeout(5000) });
    return ((await r.json()).Answer || []).map(a => String(a.data));
  };
  try {
    const answers = [...await dns(u.hostname, 'A'), ...await dns(u.hostname, 'CNAME')];
    if (answers.some(a => /^23\.227\.38\.\d+$/.test(a) || /myshopify\.com\.?$/i.test(a))) return u;
  } catch {}

  try {
    const res = await fetch(u.href, {
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
      headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' },
    });
    const final = new URL(res.url || u.href);
    if (res.headers.get('x-shopid') || res.headers.get('x-shopify-stage') || /shopify/i.test(res.headers.get('powered-by') || '')) return final;
    if (!res.ok || res.headers.get('cf-mitigated')) return final;
    const html = (await res.text()).slice(0, 400000);
    if (/cdn\.shopify\.com|Shopify\.shop\s*=|myshopify\.com|shopify-features/i.test(html)) return final;
    return null;
  } catch {
    return u; // unreachable from the server (timeouts, blocks): let the browser try
  }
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
