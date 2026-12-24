// Salinan database dan Excel ke repo GitHub privat setiap kali ada perubahan.
// Setiap salinan menjadi satu commit, jadi isi lama tetap bisa diambil kembali.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const FILE_DB = 'keuangan.db';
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
  const alamat = (nama) => `/contents/${encodeURIComponent(nama)}`;
  return {
    async pastikanPrivat() {
      if ((await minta('GET', '')).private !== true) throw new Error('Repo cadangan harus privat. Data tidak dikirim.');
    },
    unduh: (nama) => minta('GET', alamat(nama), { mentah: true }),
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
  if (isi.subarray(0, 15).toString() !== 'SQLite format 3') throw new Error('keuangan.db di repo cadangan bukan database yang sah.');
  await fs.writeFile(`${file}.unduhan`, isi);
  // Database kosong yang digantikan disisihkan, bukan dihapus.
  for (const akhiran of ['-wal', '-shm', '']) await fs.rename(file + akhiran, `${file}.kosong${akhiran}`).catch((e) => { if (e.code !== 'ENOENT') throw e; });
  await fs.rename(`${file}.unduhan`, file);
  await catatan.tulis([shaGit(isi)]);
  return true;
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
    /** Kirim perubahan terakhir sebelum server dimatikan. */
    async berhenti() {
      mati = true;
      clearTimeout(timer);
      await berjalan;
      if (versi() !== terkirim) await sekarang();
    },
  };
}
