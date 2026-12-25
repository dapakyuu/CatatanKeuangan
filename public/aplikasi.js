import { bacaUang, ringkas, rp } from './uang.js';
import { buatHalamanImpor } from './impor.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ikon = (n) => `<svg aria-hidden="true"><use href="ikon.svg#${esc(n)}"/></svg>`;
const ubin = (warna, n) => `<span class="ubin ${esc(warna)}">${ikon(n)}</span>`;
// Pinjaman dan cicilan dihitung terpisah dari pemasukan dan pengeluaran.
const jumlahkan = (daftar, tipe, pinjaman = false) => daftar.reduce((n, t) => (t.tipe === tipe && !!t.pinjaman === pinjaman ? n + t.jumlah : n), 0);

const isoLokal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hariIni = () => isoLokal(new Date());
const tanggal = (iso, opsi) => new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', opsi);
const namaBulan = (b) => tanggal(`${b}-01`, { month: 'long', year: 'numeric' });

// Urut dari pink ke ungu; namanya kunci yang tersimpan di database, bukan warna tampilnya.
const WARNA = ['magenta', 'oranye', 'merah', 'kuning', 'aqua', 'biru', 'hijau', 'ungu'];

// [kiri %, atas %, ukuran px, durasi dtk, jeda dtk]
const bintang = (daftar) => daftar.map(([x, y, u, d, j]) => `<svg class="bintang" aria-hidden="true" style="left:${x}%;top:${y}%;--u:${u}px;--d:${d}s;--j:-${j}s"><use href="ikon.svg#bintang"/></svg>`).join('');
const KILAU_LATAR = [[2, 12, 26, 4.5, 0], [6, 24, 12, 3.2, 1], [1.5, 38, 14, 5, 2.4], [5, 52, 30, 5.5, 3], [2.5, 67, 12, 3.6, .6], [6.5, 79, 18, 4.2, 1.8], [1.5, 91, 22, 5.2, 2.7], [18, 93, 14, 3.8, 1.2], [27, 88, 20, 4.8, 3.4],
  [96, 9, 16, 3.9, 2], [92.5, 20, 24, 5.1, .4], [97, 33, 12, 3.3, 1.5], [93, 46, 16, 4.4, 2.9], [96.5, 58, 30, 5.6, .9], [92.5, 71, 12, 3.5, 2.2], [97, 83, 20, 4.7, 3.7], [80, 94, 14, 3.7, .3], [71, 88, 22, 5.3, 1.6]];
const KILAU_SOROT = [[62, 14, 14, 3.6, .5], [72, 40, 30, 5.2, 2], [81, 12, 20, 4.4, 1.1], [90, 34, 38, 5.8, 3], [95, 10, 12, 3.2, .2], [79, 72, 16, 4, 2.6], [94, 76, 22, 4.9, 1.7], [86, 60, 10, 3.4, 1.4]];
const KILAU_PENUH = [[8, 14, 26, 2.6, .4], [19, 32, 14, 1.9, 1.2], [6, 55, 20, 2.3, .8], [15, 76, 34, 2.9, 2], [28, 90, 14, 1.8, .2], [31, 12, 18, 2.2, 1.6], [26, 58, 10, 1.7, .9], [44, 7, 12, 2, .5], [47, 91, 22, 2.7, 1.9],
  [58, 14, 24, 2.5, 1.1], [69, 88, 16, 2.1, .3], [73, 24, 12, 1.8, 1.4], [84, 11, 32, 2.8, 2.2], [92, 36, 16, 2, .7], [76, 62, 10, 1.7, .1], [94, 63, 26, 2.6, 1.5], [83, 81, 20, 2.3, .6], [95, 90, 12, 1.9, 1]];
const JENIS = { Tunai: 'banknote', Bank: 'landmark', 'E-wallet': 'smartphone', Tabungan: 'piggy-bank' };
const IKON = ['utensils', 'coffee', 'shopping-bag', 'car', 'plane', 'house', 'receipt', 'wifi', 'heart-pulse', 'graduation-cap', 'gamepad-2', 'users', 'gift', 'briefcase', 'laptop', 'trending-up', 'piggy-bank', 'banknote', 'wallet', 'circle-ellipsis'];
const HALAMAN = {
  ringkasan: { nama: 'Ringkasan', ikon: 'chart-column', warna: 'biru', bulan: true, tampil: tampilRingkasan },
  transaksi: { nama: 'Transaksi', ikon: 'list', warna: 'oranye', bulan: true, tampil: tampilTransaksi },
  impor: { nama: 'Impor', ikon: 'download', warna: 'kuning', tampil: () => tampilImpor() },
  dompet: { nama: 'Dompet', ikon: 'wallet', warna: 'ungu', tampil: tampilDompet },
  kategori: { nama: 'Kategori', ikon: 'shapes', warna: 'magenta', tampil: tampilKategori },
  excel: { nama: 'Excel', ikon: 'file-spreadsheet', warna: 'hijau', tampil: tampilExcel },
};

const S = {
  halaman: HALAMAN[location.hash.slice(1)] ? location.hash.slice(1) : 'ringkasan',
  bulan: hariIni().slice(0, 7),
  dompet: [], kategori: [], transaksi: [], sebelumnya: { masuk: 0, keluar: 0 }, excel: {},
  cari: '', tipe: '', saringDompet: '', semuaBulan: false, semua: [], banyakBaris: 300, cicilan: [],
};

async function api(metode, url, badan) {
  let r;
  try {
    r = await fetch(`/api/${url}`, { method: metode, headers: { 'content-type': 'application/json', ...(S.versi !== undefined && { 'x-versi': S.versi }) }, body: badan && JSON.stringify(badan) });
  } catch {
    throw new Error(S.excel.web ? 'Server tidak bisa dihubungi. Periksa koneksi internet, lalu coba lagi.' : 'Aplikasi tidak berjalan. Buka lagi lewat Jalankan.bat, lalu coba lagi.');
  }
  if (r.status === 401) location.replace('/masuk.html');
  const data = await r.json();
  // Perangkat lain mengubah datanya: tampilkan yang terbaru dulu, supaya catatan yang salah tidak tertimpa.
  if (data.basi) { lembar.close(); kabar(data.pesan); muat(); }
  if (!r.ok) throw new Error(data.pesan);
  const versi = r.headers.get('x-versi');
  if (versi !== null && metode !== 'GET') S.versi = versi;
  if (url === 'awal' || url.startsWith('transaksi?')) Object.defineProperty(data, 'versi', { value: versi ?? undefined });
  return data;
}

// Layar pembuka tampil cukup lama untuk terlihat, lalu terbuka bersamaan dengan masuknya jendela.
const jedaPembuka = new Promise((r) => { setTimeout(r, document.documentElement.dataset.gerak === 'tidak' ? 0 : 1700); });
function tutupPembuka() {
  const el = $('#pembuka:not(.selesai)');
  if (!el) return;
  el.classList.add('selesai');
  gerakkan($('.inti', el), [{ transform: 'none' }, { transform: 'scale(5) rotate(45deg)' }], { duration: 520, easing: 'ease-in' });
  const pudar = gerakkan(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 520, easing: 'ease-in', fill: 'both' });
  if (pudar) pudar.onfinish = () => el.remove(); else el.remove();
}

let urutanMuat = 0;
async function muat() {
  const urutan = ++urutanMuat;
  try {
    const [awal, bulanan, semua] = await Promise.all([api('GET', 'awal'), api('GET', `transaksi?bulan=${S.bulan}`), S.semuaBulan ? api('GET', 'transaksi?bulan=semua') : null, jedaPembuka]);
    if (urutan !== urutanMuat) return; // bulan sudah berganti lagi
    // Bila datanya berganti di antara dua permintaan, pakai yang lama supaya penyimpanan berikutnya memuat ulang.
    Object.assign(S, awal, bulanan, semua, { versi: awal.versi === bulanan.versi && (!semua || semua.versi === awal.versi) ? awal.versi : '' });
    tampilkan();
    pantauExcel();
  } catch (e) { kabar(e.message); }
  tutupPembuka();
}

/* ---------- Animasi ---------- */
const PEGAS = 'cubic-bezier(.2, 1.25, .4, 1)';
const HALUS = 'cubic-bezier(.2, .8, .2, 1)';
const bergerak = () => document.documentElement.dataset.gerak !== 'tidak';
const gerakkan = (el, bingkai, opsi) => (el && bergerak() ? el.animate(bingkai, { easing: HALUS, fill: 'backwards', ...opsi }) : null);

let masukDari = 'awal'; // 'awal', 1 (dari kanan), -1 (dari kiri), atau null bila isi hanya disegarkan
let barisBaru = null; // id transaksi yang baru disimpan
let grafikMulai = -Infinity;
const angkaTampil = {};

