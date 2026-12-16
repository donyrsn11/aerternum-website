// Login, sesi, dan hash password untuk Internal System.
//
// Semua pemeriksaan di berkas ini berjalan DI SERVER. Tidak ada password,
// hash, maupun daftar pengguna yang pernah dikirim ke browser.
//
// Tidak memakai pustaka luar — hanya modul crypto bawaan Node.

import crypto from 'node:crypto';

const COOKIE = 'alp_session';
const MASA_BERLAKU_JAM = 12;

// ---------- password ----------

// Format tersimpan: scrypt$<salt hex>$<hash hex>
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  try {
    const [skema, saltHex, hashHex] = String(stored).split('$');
    if (skema !== 'scrypt' || !saltHex || !hashHex) return false;
    const hash = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64);
    const tersimpan = Buffer.from(hashHex, 'hex');
    // panjang harus sama sebelum timingSafeEqual, kalau tidak ia melempar
    if (hash.length !== tersimpan.length) return false;
    return crypto.timingSafeEqual(hash, tersimpan);
  } catch (e) {
    return false;
  }
}

// Password acak yang mudah dibacakan lewat telepon (tanpa huruf/angka rancu).
export function passwordAcak(panjang = 14) {
  const abjad = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (const b of crypto.randomBytes(panjang)) out += abjad[b % abjad.length];
  return out;
}

// ---------- token pemulihan password ----------

// Token pemulihan dikirim lewat email, jadi harus tidak bisa ditebak sama
// sekali: 32 byte acak dari sumber acak kriptografis.
export function tokenAcak() {
  return crypto.randomBytes(32).toString('base64url');
}

// Yang disimpan di server hanyalah sidik jari token ini, bukan tokennya.
// Jadi seandainya isi penyimpanan terbaca orang lain, token di dalamnya tetap
// tidak bisa dipakai — persis alasan password disimpan sebagai hash.
//
// Cukup SHA-256 tanpa penguatan, tidak seperti password: token ini acak penuh
// dan hanya hidup 30 menit, jadi tidak ada yang bisa ditebak dari kamus.
export function sidikToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// ---------- sesi ----------

// Kunci penanda tangan cookie sesi.
//
// Tidak memakai isi SESSION_SECRET mentah-mentah, melainkan menurunkannya
// lewat HKDF. Dua keuntungannya:
//
//   1. SESSION_SECRET yang pendek tetap menghasilkan kunci 256 bit yang utuh,
//      jadi salah ketik panjang tidak lagi membuat login mati total.
//   2. Kalau SESSION_SECRET belum diisi sama sekali, kunci diturunkan dari
//      BLOB_READ_WRITE_TOKEN — token penyimpanan yang panjang, acak, dan
//      hanya ada di server. Jadi sistem tetap aman dan tetap jalan.
//
// Selama bahan bakunya tidak berubah, kunci yang dihasilkan selalu sama,
// sehingga sesi yang sedang berjalan tidak putus di tengah jalan.
function kunciSesi() {
  const bahan = [
    process.env.SESSION_SECRET || '',
    process.env.BLOB_READ_WRITE_TOKEN || '',
  ].join('|');

  // Ambang ini hanya untuk menangkap keadaan "belum dikonfigurasi sama sekali".
  // Token penyimpanan dari Vercel panjang dan acak, jadi dalam pemakaian normal
  // syarat ini selalu terpenuhi bahkan bila SESSION_SECRET dikosongkan.
  if (bahan.replace(/\|/g, '').length < 16) {
    throw new Error(
      'Tidak ada bahan rahasia yang cukup untuk menandatangani sesi. ' +
      'Isi SESSION_SECRET, atau sambungkan penyimpanan Blob.'
    );
  }

  return Buffer.from(crypto.hkdfSync(
    'sha256',
    Buffer.from(bahan, 'utf8'),
    Buffer.alloc(0),                        // tanpa salt: kunci harus selalu sama
    Buffer.from('alp-sesi-internal-v1'),    // pemisah guna, supaya token tidak dipakai lintas keperluan
    32,
  ));
}

export function sesiSiap() {
  try { kunciSesi(); return true; } catch (e) { return false; }
}

function tandaTangan(data) {
  return crypto.createHmac('sha256', kunciSesi()).update(data).digest('base64url');
}

export function buatSesi(email) {
  const isi = Buffer.from(JSON.stringify({
    email,
    exp: Date.now() + MASA_BERLAKU_JAM * 3600 * 1000,
  })).toString('base64url');
  return `${isi}.${tandaTangan(isi)}`;
}

export function bacaSesi(token) {
  if (!token || typeof token !== 'string') return null;
  const [isi, sig] = token.split('.');
  if (!isi || !sig) return null;
  // bandingkan tanda tangan secara timing-safe
  const harusnya = tandaTangan(isi);
  const a = Buffer.from(sig), b = Buffer.from(harusnya);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(isi, 'base64url').toString());
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch (e) {
    return null;
  }
}

export function cookieSesi(token) {
  const umur = MASA_BERLAKU_JAM * 3600;
  return `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${umur}`;
}

export function cookieKosong() {
  return `${COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

function ambilCookie(req, nama) {
  const raw = req.headers?.cookie || '';
  for (const bagian of raw.split(';')) {
    const [k, ...v] = bagian.trim().split('=');
    if (k === nama) return v.join('=');
  }
  return null;
}

// Buang semua field rahasia dari satu baris pengguna sebelum dikirim ke
// browser. Satu pintu, supaya menambah field rahasia baru tidak lagi menuntut
// orang mengingat setiap tempat yang membuangnya.
//
//   hash        : password, disimpan sebagai scrypt
//   tandaReset  : penanda ADMIN_PASSWORD_RESET yang sudah terpakai, juga scrypt
export function tanpaRahasia(pengguna) {
  const { hash, tandaReset, ...aman } = pengguna;
  return aman;
}

// Kembalikan data pengguna yang sedang login, atau null.
export async function penggunaSaatIni(req, daftarPengguna) {
  const sesi = bacaSesi(ambilCookie(req, COOKIE));
  if (!sesi) return null;
  const pengguna = (await daftarPengguna()).find(u => u.email === sesi.email);
  if (!pengguna) return null;           // akun sudah dihapus -> sesi mati
  return tanpaRahasia(pengguna);        // hash tidak pernah keluar dari server
}

// req.body pada fungsi Vercel bisa berupa objek yang sudah terurai, teks JSON,
// atau tidak ada sama sekali. Satu pintu supaya penanganannya seragam.
export function badan(req) {
  const b = req.body;
  if (!b) return {};
  if (typeof b === 'string') { try { return JSON.parse(b); } catch (e) { return {}; } }
  if (Buffer.isBuffer(b)) { try { return JSON.parse(b.toString()); } catch (e) { return {}; } }
  return b;
}
