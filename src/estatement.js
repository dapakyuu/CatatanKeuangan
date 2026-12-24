// Membaca e-statement (PDF, CSV, XLSX) menjadi daftar mutasi.
// Kolom dikenali dari judul tabelnya, lalu hasilnya diperiksa terhadap saldo berjalan yang tercetak.
import path from 'node:path';
import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';
import { TATA, pemilikBca, susunGambar } from './tata.js';

export class GagalBaca extends Error {
  constructor(pesan, kode = 'baca') { super(pesan); this.kode = kode; }
}

/** Akun yang dikenal. `tanda`: ciri dokumen terbitannya. `sebut`: cara akun lain menuliskannya di keterangan. */
export const PENYEDIA = [
  { id: 'bca', nama: 'BCA', jenis: 'Bank', tanda: /rekening (tahapan|tapres|giro)|tahapan (xpresi|gold)|bank central asia|klikbca|mybca|\bbca\b/i, sebut: /\bBCA\b|BANK CENTRAL ASIA/i },
  { id: 'mandiri', nama: 'Mandiri', jenis: 'Bank', tanda: /bank mandiri|livin/i, sebut: /\bMANDIRI\b|\bLIVIN\b/i },
  { id: 'jago', nama: 'Jago', jenis: 'Bank', tanda: /bank jago|jago\.com/i, sebut: /\bJAGO\b/i },
  { id: 'seabank', nama: 'SeaBank', jenis: 'Bank', tanda: /sea ?bank/i, sebut: /\bSEA ?BANK\b/i },
  // Isi saldo GoPay dari Mandiri tertulis "Pembayaran Midtrans", perusahaan pemroses pembayaran GoPay.
  { id: 'gopay', nama: 'GoPay', jenis: 'E-wallet', tanda: /go-?pay|dompet anak bangsa/i, sebut: /\bGO-?PAY\b|DOMPET ANAK BANGSA|^Pembayaran Midtrans\b/i },
  { id: 'shopeepay', nama: 'ShopeePay', jenis: 'E-wallet', tanda: /shopee ?pay|airpay/i, sebut: /\bSHOPEE ?PAY\b|\bAIRPAY\b/i },
  // "dana" juga kata biasa: "tarik dana", "dana darurat".
  { id: 'dana', nama: 'DANA', jenis: 'E-wallet', tanda: /\bDANA\b(?! (masuk|keluar))|dana\.id|espay/, sebut: /(?<!(pindah|transfer|tarik|penarikan|pemindahan|setor|sumber|kirim|terima|pencairan|pengembalian|reksa)\s)\bdana\b(?!\s+(darurat|masuk|keluar|pensiun|pendidikan|tunai|sosial))|\bESPAY\b/i },
];

const BULAN = { jan: 1, feb: 2, peb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, agt: 8, ags: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, nop: 11, des: 12, dec: 12 };
const NAMA_BULAN = 'jan|feb|peb|mar|apr|mei|may|jun|jul|agu|agt|ags|aug|sep|okt|oct|nov|nop|des|dec';
const POLA_TANGGAL = new RegExp(`^'?(?:(\\d{4})-(\\d{2})-(\\d{2})|(\\d{1,2})[/.-](\\d{1,2})(?:[/.-](\\d{4}|\\d{2}))?|(\\d{1,2})[ -](${NAMA_BULAN})[a-z]*[.,]?(?:[ -](\\d{4}|\\d{2}))?)(?![\\d/:])`, 'i');
export const iso = (t, b, h) => {
  const s = `${t}-${String(b).padStart(2, '0')}-${String(h).padStart(2, '0')}`;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(+d) && d.toISOString().startsWith(s) ? s : null;
};

/** -> { t, b, h, panjang } dengan t null bila tahun tidak tertulis. */
export function kenaliTanggal(teks) {
  const m = POLA_TANGGAL.exec(teks);
  if (!m) return null;
  const [t, b, h] = m[1] ? [m[1], m[2], m[3]] : m[4] ? [m[6], m[5], m[4]] : [m[9], BULAN[m[8].toLowerCase()], m[7]];
  const thn = t ? Number(t) + (String(t).length === 2 ? 2000 : 0) : null;
  if (!iso(thn ?? 2024, Number(b), Number(h))) return null;
  return { t: thn, b: Number(b), h: Number(h), kata: m[0].trim().split(/\s+/).length };
}

