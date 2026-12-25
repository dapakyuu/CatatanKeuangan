// Salinan database dan Excel ke repo GitHub privat setiap kali ada perubahan.
// Setiap salinan menjadi satu commit, jadi isi lama tetap bisa diambil kembali.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const FILE_DB = 'keuangan.db';
// Tempat hasil `npm run ekspor` bila seluruh folder data yang diunggah.
const FILE_EKSPOR = 'data/ekspor/keuangan.db';
const FILE_EXCEL = 'Catatan Keuangan.xlsx';
const tunggu = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
/** Tanda isi berkas menurut git, untuk tahu apakah isinya sama dengan yang ada di GitHub. */
const shaGit = (isi) => createHash('sha1').update(`blob ${isi.length}\0`).update(isi).digest('hex');

function hubungkan({ repo, token, dasar = 'https://api.github.com' }) {
  async function minta(metode, jalur, { badan, mentah } = {}) {
    const r = await fetch(`${dasar}/repos/${repo}${jalur}`, {
      method: metode,
      headers: {
        accept: mentah ? 'application/vnd.github.raw+json' : 'application/vnd.github.object+json', // berkas di atas 1 MB tidak dilayani oleh format biasa
        authorization: `Bearer ${token}`, 'user-agent': 'catatan-keuangan', 'x-github-api-version': '2022-11-28',
      },
      body: badan && JSON.stringify(badan),
      signal: AbortSignal.timeout(20000),
    });
    if (r.status === 404 && metode === 'GET' && jalur) return null;
    if (r.ok) return mentah ? Buffer.from(await r.arrayBuffer()) : r.json();
    throw new Error({ 401: 'Token GitHub salah atau sudah kedaluwarsa.', 403: 'Token GitHub tidak punya izin menulis, atau batas pemakaiannya habis.', 404: 'Repo cadangan tidak ditemukan, atau token tidak punya akses ke sana.' }[r.status] ?? `GitHub menjawab ${r.status}.`);
  }
  const alamat = (nama) => `/contents/${nama.split('/').map(encodeURIComponent).join('/')}`;
  return {
    async pastikanPrivat() {
      if ((await minta('GET', '')).private !== true) throw new Error('Repo cadangan harus privat. Data tidak dikirim.');
    },
    unduh: (nama, versi) => minta('GET', alamat(nama) + (versi ? `?ref=${versi}` : ''), { mentah: true }),
    riwayat: (nama) => minta('GET', `/commits?per_page=30&path=${encodeURIComponent(nama)}`),
    sha: async (nama) => (await minta('GET', alamat(nama)))?.sha ?? null,
    kirim: (nama, isi, lama) => minta('PUT', alamat(nama), { badan: { message: `Perbarui ${nama}`, content: isi.toString('base64'), sha: lama ?? undefined } }),
  };
}

/** Tanda salinan yang dikirim atau diambil server ini. Bila isi repo bukan salah satunya, repo itu diubah dari tempat lain dan tidak boleh ditimpa. */
const catatanSha = (folder) => {
  const file = path.join(folder, 'cadangan-github.json');
  return {
    baca: async () => JSON.parse(await fs.readFile(file, 'utf8').catch(() => '[]')),
    tulis: (daftar) => fs.writeFile(file, JSON.stringify(daftar.filter(Boolean))),
  };
};

/** Isi database untuk dicadangkan, tanpa kata sandi PDF yang tersimpan. */
export async function potret(db, sementara) {
  await fs.rm(sementara, { force: true });
  db.prepare('VACUUM INTO ?').run(sementara);
  try {
    const salinan = new DatabaseSync(sementara);
    try { salinan.exec("DELETE FROM setelan WHERE kunci = 'sandi_pdf'; VACUUM"); } finally { salinan.close(); }
    return await fs.readFile(sementara);
  } finally { await fs.rm(sementara, { force: true }); }
}

async function belumDipakai(file) {
  if (!await fs.stat(file).catch(() => null)) return true;
  const db = new DatabaseSync(file);
  try { return !db.prepare('SELECT EXISTS (SELECT 1 FROM transaksi) OR EXISTS (SELECT 1 FROM mutasi) AS ada').get().ada; } finally { db.close(); }
}

/** Pakai database yang baru diunduh. Yang digantikan disisihkan, bukan dihapus. */
async function tukar(file, akhir) {
  for (const akhiran of ['-wal', '-shm', '']) await fs.rename(file + akhiran, `${file}.${akhir}${akhiran}`).catch((e) => { if (e.code !== 'ENOENT') throw e; });
  await fs.rename(`${file}.unduhan`, file);
}

/** Simpan unduhan di samping database, setelah dipastikan bisa dibuka. */
async function simpanUnduhan(isi, file, nama) {
  const baru = `${file}.unduhan`;
  await fs.writeFile(baru, isi);
  try {
    const db = new DatabaseSync(baru);
    try {
      if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('rusak');
      db.prepare('SELECT (SELECT COUNT(*) FROM transaksi) + (SELECT COUNT(*) FROM mutasi)').get();
    } finally { db.close(); }
  } catch {
    await fs.rm(baru, { force: true });
    throw new Error(`${nama} di repo cadangan bukan database yang sah.`);
  }
}

/** Isi semua tabel kecuali kata sandi PDF, untuk membandingkan dua database. */
function seluruhIsi(file) {
  const db = new DatabaseSync(file);
  try {
    const tabel = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((t) => t.name);
    return JSON.stringify(tabel.map((t) => [t, db.prepare(`SELECT * FROM "${t}"`).all().map((b) => JSON.stringify(b)).filter((b) => t !== 'setelan' || JSON.parse(b).kunci !== 'sandi_pdf').sort()]));
  } finally { db.close(); }
}

