import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { bukaDb, daftarDompet } from '../src/db.js';
import { buatSinkronExcel } from '../src/excel.js';
import { buatApp } from '../src/app.js';
import { buatGerbang } from '../src/gerbang.js';
import { buatCadangan, pakaiEkspor, potret, pulihkan } from '../src/cadangan.js';

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'keuangan-web-'));
const buang = (dir) => fs.rmSync(dir, { recursive: true, force: true });
const dengar = (t, app) => new Promise((ok) => {
  const s = http.createServer(app).listen(0, '127.0.0.1', () => ok(s));
  t.after(() => { s.closeAllConnections(); s.close(); });
});
async function sampai(syarat) {
  for (let i = 0; i < 300; i++) { if (syarat()) return; await new Promise((ok) => { setTimeout(ok, 20); }); }
  assert.fail('Terlalu lama menunggu.');
}

test('versi web tertutup tanpa kata sandi dan membatasi percobaan', async (t) => {
  const dir = folder();
  const db = bukaDb(':memory:');
  const excel = buatSinkronExcel(db, path.join(dir, 'uji.xlsx'), { jeda: 5 });
  const app = buatApp({ db, excel, bukaPath() { assert.fail('tidak boleh membuka program di server'); }, folderPublik: path.join(import.meta.dirname, '../public'), web: { gerbang: buatGerbang('sandi-uji-panjang'), domain: 'uang.contoh.id' } });
  const s = await dengar(t, app);
  t.after(() => { excel.berhenti(); db.close(); buang(dir); });
  // http.request dipakai karena fetch tidak boleh mengganti header Host.
  const minta = (jalur, { metode = 'GET', badan, ...kepala } = {}) => new Promise((ok, gagal) => {
    const r = http.request({ port: s.address().port, host: '127.0.0.1', path: jalur, method: metode, headers: { host: 'uang.contoh.id', 'content-type': 'application/json', ...kepala } }, (j) => {
      let isi = '';
      j.on('data', (x) => { isi += x; }).on('end', () => ok({ kode: j.statusCode, kepala: j.headers, isi }));
    }).on('error', gagal);
    r.end(badan && JSON.stringify(badan));
  });
  for (const jalur of ['/api/awal', '/API/awal', '//api/awal', '/api/transaksi?bulan=2026-01', '/api/excel/unduh', '/aplikasi.js']) assert.equal((await minta(jalur)).kode, 401, jalur);
  assert.equal((await minta('/api/transaksi', { metode: 'POST', badan: {} })).kode, 401);
  assert.equal((await minta('/')).kepala.location, '/masuk.html');
  assert.equal((await minta('/masuk.html')).kode, 200);
  assert.equal((await minta('/masuk.html', { host: 'situs.lain' })).kode, 403);

  const masuk = await minta('/api/masuk', { metode: 'POST', badan: { sandi: 'sandi-uji-panjang' }, origin: 'https://uang.contoh.id', 'x-forwarded-for': '10.0.0.1' });
  assert.equal(masuk.kode, 200);
  assert.match(masuk.kepala['set-cookie'][0], /HttpOnly; Secure; SameSite=Strict/);
  const cookie = masuk.kepala['set-cookie'][0].split(';')[0];
  assert.equal((await minta('/api/awal', { cookie })).kode, 200);
  assert.equal((await minta('/', { cookie })).kode, 200);
  assert.equal((await minta('/api/awal', { cookie, origin: 'https://situs.lain' })).kode, 403);
  assert.equal((await minta('/api/excel/buka', { cookie, metode: 'POST', badan: {} })).kode, 400);
  // Masa berlaku tidak bisa diperpanjang sendiri.
  assert.equal((await minta('/api/awal', { cookie: cookie.replace(/=\d+/, '=9999999999') })).kode, 401);
  excel.minta();
  await sampai(() => excel.status.keadaan === 'terbaru');
  assert.match((await minta('/api/excel/unduh', { cookie })).kepala['content-disposition'], /attachment.*uji\.xlsx/);

  const coba = (sandi, ip) => minta('/api/masuk', { metode: 'POST', badan: { sandi }, 'x-forwarded-for': ip });
  const kode = (await Promise.all(Array.from({ length: 8 }, () => coba('salah', '10.0.0.2')))).map((r) => r.kode).sort();
  assert.deepEqual(kode, [401, 401, 401, 401, 401, 429, 429, 429]);
  assert.equal((await coba('sandi-uji-panjang', '10.0.0.2')).kode, 429);
  assert.equal((await coba('sandi-uji-panjang', '10.0.0.3')).kode, 200);
});