const POLA_UANG = /^([+\-−(]?)(?:rp\.?|idr)?([+\-−]?)(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(\)?)(db|cr|d|k)?$/i;
/** Nilai dalam sen, supaya pencocokan saldo tidak kena galat pecahan. */
export function kenaliUang(kata) {
  const m = POLA_UANG.exec(kata);
  if (!m) return null;
  const desimal = /[.,](\d{1,2})$/.exec(m[3]);
  const bulat = (desimal ? m[3].slice(0, desimal.index) : m[3]).replace(/[.,]/g, '');
  const tanda = m[1] === '+' || m[2] === '+' ? 'masuk' : m[1] || m[2] ? 'keluar' : null;
  return { sen: Number(bulat) * 100 + Number((desimal?.[1] ?? '0').padEnd(2, '0')), arah: tanda ?? arahHuruf(m[5]), jelas: /[.,]|rp|idr/i.test(kata) };
}
const arahHuruf = (h) => ({ db: 'keluar', d: 'keluar', cr: 'masuk', k: 'masuk' }[h?.toLowerCase()] ?? null);

/* ---------- Berkas menjadi baris kata berposisi ---------- */
let pdfjs;
async function muatPdfjs() {
  if (pdfjs) return pdfjs;
  // pdf.js memperingatkan soal pustaka gambar yang tidak dibutuhkan untuk membaca teks.
  const { warn, log } = console;
  console.warn = () => {}; console.log = () => {};
  try { pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'); } finally { Object.assign(console, { warn, log }); }
  return pdfjs;
}

async function barisPdf(isi, sandi, lapor) {
  const p = await muatPdfjs();
  const akar = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')).replaceAll('\\', '/');
  const tugas = p.getDocument({
    data: new Uint8Array(isi), password: sandi || undefined, verbosity: 0, isEvalSupported: false,
    cMapUrl: `${akar}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${akar}/standard_fonts/`,
  });
  try {
    const dok = await tugas.promise;
    const semua = [];
    for (let n = 1; n <= dok.numPages; n++) {
      const { items } = await (await dok.getPage(n)).getTextContent();
      const kata = [];
      for (const it of items) {
        if (!it.str?.trim()) continue;
        const [x, y, t] = [it.transform[4], it.transform[5], it.height || Math.abs(it.transform[3]) || 8];
        const lebar = it.width / it.str.length;
        for (const m of it.str.matchAll(/\S+/g)) kata.push({ s: m[0], x0: x + m.index * lebar, x1: x + (m.index + m[0].length) * lebar, y, t });
      }
      kata.sort((a, b) => b.y - a.y || a.x0 - b.x0);
      const baris = [];
      for (const k of kata) {
        const akhir = baris.at(-1);
        if (akhir && Math.abs(akhir.y - k.y) <= Math.max(1.5, k.t * .3)) akhir.kata.push(k); else baris.push({ hal: n, y: k.y, t: k.t, kata: [k] });
      }
      for (const b of baris) {
        b.kata.sort((a, c) => a.x0 - c.x0);
        // Satu kata kadang dipecah menjadi beberapa potong yang menempel.
        b.kata = b.kata.reduce((o, k) => {
          const a = o.at(-1);
          if (a && k.x0 - a.x1 < k.t * .08) { a.s += k.s; a.x1 = Math.max(a.x1, k.x1); } else o.push({ ...k });
          return o;
        }, []);
      }
      semua.push(...baris);
      lapor(n / dok.numPages);
      await new Promise(setImmediate); // beri giliran permintaan lain, termasuk pertanyaan kemajuan
    }
    return semua;
  } catch (e) {
    if (e.name === 'PasswordException') throw new GagalBaca(sandi ? 'Kata sandi PDF salah.' : 'PDF ini dikunci. Isi kata sandinya.', 'sandi');
    if (e instanceof GagalBaca) throw e;
    throw new GagalBaca('PDF tidak bisa dibuka. Unduh ulang berkasnya, lalu coba lagi.');
  } finally { await tugas.destroy(); }
}

const barisTabel = (tabel) => tabel.map((sel, i) => ({
  hal: 1, y: -i * 10, t: 8, tabel: true,
  kata: sel.flatMap((s, k) => String(s ?? '').split(/\s+/).filter(Boolean).map((s2) => ({ s: s2, x0: k * 1000, x1: k * 1000 + 900 }))),
})).filter((b) => b.kata.length);

function barisCsv(isi) {
  const teks = isi.toString('utf8').replace(/^\uFEFF/, '');
  const contoh = teks.split(/\r?\n/).slice(0, 40).join('\n');
  const pemisah = [';', '\t', ','].reduce((a, b) => (contoh.split(b).length > contoh.split(a).length ? b : a));
  const tabel = [[]];
  let sel = '';
  let kutip = false;
  for (let i = 0; i < teks.length; i++) {
    const c = teks[i];
    if (kutip) {
      if (c !== '"') sel += c; else if (teks[i + 1] === '"') { sel += '"'; i++; } else kutip = false;
    } else if (c === '"') kutip = true;
    else if (c === pemisah) { tabel.at(-1).push(sel); sel = ''; } else if (c === '\n') { tabel.at(-1).push(sel); sel = ''; tabel.push([]); } else if (c !== '\r') sel += c;
  }
  tabel.at(-1).push(sel);
  return barisTabel(tabel);
}

async function barisXlsx(isi) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(isi); } catch { throw new GagalBaca('Berkas Excel tidak bisa dibuka.'); }
  const tabel = [];
  wb.worksheets[0]?.eachRow((r) => {
    const sel = [];
    r.eachCell((c, k) => {
      const v = c.value?.result ?? c.value;
      sel[k - 1] = v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'number' ? String(Math.round(v * 100) / 100) : c.text;
    });
    tabel.push(Array.from(sel, (s) => s ?? ''));
  });
  return barisTabel(tabel);
}

