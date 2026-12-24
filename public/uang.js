const format = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

export const rp = (n) => `${n < 0 ? '−' : ''}Rp\u00a0${format.format(Math.abs(n))}`;

/** Ringkas untuk sumbu grafik: 1,5 jt, 250 rb. */
export function ringkas(n) {
  for (const [batas, nama] of [[1e9, 'M'], [1e6, 'jt'], [1e3, 'rb']]) {
    if (n >= batas) return `${(n / batas).toLocaleString('id-ID', { maximumFractionDigits: 1 })} ${nama}`;
  }
  return String(n);
}

/** "25rb", "1,5jt", "25.000", "Rp 1.250.000" menjadi angka rupiah bulat; null bila tidak terbaca. */
export function bacaUang(teks) {
  const m = String(teks).toLowerCase().replace(/rp\.?/, '').replace(/\s/g, '')
    .match(/^(-?)([\d.,]+)(rb|ribu|k|jt|juta|m|miliar)?$/);
  if (!m) return null;
  const [, tanda, angka, satuan] = m;
  const kali = { rb: 1e3, ribu: 1e3, k: 1e3, jt: 1e6, juta: 1e6, m: 1e9, miliar: 1e9 }[satuan] ?? 1;
  let n;
  if (/^\d{1,3}([.,]\d{3})+$/.test(angka) && (kali === 1 || /^\d{1,3}(\.\d{3})+$/.test(angka))) n = Number(angka.replace(/[.,]/g, ''));
  else if (/^\d+$/.test(angka)) n = Number(angka);
  else if (/^\d+[.,]\d+$/.test(angka) && kali > 1) n = Number(angka.replace(',', '.'));
  else return null;
  n = Math.round(n * kali);
  return Number.isSafeInteger(n) ? (tanda ? -n : n) : null;
}
