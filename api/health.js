// Skill Activity Tracker health check - reports token count only, never token values.
module.exports = (req, res) => {
  const tokens = String(process.env.APIFY_TOKENS || process.env.APIFY_TOKEN || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  res.status(200).json({ ok: tokens.length > 0, tokens: tokens.length, actor: 'igolaizola~adobe-stock-scraper' });
};