/** Angka berjalan dari nilai yang terakhir terlihat ke nilai baru. */
function hitungAngka() {
  for (const el of $$('#isi [data-angka]')) {
    const { angka: kunci } = el.dataset;
    const tujuan = Number(el.dataset.nilai);
    const dari = angkaTampil[kunci] ?? 0;
    angkaTampil[kunci] = tujuan;
    if (!bergerak() || dari === tujuan) continue;
    el.style.minWidth = `${el.getBoundingClientRect().width}px`;
    const mulai = performance.now();
    const langkah = (kini) => {
      if (!el.isConnected) return;
      const p = Math.min(1, Math.max(0, (kini - mulai) / 900));
      el.textContent = rp(Math.round(dari + (tujuan - dari) * (1 - (1 - p) ** 4)));
      if (p < 1) requestAnimationFrame(langkah); else el.style.minWidth = '';
    };
    el.textContent = rp(dari);
    requestAnimationFrame(langkah);
  }
}

function animasiIsi() {
  const dari = masukDari;
  masukDari = null;
  hitungAngka();
  if (barisBaru) {
    const el = $(`#isi .baris[data-id="${barisBaru}"][data-form=transaksi]`);
    gerakkan(el, [{ transform: 'translateX(-28px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: PEGAS });
    gerakkan(el, [{ backgroundColor: 'rgb(214 90 190 / .45)' }, { backgroundColor: 'rgb(214 90 190 / 0)' }], { duration: 1800 });
    barisBaru = null;
  }
  if (dari === null) return;
  if (dari === 'awal') {
    gerakkan($('#jendela'), [{ transform: 'translateY(60px) scale(.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 620, easing: PEGAS });
    $$('#dock > *').forEach((el, i) => gerakkan(el, [{ transform: 'translateY(70px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 520, delay: 180 + i * 45, easing: PEGAS }));
  } else {
    for (const el of $('#isi').children) gerakkan(el, [{ transform: `translateX(${dari * 44}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 360 });
  }
  // Kartu dompet menyebar dari satu tumpukan.
  $$('.tumpuk .kartu').forEach((el, i) => gerakkan(el, [{ transform: `translateY(${-i * 78}px)` }, { transform: 'none' }], { duration: 650, delay: 120, easing: PEGAS }));
  $$('.dompet .kartu').forEach((el, i) => gerakkan(el, [{ transform: 'perspective(700px) rotateY(-70deg)', opacity: 0 }, { transform: 'perspective(700px) rotateY(0)', opacity: 1 }], { duration: 560, delay: Math.min(i, 8) * 60 }));
  $$('.porsi .jalur i').forEach((el, i) => gerakkan(el, [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0)' }], { duration: 700, delay: 150 + i * 60 }));
  grafikMulai = performance.now();
  tumbuhkanGrafik();
}

/** Grafik bisa digambar ulang saat ukurannya berubah, jadi batang melanjutkan dari waktu yang sudah berjalan. */
function tumbuhkanGrafik() {
  const lewat = performance.now() - grafikMulai;
  if (lewat > 1200) return;
  for (const wadah of $$('.grafik')) {
    $$('.batang, .titik', wadah).forEach((el, i) => {
      const a = gerakkan(el, [{ transform: el.matches('.titik') ? 'scale(0)' : 'scaleY(0)' }, { transform: 'none' }], { duration: 600, delay: 100 + i * 16, easing: PEGAS });
      if (a) a.currentTime = lewat;
    });
    const garis = gerakkan($('.garis', wadah), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 900, delay: 200 });
    if (garis) garis.currentTime = lewat;
  }
}

/* ---------- Kerangka ---------- */
const saldoTotal = () => S.dompet.reduce((n, d) => n + d.saldo, 0);

function tampilkan() {
  const h = HALAMAN[S.halaman];
  document.title = `${h.nama} | Catatan Keuangan`;
  $('#judul-jendela').textContent = h.nama;
  $('#bulan').hidden = !h.bulan || (S.halaman === 'transaksi' && S.semuaBulan);
  $('#nama-bulan').textContent = namaBulan(S.bulan);
  $('#bilah-saldo').textContent = `Saldo ${rp(saldoTotal())}`;
  $('#aksi').innerHTML = {
    dompet: `<button class="tombol utama" data-form="dompet">${ikon('plus')}Tambah dompet</button>`,
    kategori: `<button class="tombol utama" data-form="kategori">${ikon('plus')}Tambah kategori</button>`,
    excel: '',
    impor: '',
  }[S.halaman] ?? `<button class="tombol utama" data-form="transaksi" title="Pintasan: Tombol N">${ikon('plus')}Catat transaksi<kbd>N</kbd></button>`;
  $$('#dock [data-buka]').forEach((b) => (b.dataset.buka === S.halaman ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  $('#kosong-meja').innerHTML = `<div class="panel"><p>Saldo semua dompet</p><p class="angka-besar">${rp(saldoTotal())}</p>
    <button class="tombol utama" data-buka="${S.halaman}">Buka ${h.nama}</button></div>`;
  h.tampil($('#isi'));
  tampilStatusExcel();
  animasiIsi();
}

function bukaHalaman(nama) {
  const pindah = nama !== S.halaman;
  const urutan = Object.keys(HALAMAN);
  if (pindah) masukDari = urutan.indexOf(nama) > urutan.indexOf(S.halaman) ? 1 : -1;
  S.halaman = nama;
  history.replaceState(null, '', `#${nama}`);
  aturJendela(true);
  tampilkan();
  if (pindah) $('#isi').scrollTop = 0;
}

function aturJendela(terbuka) {
  const el = $('#jendela');
  const berubah = el.classList.contains('tertutup') === terbuka;
  el.classList.toggle('tertutup', !terbuka);
  $('#kosong-meja').hidden = terbuka;
  if (!berubah) return;
  // Mengecil ke ikon halamannya di dock, dan keluar lagi dari sana.
  const k = el.getBoundingClientRect();
  const d = $('#dock [aria-current] .ubin').getBoundingClientRect();
  const asal = `${d.x + d.width / 2 - k.x}px 100%`;
  const turun = d.y + d.height / 2 - k.bottom;
  gerakkan(el, [
    { transform: 'none', opacity: 1, visibility: 'visible', transformOrigin: asal },
    { transform: `translateY(${turun * .4}px) scale(.42, .7)`, opacity: 1, visibility: 'visible', transformOrigin: asal, offset: .5 },
    { transform: `translateY(${turun}px) scale(.04, .06)`, opacity: .2, visibility: 'visible', transformOrigin: asal },
  ], { duration: 420, easing: 'ease-in-out', direction: terbuka ? 'reverse' : 'normal' });
  if (!terbuka) gerakkan($('#kosong-meja'), [{ transform: 'scale(.9)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, delay: 260, easing: PEGAS });
}

let timerKabar;
function kabar(pesan, aksi) {
  const el = $('#kabar');
  el.innerHTML = `<span>${esc(pesan)}</span>${aksi ? `<button>${esc(aksi.nama)}</button>` : ''}`;
  // Popover supaya tampil di atas formulir yang masih terbuka.
  if (el.matches(':popover-open')) el.hidePopover();
  el.showPopover();
  if (aksi) $('button', el).onclick = () => { el.hidePopover(); aksi.jalankan(); };
  clearTimeout(timerKabar);
  timerKabar = setTimeout(() => el.hidePopover(), aksi ? 8000 : 4500);
}

/** Percikan bintang singkat di sekitar kabar "dicatat". */
function percikan() {
  const diam = !bergerak();
  const wadah = $('#kabar');
  const k = wadah.getBoundingClientRect();
  for (let i = 0; i < 12; i++) {
    wadah.insertAdjacentHTML('beforeend', '<svg class="percik" aria-hidden="true"><use href="ikon.svg#bintang"/></svg>');
    const el = wadah.lastElementChild;
    const sudut = (i / 12) * Math.PI * 2;
    const jauh = 50 + (i % 3) * 28;
    el.style.left = `${k.x + k.width / 2 - 10}px`;
    el.style.top = `${k.y + k.height / 2 - 10}px`;
    const tujuan = `translate(${Math.cos(sudut) * jauh * 1.6}px, ${Math.sin(sudut) * jauh}px)`;
    el.animate(diam ? [
      { transform: tujuan, opacity: 0 }, { transform: tujuan, opacity: 1 }, { transform: tujuan, opacity: 0 },
    ] : [
      { transform: 'scale(0)', opacity: 1 },
      { transform: `${tujuan} scale(1.1) rotate(60deg)`, opacity: 1, offset: .5 },
      { transform: `translate(${Math.cos(sudut) * jauh * 2}px, ${Math.sin(sudut) * jauh * 1.2}px) scale(0) rotate(120deg)`, opacity: 0 },
    ], { duration: 950, easing: 'ease-out' }).onfinish = () => el.remove();
  }
}

/* ---------- Ringkasan ---------- */
function barisTransaksi(t, denganTanggal) {
  const transfer = t.tipe === 'transfer';
  const judul = transfer ? 'Transfer' : t.kategori;
  const ket = [denganTanggal && tanggal(t.tanggal, { day: 'numeric', month: 'short' }), transfer ? `${t.dompet} ke ${t.ke_dompet}` : t.dompet, t.catatan].filter(Boolean).join(', ');
  const tanda = { masuk: '+', keluar: '−', transfer: '' }[t.tipe];
  return `<button class="baris" data-form="transaksi" data-id="${t.id}">
    ${transfer ? ubin('kuning', 'arrow-left-right') : ubin(t.warna, t.ikon)}
    <span><b>${esc(judul)}</b><span class="sub">${esc(ket)}</span></span>
    <span class="uang">${tanda}${rp(t.jumlah)}</span></button>`;
}

function tampilRingkasan(el) {
  const masuk = jumlahkan(S.transaksi, 'masuk');
  const keluar = jumlahkan(S.transaksi, 'keluar');
  const [pinjam, cicil] = [jumlahkan(S.transaksi, 'masuk', true), jumlahkan(S.transaksi, 'keluar', true)];
  const tampak = S.dompet.filter((d) => d.tampil !== 0);
  const perKategori = Object.values(S.transaksi.filter((t) => t.tipe === 'keluar' && !t.pinjaman).reduce((o, t) => {
    (o[t.kategori_id] ??= { ...t, jumlah: 0 }).jumlah += t.jumlah;
    return o;
  }, {})).sort((a, b) => b.jumlah - a.jumlah);
  const hampa = `<div class="hampa"><p>Belum ada catatan di ${namaBulan(S.bulan)}. Catat pemasukan atau pengeluaran pertama, dan grafiknya muncul di sini.</p></div>`;

  el.innerHTML = `<div class="ringkasan">${perhatianHtml()}
    <section class="utama-ringkas">
      <div class="sorot">${bintang(KILAU_SOROT)}
        <p>Saldo semua dompet</p>
        <p class="angka-besar" data-angka="saldo" data-nilai="${saldoTotal()}">${rp(saldoTotal())}</p>
        <div class="arus">
          <button data-lihat="masuk"><span class="bulat">${ikon('arrow-down-left')}</span><span class="uang" data-angka="masuk" data-nilai="${masuk}">${rp(masuk)}</span><small>Masuk, bulan lalu ${rp(S.sebelumnya.masuk)}</small></button>
          <button data-lihat="keluar"><span class="bulat">${ikon('arrow-up-right')}</span><span class="uang" data-angka="keluar" data-nilai="${keluar}">${rp(keluar)}</span><small>Keluar, bulan lalu ${rp(S.sebelumnya.keluar)}</small></button>
        </div>
        ${pinjam || cicil ? `<button class="terpisah" data-lihat="pinjaman">${[pinjam && `Pinjaman ${rp(pinjam)}`, cicil && `Cicilan ${rp(cicil)}`].filter(Boolean).join(' dan ')} dihitung terpisah</button>` : ''}
      </div>
      ${S.transaksi.length ? [['masuk', 'Pemasukan', masuk], ['keluar', 'Pengeluaran', keluar]].map(([tipe, nama, total]) => `<div class="harian">
      <div class="bagian-kepala"><h2>${nama} harian</h2></div>
      ${total ? `<div class="grafik ${tipe}" data-grafik="${tipe}"></div>` : `<p class="sub">Belum ada ${nama.toLowerCase()} bulan ini.</p>`}
      </div>`).join('') : hampa}
    </section>
    <section>
      <div class="bagian-kepala"><h2>Dompet</h2>${S.dompet.length ? '<button class="tombol" data-form="tampil">Atur tampilan</button>' : ''}</div>
      ${S.dompet.length && !tampak.length ? '<p class="sub">Semua dompet disembunyikan. Pilih Atur Tampilan untuk memunculkannya.</p>' : ''}
      <div class="tumpuk">${tampak.map((d) => `
      <button class="kartu ${esc(d.warna)}" data-buka="dompet"><span class="kartu-atas"><span>${ikon(JENIS[d.jenis])}${esc(d.nama)}</span><span class="kartu-saldo" data-angka="dompet-${d.id}" data-nilai="${d.saldo}">${rp(d.saldo)}</span></span>${d.sampai ? `<small>${ketSampai(d)}</small>` : ''}</button>`).join('')}</div>
    </section>
    ${S.transaksi.length ? `
    <section>
      <div class="bagian-kepala"><h2>Uang keluar untuk apa</h2></div>
      ${perKategori.length ? `<ul class="porsi">${perKategori.map((k) => `<li><button data-lihat="keluar" data-cari="${esc(k.kategori)}" data-tip="${esc(`${k.kategori}\n${(k.jumlah / keluar * 100).toLocaleString('id-ID', { maximumFractionDigits: 1 })}% dari pengeluaran`)}">
        ${ubin(k.warna, k.ikon)}<span>${esc(k.kategori)}</span><span class="uang">${rp(k.jumlah)}</span>
        <span class="jalur"><i style="width:${k.jumlah / perKategori[0].jumlah * 100}%;--penuh:${perKategori[0].jumlah / k.jumlah * 100}%"></i></span></button></li>`).join('')}</ul>` : '<p class="sub">Belum ada pengeluaran bulan ini.</p>'}
    </section>
    <section>
      <div class="bagian-kepala"><h2>Terbaru</h2><button class="tombol" data-buka="transaksi">Lihat semua</button></div>
      <div class="rapat">${S.transaksi.slice(0, 6).map((t) => barisTransaksi(t, true)).join('')}</div>
    </section>` : ''}
    ${anggaranHtml()}
    ${cicilanHtml()}
  </div>`;
  gambarGrafik();
}

/** "Data sampai 30 Nov": tanggal terakhir yang tercakup e-statement dompet itu. */
const tglPendek = (iso) => tanggal(iso, { day: 'numeric', month: 'short', ...(iso.slice(0, 4) !== hariIni().slice(0, 4) && { year: 'numeric' }) });
const ketSampai = (d) => `Data sampai ${tglPendek(d.sampai)}`;

const selisihHari = (iso) => Math.round((Date.parse(iso) - Date.parse(hariIni())) / 864e5);
const ketJatuh = (iso) => {
  const n = selisihHari(iso);
  return n < 0 ? `Lewat ${-n} hari` : n === 0 ? 'Jatuh tempo hari ini' : n === 1 ? 'Jatuh tempo besok' : `${n} hari lagi`;
};

/** Hal yang membuat angka di halaman ini belum bisa dipegang, dan cicilan yang sudah dekat. */
function perhatianHtml() {
  const tertinggal = S.dompet.filter((d) => d.tertinggal);
  const minus = S.dompet.filter((d) => d.saldo < 0 && !d.tertinggal);
  const dekat = S.cicilan.filter((c) => c.jatuh && selisihHari(c.jatuh) <= 7).sort((a, b) => a.jatuh.localeCompare(b.jatuh));
  const isi = [
    ...dekat.map((c) => ['receipt', `${c.nama} ${rp(c.jumlah)}`, `${ketJatuh(c.jatuh)}, ${tanggal(c.jatuh, { day: 'numeric', month: 'long' })}`, `<button class="tombol" data-form="dibayar" data-id="${c.id}">Sudah dibayar</button>`]),
    tertinggal.length && ['triangle-alert', 'Saldo belum lengkap', `${tertinggal.map((d) => `${d.nama} ${d.sampai ? `baru sampai ${tglPendek(d.sampai)}` : 'belum punya e-statement'}`).join(', ')}, padahal ada transfer sesudahnya. Impor e-statement terbarunya.`, '<button class="tombol" data-buka="impor">Impor</button>'],
    minus.length && ['triangle-alert', `Saldo ${minus.map((d) => d.nama).join(', ')} minus`, 'Saldo awalnya belum diisi, atau ada uang masuk yang belum tercatat.', '<button class="tombol" data-buka="dompet">Periksa dompet</button>'],
  ].filter(Boolean);
  return isi.length ? `<ul class="perhatian">${isi.map(([i, judul, ket, tombol]) => `<li>${ubin('kuning', i)}<span><b>${esc(judul)}</b><span class="sub">${esc(ket)}</span></span>${tombol}</li>`).join('')}</ul>` : '';
}

function anggaranHtml() {
  const isi = S.kategori.filter((k) => k.anggaran && !k.pinjaman).map((k) => ({ ...k, terpakai: S.transaksi.reduce((n, t) => (t.kategori_id === k.id ? n + t.jumlah : n), 0) }))
    .sort((a, b) => b.terpakai / b.anggaran - a.terpakai / a.anggaran);
  return `<section><div class="bagian-kepala"><h2>Anggaran</h2><button class="tombol" data-form="anggaran">Atur anggaran</button></div>
    ${isi.length ? `<ul class="porsi">${isi.map((k) => {
      const sisa = k.anggaran - k.terpakai;
      return `<li><button data-lihat="keluar" data-cari="${esc(k.nama)}">${ubin(k.warna, k.ikon)}<span>${esc(k.nama)}</span><span class="uang">${rp(k.terpakai)}</span>
        <span class="jalur wadah"><i style="width:${Math.min(100, k.terpakai / k.anggaran * 100)}%;--penuh:${Math.max(100, k.anggaran / Math.max(1, k.terpakai) * 100)}%"></i></span>
        <span class="${sisa < 0 ? 'alasan' : 'sub'}">${sisa < 0 ? `Lewat ${rp(-sisa)} dari ${rp(k.anggaran)}` : `Sisa ${rp(sisa)} dari ${rp(k.anggaran)}`}</span></button></li>`;
    }).join('')}</ul>` : '<p class="sub">Tentukan batas pengeluaran per kategori, dan sisanya terlihat di sini setiap bulan.</p>'}</section>`;
}

function cicilanHtml() {
  const isi = [...S.cicilan].sort((a, b) => (a.jatuh ?? '9').localeCompare(b.jatuh ?? '9'));
  return `<section><div class="bagian-kepala"><h2>Cicilan</h2><button class="tombol" data-form="cicilan">Tambah cicilan</button></div>
    ${isi.length ? `<div class="rapat">${isi.map((c) => `<button class="baris" data-form="cicilan" data-id="${c.id}">${ubin('ungu', 'receipt')}
      <span><b>${esc(c.nama)}</b><span class="${c.jatuh && selisihHari(c.jatuh) < 0 ? 'alasan' : 'sub'}">${c.jatuh ? `${tglPendek(c.jatuh)}, ${ketJatuh(c.jatuh).toLowerCase()}` : 'Selesai'}</span></span><span class="uang">${rp(c.jumlah)}</span></button>`).join('')}</div>`
    : '<p class="sub">Catat cicilan bulanan, dan pengingatnya muncul di atas mulai tujuh hari sebelum jatuh tempo.</p>'}</section>`;
}

function skala(maks) {
  if (!maks) return [1, 1];
  const kasar = maks / 3;
  const p = 10 ** Math.floor(Math.log10(kasar));
  const langkah = [1, 2, 2.5, 5, 10].find((k) => k * p >= kasar) * p;
  return [langkah, Math.ceil(maks / langkah) * langkah];
}

function gambarGrafik() {
  $$('[data-grafik]').forEach(gambarSatu);
  tumbuhkanGrafik();
}

/** Batang per hari, dengan garis yang menghubungkan puncak hari-hari yang ada transaksinya. */
function gambarSatu(wadah) {
  const tipe = wadah.dataset.grafik;
  const nama = tipe === 'masuk' ? 'Masuk' : 'Keluar';
  const L = wadah.clientWidth;
  const T = wadah.clientHeight;
  if (!L) return;
  const [thn, bln] = S.bulan.split('-').map(Number);
  const banyak = new Date(thn, bln, 0).getDate();
  const hari = Array.from({ length: banyak }, (_, i) => {
    const iso = `${S.bulan}-${String(i + 1).padStart(2, '0')}`;
    const isi = S.transaksi.filter((t) => t.tanggal === iso);
    return { iso, n: i + 1, nilai: jumlahkan(isi, tipe) };
  });
  const [langkah, puncak] = skala(Math.max(...hari.map((h) => h.nilai)));
  const kiri = 62;
  const atas = 14;
  const dasar = T - 42;
  const lebar = (L - kiri) / banyak;
  const batang = Math.min(24, Math.max(4, lebar - 4));
  const y = (v) => dasar - (v / puncak) * (dasar - atas);
  let s = '';
  let sasaran = '';
  const puncakHari = [];
  for (let v = 0; v <= puncak + 1; v += langkah) s += `<line class="grid" x1="${kiri}" x2="${L}" y1="${y(v)}" y2="${y(v)}"/><text x="${kiri - 10}" y="${y(v) + 4}" text-anchor="end">${v ? ringkas(v) : 0}</text>`;
  const jarak = lebar < 17 ? 5 : lebar < 24 ? 2 : 1;
  for (const h of hari) {
    const x0 = kiri + (h.n - 1) * lebar;
    const x = x0 + (lebar - batang) / 2;
    const tengah = x0 + lebar / 2;
    if (h.nilai) {
      const tinggi = Math.max(3, dasar - y(h.nilai));
      const r = Math.min(4, tinggi, batang / 2);
      s += `<path class="batang" d="M${x} ${dasar}v${r - tinggi}q0 ${-r} ${r} ${-r}h${batang - 2 * r}q${r} 0 ${r} ${r}v${tinggi - r}z"/>`;
      puncakHari.push([tengah, dasar - tinggi]);
      const isi = `${tanggal(h.iso, { weekday: 'long', day: 'numeric', month: 'long' })}\n${nama} ${rp(h.nilai)}`;
      sasaran += `<rect class="sasaran" x="${x0}" y="${atas - 8}" width="${lebar}" height="${T - atas + 8}" rx="6" tabindex="0" role="button" data-hari="${h.iso}" data-tip="${esc(isi)}" aria-label="${esc(isi)}"/>`;
    }
    const ini = h.iso === hariIni();
    if (ini || (jarak === 1 || (h.n - 1) % jarak === 0) && !(jarak > 1 && hari[h.n]?.iso === hariIni())) s += `<text class="${ini ? 'hari-ini' : ''}" x="${tengah}" y="${T - 6}" text-anchor="middle">${h.n}</text>`;
  }
  // Lengkung mendatar di tiap titik, jadi garis tidak pernah melewati nilai di kedua ujungnya.
  const garis = puncakHari.map(([x, t], i) => {
    if (!i) return `M${x} ${t}`;
    const [x0, t0] = puncakHari[i - 1];
    const m = (x0 + x) / 2;
    return `C${m} ${t0} ${m} ${t} ${x} ${t}`;
  }).join('');
  if (puncakHari.length > 1) s += `<path class="garis" pathLength="1" d="${garis}"/>`;
  s += puncakHari.map(([x, t]) => `<circle class="titik" cx="${x}" cy="${t}" r="${lebar < 17 ? 4 : 5}"/>`).join('');
  wadah.innerHTML = `<svg role="group" aria-label="Grafik ${tipe === 'masuk' ? 'pemasukan' : 'pengeluaran'} harian ${namaBulan(S.bulan)}">${s}${sasaran}</svg>`;
}

function lihatTransaksi(saring = {}) {
  Object.assign(S, { cari: '', tipe: '', saringDompet: '', semuaBulan: false }, saring);
  sembunyiTip();
  bukaHalaman('transaksi');
}

function keHari(iso) {
  lihatTransaksi();
  $(`#hari-${iso}`)?.scrollIntoView();
  $(`#hari-${iso} .baris`)?.focus();
}

/* ---------- Transaksi ---------- */
function tampilTransaksi(el) {
  const opsi = (daftar, nilai) => daftar.map(([v, n]) => `<option value="${esc(v)}" ${String(v) === String(nilai) ? 'selected' : ''}>${esc(n)}</option>`).join('');
  el.innerHTML = `<div class="saring">
      <label>${ikon('search')}<input type="search" id="cari" placeholder="Cari kategori, catatan, atau dompet" aria-label="Cari transaksi" value="${esc(S.cari)}"></label>
      <select id="saring-tipe" aria-label="Jenis transaksi">${opsi([['', 'Semua jenis'], ['masuk', 'Pemasukan'], ['keluar', 'Pengeluaran'], ['pinjaman', 'Pinjaman dan cicilan'], ['transfer', 'Transfer']], S.tipe)}</select>
      <select id="saring-dompet" aria-label="Dompet">${opsi([['', 'Semua dompet'], ...S.dompet.map((d) => [d.id, d.nama])], S.saringDompet)}</select>
      <span class="centang"><input type="checkbox" id="semua-bulan" ${S.semuaBulan ? 'checked' : ''}><label for="semua-bulan">Semua bulan</label></span>
    </div><div id="daftar"></div>`;
  const saring = (kunci) => (e) => { S[kunci] = e.target.value; S.banyakBaris = 300; isiDaftar(); };
  $('#cari').oninput = saring('cari');
  $('#saring-tipe').onchange = saring('tipe');
  $('#saring-dompet').onchange = saring('saringDompet');
  $('#semua-bulan').onchange = async (e) => { S.semuaBulan = e.target.checked; S.banyakBaris = 300; await muat(); $('#semua-bulan')?.focus(); };
  isiDaftar();
}

function isiDaftar() {
  const q = S.cari.trim().toLowerCase();
  const id = Number(S.saringDompet);
  const daftar = S.semuaBulan ? S.semua : S.transaksi;
  const kapan = S.semuaBulan ? 'semua bulan' : namaBulan(S.bulan);
  const cocok = daftar.filter((t) => (!S.tipe || (t.pinjaman ? 'pinjaman' : t.tipe) === S.tipe)
    && (!id || t.dompet_id === id || t.ke_dompet_id === id)
    && (!q || [t.kategori ?? 'Transfer', t.catatan, t.dompet, t.ke_dompet].join(' ').toLowerCase().includes(q)));
  const tampil = cocok.slice(0, S.banyakBaris);
  const hari = Map.groupBy ? Map.groupBy(tampil, (t) => t.tanggal) : tampil.reduce((m, t) => m.set(t.tanggal, [...(m.get(t.tanggal) ?? []), t]), new Map());
  const arus = (isi) => [[jumlahkan(isi, 'masuk'), 'Masuk'], [jumlahkan(isi, 'keluar'), 'Keluar'], [jumlahkan(isi, 'masuk', true), 'Pinjaman'], [jumlahkan(isi, 'keluar', true), 'Cicilan']].filter(([n]) => n).map(([n, nama]) => `${nama} ${rp(n)}`).join(', ');
  const total = S.semuaBulan && cocok.length ? `<p class="sub">${cocok.length} transaksi. ${arus(cocok)}</p>` : '';
  const lanjut = cocok.length > tampil.length ? `<button class="tombol" id="lanjut">Tampilkan ${Math.min(300, cocok.length - tampil.length)} lagi</button>` : '';
  $('#daftar').innerHTML = total + ([...hari].map(([iso, isi]) => {
    return `<section class="hari" id="hari-${iso}"><div class="hari-kepala"><h2>${tanggal(iso, { weekday: 'long', day: 'numeric', month: 'long', ...(S.semuaBulan && { year: 'numeric' }) })}</h2>
      <span class="sub">${arus(isi)}</span></div>
      <div class="rapat">${isi.map((t) => barisTransaksi(t)).join('')}</div></section>`;
  }).join('') + lanjut || (daftar.length
    ? `<div class="hampa"><p>Tidak ada transaksi yang cocok di ${kapan}.</p><button class="tombol" data-lihat="">Hapus saringan</button></div>`
    : `<div class="hampa"><p>Belum ada transaksi di ${kapan}.</p><button class="tombol" data-form="transaksi">Catat transaksi</button></div>`));
  if (lanjut) $('#lanjut').onclick = () => { S.banyakBaris += 300; isiDaftar(); };
}

/* ---------- Dompet, kategori, Excel ---------- */
function tampilDompet(el) {
  el.innerHTML = S.dompet.length ? `<div class="dompet">${S.dompet.map((d) => `
    <button class="kartu ${esc(d.warna)}" data-form="dompet" data-id="${d.id}" aria-label="Ubah dompet ${esc(d.nama)}, saldo ${rp(d.saldo)}">
      <span class="kartu-atas"><span>${ikon(JENIS[d.jenis])}${esc(d.nama)}</span>${ikon('pencil')}</span>
      <span><span class="kartu-saldo" data-angka="dompet-${d.id}" data-nilai="${d.saldo}">${rp(d.saldo)}</span><br>${esc(d.jenis)}${d.sampai ? `, ${ketSampai(d)}` : ''}</span></button>`).join('')}</div>`
    : '<div class="hampa"><p>Belum ada dompet. Tambahkan satu supaya transaksi bisa dicatat.</p></div>';
}

function tampilKategori(el) {
  const kelompok = (tipe, judul) => `<section><div class="bagian-kepala"><h2>${judul}</h2></div><div class="rapat">${S.kategori.filter((k) => k.tipe === tipe).map((k) => `
    <button class="baris" data-form="kategori" data-id="${k.id}">${ubin(k.warna, k.ikon)}<span><b>${esc(k.nama)}</b>${k.pinjaman ? '<span class="sub">Dihitung terpisah</span>' : ''}</span><span class="sub">${ikon('pencil')}</span></button>`).join('')}</div></section>`;
  el.innerHTML = `<div class="kategori">${kelompok('keluar', 'Pengeluaran')}${kelompok('masuk', 'Pemasukan')}</div>`;
}

const STATUS = {
  terbaru: ['check', 'Excel terbaru', 'File Excel sudah terbaru'],
  menulis: ['file-spreadsheet', 'Menulis Excel', 'Sedang menulis file Excel'],
  terkunci: ['triangle-alert', 'Tutup Excel dulu', 'File sedang dibuka di Excel'],
  gagal: ['triangle-alert', 'Excel gagal ditulis', 'File Excel gagal ditulis'],
};

function tampilExcel(el) {
  const x = S.excel;
  const ket = {
    terbaru: `Terakhir ditulis ${x.terakhir ? new Date(x.terakhir).toLocaleString('id-ID', { dateStyle: 'long', timeStyle: 'short' }) : ''}.`,
    menulis: 'Selesai dalam beberapa detik.',
    terkunci: 'Tutup file itu di Excel. Perubahan terbaru masuk otomatis setelahnya, dan catatan Anda tetap aman di aplikasi.',
    gagal: `Dicoba lagi otomatis. Penyebab: ${x.pesan}`,
  }[x.keadaan];
  el.innerHTML = `<div class="excel">
    <div class="excel-status">${ubin(['terkunci', 'gagal'].includes(x.keadaan) ? 'kuning' : 'hijau', STATUS[x.keadaan][0])}<div><h2>${STATUS[x.keadaan][2]}</h2><p class="sub">${esc(ket)}</p></div></div>
    ${x.cadangan ? `<div class="excel-status">${ubin(x.cadangan.keadaan === 'gagal' ? 'kuning' : 'hijau', { aman: 'check', menunggu: 'download', gagal: 'triangle-alert' }[x.cadangan.keadaan])}<div><h2>${{ aman: 'Cadangan GitHub sudah terbaru', menunggu: 'Mencadangkan ke GitHub', gagal: 'Cadangan GitHub gagal' }[x.cadangan.keadaan]}</h2><p class="sub">${esc({ aman: 'Database dan Excel tersimpan di repo privat Anda.', menunggu: 'Selesai dalam beberapa detik.', gagal: `Dicoba lagi otomatis. Penyebab: ${x.cadangan.pesan}` }[x.cadangan.keadaan])}</p></div></div>` : ''}
    ${x.neon ? `<div class="excel-status">${ubin(x.neon.pesan ? 'kuning' : 'hijau', x.neon.pesan ? 'triangle-alert' : 'check')}<div><h2>${x.neon.pesan ? 'Neon tidak tersambung' : 'Tersambung ke Neon'}</h2><p class="sub">${esc(x.neon.pesan ? `Data terakhir tetap bisa dilihat, tetapi belum bisa diubah. Penyebab: ${x.neon.pesan}` : 'Komputer dan web memakai data yang sama.')}</p></div></div>` : ''}
    ${x.web ? `<div class="deret"><a class="tombol utama" href="/api/excel/unduh">${ikon('download')}Unduh Excel</a></div>` : `<code>${esc(x.file)}</code>
    <div class="deret"><button class="tombol utama" data-excel="file">${ikon('file-spreadsheet')}Buka di Excel</button><button class="tombol" data-excel="folder">${ikon('folder-open')}Buka folder</button></div>`}
    <div><h2>Isi file</h2><br><ul>
      <li>Ringkasan: pemasukan, pengeluaran, selisih, dan pinjaman setiap bulan</li>
      <li>Transaksi: semua catatan dari awal, siap disaring</li>
      <li>Pengeluaran Per Kategori: satu baris per bulan</li>
      <li>Dompet: saldo awal, arus, dan saldo akhir</li></ul></div>
    <p class="sub">Satu file ini terus bertambah setiap Anda mencatat. Ubah data lewat aplikasi, karena perubahan langsung di Excel akan tertimpa.</p>
    <div><h2>Pulihkan data</h2><p class="sub">Kembali ke isi sebelum impor, sebelum salah hapus, atau hari sebelumnya.</p><br><button class="tombol" data-form="pulih">Pulihkan dari cadangan</button></div>
  </div>`;
}

function tampilStatusExcel() {
  const [i, singkat] = S.excel.neon?.pesan ? ['triangle-alert', 'Neon tidak tersambung'] : S.excel.cadangan?.keadaan === 'gagal' ? ['triangle-alert', 'Cadangan gagal'] : STATUS[S.excel.keadaan];
  $('#bilah-excel').innerHTML = `${ikon(i)}${singkat}`;
}

let timerExcel;
function pantauExcel() {
  clearTimeout(timerExcel);
  if (!S.excel.neon?.pesan && S.excel.keadaan === 'terbaru' && (S.excel.cadangan?.keadaan ?? 'aman') === 'aman') return;
  timerExcel = setTimeout(async () => {
    try {
      const putus = S.excel.neon?.pesan;
      S.excel = await api('GET', 'excel');
      if (putus && !S.excel.neon.pesan) return void muat();
      tampilStatusExcel();
      if (S.halaman === 'excel') tampilExcel($('#isi'));
    } catch { /* server mati: permintaan berikutnya dari pengguna yang memberi tahu */ }
    pantauExcel();
  }, S.excel.keadaan === 'menulis' ? 700 : 3000);
}

/* ---------- Formulir ---------- */
const lembar = $('#lembar');
const radio = (nama, nilai, pilih, isi) => `<label><input type="radio" name="${nama}" value="${esc(nilai)}" ${String(nilai) === String(pilih) ? 'checked' : ''}>${isi}</label>`;
const segmen = (nama, daftar, pilih, label) => `<fieldset class="segmen" style="--n:${daftar.length}" aria-label="${label}">${daftar.map(([v, n]) => radio(nama, v, pilih, `<span>${n}</span>`)).join('')}</fieldset>`;
const pilihWarna = (w) => `<fieldset class="lapang"><legend>Warna</legend><div class="pilihan kecil">${WARNA.map((v, i) => radio('warna', v, w, `<span><i class="ubin ${v}" role="img" aria-label="Warna ${i + 1} dari pink ke ungu"></i></span>`)).join('')}</div></fieldset>`;

function bukaLembar({ judul, isi, simpan, hapus, siap, lagi, tombol: namaTombol = 'Simpan' }) {
  lembar.innerHTML = `<form novalidate><div class="lembar-kepala"><h2 id="judul-lembar">${judul}</h2><button type="button" data-tutup aria-label="Tutup">${ikon('x')}</button></div>
    ${isi}<p class="galat" role="alert" hidden></p>
    <div class="lembar-kaki">${hapus ? `<button type="button" class="tombol bahaya" data-hapus>${ikon('trash-2')}Hapus</button>` : ''}<button type="button" class="tombol" data-tutup>Batal</button>${lagi ? '<button class="tombol" value="lagi">Simpan, catat lagi</button>' : ''}${namaTombol ? `<button class="tombol utama" data-simpan>${namaTombol}</button>` : ''}</div></form>`;
  const form = $('form', lembar);
  const jalankan = async (kerja, lanjut) => {
    const tombol = $$('.lembar-kaki button', form);
    tombol.forEach((b) => { b.disabled = true; });
    try {
      await kerja();
      if (!lanjut) lembar.close();
      await muat();
      lanjut?.();
    } catch (e) {
      const g = $('.galat', form);
      g.textContent = e.message;
      g.hidden = false;
      g.scrollIntoView({ block: 'nearest' });
    }
    tombol.forEach((b) => { b.disabled = false; });
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    jalankan(() => simpan(f), e.submitter?.value === 'lagi' ? () => lagi(f) : undefined);
  };
  // Enter di kolom isian selalu berarti Simpan, bukan tombol pertama di formulir.
  form.onkeydown = (e) => {
    if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); form.requestSubmit($('[data-simpan]', form)); }
  };
  $$('[data-tutup]', form).forEach((b) => { b.onclick = () => lembar.close(); });
  if (hapus) $('[data-hapus]', form).onclick = () => jalankan(hapus);
  siap?.(form);
  if (!lembar.open) lembar.showModal();
  $('[data-awal]', form)?.focus();
}

const uangDari = (teks, pesan) => {
  const n = bacaUang(teks);
  if (n === null) throw new Error(pesan);
  return n;
};
const kirim = (tabel, id, badan) => api(id ? 'PUT' : 'POST', id ? `${tabel}/${id}` : tabel, badan);

function pasangPratinjau(form) {
  const el = $('[data-uang]', form);
  const ket = $('[data-pratinjau]', form);
  const awal = ket.textContent;
  const segarkan = () => {
    const n = bacaUang(el.value);
    ket.textContent = !el.value.trim() ? awal : n === null ? 'Belum terbaca. Contoh: 25.000, 25rb, atau 1,5jt' : `Dicatat ${rp(n)}`;
  };
  el.oninput = () => {
    // Beri titik ribuan sambil mengetik, selama kursor di ujung dan isinya hanya angka.
    const polos = el.value.replace(/\./g, '');
    if (el.selectionStart === el.value.length && /^\d{1,15}$/.test(polos)) el.value = angkaIsian(Number(polos));
    segarkan();
  };
  if (el.value) segarkan();
}

const angkaIsian = (n) => n.toLocaleString('id-ID');
const FORM = {
  transaksi(id, isian) {
    if (!S.dompet.length) { bukaHalaman('dompet'); kabar('Tambahkan dompet dulu sebelum mencatat.'); return; }
    const lama = S.transaksi.find((t) => t.id === id) ?? (S.semuaBulan ? S.semua.find((t) => t.id === id) : undefined);
    const terakhir = Number(localStorage.getItem('dompet'));
    const t = lama ?? isian ?? {
      tipe: 'keluar', catatan: '',
      tanggal: hariIni().startsWith(S.bulan) ? hariIni() : `${S.bulan}-01`,
      dompet_id: S.dompet.some((d) => d.id === terakhir) ? terakhir : S.dompet[0].id,
    };
    const dompet = (pilih, nama, label) => `<label class="lapang"><span>${label}</span><select name="${nama}">${S.dompet.map((d) => `<option value="${d.id}" ${d.id === pilih ? 'selected' : ''}>${esc(d.nama)}</option>`).join('')}</select></label>`;
    bukaLembar({
      judul: lama ? 'Ubah transaksi' : 'Catat transaksi',
      isi: `${segmen('tipe', [['keluar', 'Keluar'], ['masuk', 'Masuk'], ['transfer', 'Transfer']], t.tipe, 'Jenis transaksi')}
        <label class="lapang jumlah"><span>Jumlah</span><input name="jumlah" data-uang data-awal autocomplete="off" placeholder="0" value="${lama ? angkaIsian(lama.jumlah) : ''}"><small data-pratinjau>Bisa ditulis 25.000, 25rb, atau 1,5jt</small></label>
        <fieldset class="lapang" data-kategori><legend>Kategori</legend><div class="pilihan"></div></fieldset>
        <div class="dua" data-dompet></div>
        <div class="dua"><label class="lapang"><span>Tanggal</span><input type="date" name="tanggal" value="${t.tanggal}"><span class="cepat"><button type="button" data-mundur="0">Hari ini</button><button type="button" data-mundur="1">Kemarin</button></span></label>
        <label class="lapang"><span>Catatan</span><input name="catatan" maxlength="200" placeholder="Boleh kosong" value="${esc(t.catatan)}"></label></div>`,
      lagi: lama ? undefined : (f) => FORM.transaksi(undefined, {
        tipe: f.tipe, tanggal: f.tanggal, catatan: '', dompet_id: Number(f.dompet_id), ke_dompet_id: Number(f.ke_dompet_id) || undefined,
      }),
      siap(form) {
        pasangPratinjau(form);
        $$('[data-mundur]', form).forEach((b) => {
          b.onclick = (e) => {
            e.preventDefault();
            const d = new Date();
            d.setDate(d.getDate() - Number(b.dataset.mundur));
            form.elements.tanggal.value = isoLokal(d);
          };
        });
        const gantiTipe = () => {
          const tipe = form.elements.tipe.value;
          const asal = Number(form.elements.dompet_id?.value) || t.dompet_id;
          const tujuan = t.ke_dompet_id ?? S.dompet.find((d) => d.id !== asal)?.id;
          $('[data-kategori]', form).hidden = tipe === 'transfer';
          $('[data-kategori] .pilihan', form).innerHTML = S.kategori.filter((k) => k.tipe === tipe)
            .map((k) => radio('kategori_id', k.id, t.kategori_id, `<span>${ubin(k.warna, k.ikon)}${esc(k.nama)}</span>`)).join('');
          $('[data-dompet]', form).innerHTML = tipe === 'transfer'
            ? dompet(asal, 'dompet_id', 'Dari dompet') + dompet(tujuan, 'ke_dompet_id', 'Ke dompet')
            : dompet(asal, 'dompet_id', 'Dompet');
        };
        $$('[name=tipe]', form).forEach((r) => { r.onchange = gantiTipe; });
        gantiTipe();
      },
      async simpan(f) {
        const badan = { ...f, jumlah: uangDari(f.jumlah, 'Isi jumlah, misalnya 25.000 atau 25rb.') };
        barisBaru = (await kirim('transaksi', id, badan)).id;
        localStorage.setItem('dompet', f.dompet_id);
        S.bulan = f.tanggal.slice(0, 7);
        kabar(lama ? 'Perubahan disimpan' : `${rp(badan.jumlah)} dicatat`);
        percikan();
      },
      hapus: lama && (async () => {
        await api('DELETE', `transaksi/${id}`);
        kabar('Transaksi dihapus', {
          nama: 'Urungkan',
          jalankan: () => api('POST', 'transaksi', lama).then(muat, (e) => kabar(e.message)),
        });
      }),
    });
  },
  dompet(id) {
    const lama = S.dompet.find((d) => d.id === id);
    const d = lama ?? { nama: '', jenis: 'Bank', warna: WARNA[S.dompet.length % WARNA.length], saldo_awal: 0 };
    bukaLembar({
      judul: lama ? 'Ubah dompet' : 'Tambah dompet',
      isi: `<label class="lapang"><span>Nama</span><input name="nama" data-awal maxlength="40" autocomplete="off" placeholder="Misalnya BCA atau GoPay" value="${esc(d.nama)}"></label>
        <div class="lapang"><span>Jenis</span>${segmen('jenis', Object.keys(JENIS).map((j) => [j, j]), d.jenis, 'Jenis dompet')}</div>
        <label class="lapang jumlah"><span>Saldo awal</span><input name="saldo_awal" data-uang autocomplete="off" value="${angkaIsian(d.saldo_awal)}"><small data-pratinjau>Saldo sebelum transaksi pertama dicatat</small></label>${pilihWarna(d.warna)}`,
      siap: pasangPratinjau,
      async simpan(f) {
        await kirim('dompet', id, { ...f, saldo_awal: uangDari(f.saldo_awal || '0', 'Isi saldo awal, misalnya 500.000.') });
        kabar('Dompet disimpan');
      },
      hapus: lama && (async () => { await api('DELETE', `dompet/${id}`); kabar('Dompet dihapus'); }),
    });
  },
  tampil() {
    bukaLembar({
      judul: 'Dompet di Ringkasan',
      isi: `<p class="sub">Dompet yang tidak dicentang tetap dihitung di saldo semua dompet.</p>
        <div class="daftar-centang">${S.dompet.map((d, i) => `<label class="centang"><input type="checkbox" value="${d.id}" ${d.tampil !== 0 ? 'checked' : ''} ${i ? '' : 'data-awal'}>${ikon(JENIS[d.jenis])}<span>${esc(d.nama)}</span><span class="uang">${rp(d.saldo)}</span></label>`).join('')}</div>`,
      async simpan() {
        if (S.dompet.some((d) => d.tampil === undefined)) throw new Error('Aplikasi perlu dimulai ulang. Tutup semua jendela terminalnya, buka lagi Jalankan.bat, lalu muat ulang halaman ini.');
        await api('PUT', 'dompet-tampil', { id: $$('.daftar-centang input:checked', lembar).map((el) => Number(el.value)) });
        kabar('Tampilan ringkasan disimpan');
      },
    });
  },
  kategori(id) {
    const lama = S.kategori.find((k) => k.id === id);
    const k = lama ?? { nama: '', tipe: 'keluar', warna: 'biru', ikon: 'circle-ellipsis' };
    bukaLembar({
      judul: lama ? 'Ubah kategori' : 'Tambah kategori',
      isi: `${lama ? `<input type="hidden" name="tipe" value="${k.tipe}">` : segmen('tipe', [['keluar', 'Pengeluaran'], ['masuk', 'Pemasukan']], k.tipe, 'Jenis kategori')}
        <label class="lapang"><span>Nama</span><input name="nama" data-awal maxlength="40" autocomplete="off" value="${esc(k.nama)}"></label>
        <label class="centang"><input type="checkbox" name="pinjaman" ${k.pinjaman ? 'checked' : ''}><span>Pinjaman atau cicilan, dihitung terpisah</span></label>${pilihWarna(k.warna)}
        <fieldset class="lapang"><legend>Ikon</legend><div class="pilihan kecil">${IKON.map((v) => radio('ikon', v, k.ikon, `<span title="${v}"><i class="ubin polos">${ikon(v)}</i></span>`)).join('')}</div></fieldset>`,
      async simpan(f) { await kirim('kategori', id, { ...f, pinjaman: !!f.pinjaman }); kabar('Kategori disimpan'); },
      hapus: lama && (async () => { await api('DELETE', `kategori/${id}`); kabar('Kategori dihapus'); }),
    });
  },
  anggaran() {
    const daftar = S.kategori.filter((k) => k.tipe === 'keluar' && !k.pinjaman);
    bukaLembar({
      judul: 'Anggaran per bulan',
      isi: `<p class="sub">Kosongkan yang tidak perlu dibatasi. Bisa ditulis 500rb atau 1,5jt.</p>
        <div class="daftar-centang">${daftar.map((k, i) => `<label class="centang">${ubin(k.warna, k.ikon)}<span>${esc(k.nama)}</span><input name="${k.id}" inputmode="text" autocomplete="off" placeholder="Tanpa batas" value="${k.anggaran ? angkaIsian(k.anggaran) : ''}" ${i ? '' : 'data-awal'}></label>`).join('')}</div>`,
      async simpan(f) {
        const anggaran = daftar.map((k) => {
          const n = f[k.id].trim() ? uangDari(f[k.id], `Anggaran ${k.nama} belum terbaca. Contoh: 500.000 atau 500rb.`) : null;
          return [k.id, n || null];
        });
        await api('PUT', 'anggaran', { anggaran });
        kabar('Anggaran disimpan');
      },
    });
  },
  cicilan(id) {
    const lama = S.cicilan.find((c) => c.id === id);
    const jatuh = lama ? lama.jatuh ?? lama.akhir : hariIni();
    bukaLembar({
      judul: lama ? 'Ubah cicilan' : 'Tambah cicilan',
      isi: `<label class="lapang"><span>Nama</span><input name="nama" data-awal maxlength="40" autocomplete="off" placeholder="Misalnya Cicilan Mobil" value="${esc(lama?.nama)}"></label>
        <label class="lapang jumlah"><span>Jumlah per bulan</span><input name="jumlah" data-uang autocomplete="off" placeholder="0" value="${lama ? angkaIsian(lama.jumlah) : ''}"><small data-pratinjau>Bisa ditulis 2.150.000 atau 2,15jt</small></label>
        <div class="dua"><label class="lapang"><span>Jatuh tempo berikutnya</span><input type="date" name="jatuh" value="${jatuh}"></label>
        <label class="lapang"><span>Berakhir pada</span><input type="date" name="akhir" value="${lama?.akhir ?? ''}"></label></div>
        <p class="sub">Berulang setiap bulan di tanggal yang sama. Kosongkan Berakhir Pada bila belum tahu. Pembayaran dikenali otomatis dari catatan cicilan yang jumlahnya sama atau menyebut namanya.</p>`,
      siap: pasangPratinjau,
      async simpan(f) {
        if (!f.jatuh) throw new Error('Isi tanggal jatuh tempo berikutnya.');
        if (f.akhir && f.akhir < f.jatuh) throw new Error('Tanggal berakhir harus setelah jatuh tempo berikutnya.');
        await kirim('cicilan', id, {
          nama: f.nama, jumlah: uangDari(f.jumlah, 'Isi jumlah, misalnya 2.150.000 atau 2,15jt.'), akhir: f.akhir || null,
          // Tanggal 31 tetap 31 walau bulan yang tampil lebih pendek.
          ...(lama && f.jatuh === jatuh ? { mulai: lama.jatuh?.slice(0, 7) ?? lama.mulai, tanggal: lama.tanggal } : { mulai: f.jatuh.slice(0, 7), tanggal: Number(f.jatuh.slice(8)) }),
        });
        kabar('Cicilan disimpan');
      },
      hapus: lama && (async () => { await api('DELETE', `cicilan/${id}`); kabar('Cicilan dihapus'); }),
    });
  },
  async dibayar(id) {
    const c = S.cicilan.find((x) => x.id === id);
    const tandai = (mulai) => api('PUT', `cicilan/${id}`, { nama: c.nama, jumlah: c.jumlah, tanggal: c.tanggal, akhir: c.akhir, mulai }).then(muat);
    try {
      await tandai(c.berikut);
      kabar(`${c.nama} ditandai sudah dibayar`, { nama: 'Urungkan', jalankan: () => tandai(c.mulai).catch((e) => kabar(e.message)) });
    } catch (e) { kabar(e.message); }
  },
  async pulih() {
    const NAMA = { harian: 'Awal hari itu', 'sebelum impor': 'Sebelum impor', 'sebelum batal': 'Sebelum impor dibatalkan', 'sebelum pulih': 'Sebelum pemulihan', 'sebelum neon': 'Sebelum disamakan dengan Neon', github: 'Cadangan GitHub' };
    const waktu = (w) => new Date(w).toLocaleString('id-ID', { dateStyle: 'long', timeStyle: 'short' });
    try {
      const { daftar, pesan } = await api('GET', 'pulih');
      bukaLembar({
        judul: 'Pulihkan dari cadangan', tombol: null,
        isi: `${pesan ? `<p class="sub">Cadangan GitHub tidak bisa dibaca. ${esc(pesan)}</p>` : ''}${daftar.length ? `<div class="rapat">${daftar.map((x) => `<button type="button" class="baris" data-cadangan="${esc(x.id)}">${ubin('hijau', 'folder-open')}<span><b>${waktu(x.waktu)}</b><span class="sub">${NAMA[x.jenis]}</span></span>${ikon('chevron-right')}</button>`).join('')}</div>` : '<p class="sub">Belum ada cadangan. Yang pertama dibuat sebelum perubahan berikutnya.</p>'}`,
        siap(form) {
          $$('[data-cadangan]', form).forEach((b, i) => {
            b.onclick = async () => {
              $$('[data-cadangan]', form).forEach((x) => { x.disabled = true; });
              try { periksa(b.dataset.cadangan, daftar[i], await api('GET', `pulih/periksa?id=${encodeURIComponent(b.dataset.cadangan)}`)); } catch (e) {
                const g = $('.galat', form);
                g.textContent = e.message;
                g.hidden = false;
                $$('[data-cadangan]', form).forEach((x) => { x.disabled = false; });
              }
            };
          });
        },
      });
    } catch (e) { kabar(e.message); }
    function periksa(id, x, { cadangan, sekarang }) {
      const isi = (r) => `${r.transaksi} transaksi${r.terakhir ? ` sampai ${tanggal(r.terakhir, { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}, ${r.dompet} dompet`;
      bukaLembar({
        judul: 'Pulihkan data ini?', tombol: 'Pulihkan',
        isi: `<div><b>Cadangan ${waktu(x.waktu)}</b><p>${isi(cadangan)}</p></div><div><b>Data sekarang</b><p>${isi(sekarang)}</p></div>
          <p class="sub">Semua catatan, dompet, kategori, anggaran, dan cicilan diganti dengan isi cadangan${S.excel.neon ? ', di komputer dan di web' : ''}. Data sekarang disimpan dulu, jadi bisa dikembalikan dari daftar yang sama.</p>`,
        async simpan() {
          await api('POST', 'pulih', { id });
          tampilImpor.lupakan();
          kabar('Data dipulihkan');
        },
      });
    }
  },
};

/* ---------- Interaksi umum ---------- */
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-buka],[data-form],[data-geser],[data-jendela],[data-excel],[data-hari],[data-lihat]');
  if (!el) return;
  const d = el.dataset;
  if (d.buka) bukaHalaman(d.buka);
  else if (d.form) FORM[d.form](d.id ? Number(d.id) : undefined);
  else if (d.hari) keHari(d.hari);
  else if (d.lihat !== undefined) lihatTransaksi({ tipe: d.lihat, cari: d.cari ?? '' });
  else if (d.jendela === 'tutup') aturJendela(false);
  else if (d.jendela === 'penuh') { $('#jendela').classList.toggle('penuh'); gambarGrafik(); }
  else if (d.excel) api('POST', 'excel/buka', { apa: d.excel }).catch((err) => kabar(err.message));
  else if (d.geser) {
    const [t, b] = S.bulan.split('-').map(Number);
    S.bulan = isoLokal(new Date(t, b - 1 + Number(d.geser), 1)).slice(0, 7);
    masukDari = Number(d.geser);
    muat();
  }
});
$('#nama-bulan').onclick = () => {
  const kini = hariIni().slice(0, 7);
  if (kini !== S.bulan) masukDari = kini > S.bulan ? 1 : -1;
  S.bulan = kini;
  muat();
};

document.addEventListener('keydown', (e) => {
  if ($('#pembuka')) return;
  if (e.target.matches?.('[data-hari]') && ['Enter', ' '].includes(e.key)) { e.preventDefault(); keHari(e.target.dataset.hari); return; }
  if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey && !lembar.open && !e.target.matches('input,select')) {
    e.preventDefault();
    FORM.transaksi();
  }
});

const tip = $('#tip');
const sembunyiTip = () => { tip.hidden = true; };
function tampilTip(el, x, y) {
  tip.textContent = el.dataset.tip;
  tip.hidden = false;
  const k = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - k.width - 8))}px`;
  tip.style.top = `${Math.max(8, y - k.height - 12)}px`;
}
document.addEventListener('pointermove', (e) => {
  const el = e.target.closest?.('[data-tip]');
  if (el) tampilTip(el, e.clientX, e.clientY); else if (!document.activeElement?.dataset?.tip) sembunyiTip();
});
document.addEventListener('focusin', (e) => {
  if (!e.target.dataset?.tip) { sembunyiTip(); return; }
  const k = e.target.getBoundingClientRect();
  tampilTip(e.target, k.x, k.y + 20);
});
document.addEventListener('scroll', sembunyiTip, true);

const gelap = matchMedia('(prefers-color-scheme: dark)');
const temaGelap = () => (document.documentElement.dataset.tema ?? (gelap.matches ? 'gelap' : 'terang')) === 'gelap';
const ikonTema = () => { $('#ganti-tema').innerHTML = ikon(temaGelap() ? 'sun' : 'moon'); };
$('#ganti-tema').onclick = () => {
  const tema = temaGelap() ? 'terang' : 'gelap';
  document.documentElement.dataset.tema = tema;
  localStorage.setItem('tema', tema);
  ikonTema();
};
gelap.addEventListener('change', ikonTema);
ikonTema();

const ikonGerak = () => {
  const b = $('#ganti-gerak');
  b.setAttribute('aria-pressed', bergerak());
  b.setAttribute('aria-label', 'Animasi');
  b.title = bergerak() ? 'Matikan Animasi' : 'Nyalakan Animasi';
};
$('#ganti-gerak').onclick = () => {
  const gerak = bergerak() ? 'tidak' : 'ya';
  document.documentElement.dataset.gerak = gerak;
  localStorage.setItem('gerak', gerak);
  ikonGerak();
};
ikonGerak();

$('#latar').insertAdjacentHTML('beforeend', bintang(KILAU_LATAR));
$$('.kilau').forEach((el) => el.insertAdjacentHTML('afterbegin', bintang(KILAU_PENUH)));

const tampilImpor = buatHalamanImpor({
  api, S, $, $$, esc, ikon, ubin, rp, tanggal, kabar, percikan, muat, bergerak, bukaLembar,
  animasikan: (el) => gerakkan(el, [{ transform: 'translateY(30px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 480, easing: PEGAS }),
});

const dock = $('#dock');
dock.innerHTML = Object.entries(HALAMAN).map(([k, v]) => `<button data-buka="${k}">${ubin(v.warna, v.ikon)}${v.nama}</button>`).join('')
  + `<hr><button data-form="transaksi">${ubin('kuning', 'plus')}Catat</button>`;
// Ikon dock membesar mengikuti jarak kursor, seperti di macOS.
dock.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse' || !bergerak()) return;
  for (const b of $$('button', dock)) {
    const k = b.getBoundingClientRect();
    const dekat = Math.max(0, 1 - Math.abs(e.clientX - k.x - k.width / 2) / 150);
    b.style.setProperty('--besar', (1 + .42 * dekat * dekat * (3 - 2 * dekat)).toFixed(3));
  }
});
dock.addEventListener('pointerleave', () => $$('button', dock).forEach((b) => b.style.removeProperty('--besar')));
dock.addEventListener('click', (e) => gerakkan(e.target.closest('button')?.querySelector('.ubin'), [
  { translate: '0 0' }, { translate: '0 -20px', offset: .35, easing: 'ease-in' }, { translate: '0 0', offset: .7 }, { translate: '0 -6px', offset: .85 }, { translate: '0 0' },
], { duration: 560, easing: 'ease-out' }));

// Cahaya di kartu mengikuti kursor; kartu dompet ikut miring.
$('#isi').addEventListener('pointermove', (e) => {
  const el = e.target.closest('.sorot, .dompet .kartu');
  if (!el || e.pointerType !== 'mouse' || !bergerak()) return;
  const k = el.getBoundingClientRect();
  const [x, y] = [(e.clientX - k.x) / k.width, (e.clientY - k.y) / k.height];
  el.style.setProperty('--mx', `${x * 100}%`);
  el.style.setProperty('--my', `${y * 100}%`);
  if (!el.matches('.kartu')) return;
  el.style.setProperty('--rx', `${(.5 - y) * 12}deg`);
  el.style.setProperty('--ry', `${(x - .5) * 12}deg`);
});
$('#isi').addEventListener('pointerout', (e) => {
  const el = e.target.closest('.dompet .kartu');
  if (el && !el.contains(e.relatedTarget)) ['--rx', '--ry'].forEach((v) => el.style.removeProperty(v));
});

const jam = () => { $('#jam').textContent = new Date().toLocaleString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
jam();
setInterval(jam, 10000);
new ResizeObserver(gambarGrafik).observe($('#isi'));
muat();
// Kembali ke halaman ini: tampilkan catatan yang masuk dari perangkat lain.
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.excel.neon && !lembar.open) muat(); });
