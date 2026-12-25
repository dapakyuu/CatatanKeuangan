import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { bukaDb } from '../src/db.js';
import { buatApp } from '../src/app.js';
import { buatNeon } from '../src/neon.js';

test('komputer dan VPS memakai data yang sama lewat Neon', async (t) => {
  const pglite = new PGlite(); // Postgres sungguhan di memori
  let putus = false;
  let sela = null; // dijalankan tepat sebelum sebuah perubahan dikirim
  const kolam = { async connect() {
    if (putus) throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
    return {
      async query(sql, isi) {
        if (sql === 'BEGIN' && sela) { const s = sela; sela = null; await s(); }
        return pglite.query(sql, isi);
      },
      release() {},
    };
  } };
  const buat = async (opsi) => {
    const db = bukaDb(':memory:');
    let diganti = 0;
    const neon = buatNeon(db, kolam, { ...opsi, sebelumGanti() { diganti++; } });
    const app = buatApp({ db, neon, excel: { status: { keadaan: 'terbaru' }, minta() {} }, bukaPath() {}, folderPublik: '.' });
    const s = await new Promise((ok) => { const x = http.createServer(app).listen(0, '127.0.0.1', () => ok(x)); });
    t.after(() => { s.closeAllConnections(); s.close(); db.close(); });
    let versi;
    const minta = async (metode, url, badan) => {
      const r = await fetch(`http://127.0.0.1:${s.address().port}/api/${url}`, { method: metode, headers: { 'content-type': 'application/json', ...(versi !== undefined && { 'x-versi': versi }) }, body: badan && JSON.stringify(badan) });
      versi = r.headers.get('x-versi') ?? versi;
      return { kode: r.status, ...await r.json() };
    };
    const isi = async () => { await neon.segarkan(); return (await minta('GET', 'transaksi?bulan=2026-01')).transaksi.map((x) => x.catatan).sort(); };
    return { db, neon, minta, isi, diganti: () => diganti };
  };
  t.after(() => pglite.close());
  const vps = await buat({ bolehIsi: true });
  const lokal = await buat({});
  const kat = vps.db.prepare("SELECT id FROM kategori WHERE tipe = 'keluar' LIMIT 1").get().id;
  const beli = (catatan) => ({ tanggal: '2026-01-02', tipe: 'keluar', jumlah: 9000000000000, dompet_id: 1, kategori_id: kat, catatan });
  vps.db.prepare("INSERT INTO transaksi (tanggal, tipe, jumlah, dompet_id, kategori_id, catatan) VALUES ('2026-01-01', 'keluar', 5, 1, ?, 'dari vps')").run(kat);
  vps.db.exec("INSERT INTO setelan VALUES ('sandi_pdf', '[\"rahasia\"]'), ('keluarga', '{}')");
  lokal.db.exec("INSERT INTO setelan VALUES ('sandi_pdf', '[\"lokal\"]')");

  // Neon kosong hanya boleh diisi VPS.
  await assert.rejects(lokal.neon.segarkan(), /masih kosong/);
  assert.equal((await lokal.minta('POST', 'transaksi', beli('hilang'))).kode, 503);
  assert.deepEqual(await vps.isi(), ['dari vps']);
  assert.deepEqual(await lokal.isi(), ['dari vps']);
  assert.equal(lokal.diganti(), 1);
  assert.equal(vps.diganti(), 0);
  // Kata sandi PDF tidak keluar dari perangkatnya.
  assert.deepEqual((await pglite.query('SELECT kunci FROM setelan')).rows, [{ kunci: 'keluarga' }]);
  assert.match(lokal.db.prepare("SELECT nilai FROM setelan WHERE kunci = 'sandi_pdf'").get().nilai, /lokal/);

  // Tambah, ubah, dan hapus terlihat di sisi lain.
  const baru = await lokal.minta('POST', 'transaksi', beli("dari komputer 'uji' ☕"));
  assert.equal(baru.kode, 201);
  assert.deepEqual(await vps.isi(), ['dari komputer \'uji\' ☕', 'dari vps']);
  assert.equal((await vps.minta('PUT', `transaksi/${baru.id}`, beli('diubah'))).kode, 200);
  // Halaman yang belum memuat perubahan itu tidak boleh menimpa atau menghapus.
  const basi = await lokal.minta('DELETE', `transaksi/${baru.id}`);
  assert.deepEqual([basi.kode, basi.basi], [409, true]);
  assert.deepEqual(await lokal.isi(), ['dari vps', 'diubah']);
  assert.equal((await lokal.minta('DELETE', `transaksi/${baru.id}`)).kode, 200);
  assert.deepEqual(await vps.isi(), ['dari vps']);
  // Penolakan biasa tetap sampai dengan kodenya.
  assert.equal((await lokal.minta('DELETE', 'dompet/1')).kode, 409);
  assert.equal((await lokal.minta('POST', 'transaksi', {})).kode, 400);

  // Dua perangkat menyimpan pada saat yang sama: yang kedua ditolak, tidak menimpa.
  sela = () => vps.minta('POST', 'transaksi', beli('lebih dulu'));
  assert.equal((await lokal.minta('POST', 'transaksi', beli('terlambat'))).kode, 409);
  assert.deepEqual(await lokal.isi(), ['dari vps', 'lebih dulu']);
  assert.deepEqual(await vps.isi(), ['dari vps', 'lebih dulu']);
  // Permintaan beruntun dari satu perangkat semuanya tersimpan.
  const kode = await Promise.all(['a', 'b', 'c'].map((x) => lokal.minta('POST', 'transaksi', beli(x))));
  assert.deepEqual(kode.map((x) => x.kode), [201, 201, 201]);
  assert.equal((await vps.isi()).length, 5);

  // Internet putus sebelum atau di tengah menyimpan: ditolak, dan data terakhir tetap terbaca.
  putus = true;
  assert.equal((await lokal.minta('POST', 'transaksi', beli('putus'))).kode, 503);
  assert.equal((await lokal.minta('GET', 'transaksi?bulan=2026-01')).transaksi.length, 5);
  assert.equal((await lokal.minta('GET', 'excel')).neon.keadaan, 'putus');
  putus = false;
  sela = () => { throw new Error('Connection terminated'); };
  assert.equal((await lokal.minta('POST', 'transaksi', beli('putus'))).kode, 503);
  assert.equal(lokal.db.prepare("SELECT COUNT(*) AS n FROM transaksi WHERE catatan = 'putus'").get().n, 0);
  assert.equal((await lokal.isi()).length, 5);
  assert.equal((await lokal.minta('GET', 'excel')).neon.keadaan, 'aman');

  // Kolom yang ditambahkan versi aplikasi berikutnya terisi nilai bawaannya.
  await pglite.exec('ALTER TABLE dompet DROP COLUMN tampil');
  const berikut = await buat({});
  await berikut.isi();
  assert.equal(berikut.db.prepare('SELECT MIN(tampil) AS n FROM dompet').get().n, 1);
});