test('data dicadangkan ke repo privat dan dipulihkan di server baru', async (t) => {
  const dir = folder();
  const isi = new Map();
  let privat = true;
  let rusak = false;
  let kiriman = 0;
  // GitHub tiruan: hanya bagian API yang dipakai.
  const github = await dengar(t, async (req, res) => {
    let badan = '';
    for await (const x of req) badan += x;
    const jawab = (kode, j) => { res.statusCode = kode; res.end(JSON.stringify(j)); };
    if (req.headers.authorization !== 'Bearer token-uji') return jawab(401, {});
    if (rusak) return jawab(500, {});
    if (req.url === '/repos/saya/data') return jawab(200, { private: privat });
    const nama = decodeURIComponent(req.url.replace('/repos/saya/data/contents/', ''));
    const lama = isi.get(nama);
    const sha = lama && createHash('sha1').update(`blob ${lama.length}\0`).update(lama).digest('hex');
    if (req.method === 'PUT') {
      const b = JSON.parse(badan);
      if (b.sha !== sha) return jawab(409, {});
      kiriman++;
      isi.set(nama, Buffer.from(b.content, 'base64'));
      return jawab(200, {});
    }
    if (!lama) return jawab(404, {});
    if (/raw/.test(req.headers.accept)) return res.end(lama);
    jawab(200, { sha });
  });
  const tujuan = { repo: 'saya/data', token: 'token-uji', dasar: `http://127.0.0.1:${github.address().port}` };
  const fileBaru = path.join(dir, 'server-baru', 'keuangan.db');
  assert.equal(await pulihkan(tujuan, fileBaru), false);

  const db = bukaDb(path.join(dir, 'uji.db'));
  const excel = buatSinkronExcel(db, path.join(dir, 'uji.xlsx'), { jeda: 5 });
  db.exec(`INSERT INTO setelan VALUES ('sandi_pdf', '["rahasia-pdf"]')`);
  excel.minta();
  const cadangan = buatCadangan(db, excel, tujuan, { jeda: 20, cobaLagi: 20 });
  t.after(async () => { await cadangan.berhenti(); excel.berhenti(); db.close(); buang(dir); });
  await sampai(() => cadangan.status().keadaan === 'aman');
  assert.deepEqual([...isi.keys()].sort(), ['Catatan Keuangan.xlsx', 'keuangan.db']);
  assert.equal(isi.get('keuangan.db').includes('rahasia-pdf'), false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM setelan WHERE kunci = 'sandi_pdf'").get().n, 1);

  // Pratinjau impor yang dibatalkan bukan perubahan, jadi tidak menjadi salinan baru.
  const sebelum = kiriman;
  db.exec("BEGIN; UPDATE dompet SET saldo_awal = 5; ROLLBACK");
  await sampai(() => cadangan.status().keadaan === 'aman');
  assert.equal(kiriman, sebelum);

  rusak = true;
  db.exec("UPDATE dompet SET saldo_awal = 75000");
  await sampai(() => cadangan.status().keadaan === 'gagal');
  rusak = false;
  await sampai(() => cadangan.status().keadaan === 'aman');

  // Repo diubah dari tempat lain: jangan ditimpa.
  const milikSendiri = isi.get('keuangan.db');
  const asing = Buffer.from('SQLite format 3\0 dari server lain');
  isi.set('keuangan.db', asing);
  db.exec('UPDATE dompet SET saldo_awal = 76000');
  await sampai(() => cadangan.status().keadaan === 'gagal');
  assert.match(cadangan.status().pesan, /berbeda/);
  assert.equal(isi.get('keuangan.db'), asing);
  isi.set('keuangan.db', milikSendiri);
  db.exec('UPDATE dompet SET saldo_awal = 75000');
  await sampai(() => cadangan.status().keadaan === 'aman');

  // Server yang terlanjur mulai kosong tetap mengambil data; yang sudah punya transaksi tidak.
  fs.mkdirSync(path.join(dir, 'server-baru'));
  bukaDb(fileBaru).close();
  assert.equal(await pulihkan(tujuan, fileBaru), true);
  assert.equal(await pulihkan(tujuan, fileBaru), false);
  const pulih = bukaDb(fileBaru);
  const kat = pulih.prepare("SELECT id FROM kategori WHERE tipe = 'keluar' LIMIT 1").get().id;
  assert.deepEqual(daftarDompet(pulih).map((d) => [d.nama, d.saldo]), [['Tunai', 75000]]);
  pulih.prepare("INSERT INTO transaksi (tanggal, tipe, jumlah, dompet_id, kategori_id) VALUES ('2026-01-01', 'keluar', 1, 1, ?)").run(kat);
  pulih.close();
  fs.rmSync(path.join(dir, 'server-baru', 'cadangan-github.json'));
  assert.equal(await pulihkan(tujuan, fileBaru), false);

  // Ekspor yang terunggah bersama foldernya: server berisi digantikan hanya bila datanya persis salinan yang ditunjuk.
  const shaGit = (b) => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
  const denganDb = async (f, kerja) => { const d = bukaDb(f); try { return await kerja(d); } finally { d.close(); } };
  const banyak = (f) => denganDb(f, (d) => d.prepare('SELECT COUNT(*) AS n FROM transaksi').get().n);
  const catat = (f) => denganDb(f, (d) => d.prepare("INSERT INTO transaksi (tanggal, tipe, jumlah, dompet_id, kategori_id) VALUES ('2026-01-01', 'keluar', 2, 1, ?)").run(kat));
  const foto = (f) => denganDb(f, (d) => potret(d, path.join(dir, 'sementara.db')));
  const komputer = path.join(dir, 'komputer.db');
  for (let i = 0; i < 3; i++) await catat(komputer);
  isi.set('data/ekspor/keuangan.db', await foto(komputer));
  const utama = isi.get('keuangan.db');
  const salinan = await foto(fileBaru);
  isi.set('keuangan.db', salinan);
  assert.equal(await pakaiEkspor(tujuan, fileBaru), false);
  assert.equal(await pakaiEkspor(tujuan, fileBaru, 'tanda-lain'), false);
  await denganDb(fileBaru, (d) => d.exec("UPDATE transaksi SET catatan = 'diubah'"));
  assert.equal(await pakaiEkspor(tujuan, fileBaru, shaGit(salinan)), false);
  await denganDb(fileBaru, (d) => d.exec("UPDATE transaksi SET catatan = ''"));
  assert.equal(await pakaiEkspor(tujuan, fileBaru, shaGit(salinan)), true);
  assert.equal(await banyak(fileBaru), 3);
  assert.equal(await banyak(`${fileBaru}.sebelum-ekspor`), 1);
  // Setelah digantikan dan dicadangkan lagi, tandanya tidak berlaku.
  assert.equal(await pakaiEkspor(tujuan, fileBaru, shaGit(salinan)), false);
  isi.set('keuangan.db', utama);
  const ketiga = path.join(dir, 'server-ketiga', 'keuangan.db');
  fs.mkdirSync(path.dirname(ketiga));
  const ekspor = isi.get('data/ekspor/keuangan.db');
  isi.set('data/ekspor/keuangan.db', Buffer.from('bukan database'));
  await assert.rejects(pakaiEkspor(tujuan, ketiga), /bukan database/);
  isi.set('data/ekspor/keuangan.db', ekspor);
  assert.equal(await pakaiEkspor(tujuan, ketiga), true);
  assert.equal(await banyak(ketiga), 3);

  privat = false;
  const terakhir = kiriman;
  db.exec("UPDATE dompet SET saldo_awal = 80000");
  await sampai(() => cadangan.status().keadaan === 'gagal');
  assert.match(cadangan.status().pesan, /harus privat/);
  assert.equal(kiriman, terakhir);
  privat = true;
  // Server dimatikan: perubahan terakhir tetap terkirim.
  await cadangan.berhenti();
  assert.equal(kiriman > terakhir, true);
  await assert.rejects(pulihkan({ ...tujuan, token: 'salah' }, path.join(dir, 'x.db')), /Token GitHub/);
});