/* ---------- Baris menjadi mutasi ---------- */
const JUDUL = [
  ['jumlah', /^(debi?e?t|debit)\s*\/\s*(kredit|credit)/i],
  ['tanggal', /^(tanggal|tgl\.?|date|waktu|posting)\b/i],
  ['saldo', /^(saldo|balance)\b/i],
  ['masuk', /^(kredit|credit|masuk|pemasukan|incoming|in)\b/i],
  ['keluar', /^(debit|debet|keluar|pengeluaran|outgoing|out)\b/i],
  ['jumlah', /^(mutasi|nominal|amount|jumlah)\b/i],
  ['teks', /^(no\.?|keterangan|rincian|transaksi|transaction|deskripsi|description|remarks?|details?|catatan|notes?|cbg|cabang|branch|sumber.*|source.*|tujuan|jenis|tipe|type|status|referensi|reference|ref\.?|id|metode)$/i],
];
const UANG = new Set(['jumlah', 'masuk', 'keluar', 'saldo']);

function kolomJudul(baris) {
  const kolom = [];
  for (const k of baris.kata) {
    const jenis = JUDUL.find(([, p]) => p.test(k.s))?.[0];
    const a = kolom.at(-1);
    if (jenis && !(a && a.jenis === jenis && k.x0 - a.x1 < k.t)) kolom.push({ jenis, x0: k.x0, x1: k.x1 });
    else if (a && (baris.tabel ? k.x0 === a.x0 : k.x0 - a.x1 < baris.t)) a.x1 = k.x1;
    if (!jenis && kenaliUang(k.s)) return null;
  }
  const ada = (j) => kolom.some((k) => k.jenis === j);
  return ada('tanggal') && kolom.length >= 3 && ['jumlah', 'masuk', 'keluar'].some(ada) ? kolom : null;
}

const jarak = (k, c) => Math.min(Math.abs(k.x0 - c.x0), Math.abs(k.x1 - c.x1), Math.abs(k.x0 + k.x1 - c.x0 - c.x1) / 2);
const terdekat = (k, kolom) => kolom.reduce((a, b) => (jarak(k, b) < jarak(k, a) ? b : a));

