# Catatan Keuangan

Aplikasi web pencatat keuangan pribadi. Bisa dijalankan di komputer sendiri, atau di VPS dengan kata sandi (lihat [docs/DEPLOY.md](docs/DEPLOY.md)).

## Menjalankan

Klik dua kali `Jalankan.bat`. Browser terbuka ke http://localhost:4777. Biarkan jendela terminal terbuka selama dipakai.

Butuh Node.js 22.13 atau lebih baru. Dari terminal: `npm install`, lalu `npm start`.

## Data

| File | Isi |
|---|---|
| `data/keuangan.db` | Database SQLite. Sumber data utama, atau salinan kerja bila memakai Neon |
| `data/Catatan Keuangan.xlsx` | Salinan Excel, diperbarui otomatis setiap ada perubahan |
| `data/cadangan/` | Salinan database: awal setiap hari yang ada perubahannya, dan sebelum impor, pembatalan, atau pemulihan. Masing-masing sepuluh yang terakhir |

- Excel ditulis ulang dari database, jadi ubah data lewat aplikasi, bukan di Excel.
- Bila file sedang dibuka di Excel, pembaruan menunggu sampai file ditutup.
- Untuk cadangan, tutup aplikasi lalu salin seluruh folder `data`.

## Impor e-statement

Halaman Impor membaca PDF, CSV, atau XLSX dari BCA, Mandiri, Jago, SeaBank, GoPay, ShopeePay, dan DANA, juga tangkapan layar JPG/PNG riwayat ShopeePay dan DANA (OCR di komputer ini, modelnya di `model/`). Setiap mutasi diperiksa terhadap saldo yang tercetak bila ada.

- Uang yang berpindah antar akun sendiri dicatat sebagai transfer, bukan pemasukan atau pengeluaran. Akun lawan dikenali dari keterangan, dari nama dan nomor rekening Anda, atau dari mutasi pasangannya di akun lain.
- Pindah dana yang akun lawannya belum diketahui menunggu di halaman Impor dan tidak dihitung.
- Nama dan nomor rekening Anda diambil dari kepala e-statement.
- Kata sandi PDF cukup diisi sekali. Kata sandi itu disimpan tanpa enkripsi di `data/keuangan.db` dan ikut ke `cadangan`.
- Kantong "GoPay Tabungan" di Jago masuk ke dompet GoPay, jadi transaksi yang tertulis di e-statement GoPay dan Jago dihitung sekali.
- Berkas yang sama boleh diimpor ulang; mutasi yang sudah ada dilewati.
- **Batalkan Impor Terakhir** di halaman Impor menghapus hasil impor itu saja. Untuk kembali lebih jauh, pakai **Pulihkan Dari Cadangan** di halaman Excel.

## Environment variable

| Nama | Isi |
|---|---|
| `PORT`, `DATA_DIR` | Port dan folder data |
| `HOST`, `DOMAIN`, `SANDI_MASUK` | Versi web: alamat yang didengar, domainnya, dan kata sandi masuk |
| `DATABASE_URL` | Opsional: database Neon yang dipakai bersama oleh komputer dan VPS. Di komputer ditulis di `.env` |
| `CADANGAN_REPO`, `CADANGAN_TOKEN` | Repo GitHub privat tempat database dan Excel disalin setiap ada perubahan |

## Pengembangan

`npm test` menjalankan tes. Backend: `server.js` dan `src/`. Antarmuka: `public/`, tanpa proses build.

Font Figtree (SIL OFL 1.1), ikon Lucide (ISC).
