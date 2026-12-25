// Halaman Impor: pilih e-statement, periksa hasilnya, simpan.
export function buatHalamanImpor({ api, S, $, $$, esc, ikon, ubin, rp, tanggal, kabar, percikan, muat, bergerak, bukaLembar, animasikan }) {
  const I = { berkas: [], pilihan: {}, hasil: null, galat: '', proses: false, info: null };
  let urutan = 0;
  const wadah = () => (S.halaman === 'impor' ? $('#isi') : null);
  const siap = () => I.berkas.filter((b) => b.data && b.pakai && (b.dompet_id || b.data.penyedia));
  const perluSandi = (b) => b.kode === 'sandi';

  /** Tirai berkilau di atas halaman selama berkas dibaca, dicocokkan, atau disimpan. */
  function tahap(judul, ket = '', maju = 1, sisa = '') {
    const el = $('#memuat');
    $('b', el).textContent = judul;
    $('[role=status] span', el).textContent = ket;
    $('.maju', el).style.setProperty('--maju', maju);
    $('small', el).textContent = sisa;
  }
  async function kerjakan(tugas) {
    // Pekerjaan singkat tetap menampilkan tirai sebentar supaya tidak sekadar berkedip.
    const jeda = new Promise((r) => { setTimeout(r, bergerak() ? 900 : 0); });
    I.proses = true;
    $('#memuat').hidden = false;
    gambar();
    try { await tugas(); await jeda; } finally {
      I.proses = false;
      $('#memuat').hidden = true;
      gambar();
    }
  }
  // Berkas yang belum disimpan hilang bila tab dimuat ulang atau ditutup, jadi browser bertanya dulu.
  addEventListener('beforeunload', (e) => { if (I.berkas.length) e.preventDefault(); });
  $('#memuat').ondragover = $('#memuat').ondrop = (e) => e.preventDefault();

  // Server versi lama menjawab dengan bentuk yang berbeda, jadi jangan dipakai mengimpor.
  const USANG = 'Aplikasi baru saja diperbarui, tetapi yang berjalan masih versi lama. Tutup semua jendela terminal Catatan Keuangan, buka lagi Jalankan.bat, lalu muat ulang halaman ini.';
  const usang = () => !!I.info && I.info.usang !== false;

  async function muatInfo() {
    I.versi = S.versi;
    try {
      I.info = await api('GET', 'impor');
      if (I.galat === USANG) I.galat = '';
    } catch (e) { I.galat = e.message; }
    if (usang()) I.galat = USANG;
    gambar();
  }

  async function baca(b, sandi = '', lapor = () => {}) {
    Object.assign(b, { memuat: true, pesan: '', kode: '' });
    gambar();
    const isiFile = await b.file.arrayBuffer().catch(() => null);
    if (!isiFile) { Object.assign(b, { memuat: false, pesan: 'Berkas tidak bisa dibuka. Mungkin sudah dipindah atau dihapus.' }); return; }
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const tanya = setInterval(() => api('GET', `impor/kemajuan/${id}`).then((k) => { if (b.memuat) lapor(k.maju); }, () => {}), 300);
    try {
      const r = await fetch('/api/impor/baca', {
        method: 'POST', body: isiFile, signal: AbortSignal.timeout(300000),
        headers: { 'x-id': id, 'content-type': 'application/octet-stream', 'x-nama': encodeURIComponent(b.file.name), 'x-sandi': encodeURIComponent(sandi) },
      });
      const isi = await r.json();
      if (r.ok) Object.assign(b, { data: isi, pakai: isi.cocok !== false }); else Object.assign(b, { pesan: isi.pesan, kode: isi.kode });
    } catch (e) { b.pesan = e.name === 'TimeoutError' ? 'Berkas ini terlalu lama dibaca, jadi dihentikan. Coba pecah menjadi berkas yang lebih kecil.' : 'Berkas gagal dibaca. Pastikan aplikasi masih berjalan.'; }
    clearInterval(tanya);
    b.memuat = false;
  }

  /** Membaca beberapa berkas sambil menunjukkan persen dan perkiraan sisa waktunya. */
  async function bacaSemua(daftar, sandi) {
    // Gambar jauh lebih lama dibaca daripada PDF.
    const bobot = daftar.map((b) => (/\.(jpe?g|png)$/i.test(b.file.name) ? 12 : 1 + b.file.size / 150000));
    const total = bobot.reduce((a, b) => a + b, 0);
    const mulai = performance.now();
    let lewat = 0;
    for (const [i, b] of daftar.entries()) {
      let bagian = 0;
      const lapor = (p) => {
        bagian = Math.max(bagian, p);
        const maju = (lewat + bagian * bobot[i]) / total;
        const detik = (performance.now() - mulai) / 1000;
        const sisa = Math.ceil(detik / maju - detik);
        const waktu = detik < 1 || maju < .05 ? '' : sisa >= 60 ? `, sekitar ${Math.ceil(sisa / 60)} menit lagi` : `, sekitar ${Math.max(1, sisa)} detik lagi`;
        tahap(daftar.length > 1 ? `Membaca berkas ${i + 1} dari ${daftar.length}` : 'Membaca berkas', b.file.name, maju, `${Math.round(maju * 100)}%${waktu}`);
      };
      lapor(0);
      await baca(b, sandi, lapor);
      lapor(1);
      lewat += bobot[i];
    }
    tahap('Mencocokkan mutasi', 'Memisahkan pindah dana antar akun Anda');
    await ulang();
  }

  async function tambah(files) {
    if (!I.info || usang()) await muatInfo();
    if (usang()) return;
    const baru = [...files].filter((f) => !I.berkas.some((b) => b.file.name === f.name && b.file.size === f.size)).map((file) => ({ file }));
    if (!baru.length) { gambar(); return; }
    I.berkas.push(...baru);
    await kerjakan(() => bacaSemua(baru));
  }

  const badan = () => ({
    berkas: siap().map((b) => ({ ...b.data, dompet_id: b.dompet_id || null })),
    pilihan: Object.fromEntries(siap().flatMap((b, i) => Object.entries(b.pilihan ?? {}).map(([n, p]) => [`${i}:${n}`, p]))),
  });
  async function ulang() {
    const u = ++urutan;
    I.galat = '';
    if (!siap().length) { I.hasil = null; gambar(); return; }
    try {
      const hasil = await api('POST', 'impor/pratinjau', badan());
      if (u !== urutan) return;
      I.hasil = hasil;
    } catch (e) {
      if (u !== urutan) return;
      I.hasil = null;
      I.galat = e.message;
    }
    gambar();
  }

  async function simpan() {
    let banyak = 0;
    await kerjakan(async () => {
      try {
        tahap('Menyimpan mutasi', `${I.hasil.baris.length} mutasi`);
        const h = await api('POST', 'impor', badan());
        const akhir = h.baris.map((b) => b.tanggal).sort().at(-1);
        if (akhir) S.bulan = akhir.slice(0, 7);
        I.berkas = I.berkas.filter((b) => !siap().includes(b));
        I.hasil = null;
        banyak = h.baris.length;
        I.info = await api('GET', 'impor');
        await muat();
      } catch (e) { I.galat = e.message; }
    });
    if (banyak) { kabar(`${banyak} mutasi disimpan`); percikan(); }
  }

  /* ---------- Tampilan ---------- */
  const nama = (id) => (I.hasil?.dompet ?? S.dompet).find((d) => d.id === id)?.nama ?? '';
  const tgl = (t) => tanggal(t, { day: 'numeric', month: 'short' });

  /** Akun yang dikenal tetapi dompetnya belum tersimpan; dibuat saat disimpan. */
  const penyediaDari = (id) => I.hasil?.dompet.find((d) => d.id === id && d.baru)?.penyedia;
  const belumAda = (m) => (I.info?.tanpaDompet ?? []).filter((p) => p.id !== penyediaDari(m.dompet_id));
  const nilaiDompet = (id) => (penyediaDari(id) ? `p:${penyediaDari(id)}` : `d:${id}`);

  function pilihanJenis(m, kategori, dompet, terpilih, atribut) {
    const o = (v, n) => `<option value="${v}" ${v === terpilih ? 'selected' : ''}>${esc(n)}</option>`;
    return `<select ${atribut} aria-label="Jenis untuk ${esc(m.ket)}">${terpilih ? '' : '<option value="" selected disabled>Pilih jenisnya</option>'}
      <optgroup label="Pindah dana ${m.arah === 'keluar' ? 'ke' : 'dari'}">${[...dompet.filter((d) => d.id !== m.dompet_id).map((d) => [`d:${d.id}`, d.nama]), ...belumAda(m).map((p) => [`p:${p.id}`, p.nama])].map(([v, n]) => o(v, `${m.arah === 'keluar' ? 'Ke' : 'Dari'} ${n}`)).join('')}</optgroup>
      <optgroup label="${m.arah === 'keluar' ? 'Pengeluaran' : 'Pemasukan'}">${kategori.filter((k) => k.tipe === m.arah).map((k) => o(`k:${k.id}`, k.nama)).join('')}</optgroup>
      ${atribut.includes('data-tunggu') ? '' : o('x', 'Jangan dicatat')}</select>`;
  }

  const ALASAN = {
    coins: () => 'GoPay Coins adalah poin, bukan uang',
    later: () => 'Dibayar dengan GoPay Later, dihitung saat tagihannya dibayar',
    sapuan: () => 'Saldo GoPay dipindahkan otomatis ke GoPay Tabungan, masih di dompet yang sama',
    ingat: () => 'Mengikuti transaksi sebelumnya ke penerima yang sama',
    batal: () => 'Ditahan lalu dikembalikan pada menit yang sama',
    gambar: () => 'Tulisan di gambar kurang jelas, cocokkan nominal dan tanggalnya',
    tidakAda: (m) => `Tertulis ${m.arah === 'masuk' ? 'dari' : 'ke'} ${esc(nama(m.lawan))}, tetapi tidak ada di e-statement ${esc(nama(m.lawan))} Anda. Dianggap akun orang lain`,
  };

  function barisMutasi(grup) {
    const m = grup[0];
    const pindah = m.jenis === 'transfer';
    const terpilih = m.jenis === 'abaikan' ? 'x' : pindah ? nilaiDompet(m.arah === 'keluar' ? m.ke : m.dari) : m.jenis === 'menunggu' ? '' : `k:${m.kategori_id}`;
    const dompet = I.hasil.dompet.filter((d) => !d.baru);
    const kat = I.hasil.kategori.find((k) => k.id === m.kategori_id);
    const lambang = pindah || m.jenis === 'menunggu' ? ubin('kuning', 'arrow-left-right') : kat ? ubin(kat.warna, kat.ikon) : ubin('ungu', 'x');
    const judul = pindah ? `${esc(nama(m.dari))} ke ${esc(nama(m.ke))}` : m.jenis === 'menunggu' ? `Pindah dana, akun ${m.arah === 'keluar' ? 'tujuan' : 'asal'} belum diketahui` : esc(nama(m.dompet_id));
    const alasan = m.kembar ? `Ada uang ${m.arah === 'masuk' ? 'keluar dari' : 'masuk ke'} ${esc(nama(m.kembar.dompet_id))} berjumlah sama pada ${tgl(m.kembar.tanggal)}. Bila itu Anda sendiri, pilih ${m.arah === 'masuk' ? 'Dari' : 'Ke'} ${esc(nama(m.kembar.dompet_id))}` : ALASAN[m.alasan] ? ALASAN[m.alasan](m) : m.digabung ? `Digabung dengan catatan ${esc(nama(m.arah === 'masuk' ? m.dari : m.ke))} yang sudah ada` : m.ragu ? (grup.length > 1 ? 'Jumlahnya sama dan waktunya berdekatan' : 'Tertulis nama e-wallet, belum pasti akun Anda') : m.sudah ? 'Sudah tercatat, tidak digandakan' : '';
    return `<li class="mutasi">${lambang}
      <span class="mutasi-isi"><b>${judul}</b><span class="sub" title="${esc(m.ket)}">${tgl(m.tanggal)}, ${esc(m.ket)}</span>${alasan ? `<span class="alasan">${alasan}</span>` : ''}</span>
      <span class="uang">${pindah || m.jenis === 'menunggu' ? '' : m.arah === 'masuk' ? '+' : '−'}${rp(m.jumlah)}</span>
      ${m.sudah ? '' : grup.length > 1 ? `<button class="tombol" data-pisah="${grup.map((x) => x.kunci).join(',')}">Bukan pindah dana</button>` : pilihanJenis(m, I.hasil.kategori.filter((k) => k.id === m.kategori_id || S.kategori.some((x) => x.id === k.id)), dompet, terpilih, `data-kunci="${m.kunci}"`)}</li>`;
  }

  function bagian(judul, ket, isi, jumlah, terbuka) {
    if (!isi.length) return '';
    return `<details class="bagian" data-bagian="${judul}" ${terbuka ? 'open' : ''}><summary><h2>${judul}</h2><span class="sub">${isi.length} mutasi</span>${jumlah === null ? '' : `<span class="uang">${rp(jumlah)}</span>`}</summary>
      ${ket ? `<p class="sub">${ket}</p>` : ''}<ul>${isi.map(barisMutasi).join('')}</ul></details>`;
  }

  function hasilHtml(terbuka) {
    const h = I.hasil;
    if (!h) return '';
    const grup = Object.values(h.baris.reduce((o, m) => { (o[m.jenis === 'transfer' ? `t${m.transaksi}` : m.kunci] ??= []).push(m); return o; }, {}))
      .map((g) => g.sort((a) => (a.arah === 'keluar' ? -1 : 1))).sort((a, b) => a[0].tanggal.localeCompare(b[0].tanggal));
    const cek = grup.filter(([m]) => m.ragu || m.jenis === 'menunggu');
    const ambil = (j) => grup.filter(([m]) => m.jenis === j && !m.ragu);
    const total = (l) => l.reduce((n, [m]) => n + m.jumlah, 0);
    const pinjaman = ([m]) => !!h.kategori.find((k) => k.id === m.kategori_id)?.pinjaman;
    const biasa = (j) => ambil(j).filter((g) => !pinjaman(g));
    const [masuk, keluar, pindah, abai] = [biasa('masuk'), biasa('keluar'), ambil('transfer'), ambil('abaikan')];
    const utang = grup.filter((g) => pinjaman(g) && !g[0].ragu);
    const buka = (j, bawaan) => terbuka[j] ?? bawaan;
    const dobel = h.dobel.reduce((a, b) => a + b, 0);
    const serupa = h.serupa.reduce((a, b) => a + b, 0);
    const baru = h.dompet.filter((d) => d.baru).map((d) => d.nama);
    const saldo = h.dompet.filter((d) => d.disesuaikan).map((d) => `${d.nama} ${rp(d.saldo)}`);
    const totalJenis = (j) => total(grup.filter((g) => g[0].jenis === j && !pinjaman(g)));
    const totalUtang = total(grup.filter(pinjaman));
    return `<section class="hasil">
      <div class="sorot hasil-angka">
        <div><small>Pemasukan</small><span class="uang">${rp(totalJenis('masuk'))}</span></div>
        <div><small>Pengeluaran</small><span class="uang">${rp(totalJenis('keluar'))}</span></div>
        <div><small>Pindah dana, tidak dihitung</small><span class="uang">${rp(totalJenis('transfer'))}</span></div>
        ${totalUtang ? `<div><small>Pinjaman dan cicilan, dihitung terpisah</small><span class="uang">${rp(totalUtang)}</span></div>` : ''}
      </div>
      ${[dobel && `${dobel} mutasi sudah pernah diimpor dan dilewati.`, serupa && `${serupa} mutasi tertulis di dua e-statement (GoPay dan Jago) dan dihitung sekali.`, h.diubah.length && `${h.diubah.map((m) => `${rp(m.jumlah)} di ${nama(m.dompet_id)} (${tgl(m.tanggal)})`).join(', ')} ternyata tidak ada di e-statement akun lawannya, jadi tidak lagi dianggap pindah dana.`, baru.length && `Dompet baru: ${baru.join(', ')}.`, saldo.length && `Saldo disamakan dengan e-statement: ${saldo.join(', ')}.`].filter(Boolean).map((t) => `<p class="sub">${esc(t)}</p>`).join('')}
      ${bagian('Perlu dicek', 'Yang dibiarkan menunggu tidak dihitung sebagai pemasukan, dan dipasangkan otomatis saat e-statement akun lawannya diimpor.', cek, null, buka('Perlu dicek', true))}
      ${bagian('Pemasukan', 'Bila ada yang sebenarnya dari akun Anda sendiri, ganti ke Pindah dana.', masuk, total(masuk), buka('Pemasukan', true))}
      ${bagian('Pindah dana', '', pindah, total(pindah), buka('Pindah dana', false))}
      ${bagian('Pengeluaran', '', keluar, total(keluar), buka('Pengeluaran', false))}
      ${bagian('Pinjaman dan cicilan', '', utang, null, buka('Pinjaman dan cicilan', false))}
      ${bagian('Tidak dicatat', '', abai, null, buka('Tidak dicatat', false))}
      ${h.baris.length ? `<div class="impor-kaki"><button class="tombol utama" data-simpan-impor>${ikon('check')}Simpan ${h.baris.length} mutasi</button></div>` : '<p>Tidak ada mutasi baru di berkas ini.</p>'}
    </section>`;
  }

  function berkasHtml(b, i) {
    const d = b.data;
    const ket = b.memuat ? 'Sedang dibaca' : d ? `${d.baris.length} mutasi, ${tgl(d.periode.awal)} sampai ${tanggal(d.periode.akhir, { day: 'numeric', month: 'short', year: 'numeric' })}` : b.pesan;
    const mutu = !d ? '' : d.cocok === false ? '<span class="alasan">Hitungan tidak cocok dengan saldo tercetak, mungkin ada yang salah baca. Berkas ini tidak disertakan kecuali Anda mencentangnya.</span>'
      : d.cocok ? '' : `<span class="alasan">Tidak ada saldo pembanding di berkas ini${d.ragu ? `, dan arah ${d.ragu} mutasi ditebak dari keterangannya` : ''}. Periksa hasilnya.</span>`;
    const catatan = d?.catatan ? `<span class="alasan">${esc(d.catatan)}</span>` : '';
    return `<li class="berkas">${ubin(d ? 'hijau' : 'magenta', b.pesan ? 'triangle-alert' : 'receipt')}
      <span class="mutasi-isi"><b>${esc(b.file.name)}</b><span class="sub" role="status">${esc(ket)}</span>${mutu}${catatan}</span>
      ${perluSandi(b) ? `<form class="sandi" data-sandi="${i}"><input type="password" autocomplete="off" placeholder="Kata sandi PDF" aria-label="Kata sandi untuk ${esc(b.file.name)}"><button class="tombol utama">Buka</button></form>` : ''}
      ${d ? `<select data-akun="${i}" aria-label="Akun untuk ${esc(b.file.name)}">
        ${d.penyedia ? `<option value="">${esc(I.info?.penyedia.find((p) => p.id === d.penyedia)?.nama ?? d.penyedia)} (otomatis)</option>` : `<option value="" ${b.dompet_id ? '' : 'selected'} disabled>Pilih akun</option>`}
        ${S.dompet.map((x) => `<option value="${x.id}" ${x.id === b.dompet_id ? 'selected' : ''}>${esc(x.nama)}</option>`).join('')}</select>
        <label class="centang"><input type="checkbox" data-pakai="${i}" ${b.pakai ? 'checked' : ''}>Sertakan</label>` : ''}
      <button class="bilah-ikon" data-buang="${i}" aria-label="Keluarkan ${esc(b.file.name)}">${ikon('x')}</button></li>`;
  }

  function gambar() {
    const el = wadah();
    if (!el) return;
    const terbuka = Object.fromEntries($$('details.bagian', el).map((d) => [d.dataset.bagian, d.open]));
    const fokus = document.activeElement?.closest?.('#isi') && [...document.activeElement.attributes].find((a) => /^data-(kunci|akun|pakai|tunggu)$/.test(a.name));
    const info = I.info;
    const tunggu = info?.menunggu ?? [];
    el.innerHTML = `<div class="impor" ${I.proses ? 'inert' : ''}>
      <label class="jatuh ${I.berkas.length ? 'terisi' : ''}"><input type="file" id="pilih-berkas" multiple accept=".pdf,.csv,.txt,.xlsx,.jpg,.jpeg,.png">${ubin('kuning', 'download')}
        <span><b>Pilih atau seret e-statement ke sini</b><span class="sub">PDF, CSV, XLSX, atau tangkapan layar JPG dan PNG. Boleh beberapa akun dan bulan sekaligus. Berkas dibaca di komputer ini saja.</span></span></label>
      ${I.galat ? `<p class="galat" role="alert">${esc(I.galat)}</p>` : ''}
      ${I.berkas.length ? `<ul class="daftar-berkas">${I.berkas.map(berkasHtml).join('')}</ul>` : ''}
      ${hasilHtml(terbuka)}
      ${tunggu.length ? `<section><div class="bagian-kepala"><h2>Menunggu akun lawannya</h2></div><p class="sub">Pindah dana ini belum dihitung. Impor e-statement akun lawannya, atau tentukan sendiri.</p>
        <ul>${tunggu.map((m) => `<li class="mutasi">${ubin('kuning', 'arrow-left-right')}<span class="mutasi-isi"><b>${m.arah === 'keluar' ? 'Keluar dari' : 'Masuk ke'} ${esc(m.dompet)}</b><span class="sub" title="${esc(m.ket)}">${tgl(m.tanggal)}, ${esc(m.ket)}</span></span><span class="uang">${rp(m.jumlah)}</span>${pilihanJenis(m, S.kategori, S.dompet, '', `data-tunggu="${m.id}"`)}</li>`).join('')}</ul></section>` : ''}
      ${info?.riwayat.length ? `<section><div class="bagian-kepala"><h2>Sudah diimpor</h2>${info.terakhir ? '<button class="tombol" data-batal-impor>Batalkan impor terakhir</button>' : ''}</div><ul class="riwayat">${info.riwayat.map((r) => `<li><b>${esc(r.dompet)}</b><span>${tgl(r.awal)} sampai ${tanggal(r.akhir, { day: 'numeric', month: 'short', year: 'numeric' })}</span><span class="sub">${r.banyak} mutasi</span></li>`).join('')}</ul></section>` : ''}
    </div>`;
    if (fokus) $(`[${fokus.name}="${CSS.escape(fokus.value)}"]`, el)?.focus();
    if (I.hasil && !I.pernah) animasikan($('.hasil', el));
    I.pernah = !!I.hasil;
    pasang(el);
  }

  const uraikan = (v, arah) => (v === 'x' ? { tipe: 'abaikan' } : v[0] === 'd' ? { tipe: 'transfer', dompet_id: Number(v.slice(2)) } : v[0] === 'p' ? { tipe: 'transfer', penyedia: v.slice(2) } : { tipe: arah, kategori_id: Number(v.slice(2)) });
  function pilih(kunci, p) {
    const [i, n] = kunci.split(':');
    const b = siap()[i];
    (b.pilihan ??= {})[n] = p;
  }

  function pasang(el) {
    const input = $('#pilih-berkas', el);
    input.onchange = () => tambah(input.files);
    const jatuh = $('.jatuh', el);
    jatuh.ondragover = (e) => { e.preventDefault(); jatuh.classList.add('siap'); };
    jatuh.ondragleave = () => jatuh.classList.remove('siap');
    jatuh.ondrop = (e) => { e.preventDefault(); jatuh.classList.remove('siap'); tambah(e.dataTransfer.files); };
    $$('[data-sandi]', el).forEach((f) => { f.onsubmit = async (e) => { e.preventDefault(); const b = I.berkas[f.dataset.sandi]; const sandi = $('input', f).value; await kerjakan(() => bacaSemua([b], sandi)); }; });
    // Pilihan per mutasi tetap berlaku; ganti akun menghapusnya karena dompet lawannya bisa berubah.
    $$('[data-akun]', el).forEach((s) => { s.onchange = () => { Object.assign(I.berkas[s.dataset.akun], { dompet_id: Number(s.value) || null, pilihan: {} }); ulang(); }; });
    $$('[data-pakai]', el).forEach((c) => { c.onchange = () => { I.berkas[c.dataset.pakai].pakai = c.checked; ulang(); }; });
    $$('[data-buang]', el).forEach((b) => { b.onclick = () => { I.berkas.splice(b.dataset.buang, 1); ulang(); }; });
    $$('[data-kunci]', el).forEach((s) => { s.onchange = () => { pilih(s.dataset.kunci, uraikan(s.value, I.hasil.baris.find((m) => m.kunci === s.dataset.kunci).arah)); ulang(); }; });
    $$('[data-pisah]', el).forEach((b) => {
      b.onclick = () => {
        for (const kunci of b.dataset.pisah.split(',')) {
          const { arah } = I.hasil.baris.find((m) => m.kunci === kunci);
          const lain = S.kategori.filter((k) => k.tipe === arah);
          pilih(kunci, { tipe: arah, kategori_id: (lain.find((k) => k.nama === 'Lainnya') ?? lain[0]).id });
        }
        ulang();
      };
    });
    $$('[data-tunggu]', el).forEach((s) => {
      s.onchange = async () => {
        const m = I.info.menunggu.find((x) => x.id === Number(s.dataset.tunggu));
        try { await api('POST', `impor/menunggu/${m.id}`, uraikan(s.value, m.arah)); kabar('Mutasi dicatat'); await muat(); } catch (e) { kabar(e.message); }
        muatInfo();
      };
    });
    const batal = $('[data-batal-impor]', el);
    if (batal) {
      batal.onclick = () => {
        const t = I.info.terakhir;
        bukaLembar({
          judul: 'Batalkan impor terakhir?', tombol: 'Batalkan impor',
          isi: `<div><b>${new Date(t.waktu).toLocaleString('id-ID', { dateStyle: 'long', timeStyle: 'short' })}, ${t.banyak} mutasi</b><p class="sub">${t.berkas.map(esc).join(', ')}</p></div>
            <p>Transaksi dari impor ini dihapus, termasuk yang sudah Anda ubah kategorinya, dan saldonya kembali seperti sebelumnya. Catatan lain tetap ada.</p>`,
          async simpan() {
            await api('POST', 'impor/batal', { waktu: t.waktu });
            I.info = null;
            kabar('Impor dibatalkan');
          },
        });
      };
    }
    const s = $('[data-simpan-impor]', el);
    if (s) s.onclick = simpan;
  }

  const tampil = () => { gambar(); if (!I.info || usang() || I.versi !== S.versi) muatInfo(); };
  tampil.lupakan = () => { I.info = null; };
  return tampil;
}