const RINGKASAN = /^(saldo (awal|akhir|sebelumnya)|mutasi (cr|db|kredit|debi?e?t)|total\b|previous balance|opening balance|initial balance|closing balance|ending balance|current balance|dana (masuk|keluar)\b.*\d)/i;
const SAMPAH = /^(halaman|page)\b|bersambung|otoritas jasa keuangan|\bOJK\b|penjamin simpanan|\bLPS\b|bank indonesia|www\.|call ?center|dokumen ini|this document/i;
const AWAL = /saldo (awal|sebelumnya)|previous balance|opening balance|initial balance/i;
const AKHIR = /saldo akhir|closing balance|ending balance|current balance/i;

function cariPeriode(baris, nama) {
  const teks = baris.map((b) => b.kata.map((k) => k.s).join(' '));
  const tgl = `(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|\\d{1,2}[ -](?:${NAMA_BULAN})[a-z]*(?:[ -]\\d{4})?)`;
  const rentang = new RegExp(`(${tgl})\\s*(?:-|–|s/d|sd|sampai|hingga|to)\\s*(${tgl})`, 'i');
  for (const t of teks) {
    const m = rentang.exec(t);
    const [a, b] = m ? [kenaliTanggal(m[1]), kenaliTanggal(m[2])] : [];
    if (a && b?.t) return { awal: iso(a.t ?? (a.b > b.b ? b.t - 1 : b.t), a.b, a.h), akhir: iso(b.t, b.b, b.h) };
  }
  const bulan = new RegExp(`\\b(${NAMA_BULAN})[a-z]*[ _-]+(20\\d{2})\\b`, 'i');
  for (const t of [...teks.filter((x) => /period/i.test(x)), ...teks, nama]) {
    const m = bulan.exec(t);
    if (m) {
      const b = BULAN[m[1].toLowerCase()];
      return { awal: iso(m[2], b, 1), akhir: iso(m[2], b, new Date(Date.UTC(m[2], b, 0)).getUTCDate()) };
    }
  }
  return null;
}

/** Baris di antara dua mutasi ikut mutasi sebelumnya, kecuali ada celah jelas yang memisahkannya. */
function bagiAntara(atas, antara, bawah) {
  const urut = [atas, ...antara, bawah];
  const celah = urut.slice(1).map((b, i) => (b.hal === urut[i].hal ? urut[i].y - b.y : Infinity));
  const nyata = celah.filter(Number.isFinite);
  if (!nyata.length || nyata.length < celah.length) return null;
  const maks = Math.max(...nyata);
  return maks > Math.min(...nyata) * 1.25 ? celah.indexOf(maks) : antara.length;
}

