import { DatabaseSync } from 'node:sqlite';

const SKEMA = `
CREATE TABLE IF NOT EXISTS dompet (
  id INTEGER PRIMARY KEY,
  nama TEXT NOT NULL COLLATE NOCASE UNIQUE,
  jenis TEXT NOT NULL,
  warna TEXT NOT NULL,
  saldo_awal INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS kategori (
  id INTEGER PRIMARY KEY,
  nama TEXT NOT NULL COLLATE NOCASE,
  tipe TEXT NOT NULL CHECK (tipe IN ('masuk','keluar')),
  warna TEXT NOT NULL,
  ikon TEXT NOT NULL,
  UNIQUE (nama, tipe)
) STRICT;
CREATE TABLE IF NOT EXISTS transaksi (
  id INTEGER PRIMARY KEY,
  tanggal TEXT NOT NULL,
  tipe TEXT NOT NULL CHECK (tipe IN ('masuk','keluar','transfer')),
  jumlah INTEGER NOT NULL CHECK (jumlah > 0),
  dompet_id INTEGER NOT NULL REFERENCES dompet(id),
  ke_dompet_id INTEGER REFERENCES dompet(id),
  kategori_id INTEGER REFERENCES kategori(id),
  catatan TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX IF NOT EXISTS idx_transaksi_tanggal ON transaksi(tanggal);
`;

// Baris e-statement yang sudah diimpor. Satu transfer bisa punya dua mutasi, satu dari tiap akun.
// menunggu = pindah dana antar akun sendiri yang akun lawannya belum diketahui, jadi belum menjadi transaksi.
// dikunci = jenisnya ditentukan pengguna, jangan dipasangkan otomatis lagi.
const SKEMA_IMPOR = `
CREATE TABLE impor (
  id INTEGER PRIMARY KEY,
  dompet_id INTEGER NOT NULL REFERENCES dompet(id) ON DELETE CASCADE,
  nama TEXT NOT NULL,
  waktu TEXT NOT NULL,
  awal TEXT NOT NULL,
  akhir TEXT NOT NULL,
  saldo_akhir INTEGER
) STRICT;
CREATE TABLE mutasi (
  id INTEGER PRIMARY KEY,
  impor_id INTEGER NOT NULL REFERENCES impor(id) ON DELETE CASCADE,
  dompet_id INTEGER NOT NULL REFERENCES dompet(id) ON DELETE CASCADE,
  tanggal TEXT NOT NULL,
  jam TEXT,
  arah TEXT NOT NULL CHECK (arah IN ('masuk','keluar')),
  jumlah INTEGER NOT NULL CHECK (jumlah > 0),
  ket TEXT NOT NULL,
  transaksi_id INTEGER REFERENCES transaksi(id) ON DELETE SET NULL,
  menunggu INTEGER NOT NULL DEFAULT 0,
  dikunci INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX idx_mutasi_cari ON mutasi(dompet_id, tanggal, jumlah);
CREATE INDEX idx_mutasi_transaksi ON mutasi(transaksi_id);
CREATE TABLE setelan (kunci TEXT PRIMARY KEY, nilai TEXT NOT NULL) STRICT;
`;

const KATEGORI_AWAL = [
  ['Makan & minum', 'keluar', 'oranye', 'utensils'],
  ['Transportasi', 'keluar', 'biru', 'car'],
  ['Belanja', 'keluar', 'magenta', 'shopping-bag'],
  ['Tempat tinggal', 'keluar', 'ungu', 'house'],
  ['Tagihan', 'keluar', 'merah', 'receipt'],
  ['Internet & pulsa', 'keluar', 'aqua', 'wifi'],
  ['Kesehatan', 'keluar', 'hijau', 'heart-pulse'],
  ['Pendidikan', 'keluar', 'biru', 'graduation-cap'],
  ['Hiburan', 'keluar', 'kuning', 'gamepad-2'],
  ['Langganan', 'keluar', 'aqua', 'laptop'],
  ['Keluarga', 'keluar', 'magenta', 'users'],
  ['Sosial & donasi', 'keluar', 'kuning', 'gift'],
  ['Kirim ke orang lain', 'keluar', 'hijau', 'wallet'],
  ['Lainnya', 'keluar', 'ungu', 'circle-ellipsis'],
  ['Gaji', 'masuk', 'hijau', 'briefcase'],
  ['Freelance', 'masuk', 'biru', 'laptop'],
  ['Hadiah', 'masuk', 'magenta', 'gift'],
  ['Investasi', 'masuk', 'aqua', 'trending-up'],
  ['Orang Tua', 'masuk', 'biru', 'users'],
  ['Keluarga', 'masuk', 'magenta', 'users'],
  ['Bunga & cashback', 'masuk', 'aqua', 'piggy-bank'],
  ['Terima dari orang lain', 'masuk', 'hijau', 'wallet'],
  ['Lainnya', 'masuk', 'ungu', 'circle-ellipsis'],
];

