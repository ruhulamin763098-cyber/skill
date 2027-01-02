// Skill Activity Tracker CSV export (original /api/export/csv route)
module.exports = (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const items = Array.isArray(b.items) ? b.items : [];
  const cols = ['id','title','creator_name','creator_id','country_name','downloads','views','category','content_type','is_gentech','creation_date','keywords','thumbnail_url','details_url'];
  const cell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const rows = [cols.join(',')].concat(items.map(it => [
    it.id, it.title, it.creator_name, it.creator_id, it.country_name,
    it.nb_downloads, it.nb_views, it.category && it.category.name, it.content_type,
    it.is_gentech, it.creation_date,
    (it.keywords || []).map(k => typeof k === 'string' ? k : k.name).join('; '),
    it.thumbnail_500_url || it.thumbnail_url || '',
    it.details_url || ('https://stock.adobe.com/images/id/' + it.id)
  ].map(cell).join(',')));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="skill-activity-tracker.csv"');
  res.status(200).send(rows.join('\n'));
};
