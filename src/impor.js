// Mengubah mutasi e-statement menjadi transaksi.
// Aturan utama: uang yang berpindah antar akun sendiri dicatat sebagai transfer, bukan pemasukan atau pengeluaran.
import { PENYEDIA } from './estatement.js';
import { buatBatal } from './batal.js';
import { daftarDompet, daftarKategori } from './db.js';

const WARNA = ['biru', 'oranye', 'aqua', 'kuning', 'magenta', 'hijau', 'ungu', 'merah'];
const BIAYA_MAKS = 10000;
const POLA_TOPUP = /top ?-?up|isi (saldo|ulang)|cash ?in|pengisian saldo|^pembayaran midtrans\b/i;
const POLA_BELANJA = /\bQRIS?\b|pembayaran|payment|\bbayar\b|belanja|merchant|kartu debit|debit card|\bbunga\b|interest|\bbiaya\b|\bfee\b|\badm(in)?\b|pajak|\btax\b|\bgaji\b|salary|payroll|cash ?back|refund|pengembalian/i;
const POLA_BUKAN_TRANSFER = /\bQRIS?\b|kartu debit|debit card|\bbiaya\b|\bbunga\b|pajak/i;
const POLA_KIRIM = /tra?ns?fe?r|\btrsf\b|\btrf\b|kirim|BI-?FAST|\bRTOL\b|switching/i;
const POLA_GAJI = /\bgaji\b|salary|payroll/i;
// Gaji dan biaya admin bisa memuat nama atau nomor pemilik, tetapi bukan pindah dana.
const POLA_BUKAN_MILIK = /\bgaji\b|salary|payroll|^biaya\b/i;
const POLA_TARIK = /tarik(an)? (tunai|atm)|penarikan tunai|tarikan|cash withdrawal|\bATM withdrawal/i;
const POLA_KANTONG = /kantong|pocket/i;
const POLA_PINJAMAN = /pinjaman|pinjol|loan|pay ?later|adakami|kredivo|akulaku|easycash/i;
// Format yang selalu menuliskan nama lawannya. Bila namanya bukan pemilik, uangnya dari atau ke orang lain.
const POLA_BERNAMA = /TRSF E-BANKING CR|^Ditransfer ke |^Transfer (dari|ke) BANK MANDIRI|\b(BCA|MANDIRI|SeaBank|BRI|BNI) \d{8,} Transfer$/i;
// Saldo GoPay yang disapu otomatis ke GoPay Tabungan by Jago. Keduanya dompet GoPay, jadi saldonya tidak berubah.
const POLA_TANPA_ASAL = /auto sweep/i;
// GoPay menulis nama lengkap akun penerimanya, jadi nama yang sama persis berarti akun yang sama.
const POLA_PENERIMA = /^Ditransfer ke /;
// Keterangan Jago yang tidak menyebut tokonya; e-statement GoPay lebih jelas.
const POLA_UMUM = /GoPay - Generic|GoPay Bank Transfer/i;

const POLA_ORANG = new RegExp(`${POLA_BERNAMA.source}|^(kirim ke|terima dari|TRSF E-BANKING DB .*FTSCY) `, 'i');
const POLA_KELUARGA = /^(kirim ke|terima dari) (mam[ai]h?|ibu|pap[ai]h?|ayah|bapak|adi[kq]|kakak)$/i;

const TEBAKAN = {
  keluar: [
    ['Bayar pinjaman', POLA_PINJAMAN],
    ['Biaya admin', /\bbiaya\b|\badm(in)?\b|\bfee\b|pajak bunga|tax on interest|materai/i],
    ['Makan & minum', /go-?food|grab-?food|shopee ?food|resto|warung|\bkopi\b|coffee|kfc|mcd|mcdonald|bakso|cafe|kafe|kedai|makan|ayam|bakery|roti|martabak|kebab|jump.?tart/i],
    ['Transportasi', /go-?ride|go-?car|gojek|\bgrab\b|pertamina|spbu|parkir|\btol\b|e-?toll|\bKAI\b|\bMRT\b|transjakarta|blue ?bird|maxim|tiket/i],
    ['Internet & pulsa', /telkomsel|indosat|\bTRI\b|\bXL\b|\baxis\b|smartfren|by\.u|indihome|pulsa|paket data|biznet|myrepublic/i],
    ['Tagihan', /\bPLN\b|\bPDAM\b|bpjs|listrik|\btoken\b/i],
    ['Kesehatan', /apotek|apotik|klinik|rumah sakit|halodoc|kimia farma|\bRSUD?\b/i],
    ['Pendidikan', /universitas|sekolah|kuliah|gramedia|udemy|\bUKT\b|foto ?copy|fotokopi/i],
    ['Langganan', /\bclaude\b|anthropic|chatgpt|openai|netflix|spotify|youtube|disney|icloud|google one/i],
    ['Sosial & donasi', /donasi|zakat|\binfa[qk]\b|sedekah|kitabisa|baznas|ikatan alum/i],
    ['Hiburan', /netflix|spotify|youtube|steam|\bCGV\b|\bXXI\b|disney|\bgame|kurogames|gryphline|hoyoverse|go ?wet|waterpark/i],
    ['Belanja', /tokopedia|shopee(?! ?(pay|food))|lazada|blibli|tiktok|alfamart|alfagift|indomaret|alfamidi|superindo|hypermart|transmart|uniqlo/i],
    ['Kirim ke orang lain', POLA_ORANG],
  ],
  masuk: [['Pinjaman', /pencairan|pinjaman/i], ['Gaji', /\bgaji\b|salary|payroll|\b(pe)?magang(an)?\b/i], ['Bunga & cashback', /\bbunga\b|interest|cash ?back|hadiah kartu/i], ['Terima dari orang lain', POLA_ORANG]],
};

const hari = (t) => Date.parse(`${t}T00:00:00Z`) / 864e5;
const sari = (ket) => ket.toLowerCase().replace(/[^a-z]+/g, ' ').trim();

