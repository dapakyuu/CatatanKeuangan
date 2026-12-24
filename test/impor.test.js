import test from 'node:test';
import assert from 'node:assert/strict';
import { bukaDb, daftarDompet, daftarTransaksi } from '../src/db.js';
import { bacaStatement } from '../src/estatement.js';
import { buatImpor } from '../src/impor.js';
import { susunGambar } from '../src/tata.js';

/** PDF kecil dari daftar halaman; tiap halaman daftar [x, y, teks], x negatif berarti rata kanan di |x|. */
function pdf(halaman) {
  const lebar = (s) => [...s].reduce((n, c) => n + (/[0-9$+]/.test(c) ? .556 : /[.,\s/:]/.test(c) ? .278 : c === '-' ? .333 : /[A-Z]/.test(c) ? .68 : .5), 0) * 8;
  const obj = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Kids[${halaman.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}]/Count ${halaman.length}>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>'];
  halaman.forEach((isi, i) => {
    const s = isi.map(([x, y, t]) => `BT /F1 8 Tf ${x < 0 ? -x - lebar(t) : x} ${y} Td (${t.replace(/[\\()]/g, '\\$&')}) Tj ET`).join('\n');
    obj.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`, `<</Length ${s.length}>>stream\n${s}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const letak = obj.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj${o}endobj\n`; return p; });
  const x = out.length;
  out += `xref\n0 ${obj.length + 1}\n0000000000 65535 f \n${letak.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${obj.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
const ringkas = (h) => h.baris.map((b) => [b.tanggal.slice(5), b.arah === 'masuk' ? b.jumlah : -b.jumlah]);

const kepalaBca = [[40, 800, 'REKENING TAHAPAN'], [40, 780, 'BUDI CONTOH'], [330, 780, 'NO. REKENING : 1234567890'], [330, 768, 'PERIODE : JANUARI 2026'],
  [45, 700, 'TANGGAL'], [130, 700, 'KETERANGAN'], [320, 700, 'CBG'], [405, 700, 'MUTASI'], [510, 700, 'SALDO']];
const BCA = () => pdf([[...kepalaBca,
  [45, 685, '01/01'], [90, 685, 'SALDO AWAL'], [-560, 685, '10,000,000.00'],
  [45, 673, '02/01'], [90, 673, 'TRSF E-BANKING DB'], [190, 673, '0201/FTFVA/WS95031'], [-440, 673, '500,000.00'], [450, 673, 'DB'],
  [190, 661, '12208/SHOPEEPAY'], [190, 649, '500000.00'], [190, 637, '081234567890'],
  [45, 625, '02/01'], [90, 625, 'KARTU DEBIT'], [190, 625, 'ALFAMART CONTOH'], [320, 625, '0998'], [-440, 625, '75,500.00'], [450, 625, 'DB'], [-560, 625, '9,424,500.00'],
  [200, 40, 'Bersambung ke Halaman berikut']],
[...kepalaBca,
  [45, 685, '05/01'], [90, 685, 'KR OTOMATIS'], [190, 685, 'GAJI PT CONTOH'], [-440, 685, '5,000,000.00'], [-560, 685, '14,424,500.00'],
  [45, 673, '31/01'], [90, 673, 'BUNGA'], [-440, 673, '1,234.56'], [-560, 673, '14,425,734.56'],
  [90, 640, 'SALDO AWAL'], [170, 640, ':'], [-300, 640, '10,000,000.00'], [90, 628, 'MUTASI CR'], [170, 628, ':'], [-300, 628, '5,001,234.56'], [330, 628, '2'],
  [90, 616, 'MUTASI DB'], [170, 616, ':'], [-300, 616, '575,500.00'], [330, 616, '2'], [90, 604, 'SALDO AKHIR'], [170, 604, ':'], [-300, 604, '14,425,734.56']]]);
const SEABANK = (akhir = '1.451.000') => pdf([[[40, 800, 'SeaBank'], [40, 780, '01 JAN 2026 - 31 JAN 2026'],
  [40, 700, 'TANGGAL'], [120, 700, 'TRANSAKSI'], [330, 700, 'KELUAR (IDR)'], [420, 700, 'MASUK (IDR)'], [500, 700, 'SALDO AKHIR (IDR)'],
  [40, 680, '01 JAN'], [120, 680, 'Saldo Awal'], [-560, 680, '1.000.000'],
  [40, 660, '03 JAN'], [120, 660, 'Transfer dari SHOPEEPAY'], [-465, 660, '500.000'], [-560, 660, '1.500.000'], [120, 650, 'BUDI CONTOH'],
  [40, 630, '04 JAN'], [120, 630, 'Pembayaran QRIS WARUNG KOPI'], [-375, 630, '50.000'], [-560, 630, '1.450.000'],
  [40, 610, '31 JAN'], [120, 610, 'Bunga Tabungan'], [-465, 610, '1.000'], [-560, 610, akhir],
  [40, 50, 'PT Bank SeaBank Indonesia berizin dan diawasi oleh Otoritas Jasa Keuangan']]]);

test('format e-statement dibaca dan dicocokkan dengan saldonya', async () => {
  const bca = await bacaStatement(BCA(), 'jan.pdf');
  assert.deepEqual([bca.penyedia, bca.cocok, bca.saldo_akhir, bca.periode], ['bca', true, 14425735, { awal: '2026-01-01', akhir: '2026-01-31' }]);
  assert.deepEqual(ringkas(bca), [['01-02', -500000], ['01-02', -75500], ['01-05', 5000000], ['01-31', 1235]]);
  assert.match(bca.baris[0].ket, /SHOPEEPAY.*081234567890/);

  const sea = await bacaStatement(SEABANK(), 'x.pdf');
  assert.deepEqual([sea.penyedia, sea.cocok, sea.saldo_akhir], ['seabank', true, 1451000]);
  assert.deepEqual(ringkas(sea), [['01-03', 500000], ['01-04', -50000], ['01-31', 1000]]);
  assert.match(sea.baris[0].ket, /SHOPEEPAY BUDI CONTOH/);
  assert.equal((await bacaStatement(SEABANK('1.999.000'), 'x.pdf')).cocok, false); // salah baca atau rusak harus ketahuan

  // Mandiri: tanggal, keterangan, dan nominal di tengah baris yang tinggi.
  const mandiri = await bacaStatement(pdf([[[40, 800, 'e-Statement'], [400, 800, 'Livin by Mandiri'], [40, 780, 'Periode/Period : 01 Des 2025 - 05 Jan 2026'],
    [40, 700, 'No'], [70, 700, 'Tanggal'], [160, 700, 'Keterangan'], [400, 700, 'Nominal (IDR)'], [500, 700, 'Saldo (IDR)'],
    [70, 670, '31 Des 2025'], [160, 675, 'Transfer BI Fast'], [160, 665, 'Ke BCA'], [40, 665, '1'], [-450, 665, '-102.500,00'], [-560, 665, '897.500,00'], [70, 655, '10:11:12 WIB'], [160, 655, 'BUDI CONTOH 1234567890'],
    [70, 620, '02 Jan 2026'], [160, 625, 'Transfer dari BNI'], [40, 615, '2'], [160, 615, 'SITI'], [-450, 615, '+300.000,00'], [-560, 615, '1.197.500,00'], [70, 605, '08:00:00 WIB'], [160, 605, 'Bayar utang']]]), 'm.pdf');
  assert.deepEqual([mandiri.penyedia, mandiri.cocok], ['mandiri', true]);
  assert.deepEqual(ringkas(mandiri), [['12-31', -102500], ['01-02', 300000]]);
  assert.deepEqual(mandiri.baris.map((b) => [b.jam, b.ket]), [['10:11', 'Transfer BI Fast Ke BCA BUDI CONTOH 1234567890'], ['08:00', 'Transfer dari BNI SITI Bayar utang']]);

  const jago = await bacaStatement(pdf([[[40, 800, 'www.jago.com'], [40, 780, 'Januari 2026'],
    [40, 700, 'Tanggal & Waktu'], [130, 700, 'Sumber/Tujuan'], [240, 700, 'Rincian Transaksi'], [350, 700, 'Catatan'], [430, 700, 'Jumlah'], [520, 700, 'Saldo'],
    [40, 680, '03 Jan 2026'], [130, 680, 'GoPay'], [240, 680, 'Transfer Keluar'], [-460, 680, '-20.000'], [-550, 680, '80.000'], [40, 670, '12.30'], [130, 670, '0812'],
    [40, 650, '04 Jan 2026'], [130, 650, 'BUDI'], [240, 650, 'Transfer Masuk'], [-460, 650, '+50.000'], [-550, 650, '130.000'], [40, 640, '09.15']]]), 'j.pdf');
  assert.deepEqual([jago.penyedia, jago.cocok, ringkas(jago)], ['jago', true, [['01-03', -20000], ['01-04', 50000]]]);

  const csv = await bacaStatement(Buffer.from(`Informasi Rekening - Mutasi Rekening\nPeriode : ,01/02/2026 - 28/02/2026\n\nTanggal Transaksi,Keterangan,Cabang,Jumlah,,Saldo\n'02/02,TRSF DB 250000.00 TOKO,'0000,250000.00 DB,,9750000.00\n'05/02,TRSF CR PT CONTOH,'0000,1500000.00 CR,,11250000.00\n\nSaldo Awal,=,10000000.00\nSaldo Akhir,=,11250000.00\n`), 'klikbca.csv');
  assert.deepEqual([csv.penyedia, csv.cocok, ringkas(csv)], ['bca', true, [['02-02', -250000], ['02-05', 1500000]]]);

  // E-wallet tanpa kolom saldo, terbaru di atas.
  const dana = await bacaStatement(Buffer.from('Tanggal;Transaksi;Jumlah\n12/01/2026;Top up dari BCA;Rp100.000\n11/01/2026;Bayar Kopi;-Rp15.000\n'), 'riwayat DANA.csv');
  assert.deepEqual([dana.penyedia, dana.cocok, ringkas(dana)], ['dana', null, [['01-11', -15000], ['01-12', 100000]]]);
  await assert.rejects(bacaStatement(Buffer.from('%PDF-1.4 rusak'), 'x.pdf'), /PDF tidak bisa dibuka/);
});

const b = (tanggal, arah, jumlah, ket, jam) => ({ tanggal, arah, jumlah, ket, jam });
const berkas = (penyedia, baris, saldo_akhir = null) => ({ nama: penyedia, penyedia, dompet_id: null, saldo_akhir, periode: { awal: '2026-01-01', akhir: '2026-01-31' }, baris });
function mulai(t, pengenal = 'Budi Contoh, 081234567890') {
  const db = bukaDb(':memory:');
  t.after(() => db.close());
  const impor = buatImpor(db);
  impor.simpanSetelan('pengenal', pengenal);
  const arus = () => daftarTransaksi(db, { naik: true }).map((x) => (x.tipe === 'transfer' ? `${x.dompet}>${x.ke_dompet} ${x.jumlah}` : `${x.tipe} ${x.dompet} ${x.jumlah}`)).sort();
  const saldo = (nama) => daftarDompet(db).find((d) => d.nama === nama)?.saldo;
  return { db, impor, arus, saldo };
}
const keBca = [b('2026-01-02', 'keluar', 500000, 'TRSF E-BANKING DB SHOPEEPAY 081234567890'), b('2026-01-05', 'masuk', 5000000, 'KR OTOMATIS GAJI BUDI CONTOH')];
const shopee = [b('2026-01-02', 'masuk', 500000, 'Isi Saldo dari BCA', '10:00'), b('2026-01-02', 'keluar', 500000, 'Transfer ke Bank SeaBank', '10:05')];
const sea = [b('2026-01-02', 'masuk', 500000, 'Transfer dari BUDI CONTOH', '10:06')];

test('uang yang berputar di akun sendiri tidak menjadi pemasukan', async (t) => {
  const harapan = ['BCA>ShopeePay 500000', 'ShopeePay>SeaBank 500000', 'masuk BCA 5000000'];
  const semua = { bca: berkas('bca', keBca, 14500000), shopeepay: berkas('shopeepay', shopee, 0), seabank: berkas('seabank', sea, 1500000) };
  // Sekaligus maupun satu per satu dalam urutan apa pun, hasilnya harus sama.
  for (const urutan of [[['bca', 'shopeepay', 'seabank']], [['bca'], ['shopeepay'], ['seabank']], [['seabank'], ['bca'], ['shopeepay']], [['shopeepay'], ['seabank'], ['bca']], [['seabank'], ['shopeepay'], ['bca']]]) {
    await t.test(JSON.stringify(urutan), (t2) => {
      const { impor, arus, saldo, db } = mulai(t2);
      for (const u of urutan) {
        impor.simpan(u.map((x) => semua[x]));
        assert.ok(!arus().some((x) => x.startsWith('masuk') && !x.includes('5000000')), arus().join());
      }
      assert.deepEqual(arus(), harapan);
      assert.deepEqual([saldo('BCA'), saldo('ShopeePay'), saldo('SeaBank')], [14500000, 0, 1500000]);
      assert.equal(impor.menunggu().length, 0);
      // Impor ulang tidak menggandakan.
      assert.deepEqual(impor.simpan(Object.values(semua)).dobel, [2, 2, 1]);
      assert.deepEqual(arus(), harapan);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mutasi').get().n, 5);
    });
  }
});

test('petunjuk satu sisi, biaya, dan orang lain dibedakan', (t) => {
  const { impor, arus } = mulai(t);
  const h = impor.pratinjau([berkas('bca', [
    b('2026-01-03', 'keluar', 102500, 'BI-FAST DB TRANSFER KE 008 BUDI CONTOH'), // ke Mandiri sendiri, 2.500 biaya
    b('2026-01-04', 'keluar', 200000, 'TRSF E-BANKING DB SITI AMINAH'), // orang lain
    b('2026-01-05', 'masuk', 300000, 'TRSF E-BANKING CR JOKO'), // orang lain
    b('2026-01-06', 'keluar', 50000, 'QRIS GOPAY MERCHANT KOPI'), // belanja, bukan isi saldo
    b('2026-01-07', 'keluar', 100000, 'TARIKAN ATM 07/01'),
    b('2026-01-08', 'masuk', 700000, 'TRSF E-BANKING CR BUDI CONTOH'), // akun sendiri yang belum diketahui
  ]), berkas('mandiri', [b('2026-01-03', 'masuk', 100000, 'Transfer dari BCA BUDI CONTOH')])]);
  assert.deepEqual(h.baris.map((x) => x.jenis), ['transfer', 'keluar', 'masuk', 'keluar', 'transfer', 'menunggu', 'transfer']);
  assert.deepEqual(arus(), []); // pratinjau tidak menyimpan apa pun
  assert.ok(!daftarDompetNama(h).includes('GoPay'));
});
const daftarDompetNama = (h) => h.dompet.map((d) => d.nama);

test('catatan manual tidak digandakan dan pilihan pengguna dihormati', (t) => {
  const { db, impor, arus } = mulai(t);
  const kat = (tipe) => db.prepare("SELECT id FROM kategori WHERE tipe=? AND nama='Lainnya'").get(tipe).id;
  db.prepare("INSERT INTO dompet (nama, jenis, warna) VALUES ('BCA','Bank','biru')").run();
  db.prepare("INSERT INTO transaksi (tanggal, tipe, jumlah, dompet_id, kategori_id, catatan) VALUES ('2026-01-09','keluar',45000,2,?, 'makan siang')").run(kat('keluar'));
  const isi = [berkas('bca', [b('2026-01-10', 'keluar', 45000, 'QR WARUNG'), b('2026-01-11', 'keluar', 90000, 'TRSF DB ANI')]), berkas('jago', [b('2026-01-11', 'masuk', 90000, 'Transfer Masuk ANTON')])];
  let h = impor.pratinjau(isi);
  assert.equal(h.baris[0].sudah, true);
  assert.deepEqual(h.baris.slice(1).map((x) => [x.jenis, x.ragu]), [['transfer', true], ['transfer', true]]); // jumlah kembar: dugaan
  h = impor.simpan(isi, { '0:1': { tipe: 'keluar', kategori_id: kat('keluar') }, '1:0': { tipe: 'masuk', kategori_id: kat('masuk') } });
  assert.deepEqual(arus(), ['keluar BCA 45000', 'keluar BCA 90000', 'masuk Jago 90000']);
});

test('pindah dana yang menunggu bisa ditentukan sendiri', (t) => {
  const { impor, arus, saldo } = mulai(t);
  impor.simpan([berkas('seabank', [b('2026-01-08', 'masuk', 700000, 'Transfer dari BUDI CONTOH')], 900000)]);
  assert.deepEqual([arus(), saldo('SeaBank')], [[], 900000]);
  const [m] = impor.menunggu();
  assert.equal(impor.selesaikan(m.id, { tipe: 'transfer', dompet_id: 1 }), true);
  assert.deepEqual([arus(), saldo('SeaBank'), impor.menunggu().length], [['Tunai>SeaBank 700000'], 900000, 0]);
});

test('impor berikutnya tidak merusak yang sudah tersimpan', async (t) => {
  const lain = (db, tipe) => db.prepare("SELECT id FROM kategori WHERE tipe=? AND nama='Lainnya'").get(tipe).id;
  await t.test('transfer pilihan pengguna tetap', (t2) => {
    const { impor, arus } = mulai(t2);
    impor.simpan([berkas('bca', [b('2026-01-05', 'keluar', 200000, 'TRSF DB 0001')])], { '0:0': { tipe: 'transfer', penyedia: 'gopay' } });
    impor.simpan([berkas('seabank', [b('2026-01-05', 'masuk', 200000, 'Transfer dari ANTON')])]);
    assert.deepEqual(arus(), ['BCA>GoPay 200000', 'masuk SeaBank 200000']);
    impor.simpan([berkas('gopay', [b('2026-01-05', 'masuk', 200000, 'Terima uang')])]);
    assert.deepEqual(arus(), ['BCA>GoPay 200000', 'masuk SeaBank 200000']);
  });
  await t.test('jumlah kembar hanya ditandai, lalu bisa digabung', (t2) => {
    const { impor, arus } = mulai(t2);
    impor.simpan([berkas('bca', [b('2026-01-05', 'keluar', 50000, 'TRSF DB 0002'), b('2026-01-06', 'keluar', 70000, 'KARTU DEBIT TOKO SINAR')])]);
    const jago = [berkas('jago', [b('2026-01-05', 'masuk', 50000, 'Transfer Masuk ANTON'), b('2026-01-06', 'masuk', 70000, 'Transfer dari BCA JOKO')])];
    const h = impor.pratinjau(jago);
    assert.deepEqual(h.baris.map((x) => [x.jenis, x.ragu, !!x.kembar]), [['masuk', true, true], ['masuk', false, false]]);
    impor.simpan(jago, { '0:0': { tipe: 'transfer', dompet_id: 2 } });
    assert.deepEqual(arus(), ['BCA>Jago 50000', 'keluar BCA 70000', 'masuk Jago 70000']);
  });
  await t.test('sisi lawan yang terpotong biaya diterima', (t2) => {
    const { impor, arus } = mulai(t2);
    impor.simpan([berkas('seabank', [b('2026-01-08', 'masuk', 100000, 'Dari BUDI CONTOH')], 100000)]);
    impor.selesaikan(impor.menunggu()[0].id, { tipe: 'transfer', penyedia: 'bca' });
    impor.simpan([berkas('bca', [b('2026-01-08', 'keluar', 102500, 'BI-FAST DB 0001')], 500000)]);
    assert.deepEqual(arus(), ['BCA>SeaBank 100000', 'keluar BCA 2500']);
  });
  await t.test('saldo akun lain dan unduhan lama', (t2) => {
    const { db, impor, saldo } = mulai(t2);
    const penuh = [b('2026-01-02', 'masuk', 1000000, 'SETORAN'), b('2026-01-15', 'keluar', 400000, 'TRSF ANI')];
    impor.simpan([berkas('bca', penuh, 600000)]);
    impor.simpan([berkas('bca', penuh.slice(0, 1), 1000000)]);
    assert.equal(saldo('BCA'), 600000);
    db.prepare("INSERT INTO transaksi (tanggal, tipe, jumlah, dompet_id, kategori_id) VALUES ('2026-01-20','keluar',300000,2,?)").run(lain(db, 'keluar'));
    impor.simpan([berkas('jago', [b('2026-01-03', 'masuk', 5000, 'Bunga')], 5000)]);
    assert.equal(saldo('BCA'), 300000);
  });
});

test('kata dana dan e-wallet orang lain tidak diam-diam dianggap akun sendiri', (t) => {
  const { impor } = mulai(t);
  const h = impor.pratinjau([berkas('bca', [b('2026-01-03', 'keluar', 1000000, 'PEMBELIAN REKSA DANA BIBIT'), b('2026-01-04', 'keluar', 75000, 'TRSF SHOPEEPAY 089999999999 SITI')])]);
  assert.deepEqual(h.baris.map((x) => [x.jenis, x.ragu]), [['keluar', false], ['transfer', true]]);
  assert.ok(!daftarDompetNama(h).includes('DANA'));
});

/* Tata letak asli penerbit, dengan isi tiruan. */
const JAGO_ASLI = () => pdf([[[20, 800, 'Monthly Statements - January 2026'], [20, 770, 'BUDI CONTOH / 100000000001'], [20, 740, 'Ending balance on 31 Jan 2026'], [-290, 740, '80.500,00'],
  [20, 700, 'Main Pocket'], [318, 700, 'Previous Balance'], [-560, 700, '1.000,00'], [20, 685, 'Pocket ID 100000000001'],
  [20, 655, 'Pocket is created on 01 Jul 2025. Currency In IDR.'], [318, 655, 'Closing Balance'], [-560, 655, '11.000,00'],
  [24, 620, '02 Jan 2026'], [86, 620, 'GoPay Tabungan'], [186, 620, 'Pocket Money Out'], [-481, 620, '+10.000,00'], [-568, 620, '11.000,00'], [24, 610, '01:43'], [86, 610, 'Movement between Pockets'],
  [20, 560, 'GoPay Tabungan'], [318, 560, 'Previous Balance'], [-560, 560, '100.000,00'], [20, 545, 'Pocket ID 100000000002'],
  [20, 515, 'Pocket is created on 01 Jul 2025. Currency In IDR.'], [318, 515, 'Closing Balance'], [-560, 515, '69.500,00'],
  [24, 480, '02 Jan 2026'], [86, 480, 'Main Pocket'], [186, 480, 'Pocket Money Out'], [-481, 480, '-10.000,00'], [-568, 480, '90.000,00'], [24, 470, '01:43'], [86, 470, 'Movement between Pockets'],
  [24, 450, '03 Jan 2026'], [86, 450, 'GoPay Tabungan'], [186, 450, 'Payment with Jago Pay'], [290, 450, '004 - GoPay - Generic'], [-481, 450, '-20.500,00'], [-568, 450, '69.500,00'], [24, 440, '10:23'], [86, 440, 'A120260103000000ABCDEFID-1'], [290, 440, 'Jago payment'],
  [103, 30, 'PT Bank Jago Tbk is licensed'], [500, 30, 'www.jago.com']]]);
const GOPAY_ASLI = () => pdf([[[100, 800, 'E-statement'], [330, 800, 'Periode transaksi : 1 Januari 2026 - 31 Januari 2026'], [25, 770, 'Budi Contoh'], [25, 750, '+6281234567890'],
  [21, 700, 'Tanggal'], [95, 700, 'Transaksi'], [267, 700, 'ID transaksi'], [381, 700, 'Metode pembayaran'], [507, 700, 'Jumlah'],
  [21, 670, '04/01/2026'], [95, 670, 'Bakso Contoh'], [267, 670, '0920260104000000XY'], [396, 670, 'GoPay Later'], [-576, 670, '-Rp15.000'], [21, 659, '12:00'], [267, 659, 'ZZID'],
  [21, 625, '03/01/2026'], [95, 625, 'Alfagift'], [267, 625, 'A120260103000000AB'], [396, 625, 'Tabungan by Jago'], [-576, 625, '-Rp20.600'], [21, 614, '10:23'], [267, 614, 'CDEFID'],
  [21, 580, '02/01/2026'], [95, 580, 'Ditransfer ke Budi Contoh'], [267, 580, '04202601020000001AB'], [396, 580, 'Tabungan by Jago'], [-576, 580, '-Rp10.000'], [21, 569, '01:43'], [267, 569, 'QQID']]]);

test('GoPay dan Jago yang memuat transaksi sama dihitung sekali, dengan urutan apa pun', async (t) => {
  const [jago, gopay] = [await bacaStatement(JAGO_ASLI(), 'a.pdf'), await bacaStatement(GOPAY_ASLI(), 'b.pdf')];
  assert.deepEqual([jago.penyedia, jago.cocok, jago.saldo_akhir, jago.saldo_lain, jago.pemilik.nomor], ['jago', true, 11000, { gopay: 69500 }, { 100000000001: 'jago', 100000000002: 'gopay' }]);
  assert.deepEqual([gopay.penyedia, gopay.baris.length, gopay.baris.at(-1).lewat], ['gopay', 3, 'later']);
  for (const isi of [[[jago, gopay]], [[jago], [gopay]], [[gopay], [jago]]]) {
    const { db, impor, arus, saldo } = mulai(t, '');
    for (const kali of isi) impor.simpan(kali.map((x) => ({ ...x, dompet_id: null })));
    assert.deepEqual(arus(), ['GoPay>Jago 10000', 'keluar GoPay 20500']);
    assert.deepEqual([saldo('Jago'), saldo('GoPay')], [11000, 69500]);
    const [x] = daftarTransaksi(db).filter((y) => y.tipe === 'keluar');
    assert.deepEqual([x.catatan, x.kategori], ['Alfagift', 'Belanja']);
  }
});

test('nama pemilik dikenali dari e-statement, orang lain tidak dianggap akun sendiri', (t) => {
  const { impor, arus } = mulai(t, '');
  const punya = { nama: 'BUDI SANTOSO CONTOH', nomor: { 901000000001: 'seabank' } };
  const h = impor.simpan([
    { ...berkas('bca', [b('2026-01-05', 'keluar', 50000, 'TRSF E-BANKING DB BUDI SANTOSO CON'), b('2026-01-06', 'masuk', 65000, 'TRSF E-BANKING CR SITI LAIN')], 0), lengkap: true, pemilik: punya },
    berkas('gopay', [b('2026-01-06', 'keluar', 65000, 'Ditransfer ke Budi Santoso'), b('2026-01-05', 'masuk', 50000, 'Isi saldo')]),
    berkas('shopeepay', [b('2026-01-10', 'masuk', 30000, 'Isi Saldo Dari Bank Transfer - Bank BCA'), b('2026-01-11', 'keluar', 20000, 'Kirim ke Bank Ke Bank Lain 90100000000')]),
  ]);
  assert.deepEqual(arus(), ['BCA>GoPay 50000', 'ShopeePay>SeaBank 20000', 'masuk BCA 65000', 'masuk ShopeePay 30000']);
  assert.equal(h.baris.find((x) => x.jumlah === 30000).alasan, 'tidakAda');
  assert.deepEqual(impor.menunggu().map((m) => m.jumlah), [65000]);
});

test('hasil OCR tangkapan layar disusun menjadi mutasi', () => {
  const bar = (y, ...isi) => ({ y, isi: isi.map(([x, s]) => ({ x, s })) });
  const layar = (nominal) => [bar(.1, [.05, 'Riwayat Transaksi']), bar(.2, [.6, 'Metode']),
    bar(.7, [.15, 'Pembayaran'], [.8, nominal]), bar(.75, [.15, 'Shopeefood']), bar(.8, [.15, '07 Novmmber 2026']),
    bar(1, [.15, 'lsi Saldo'], [.8, '+Rp2.500.00O']), bar(1.05, [.15, 'Dani Bank Transfer - Bank Mandin']), bar(1.1, [.15, '06 November 2026'])];
  const h = susunGambar([layar('-Rp51,800'), layar('-Rp51.800')], 'x.jpg', () => null);
  assert.equal(h.penyedia, 'shopeepay');
  assert.deepEqual(h.mutasi.map((m) => [m.tanggal, m.arah, m.sen / 100, m.ket, m.ragu]), [
    ['2026-11-07', 'keluar', 51800, 'Pembayaran ShopeeFood', false], ['2026-11-06', 'masuk', 2500000, 'Isi Saldo Dari Bank Transfer - Bank Mandiri', false]]);
  assert.equal(susunGambar([layar('-Rp51.800'), layar('-Rp57.800')], 'x.jpg', () => null).mutasi[0].ragu, true);
  const d = [bar(.06, [.03, 'BulanIni'], [.67, '-Rp760.700']), bar(.2, [.18, 'Kirim ke Ibu'], [.75, '-Rp112.960']), bar(.25, [.18, '06 Des 2026·10:40']), bar(.4, [.18, 'Terima Uang'], [.76, 'Rp360.350']), bar(.45, [.18, '06 Des2026·10:21'])];
  const dana = susunGambar([d, d], 'foto.jpg', () => null);
  assert.deepEqual([dana.penyedia, dana.mutasi.map((m) => [m.arah, m.jam]), !!dana.catatan], ['dana', [['keluar', '10:40'], ['masuk', '10:21']], true]);
});

test('biaya admin yang memuat nomor HP sendiri tetap pengeluaran', (t) => {
  const { impor, arus } = mulai(t);
  impor.simpan([berkas('mandiri', [
    b('2026-01-14', 'keluar', 1000, 'Biaya transaksi bank Pembayaran ShopeePay 893081234567890'),
    b('2026-01-14', 'keluar', 50000, 'Pembayaran ShopeePay 893081234567890'),
  ])]);
  assert.deepEqual(arus(), ['Mandiri>ShopeePay 50000', 'keluar Mandiri 1000']);
});

test('sapuan otomatis GoPay ke Tabungan bukan pemasukan dan tidak perlu ditanyakan', (t) => {
  const { impor, arus, saldo } = mulai(t);
  const gopay = berkas('gopay', [b('2026-01-03', 'masuk', 30000, 'Uang masuk GoPay, auto sweep', '04:38'), b('2026-01-04', 'keluar', 10000, 'GoFood')], 50000);
  assert.deepEqual(impor.pratinjau([gopay]).baris.map((x) => [x.jenis, x.alasan]), [['abaikan', 'sapuan'], ['keluar', null]]);
  impor.simpan([gopay]);
  assert.deepEqual([arus(), impor.menunggu(), saldo('GoPay')], [['keluar GoPay 10000'], [], 50000]);
  // Pengirimnya ternyata akun sendiri: tetap dipasangkan, saldo tidak bergeser.
  impor.simpan([berkas('shopeepay', [b('2026-01-03', 'keluar', 30000, 'Transfer ke GoPay', '04:37')])]);
  assert.deepEqual([arus(), saldo('GoPay')], [['ShopeePay>GoPay 30000', 'keluar GoPay 10000'], 50000]);
});

test('riwayat impor menampilkan satu baris per dompet per bulan', (t) => {
  const { impor } = mulai(t);
  const jago = berkas('jago', [b('2026-01-03', 'keluar', 10000, 'Kopi'), { ...b('2026-01-04', 'keluar', 20000, 'GoFood', '10:00'), akun: 'gopay' }]);
  impor.simpan([jago]);
  impor.simpan([berkas('gopay', [b('2026-01-04', 'keluar', 20000, 'Warung', '10:00'), b('2026-01-05', 'keluar', 30000, 'Alfagift', '11:00')])]);
  assert.deepEqual(impor.riwayat().map((r) => [r.dompet, r.banyak]), [['GoPay', 2], ['Jago', 1]]);
});

test('baris Jago yang tidak jelas ditimpa keterangan dari GoPay, bukan ditambah', (t) => {
  const { db, impor, arus } = mulai(t);
  impor.simpan([berkas('jago', [{ ...b('2026-01-04', 'keluar', 20000, 'GoPay - Generic Jago payment', '10:00'), akun: 'gopay' }])]);
  impor.simpan([berkas('gopay', [b('2026-01-04', 'keluar', 20000, 'Alfagift', '10:00')])]);
  assert.deepEqual(arus(), ['keluar GoPay 20000']);
  assert.deepEqual(db.prepare('SELECT ket FROM mutasi').all().map((m) => m.ket), ['Alfagift']);
  assert.deepEqual(impor.riwayat().filter((r) => r.dompet === 'GoPay').map((r) => r.banyak), [1]);
});

test('penerima GoPay yang sudah pernah ditentukan diingat', (t) => {
  const { db, impor, arus } = mulai(t);
  const kirim = (tgl, jumlah, ket) => b(tgl, 'keluar', jumlah, ket, '13:07');
  impor.simpan([berkas('gopay', [kirim('2026-01-04', 65000, 'Ditransfer ke Budi Contoh'), kirim('2026-01-07', 52000, 'Ditransfer ke Budi Contoh Asli')]),
    berkas('seabank', [b('2026-01-07', 'masuk', 52000, 'Gopay Transfer')])]);
  const [m] = impor.menunggu();
  assert.equal(m.jumlah, 65000);
  const hiburan = db.prepare("SELECT id FROM kategori WHERE nama = 'Hiburan'").get().id;
  impor.selesaikan(m.id, { tipe: 'keluar', kategori_id: hiburan });
  // Bulan berikutnya: nama pendek jadi pengeluaran yang sama, nama lengkap ke SeaBank walau e-statement-nya belum ada.
  const h = impor.simpan([berkas('gopay', [kirim('2026-02-04', 70000, 'Ditransfer ke Budi Contoh'), kirim('2026-02-07', 40000, 'Ditransfer ke Budi Contoh Asli'), kirim('2026-02-08', 90000, 'Ditransfer ke Budi Contoh Lain')])]);
  assert.deepEqual(h.baris.map((x) => [x.jenis, x.alasan]), [['keluar', 'ingat'], ['transfer', 'ingat'], ['menunggu', null]]);
  assert.equal(h.baris[0].kategori_id, hiburan);
  // E-statement SeaBank menyusul: tidak digandakan.
  impor.simpan([berkas('seabank', [b('2026-02-07', 'masuk', 40000, 'Gopay Transfer')])]);
  assert.deepEqual(arus(), ['GoPay>SeaBank 40000', 'GoPay>SeaBank 52000', 'keluar GoPay 65000', 'keluar GoPay 70000']);
});

test('Midtrans di Mandiri adalah isi saldo GoPay, biayanya tetap pengeluaran', (t) => {
  const { impor, arus } = mulai(t);
  const h = impor.simpan([berkas('mandiri', [
    b('2026-01-01', 'keluar', 1500, 'Biaya transaksi bank Pembayaran Midtrans 081234567890'),
    b('2026-01-01', 'keluar', 298500, 'Pembayaran Midtrans 081234567890'),
    b('2026-01-09', 'keluar', 100000, 'Pembayaran Midtrans 7788990011'),
  ])]);
  assert.deepEqual(arus(), ['Mandiri>GoPay 100000', 'Mandiri>GoPay 298500', 'keluar Mandiri 1500']);
  assert.deepEqual(h.baris.map((x) => x.ragu), [false, false, true]); // tanpa nomor sendiri: minta dicek
});

test('keluarga, orang lain, dan keterangan umum masuk ke kategorinya, bukan Lainnya', (t) => {
  const { db, impor } = mulai(t);
  impor.simpanSetelan('keluarga', JSON.stringify({ 'Orang Tua': ['sitiibucontoh'], Keluarga: ['rinaadikcontoh'] }));
  const isi = [
    ['bca', 'masuk', 'TRSF E-BANKING CR 0411/FTSCY/WS95031 65000.00 netflix SITI IBU CONTOH', 'Orang Tua'],
    ['bca', 'masuk', 'TRSF E-BANKING CR 0511/FTSCY/WS95031 65000.00 ANDI TEMAN', 'Terima dari orang lain'],
    ['seabank', 'keluar', 'SITI IBU CONTOH BCA 1112223334 Transfer', 'Keluarga'],
    ['seabank', 'keluar', 'RINA ADIK CONTOH SeaBank 901100000001 Transfer', 'Keluarga'],
    ['seabank', 'masuk', 'Bunga Tabungan Bunga', 'Bunga & cashback'],
    ['mandiri', 'masuk', 'Pengkreditan otomatis PEMAGANGAN ANGKATAN 2', 'Gaji'],
    ['mandiri', 'keluar', 'Biaya transfer SITI IBU CONTOH', 'Biaya admin'],
    ['dana', 'keluar', 'Kirim ke Mamah', 'Keluarga'],
    ['dana', 'keluar', 'Claude by Anth', 'Langganan'],
    ['gopay', 'keluar', 'Ditransfer ke Andi Teman', 'Kirim ke orang lain'],
    ['gopay', 'keluar', 'IKATAN ALUMI CONTOH', 'Sosial & donasi'],
    ['gopay', 'keluar', 'TOKO TAK DIKENAL', 'Lainnya'],
  ];
  const akun = [...new Set(isi.map(([p]) => p))];
  impor.simpan(akun.map((p) => berkas(p, isi.flatMap(([q, arah, ket], i) => (q === p ? [b(`2026-01-${String(i + 2).padStart(2, '0')}`, arah, 11000 + i * 1000, ket)] : [])))));
  const nama = new Map(db.prepare('SELECT t.catatan, k.nama FROM transaksi t LEFT JOIN kategori k ON k.id = t.kategori_id').all().map((x) => [x.catatan, x.nama]));
  assert.deepEqual(isi.map(([, , ket]) => [ket, nama.get(ket)]), isi.map(([, , ket, k]) => [ket, k]));
});

test('rekening sendiri yang disamarkan adalah pindah dana, rekening orang lain bukan', (t) => {
  const { impor, arus } = mulai(t);
  impor.simpanSetelan('pemilik', JSON.stringify({ nama: [], nomor: { 901600004321: 'seabank' } }));
  impor.simpan([berkas('shopeepay', [b('2026-01-11', 'keluar', 1300000, 'Penarikan Ke SeaBank *4321'), b('2026-01-12', 'keluar', 200000, 'Penarikan Ke SeaBank *9999')])]);
  assert.deepEqual(arus(), ['ShopeePay>SeaBank 1300000', 'keluar ShopeePay 200000']);
});
