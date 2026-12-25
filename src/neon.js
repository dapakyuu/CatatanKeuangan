// Neon (Postgres online) menyimpan data utama. SQLite di sini adalah salinan kerjanya: disegarkan sebelum dibaca,
// dan setiap perubahan baru dianggap tersimpan setelah Neon menerimanya.
import pg from 'pg';

// Urutan menambah baris; menghapusnya dari belakang.
const KUNCI = { dompet: 'id', kategori: 'id', transaksi: 'id', impor: 'id', mutasi: 'id', setelan: 'kunci', cicilan: 'id' };
export const TABEL = Object.keys(KUNCI);
// Kata sandi PDF tetap di perangkat masing-masing.
export const syarat = (t) => (t === 'setelan' ? "WHERE kunci <> 'sandi_pdf'" : '');
const SEGAR = 1000;
const JEDA_GAGAL = 30000; // setelah gagal, halaman langsung memakai salinan terakhir selama ini
const BASI = 'Data baru saja diubah dari perangkat lain. Periksa data terbarunya, lalu coba lagi.';

export const buatKolam = (alamat) => {
  const kolam = new pg.Pool({ connectionString: alamat, max: 2, connectionTimeoutMillis: 10000, query_timeout: 15000, idleTimeoutMillis: 60000 });
  // Neon memutus sambungan saat tidur; permintaan berikutnya menyambung lagi.
  kolam.on('error', () => {});
  return kolam;
};

export class GagalNeon extends Error {
  constructor(pesan, kode = 503) { super(pesan); this.kode = kode; }
}
const jelaskan = (e) => {
  if (e instanceof GagalNeon) return e;
  console.error('Neon:', e.code ?? '', e.message);
  if (e.code === 'ERR_SQLITE_ERROR') return new GagalNeon('Isi Neon tidak cocok dengan versi aplikasi ini. Perbarui aplikasinya.');
  return new GagalNeon({ '28P01': 'Kata sandi di DATABASE_URL salah.', '3D000': 'Nama database di DATABASE_URL salah.' }[e.code] ?? 'Database Neon tidak bisa dihubungi. Periksa koneksi internet, lalu coba lagi.');
};

/**
 * bolehIsi: Neon yang masih kosong diisi dari database ini.
 * sebelumGanti: dipanggil sebelum isi database ini diganti dengan isi Neon untuk pertama kali sejak aplikasi dibuka.
 */
