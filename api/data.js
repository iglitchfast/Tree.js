import { put, get } from '@vercel/blob';
import { timingSafeEqual, createHash, randomUUID } from 'node:crypto';

const read = async path => {
  const r = await get(path, { access: 'private', useCache: false });
  return r ? JSON.parse(await new Response(r.stream).text()) : null;
};
const write = (path, value) => put(path, JSON.stringify(value), { access: 'private', allowOverwrite: true, contentType: 'application/json' });
const hash = v => createHash('sha256').update(String(v)).digest();

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') {
    const img = req.query.img;
    if (img) {
      if (!/^[\w-]+\.jpg$/.test(img)) return res.status(400).end();
      const r = await get('img/' + img, { access: 'private' });
      if (!r) return res.status(404).end();
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.send(Buffer.from(await new Response(r.stream).arrayBuffer()));
    }
    const data = await read('state.json');
    if (data && !data.revealed) data.trees.forEach(t => delete t.scores);
    return res.json(data);
  }
  if (req.method !== 'POST') return res.status(405).end();
  const secret = process.env.ADMIN_PASSWORD;
  if (!secret) return res.status(500).json({ error: 'ADMIN_PASSWORD is not set in Vercel.' });
  // Lock for 15 minutes after 5 wrong passwords.
  const lock = (await read('lock.json')) || { fails: 0, until: 0 };
  if (Date.now() < lock.until) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' });
  if (!timingSafeEqual(hash(req.headers['x-admin-password']), hash(secret))) {
    const fails = lock.fails + 1;
    await write('lock.json', fails >= 5 ? { fails: 0, until: Date.now() + 900000 } : { fails, until: 0 });
    return res.status(401).json({ error: 'Wrong password.' });
  }
  if (lock.fails) await write('lock.json', { fails: 0, until: 0 });
  const { action, data, image } = req.body || {};
  if (action === 'load') return res.json({ data: await read('state.json') });
  if (action === 'save' && Array.isArray(data?.trees)) { await write('state.json', data); return res.json({ ok: true }); }
  if (action === 'upload' && String(image).startsWith('data:image/jpeg;base64,')) {
    const name = randomUUID() + '.jpg';
    await put('img/' + name, Buffer.from(image.split(',')[1], 'base64'), { access: 'private', contentType: 'image/jpeg' });
    return res.json({ url: '/api/data?img=' + name });
  }
  res.status(400).json({ error: 'Bad request.' });
}
