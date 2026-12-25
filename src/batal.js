// Jurnal setiap impor: isi sebelum dan sesudahnya, supaya impor terakhir bisa dibatalkan tanpa menghapus catatan lain.
const TABEL = ['dompet', 'kategori', 'transaksi', 'impor', 'mutasi', 'setelan'];
const KUNCI_JURNAL = 'batal_impor';
const DISIMPAN = 3;
const kunci = (t) => (t === 'setelan' ? 'kunci' : 'id');
const sama = (a, b) => !!b && Object.keys(a).every((k) => a[k] === b[k]);

export class GagalBatal extends Error {}

export function buatBatal(db) {
  const satu = (sql, ...p) => db.prepare(sql).get(...p);
  const jalan = (sql, ...p) => db.prepare(sql).run(...p);
  const kini = (t, id) => satu(`SELECT * FROM ${t} WHERE ${kunci(t)} = ?`, id);
  const foto = () => Object.fromEntries(TABEL.map((t) => [t, new Map(db.prepare(`SELECT * FROM ${t}`).all()
    .filter((b) => ![KUNCI_JURNAL, 'sandi_pdf'].includes(b.kunci)).map((b) => [b[kunci(t)], b]))]));
  const baca = () => JSON.parse(satu('SELECT nilai FROM setelan WHERE kunci = ?', KUNCI_JURNAL)?.nilai ?? '[]');
  const tulis = (daftar) => jalan('INSERT INTO setelan VALUES (?,?) ON CONFLICT (kunci) DO UPDATE SET nilai = excluded.nilai', KUNCI_JURNAL, JSON.stringify(daftar));
  const bersaldo = (m) => !!satu('SELECT 1 AS ada FROM impor WHERE dompet_id = ? AND saldo_akhir IS NOT NULL AND akhir >= ?', m.dompet_id, m.tanggal);

  /** Jalankan impor sambil mencatat apa saja yang diubahnya. */
  function catat(kerja) {
    const lama = foto();
    const hasil = kerja();
    const baru = foto();
    const isi = Object.fromEntries(TABEL.map((t) => [t, {
      baru: [...baru[t]].filter(([id]) => !lama[t].has(id)).map(([, b]) => b),
      ubah: [...lama[t]].filter(([id, b]) => baru[t].has(id) && !sama(b, baru[t].get(id))).map(([id, b]) => [b, baru[t].get(id)]),
      hilang: [...lama[t]].filter(([id]) => !baru[t].has(id)).map(([, b]) => b),
    }]));
    // Mutasi lama yang masih menunggu: bila nanti ditentukan pengguna, saldonya ikut bergantung pada impor ini.
    const menunggu = [...lama.mutasi.keys()].filter((id) => baru.mutasi.get(id)?.menunggu);
    tulis([...baca(), { waktu: new Date().toISOString(), isi, menunggu }].slice(-DISIMPAN));
    return hasil;
  }

  /** Impor terakhir, bila masih bisa dibatalkan. Impor sesudahnya bisa bergantung pada yang lama, jadi hanya yang terakhir. */
  function puncak() {
    const j = baca().at(-1);
    return j?.isi.impor.baru.some((i) => i.id === satu('SELECT MAX(id) AS n FROM impor').n) ? j : null;
  }

  function batalkan(waktu) {
    const j = puncak();
    if (!j || j.waktu !== waktu) throw new GagalBatal('Impor ini sudah tidak bisa dibatalkan. Muat ulang halaman, atau pakai Pulihkan Dari Cadangan.');
    const { isi } = j;
    const titipan = (m) => (m.arah === 'masuk' ? m.jumlah : -m.jumlah);
    // Yang ditentukan pengguna sesudah impor ini, saat saldonya masih dititipkan di saldo awal.
    const ditentukan = [...isi.mutasi.baru.filter((m) => m.menunggu).map((m) => m.id), ...j.menunggu].map((id) => kini('mutasi', id)).filter((m) => m && !m.menunggu);
    const dititip = ditentukan.filter(bersaldo);
    // Saldo awal yang dikoreksi pengguna sesudahnya tidak bisa dihitung mundur.
    for (const [, sesudah] of isi.dompet.ubah) {
      const d = kini('dompet', sesudah.id);
      const seharusnya = sesudah.saldo_awal - dititip.reduce((n, m) => (m.dompet_id === sesudah.id ? n + titipan(m) : n), 0);
      if (d && d.saldo_awal !== seharusnya) throw new GagalBatal(`Saldo awal ${d.nama} sudah diubah sesudah impor ini, jadi tidak bisa dibatalkan otomatis. Pakai Pulihkan Dari Cadangan di halaman Excel.`);
    }
    // Catatan lama yang ikut diubah impor ini lalu diubah lagi sesudahnya tidak boleh tertimpa.
    for (const t of ['transaksi', 'impor', 'mutasi']) {
      if (isi[t].ubah.some(([, sesudah]) => !sama(sesudah, kini(t, sesudah.id))) || isi[t].hilang.some((b) => kini(t, b.id))) {
        throw new GagalBatal('Catatan yang digabung oleh impor ini sudah diubah lagi sesudahnya, jadi tidak bisa dibatalkan otomatis. Pakai Pulihkan Dari Cadangan di halaman Excel.');
      }
    }
    const buang = new Set();
    const milikImpor = new Set(isi.mutasi.baru.map((m) => m.id));
    for (const m of ditentukan) if (milikImpor.has(m.id) && m.transaksi_id) buang.add(m.transaksi_id);
    for (const b of isi.transaksi.baru) {
      const x = kini('transaksi', b.id);
      // Nomor yang sama bisa sudah dipakai catatan manual baru; yang itu tidak tertaut ke mutasi mana pun, dan isinya lain.
      // Biaya admin juga tidak tertaut, tetapi tetap dikenali walau kategori atau catatannya sudah diubah.
      if (x && (['tanggal', 'tipe', 'jumlah', 'dompet_id'].every((k) => b[k] === x[k]) || satu('SELECT 1 AS ada FROM mutasi WHERE transaksi_id = ?', b.id))) buang.add(b.id);
    }
    for (const m of isi.mutasi.baru) jalan('DELETE FROM mutasi WHERE id = ?', m.id);
    for (const id of buang) jalan('DELETE FROM transaksi WHERE id = ?', id);
    for (const i of isi.impor.baru) jalan('DELETE FROM impor WHERE id = ?', i.id);
    // Tanpa saldo e-statement dari impor ini, yang ditentukan sendiri dihitung penuh dan tidak lagi dititipkan.
    for (const m of dititip) if (milikImpor.has(m.id) || !bersaldo(m)) jalan('UPDATE dompet SET saldo_awal = saldo_awal + ? WHERE id = ?', titipan(m), m.dompet_id);
    for (const [lama, sesudah] of isi.dompet.ubah) jalan('UPDATE dompet SET saldo_awal = saldo_awal + ? WHERE id = ?', lama.saldo_awal - sesudah.saldo_awal, lama.id);
    for (const t of ['transaksi', 'impor', 'mutasi']) {
      for (const b of [...isi[t].hilang, ...isi[t].ubah.map(([lama]) => lama)]) {
        const k = Object.keys(b);
        jalan(`INSERT INTO ${t} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')}) ON CONFLICT (id) DO UPDATE SET ${k.map((n) => `${n} = excluded.${n}`).join(',')}`, ...Object.values(b));
      }
    }
    // Dompet dan kategori yang dibuat impor ini dibuang bila belum dipakai catatan lain.
    for (const d of isi.dompet.baru) {
      jalan('DELETE FROM dompet WHERE id = $id AND nama = $nama AND NOT EXISTS (SELECT 1 FROM transaksi WHERE $id IN (dompet_id, ke_dompet_id)) AND NOT EXISTS (SELECT 1 FROM mutasi WHERE dompet_id = $id)', { $id: d.id, $nama: d.nama });
    }
    for (const k of isi.kategori.baru) jalan('DELETE FROM kategori WHERE id = $id AND nama = $nama AND NOT EXISTS (SELECT 1 FROM transaksi WHERE kategori_id = $id)', { $id: k.id, $nama: k.nama });
    for (const [lama, sesudah] of isi.setelan.ubah) jalan('UPDATE setelan SET nilai = ? WHERE kunci = ? AND nilai = ?', lama.nilai, lama.kunci, sesudah.nilai);
    for (const b of isi.setelan.baru) jalan('DELETE FROM setelan WHERE kunci = ? AND nilai = ?', b.kunci, b.nilai);
    tulis(baca().slice(0, -1));
  }

  return {
    catat,
    batalkan,
    terakhir() {
      const j = puncak();
      return j && { waktu: j.waktu, banyak: j.isi.mutasi.baru.length, berkas: [...new Set(j.isi.impor.baru.map((i) => i.nama))] };
    },
  };
}
