// npm run ekspor: salinan database yang siap diunggah ke repo cadangan, termasuk perubahan terakhir dan tanpa kata sandi PDF.
import fs from 'node:fs';
import path from 'node:path';
import { bukaDb } from './db.js';
import { potret } from './cadangan.js';

const DATA = path.resolve(process.env.DATA_DIR ?? path.join(import.meta.dirname, '../data'));
const asal = path.join(DATA, 'keuangan.db');
if (!fs.existsSync(asal)) throw new Error(`Database tidak ditemukan di ${asal}`);
const folder = path.join(DATA, 'ekspor');
fs.mkdirSync(folder, { recursive: true });
const db = bukaDb(asal);
fs.writeFileSync(path.join(folder, 'keuangan.db'), await potret(db, path.join(folder, 'sementara.db')));
console.log(`Siap diunggah: ${path.join(folder, 'keuangan.db')} (${db.prepare('SELECT COUNT(*) AS n FROM transaksi').get().n} transaksi)`);
db.close();