function susunMutasi(baris, periode) {
  let kolom = null;
  const adaJudul = baris.some((b) => kolomJudul(b));
  const halamanBerjudul = new Set(baris.filter((b) => kolomJudul(b)).map((b) => b.hal));
  const isi = [];
  let mulai = !adaJudul;
  let hal = 0;
  let saldoAwal = null;
  let saldoAkhir = null;
  for (const b of baris) {
    if (b.hal !== hal) { hal = b.hal; if (halamanBerjudul.has(hal)) mulai = false; }
    const judul = kolomJudul(b);
    if (judul) { if (!mulai || !kolom) kolom = judul; mulai = true; isi.push({ batas: true }); continue; }
    const teks = b.kata.map((k) => k.s).join(' ');
    const uang = [];
    b.kata.forEach((k, i) => {
      const u = kenaliUang(k.s);
      if (!u) return;
      const lalu = b.kata[i - 1]?.s ?? '';
      const lanjut = /^(db|cr|d|k)$/i.test(b.kata[i + 1]?.s ?? '') && arahHuruf(b.kata[i + 1].s);
      const tanda = /^[+](rp\.?|idr)?$/i.test(lalu) ? 'masuk' : /^[-−](rp\.?|idr)?$/i.test(lalu) ? 'keluar' : null;
      uang.push({ ...u, i, x0: k.x0, x1: k.x1, arah: u.arah ?? tanda ?? (lanjut || null), jelas: u.jelas || /^[+\-−]?(rp\.?|idr)$/i.test(lalu), ikut: [/^[+\-−]?(rp\.?|idr)$|^[+\-−]$/i.test(lalu) ? i - 1 : -1, i, lanjut ? i + 1 : -1] });
    });
    const tglKolom = kolom?.find((k) => k.jenis === 'tanggal');
    let tgl = null;
    for (let i = 0; i < Math.min(b.kata.length, 4) && !tgl; i++) {
      if (tglKolom && (b.tabel ? b.kata[i].x0 !== tglKolom.x0 : Math.abs(b.kata[i].x0 - tglKolom.x0) > 45)) continue;
      if (!tglKolom && i > 1) break;
      const d = kenaliTanggal(b.kata.slice(i, i + 3).map((k) => k.s).join(' '));
      if (d) tgl = { ...d, dari: i, sampai: i + d.kata };
    }
    const polos = tgl ? b.kata.slice(tgl.sampai).map((k) => k.s).join(' ') : teks;
    if (AWAL.test(polos) && uang.length) saldoAwal ??= uang.at(-1).sen;
    if (AKHIR.test(teks) && !tgl && uang.length) saldoAkhir = uang.find((u) => u.jelas)?.sen ?? uang.at(-1).sen;
    if (RINGKASAN.test(polos)) { isi.push({ batas: true }); continue; }
    if (!mulai || SAMPAH.test(teks)) continue;

    const nilai = {};
    const pakai = new Set();
    const calon = kolom ? uang : uang.filter((u) => u.jelas && !(tgl && u.i >= tgl.dari && u.i < tgl.sampai)).slice(-2);
    calon.forEach((u, n) => {
      const jenis = kolom ? terdekat(u, kolom).jenis : ['jumlah', 'saldo'][n];
      if (!UANG.has(jenis) || (tgl && u.i >= tgl.dari && u.i < tgl.sampai)) return;
      nilai[jenis] = u;
      u.ikut.forEach((i) => pakai.add(i));
    });
    let jam = null;
    const sisa = b.kata.filter((k, i) => {
      if (pakai.has(i) || (tgl && i >= tgl.dari && i < tgl.sampai)) return false;
      const j = /^(\d{2})[:.](\d{2})([:.]\d{2})?,?$/.exec(k.s);
      if (j && j[1] < 24 && (!tglKolom || Math.abs(k.x0 - tglKolom.x0) < 90)) { jam = `${j[1]}:${j[2]}`; return false; }
      if (/^(WIB|WITA|WIT)$/.test(k.s)) return false;
      return !(kolom && i === 0 && /^\d{1,4}$/.test(k.s) && (!tglKolom || k.x0 < tglKolom.x0 - 5));
    }).map((k) => k.s).join(' ');
    const inti = ['jumlah', 'masuk', 'keluar'].find((j) => nilai[j]?.sen > 0);
    isi.push({ hal: b.hal, y: b.y, tabel: b.tabel, tgl, jam, teks: sisa, inti: inti && { ...nilai[inti], arah: { masuk: 'masuk', keluar: 'keluar' }[inti] ?? nilai[inti].arah }, saldo: nilai.saldo?.sen ?? null, minus: nilai.saldo?.arah === 'keluar' });
  }

  // Kelompokkan baris keterangan ke mutasi terdekatnya.
  const jangkar = isi.flatMap((b, i) => (b.inti ? [i] : []));
  const blok = jangkar.map((i) => ({ inti: isi[i], baris: [isi[i]] }));
  let terpusat = false;
  const tunda = [];
  jangkar.forEach((a, n) => {
    const berikut = jangkar[n + 1] ?? isi.length;
    const antara = isi.slice(a + 1, berikut);
    if (isi[a].tabel) return;
    const batas = antara.findLastIndex((b) => b.batas);
    if (batas >= 0 || n === jangkar.length - 1) {
      const awal = batas >= 0 ? antara.slice(0, antara.findIndex((b) => b.batas)) : antara;
      const tinggi = awal.length ? isi[a].y - awal[0].y : 0;
      let y = isi[a].y;
      for (const b of awal) { if (b.hal !== isi[a].hal || y - b.y > tinggi * 2.2) break; blok[n].baris.push(b); y = b.y; }
      if (batas >= 0 && n + 1 < jangkar.length) tunda.push([n, antara.slice(batas + 1)]);
      return;
    }
    const potong = bagiAntara(isi[a], antara, isi[berikut]);
    if (potong === null) { tunda.push([n, antara]); return; }
    if (potong < antara.length) terpusat = true;
    blok[n].baris.push(...antara.slice(0, potong));
    blok[n + 1].baris.unshift(...antara.slice(potong));
  });
  if (jangkar.length && !isi[jangkar[0]].tabel) {
    const depan = isi.slice(0, jangkar[0]);
    const sesudah = depan.slice(depan.findLastIndex((b) => b.batas) + 1);
    if (sesudah.length && (terpusat || sesudah.some((b) => b.tgl))) blok[0].baris.unshift(...sesudah);
  }
  for (const [n, sela] of tunda) {
    if (terpusat || sela.some((b) => b.tgl)) blok[n + 1].baris.unshift(...sela); else blok[n].baris.push(...sela);
  }

  let tglLalu = null;
  const hasil = [];
  for (const { inti, baris: bs } of blok) {
    const t = bs.find((b) => b.tgl)?.tgl ?? tglLalu;
    if (!t) continue;
    tglLalu = t;
    let thn = t.t;
    if (!thn) {
      if (!periode?.akhir) throw new GagalBaca('Tahun transaksi tidak ditemukan di berkas ini.');
      const [ty, tb] = periode.akhir.split('-').map(Number);
      thn = t.b > tb ? ty - 1 : ty;
    }
    const ket = bs.map((b) => b.teks).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    hasil.push({ tanggal: iso(thn, t.b, t.h), jam: bs.find((b) => b.jam)?.jam ?? null, arah: inti.inti.arah, sen: inti.inti.sen, saldo: inti.saldo === null ? null : inti.minus ? -inti.saldo : inti.saldo, ket });
  }
  return { mutasi: hasil.filter((m) => m.tanggal), saldoAwal, saldoAkhir };
}

