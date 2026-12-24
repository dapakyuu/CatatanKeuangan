// Pembaca untuk tata letak asli tiap penerbit. Dokumen yang tidak dikenali di sini dibaca oleh pengenal kolom umum di estatement.js.
import { kenaliTanggal, kenaliUang, iso } from './estatement.js';

const teksDari = (kata) => kata.map((k) => k.s).join(' ').replace(/\s+/g, ' ').trim();
const teksBaris = (b) => teksDari(b.kata);
const angka = (s) => s.replace(/\D/g, '');
const senDari = (kata) => { const u = kata && kenaliUang(kata.s); return u ? (u.arah === 'keluar' ? -u.sen : u.sen) : null; };

/** Satu transaksi menempati beberapa baris rapat; jarak ke transaksi berikutnya lebih lebar. */
function kelompok(baris, celah) {
  const blok = [];
  for (const b of baris) {
    if (b.y < 45) continue; // kaki halaman
    const a = blok.at(-1)?.at(-1);
    if (a && a.hal === b.hal && a.y - b.y < celah) blok.at(-1).push(b); else blok.push([b]);
  }
  return blok;
}
const lajur = (blok, dari, sampai) => blok.map((b) => teksDari(b.kata.filter((k) => k.x0 >= dari && k.x0 < sampai))).filter(Boolean);
const uangLajur = (blok, dari, sampai) => blok.flatMap((b) => b.kata).find((k) => k.x1 > dari && k.x1 <= sampai && k.x0 > dari - 80 && kenaliUang(k.s));
const jamDari = (teks) => /\b([01]\d|2[0-3]):([0-5]\d)(?::\d{2})?\b/.exec(teks)?.slice(1, 3).join(':') ?? null;
const cari = (baris, pola) => { for (const b of baris) { const m = pola.exec(teksBaris(b)); if (m) return m; } return null; };
function tanggalDari(teks, periode) {
  const d = kenaliTanggal(teks);
  if (!d) return null;
  const [ty, tb] = (periode?.akhir ?? '').split('-').map(Number);
  const thn = d.t ?? (ty ? (d.b > tb ? ty - 1 : ty) : null);
  return thn && iso(thn, d.b, d.h);
}
const dariNilai = (sen) => ({ arah: sen < 0 ? 'keluar' : 'masuk', sen: Math.abs(sen) });

function seabank(baris, periode) {
  const i = baris.findIndex((b) => /NO\. REKENING SEABANK/i.test(teksBaris(b)));
  const nomor = /SEABANK: ?(\d+)/i.exec(teksBaris(baris[i] ?? { kata: [] }))?.[1];
  const mutasi = [];
  for (const blok of kelompok(baris, 20)) {
    const saldo = senDari(uangLajur(blok, 470, 600));
    const [k, m] = [uangLajur(blok, 290, 370), uangLajur(blok, 370, 470)].map(senDari);
    const tanggal = tanggalDari(lajur(blok, 0, 140)[0] ?? '', periode);
    if (!tanggal || saldo === null || (k === null) === (m === null)) continue;
    // "Bunga Tabungan / Bunga": baris terakhir adalah jenis transaksinya.
    mutasi.push({ tanggal, jam: null, ...dariNilai(k === null ? m : -k), saldo, ket: lajur(blok, 140, 290).join(' ') });
  }
  const ringkas = baris.find((b) => /^TABUNGAN [\d.]+ [\d.]+ [\d.]+ [\d.]+$/i.test(teksBaris(b)))?.kata.slice(1).map(senDari);
  return { mutasi, saldoAwal: ringkas?.[0] ?? null, saldoAkhir: ringkas?.[3] ?? null, pemilik: { nama: i > 0 ? teksBaris(baris[i - 1]) : '', nomor: nomor ? { [nomor]: 'seabank' } : {} } };
}

