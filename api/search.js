// Skill Activity Tracker - Adobe Stock search (ported from original server.js)
// Tokens stay server-side: set APIFY_TOKENS (comma-separated) in Vercel env.
const ACTOR = 'igolaizola~adobe-stock-scraper';
let cursor = 0;
function tokens() {
  return String(process.env.APIFY_TOKENS || process.env.APIFY_TOKEN || '')
    .split(',').map(s => s.trim()).filter(Boolean);
}
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const body0 = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); const list = String(body0.apiTokens || '').split(',').map(s => s.trim()).filter(Boolean).concat(tokens());
  if (!list.length) return res.status(503).json({ error: 'Add your Apify API token in the API box at the top of the tracker.' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const input = { maxItems: Math.min(Math.max(Number(b.maxItems) || 48, 1), 500) };
  if (Array.isArray(b.assetIds) && b.assetIds.length) input.assetIds = b.assetIds.map(Number).filter(Boolean);
  else {
    if (b.query) input.query = String(b.query).slice(0, 200);
    if (b.creatorId) input.creatorId = Number(b.creatorId);
    if (['photo','illustration','vector','video','3d','template'].includes(b.asset)) input.asset = b.asset;
    if (['relevance','downloads','newest'].includes(b.order)) input.order = b.order;
    if (['','only','exclude'].includes(b.ai)) input.ai = b.ai || '';
  }
  if (!input.query && !input.creatorId && !input.assetIds) return res.status(400).json({ error: 'Provide a keyword, contributor ID, or asset IDs.' });
  let lastError = 'Apify request failed';
  for (let attempt = 0; attempt < list.length; attempt++) {
    const token = list[(cursor + attempt) % list.length];
    try {
      const r = await fetch('https://api.apify.com/v2/acts/' + (/^[\w.-]+~[\w.-]+$/.test(b.actor||'') ? b.actor : ACTOR) + '/run-sync-get-dataset-items?token=' + encodeURIComponent(token) + '&timeout=110', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
      });
      if (r.ok) {
        cursor = (cursor + attempt + 1) % list.length;
        const items = await r.json();
        return res.status(200).json({ items: Array.isArray(items) ? items : [], count: Array.isArray(items) ? items.length : 0 });
      }
      lastError = 'Apify error ' + r.status;
      if (![401, 402, 403, 429].includes(r.status)) break;
    } catch (e) { lastError = e.message; }
  }
  return res.status(502).json({ error: lastError + '. Check APIFY_TOKENS / Apify credits.' });
};
module.exports.config = { maxDuration: 120 };
