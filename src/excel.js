import fs from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { daftarDompet, daftarKategori, daftarTransaksi } from './db.js';

const RP = '"Rp" #,##0;[Red]-"Rp" #,##0;"-"';
const FONT = 'Aptos';
/** Huruf awal tiap kata besar. SUMIFS tidak membedakan besar kecil, jadi rumus tetap cocok. */
const hurufBesar = (s) => s.replace(/(?<![\p{L}\p{N}'’])\p{L}/gu, (h) => h.toUpperCase());
const tgl = (s) => new Date(`${s}T00:00:00Z`);

function kepala(baris, warna) {
  baris.height = 24;
  baris.eachCell((c) => {
    c.font = { name: FONT, bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: warna } };
    c.alignment = { vertical: 'middle' };
  });
}

function judul(ws, teks, ket) {
  ws.getCell('A1').value = teks;
  ws.getCell('A1').font = { name: FONT, bold: true, size: 18 };
  ws.getCell('A2').value = ket;
  ws.getCell('A2').font = { name: FONT, color: { argb: 'FF666B80' } };
}

function total(baris) {
  baris.eachCell((c) => {
    c.font = { name: FONT, bold: true };
    c.border = { top: { style: 'medium', color: { argb: 'FF24123F' } } };
  });
}

/** Semua bulan dari transaksi pertama sampai terakhir, termasuk bulan kosong. */
function rentangBulan(transaksi) {
  if (!transaksi.length) return [];
  let [t, b] = transaksi[0].tanggal.split('-').map(Number);
  const akhir = transaksi.at(-1).tanggal.slice(0, 7);
  const hasil = [];
  for (;;) {
    const kunci = `${String(t).padStart(4, '0')}-${String(b).padStart(2, '0')}`;
    hasil.push(kunci);
    if (kunci >= akhir) return hasil;
    if (++b > 12) { b = 1; t++; }
  }
}

export function susunBuku(db) {
  const transaksi = daftarTransaksi(db, { naik: true });
  const dompet = daftarDompet(db);
  const kategori = daftarKategori(db).filter((k) => k.tipe === 'keluar');
  const bulan = rentangBulan(transaksi);
  const jumlah = (syarat) => transaksi.reduce((n, t) => (syarat(t) ? n + t.jumlah : n), 0);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Catatan Keuangan';

  const r = wb.addWorksheet('Ringkasan', { views: [{ state: 'frozen', ySplit: 4, showGridLines: false }] });
  const s = wb.addWorksheet('Transaksi', { views: [{ state: 'frozen', ySplit: 1 }] });
  const p = wb.addWorksheet('Pengeluaran Per Kategori', { views: [{ state: 'frozen', xSplit: 1, ySplit: 4, showGridLines: false }] });
  const w = wb.addWorksheet('Dompet', { views: [{ state: 'frozen', ySplit: 4, showGridLines: false }] });

  // Transaksi: A tanggal, B tipe, C kategori, D dompet, E ke dompet, F catatan, G masuk, H keluar, I transfer
  s.columns = [
    ['Tanggal', 13], ['Tipe', 16], ['Kategori', 20], ['Dompet', 16], ['Ke Dompet', 16],
    ['Catatan', 36], ['Masuk', 18], ['Keluar', 18], ['Transfer', 18],
  ].map(([header, width]) => ({ header, width, style: { font: { name: FONT } } }));
  s.getColumn(1).numFmt = 'dd/mm/yyyy';
  for (const k of [7, 8, 9]) s.getColumn(k).numFmt = RP;
  const namaTipe = { masuk: 'Pemasukan', keluar: 'Pengeluaran', transfer: 'Transfer' };
  const namaPinjaman = { masuk: 'Pinjaman', keluar: 'Bayar Pinjaman' };
  for (const t of transaksi) {
    s.addRow([
      tgl(t.tanggal), (t.pinjaman ? namaPinjaman : namaTipe)[t.tipe], t.kategori, t.dompet, t.ke_dompet, t.catatan || null,
      t.tipe === 'masuk' ? t.jumlah : null,
      t.tipe === 'keluar' ? t.jumlah : null,
      t.tipe === 'transfer' ? t.jumlah : null,
    ]);
  }
  kepala(s.getRow(1), 'FFC72F8E');
  s.autoFilter = { from: 'A1', to: 'I1' };

  const ket = 'Dibuat otomatis dari aplikasi. Ubah data lewat aplikasi, karena isi file ini ditulis ulang setiap ada perubahan.';
  const syaratBulan = (n) => `Transaksi!$A:$A,">="&$A${n},Transaksi!$A:$A,"<"&EDATE($A${n},1)`;

  judul(r, 'Ringkasan Bulanan', ket);
  r.columns = [{ width: 20 }, ...Array(5).fill({ width: 22 })];
  r.getRow(4).values = ['Bulan', 'Pemasukan', 'Pengeluaran', 'Selisih', 'Pinjaman', 'Bayar Pinjaman'];
  // Pinjaman dan cicilannya di kolom sendiri, tidak ikut pemasukan dan pengeluaran.
  const arus = (tipe, pinjaman, b = '') => jumlah((t) => t.tipe === tipe && !!t.pinjaman === pinjaman && t.tanggal.startsWith(b));
  kepala(r.getRow(4), 'FF6D3FE0');
  bulan.forEach((b, i) => {
    const n = 5 + i;
    const masuk = arus('masuk', false, b);
    const keluar = arus('keluar', false, b);
    const rumus = (kolom, tipe) => `SUMIFS(Transaksi!$${kolom}:$${kolom},Transaksi!$B:$B,"${tipe}",${syaratBulan(n)})`;
    r.getRow(n).values = [
      tgl(`${b}-01`),
      { formula: rumus('G', 'Pemasukan'), result: masuk },
      { formula: rumus('H', 'Pengeluaran'), result: keluar },
      { formula: `B${n}-C${n}`, result: masuk - keluar },
      { formula: rumus('G', 'Pinjaman'), result: arus('masuk', true, b) },
      { formula: rumus('H', 'Bayar Pinjaman'), result: arus('keluar', true, b) },
    ];
  });
  if (bulan.length) {
    const n = 5 + bulan.length;
    const m = arus('masuk', false);
    const k = arus('keluar', false);
    r.getRow(n).values = ['Total', ...[['B', m], ['C', k], ['D', m - k], ['E', arus('masuk', true)], ['F', arus('keluar', true)]].map(([kol, result]) => ({ formula: `SUM(${kol}5:${kol}${n - 1})`, result }))];
  }

  judul(p, 'Pengeluaran Per Kategori', 'Setiap baris satu bulan.');
  p.getRow(4).values = ['Bulan', ...kategori.map((k) => hurufBesar(k.nama))];
  kepala(p.getRow(4), 'FFB5339F');
  p.getColumn(1).width = 20;
  kategori.forEach((k, i) => { p.getColumn(i + 2).width = 19; });
  bulan.forEach((b, i) => {
    const n = 5 + i;
    p.getRow(n).values = [tgl(`${b}-01`), ...kategori.map((k, j) => ({
      formula: `SUMIFS(Transaksi!$H:$H,Transaksi!$C:$C,${p.getColumn(j + 2).letter}$4,${syaratBulan(n)})`,
      result: jumlah((t) => t.kategori_id === k.id && t.tanggal.startsWith(b)),
    }))];
  });

  judul(w, 'Dompet', 'Saldo akhir = saldo awal + masuk - keluar + transfer masuk - transfer keluar.');
  w.columns = [{ width: 22 }, { width: 14 }, ...Array(6).fill({ width: 19 })];
  w.getRow(4).values = ['Dompet', 'Jenis', 'Saldo Awal', 'Masuk', 'Keluar', 'Transfer Masuk', 'Transfer Keluar', 'Saldo Akhir'];
  kepala(w.getRow(4), 'FF5A38C8');
  dompet.forEach((d, i) => {
    const n = 5 + i;
    w.getRow(n).values = [
      d.nama, d.jenis, d.saldo_awal,
      { formula: `SUMIFS(Transaksi!$G:$G,Transaksi!$D:$D,$A${n})`, result: d.masuk },
      { formula: `SUMIFS(Transaksi!$H:$H,Transaksi!$D:$D,$A${n})`, result: d.keluar },
      { formula: `SUMIFS(Transaksi!$I:$I,Transaksi!$E:$E,$A${n})`, result: d.transfer_masuk },
      { formula: `SUMIFS(Transaksi!$I:$I,Transaksi!$D:$D,$A${n})`, result: d.transfer_keluar },
      { formula: `C${n}+D${n}-E${n}+F${n}-G${n}`, result: d.saldo },
    ];
  });
  if (dompet.length) {
    const n = 5 + dompet.length;
    w.getRow(n).values = ['Total', null, ...[['C', 'saldo_awal'], ['D', 'masuk'], ['E', 'keluar'], ['F', 'transfer_masuk'], ['G', 'transfer_keluar'], ['H', 'saldo']]
      .map(([kol, kunci]) => ({ formula: `SUM(${kol}5:${kol}${n - 1})`, result: dompet.reduce((a, d) => a + d[kunci], 0) }))];
  }

  for (const ws of [r, p, w]) {
    ws.eachRow((baris, n) => {
      if (n < 5) return;
      baris.eachCell((c, kol) => {
        c.font = { name: FONT };
        if (kol === 1 && c.value instanceof Date) c.numFmt = 'mmmm yyyy';
        else if (kol > 1) c.numFmt = RP;
        if (kol === 1) c.alignment = { horizontal: 'left' };
      });
      if (baris.getCell(1).value === 'Total' && n === ws.rowCount && ws !== p) total(baris);
    });
  }
  return wb;
}

/**
 * Menjaga file Excel selalu sama dengan database. Bila file sedang dibuka di Excel
 * (terkunci oleh Windows), penulisan dicoba lagi sampai file ditutup.
 */
export function buatSinkronExcel(db, file, { jeda = 300, cobaLagi = 4000 } = {}) {
  const status = { file, keadaan: 'menulis', terakhir: null, pesan: null };
  let timer = null;
  let berjalan = false;
  let perluUlang = false;
  let mati = false;

  async function tulis() {
    timer = null;
    if (berjalan) { perluUlang = true; return; }
    berjalan = true;
    perluUlang = false;
    const sementara = `${file}.tmp`;
    try {
      await susunBuku(db).xlsx.writeFile(sementara);
      await fs.rename(sementara, file);
      // Perubahan yang masuk saat menulis belum ada di file ini.
      const tertinggal = perluUlang || timer !== null;
      Object.assign(status, { keadaan: tertinggal ? 'menulis' : 'terbaru', terakhir: new Date().toISOString(), pesan: null });
    } catch (e) {
      const terkunci = ['EBUSY', 'EPERM', 'EACCES'].includes(e.code);
      Object.assign(status, { keadaan: terkunci ? 'terkunci' : 'gagal', pesan: terkunci ? null : e.message });
      if (!terkunci) console.error('Gagal menulis Excel:', e);
      jadwalkan(cobaLagi);
    } finally {
      berjalan = false;
      if (perluUlang) jadwalkan(jeda);
    }
  }
  function jadwalkan(ms) {
    if (mati) return;
    clearTimeout(timer);
    timer = setTimeout(tulis, ms);
  }
  return {
    status,
    minta() {
      if (status.keadaan !== 'terkunci') status.keadaan = 'menulis';
      jadwalkan(jeda);
    },
    berhenti() {
      mati = true;
      clearTimeout(timer);
    },
  };
}
