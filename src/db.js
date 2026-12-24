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
  return db;
}

export const daftarDompet = (db) => db.prepare(`
  SELECT d.*,
    COALESCE((SELECT SUM(jumlah) FROM transaksi WHERE tipe='masuk' AND dompet_id=d.id), 0) AS masuk,
    COALESCE((SELECT SUM(jumlah) FROM transaksi WHERE tipe='keluar' AND dompet_id=d.id), 0) AS keluar,
    COALESCE((SELECT SUM(jumlah) FROM transaksi WHERE tipe='transfer' AND ke_dompet_id=d.id), 0) AS transfer_masuk,
    COALESCE((SELECT SUM(jumlah) FROM transaksi WHERE tipe='transfer' AND dompet_id=d.id), 0) AS transfer_keluar
  FROM dompet d ORDER BY d.id`).all()
  .map((d) => ({ ...d, saldo: d.saldo_awal + d.masuk - d.keluar + d.transfer_masuk - d.transfer_keluar }));

export const daftarKategori = (db) => db.prepare('SELECT * FROM kategori ORDER BY tipe, id').all();

export const daftarTransaksi = (db, { bulan, naik = false } = {}) => db.prepare(`
  SELECT t.*, k.nama AS kategori, k.warna, k.ikon, d.nama AS dompet, kd.nama AS ke_dompet
  FROM transaksi t
  JOIN dompet d ON d.id = t.dompet_id
  LEFT JOIN dompet kd ON kd.id = t.ke_dompet_id
  LEFT JOIN kategori k ON k.id = t.kategori_id
  WHERE ? = '' OR substr(t.tanggal, 1, 7) = ?
  ORDER BY t.tanggal ${naik ? 'ASC' : 'DESC'}, t.id ${naik ? 'ASC' : 'DESC'}`).all(bulan ?? '', bulan ?? '');