/** Ambil database dari GitHub, untuk server yang belum punya transaksi. Gagal terhubung = berhenti, supaya cadangan tidak tertimpa database kosong. */
export async function pulihkan(tujuan, file) {
  if (!await belumDipakai(file)) return false;
  const github = hubungkan(tujuan);
  await github.pastikanPrivat();
  const catatan = catatanSha(path.dirname(file));
  const sha = await github.sha(FILE_DB);
  if (!sha || (await catatan.baca()).includes(sha)) return false;
  const isi = await github.unduh(FILE_DB);
  if (!isi) return false;
  await simpanUnduhan(isi, file, FILE_DB);
  await tukar(file, 'kosong');
  await catatan.tulis([shaGit(isi)]);
  return true;
}

/**
 * Pakai hasil ekspor yang diunggah bersama foldernya. Server kosong memakainya sekali untuk setiap unggahan.
 * Server yang sudah berisi hanya digantikan bila isinya persis salinan bertanda `ganti`, jadi perubahan sesudahnya tidak pernah tertimpa.
 */
export async function pakaiEkspor(tujuan, file, ganti) {
  const kosong = await belumDipakai(file);
  if (!kosong && !ganti) return false;
  try {
    const github = hubungkan(tujuan);
    await github.pastikanPrivat();
    const sha = await github.sha(FILE_EKSPOR);
    const penanda = path.join(path.dirname(file), 'ekspor-diperiksa.txt');
    if (!sha) return false;
    if (kosong) {
      if (await fs.readFile(penanda, 'utf8').catch(() => '') === sha) return false;
    } else {
      if (await github.sha(FILE_DB) !== ganti) return false;
      await simpanUnduhan(await github.unduh(FILE_DB), file, FILE_DB);
      const sama = seluruhIsi(file) === seluruhIsi(`${file}.unduhan`);
      await fs.rm(`${file}.unduhan`);
      if (!sama) { console.log('Hasil ekspor tidak dipakai: data server sudah berubah.'); return false; }
    }
    await simpanUnduhan(await github.unduh(FILE_EKSPOR), file, FILE_EKSPOR);
    await tukar(file, 'sebelum-ekspor');
    await fs.writeFile(penanda, sha);
    return true;
  } catch (e) {
    if (kosong) throw e;
    console.error('Hasil ekspor di GitHub tidak bisa dipakai:', e.message);
    return false;
  }
}

export function buatCadangan(db, excel, tujuan, { jeda = 5000, cobaLagi = 60000 } = {}) {
  const github = hubungkan(tujuan);
  const catatan = catatanSha(path.dirname(excel.status.file));
  // Naik setiap ada baris yang berubah, dari bagian mana pun aplikasinya.
  const versi = () => db.prepare('SELECT total_changes() AS n').get().n;
  let terkirim = null;
  let terlihat = null;
  let perluExcel = true;
  let terakhir = null;
  let pesan = null;
  let berjalan = null;
  let timer = null;
  let mati = false;

  async function kirimDb() {
    const isi = await potret(db, `${excel.status.file}.cadangan`);
    const baru = shaGit(isi);
    const lama = await github.sha(FILE_DB);
    if (lama !== baru) {
      if (lama && !(await catatan.baca()).includes(lama)) throw new Error('Isi repo cadangan berbeda dari yang terakhir dikirim server ini, jadi tidak ditimpa. Lihat docs/DEPLOY.md.');
      // Dicatat sebelum dikirim, supaya tetap dikenali bila server mati di tengah pengiriman.
      await catatan.tulis([lama, baru]);
      await github.kirim(FILE_DB, isi, lama);
      perluExcel = true;
    }
    await catatan.tulis([baru]);
  }

  async function kirim() {
    const n = versi();
    try {
      await github.pastikanPrivat();
      await kirimDb();
      if (perluExcel) {
        for (let i = 0; i < 20 && excel.status.keadaan === 'menulis'; i++) await tunggu(250);
        if (excel.status.keadaan !== 'terbaru') throw new Error('File Excel belum selesai ditulis.');
        await github.kirim(FILE_EXCEL, await fs.readFile(excel.status.file), await github.sha(FILE_EXCEL));
        perluExcel = false;
      }
      terkirim = n;
      terakhir = new Date().toISOString();
      pesan = null;
    } catch (e) {
      pesan = e.name === 'TimeoutError' || e.message === 'fetch failed' ? 'GitHub tidak bisa dihubungi.' : e.message;
      console.error('Gagal mencadangkan ke GitHub:', pesan);
    }
  }
  const sekarang = () => (berjalan ??= kirim().finally(() => { berjalan = null; }));

  async function putar() {
    const n = versi();
    // Kirim setelah tidak ada perubahan selama satu putaran, supaya catatan beruntun menjadi satu salinan.
    if (n !== terkirim && n === terlihat) await sekarang();
    terlihat = n;
    if (!mati) timer = setTimeout(putar, pesan ? cobaLagi : jeda);
  }
  timer = setTimeout(putar, 0);

  return {
    status: () => ({ keadaan: pesan ? 'gagal' : versi() === terkirim ? 'aman' : 'menunggu', terakhir, pesan }),
    /** Isi database pada commit-commit sebelumnya. */
    riwayat: async () => (await github.riwayat(FILE_DB) ?? []).map((c) => ({ sha: c.sha, waktu: c.commit.committer.date })),
    versi: (sha) => github.unduh(FILE_DB, sha),
    /** Kirim perubahan terakhir sebelum server dimatikan. */
    async berhenti() {
      mati = true;
      clearTimeout(timer);
      await berjalan;
      if (versi() !== terkirim) await sekarang();
    },
  };
}