function mandiri(baris, periode) {
  const mutasi = [];
  for (const blok of kelompok(baris, 18)) {
    const kiri = lajur(blok, 45, 120).join(' ');
    const tanggal = tanggalDari(kiri, periode);
    const nilai = senDari(uangLajur(blok, 370, 480));
    const saldo = senDari(uangLajur(blok, 480, 600));
    if (!tanggal || nilai === null || saldo === null) continue;
    mutasi.push({ tanggal, jam: jamDari(kiri), ...dariNilai(nilai), saldo, ket: lajur(blok, 120, 370).join(' ') });
  }
  const nilai = (pola) => { const m = cari(baris, pola); return m && kenaliUang(m[1])?.sen; };
  const nomor = cari(baris, /Account Number : (\d{8,})/)?.[1];
  return {
    mutasi, saldoAwal: nilai(/Initial Balance : ([\d.,]+)/) ?? null, saldoAkhir: nilai(/Closing Balance : ([\d.,]+)/) ?? null,
    pemilik: { nama: cari(baris, /Nama\/Name : (.+?) Periode/)?.[1] ?? '', nomor: nomor ? { [nomor]: 'mandiri' } : {} },
  };
}

function gopay(baris, periode) {
  const mutasi = [];
  for (const blok of kelompok(baris, 20)) {
    const kiri = lajur(blok, 0, 90).join(' ');
    const tanggal = tanggalDari(kiri, periode);
    const nilai = senDari(blok.flatMap((b) => b.kata).findLast((k) => k.x0 > 500 && kenaliUang(k.s)));
    if (!tanggal || nilai === null) continue;
    const metode = lajur(blok, 378, 500).join(' ');
    let ket = lajur(blok, 90, 262).join(' ');
    const va = /\bID\d{6,}[A-Z0-9]+/.exec(ket)?.[0];
    ket = ket.replace(va ?? '', '').trim();
    const bank = /\b(.+) VA\b/.exec(metode)?.[1];
    if (bank) ket += ` dari ${bank}`;
    // Coins adalah poin, bukan uang; GoPay sendiri tidak memasukkannya ke total pemasukan.
    const lewat = /later/i.test(metode) ? 'later' : /coins/i.test(metode) && !/tabungan|saldo| VA\b/i.test(metode) ? 'coins' : null;
    mutasi.push({ tanggal, jam: jamDari(kiri), ...dariNilai(nilai), saldo: null, ket, ref: va ?? lajur(blok, 262, 378).join(''), lewat });
  }
  const nomor = cari(baris, /^\+?(62\d{8,})$/)?.[1];
  const nama = baris.slice(1, 4).map(teksBaris).find((t) => /^[A-Za-z .'-]+$/.test(t));
  return { mutasi, saldoAwal: null, saldoAkhir: null, pemilik: { nama: nama ?? '', nomor: nomor ? { [nomor]: 'gopay' } : {} } };
}

function jago(baris, periode) {
  const mutasi = [];
  const nomor = {};
  const kurs = {};
  for (const b of baris) { const m = /\b1 ([A-Z]{3}) ([\d.]+,\d{2})$/.exec(teksBaris(b)); if (m) kurs[m[1]] = kenaliUang(m[2]).sen / 100; }
  const kantong = [];
  let kini = null;
  for (const blok of kelompok(baris, 14)) {
    const semua = blok.map(teksBaris);
    const kepala = blok.findIndex((b) => /^Pocket ID \d+/.test(teksBaris(b)));
    const awal = semua.find((t) => /Previous Balance/.test(t));
    if (awal && !/Currency/.test(awal)) {
      kini = { nama: awal.replace(/ Previous Balance.*/, ''), awal: senDari(blok.find((b) => teksBaris(b) === awal).kata.at(-1)), akhir: null, mata: 'IDR', baris: [] };
      kantong.push(kini);
    }
    if (kini && kepala >= 0) {
      const id = /^Pocket ID (\d+)/.exec(semua[kepala])[1];
      // Kantong "GoPay Tabungan" adalah saldo yang tampil di aplikasi GoPay, jadi miliknya dompet GoPay.
      kini.akun = /^go-?pay/i.test(kini.nama) ? 'gopay' : 'jago';
      nomor[id] = kini.akun;
    }
    const tutup = kini && blok.find((b) => /Closing Balance/.test(teksBaris(b)) && /Currency In/.test(teksBaris(b)));
    if (tutup) { kini.mata = /Currency In ([A-Z]{3})/.exec(teksBaris(tutup))[1]; kini.akhir = senDari(tutup.kata.at(-1)); continue; }
    if (!kini?.akun) continue;
    const kiri = lajur(blok, 0, 82).join(' ');
    const tanggal = tanggalDari(kiri, periode);
    const uang = blok.flatMap((b) => b.kata).filter((k) => k.x0 > 400 && kenaliUang(k.s));
    if (!tanggal || uang.length < 2) continue;
    const [nilai, saldo] = [senDari(uang[0]), senDari(uang.at(-1))];
    const bersih = (dari, sampai) => lajur(blok, dari, sampai).join(' ').replace(/•+/g, '').replace(/\s+/g, ' ').trim();
    const sumber = bersih(82, 184);
    const jenis = bersih(184, 287).replace(/#ID \S+/, '').replace(/Pocket Management.*/, '').trim();
    const catatan = bersih(287, 425);
    let ket = `${sumber} ${jenis} ${catatan}`;
    let ref = null;
    if (/Jago Pay/.test(jenis)) {
      ref = blok.map((b) => teksDari(b.kata.filter((k) => k.x0 >= 82 && k.x0 < 184))).join('').match(/(A?\d{10,}[A-Za-z0-9]*ID)-\d+$/)?.[1] ?? null;
      ket = catatan.replace(/^\d{3}( -)? /, '').replace(/#F-\d+/, '').replace(/\bID\d{6,}[A-Z0-9]+/, '').replace(/\b0?\d{10,}\b/, '').replace(/GO-FOOD ?/, 'GoFood ').replace(/\s+/g, ' ').replace(/[\s-]+$/, '').trim();
    } else if (/^Deposit from GoPay/.test(sumber)) {
      ref = /\bID\d{6,}[A-Z0-9]+/.exec(catatan)?.[0] ?? null;
      ket = `Uang masuk GoPay, ${catatan.replace(ref ?? '', '').trim()}`;
    } else if (/Movement between Pockets/.test(sumber)) {
      const lain = sumber.replace(/ ?Movement between Pockets/, '');
      ket = `Pindah kantong ${nilai < 0 ? 'ke' : 'dari'} ${lain}${kini.akun === 'gopay' ? ' Jago' : ''}`;
    } else if (/^(Loan Repayment|Interest|Tax on Interest)/.test(jenis)) ket = jenis.replace(/^(.+) \1$/, '$1');
    kini.baris.push({ tanggal, jam: jamDari(kiri), ...dariNilai(nilai), saldo, ket: ket.trim(), ref, akun: kini.akun, kantong: kini.nama });
  }

  // Beli valas: rupiahnya keluar dari satu kantong dan masuk ke kantong valas, lalu belanja valas dihitung dengan kurs belinya.
  const rupiah = kantong.filter((k) => k.mata === 'IDR').flatMap((k) => k.baris);
  let ragu = false;
  for (const k of kantong.filter((x) => x.mata !== 'IDR')) {
    const beli = [];
    for (const m of k.baris) {
      const r = m.arah === 'masuk' && rupiah.find((x) => !beli.some((y) => y.r === x) && x.arah === 'keluar' && x.tanggal === m.tanggal && x.jam === m.jam && x.ket.startsWith(`${k.mata} `));
      if (r) beli.push({ m, r, asing: m.sen });
    }
    const kursBeli = beli.length ? beli.reduce((n, x) => n + x.r.sen, 0) / beli.reduce((n, x) => n + x.asing, 0) : kurs[k.mata];
    if (!kursBeli && k.baris.length) { ragu = true; k.baris = []; }
    for (const m of k.baris) {
      const b = beli.find((x) => x.m === m);
      if (b) {
        m.sen = b.r.sen;
        m.ket = `Beli ${k.mata} dari Kantong ${b.r.kantong}`;
        b.r.ket = `Beli ${k.mata} ke Kantong Jago ${k.nama}`;
      } else {
        m.ket += ` (${k.mata} ${(m.sen / 100).toLocaleString('id-ID')})`;
        m.sen = Math.round(m.sen * kursBeli / 100) * 100;
      }
    }
    k.akhirRp = Math.round((k.akhir ?? 0) * (kurs[k.mata] ?? 0));
  }
  for (const k of kantong) mutasi.push(...k.baris);
  const saldo = {};
  for (const k of kantong) saldo[k.akun] = (saldo[k.akun] ?? 0) + (k.mata === 'IDR' ? k.akhir ?? 0 : k.akhirRp);
  const total = kenaliUang(cari(baris, /^Ending balance on .+ ([\d.,]+)$/)?.[1] ?? '')?.sen ?? null;
  // Tiap kantong diperiksa sendiri terhadap saldo berjalannya, lalu jumlah semuanya terhadap saldo total.
  const pas = kantong.every((k) => {
    if (k.mata !== 'IDR') return true;
    let s = k.awal;
    for (const m of k.baris) { s += m.arah === 'masuk' ? m.sen : -m.sen; if (Math.abs(s - m.saldo) > 1) return false; }
    return Math.abs(s - k.akhir) <= 1;
  });
  const jumlah = Object.values(saldo).reduce((a, b) => a + b, 0);
  const pemilik = cari(baris, /^([A-Z .'-]+) \/ (\d{8,})$/);
  return {
    mutasi: mutasi.sort((a, b) => a.tanggal.localeCompare(b.tanggal) || (a.jam ?? '').localeCompare(b.jam ?? '')),
    saldo, cocok: !ragu && kantong.length > 0 && pas && total !== null && Math.abs(jumlah - total) <= 100, pemilik: { nama: pemilik?.[1] ?? '', nomor },
  };
}

export const TATA = { seabank, mandiri, gopay, jago };

export function pemilikBca(baris) {
  const b = baris.find((x) => /NO\. REKENING : \d+/.test(teksBaris(x)));
  const m = b && /^(.*?) ?NO\. REKENING : (\d+)/.exec(teksBaris(b));
  return { nama: m?.[1] ?? '', nomor: m ? { [m[2]]: 'bca' } : {} };
}

/* ---------- Tangkapan layar ---------- */
const KATA = ['Mandiri', 'SeaBank', 'Shopee', 'ShopeePay', 'ShopeeFood', 'SPayLater', 'Marketplace', 'Transfer', 'Diterima', 'Pembayaran', 'Penarikan', 'Pulsa', 'Cashback', 'Kirim', 'Saldo', 'Listrik', 'Nomor'];
function selisih(a, b) {
  let lalu = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const kini = [i];
    for (let j = 1; j <= b.length; j++) kini[j] = Math.min(lalu[j] + 1, kini[j - 1] + 1, lalu[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    lalu = kini;
  }
  return lalu[b.length];
}
/** Kata baku aplikasi yang salah satu dua hurufnya dibetulkan; nama toko dan orang dibiarkan. */
const rapikan = (teks) => teks
  .replace(/^[Il1ì]*[sS][il1ì] ?Sal?do/i, 'Isi Saldo').replace(/^(Dani|Darn|Dan|Dar|Oari)\b/, 'Dari').replace(/\b(Ban[a-z]?k|gank|Bark|Bsnk)\b/gi, 'Bank')
  .replace(/[A-Za-z]{5,}/g, (k) => KATA.find((b) => b[0].toLowerCase() === k[0].toLowerCase() && Math.abs(b.length - k.length) <= 2 && selisih(k.toLowerCase(), b.toLowerCase()) <= (b.length > 5 ? 2 : 1)) ?? k);

function uangGambar(teks) {
  const m = /^[^\w+\-−–]?\s*([+\-−–])?\s*R[pP]\s*([\d.,\sOoIl]+)$/.exec(teks.trim());
  if (!m) return null;
  const isi = m[2].replace(/[Oo]/g, '0').replace(/[Il]/g, '1').trim();
  const nilai = Number(angka(isi));
  return { jumlah: nilai, tanda: m[1] === '+' ? 'masuk' : m[1] ? 'keluar' : null, rapi: nilai > 0 && /^\d{1,3}(?:[.,\s]+\d{3})*$/.test(isi) };
}
function tanggalGambar(teks) {
  const m = /(\d{1,2})\s*([A-Za-z]{3})[a-z ]*\.?\s*(20\d{2})/.exec(teks);
  return m && kenaliTanggal(`${m[1]} ${m[2]} ${m[3]}`);
}

function entriGambar(baris) {
  const entri = [];
  let kini = null;
  for (const b of baris) {
    const nominal = b.isi.find((k) => k.x > .6 && uangGambar(k.s));
    const kata = b.isi.filter((k) => k !== nominal && k.x >= .13 && k.x < .7);
    if (nominal) { kini = { y: b.y, uang: uangGambar(nominal.s), teks: [], tgl: null, jam: null }; entri.push(kini); }
    if (!kini) continue;
    const teks = kata.map((k) => k.s).join(' ');
    const tgl = !nominal && tanggalGambar(teks);
    if (tgl) { if (!kini.tgl) Object.assign(kini, { tgl, jam: jamDari(teks.replace(/\s/g, ' ')) }); } else if (teks && !kini.tgl) kini.teks.push(teks);
  }
  return entri;
}

/** Hasil dua kali baca -> mutasi. Baris yang bacaannya berbeda ditandai `ragu`. */
export function susunGambar([a, b], nama, tanda) {
  const mentah = a.map((x) => x.isi.map((k) => k.s).join(' ')).join('\n');
  const [semua, banding] = [entriGambar(a), entriGambar(b)];
  const isi = semua.filter((e) => e.tgl);
  if (!isi.length) return null;
  const penyedia = /riwayat ?transaksi[\s\S]*metode/i.test(mentah) || /spaylater/i.test(mentah) ? 'shopeepay'
    : /bulan ?ini/i.test(mentah) && /\d{1,2} ?[A-Z][a-z]{2} ?20\d{2} ?[·•.]/.test(mentah) ? 'dana' : tanda(nama.replace(/[_-]/g, ' '));
  const tahun = Map.groupBy(isi, (e) => e.tgl.t);
  const modus = [...tahun].sort((x, y) => y[1].length - x[1].length)[0][0];
  const pakaiPlus = [...isi, ...banding].some((e) => e.uang.tanda === 'masuk');
  const mutasi = isi.map((e) => {
    const p = banding.find((x) => Math.abs(x.y - e.y) < .06);
    const arah = [e, p].map((x) => x?.uang.tanda).find(Boolean) ?? (pakaiPlus ? 'keluar' : 'masuk');
    const thn = Math.abs(e.tgl.t - modus) <= 1 ? e.tgl.t : modus;
    const beda = !p || !e.uang.rapi || p.uang.jumlah !== e.uang.jumlah || (p.tgl && (p.tgl.h !== e.tgl.h || p.tgl.b !== e.tgl.b))
      || (arah === 'masuk' ? /^(kirim|pembayaran|penarikan|pulsa|listrik)/i : /^(isi saldo|terima|transfer diterima|cashback)/i).test(rapikan(e.teks[0] ?? ''));
    return { tanggal: iso(thn, e.tgl.b, e.tgl.h), jam: e.jam, arah, sen: e.uang.jumlah * 100, saldo: null, ket: e.teks.map(rapikan).join(' '), ragu: !!beda };
  }).filter((m) => m.tanggal && m.sen);
  // DANA menulis jumlah bersih bulan itu di atas daftar; bila tidak sama, daftarnya terpotong.
  const kepala = semua.find((e) => !e.tgl && e.y < isi[0].y);
  const bersih = mutasi.reduce((n, m) => n + (m.arah === 'masuk' ? m.sen : -m.sen), 0) / 100;
  const nilaiKepala = kepala && (kepala.uang.tanda === 'keluar' ? -1 : 1) * kepala.uang.jumlah;
  const catatan = penyedia === 'dana' && kepala && nilaiKepala !== bersih ? 'Gambar ini hanya memuat sebagian transaksi bulan itu. Geser layarnya, lalu ambil gambar sisanya juga.' : null;
  return { penyedia, mutasi, catatan };
}
