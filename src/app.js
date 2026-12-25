import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { GagalBatal } from './batal.js';
import { daftarCicilan, daftarDompet, daftarKategori, daftarTransaksi, kelengkapan, PINJAMAN } from './db.js';
import { bacaStatement, GagalBaca, PENYEDIA } from './estatement.js';
import { buatImpor } from './impor.js';
import { GagalNeon } from './neon.js';
import { GagalPulih } from './salinan.js';

const WARNA = ['biru', 'oranye', 'aqua', 'kuning', 'magenta', 'hijau', 'ungu', 'merah'];
const BATAS = 1e13;

class Salah extends Error {
  constructor(pesan, kode = 400) { super(pesan); this.kode = kode; }
}
const pastikan = (syarat, pesan, kode) => { if (!syarat) throw new Salah(pesan, kode); };
const teks = (v, maks) => (typeof v === 'string' ? v.trim().slice(0, maks) : '');

export function buatApp({ db, excel, bukaPath, folderPublik, salinan = null, web = null, cadangan = null, neon = null }) {
  const app = express();
  app.disable('x-powered-by');
  // Di VPS ada satu perantara (Traefik) yang meneruskan alamat asli pengunjung.
  if (web) app.set('trust proxy', 1);

  // Hanya layani halaman ini sendiri: cegah situs lain di browser membaca atau mengubah data.
  app.use((req, res, next) => {
    const host = req.headers.host ?? '';
    const lokal = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
    const asal = req.headers.origin;
    const dikenal = lokal || (web && host === web.domain);
    if (!dikenal || (asal && asal !== `http://${host}` && asal !== `https://${host}`)) return res.status(403).json({ pesan: 'Akses ditolak.' });
    next();
  });
  if (web) {
    app.use((req, res, next) => {
      res.set({ 'X-Robots-Tag': 'noindex', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
      next();
    });
    app.post('/api/masuk', express.json({ limit: '2kb' }), web.gerbang.masuk);
    app.use(web.gerbang.jaga);
  }
  app.use(express.static(folderPublik));
  app.use(express.json({ limit: '15mb' }));

  // Status Excel dan pembacaan berkas tidak memakai data bersama.
  if (neon) app.use('/api', (req, res, next) => {
    if (/^\/(excel|impor\/(baca|kemajuan))(\/|$)/.test(req.path) && !(req.method === 'GET' && neon.status().pesan)) return next();
    if (req.method === 'GET') return neon.baca(() => { res.set('X-Versi', neon.versi()); next(); }).catch(next);
    // Catatan baru dan pratinjau tidak menimpa apa pun, jadi boleh dari halaman yang belum menampilkan data terbaru.
    const baru = req.method === 'POST' && /^\/(transaksi|dompet|kategori|cicilan|impor\/pratinjau)$/.test(req.path);
    // Jawaban ditahan sampai perubahannya diterima Neon.
    const kirim = res.json.bind(res);
    neon.ubah(() => new Promise((selesai) => {
      res.json = (isi) => { selesai(isi); return res; };
      next();
    }), baru ? undefined : req.get('X-Versi') ?? '').then((isi) => { if (!baru) res.set('X-Versi', neon.versi()); kirim(isi); }, (e) => { res.json = kirim; next(e); });
  });

  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET' && !/^\/(excel|impor\/(baca|pratinjau))(\/|$)/.test(req.path)) salinan?.harian();
    next();
  });

  const ada = (tabel, id) => db.prepare(`SELECT * FROM ${tabel} WHERE id = ?`).get(id);
  const idDari = (req, tabel) => {
    const id = Number(req.params.id);
    pastikan(Number.isInteger(id) && ada(tabel, id), 'Data tidak ditemukan. Muat ulang halaman.', 404);
    return id;
  };

  const statusExcel = () => ({ ...excel.status, web: !!web, cadangan: cadangan?.status() ?? null, neon: neon?.status() ?? null });
  app.get('/api/awal', (req, res) => {
    const lengkap = kelengkapan(db);
    res.json({ dompet: daftarDompet(db).map((d) => ({ ...d, ...lengkap.get(d.id) })), kategori: daftarKategori(db), cicilan: daftarCicilan(db), excel: statusExcel() });
  });

  app.get('/api/transaksi', (req, res) => {
    const bulan = String(req.query.bulan ?? '');
    if (bulan === 'semua') return res.json({ semua: daftarTransaksi(db) });
    pastikan(/^\d{4}-\d{2}$/.test(bulan), 'Bulan tidak valid.');
    const [t, b] = bulan.split('-').map(Number);
    const lalu = b === 1 ? `${t - 1}-12` : `${t}-${String(b - 1).padStart(2, '0')}`;
    const sebelumnya = db.prepare(`
      SELECT COALESCE(SUM(CASE WHEN t.tipe='masuk' THEN jumlah END), 0) AS masuk,
             COALESCE(SUM(CASE WHEN t.tipe='keluar' THEN jumlah END), 0) AS keluar
      FROM transaksi t JOIN kategori k ON k.id = t.kategori_id WHERE substr(tanggal, 1, 7) = ? AND NOT ${PINJAMAN}`).get(lalu);
    res.json({ transaksi: daftarTransaksi(db, { bulan }), sebelumnya });
  });

  function bacaTransaksi(b = {}) {
    const { tanggal, tipe, jumlah } = b;
    pastikan(['masuk', 'keluar', 'transfer'].includes(tipe), 'Pilih jenis transaksi.');
    pastikan(Number.isSafeInteger(jumlah) && jumlah > 0 && jumlah <= BATAS, 'Isi jumlah lebih dari 0.');
    const d = new Date(`${tanggal}T00:00:00Z`);
    pastikan(/^\d{4}-\d{2}-\d{2}$/.test(tanggal) && !Number.isNaN(+d) && d.toISOString().startsWith(tanggal) && tanggal >= '1970', 'Tanggal tidak valid.');
    const dompet = Number(b.dompet_id);
    pastikan(ada('dompet', dompet), 'Pilih dompet.');
    let ke = null;
    let kategori = null;
    if (tipe === 'transfer') {
      ke = Number(b.ke_dompet_id);
      pastikan(ada('dompet', ke), 'Pilih dompet tujuan.');
      pastikan(ke !== dompet, 'Dompet asal dan tujuan harus berbeda.');
    } else {
      kategori = Number(b.kategori_id);
      pastikan(ada('kategori', kategori)?.tipe === tipe, 'Pilih kategori.');
    }
    return [tanggal, tipe, jumlah, dompet, ke, kategori, teks(b.catatan, 200)];
  }

  function bacaDompet(b = {}) {
    const nama = teks(b.nama, 40);
    pastikan(nama, 'Isi nama dompet.');
    pastikan(['Tunai', 'Bank', 'E-wallet', 'Tabungan'].includes(b.jenis), 'Pilih jenis dompet.');
    pastikan(WARNA.includes(b.warna), 'Pilih warna.');
    pastikan(Number.isSafeInteger(b.saldo_awal) && Math.abs(b.saldo_awal) <= BATAS, 'Saldo awal tidak valid.');
    return [nama, b.jenis, b.warna, b.saldo_awal];
  }

  function bacaKategori(b = {}) {
    const nama = teks(b.nama, 40);
    pastikan(nama, 'Isi nama kategori.');
    pastikan(['masuk', 'keluar'].includes(b.tipe), 'Pilih jenis kategori.');
    pastikan(WARNA.includes(b.warna), 'Pilih warna.');
    pastikan(/^[a-z0-9-]{1,40}$/.test(b.ikon), 'Pilih ikon.');
    return [nama, b.tipe, b.warna, b.ikon, typeof b.pinjaman === 'boolean' ? Number(b.pinjaman) : null];
  }

  function bacaCicilan(b = {}) {
    const nama = teks(b.nama, 40);
    pastikan(nama, 'Isi nama cicilan.');
    pastikan(Number.isSafeInteger(b.jumlah) && b.jumlah > 0 && b.jumlah <= BATAS, 'Isi jumlah lebih dari 0.');
    pastikan(Number.isInteger(b.tanggal) && b.tanggal >= 1 && b.tanggal <= 31 && /^(19|20)\d{2}-(0[1-9]|1[0-2])$/.test(b.mulai), 'Tanggal jatuh tempo tidak valid.');
    pastikan(!b.akhir || tanggalSah(b.akhir), 'Tanggal cicilan terakhir tidak valid.');
    return [nama, b.jumlah, b.tanggal, b.mulai, b.akhir || null];
  }

  function sumberDaya(tabel, kolom, baca, periksaUbah = () => {}) {
    const url = `/api/${tabel}`;
    app.post(url, (req, res) => {
      const nilai = baca(req.body);
      const h = db.prepare(`INSERT INTO ${tabel} (${kolom.join(',')}) VALUES (${kolom.map(() => '?').join(',')})`).run(...nilai);
      excel.minta();
      res.status(201).json({ id: Number(h.lastInsertRowid) });
    });
    app.put(`${url}/:id`, (req, res) => {
      const id = idDari(req, tabel);
      const nilai = baca(req.body);
      periksaUbah(id, req.body);
      db.prepare(`UPDATE ${tabel} SET ${kolom.map((k) => `${k}=?`).join(',')} WHERE id=?`).run(...nilai, id);
      excel.minta();
      res.json({ id });
    });
    app.delete(`${url}/:id`, (req, res) => {
      const id = idDari(req, tabel);
      db.prepare(`DELETE FROM ${tabel} WHERE id=?`).run(id);
      excel.minta();
      res.json({ id });
    });
  }
  sumberDaya('transaksi', ['tanggal', 'tipe', 'jumlah', 'dompet_id', 'ke_dompet_id', 'kategori_id', 'catatan'], bacaTransaksi);
  sumberDaya('dompet', ['nama', 'jenis', 'warna', 'saldo_awal'], bacaDompet);
  sumberDaya('kategori', ['nama', 'tipe', 'warna', 'ikon', 'pinjaman'], bacaKategori, (id, b) => {
    pastikan(ada('kategori', id).tipe === b.tipe, 'Jenis kategori tidak bisa diubah. Buat kategori baru.');
  });

  sumberDaya('cicilan', ['nama', 'jumlah', 'tanggal', 'mulai', 'akhir'], bacaCicilan);

  /** Batas pengeluaran per bulan: [[id kategori, jumlah atau null]]. */
  app.put('/api/anggaran', (req, res) => {
    const isi = req.body?.anggaran;
    pastikan(Array.isArray(isi) && isi.every((x) => Array.isArray(x) && Number.isInteger(x[0]) && ada('kategori', x[0])?.tipe === 'keluar' && (x[1] === null || (Number.isSafeInteger(x[1]) && x[1] > 0 && x[1] <= BATAS))), 'Anggaran tidak valid.');
    const ubah = db.prepare('UPDATE kategori SET anggaran = ? WHERE id = ?');
    for (const [id, n] of isi) ubah.run(n, id);
    res.json({ ok: true });
  });

  /* Pemulihan dari cadangan */
  const denganSalinan = () => { pastikan(salinan, 'Cadangan tidak tersedia.', 404); return salinan; };
  app.get('/api/pulih', async (req, res) => { res.json(await denganSalinan().daftar()); });
  app.get('/api/pulih/periksa', async (req, res) => { res.json(await denganSalinan().periksa(req.query.id)); });
  app.post('/api/pulih', async (req, res) => {
    await denganSalinan().pulihkan(req.body?.id);
    excel.minta();
    res.json({ ok: true });
  });

  // Dompet yang kartunya tampil di Ringkasan; saldo dan Excel tidak terpengaruh.
  app.put('/api/dompet-tampil', (req, res) => {
    const id = req.body?.id;
    pastikan(Array.isArray(id) && id.every(Number.isInteger), 'Pilihan dompet tidak valid.');
    db.prepare('UPDATE dompet SET tampil = id IN (SELECT value FROM json_each(?))').run(JSON.stringify(id));
    res.json({ id });
  });

  /* Impor e-statement */
  const impor = buatImpor(db);
  // Kode di disk lebih baru daripada yang sedang berjalan: halaman dan server bisa tidak cocok.
  const mulai = Date.now();
  const usang = () => fs.readdirSync(import.meta.dirname).some((f) => fs.statSync(path.join(import.meta.dirname, f)).mtimeMs > mulai);
  const kemajuan = new Map();
  app.get('/api/impor', (req, res) => {
    res.json({ usang: usang(), menunggu: impor.menunggu(), riwayat: impor.riwayat(), terakhir: impor.terakhir(), tanpaDompet: impor.tanpaDompet(), penyedia: PENYEDIA.map(({ id, nama }) => ({ id, nama })) });
  });
  app.get('/api/impor/kemajuan/:id', (req, res) => { res.json({ maju: kemajuan.get(req.params.id) ?? 0 }); });
  app.post('/api/impor/baca', express.raw({ type: 'application/octet-stream', limit: '30mb' }), async (req, res) => {
    pastikan(Buffer.isBuffer(req.body) && req.body.length, 'Berkas kosong.');
    const kepala = (n) => { try { return decodeURIComponent(req.headers[n] ?? ''); } catch { return ''; } };
    const id = kepala('x-id').slice(0, 60);
    try {
      const nama = kepala('x-nama').slice(0, 200);
      const sandi = kepala('x-sandi').slice(0, 200);
      const tersimpan = JSON.parse(impor.setelan('sandi_pdf') || '[]');
      // Kata sandi yang pernah berhasil dicoba lagi, jadi cukup diisi sekali.
      let hasil;
      for (const s of sandi ? [sandi] : ['', ...tersimpan]) {
        try { hasil = await bacaStatement(req.body, nama, s, (p) => { if (id) kemajuan.set(id, p); }); } catch (e) { if (e.kode !== 'sandi') throw e; }
        if (hasil) break;
      }
      if (!hasil) throw new GagalBaca(sandi ? 'Kata sandi PDF salah.' : 'PDF ini dikunci. Isi kata sandinya sekali saja, berikutnya dibuka otomatis.', 'sandi');
      if (sandi && !tersimpan.includes(sandi)) impor.simpanSetelan('sandi_pdf', JSON.stringify([sandi, ...tersimpan].slice(0, 10)));
      res.json(hasil);
    } catch (e) {
      if (!(e instanceof GagalBaca)) throw e;
      res.status(422).json({ pesan: e.message, kode: e.kode });
    } finally { kemajuan.delete(id); }
  });

  const tanggalSah = (t) => /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`));
  function bacaPilihan(p, arah) {
    if (p?.tipe === 'abaikan') return { tipe: 'abaikan' };
    if (p?.tipe === 'transfer') {
      if (PENYEDIA.some((x) => x.id === p.penyedia)) return { tipe: 'transfer', penyedia: p.penyedia };
      pastikan(ada('dompet', Number(p.dompet_id)), 'Pilih dompet lawannya.');
      return { tipe: 'transfer', dompet_id: Number(p.dompet_id) };
    }
    pastikan(p?.tipe === arah && ada('kategori', Number(p.kategori_id))?.tipe === arah, 'Pilih kategori.');
    return { tipe: arah, kategori_id: Number(p.kategori_id) };
  }
  const penyedia = (id) => (PENYEDIA.some((p) => p.id === id) ? id : null);
  function bacaImpor(b = {}) {
    pastikan(Array.isArray(b.berkas) && b.berkas.length && b.berkas.length <= 60, 'Pilih e-statement dulu.');
    const berkas = b.berkas.map((x) => {
      const dompet = x.dompet_id ? Number(x.dompet_id) : null;
      pastikan(dompet ? ada('dompet', dompet) : PENYEDIA.some((p) => p.id === x.penyedia), `Pilih akun untuk ${teks(x.nama, 200) || 'berkas ini'}.`);
      pastikan(Array.isArray(x.baris) && x.baris.length <= 20000 && tanggalSah(x.periode?.awal) && tanggalSah(x.periode?.akhir), 'Isi berkas tidak valid.');
      const saldo = x.saldo_akhir ?? null;
      pastikan(saldo === null || (Number.isSafeInteger(saldo) && Math.abs(saldo) <= BATAS), 'Saldo di berkas tidak valid.');
      const baris = x.baris.map((r) => {
        pastikan(tanggalSah(r?.tanggal) && ['masuk', 'keluar'].includes(r.arah) && Number.isSafeInteger(r.jumlah) && r.jumlah > 0 && r.jumlah <= BATAS, 'Isi berkas tidak valid.');
        return { tanggal: r.tanggal, jam: /^\d{2}:\d{2}$/.test(r.jam) ? r.jam : null, arah: r.arah, jumlah: r.jumlah, ket: teks(r.ket, 300), akun: penyedia(r.akun), ref: teks(r.ref, 60) || null, lewat: ['coins', 'later'].includes(r.lewat) ? r.lewat : null, ragu: r.ragu === true };
      });
      const saldoLain = Object.fromEntries(Object.entries(x.saldo_lain ?? {}).filter(([k, v]) => penyedia(k) && Number.isSafeInteger(v) && Math.abs(v) <= BATAS));
      const pemilik = { nama: teks(x.pemilik?.nama, 100), nomor: Object.fromEntries(Object.entries(x.pemilik?.nomor ?? {}).filter(([n, p]) => /^\d{8,20}$/.test(n) && penyedia(p)).slice(0, 40)) };
      return { nama: teks(x.nama, 200), dompet_id: dompet, penyedia: x.penyedia, periode: { awal: x.periode.awal, akhir: x.periode.akhir }, saldo_akhir: saldo, saldo_lain: saldoLain, lengkap: x.lengkap === true, pemilik, baris };
    });
    const pilihan = {};
    for (const [kunci, p] of Object.entries(b.pilihan ?? {})) {
      const [i, n] = kunci.split(':').map(Number);
      const r = berkas[i]?.baris[n];
      if (!r) continue;
      pilihan[kunci] = bacaPilihan(p, r.arah);
      pastikan(pilihan[kunci].dompet_id === undefined || pilihan[kunci].dompet_id !== berkas[i].dompet_id, 'Dompet asal dan tujuan harus berbeda.');
    }
    return [berkas, pilihan];
  }
  app.post('/api/impor/pratinjau', (req, res) => res.json(impor.pratinjau(...bacaImpor(req.body))));
  app.post('/api/impor', (req, res) => {
    const isi = bacaImpor(req.body);
    salinan?.buat('sebelum impor');
    const hasil = impor.simpan(...isi);
    excel.minta();
    res.status(201).json(hasil);
  });
  app.post('/api/impor/batal', (req, res) => {
    salinan?.buat('sebelum batal');
    impor.batalkan(req.body?.waktu);
    excel.minta();
    res.json({ ok: true });
  });
  app.post('/api/impor/menunggu/:id', (req, res) => {
    const id = idDari(req, 'mutasi');
    const m = ada('mutasi', id);
    const pilih = bacaPilihan(req.body, m.arah);
    pastikan(pilih.tipe !== 'abaikan' && pilih.dompet_id !== m.dompet_id, 'Dompet asal dan tujuan harus berbeda.');
    pastikan(impor.selesaikan(id, pilih), 'Mutasi ini sudah tidak menunggu. Muat ulang halaman.', 409);
    excel.minta();
    res.json({ ok: true });
  });

  app.get('/api/excel', (req, res) => res.json(statusExcel()));
  app.get('/api/excel/unduh', (req, res) => {
    pastikan(excel.status.terakhir, 'File Excel belum selesai ditulis. Coba lagi sebentar lagi.', 409);
    res.download(excel.status.file);
  });
  app.post('/api/excel/buka', (req, res) => {
    pastikan(!web, 'File hanya bisa diunduh di versi web.');
    bukaPath(req.body?.apa === 'folder' ? 'folder' : 'file');
    res.json({ ok: true });
  });

  app.use('/api', (req, res) => res.status(404).json({ pesan: 'Alamat tidak ditemukan.' }));
  app.use((e, req, res, next) => {
    if (e.pilihan) return res.status(400).json({ pesan: e.message });
    if (e instanceof GagalBatal || e instanceof GagalPulih) return res.status(409).json({ pesan: e.message });
    if (e instanceof Salah) return res.status(e.kode).json({ pesan: e.message });
    if (e instanceof GagalNeon) return res.status(e.kode).json({ pesan: e.message, basi: e.kode === 409 });
    if (/UNIQUE constraint/.test(e.message)) return res.status(409).json({ pesan: 'Nama itu sudah dipakai. Pilih nama lain.' });
    if (/FOREIGN KEY constraint/.test(e.message)) {
      return res.status(409).json({ pesan: 'Masih dipakai oleh transaksi. Pindahkan atau hapus transaksinya dulu.' });
    }
    if (e.status >= 400 && e.status < 500) return res.status(e.status).json({ pesan: 'Permintaan tidak valid.' });
    console.error(e);
    res.status(500).json({ pesan: 'Terjadi kesalahan di server. Lihat jendela terminal.' });
  });
  return app;
}
