// Skill Activity Tracker health + Apify token test. Never returns token values.
module.exports = async (req, res) => {
  const envTokens = String(process.env.APIFY_TOKENS || process.env.APIFY_TOKEN || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  if (req.method === 'POST') {
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const userTokens = String(b.apiTokens || '').split(',').map(s => s.trim()).filter(Boolean);
    const list = userTokens.concat(envTokens);
    if (!list.length) return res.status(200).json({ ok: false, tokens: 0, error: 'No API token provided' });
    for (const token of list) {
      try {
        const r = await fetch('https://api.apify.com/v2/users/me?token=' + encodeURIComponent(token));
        if (r.ok) { const d = await r.json(); return res.status(200).json({ ok: true, tokens: list.length, username: d.data && d.data.username }); }
      } catch (e) {}
    }
    return res.status(200).json({ ok: false, tokens: list.length, error: 'Invalid Apify token or no credits' });
  }
  res.status(200).json({ ok: envTokens.length > 0, tokens: envTokens.length, actor: 'igolaizola~adobe-stock-scraper' });
};