const TANDA_MASUK = /terima|masuk|top ?up|isi saldo|cash ?back|refund|pengembalian|bunga|bonus|received|incoming/i;

function lengkapiArah(mutasi, saldoAwal) {
  const berhuruf = mutasi.some((m) => m.arah === 'keluar');
  let ragu = 0;
  mutasi.forEach((m, i) => {
    if (m.arah) return;
    const lalu = i ? mutasi[i - 1].saldo : saldoAwal;
    const lanjut = mutasi[i + 1]?.saldo ?? null;
    const cocok = (a, b) => (a === null || b === null ? null : Math.abs(b - a - m.sen) <= 1 ? 'masuk' : Math.abs(a - b - m.sen) <= 1 ? 'keluar' : null);
    m.arah = cocok(lalu, m.saldo) ?? cocok(lanjut, m.saldo) ?? (berhuruf ? 'masuk' : null);
    if (!m.arah) { m.arah = TANDA_MASUK.test(m.ket) ? 'masuk' : 'keluar'; ragu++; }
  });
  return ragu;
}

/** Jalankan saldo dari awal dan bandingkan dengan setiap saldo tercetak. */
function periksaSaldo(mutasi, saldoAwal) {
  const nilai = (m) => (m.arah === 'masuk' ? m.sen : -m.sen);
  let kini = saldoAwal;
  let tunggu = 0;
  let beda = 0;
  let cek = 0;
  for (const m of mutasi) {
    if (kini === null) tunggu += nilai(m); else kini += nilai(m);
    if (m.saldo === null) continue;
    if (kini === null) { kini = m.saldo; saldoAwal = m.saldo - tunggu; continue; }
    cek++;
    if (Math.abs(kini - m.saldo) > 1) { beda++; kini = m.saldo; }
  }
  return { beda, cek, awal: saldoAwal, akhir: kini };
}

