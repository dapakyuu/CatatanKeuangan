// Kata sandi untuk versi web. Di komputer sendiri gerbang ini tidak dipakai.
import { createHmac, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const GARAM = 'catatan-keuangan';
const UMUR = 30 * 24 * 3600; // detik
const JEDA_GAGAL = 15 * 60e3;
const BATAS_GAGAL = 5;
// Hanya berkas halaman masuk yang boleh dibuka tanpa kata sandi.
const BEBAS = /^\/(masuk\.html|gaya\.css|ikon\.svg|favicon\.svg|fonts\/[\w-]+\.woff2)$/;

const sama = (a, b) => a.length === b.length && timingSafeEqual(a, b);

export function buatGerbang(sandi) {
  const kunci = scryptSync(sandi, GARAM, 32);
  const tanda = (habis) => createHmac('sha256', kunci).update(String(habis)).digest('base64url');
  const gagal = new Map(); // ip -> { n, sampai }

  function sah(req) {
    const [, habis, ttd] = /(?:^|;\s*)masuk=(\d+)\.([\w-]+)(?:;|$)/.exec(req.headers.cookie ?? '') ?? [];
    return !!ttd && Number(habis) > Date.now() / 1000 && sama(Buffer.from(ttd), Buffer.from(tanda(habis)));
  }

  return {
    async masuk(req, res) {
      const kini = Date.now();
      for (const [ip, g] of gagal) if (g.sampai < kini) gagal.delete(ip);
      const g = gagal.get(req.ip) ?? { n: 0, sampai: 0 };
      if (g.n >= BATAS_GAGAL) return res.status(429).json({ pesan: 'Terlalu banyak percobaan. Coba lagi 15 menit lagi.' });
      // Dihitung sebelum dicek supaya percobaan yang dikirim bersamaan tidak lolos dari batas.
      gagal.set(req.ip, { n: g.n + 1, sampai: kini + JEDA_GAGAL });
      const isi = typeof req.body?.sandi === 'string' ? req.body.sandi.slice(0, 200) : '';
      if (!sama(await promisify(scrypt)(isi, GARAM, 32), kunci)) return res.status(401).json({ pesan: 'Kata sandi salah.' });
      gagal.delete(req.ip);
      const habis = Math.floor(kini / 1000) + UMUR;
      res.cookie('masuk', `${habis}.${tanda(habis)}`, { httpOnly: true, secure: true, sameSite: 'strict', maxAge: UMUR * 1000 });
      res.json({ ok: true });
    },
    jaga(req, res, next) {
      if (sah(req) || BEBAS.test(req.path)) return next();
      if (['/', '/index.html'].includes(req.path)) return res.redirect('/masuk.html');
      res.status(401).json({ pesan: 'Masuk dulu dengan kata sandi.' });
    },
  };
}