export function bukaDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  // user_version 0 = database baru; isi awal hanya sekali supaya data yang dihapus tidak muncul lagi.
  if (db.prepare('PRAGMA user_version').get().user_version === 0) {
    db.exec('BEGIN');
    db.exec(SKEMA);
    const k = db.prepare('INSERT INTO kategori (nama, tipe, warna, ikon) VALUES (?,?,?,?)');
    for (const baris of KATEGORI_AWAL) k.run(...baris);
    db.exec("INSERT INTO dompet (nama, jenis, warna, saldo_awal) VALUES ('Tunai', 'Tunai', 'hijau', 0)");
    db.exec('PRAGMA user_version = 1');
    db.exec('COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 1) {
    db.exec(`BEGIN; ${SKEMA_IMPOR} PRAGMA user_version = 2; COMMIT`);
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 2) {
    // ref = nomor transaksi penerbit; cakup = tanggal terakhir yang pasti lengkap di e-statement itu.
    db.exec('BEGIN; ALTER TABLE mutasi ADD COLUMN ref TEXT; ALTER TABLE impor ADD COLUMN cakup TEXT; PRAGMA user_version = 3; COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 3) {
    // tampil = kartunya muncul di Ringkasan.
    db.exec('BEGIN; ALTER TABLE dompet ADD COLUMN tampil INTEGER NOT NULL DEFAULT 1; PRAGMA user_version = 4; COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 4) {
    // pinjaman: 1 = uang pinjaman atau cicilan, NULL = menurut namanya. anggaran = batas per bulan.
    // cicilan: jatuh tempo setiap tanggal itu, dari bulan "mulai" yang belum dibayar sampai tanggal "akhir".
    db.exec(`BEGIN;
      ALTER TABLE kategori ADD COLUMN pinjaman INTEGER;
      ALTER TABLE kategori ADD COLUMN anggaran INTEGER;
      CREATE TABLE cicilan (id INTEGER PRIMARY KEY, nama TEXT NOT NULL, jumlah INTEGER NOT NULL CHECK (jumlah > 0), tanggal INTEGER NOT NULL, mulai TEXT NOT NULL, akhir TEXT) STRICT;
      PRAGMA user_version = 5; COMMIT`);
  }
  return db;
}

/** Uang pinjaman bukan penghasilan, dan cicilannya bukan belanja, jadi keduanya dihitung terpisah. */
export const PINJAMAN = "COALESCE(k.pinjaman, k.nama IN ('Pinjaman', 'Bayar pinjaman'))";

export const daftarDompet = (db) => db.prepare(`
  SELECT d.*,
    COALESCE((SELECT SUM(jumlah) FROM transaksi WHERE tipe='masuk' AND dompet_id=d.id), 0) AS masuk,
    COALESCE((SELECT SUM(jumlah) FROM transaksi WHERE tipe='keluar' AND dompet_id=d.id), 0) AS keluar,
    COALESCE((SELECT SUM(jumlah) FROM transaksi WHERE tipe='transfer' AND ke_dompet_id=d.id), 0) AS transfer_masuk,
    COALESCE((SELECT SUM(jumlah) FROM transaksi WHERE tipe='transfer' AND dompet_id=d.id), 0) AS transfer_keluar
  FROM dompet d ORDER BY d.id`).all()
  .map((d) => ({ ...d, saldo: d.saldo_awal + d.masuk - d.keluar + d.transfer_masuk - d.transfer_keluar }));

/**
 * sampai = tanggal terakhir yang tercakup e-statement dompet itu.
 * tertinggal = ada transfer sesudahnya yang hanya terlihat dari akun lain, jadi saldonya belum lengkap.
 */
export const kelengkapan = (db) => new Map(db.prepare(`
  WITH s AS (SELECT d.id, d.jenis, (SELECT MAX(COALESCE(i.cakup, i.akhir)) FROM impor i WHERE i.dompet_id = d.id) AS sampai FROM dompet d)
  SELECT s.id, s.sampai, s.jenis <> 'Tunai' AND EXISTS (
    SELECT 1 FROM transaksi t WHERE s.id IN (t.dompet_id, t.ke_dompet_id) AND t.tanggal > COALESCE(s.sampai, '')
      AND EXISTS (SELECT 1 FROM mutasi m WHERE m.transaksi_id = t.id)
      AND NOT EXISTS (SELECT 1 FROM mutasi m WHERE m.transaksi_id = t.id AND m.dompet_id = s.id)) AS tertinggal
  FROM s`).all().map(({ id, sampai, tertinggal }) => [id, { sampai, tertinggal: !!tertinggal }]));

export const daftarKategori = (db) => db.prepare(`SELECT k.*, ${PINJAMAN} AS pinjaman FROM kategori k ORDER BY k.tipe, k.id`).all();

const jatuhTempo = (bulan, tanggal) => {
  const [t, b] = bulan.split('-').map(Number);
  return `${bulan}-${String(Math.min(tanggal, new Date(Date.UTC(t, b, 0)).getUTCDate())).padStart(2, '0')}`;
};
const bulanDepan = (bulan) => {
  const [t, b] = bulan.split('-').map(Number);
  return new Date(Date.UTC(t, b, 1)).toISOString().slice(0, 7);
};

/** jatuh = jatuh tempo terdekat yang pembayarannya belum tercatat; null bila sudah selesai. */
export function daftarCicilan(db) {
  const bayar = db.prepare(`SELECT t.id, t.tanggal, t.jumlah, lower(t.catatan) AS catatan FROM transaksi t JOIN kategori k ON k.id = t.kategori_id
    WHERE t.tipe = 'keluar' AND ${PINJAMAN} = 1 ORDER BY t.tanggal, t.id`).all();
  const terpakai = new Set();
  return db.prepare('SELECT * FROM cicilan ORDER BY id').all().map((c) => {
    for (let bulan = c.mulai; ; bulan = bulanDepan(bulan)) {
      const jatuh = jatuhTempo(bulan, c.tanggal);
      if (c.akhir && jatuh > c.akhir) return { ...c, jatuh: null };
      // Dibayar = ada cicilan berjumlah sama atau menyebut namanya, dari 10 hari sebelum sampai 20 hari sesudah jatuh temponya.
      const telat = (x) => (Date.parse(x.tanggal) - Date.parse(jatuh)) / 864e5;
      const t = bayar.find((x) => !terpakai.has(x.id) && telat(x) >= -10 && telat(x) <= 20
        && (x.jumlah === c.jumlah || x.catatan.includes(c.nama.toLowerCase())));
      if (!t) return { ...c, jatuh, berikut: bulanDepan(bulan) };
      terpakai.add(t.id);
    }
  });
}

export const daftarTransaksi = (db, { bulan, naik = false } = {}) => db.prepare(`
  SELECT t.*, k.nama AS kategori, k.warna, k.ikon, ${PINJAMAN} AS pinjaman, d.nama AS dompet, kd.nama AS ke_dompet
  FROM transaksi t
  JOIN dompet d ON d.id = t.dompet_id
  LEFT JOIN dompet kd ON kd.id = t.ke_dompet_id
  LEFT JOIN kategori k ON k.id = t.kategori_id
  WHERE ? = '' OR substr(t.tanggal, 1, 7) = ?
  ORDER BY t.tanggal ${naik ? 'ASC' : 'DESC'}, t.id ${naik ? 'ASC' : 'DESC'}`).all(bulan ?? '', bulan ?? '');
