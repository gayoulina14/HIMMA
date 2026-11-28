// Assistant IA de Himma : reçoit une demande de l'app et l'envoie à Claude (API Anthropic).
// La clé API reste secrète côté serveur (variable ANTHROPIC_API_KEY dans Vercel).
const SB_URL = 'https://ayrcmidqsymdywpencya.supabase.co';
const SB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF5cmNtaWRxc3ltZHl3cGVuY3lhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4NzU4MDcsImV4cCI6MjExMTQ1MTgwN30.F7yCTSODbX1J7OLL1jHNy8bIG9MMbI3dJ2j3HphoPYQ';

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });

  // Seules les personnes connectées à Himma peuvent utiliser l'IA
  const auth = req.headers.authorization || '';
  const who = await fetch(SB_URL + '/auth/v1/user', { headers: { Authorization: auth, apikey: SB_ANON } }).catch(() => null);
  if (!who || !who.ok) return res.status(401).json({ error: 'not_granted' });

  const raw = String(process.env.ANTHROPIC_API_KEY || process.env.anthropic_api_key || process.env.Anthropic_Api_Key || '');
  // si un exemple complet a été collé (curl …), on garde seulement la clé sk-ant-…
  const key = (raw.match(/sk-ant-[A-Za-z0-9_\-]+/) || [''])[0];
  if (!key) return res.status(500).json({ error: 'no_key' });

  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const prompt = String(body.prompt || '').slice(0, 120000);
  const images = Array.isArray(body.images) ? body.images.slice(0, 10) : [];
  if (!prompt) return res.status(400).json({ error: 'invalid_request' });

  const content = images
    .filter(b => typeof b === 'string' && b.length < 3000000)
    .map(data => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }));
  content.push({ type: 'text', text: prompt + (body.json ? '\n\nRéponds uniquement avec le JSON demandé, sans aucun texte autour.' : '') });

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 8000, messages: [{ role: 'user', content }] })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const code = r.status === 429 ? 'rate_limited' : r.status === 401 ? 'bad_key' : /credit|balance|billing/i.test(JSON.stringify(d)) ? 'no_credit' : 'upstream_error';
      return res.status(r.status === 429 ? 429 : 502).json({ error: code, detail: d.error && d.error.message });
    }
    const text = (d.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
    return res.status(200).json({ text });
  } catch (e) {
    return res.status(502).json({ error: 'upstream_error', detail: String(e && e.message) });
  }
};