/** Kata pengenal milik pengguna: nama, nomor rekening, nomor HP. */
export function bacaPengenal(teks) {
  return teks.split(/[,;\n]/).map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 4).map((s) => {
    const angka = s.replace(/[\s.+-]/g, '');
    // Nomor HP bisa tertulis 08…, 628…, atau +628….
    if (/^\d{6,}$/.test(angka)) return { angka: angka.replace(/^(62|0)(?=8)/, '') };
    return { kata: s.replace(/[^a-z0-9]+/g, ' ').trim() };
  });
}
const memuat = (ket, pengenal) => {
  const kata = ` ${ket.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  const angka = ket.replace(/[\s.+-]/g, '');
  return pengenal.some((p) => (p.angka ? angka.includes(p.angka) : p.pemilik ? memuatPemilik(ket, p.pemilik) : kata.includes(` ${p.kata} `)));
};
/** Nama pemilik rekening, juga bila terpotong ("BUDI SANTOSO CON"), beda spasi, atau disamarkan ("BUDXX SANXXXX"). */
function memuatPemilik(ket, pemilik) {
  const huruf = ket.toLowerCase().replace(/['.-]/g, ' ').split(/[^a-z]+/).filter(Boolean);
  const butuh = Math.min(pemilik.length, 11);
  return huruf.some((_, i) => {
    const s = huruf.slice(i, i + 6).join('');
    let n = 0;
    while (n < s.length && n < pemilik.length && (s[n] === pemilik[n] || (s[n] === 'x' && n > 2))) n++;
    return n >= butuh;
  });
}
/** Nomor rekening di keterangan yang cocok dengan rekening sendiri; satu angka di ujung boleh hilang. */
const cariNomor = (ket, nomor) => {
  const deret = ket.match(/\d{9,}/g) ?? [];
  // "SeaBank *4321": hanya empat angka terakhir yang tertulis, jadi nama banknya juga harus cocok.
  const ujung = ket.match(/\*(\d{4})\b/)?.[1];
  const samar = ujung && Object.entries(nomor).find(([n, id]) => n.endsWith(ujung) && PENYEDIA.find((p) => p.id === id)?.sebut.test(ket));
  if (samar) return samar[1];
  return Object.entries(nomor).find(([n]) => deret.some((d) => d.includes(n) || (d.length >= n.length - 2 && n.startsWith(d.slice(0, n.length - 1)))))?.[1] ?? null;
};

export function buatImpor(db) {
  const satu = (sql, ...p) => db.prepare(sql).get(...p);
  const semua = (sql, ...p) => db.prepare(sql).all(...p);
  const jalan = (sql, ...p) => db.prepare(sql).run(...p);
  const batal = buatBatal(db);

  const setelan = (kunci) => satu('SELECT nilai FROM setelan WHERE kunci = ?', kunci)?.nilai ?? '';
  const simpanSetelan = (kunci, nilai) => jalan('INSERT INTO setelan VALUES (?,?) ON CONFLICT (kunci) DO UPDATE SET nilai = excluded.nilai', kunci, nilai);

  // "Dana Liburan" adalah tabungan pengguna, bukan akun DANA.
  const penyediaDompet = (nama) => PENYEDIA.find((p) => (p.id === 'dana' ? /^dana(\s+(e-?wallet|utama|saya|\d+))?$/i.test(nama.trim()) : p.sebut.test(nama)));
  const dompetPenyedia = (id) => semua('SELECT id, nama FROM dompet ORDER BY id').filter((d) => penyediaDompet(d.nama)?.id === id);

  function buatDompet(penyedia) {
    const p = PENYEDIA.find((x) => x.id === penyedia);
    const warna = WARNA[satu('SELECT COUNT(*) AS n FROM dompet').n % WARNA.length];
    return Number(jalan('INSERT INTO dompet (nama, jenis, warna, saldo_awal) VALUES (?,?,?,0)', p.nama, p.jenis, warna).lastInsertRowid);
  }
  const dompetUntuk = (penyedia) => dompetPenyedia(penyedia)[0]?.id ?? buatDompet(penyedia);

  function kategoriUntuk(tipe, nama) {
    const k = satu('SELECT id FROM kategori WHERE tipe = ? AND nama = ?', tipe, nama);
    if (k) return k.id;
    if (!['Biaya admin', 'Lainnya', 'Pinjaman', 'Bayar pinjaman'].includes(nama)) return null;
    return Number(jalan('INSERT INTO kategori (nama, tipe, warna, ikon) VALUES (?,?,?,?)', nama, tipe, 'ungu', nama === 'Lainnya' ? 'circle-ellipsis' : 'receipt').lastInsertRowid);
  }

  /** Kategori keluarga pengirim atau penerimanya. Setelan "keluarga" berisi { nama kategori: [nama orang tanpa spasi] }. */
  function hubungan(ket) {
    const orang = Object.entries(JSON.parse(setelan('keluarga') || '{}')).find(([, nama]) => nama.some((n) => memuatPemilik(ket, n)));
    return orang?.[0] ?? (POLA_KELUARGA.test(ket.trim()) ? 'Keluarga' : null);
  }

  /** Kategori yang terakhir dipakai untuk keterangan serupa, lalu tebakan dari kata kunci. */
  function tebakKategori(m, ingatan) {
    const lama = ingatan.get(`${m.arah}|${sari(m.ket)}`);
    if (lama && sari(m.ket)) return lama;
    const keluarga = !POLA_BUKAN_MILIK.test(m.ket) && hubungan(m.ket);
    const idKeluarga = keluarga && (kategoriUntuk(m.arah, keluarga) ?? kategoriUntuk(m.arah, 'Keluarga'));
    if (idKeluarga) return idKeluarga;
    for (const [nama, pola] of TEBAKAN[m.arah]) {
      const id = pola.test(m.ket) && kategoriUntuk(m.arah, nama);
      if (id) return id;
    }
    return kategoriUntuk(m.arah, 'Lainnya');
  }

  const catat = (tanggal, tipe, jumlah, dompet, ke, kategori, catatan) => Number(jalan(
    'INSERT INTO transaksi (tanggal, tipe, jumlah, dompet_id, ke_dompet_id, kategori_id, catatan) VALUES (?,?,?,?,?,?,?)',
    tanggal, tipe, jumlah, dompet, ke, kategori, catatan.slice(0, 200)).lastInsertRowid);
  function tautkan(m, transaksi) {
    // Mutasi yang menunggu sudah termasuk di saldo awal; begitu menjadi transaksi, keluarkan dari sana supaya saldo tetap.
    const x = satu('SELECT m.menunggu, EXISTS (SELECT 1 FROM impor i WHERE i.dompet_id = m.dompet_id AND i.saldo_akhir IS NOT NULL AND i.akhir >= m.tanggal) AS bersaldo FROM mutasi m WHERE m.id = ?', m.id);
    if (x.menunggu && x.bersaldo) jalan('UPDATE dompet SET saldo_awal = saldo_awal - ? WHERE id = ?', m.arah === 'masuk' ? m.jumlah : -m.jumlah, m.dompet_id);
    jalan('UPDATE mutasi SET transaksi_id = ?, menunggu = 0 WHERE id = ?', transaksi, m.id);
  }

  const transferSatuSisi = (m, lawan) => tautkan(m, m.arah === 'keluar'
    ? catat(m.tanggal, 'transfer', m.jumlah, m.dompet_id, lawan, null, m.ket)
    : catat(m.tanggal, 'transfer', m.jumlah, lawan, m.dompet_id, null, m.ket));

  /** Akun lawan yang disebut di keterangan. */
  function cariLawan(m) {
    const sendiri = penyediaDompet(satu('SELECT nama FROM dompet WHERE id = ?', m.dompet_id).nama)?.id;
    const pemilik = cariNomor(m.ket, nomorSendiri());
    if (pemilik && pemilik !== sendiri) return [PENYEDIA.find((p) => p.id === pemilik)];
    // E-wallet lebih jelas daripada bank yang hanya menjadi jalurnya, mis. "SEABANK INDONESIA ShopeePay".
    return PENYEDIA.filter((p) => p.id !== sendiri && p.sebut.test(m.ket)).sort((a, b) => (a.jenis === 'E-wallet' ? 0 : 1) - (b.jenis === 'E-wallet' ? 0 : 1));
  }
  const pemilikTersimpan = () => JSON.parse(setelan('pemilik') || '{"nama":[],"nomor":{}}');
  let nomorKini = null;
  const nomorSendiri = () => (nomorKini ??= pemilikTersimpan().nomor);
  /** Nama dan nomor rekening diambil dari kepala e-statement, jadi tidak perlu diketik. */
  function ingatPemilik(berkas) {
    const p = pemilikTersimpan();
    for (const b of berkas) {
      const nama = (b.pemilik?.nama ?? '').toLowerCase().replace(/[^a-z]/g, '');
      if (nama.length >= 6 && !p.nama.includes(nama)) p.nama.push(nama);
      Object.assign(p.nomor, b.pemilik?.nomor);
    }
    simpanSetelan('pemilik', JSON.stringify(p));
    nomorKini = p.nomor;
    return p.nama.map((pemilik) => ({ pemilik }));
  }
  /** Apakah e-statement akun itu yang sudah diimpor pasti memuat tanggal ini. Tepi periodenya tidak dihitung, karena transfer bisa tercatat beda sehari. */
  const tercakup = (dompet, tanggal) => !!satu("SELECT 1 AS ada FROM impor WHERE dompet_id = ? AND cakup IS NOT NULL AND ? BETWEEN date(awal, '+1 day') AND date(cakup, '-1 day')", dompet, tanggal);

  /** Gabungkan dua mutasi menjadi satu transfer; selisih kecil dicatat sebagai biaya admin. */
  function gabungkan(k, m) {
    const lama = [k, m].map((x) => x.transaksi_id).filter(Boolean);
    const asal = lama.map((id) => satu('SELECT * FROM transaksi WHERE id = ?', id));
    const catatan = asal.find((t) => t?.catatan)?.catatan ?? k.ket;
    const id = catat(k.tanggal, 'transfer', m.jumlah, k.dompet_id, m.dompet_id, null, catatan);
    tautkan(k, id);
    tautkan(m, id);
    for (const t of lama) jalan('DELETE FROM transaksi WHERE id = ?', t);
    if (k.jumlah > m.jumlah) catat(k.tanggal, 'keluar', k.jumlah - m.jumlah, k.dompet_id, null, kategoriUntuk('keluar', 'Biaya admin'), `Biaya transfer ke ${satu('SELECT nama FROM dompet WHERE id = ?', m.dompet_id).nama}`);
    return id;
  }

  /** Pasangkan sebanyak mungkin tanpa melepas pasangan yang sudah ada (jalur augmentasi). */
  function pasangkan(keluar, sisi) {
    const milikMasuk = new Map();
    const coba = (k, dilihat) => {
      for (const m of sisi.get(k) ?? []) {
        if (dilihat.has(m)) continue;
        dilihat.add(m);
        if (!milikMasuk.has(m) || coba(milikMasuk.get(m), dilihat)) { milikMasuk.set(m, k); return true; }
      }
      return false;
    };
    for (const k of keluar) coba(k, new Set());
    return [...milikMasuk].map(([m, k]) => [k, m]);
  }

  function terapkan(berkas, pilihan = {}) {
    const pengenal = [...bacaPengenal(setelan('pengenal')), ...ingatPemilik(berkas)];
    const adaPemilik = pengenal.some((p) => p.pemilik);
    const dompetLama = new Set(semua('SELECT id FROM dompet').map((d) => d.id));
    const baru = [];
    const perjelasan = new Set();
    /** Mutasi yang sama tertulis di dua e-statement: ambil keterangan yang lebih jelas. Jumlah dari Jago yang dipakai, karena GoPay ikut menghitung Coins. */
    function perjelas(x, r, dariJago) {
      const ket = dariJago ? (POLA_UMUM.test(r.ket) ? x.ket : r.ket) : POLA_UMUM.test(x.ket) ? r.ket : x.ket;
      const jumlah = dariJago ? r.jumlah : x.jumlah;
      if (ket === x.ket && jumlah === x.jumlah) return;
      perjelasan.add(x.id);
      jalan('UPDATE mutasi SET ket = ?, jumlah = ?, ref = COALESCE(ref, ?) WHERE id = ?', ket, jumlah, r.ref ?? null, x.id);
      if (!x.transaksi_id) return;
      jalan('UPDATE transaksi SET catatan = ? WHERE id = ? AND catatan = ?', ket.slice(0, 200), x.transaksi_id, x.ket.slice(0, 200));
      const lainnya = !x.dikunci && satu("SELECT 1 AS ada FROM transaksi t JOIN kategori k ON k.id = t.kategori_id WHERE t.id = ? AND k.nama = 'Lainnya'", x.transaksi_id);
      if (lainnya) jalan('UPDATE transaksi SET kategori_id = ? WHERE id = ?', tebakKategori({ arah: x.arah, ket }, new Map()), x.transaksi_id);
      if (jumlah !== x.jumlah) jalan("UPDATE transaksi SET jumlah = ? WHERE id = ? AND jumlah = ? AND tipe <> 'transfer'", jumlah, x.transaksi_id, x.jumlah);
    }
    /** Catatan lama yang dulu tidak jelas tujuannya ("GoPay - Generic") dan belum disentuh pengguna digolongkan ulang. */
    function ulangi(x, r) {
      if (x.dikunci || !POLA_UMUM.test(x.ket) || POLA_UMUM.test(r.ket)) return false;
      const t = x.transaksi_id && satu(`SELECT t.id FROM transaksi t JOIN kategori k ON k.id = t.kategori_id WHERE t.id = ? AND t.catatan = ? AND k.nama = 'Lainnya'`, x.transaksi_id, x.ket.slice(0, 200));
      if (!t) return false;
      jalan('DELETE FROM mutasi WHERE id = ?', x.id);
      jalan('DELETE FROM transaksi WHERE id = ?', t.id);
      return true;
    }
    const tanda = new Map(); // id mutasi -> { ragu, sudah, abaikan }
    const beri = (m, isi) => tanda.set(m.id, { ...tanda.get(m.id), ...isi });
    const dobel = [];
    const serupa = [];
    const disamakan = new Set();

    // 1. Simpan mutasi. Yang tanggal, arah, dan jumlahnya sudah ada di akun itu dilewati, juga bila berasal dari berkas berformat lain.
    // Satu berkas Jago memuat dua dompet: Jago sendiri dan Kantong GoPay Tabungan. Jago dibaca lebih dulu karena punya saldo berjalan.
    const imporAwal = satu('SELECT COALESCE(MAX(id), 0) AS n FROM impor').n;
    const bagian = berkas.flatMap((b, i) => {
      const lain = [...new Set([...b.baris.map((r) => r.akun), ...Object.keys(b.saldo_lain ?? {})].filter(Boolean))];
      return [null, ...lain].map((akun) => ({ b, i, akun, isi: b.baris.map((r, n) => ({ r, n })).filter(({ r }) => (r.akun ?? null) === akun), saldo: akun ? b.saldo_lain?.[akun] ?? null : b.saldo_akhir }));
    }).sort((x, y) => (x.b.penyedia === 'jago' ? 0 : 1) - (y.b.penyedia === 'jago' ? 0 : 1));
    bagian.forEach(({ b, i, akun, isi, saldo }) => {
      const dompet = akun ? dompetUntuk(akun) : b.dompet_id ?? dompetUntuk(b.penyedia);
      const akhir = isi.reduce((a, { r }) => (r.tanggal > a ? r.tanggal : a), b.periode.awal);
      const hariIni = new Date().toISOString().slice(0, 10);
      const impor = Number(jalan('INSERT INTO impor (dompet_id, nama, waktu, awal, akhir, saldo_akhir, cakup) VALUES (?,?,?,?,?,?,?)', dompet, b.nama, new Date().toISOString(), b.periode.awal, akhir, saldo, b.lengkap ? (b.periode.akhir < hariIni ? b.periode.akhir : hariIni) : null).lastInsertRowid);
      // Transaksi yang sama di e-statement GoPay dan Jago: nomor transaksinya sama, atau menitnya sama dan selisihnya hanya pembulatan.
      const lewati = new Set();
      const terpakai = new Set();
      serupa[i] ??= 0;
      const lintas = semua('SELECT m.* FROM mutasi m JOIN impor x ON x.id = m.impor_id WHERE m.dompet_id = ? AND m.impor_id <> ?', dompet, impor);
      for (const tepat of [true, false]) {
        for (const { r, n } of isi) {
          if (lewati.has(n)) continue;
          const x = lintas.find((y) => !terpakai.has(y.id) && y.arah === r.arah && (tepat ? r.ref && y.ref === r.ref : y.jam && y.jam === r.jam && y.tanggal === r.tanggal && Math.abs(y.jumlah - r.jumlah) <= 1 && !(y.ref && r.ref)));
          if (!x) continue;
          if (x.impor_id <= imporAwal && akun !== 'gopay' && ulangi(x, r)) { r.jumlah = x.jumlah; terpakai.add(x.id); disamakan.add(dompet); continue; }
          terpakai.add(x.id);
          lewati.add(n);
          if (x.impor_id > imporAwal) serupa[i]++; else dobel[i] = (dobel[i] ?? 0) + 1;
          perjelas(x, r, akun === 'gopay');
        }
      }
      const sudahAda = new Map();
      for (const x of semua('SELECT id, tanggal, arah, jumlah, ket FROM mutasi WHERE dompet_id = ?', dompet)) {
        if (terpakai.has(x.id)) continue;
        const k = `${x.tanggal}|${x.arah}|${x.jumlah}`;
        sudahAda.set(k, [...(sudahAda.get(k) ?? []), sari(x.ket)]);
      }
      // Keterangan yang sama persis dicocokkan lebih dulu, supaya yang ditambahkan memang yang baru.
      for (const persis of [true, false]) {
        isi.forEach(({ r, n }) => {
          const ada = sudahAda.get(`${r.tanggal}|${r.arah}|${r.jumlah}`);
          if (lewati.has(n) || !ada?.length) return;
          const di = persis ? ada.indexOf(sari(r.ket)) : 0;
          if (di < 0) return;
          ada.splice(di, 1);
          lewati.add(n);
          dobel[i] = (dobel[i] ?? 0) + 1;
        });
      }
      dobel[i] ??= 0;
      // Unduhan lama yang isinya sudah ada semua tidak boleh memundurkan saldo.
      const basi = lewati.size === isi.length && satu('SELECT 1 AS ada FROM impor WHERE dompet_id = ? AND id <> ? AND saldo_akhir IS NOT NULL AND akhir >= ?', dompet, impor, akhir);
      if (basi) jalan('UPDATE impor SET saldo_akhir = NULL WHERE id = ?', impor);
      else if (saldo !== null || lewati.size < isi.length) disamakan.add(dompet);
      const bermilik = isi.filter(({ r }) => memuat(r.ket, pengenal)).length;
      // Nama pemilik yang muncul di hampir semua baris tidak membuktikan apa pun.
      const pengenalBerguna = isi.length < 5 || bermilik / isi.length <= .6;
      isi.forEach(({ r, n }) => {
        if (lewati.has(n)) return;
        const id = Number(jalan('INSERT INTO mutasi (impor_id, dompet_id, tanggal, jam, arah, jumlah, ket, ref) VALUES (?,?,?,?,?,?,?,?)', impor, dompet, r.tanggal, r.jam ?? null, r.arah, r.jumlah, r.ket, r.ref ?? null).lastInsertRowid);
        const m = { ...r, id, tidakYakin: !!r.ragu, dompet_id: dompet, kunci: `${i}:${n}`, transaksi_id: null, pilih: pilihan[`${i}:${n}`] };
        m.milik = pengenalBerguna && !POLA_BUKAN_MILIK.test(r.ket) && memuat(r.ket, pengenal);
        baru.push(m);
      });
    });
    // Keterangan bisa diperjelas oleh berkas berikutnya di impor yang sama.
    for (const m of baru) {
      Object.assign(m, satu('SELECT ket, jumlah FROM mutasi WHERE id = ?', m.id));
      m.milik ||= !POLA_BUKAN_MILIK.test(m.ket) && perjelasan.has(m.id) && memuat(m.ket, pengenal);
    }
    const belum = () => baru.filter((m) => !m.transaksi_id && !tanda.get(m.id)?.abaikan);
    const segarkan = (m) => { m.transaksi_id = satu('SELECT transaksi_id FROM mutasi WHERE id = ?', m.id).transaksi_id; };
    const jenisDompet = new Map();
    const kenali = (m) => {
      m.milik ||= !POLA_BUKAN_MILIK.test(m.ket) && !!cariNomor(m.ket, nomorSendiri());
      // Lawan yang sudah pasti: pilihan pengguna, atau transfer yang baru punya satu sisi.
      const t = m.transaksi_id && satu("SELECT dompet_id, ke_dompet_id FROM transaksi WHERE id = ? AND tipe = 'transfer'", m.transaksi_id);
      const pasti = m.pilih?.tipe === 'transfer' ? lawanPilihan(m) : t ? (m.arah === 'keluar' ? t.ke_dompet_id : t.dompet_id) : null;
      m.pasti = !!pasti;
      const lawan = pasti ? [] : cariLawan(m);
      m.lawan = lawan[0] ?? null;
      m.lawanDompet = pasti ? [pasti] : lawan.flatMap((p) => dompetPenyedia(p.id)).map((d) => d.id);
      // "Bank Jago" di keterangan bisa berarti Kantong GoPay Tabungan, selama nomornya belum dikenal.
      if ((lawan.some((p) => p.id === 'jago') && !cariNomor(m.ket, nomorSendiri())) || (pasti && t && !m.dikunci && m.pilih?.tipe !== 'transfer' && penyediaDompet(satu('SELECT nama FROM dompet WHERE id = ?', pasti).nama)?.id === 'jago')) {
        m.lawanDompet.push(...dompetPenyedia('gopay').map((d) => d.id).filter((d) => d !== m.dompet_id));
      }
      m.asing = !m.pasti && !m.milik && adaPemilik && POLA_BERNAMA.test(m.ket) && !cariNomor(m.ket, nomorSendiri());
      m.berlawan = m.pasti || !!m.lawan;
      // Nama bank saja bisa berarti rekening orang lain; nama e-wallet atau isi saldo hampir selalu milik sendiri.
      m.bukti = m.pasti || m.milik || m.lawan?.jenis === 'E-wallet' || (m.arah === 'masuk' && jenisDompet.get(m.dompet_id) === 'E-wallet' && (POLA_TOPUP.test(m.ket) || POLA_TANPA_ASAL.test(m.ket)));
    };
    const lawanPilihan = (m) => {
      m.pilih.dompet_id ??= dompetUntuk(m.pilih.penyedia);
      if (m.pilih.dompet_id === m.dompet_id) throw Object.assign(new Error('Dompet asal dan tujuan harus berbeda.'), { pilihan: true });
      return m.pilih.dompet_id;
    };
    for (const d of semua('SELECT id, jenis FROM dompet')) jenisDompet.set(d.id, d.jenis);
    // Penerima bernama sama yang dulu ditetapkan pengguna sebagai pengeluaran diperlakukan sama lagi.
    for (const m of baru) {
      if (m.pilih || !m.milik || m.arah !== 'keluar' || !POLA_PENERIMA.test(m.ket)) continue;
      const x = satu(`SELECT t.tipe, t.kategori_id FROM mutasi l JOIN transaksi t ON t.id = l.transaksi_id
        WHERE l.dikunci = 1 AND l.dompet_id = ? AND l.arah = 'keluar' AND l.ket = ? AND l.id < ? ORDER BY l.id DESC LIMIT 1`, m.dompet_id, m.ket, baru[0].id);
      if (x?.tipe === 'keluar') { m.pilih = x; beri(m, { alasan: 'ingat' }); }
    }
    baru.forEach(kenali);
    for (const m of baru) if (m.pasti) jalan('UPDATE mutasi SET dikunci = 1 WHERE id = ?', m.id);

    // 2. Pilihan pengguna.
    for (const m of baru) {
      if (m.pilih?.tipe === 'abaikan') { beri(m, { abaikan: true }); jalan('UPDATE mutasi SET dikunci = 1 WHERE id = ?', m.id); }
      if (['masuk', 'keluar'].includes(m.pilih?.tipe)) {
        tautkan(m, catat(m.tanggal, m.arah, m.jumlah, m.dompet_id, null, m.pilih.kategori_id, m.ket));
        jalan('UPDATE mutasi SET dikunci = 1 WHERE id = ?', m.id);
        segarkan(m);
      }
    }

    // Poin dan belanja yang dibayar belakangan bukan uang yang keluar masuk akun.
    for (const m of baru) {
      if (!m.lewat || m.pilih) continue;
      beri(m, { abaikan: true, alasan: m.lewat });
      jalan('UPDATE mutasi SET dikunci = 1 WHERE id = ?', m.id);
    }
    // Tagihan yang ditahan lalu dikembalikan pada menit yang sama.
    for (const k of belum().filter((m) => m.arah === 'keluar' && m.jam && !m.pilih)) {
      const toko = (m) => sari(m.ket).split(' ').slice(0, 2).join(' ');
      const m = belum().find((x) => x.arah === 'masuk' && !x.pilih && x.dompet_id === k.dompet_id && x.tanggal === k.tanggal && x.jam === k.jam && x.jumlah === k.jumlah && toko(x) === toko(k) && !k.milik);
      if (m) for (const x of [k, m]) beri(x, { abaikan: true, alasan: 'batal' });
    }

    // 3. Pindah antar Kantong di akun yang sama tidak mengubah saldo akun.
    for (const k of belum().filter((m) => m.arah === 'keluar')) {
      const m = belum().find((x) => x.arah === 'masuk' && x.dompet_id === k.dompet_id && x.tanggal === k.tanggal && x.jumlah === k.jumlah && (POLA_KANTONG.test(x.ket) || POLA_KANTONG.test(k.ket)));
      if (m) for (const x of [k, m]) beri(x, { abaikan: true });
    }

    // 4. Cocokkan dengan transaksi yang sudah dicatat: catatan manual, atau transfer yang baru punya satu sisi.
    for (const m of belum()) {
      const sisi = m.arah === 'masuk' ? "(t.tipe='masuk' AND t.dompet_id=$d OR t.tipe='transfer' AND t.ke_dompet_id=$d)" : "(t.tipe IN ('keluar','transfer') AND t.dompet_id=$d)";
      const t = semua(`SELECT t.id, t.tipe, t.tanggal, t.dompet_id, t.ke_dompet_id, (SELECT COUNT(*) FROM mutasi x WHERE x.transaksi_id = t.id) AS tertaut
        FROM transaksi t WHERE t.jumlah = $j AND ${sisi} AND abs(julianday(t.tanggal) - julianday($t)) <= 3
        AND NOT EXISTS (SELECT 1 FROM mutasi x WHERE x.transaksi_id = t.id AND x.dompet_id = $d)
        ORDER BY abs(julianday(t.tanggal) - julianday($t)), t.id`, { $d: m.dompet_id, $j: m.jumlah, $t: m.tanggal })
        .find((x) => {
          if (Math.abs(hari(x.tanggal) - hari(m.tanggal)) > (x.tertaut ? 3 : 1)) return false;
          if (x.tipe !== 'transfer') return m.pilih?.tipe !== 'transfer';
          const lawan = m.arah === 'masuk' ? x.dompet_id : x.ke_dompet_id;
          return !m.berlawan || m.lawanDompet.includes(lawan);
        });
      if (t) { tautkan(m, t.id); segarkan(m); beri(m, { sudah: true }); }
    }

    // 5. Pasangkan uang keluar di satu akun dengan uang masuk di akun lain.
    if (baru.length) {
      const tgl = baru.map((m) => m.tanggal).sort();
      const lama = semua(`SELECT m.* FROM mutasi m LEFT JOIN transaksi t ON t.id = m.transaksi_id
        WHERE (m.dikunci = 0 AND (m.menunggu = 1 OR t.tipe IN ('masuk','keluar')) OR t.tipe = 'transfer' AND (SELECT COUNT(*) FROM mutasi x WHERE x.transaksi_id = t.id) = 1) AND m.id < ?
        AND julianday(m.tanggal) BETWEEN julianday(?) - 3 AND julianday(?) + 3`, baru[0].id, tgl[0], tgl.at(-1));
      for (const m of lama) { m.milik = !POLA_BUKAN_MILIK.test(m.ket) && memuat(m.ket, pengenal); kenali(m); }
      const idBaru = new Set(baru.map((m) => m.id));
      const bebas = [...lama, ...baru.filter((m) => !['masuk', 'keluar', 'abaikan'].includes(m.pilih?.tipe) && !tanda.get(m.id)?.abaikan && !(m.transaksi_id && satu('SELECT tipe FROM transaksi WHERE id = ?', m.transaksi_id).tipe === 'transfer'))];
      let keluar = bebas.filter((m) => m.arah === 'keluar');
      let masuk = bebas.filter((m) => m.arah === 'masuk');

      const nilaiSisi = (k, m, kuat) => {
        if (k.dompet_id === m.dompet_id || !(idBaru.has(k.id) || idBaru.has(m.id))) return null;
        if (k.asing || m.asing) return null;
        const beda = hari(m.tanggal) - hari(k.tanggal);
        const biaya = k.jumlah - m.jumlah;
        // Akun yang disebut tetap mengikat walau dompetnya belum dibuat.
        if (k.berlawan && !k.lawanDompet.includes(m.dompet_id)) return null;
        if (m.berlawan && !m.lawanDompet.includes(k.dompet_id)) return null;
        const bukti = k.bukti || m.bukti || (k.berlawan && m.berlawan);
        if (kuat) {
          if (!bukti || beda < -1 || beda > 3 || biaya < 0 || biaya > BIAYA_MAKS || (biaya && biaya >= m.jumlah)) return null;
          // Biaya transfer selalu kelipatan 500, dan pengirimnya memang tampak seperti transfer.
          if (biaya && (biaya % 500 || !(k.bukti || k.berlawan || POLA_KIRIM.test(k.ket)))) return null;
          if (POLA_BUKAN_TRANSFER.test(k.ket) && !k.berlawan && !k.milik && !m.pasti) return null;
        } else if (bukti || biaya || beda < 0 || beda > 1 || k.jumlah < 10000 || POLA_BELANJA.test(k.ket) || POLA_BELANJA.test(m.ket)) return null;
        const jamMundur = beda === 0 && k.jam && m.jam && m.jam < k.jam ? 1 : 0;
        return (biaya ? 100 : 0) + Math.abs(beda) * 10 + jamMundur * 5 - (k.lawanDompet.length && m.lawanDompet.length ? 3 : 0);
      };
      // Jumlah persis dulu, baru yang terpotong biaya, terakhir dugaan tanpa petunjuk di keterangan.
      for (const [kuat, persis] of [[true, true], [true, false], [false, true]]) {
        const sisi = new Map();
        const terbaik = new Map();
        const perJumlah = Map.groupBy(masuk, (m) => m.jumlah);
        for (const k of keluar) {
          const calon = (persis ? perJumlah.get(k.jumlah) ?? [] : masuk.filter((m) => m.jumlah < k.jumlah && k.jumlah - m.jumlah <= BIAYA_MAKS))
            .map((m) => [nilaiSisi(k, m, kuat), m]).filter(([n]) => n !== null).sort((a, b) => a[0] - b[0]);
          if (calon.length) { sisi.set(k, calon.map(([, m]) => m)); terbaik.set(k, calon[0][0]); }
        }
        const pasangan = pasangkan([...sisi.keys()].sort((a, b) => terbaik.get(a) - terbaik.get(b)), sisi);
        for (const [k, m] of pasangan) {
          const lamaIkut = [k, m].find((x) => !idBaru.has(x.id));
          if (!kuat && lamaIkut) { // dugaan saja tidak boleh mengubah catatan yang sudah tersimpan
            const x = k === lamaIkut ? m : k;
            beri(x, { ragu: true, kembar: { dompet_id: lamaIkut.dompet_id, tanggal: lamaIkut.tanggal } });
            continue;
          }
          gabungkan(k, m);
          for (const x of [k, m]) { segarkan(x); beri(x, { ragu: !kuat, sudah: false, digabung: !!lamaIkut && !!lamaIkut.transaksi_id }); }
        }
        const terpakai = new Set(pasangan.flat());
        keluar = keluar.filter((x) => !terpakai.has(x));
        masuk = masuk.filter((x) => !terpakai.has(x));
      }
    }

    // 6. Sisanya hanya terlihat dari satu akun.
    const diubah = [];
    const ingatan = new Map(semua(`SELECT m.arah, m.ket, t.kategori_id FROM mutasi m JOIN transaksi t ON t.id = m.transaksi_id
      WHERE t.kategori_id IS NOT NULL AND t.tipe = m.arah ORDER BY m.id`).map((x) => [`${x.arah}|${sari(x.ket)}`, x.kategori_id]));
    const tunai = semua("SELECT id FROM dompet WHERE jenis = 'Tunai' ORDER BY id")[0]?.id;
    /** Akun sendiri yang selama ini selalu menjadi tujuan penerima bernama sama; null bila pernah lebih dari satu. */
    const tujuanBiasa = (m) => {
      if (m.arah !== 'keluar' || !POLA_PENERIMA.test(m.ket)) return null;
      const l = semua(`SELECT DISTINCT t.ke_dompet_id AS ke FROM mutasi l JOIN transaksi t ON t.id = l.transaksi_id
        WHERE t.tipe = 'transfer' AND l.dompet_id = ? AND l.arah = 'keluar' AND l.ket = ? AND l.id < ?`, m.dompet_id, m.ket, baru[0].id);
      return l.length === 1 ? l[0].ke : null;
    };
    for (const m of belum()) {
      const keDompetDigital = m.lawan?.jenis === 'E-wallet' && !(m.arah === 'keluar' && POLA_BELANJA.test(m.ket) && !POLA_TOPUP.test(m.ket));
      const isiSaldo = m.arah === 'masuk' && jenisDompet.get(m.dompet_id) === 'E-wallet' && (POLA_TOPUP.test(m.ket) || POLA_TANPA_ASAL.test(m.ket));
      const biasa = () => tautkan(m, catat(m.tanggal, m.arah, m.jumlah, m.dompet_id, null, tebakKategori(m, ingatan), m.ket));
      if (m.pasti) transferSatuSisi(m, m.lawanDompet[0]);
      else if (m.lawan && !m.milik && (keDompetDigital || isiSaldo) && m.lawanDompet.length && m.lawanDompet.every((d) => tercakup(d, m.tanggal))) {
        // E-statement akun lawannya lengkap dan tidak memuat ini, jadi uangnya dari atau ke akun orang lain.
        biasa();
        beri(m, { ragu: true, alasan: 'tidakAda', lawan: m.lawanDompet[0] });
      } else if (m.lawan && (m.milik || keDompetDigital || isiSaldo)) {
        const calon = dompetPenyedia(m.lawan.id);
        transferSatuSisi(m, calon[0]?.id ?? buatDompet(m.lawan.id));
        // Nama e-wallet saja belum membuktikan akunnya milik sendiri.
        if (calon.length > 1 || (!m.milik && !isiSaldo)) beri(m, { ragu: true });
      } else if (m.arah === 'keluar' && tunai && POLA_TARIK.test(m.ket)) transferSatuSisi(m, tunai);
      else if (m.milik && !m.lawan && tujuanBiasa(m)) {
        transferSatuSisi(m, tujuanBiasa(m));
        beri(m, { alasan: 'ingat' });
      } else if (m.milik || isiSaldo) {
        // Sapuan otomatis tetap ditandai menunggu supaya bisa dipasangkan bila pengirimnya ternyata ada di e-statement lain, tetapi tidak perlu ditanyakan.
        jalan('UPDATE mutasi SET menunggu = 1 WHERE id = ?', m.id);
        if (!m.milik && POLA_TANPA_ASAL.test(m.ket)) beri(m, { abaikan: true, alasan: 'sapuan' });
      } else {
        biasa();
      }
      segarkan(m);
    }
    // Transfer lama yang baru terlihat satu sisi, padahal e-statement akun lawannya kini lengkap dan tidak memuatnya.
    if (baru.length) {
      const sepihak = semua(`SELECT m.*, t.dompet_id AS dari, t.ke_dompet_id AS ke FROM mutasi m JOIN transaksi t ON t.id = m.transaksi_id
        WHERE t.tipe = 'transfer' AND m.dikunci = 0 AND m.id < ? AND (SELECT COUNT(*) FROM mutasi x WHERE x.transaksi_id = t.id) = 1`, baru[0].id);
      for (const m of sepihak) {
        const lawan = m.arah === 'masuk' ? m.dari : m.ke;
        if (memuat(m.ket, pengenal) || !baru.some((x) => x.dompet_id === lawan) || !tercakup(lawan, m.tanggal)) continue;
        const lama = m.transaksi_id;
        tautkan(m, catat(m.tanggal, m.arah, m.jumlah, m.dompet_id, null, tebakKategori(m, ingatan), m.ket));
        jalan('DELETE FROM transaksi WHERE id = ?', lama);
        disamakan.add(lawan);
        diubah.push({ dompet_id: m.dompet_id, lawan, arah: m.arah, jumlah: m.jumlah, tanggal: m.tanggal });
      }
    }
    // Angka dari gambar yang dua kali bacaannya berbeda, kecuali sudah dibuktikan oleh e-statement akun lawannya.
    for (const m of baru) {
      if (m.tidakYakin && !m.pilih && !(m.transaksi_id && satu('SELECT COUNT(*) AS n FROM mutasi WHERE transaksi_id = ?', m.transaksi_id).n > 1)) beri(m, { ragu: true, alasan: 'gambar' });
    }

    // 7. Samakan saldo akun dengan saldo akhir di e-statement terbarunya.
    const sebelum = new Map(semua('SELECT id, saldo_awal FROM dompet').map((d) => [d.id, d.saldo_awal]));
    disamakan.forEach(samakanSaldo);
    const disesuaikan = semua('SELECT id, saldo_awal FROM dompet').filter((d) => dompetLama.has(d.id) && sebelum.get(d.id) !== d.saldo_awal).map((d) => d.id);

    const rinci = db.prepare('SELECT * FROM transaksi WHERE id = ?');
    const dompet = daftarDompet(db);
    return {
      dobel,
      serupa,
      diubah,
      dompet: dompet.map((d) => ({ id: d.id, nama: d.nama, warna: d.warna, jenis: d.jenis, saldo: d.saldo, penyedia: penyediaDompet(d.nama)?.id ?? null, baru: !dompetLama.has(d.id), disesuaikan: disesuaikan.includes(d.id) })),
      kategori: daftarKategori(db),
      baris: baru.sort((x, y) => { const [a, b] = [x, y].map((m) => m.kunci.split(':').map(Number)); return a[0] - b[0] || a[1] - b[1]; }).map((m) => {
        const t = m.transaksi_id && rinci.get(m.transaksi_id);
        const x = tanda.get(m.id) ?? {};
        return {
          kunci: m.kunci, tanggal: m.tanggal, jam: m.jam, arah: m.arah, jumlah: m.jumlah, ket: m.ket, dompet_id: m.dompet_id,
          jenis: x.abaikan ? 'abaikan' : t ? t.tipe : 'menunggu', transaksi: t?.id ?? null, ragu: !!x.ragu, sudah: !!x.sudah, digabung: !!x.digabung, kembar: x.kembar ?? null, alasan: x.alasan ?? null, lawan: x.lawan ?? null,
          kategori_id: t?.kategori_id ?? null, dari: t?.tipe === 'transfer' ? t.dompet_id : null, ke: t?.ke_dompet_id ?? null, dipilih: !!m.pilih,
        };
      }),
    };
  }

  function samakanSaldo(id) {
    const i = satu('SELECT akhir, saldo_akhir FROM impor WHERE dompet_id = ? AND saldo_akhir IS NOT NULL ORDER BY akhir DESC, id DESC LIMIT 1', id);
    if (!i) return;
    // Tanggal menurut akun ini sendiri: transfer akhir bulan bisa baru tercatat esoknya di akun tujuan.
    const { arus } = satu(`SELECT COALESCE(SUM(CASE WHEN t.tipe='masuk' OR t.ke_dompet_id=$d THEN t.jumlah ELSE -t.jumlah END), 0) AS arus
      FROM transaksi t WHERE (t.dompet_id=$d OR t.ke_dompet_id=$d)
      AND COALESCE((SELECT m.tanggal FROM mutasi m WHERE m.transaksi_id=t.id AND m.dompet_id=$d LIMIT 1), t.tanggal) <= $t`, { $d: id, $t: i.akhir });
    // Pindah dana yang masih menunggu belum menjadi transaksi, jadi saldonya dititipkan di saldo awal.
    jalan('UPDATE dompet SET saldo_awal = ? WHERE id = ?', i.saldo_akhir - arus, id);
  }

  function dalamTransaksi(kerja, simpan) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const hasil = kerja();
      db.exec(simpan ? 'COMMIT' : 'ROLLBACK');
      return hasil;
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  return {
    setelan,
    simpanSetelan,
    /** Dijalankan sungguhan lalu dibatalkan, jadi pratinjau selalu sama dengan hasil simpan. */
    pratinjau: (berkas, pilihan) => dalamTransaksi(() => terapkan(berkas, pilihan), false),
    simpan: (berkas, pilihan) => dalamTransaksi(() => batal.catat(() => terapkan(berkas, pilihan)), true),
    terakhir: batal.terakhir,
    batalkan: (waktu) => dalamTransaksi(() => batal.batalkan(waktu), true),
    /** Penyedia yang belum punya dompet, supaya bisa dipilih sebagai lawan. */
    tanpaDompet: () => PENYEDIA.filter((p) => !dompetPenyedia(p.id).length).map(({ id, nama }) => ({ id, nama })),
    menunggu: () => semua(`SELECT m.id, m.tanggal, m.arah, m.jumlah, m.ket, m.dompet_id, d.nama AS dompet
      FROM mutasi m JOIN dompet d ON d.id = m.dompet_id WHERE m.menunggu = 1 ORDER BY m.tanggal DESC, m.id DESC`).filter((m) => !POLA_TANPA_ASAL.test(m.ket)),
    /** Satu baris per dompet per bulan, karena mutasi GoPay bisa datang dari e-statement Jago dan GoPay. */
    riwayat: () => semua(`SELECT d.nama AS dompet, MIN(i.awal) AS awal, MAX(i.akhir) AS akhir, SUM((SELECT COUNT(*) FROM mutasi m WHERE m.impor_id = i.id)) AS banyak
      FROM impor i JOIN dompet d ON d.id = i.dompet_id GROUP BY i.dompet_id, substr(i.awal, 1, 7) ORDER BY MAX(i.id) DESC LIMIT 24`),
    /** Pengguna menentukan sendiri pindah dana yang belum ketemu lawannya. */
    selesaikan: (id, pilih) => dalamTransaksi(() => {
      const m = satu('SELECT * FROM mutasi WHERE id = ? AND menunggu = 1', id);
      if (!m) return false;
      if (pilih.tipe === 'transfer') transferSatuSisi(m, pilih.dompet_id ?? dompetUntuk(pilih.penyedia));
      else tautkan(m, catat(m.tanggal, m.arah, m.jumlah, m.dompet_id, null, pilih.kategori_id, m.ket));
      jalan('UPDATE mutasi SET dikunci = 1 WHERE id = ?', id);
      return true;
    }, true),
  };
}
