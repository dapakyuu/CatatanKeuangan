// Membaca tangkapan layar riwayat e-wallet. Model OCR ada di folder model/, jadi tidak ada yang dikirim ke internet.
import { fileURLToPath } from 'node:url';

const model = (nama) => fileURLToPath(new URL(`../model/${nama}`, import.meta.url));
let layanan;
async function muat() {
  layanan ??= (async () => {
    const { PaddleOcrService } = await import('ppu-paddle-ocr');
    const s = new PaddleOcrService({ model: { detection: model('PP-OCRv6_tiny_det.ort'), recognition: model('PP-OCRv6_tiny_rec.ort'), charactersDictionary: model('ppocrv6_tiny_dict.txt') } });
    await s.initialize();
    return s;
  })();
  layanan.catch(() => { layanan = null; });
  return layanan;
}

/** Satu kali baca pada lebar tertentu. Gambar panjang dipotong supaya tulisannya tidak ikut mengecil. */
async function bacaLebar(s, kanvas, gambar, lebar, lapor) {
  const skala = lebar / gambar.width;
  const tinggi = Math.round(gambar.height * skala);
  const langkah = lebar * 2;
  const tepi = Math.round(lebar * .15);
  const kotak = [];
  for (let y = 0; y < tinggi; y += langkah) {
    const atas = Math.max(0, y - tepi);
    const bawah = Math.min(tinggi, y + langkah + tepi);
    const k = kanvas.createCanvas(lebar, bawah - atas);
    const c = k.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, lebar, bawah - atas);
    c.imageSmoothingQuality = 'high';
    c.drawImage(gambar, 0, -atas, lebar, tinggi);
    const png = k.toBuffer('image/png');
    const { lines } = await s.recognize(png.buffer.slice(png.byteOffset, png.byteOffset + png.length), { noCache: true });
    for (const { text, box } of lines.flat()) {
      const tengah = atas + box.y + box.height / 2;
      if (text.trim() && tengah >= y && tengah < y + langkah) kotak.push({ s: text.trim(), x: box.x / lebar, x1: (box.x + box.width) / lebar, y: tengah / lebar, t: box.height / lebar });
    }
    lapor(Math.min(1, (y + langkah) / tinggi));
  }
  kotak.sort((a, b) => a.y - b.y);
  const baris = [];
  for (const k of kotak) {
    const b = baris.at(-1);
    if (b && k.y - b.y < .02) b.isi.push(k); else baris.push({ y: k.y, isi: [k] });
  }
  for (const b of baris) b.isi.sort((a, c) => a.x - c.x);
  return baris;
}

/** Dua kali baca pada ukuran berbeda; angka yang hasilnya tidak sama ditandai untuk diperiksa. Semua ukuran relatif terhadap lebar gambar. */
export async function bacaGambar(isi, lapor = () => {}) {
  const kanvas = await import('@napi-rs/canvas');
  const gambar = await kanvas.loadImage(isi);
  if (gambar.width * gambar.height > 6e7) throw new Error('Gambar terlalu besar.');
  const s = await muat();
  const lebar = Math.min(gambar.width, 420);
  const kali = lebar < 350 ? 3 : 2;
  const awal = 1 / (1 + kali ** 2); // bagian kerja bacaan pertama, sebanding dengan luas gambarnya
  return [
    await bacaLebar(s, kanvas, gambar, lebar, (p) => lapor(p * awal)),
    await bacaLebar(s, kanvas, gambar, Math.round(lebar * kali), (p) => lapor(awal + p * (1 - awal))),
  ];
}
