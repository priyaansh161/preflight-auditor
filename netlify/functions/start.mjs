// POST /api/start {url, device} → starts the audit workflow, returns {id} to poll with.
import { gh, json, handle, HttpError, WORKFLOW, DAILY_LIMIT, normaliseUrl, isShopifyStore } from '../lib/github.mjs';

const MAX_RUNNING = 3;

export default handle(async req => {
  if (req.method !== 'POST') throw new HttpError(405, 'Use POST.');
  const { url, device } = await req.json().catch(() => ({}));

  const u = normaliseUrl(url);

  // Off switch: disabling the workflow on GitHub (Actions tab → audit → "Disable workflow",
  // or `gh workflow disable audit.yml`) pauses the public page without a redeploy.
  const wf = await (await gh(`/actions/workflows/${WORKFLOW}`)).json();
  if (wf.state !== 'active') throw new HttpError(423, 'The free checker is paused right now. The source code is open if you want to run it yourself.');

  // Daily cap, so a busy day can't leave everyone stuck in a long queue.
  const today = new Date().toISOString().slice(0, 10);
  const todays = await (await gh(`/actions/workflows/${WORKFLOW}/runs?created=%3E%3D${today}&per_page=1`)).json();
  if (todays.total_count >= DAILY_LIMIT) throw new HttpError(429, "Today's free checks are used up. Try again tomorrow.");

  // A small brake so the page can't queue up dozens of browser runs at once.
  const busy = await (await gh(`/actions/workflows/${WORKFLOW}/runs?status=in_progress&per_page=10`)).json();
  const queued = await (await gh(`/actions/workflows/${WORKFLOW}/runs?status=queued&per_page=10`)).json();
  if (busy.total_count + queued.total_count >= MAX_RUNNING) throw new HttpError(429, 'A few checks are already running. Try again in a couple of minutes.');

  const target = await isShopifyStore(u);
  if (!target) throw new HttpError(400, "This doesn't look like a Shopify store. The free checker works on Shopify stores only (most Indian D2C brands use Shopify). Paste a product, collection or home page link from one.");

  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  await gh(`/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST',
    body: JSON.stringify({ ref: 'main', inputs: { url: target.href, request_id: id, device: device === 'desktop' ? 'desktop' : 'mobile' } }),
  });
  return json({ id });
});

export const config = { path: '/api/start' };