export function buatNeon(db, kolam, { bolehIsi = false, sebelumGanti = () => {}, berubah = () => {} } = {}) {
  const kolom = Object.fromEntries(TABEL.map((t) => [t, db.prepare(`PRAGMA table_info(${t})`).all()]));
  const nama = (t) => kolom[t].map((k) => k.name);
  let versi = null; // versi Neon yang isinya sama dengan database ini
  let siap = false;
  let diperiksa = 0;
  let gagal = -Infinity;
  let disalin = false;
  let pesan = null;

  const rapikan = (t, baris) => new Map(baris.map((b) => [b[KUNCI[t]], JSON.stringify(nama(t).map((k) => b[k] ?? null))]));
  const foto = () => Object.fromEntries(TABEL.map((t) => [t, rapikan(t, db.prepare(`SELECT * FROM ${t} ${syarat(t)}`).all())]));
  const beda = (lama, baru) => TABEL.map((t) => ({
    t,
    hapus: [...lama[t].keys()].filter((k) => !baru[t].has(k)),
    simpan: [...baru[t]].filter(([k, isi]) => lama[t].get(k) !== isi).map(([, isi]) => Object.fromEntries(JSON.parse(isi).map((v, i) => [nama(t)[i], v]))),
  })).filter((x) => x.hapus.length || x.simpan.length);

  /** Ganti isi database ini dengan isi foto. */
  function pasang(isi) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const t of [...TABEL].reverse()) db.exec(`DELETE FROM ${t} ${syarat(t)}`);
      for (const t of TABEL) {
        const tambah = db.prepare(`INSERT INTO ${t} (${nama(t).join(',')}) VALUES (${nama(t).map(() => '?').join(',')})`);
        for (const baris of isi[t].values()) tambah.run(...JSON.parse(baris));
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  async function pakai(kerja) {
    const c = await kolam.connect();
    let rusak;
    try { return await kerja(c); } catch (e) { rusak = e; throw e; } finally { c.release(rusak instanceof GagalNeon ? undefined : rusak); }
  }

  async function siapkan(c) {
    // Tanpa foreign key di Neon: aturan itu sudah dijaga SQLite sebelum data dikirim.
    for (const t of TABEL) {
      const isi = kolom[t].map((k) => `${k.name} ${k.type === 'INTEGER' ? 'BIGINT' : 'TEXT'}${k.dflt_value === null ? '' : ` DEFAULT ${k.dflt_value}`}`);
      await c.query(`CREATE TABLE IF NOT EXISTS ${t} (${isi.join(', ')}, PRIMARY KEY (${KUNCI[t]}))`);
      await c.query(`ALTER TABLE ${t} ${isi.map((k) => `ADD COLUMN IF NOT EXISTS ${k}`).join(', ')}`);
    }
    await c.query('CREATE TABLE IF NOT EXISTS keadaan (satu INTEGER PRIMARY KEY, versi BIGINT NOT NULL)');
    await c.query('INSERT INTO keadaan VALUES (1, 0) ON CONFLICT DO NOTHING');
    siap = true;
  }

  /** Kirim perbedaan dalam satu transaksi. Ditolak bila perangkat lain sudah menulis lebih dulu. */
  async function kirim(c, dari, perubahan) {
    await c.query('BEGIN');
    try {
      const { rows } = await c.query('UPDATE keadaan SET versi = versi + 1 WHERE satu = 1 AND versi = $1 RETURNING versi', [dari]);
      if (!rows.length) throw new GagalNeon(BASI, 409);
      for (const { t, hapus, simpan } of perubahan) {
        const k = KUNCI[t];
        if (hapus.length) await c.query(`DELETE FROM ${t} WHERE ${k} IN (SELECT ${k} FROM json_populate_recordset(NULL::${t}, $1::json))`, [JSON.stringify(hapus.map((id) => ({ [k]: id })))]);
        if (simpan.length) {
          await c.query(`INSERT INTO ${t} (${nama(t).join(',')}) SELECT ${nama(t).join(',')} FROM json_populate_recordset(NULL::${t}, $1::json)
            ON CONFLICT (${k}) DO UPDATE SET ${nama(t).filter((n) => n !== k).map((n) => `${n} = excluded.${n}`).join(', ')}`, [JSON.stringify(simpan)]);
        }
      }
      await c.query('COMMIT');
      return Number(rows[0].versi);
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    }
  }

  async function ambil(c) {
    // Satu perintah, jadi semua tabel berasal dari saat yang sama.
    const { rows: [r] } = await c.query(`SELECT (SELECT versi FROM keadaan) AS versi_data, ${TABEL.map((t) => `(SELECT COALESCE(json_agg(x), '[]') FROM ${t} x) AS ${t}`).join(', ')}`);
    const isi = Object.fromEntries(TABEL.map((t) => [t, rapikan(t, r[t])]));
    if (beda(foto(), isi).length) {
      if (!disalin) sebelumGanti();
      pasang(isi);
      berubah();
    }
    disalin = true;
    versi = Number(r.versi_data);
  }

  async function segarkan() {
    try {
      await pakai(async (c) => {
        if (!siap) await siapkan(c);
        const kini = Number((await c.query('SELECT versi FROM keadaan')).rows[0].versi);
        if (kini === 0) {
          if (!bolehIsi) throw new GagalNeon('Neon masih kosong. Jalankan dulu versi VPS supaya datanya terisi dari sana.');
          versi = await kirim(c, 0, beda(Object.fromEntries(TABEL.map((t) => [t, new Map()])), foto()));
          disalin = true;
        } else if (kini !== versi) await ambil(c);
      });
      diperiksa = Date.now();
      gagal = -Infinity;
      pesan = null;
    } catch (e) {
      const g = jelaskan(e);
      gagal = Date.now();
      pesan = g.message;
      throw g;
    }
  }

  // Satu per satu, supaya tidak ada yang membaca perubahan yang belum diterima Neon.
  let antrean = Promise.resolve();
  const giliran = (kerja) => {
    const hasil = antrean.then(kerja);
    antrean = hasil.catch(() => {});
    return hasil;
  };

  return {
    versi: () => String(versi ?? ''),
    status: () => ({ keadaan: pesan ? 'putus' : 'aman', pesan }),
    segarkan: () => giliran(segarkan),
    /** Bila Neon tidak bisa dihubungi, salinan terakhir tetap bisa dibaca. */
    baca: (kerja) => giliran(async () => {
      if (Date.now() - diperiksa > SEGAR && Date.now() - gagal > JEDA_GAGAL) await segarkan().catch(() => {});
      return kerja();
    }),
    /**
     * kerja mengubah database ini; hasilnya dikembalikan setelah Neon menerimanya. Bila tidak, perubahannya dibatalkan.
     * dilihat = versi data di halaman yang mengirim. Bila sudah lama, ditolak: id di sana bisa milik catatan lain sekarang.
     */
    ubah: (kerja, dilihat) => giliran(async () => {
      await segarkan();
      if (dilihat !== undefined && dilihat !== String(versi)) throw new GagalNeon(BASI, 409);
      const lama = foto();
      const hasil = await kerja();
      const perubahan = beda(lama, foto());
      if (!perubahan.length) return hasil;
      try {
        versi = await pakai((c) => kirim(c, versi, perubahan));
      } catch (e) {
        // Jawaban Neon bisa hilang di jalan, jadi isi yang sebenarnya diambil lagi pada permintaan berikutnya.
        pasang(lama);
        versi = null;
        diperiksa = 0;
        berubah();
        const g = jelaskan(e);
        if (g.kode === 503) pesan = g.message;
        throw g;
      }
      return hasil;
    }),
  };
}
