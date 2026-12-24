import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { bukaDb } from '../src/db.js';
import { buatSinkronExcel } from '../src/excel.js';
import { buatApp } from '../src/app.js';
import { bacaUang } from '../public/uang.js';

async function siapkan(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keuangan-'));
  const db = bukaDb(path.join(dir, 'uji.db'));
  const file = path.join(dir, 'uji.xlsx');
  const excel = buatSinkronExcel(db, file, { jeda: 10, cobaLagi: 50 });
  const app = buatApp({ db, excel, bukaPath() {}, folderPublik: dir });
  const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const dasar = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    excel.berhenti();
    server.closeAllConnections();
    await new Promise((ok) => server.close(ok));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const api = async (metode, url, badan, kepala = {}) => {
    const r = await fetch(dasar + url, { method: metode, headers: { 'content-type': 'application/json', ...kepala }, body: badan && JSON.stringify(badan) });
    return { kode: r.status, ...(await r.json()) };
  };
  const excelTerbaru = async () => {
    for (let i = 0; i < 200 && excel.status.keadaan !== 'terbaru'; i++) await new Promise((ok) => setTimeout(ok, 20));
    assert.equal(excel.status.keadaan, 'terbaru');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    return wb;
  };
  return { api, excelTerbaru };
}

test('transaksi mengubah saldo dan langsung masuk ke Excel', async (t) => {
  const { api, excelTerbaru } = await siapkan(t);
  const bank = await api('POST', '/api/dompet', { nama: 'BCA', jenis: 'Bank', warna: 'biru', saldo_awal: 1000000 });
  const { kategori, dompet } = await api('GET', '/api/awal');
  const makan = kategori.find((k) => k.nama === 'Makan & minum').id;
  const gaji = kategori.find((k) => k.nama === 'Gaji').id;
  const tunai = dompet[0].id;
  const dasar = { dompet_id: bank.id, catatan: '' };
  await api('POST', '/api/transaksi', { ...dasar, tanggal: '2026-10-31', tipe: 'masuk', jumlah: 5000000, kategori_id: gaji });
  const beli = await api('POST', '/api/transaksi', { ...dasar, tanggal: '2026-12-01', tipe: 'keluar', jumlah: 25000, kategori_id: makan });
  await api('POST', '/api/transaksi', { ...dasar, tanggal: '2026-12-02', tipe: 'transfer', jumlah: 200000, ke_dompet_id: tunai });

  let saldo = (await api('GET', '/api/awal')).dompet.map((d) => d.saldo);
  assert.deepEqual(saldo, [200000, 5775000]);

  let wb = await excelTerbaru();
  assert.equal(wb.getWorksheet('Transaksi').rowCount, 4);
  const r = wb.getWorksheet('Ringkasan');
  assert.equal(r.getCell('B5').result, 5000000);
  assert.equal(r.getCell('A6').value.toISOString().slice(0, 7), '2026-11'); // bulan kosong tetap ada
  assert.equal(r.getCell('C7').result, 25000);
  assert.equal(r.getCell('D8').result, 4975000);
  assert.equal(wb.getWorksheet('Dompet').getCell('H6').result, 5775000);

  await api('PUT', `/api/transaksi/${beli.id}`, { ...dasar, tanggal: '2026-12-01', tipe: 'keluar', jumlah: 30000, kategori_id: makan });
  wb = await excelTerbaru();
  assert.equal(wb.getWorksheet('Transaksi').getCell('H3').value, 30000);
  await api('DELETE', `/api/transaksi/${beli.id}`);
  wb = await excelTerbaru();
  assert.equal(wb.getWorksheet('Transaksi').rowCount, 3);
});

test('masukan yang salah ditolak', async (t) => {
  const { api } = await siapkan(t);
  const { kategori, dompet } = await api('GET', '/api/awal');
  const benar = { tanggal: '2026-12-01', tipe: 'keluar', jumlah: 1, dompet_id: dompet[0].id, kategori_id: kategori.find((k) => k.tipe === 'keluar').id };
  for (const salah of [
    { jumlah: 0 }, { jumlah: 1.5 }, { jumlah: '10' }, { tanggal: '2026-02-30' }, { tanggal: undefined }, { dompet_id: 99 },
    { kategori_id: kategori.find((k) => k.tipe === 'masuk').id }, { tipe: 'transfer', ke_dompet_id: dompet[0].id },
  ]) assert.equal((await api('POST', '/api/transaksi', { ...benar, ...salah })).kode, 400, JSON.stringify(salah));
  assert.equal((await api('POST', '/api/transaksi', benar)).kode, 201);
  assert.equal((await api('DELETE', `/api/dompet/${dompet[0].id}`)).kode, 409);
  assert.equal((await api('POST', '/api/dompet', { nama: 'tunai', jenis: 'Tunai', warna: 'biru', saldo_awal: 0 })).kode, 409);
  assert.equal((await api('GET', '/api/awal', undefined, { origin: 'http://jahat.example' })).kode, 403);
});

test('jumlah uang dibaca dari tulisan sehari-hari', () => {
  const kasus = { '25rb': 25000, '1,5jt': 1500000, '1.5 jt': 1500000, '25.000': 25000, 'Rp 1.250.000': 1250000, '1.500rb': 1500000, 750: 750, '-20k': -20000, '': null, abc: null, '1,5': null, '1.2.3': null };
  for (const [teks, hasil] of Object.entries(kasus)) assert.equal(bacaUang(teks), hasil, teks);
});

test('dompet bisa disembunyikan dari Ringkasan dan dimunculkan lagi tanpa mengubah saldo', async (t) => {
  const { api } = await siapkan(t);
  const bank = await api('POST', '/api/dompet', { nama: 'BCA', jenis: 'Bank', warna: 'biru', saldo_awal: 1000 });
  const dompet = async () => (await api('GET', '/api/awal')).dompet.map((d) => [d.nama, d.tampil, d.saldo]);
  assert.deepEqual(await dompet(), [['Tunai', 1, 0], ['BCA', 1, 1000]]);
  await api('PUT', '/api/dompet-tampil', { id: [1] });
  await api('PUT', `/api/dompet/${bank.id}`, { nama: 'BCA', jenis: 'Bank', warna: 'biru', saldo_awal: 1000 });
  assert.deepEqual(await dompet(), [['Tunai', 1, 0], ['BCA', 0, 1000]]);
  await api('PUT', '/api/dompet-tampil', { id: [1, bank.id] });
  assert.deepEqual(await dompet(), [['Tunai', 1, 0], ['BCA', 1, 1000]]);
  assert.equal((await api('PUT', '/api/dompet-tampil', { id: 'semua' })).kode, 400);
});