// Tulisan yang hanya ada di dokumen penerbitnya, jadi dipercaya lebih dulu daripada nama bank yang sekadar disebut.
const CIRI = [
  ['jago', /Monthly Statements[\s\S]*(Pocket ID|Bank Jago)/], ['seabank', /REKENING SEABANK/], ['mandiri', /Rekening\/Account Number/],
  ['gopay', /Coins didapatkan|Periode transaksi[\s\S]*Metode pembayaran/], ['bca', /REKENING (TAHAPAN|TAPRES|GIRO)/],
];
const GAMBAR = [[0xFF, 0xD8, 0xFF], [0x89, 0x50, 0x4E, 0x47]];
const kenaliPenyedia = (teks) => PENYEDIA.find((p) => p.tanda.test(teks))?.id ?? null;

function keluaran({ nama, penyedia, cocok, ragu = 0, periode, akhir, lain = {}, pemilik, catatan = null, mutasi }) {
  const tgl = mutasi.map((m) => m.tanggal).sort();
  const bulat = (sen) => (sen === null || sen === undefined ? null : Math.round(sen / 100));
  return {
    nama, penyedia, cocok, ragu, catatan,
    periode: { awal: periode?.awal && periode.awal < tgl[0] ? periode.awal : tgl[0], akhir: periode?.akhir && periode.akhir > tgl.at(-1) ? periode.akhir : tgl.at(-1) },
    // Hanya e-statement yang lolos hitungan yang boleh dipakai untuk menyimpulkan "tidak ada di akun ini".
    lengkap: cocok === true && !!periode,
    saldo_akhir: bulat(akhir),
    saldo_lain: Object.fromEntries(Object.entries(lain).map(([k, v]) => [k, bulat(v)])),
    pemilik: { nama: pemilik?.nama?.trim() ?? '', nomor: pemilik?.nomor ?? {} },
    baris: mutasi.map((m) => ({
      tanggal: m.tanggal, jam: m.jam, arah: m.arah, jumlah: Math.round(m.sen / 100), ket: m.ket.slice(0, 300),
      ...(m.akun && m.akun !== penyedia && { akun: m.akun }), ...(m.ref && { ref: m.ref }), ...(m.lewat && { lewat: m.lewat }), ...(m.ragu && { ragu: true }),
    })).filter((m) => m.jumlah > 0),
  };
}

/** Tata letak yang sudah dikenal. null bila tidak ada yang terbaca, supaya pengenal kolom umum mencobanya. */
function bacaTata(baris, penyedia, periode, nama) {
  const h = TATA[penyedia]?.(baris, periode);
  if (!h?.mutasi.length) return null;
  if (penyedia === 'jago') {
    const { jago = null, ...lain } = h.saldo;
    return keluaran({ nama, penyedia, cocok: h.cocok, periode, akhir: h.cocok ? jago : null, lain: h.cocok ? lain : {}, pemilik: h.pemilik, mutasi: h.mutasi });
  }
  if (h.mutasi[0].tanggal > h.mutasi.at(-1).tanggal) h.mutasi.reverse();
  const p = periksaSaldo(h.mutasi, h.saldoAwal);
  const cocok = !p.cek ? null : !p.beda && (h.saldoAkhir === null || Math.abs(p.akhir - h.saldoAkhir) <= 1);
  return keluaran({ nama, penyedia, cocok, periode, akhir: p.akhir, pemilik: h.pemilik, mutasi: h.mutasi });
}

async function bacaTangkapan(isi, nama, lapor) {
  let hasil;
  try {
    const { bacaGambar } = await import('./ocr.js');
    hasil = susunGambar(await bacaGambar(isi, lapor), nama, kenaliPenyedia);
  } catch (e) {
    console.error('Gagal membaca gambar:', e);
    throw new GagalBaca('Gambar tidak bisa dibaca. Coba simpan ulang sebagai JPG atau PNG.');
  }
  if (!hasil?.mutasi.length) throw new GagalBaca('Tidak ada transaksi yang terbaca di gambar ini. Pakai tangkapan layar halaman riwayat yang memuat nominal dan tanggalnya.');
  const { penyedia, mutasi, catatan } = hasil;
  mutasi.reverse(); // riwayat di aplikasi dimulai dari yang terbaru
  return keluaran({ nama, penyedia, cocok: null, ragu: mutasi.filter((m) => m.ragu).length, periode: null, akhir: null, catatan, mutasi });
}

