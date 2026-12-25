import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { bukaDb, daftarCicilan, daftarDompet, kelengkapan } from '../src/db.js';
import { buatApp } from '../src/app.js';
import { buatImpor } from '../src/impor.js';
import { buatSalinan } from '../src/salinan.js';

const TABEL = ['dompet', 'kategori', 'transaksi', 'impor', 'mutasi', 'cicilan'];
const isi = (db) => JSON.stringify([...TABEL.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY id`).all()), db.prepare("SELECT * FROM setelan WHERE kunci NOT IN ('batal_impor', 'sandi_pdf') ORDER BY kunci").all()]);
const berkas = (penyedia, baris, lain = {}) => ({ nama: `${penyedia}.pdf`, dompet_id: null, penyedia, periode: { awal: '2026-01-01', akhir: '2026-01-31' }, saldo_akhir: null, saldo_lain: {}, lengkap: true, pemilik: { nama: 'BUDI CONTOH', nomor: {} }, baris, ...lain });
const b = (tanggal, arah, jumlah, ket) => ({ tanggal, jam: null, arah, jumlah, ket, akun: null, ref: null, lewat: null, ragu: false });
const kategori = (db, tipe, nama) => db.prepare('SELECT id FROM kategori WHERE tipe = ? AND nama = ?').get(tipe, nama).id;
const manual = (db, tanggal, jumlah, catatan, nama = 'Lainnya') => Number(db.prepare("INSERT INTO transaksi (tanggal, tipe, jumlah, dompet_id, kategori_id, catatan) VALUES (?, 'keluar', ?, 1, ?, ?)").run(tanggal, jumlah, kategori(db, 'keluar', nama), catatan).lastInsertRowid);

test('impor terakhir bisa dibatalkan tanpa menghapus catatan lain', () => {
  const db = bukaDb(':memory:');
  const impor = buatImpor(db);
  const BCA = berkas('bca', [b('2026-01-03', 'keluar', 502500, 'TRSF E-BANKING DB SHOPEEPAY BUDI CONTOH'), b('2026-01-05', 'masuk', 5000000, 'GAJI PT CONTOH')], { saldo_akhir: 6000000 });
  const kosong = isi(db);
  impor.simpan([BCA], {});
  const satu = isi(db);
  // Impor kedua menggabungkan transfer dari impor pertama dan mengubah saldo.
  impor.simpan([berkas('shopeepay', [b('2026-01-03', 'masuk', 500000, 'Isi Saldo dari BCA'), b('2026-01-09', 'keluar', 20000, 'Pembayaran WARUNG')], { saldo_akhir: 480000 })], {});
  assert.notEqual(isi(db), satu);
  assert.throws(() => impor.batalkan('2020'), /tidak bisa dibatalkan/);
  impor.batalkan(impor.terakhir().waktu);
  assert.equal(isi(db), satu);

  // Catatan sesudah impor tetap ada, juga bila memakai nomor transaksi impor yang sudah dihapus.
  const terakhir = db.prepare('SELECT MAX(id) AS n FROM transaksi').get().n;
  db.prepare('DELETE FROM transaksi WHERE id = ?').run(terakhir);
  assert.equal(manual(db, '2026-01-20', 7000, 'manual'), terakhir);
  db.prepare("UPDATE transaksi SET catatan = 'diubah' WHERE id <> ?").run(terakhir);
  impor.batalkan(impor.terakhir().waktu);
  assert.deepEqual(db.prepare('SELECT catatan FROM transaksi').all().map((t) => t.catatan), ['manual']);
  assert.deepEqual(daftarDompet(db).map((d) => [d.nama, d.saldo]), [['Tunai', -7000]]);
  db.exec('DELETE FROM transaksi');
  assert.equal(isi(db), kosong);
  assert.equal(impor.terakhir(), null);
  db.close();
});

test('pembatalan mengembalikan yang ditentukan sendiri dan menolak menimpa perubahan lain', () => {
  const db = bukaDb(':memory:');
  const impor = buatImpor(db);
  const id = manual(db, '2026-01-04', 30000, 'catatan saya');
  db.prepare("INSERT INTO dompet (nama, jenis, warna, saldo_awal) VALUES ('Mandiri', 'Bank', 'biru', 1000)").run();
  const awal = isi(db);
  impor.simpan([berkas('mandiri', [b('2026-01-03', 'masuk', 250000, 'Transfer dari BUDI CONTOH')], { saldo_akhir: 900000 })], {});
  const [m] = impor.menunggu();
  impor.selesaikan(m.id, { tipe: 'masuk', kategori_id: kategori(db, 'masuk', 'Lainnya') });
  impor.batalkan(impor.terakhir().waktu);
  assert.equal(isi(db), awal);

  impor.simpan([berkas('bca', [b('2026-01-03', 'keluar', 502500, 'TRSF E-BANKING DB SHOPEEPAY BUDI CONTOH')])], {});
  impor.simpan([berkas('shopeepay', [b('2026-01-03', 'masuk', 500000, 'Isi Saldo dari BCA')])], {});
  db.prepare("UPDATE mutasi SET transaksi_id = ? WHERE arah = 'keluar'").run(id);
  const tetap = isi(db);
  assert.throws(() => impor.batalkan(impor.terakhir().waktu), /diubah lagi/);
  assert.equal(isi(db), tetap);
  db.close();
});

test('saldo tetap benar bila catatan disentuh di antara impor dan pembatalannya', () => {
  const siapkan = () => { const db = bukaDb(':memory:'); return { db, impor: buatImpor(db), saldo: (n) => daftarDompet(db).find((d) => d.nama === n)?.saldo }; };
  const MASUK = b('2026-01-03', 'masuk', 250000, 'Transfer dari BUDI CONTOH');
  const lain = { tipe: 'masuk' };

  // Mutasi dari impor lama ditentukan sesudah impor terakhir membawa saldo.
  let { db, impor, saldo } = siapkan();
  impor.simpan([berkas('mandiri', [MASUK])], {});
  impor.simpan([berkas('mandiri', [b('2026-01-20', 'keluar', 5000, 'QRIS TOKO')], { saldo_akhir: 900000 })], {});
  impor.selesaikan(impor.menunggu()[0].id, { ...lain, kategori_id: kategori(db, 'masuk', 'Lainnya') });
  assert.equal(saldo('Mandiri'), 900000);
  impor.batalkan(impor.terakhir().waktu);
  assert.equal(saldo('Mandiri'), 250000);
  db.close();

  // Sama, tetapi impor lama pun sudah membawa saldo.
  ({ db, impor, saldo } = siapkan());
  impor.simpan([berkas('mandiri', [MASUK], { saldo_akhir: 700000 })], {});
  impor.simpan([berkas('mandiri', [b('2026-01-20', 'keluar', 5000, 'QRIS TOKO')], { saldo_akhir: 900000 })], {});
  impor.selesaikan(impor.menunggu()[0].id, { ...lain, kategori_id: kategori(db, 'masuk', 'Lainnya') });
  impor.batalkan(impor.terakhir().waktu);
  assert.equal(saldo('Mandiri'), 700000);
  db.close();

  // Biaya admin yang catatannya diubah ikut terhapus; saldo awal yang dikoreksi pengguna tidak dirusak.
  ({ db, impor, saldo } = siapkan());
  impor.simpan([berkas('bca', [b('2026-01-03', 'keluar', 502500, 'TRSF E-BANKING DB SHOPEEPAY BUDI CONTOH')])], {});
  const sebelum = saldo('BCA');
  const masuk = () => impor.simpan([berkas('shopeepay', [b('2026-01-03', 'masuk', 500000, 'Isi Saldo dari BCA')], { saldo_akhir: 510000 })], {});
  masuk();
  db.exec("UPDATE transaksi SET catatan = 'diubah' WHERE jumlah = 2500");
  impor.batalkan(impor.terakhir().waktu);
  assert.equal(saldo('BCA'), sebelum);
  masuk();
  db.exec("UPDATE dompet SET saldo_awal = 123 WHERE nama = 'ShopeePay'");
  assert.throws(() => impor.batalkan(impor.terakhir().waktu), /Saldo awal ShopeePay/);
  db.close();
});

test('pinjaman terpisah, anggaran, cicilan, dan pemulihan lewat API', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keuangan-pulih-uji-'));
  const db = bukaDb(path.join(dir, 'uji.db'));
  const folder = path.join(dir, 'cadangan');
  let versi;
  const github = { riwayat: async () => [{ sha: 'a'.repeat(40), waktu: '2020-01-01T00:00:00Z' }], versi: async () => versi };
  const app = buatApp({ db, excel: { status: { keadaan: 'terbaru' }, minta() {} }, bukaPath() {}, folderPublik: dir, salinan: buatSalinan(db, folder, () => github) });
  const s = await new Promise((ok) => { const x = http.createServer(app).listen(0, '127.0.0.1', () => ok(x)); });
  t.after(() => { s.closeAllConnections(); s.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const api = async (metode, url, badan) => {
    const r = await fetch(`http://127.0.0.1:${s.address().port}/api/${url}`, { method: metode, headers: { 'content-type': 'application/json' }, body: badan && JSON.stringify(badan) });
    return { kode: r.status, ...await r.json() };
  };
  db.exec(`INSERT INTO kategori (nama, tipe, warna, ikon) VALUES ('Bayar pinjaman', 'keluar', 'ungu', 'receipt'); INSERT INTO setelan VALUES ('sandi_pdf', '["perangkat ini"]')`);
  manual(db, '2025-12-10', 1000000, 'lunas', 'Bayar pinjaman');
  manual(db, '2025-12-11', 5000, 'jajan');
  const awal = isi(db);

  assert.equal((await api('GET', 'transaksi?bulan=2026-01')).sebelumnya.keluar, 5000);
  assert.deepEqual((await api('GET', 'transaksi?bulan=semua')).semua.map((x) => [x.catatan, x.pinjaman]), [['jajan', 0], ['lunas', 1]]);
  const bayar = (await api('GET', 'awal')).kategori.find((k) => k.nama === 'Bayar pinjaman');
  assert.equal((await api('PUT', `kategori/${bayar.id}`, { ...bayar, pinjaman: false })).kode, 200);
  assert.equal((await api('GET', 'transaksi?bulan=2026-01')).sebelumnya.keluar, 1005000);
  await api('PUT', `kategori/${bayar.id}`, { ...bayar, nama: 'Cicilan mobil', pinjaman: true });
  assert.equal((await api('GET', 'transaksi?bulan=2026-01')).sebelumnya.keluar, 5000);

  // Hanya perubahan pertama hari itu yang disalin.
  assert.equal(fs.readdirSync(folder).length, 1);
  const makan = kategori(db, 'keluar', 'Makan & minum');
  assert.equal((await api('PUT', 'anggaran', { anggaran: [[makan, 500000]] })).kode, 200);
  assert.equal((await api('PUT', 'anggaran', { anggaran: [[makan, -1]] })).kode, 400);
  await api('PUT', `kategori/${makan}`, { nama: 'Makan', tipe: 'keluar', warna: 'biru', ikon: 'utensils', pinjaman: false });
  assert.equal(db.prepare('SELECT anggaran FROM kategori WHERE id = ?').get(makan).anggaran, 500000);

  // Jatuh tempo maju sendiri setelah pembayarannya tercatat, dan tanggal 31 mengikuti panjang bulan.
  const c = { nama: 'Mobil', jumlah: 1000000, tanggal: 12, mulai: '2025-12', akhir: '2026-03-31' };
  const { id } = await api('POST', 'cicilan', c);
  const jatuh = () => daftarCicilan(db)[0].jatuh;
  assert.equal(jatuh(), '2026-01-12');
  await api('PUT', `cicilan/${id}`, { ...c, tanggal: 31, mulai: '2026-02' });
  assert.equal(jatuh(), '2026-02-28');
  await api('PUT', `cicilan/${id}`, { ...c, mulai: '2026-04' });
  assert.equal(jatuh(), null);
  assert.equal((await api('POST', 'cicilan', { ...c, tanggal: 32 })).kode, 400);

  // Pulihkan dari salinan harian, lalu kembali lagi, lalu dari GitHub.
  const berubah = isi(db);
  let { daftar } = await api('GET', 'pulih');
  assert.deepEqual(daftar.map((x) => x.jenis), ['harian', 'github']);
  assert.equal((await api('GET', `pulih/periksa?id=${encodeURIComponent(daftar[0].id)}`)).cadangan.transaksi, 2);
  assert.equal((await api('POST', 'pulih', { id: daftar[0].id })).kode, 200);
  assert.equal(isi(db), awal);
  assert.match(db.prepare("SELECT nilai FROM setelan WHERE kunci = 'sandi_pdf'").get().nilai, /perangkat ini/);
  versi = fs.readFileSync(path.join(folder, daftar[0].id.slice(2)));
  ({ daftar } = await api('GET', 'pulih'));
  await api('POST', 'pulih', { id: daftar.find((x) => x.jenis === 'sebelum pulih').id });
  assert.equal(isi(db), berubah);
  await api('POST', 'pulih', { id: `g:${'a'.repeat(40)}` });
  assert.equal(isi(db), awal);
  versi = Buffer.from('bukan database');
  for (const salah of ['k:../uji.db', 'g:xyz', undefined, `g:${'a'.repeat(40)}`]) assert.equal((await api('POST', 'pulih', { id: salah })).kode, 409, salah);
  assert.equal(isi(db), awal);
});

test('dompet yang tertinggal dikenali dari transfer yang hanya terlihat di akun lain', () => {
  const db = bukaDb(':memory:');
  const impor = buatImpor(db);
  impor.simpan([berkas('bca', [b('2026-01-03', 'keluar', 1000, 'KARTU DEBIT TOKO')])], {});
  impor.simpan([berkas('shopeepay', [b('2026-02-09', 'masuk', 500000, 'Isi Saldo dari BCA')], { periode: { awal: '2026-02-01', akhir: '2026-02-20' } })], {});
  const k = Object.fromEntries(daftarDompet(db).map((d) => [d.nama, kelengkapan(db).get(d.id)]));
  assert.deepEqual(k.BCA, { sampai: '2026-01-31', tertinggal: true });
  assert.deepEqual(k.ShopeePay, { sampai: '2026-02-20', tertinggal: false });
  assert.deepEqual(k.Tunai, { sampai: null, tertinggal: false });
  db.close();
});
