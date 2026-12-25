import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { bukaDb } from './src/db.js';
import { buatSinkronExcel } from './src/excel.js';
import { buatApp } from './src/app.js';
import { buatGerbang } from './src/gerbang.js';
import { buatKolam, buatNeon } from './src/neon.js';
import { buatCadangan, pakaiEkspor, pulihkan } from './src/cadangan.js';

const akar = import.meta.dirname;
if (fs.existsSync(path.join(akar, '.env'))) process.loadEnvFile(path.join(akar, '.env'));
const DATA = path.resolve(process.env.DATA_DIR ?? path.join(akar, 'data'));
const PORT = Number(process.env.PORT ?? 4777);
const FILE_EXCEL = path.join(DATA, 'Catatan Keuangan.xlsx');
const alamat = `http://localhost:${PORT}`;
// Versi web (VPS): wajib berkata sandi. Tanpa pengaturan ini aplikasi hanya melayani komputer ini.
const HOST = process.env.HOST || '127.0.0.1';
const SANDI = process.env.SANDI_MASUK || '';
const TUJUAN = process.env.CADANGAN_REPO && { repo: process.env.CADANGAN_REPO, token: process.env.CADANGAN_TOKEN };
if (HOST !== '127.0.0.1' && !SANDI) throw new Error('SANDI_MASUK wajib diisi bila aplikasi dibuka ke jaringan.');
if (SANDI && SANDI.length < 8) throw new Error('SANDI_MASUK minimal 8 karakter.');

function buka(target) {
  const perintah = { win32: 'explorer.exe', darwin: 'open' }[process.platform] ?? 'xdg-open';
  spawn(perintah, [target], { detached: true, stdio: 'ignore' }).on('error', (e) => console.error(e.message)).unref();
}
const bukaBrowser = () => process.argv.includes('--buka') && buka(alamat);

fs.mkdirSync(DATA, { recursive: true });
const FILE_DB = path.join(DATA, 'keuangan.db');
if (TUJUAN) {
  if (await pulihkan(TUJUAN, FILE_DB)) console.log('Database dipulihkan dari GitHub.');
  if (await pakaiEkspor(TUJUAN, FILE_DB, process.env.GANTI_DENGAN_EKSPOR)) console.log('Database diganti dengan hasil ekspor dari GitHub.');
}
const db = bukaDb(FILE_DB);
const excel = buatSinkronExcel(db, FILE_EXCEL);
// Tanpa DATABASE_URL, data hanya ada di database SQLite ini.
const neon = process.env.DATABASE_URL ? buatNeon(db, buatKolam(process.env.DATABASE_URL), {
  bolehIsi: !!SANDI, // data VPS yang dipakai untuk mengisi Neon pertama kali
  sebelumGanti: () => cadangkan('sebelum neon'),
  berubah: () => excel.minta(),
}) : null;
if (neon) {
  await neon.segarkan().then(() => console.log('Tersambung ke Neon.'), (e) => console.error(e.message));
  // Cadangan GitHub ikut memuat catatan dari komputer walau web ini tidak dibuka.
  if (TUJUAN) setInterval(() => neon.segarkan().catch(() => {}), 3600000).unref();
}
const cadangan = TUJUAN ? buatCadangan(db, excel, TUJUAN) : null;
/** Salinan database sebelum setiap impor, atau sebelum diganti isi Neon, untuk kembali bila hasilnya tidak sesuai. Disimpan sepuluh yang terakhir. */
function cadangkan(awalan = 'sebelum impor') {
  const folder = path.join(DATA, 'cadangan');
  fs.mkdirSync(folder, { recursive: true });
  const w = new Date();
  const dua = (n) => String(n).padStart(2, '0');
  const nama = `${awalan} ${w.getFullYear()}-${dua(w.getMonth() + 1)}-${dua(w.getDate())} ${dua(w.getHours())}.${dua(w.getMinutes())}.${dua(w.getSeconds())}.${String(w.getMilliseconds()).padStart(3, '0')}.db`;
  db.prepare('VACUUM INTO ?').run(path.join(folder, nama));
  const lama = fs.readdirSync(folder).filter((f) => f.startsWith(`${awalan} `) && /^ \d{4}-\d{2}-\d{2} [\d.]+\.db$/.test(f.slice(awalan.length))).sort().slice(0, -10);
  for (const f of lama) fs.rmSync(path.join(folder, f));
}
const app = buatApp({
  db,
  excel,
  bukaPath: (apa) => buka(apa === 'folder' ? DATA : FILE_EXCEL),
  folderPublik: path.join(akar, 'public'),
  cadangkan,
  web: SANDI ? { gerbang: buatGerbang(SANDI), domain: process.env.DOMAIN } : null,
  cadangan,
  neon,
});

const server = app.listen(PORT, HOST, (galat) => {
  if (galat) return;
  excel.minta();
  console.log(`Catatan Keuangan berjalan di ${alamat}`);
  console.log(`Data tersimpan di ${DATA}`);
  if (!SANDI) console.log('Biarkan jendela ini terbuka selama aplikasi dipakai. Tutup untuk berhenti.');
  bukaBrowser();
});
server.on('error', async (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  const sudahJalan = await fetch(`${alamat}/api/excel`).then((r) => r.ok, () => false);
  if (sudahJalan) {
    console.log('Aplikasi sudah berjalan, membuka browser.');
    bukaBrowser();
    process.exit(0);
  }
  console.error(`Port ${PORT} dipakai program lain. Jalankan dengan PORT lain, misalnya PORT=4778.`);
  process.exit(1);
});

// Docker mengirim SIGTERM sebelum mengganti versi: kirim dulu perubahan yang belum dicadangkan.
if (cadangan) {
  process.once('SIGTERM', async () => {
    server.close();
    await cadangan.berhenti();
    process.exit(0);
  });
}