export async function bacaStatement(isi, nama = '', sandi = '', lapor = () => {}) {
  const pdf = isi.subarray(0, 1024).includes('%PDF');
  const zip = isi.subarray(0, 2).toString() === 'PK';
  if (GAMBAR.some((g) => g.every((x, i) => isi[i] === x))) return bacaTangkapan(isi, nama, lapor);
  if (!pdf && !zip && !/\.(csv|txt)$/i.test(nama)) throw new GagalBaca('Jenis berkas ini belum didukung. Pakai PDF, CSV, XLSX, JPG, atau PNG.');
  const baris = pdf ? await barisPdf(isi, sandi, lapor) : zip ? await barisXlsx(isi) : barisCsv(isi);
  if (!baris.length) throw new GagalBaca('Berkas ini tidak berisi teks, mungkin hasil pindai atau foto. Unduh e-statement asli dari aplikasinya.');

  const judul = baris.findIndex((b) => kolomJudul(b));
  const teks = (bs) => bs.map((b) => b.kata.map((k) => k.s).join(' ')).join('\n');
  // Keterangan transaksi menyebut bank lain, jadi kepala dokumen dan nama berkas dipercaya lebih dulu.
  const kepala = `${nama.replace(/[_-]/g, ' ')}\n${teks(baris.slice(0, judul < 0 ? 15 : judul))}`;
  const kaki = teks(baris.filter((b) => b.kata.length > 3 && /\bPT\b|berizin|licensed/i.test(b.kata.map((k) => k.s).join(' ')) && !b.kata.some((k) => kenaliUang(k.s)?.jelas)));
  const seluruh = teks(baris);
  const penyedia = CIRI.find(([, pola]) => pola.test(seluruh))?.[0] ?? (PENYEDIA.find((p) => p.tanda.test(kepala)) ?? PENYEDIA.find((p) => p.tanda.test(kaki)))?.id ?? null;

  const periode = cariPeriode(baris.slice(0, judul < 0 ? 30 : judul + 1), nama);
  const khusus = pdf && bacaTata(baris, penyedia, periode, nama);
  if (khusus && khusus.cocok !== false) return khusus;
  const { mutasi, saldoAwal, saldoAkhir } = susunMutasi(baris, periode);
  if (!mutasi.length) throw new GagalBaca('Tidak ada transaksi yang terbaca di berkas ini. Format e-statement-nya mungkin belum dikenal.');

  if (mutasi[0].tanggal > mutasi.at(-1).tanggal) mutasi.reverse(); // terbaru di atas
  let ragu = lengkapiArah(mutasi, saldoAwal);
  let p = periksaSaldo(mutasi, saldoAwal);
  if (p.beda) { // berkas satu hari bisa juga tertulis dari yang terbaru
    const balik = [...mutasi].reverse();
    const q = periksaSaldo(balik, saldoAwal);
    if (q.beda < p.beda) { p = q; mutasi.reverse(); }
  }
  const kantong = penyedia === 'jago' && p.beda > 0; // tiap Kantong Jago punya saldo berjalan sendiri
  const akhir = kantong ? null : p.cek || saldoAkhir === null ? p.akhir : saldoAkhir;
  const totalPas = saldoAwal === null || saldoAkhir === null || kantong ? null
    : Math.abs(saldoAwal + mutasi.reduce((n, m) => n + (m.arah === 'masuk' ? m.sen : -m.sen), 0) - saldoAkhir) <= 1;
  const cocok = kantong ? null : totalPas === false || p.beda ? false : p.cek || totalPas ? true : null;
  if (cocok) ragu = 0;

  if (khusus && !cocok) return khusus;
  return keluaran({ nama, penyedia, cocok, ragu, periode, akhir, pemilik: penyedia === 'bca' ? pemilikBca(baris) : null, mutasi });
}
