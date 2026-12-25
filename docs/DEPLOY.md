# Deploy ke VPS Hostinger

Target: aplikasi bisa dibuka di **https://catatankeuangan.forensa.tech** dengan kata sandi, setiap `git push` ke `main` otomatis memperbarui VPS, dan datanya selalu tersalin ke repo GitHub **privat**.

```
git push ──▶ GitHub Actions (tes, build) ──Hostinger API──▶ Docker di VPS ──▶ Traefik (HTTPS)
                                                              │
                         repo privat CatatanKeuangan-Data ◀───┘ keuangan.db + Excel, tiap ada perubahan
```

Repo kode ini publik, jadi data keuangan tidak pernah disimpan di sini.

## 1. Repo privat untuk data

1. Buka https://github.com/new, beri nama `CatatanKeuangan-Data`, pilih **Private**, lalu **Create repository**.
2. Bila sudah punya data di komputer, jalankan `npm run ekspor`, lalu unggah `data/ekspor/keuangan.db` ke repo itu (**Add file → Upload files**). Jangan mengunggah seluruh folder `data`. Bila terlanjur, server kosong tetap menemukan hasil ekspornya di `data/ekspor/`. Jangan mengunggah `data/keuangan.db` langsung: perubahan terakhir bisa belum ada di dalamnya, dan kata sandi PDF ikut terunggah.
3. Lakukan **sebelum** deploy pertama. Bila terlanjur deploy, unggah lalu jalankan workflow lagi: server yang belum punya transaksi mengambil datanya dari sini setiap kali mulai.

Aplikasi menolak mengirim data bila repo ini diubah menjadi publik.

## 2. Token untuk repo data

1. Buka https://github.com/settings/personal-access-tokens/new.
2. **Repository access**: *Only select repositories*, pilih `CatatanKeuangan-Data` saja.
3. **Permissions → Repository permissions → Contents**: *Read and write*.
4. **Generate token**, lalu salin.

Catat tanggal kedaluwarsanya. Setelah lewat, aplikasi tetap berjalan tetapi menampilkan "Cadangan Gagal" sampai tokennya diganti.

## 3. Subdomain

hPanel → **Domains** → **forensa.tech** → **DNS / Nameservers**, tambahkan record `A` dengan Name `catatankeuangan` dan Points to IP yang sama dengan record `daffa`.

## 4. Secret dan variable

Repo `CatatanKeuangan` → **Settings → Secrets and variables → Actions**.

| Tab | Nama | Isi |
|---|---|---|
| Secrets | `HOSTINGER_API_KEY` | API key dari hPanel → Profile → API |
| Secrets | `SANDI_MASUK` | Kata sandi untuk membuka aplikasi, minimal 8 karakter, tanpa tanda `$` |
| Secrets | `CADANGAN_TOKEN` | Token dari langkah 2 |
| Secrets | `DATABASE_URL` | Connection string Neon dari langkah 6 |
| Variables | `HOSTINGER_VM_ID` | Sama dengan repo Portofolio |
| Variables | `CADANGAN_REPO` | `dapakyuu/CatatanKeuangan-Data` |

## 5. Deploy

Tab **Actions** → **Build & Deploy ke VPS** → **Run workflow**. Berikutnya cukup `git push`. Selama ada yang belum diisi, deploy dilewati dan namanya tertulis di peringatan.

## 6. Neon: satu database untuk komputer dan VPS

Wajib untuk VPS. Tanpa secret `DATABASE_URL`, deploy dibatalkan dan versi yang sedang berjalan dibiarkan, supaya VPS tidak mencatat data terpisah.

1. Daftar di https://console.neon.tech, buat project `catatan-keuangan` dengan region **Singapore**.
2. Klik **Connect**, lalu salin connection string yang berawalan `postgresql://`. Isinya kata sandi, jadi jangan ditaruh di repo.
3. Repo `CatatanKeuangan` → **Settings → Secrets and variables → Actions → Secrets**: tambahkan `DATABASE_URL` berisi connection string itu, lalu jalankan workflow. VPS mengisi Neon dengan datanya. Halaman Excel di web menampilkan "Tersambung Ke Neon".
4. **Sesudah itu**, di komputer buat berkas `.env` di sebelah `server.js` berisi satu baris, lalu buka ulang `Jalankan.bat`:

   ```
   DATABASE_URL="postgresql://..."
   ```

Saat pertama tersambung, data komputer diganti dengan isi Neon. Yang lama disimpan di `data/cadangan/` dengan nama berawalan `sebelum neon`.

- Perubahan dari perangkat lain terlihat setelah halaman dimuat ulang atau dibuka kembali.
- Tanpa internet, data terakhir tetap bisa dilihat tetapi tidak bisa diubah.
- Kata sandi PDF tidak dikirim ke Neon, jadi diisi sekali di setiap perangkat.
- Cadangan ke repo privat tetap berjalan dari VPS.

## Salah hapus atau salah impor

- **Salah impor:** halaman Impor → **Batalkan Impor Terakhir**. Catatan lain tidak ikut hilang.
- **Lainnya:** halaman Excel → **Pulihkan Dari Cadangan**. Di web, daftarnya juga memuat riwayat dari repo privat. Hasilnya langsung berlaku di komputer dan VPS.

## Bila VPS habis

Dengan Neon, aplikasi di komputer tetap memakai data terbaru dan tidak perlu dipulihkan. Tanpa Neon:


Data terakhir ada di repo `CatatanKeuangan-Data`, dan versi lamanya ada di riwayat commit.

- **Dipakai di komputer:** tutup aplikasi, unduh `keuangan.db` ke folder `data`, hapus `keuangan.db-wal` dan `keuangan.db-shm` bila ada, lalu buka `Jalankan.bat`.
- **Pindah ke VPS lain:** ganti `HOSTINGER_API_KEY` dan `HOSTINGER_VM_ID`, arahkan DNS, lalu deploy. Server kosong mengambil datanya sendiri dari repo itu.

Kata sandi PDF e-statement tidak ikut dicadangkan, jadi diisi sekali lagi setelah pemulihan.

## Bila tertulis isi repo cadangan berbeda

Repo data diubah dari tempat lain, misalnya oleh VPS lama yang masih hidup. Server tidak menimpanya. Matikan yang lama, simpan `keuangan.db` dari repo itu bila masih diperlukan, lalu hapus file itu di GitHub. Server mengirim datanya sendiri dalam satu menit.

## Mengganti kata sandi

Ubah `SANDI_MASUK`, lalu jalankan workflow lagi. Semua perangkat otomatis keluar.
