// Salinan database di folder cadangan, dan pemulihannya. Riwayat di GitHub ikut ditawarkan bila ada.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { bukaDb } from './db.js';
import { TABEL, syarat } from './neon.js';

const JENIS = ['harian', 'sebelum impor', 'sebelum batal', 'sebelum pulih', 'sebelum neon'];
const POLA = new RegExp(`^(${JENIS.join('|')}) (\\d{4})-(\\d{2})-(\\d{2}) (\\d{2})\\.(\\d{2})\\.(\\d{2})\\.(\\d{3})\\.db$`);
const SIMPAN = 10;

export class GagalPulih extends Error {}

export function buatSalinan(db, folder, github = () => null) {
  const berkas = () => (fs.existsSync(folder) ? fs.readdirSync(folder) : []).map((nama) => [nama, POLA.exec(nama)]).filter(([, m]) => m)
    .map(([nama, [, jenis, t, b, h, j, m, d, md]]) => ({ nama, jenis, waktu: new Date(+t, b - 1, +h, +j, +m, +d, +md) }));

  /** Disimpan sepuluh yang terakhir untuk setiap jenis. */
  function buat(jenis) {
    fs.mkdirSync(folder, { recursive: true });
    const w = new Date();
    const dua = (n) => String(n).padStart(2, '0');
    const nama = `${jenis} ${w.getFullYear()}-${dua(w.getMonth() + 1)}-${dua(w.getDate())} ${dua(w.getHours())}.${dua(w.getMinutes())}.${dua(w.getSeconds())}.${String(w.getMilliseconds()).padStart(3, '0')}.db`;
    db.prepare('VACUUM INTO ?').run(path.join(folder, nama));
    for (const x of berkas().filter((y) => y.jenis === jenis).sort((a, b) => a.waktu - b.waktu).slice(0, -SIMPAN)) fs.rmSync(path.join(folder, x.nama));
  }

  /** Buka salinan sebagai database sementara dengan skema terbaru, tanpa menyentuh berkas aslinya. */
  async function dengan(id, kerja) {
    const [asal, isi] = [String(id).slice(0, 2), String(id).slice(2)];
    const sementara = fs.mkdtempSync(path.join(os.tmpdir(), 'keuangan-pulih-'));
    const file = path.join(sementara, 'salinan.db');
    try {
      if (asal === 'k:' && berkas().some((x) => x.nama === isi)) fs.copyFileSync(path.join(folder, isi), file);
      else if (asal === 'g:' && /^[0-9a-f]{40}$/.test(isi) && github()) {
        const unduhan = await github().versi(isi);
        if (!unduhan) throw new GagalPulih('Cadangan itu tidak ditemukan di GitHub.');
        fs.writeFileSync(file, unduhan);
      } else throw new GagalPulih('Cadangan itu tidak ditemukan. Muat ulang halaman.');
      let salinan;
      try {
        const cek = new DatabaseSync(file);
        try {
          if (cek.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('rusak');
          cek.prepare('SELECT COUNT(*) FROM transaksi').get();
        } finally { cek.close(); }
        salinan = bukaDb(file);
      } catch { throw new GagalPulih('Cadangan itu rusak dan tidak bisa dibuka. Pilih yang lain.'); }
      try { return kerja(salinan); } finally { salinan.close(); }
    } finally { fs.rmSync(sementara, { recursive: true, force: true }); }
  }

  const ringkasan = (d) => d.prepare(`SELECT (SELECT COUNT(*) FROM transaksi) AS transaksi, (SELECT MAX(tanggal) FROM transaksi) AS terakhir,
    (SELECT COUNT(*) FROM mutasi) AS mutasi, (SELECT COUNT(*) FROM dompet) AS dompet`).get();

  return {
    buat,
    /** Sekali sehari, sebelum perubahan pertama. Gagal menyalin tidak boleh menghalangi pencatatan. */
    harian() {
      try {
        const kini = new Date().toDateString();
        if (!berkas().some((x) => x.jenis === 'harian' && x.waktu.toDateString() === kini)) buat('harian');
      } catch (e) { console.error('Gagal membuat salinan harian:', e.message); }
    },
    async daftar() {
      const lokal = berkas().map((x) => ({ id: `k:${x.nama}`, jenis: x.jenis, waktu: x.waktu.toISOString() }));
      let pesan = null;
      const jauh = await github()?.riwayat().catch((e) => { pesan = e.message; }) ?? [];
      return { pesan, daftar: [...lokal, ...jauh.map((x) => ({ id: `g:${x.sha}`, jenis: 'github', waktu: x.waktu }))].sort((a, b) => Date.parse(b.waktu) - Date.parse(a.waktu)) };
    },
    periksa: (id) => dengan(id, (s) => ({ cadangan: ringkasan(s), sekarang: ringkasan(db) })),
    /** Ganti isi database dengan isi salinan. Kata sandi PDF di perangkat ini tetap. */
    pulihkan: (id) => dengan(id, (s) => {
      buat('sebelum pulih');
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const t of [...TABEL].reverse()) db.exec(`DELETE FROM ${t} ${syarat(t)}`);
        for (const t of TABEL) {
          const kolom = db.prepare(`PRAGMA table_info(${t})`).all().map((k) => k.name);
          const tambah = db.prepare(`INSERT INTO ${t} (${kolom.join(',')}) VALUES (${kolom.map(() => '?').join(',')})`);
          for (const b of s.prepare(`SELECT * FROM ${t} ${syarat(t)}`).all()) tambah.run(...kolom.map((k) => b[k]));
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }),
  };
}
