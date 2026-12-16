// Akses ke Vercel Blob: daftar pengguna dan dokumen LKPM.
//
// Semua blob memakai access:'private' — hanya bisa dibaca dengan token
// BLOB_READ_WRITE_TOKEN yang tersimpan di server Vercel dan tidak pernah
// sampai ke browser. Tidak ada URL publik yang bisa dibagikan keluar.

import { put, get, list, del } from '@vercel/blob';
import { hashPassword, verifyPassword } from './auth.js';

const BERKAS_PENGGUNA = 'system/users.json';
const PANJANG_MINIMAL_PASSWORD = 12;

// ---------- pengguna ----------

async function bacaJson(pathname) {
  try {
    const { stream } = await get(pathname, { access: 'private' });
    const potongan = [];
    for await (const p of stream) potongan.push(p);
    return JSON.parse(Buffer.concat(potongan).toString());
  } catch (e) {
    return null; // belum ada
  }
}

// Akun pertama dibuat dari variabel lingkungan, sekali saja, saat daftar
// pengguna masih kosong. Setelah itu daftar dikelola lewat modul Pengguna.
//
// ADMIN_PASSWORD diisi sendiri oleh pemilik akun di dashboard Vercel, dan
// langsung diubah jadi hash di sini. Password aslinya tidak pernah disimpan,
// tidak pernah dikirim ke browser, dan tidak pernah melewati siapa pun selain
// pemiliknya. Setelah login pertama berhasil, variabel itu boleh dihapus dari
// Vercel — daftar pengguna sudah berdiri sendiri di penyimpanan.
function akunAwal() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!email || password.length < 12) return null;
  return {
    email,
    nama: process.env.ADMIN_NAME || 'Dony Renato Naibaho',
    jabatan: process.env.ADMIN_ROLE || 'Partner',
    kelolaPengguna: true,   // penanda internal; tidak pernah ditampilkan
    emailPemulihan: (process.env.ADMIN_RECOVERY_EMAIL || '').trim().toLowerCase(),
    hash: hashPassword(password),
    dibuatPada: new Date().toISOString(),
    dibuatOleh: 'sistem',
  };
}

// ADMIN_RECOVERY_EMAIL juga menambal akun yang SUDAH ada, asal email
// pemulihannya masih kosong. Ini jalan keluar untuk akun yang dibuat sebelum
// kolom itu ada: isi variabelnya di Vercel, Redeploy, dan akun itu langsung
// bisa memakai "Lupa password?" tanpa perlu login lebih dulu.
//
// Hanya mengisi yang kosong, TIDAK PERNAH menimpa. Kalau boleh menimpa,
// variabel yang tertinggal di Vercel bisa diam-diam membelokkan pemulihan
// akun ke alamat lain, dan pemiliknya tidak akan tahu.
//
// Karena itu variabel ini sebaiknya dihapus lagi setelah tugasnya selesai:
// selama ia terpasang, mengosongkan email pemulihan lewat modul Pengguna akan
// terisi ulang sendiri pada permintaan berikutnya.
async function tambalEmailPemulihan(users) {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const pemulihan = (process.env.ADMIN_RECOVERY_EMAIL || '').trim().toLowerCase();
  if (!email || !pemulihan) return users;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(pemulihan)) return users;

  const u = users.find(x => x.email === email);
  if (!u || u.emailPemulihan) return users;   // sudah terisi -> jangan diapa-apakan

  u.emailPemulihan = pemulihan;
  // Kegagalan menulis tidak boleh mematikan permintaan yang sedang berjalan;
  // penambalan ini akan dicoba lagi sendiri pada permintaan berikutnya.
  try {
    await simpanPengguna(users);
  } catch (e) {
    console.error('tambal email pemulihan gagal:', e && e.message);
  }
  return users;
}

// Jalan darurat kalau pemegang akun lupa password dan tidak ada orang lain
// yang bisa membuatkan yang baru.
//
// Isi ADMIN_PASSWORD_RESET di Vercel lalu Redeploy: password akun ADMIN_EMAIL
// diganti jadi nilai itu. Tidak ada pengguna yang dihapus dan tidak ada yang
// perlu disentuh di penyimpanan Blob.
//
// Berlaku SEKALI per nilai. Akun menyimpan penanda nilai yang sudah terpakai,
// sehingga variabel yang tertinggal di Vercel tidak akan menimpa password baru
// yang dibuat sendiri lewat halaman Ganti password. Untuk memakainya lagi,
// isi nilai yang berbeda.
//
// Penandanya disimpan sebagai hash scrypt, sama seperti password — bukan
// ringkasan sederhana — supaya tidak memberi jalan pintas bagi siapa pun yang
// berhasil membaca isi penyimpanan.
//
// Ini tidak menambah kewenangan siapa pun: pemegang dashboard Vercel memang
// sudah bisa mengambil alih akun dengan menghapus system/users.json lalu
// mengisi ADMIN_PASSWORD. Yang menjaga keduanya tetap sama: akses ke dashboard.
async function tambalPasswordDarurat(users) {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const baru = process.env.ADMIN_PASSWORD_RESET || '';
  if (!email || baru.length < PANJANG_MINIMAL_PASSWORD) return users;

  const u = users.find(x => x.email === email);
  if (!u) return users;
  if (u.tandaReset && verifyPassword(baru, u.tandaReset)) return users;  // nilai ini sudah terpakai

  u.hash = hashPassword(baru);
  u.tandaReset = hashPassword(baru);
  try {
    await simpanPengguna(users);
    // password sudah berganti, jadi tautan pemulihan yang masih beredar mati
    await batalkanTokenReset(u.email);
  } catch (e) {
    console.error('pemasangan password darurat gagal:', e && e.message);
  }
  return users;
}

export async function daftarPengguna() {
  const isi = await bacaJson(BERKAS_PENGGUNA);
  if (isi && Array.isArray(isi.users) && isi.users.length) {
    let users = await tambalEmailPemulihan(isi.users);
    users = await tambalPasswordDarurat(users);
    return users;
  }
  const awal = akunAwal();
  if (!awal) return [];
  await simpanPengguna([awal]);
  return [awal];
}

export async function simpanPengguna(users) {
  await put(BERKAS_PENGGUNA, JSON.stringify({ users }, null, 2), {
    access: 'private',
    contentType: 'application/json',
    allowOverwrite: true,
    addRandomSuffix: false,
  });
}

export async function tambahPengguna({ email, nama, jabatan, kelolaPengguna, emailPemulihan, password, oleh }) {
  const users = await daftarPengguna();
  const bersih = String(email).trim().toLowerCase();
  if (users.some(u => u.email === bersih)) {
    const e = new Error('Email tersebut sudah terdaftar');
    e.status = 409;
    throw e;
  }
  users.push({
    email: bersih,
    nama: String(nama).trim(),
    jabatan: String(jabatan || '').trim(),
    kelolaPengguna: !!kelolaPengguna,
    emailPemulihan: bersihkanEmail(emailPemulihan),
    hash: hashPassword(password),
    dibuatPada: new Date().toISOString(),
    dibuatOleh: oleh,
  });
  await simpanPengguna(users);
}

// Alamat email pemulihan boleh dikosongkan. Kalau diisi, formatnya diperiksa
// di sini supaya alamat yang salah ketik tidak diam-diam tersimpan dan baru
// ketahuan saat orangnya sedang butuh — yaitu saat lupa password.
function bersihkanEmail(nilai) {
  const bersih = String(nilai || '').trim().toLowerCase();
  if (!bersih) return '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(bersih)) {
    const e = new Error('Format email pemulihan tidak valid');
    e.status = 400;
    throw e;
  }
  return bersih;
}

// Ubah nama, jabatan, hak kelola, dan email pemulihan milik satu pengguna.
// Email login tidak ikut diubah karena itu identitas akun; untuk ganti email,
// buat akun baru.
export async function ubahProfil({ email, nama, jabatan, kelolaPengguna, emailPemulihan }) {
  const users = await daftarPengguna();
  const bersih = String(email).trim().toLowerCase();
  const u = users.find(x => x.email === bersih);
  if (!u) { const e = new Error('Pengguna tidak ditemukan'); e.status = 404; throw e; }

  u.nama = String(nama).trim();
  u.jabatan = String(jabatan || '').trim();
  u.kelolaPengguna = !!kelolaPengguna;
  u.emailPemulihan = bersihkanEmail(emailPemulihan);

  // jangan sampai tidak ada lagi yang bisa mengelola pengguna
  if (!users.some(x => x.kelolaPengguna)) {
    const e = new Error('Harus ada minimal satu pengguna yang boleh mengelola pengguna lain');
    e.status = 400;
    throw e;
  }
  await simpanPengguna(users);
}

export async function hapusPengguna(email) {
  const users = await daftarPengguna();
  const sisa = users.filter(u => u.email !== String(email).trim().toLowerCase());
  // jangan sampai tidak ada lagi yang bisa mengelola pengguna
  if (!sisa.some(u => u.kelolaPengguna)) {
    const e = new Error('Tidak bisa menghapus pengelola pengguna yang terakhir');
    e.status = 400;
    throw e;
  }
  await simpanPengguna(sisa);
}

export async function ubahPassword(email, password) {
  const users = await daftarPengguna();
  const u = users.find(x => x.email === String(email).trim().toLowerCase());
  if (!u) { const e = new Error('Pengguna tidak ditemukan'); e.status = 404; throw e; }
  u.hash = hashPassword(password);
  await simpanPengguna(users);
  // Password sudah berganti, jadi tautan pemulihan yang masih beredar untuk
  // orang ini harus mati — kalau tidak, tautan lama bisa dipakai membatalkan
  // password yang baru saja dipasang.
  await batalkanTokenReset(u.email);
}

// ---------- token pemulihan password ----------
//
// Yang tersimpan di sini hanya SIDIK JARI token, bukan tokennya. Token aslinya
// cuma ada di email penerima. Semua catatan yang kedaluwarsa dibuang setiap
// kali berkas ini dibaca, jadi daftarnya tidak pernah menumpuk.

const BERKAS_RESET = 'system/resets.json';

async function daftarReset() {
  const isi = await bacaJson(BERKAS_RESET);
  const semua = (isi && Array.isArray(isi.tokens)) ? isi.tokens : [];
  const kini = Date.now();
  return semua.filter(t => t && t.kedaluwarsa > kini);
}

async function simpanReset(tokens) {
  await put(BERKAS_RESET, JSON.stringify({ tokens }, null, 2), {
    access: 'private',
    contentType: 'application/json',
    allowOverwrite: true,
    addRandomSuffix: false,
  });
}

// Catat satu permintaan pemulihan.
//
// Mengembalikan false kalau email ini baru saja meminta — pembatas ini menjaga
// agar kotak masuk seseorang tidak bisa dibanjiri oleh orang yang tahu
// alamatnya. Permintaan baru selalu membatalkan tautan lama milik orang yang
// sama, sehingga hanya ada satu tautan hidup per orang.
export async function catatPermintaanReset({ email, sidik, masaMenit, jedaMenit }) {
  const tokens = await daftarReset();
  const kini = Date.now();
  const bersih = String(email).trim().toLowerCase();

  if (tokens.some(t => t.email === bersih && kini - t.dibuatPada < jedaMenit * 60000)) return false;

  const sisa = tokens.filter(t => t.email !== bersih);
  sisa.push({ email: bersih, sidik, dibuatPada: kini, kedaluwarsa: kini + masaMenit * 60000 });
  await simpanReset(sisa);
  return true;
}

// Apakah tautan ini masih berlaku? Dipakai untuk memeriksa sebelum formulir
// password baru ditampilkan, tanpa memakai habis tokennya.
export async function tokenResetBerlaku(sidik) {
  return (await daftarReset()).some(t => t.sidik === sidik);
}

// Pakai tokennya: kembalikan email pemiliknya, lalu hapus supaya tautan yang
// sama tidak bisa dipakai dua kali.
export async function pakaiTokenReset(sidik) {
  const tokens = await daftarReset();
  const t = tokens.find(x => x.sidik === sidik);
  if (!t) return null;
  await simpanReset(tokens.filter(x => x.sidik !== sidik));
  return t.email;
}

// Batalkan semua tautan pemulihan milik satu orang. Dipanggil setiap kali
// password orang itu berubah lewat jalan lain, supaya tautan yang terlanjur
// dikirim tidak bisa dipakai membatalkan password yang baru saja dipasang.
export async function batalkanTokenReset(email) {
  const bersih = String(email).trim().toLowerCase();
  const tokens = await daftarReset();
  if (!tokens.some(t => t.email === bersih)) return;
  await simpanReset(tokens.filter(t => t.email !== bersih));
}

// ---------- dokumen LKPM ----------

export function slug(teks) {
  return String(teks).toLowerCase().normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

// Pemisah antar-bagian nama berkas tersimpan. Tanda ini aman dipakai karena
// nama berkas dari pengguna disaring dengan [^\w.\- ] sehingga '~' selalu
// berubah jadi '_', dan slug() hanya menghasilkan huruf, angka, dan '-'.
// Jadi '~' tidak akan pernah muncul di dalam salah satu bagiannya.
const PEMISAH = '~';

// Bentuk jalur: lkpm/<tahun>/<Q>/<klien>/<waktu>~<pengunggah>~<nama berkas>
// Email pengunggah ikut disimpan supaya selalu jelas siapa yang mengunggah
// sebuah dokumen kepatuhan. Vercel Blob tidak menyediakan tempat metadata
// bebas, sehingga keterangan ini dititipkan pada nama berkas tersimpan.
export function jalurDokumen(tahun, kuartal, klien, namaBerkas, pengunggah) {
  const aman = String(namaBerkas).replace(/[^\w.\- ]+/g, '_').slice(-120);
  const oleh = slug(pengunggah || 'tidak-diketahui');
  return `lkpm/${Number(tahun)}/${String(kuartal).toUpperCase()}/${slug(klien)}/`
    + `${Date.now()}${PEMISAH}${oleh}${PEMISAH}${aman}`;
}

// `users` boleh dikosongkan; kalau diberikan, slug pengunggah diterjemahkan
// kembali menjadi nama orang supaya enak dibaca di layar.
export async function dokumenLkpm(tahun, users = []) {
  const { blobs } = await list({ prefix: `lkpm/${Number(tahun)}/`, limit: 1000 });
  const namaDariSlug = new Map(users.map(u => [slug(u.email), u.nama || u.email]));

  return blobs.map(b => {
    const bagian = b.pathname.split('/');           // lkpm/tahun/kuartal/klien/berkas
    const berkas = bagian.slice(4).join('/');

    // Berkas yang diunggah sebelum pencatatan ini ada memakai bentuk lama
    // "<waktu>-<nama>" dan tidak memuat keterangan pengunggah. Keduanya harus
    // tetap terbaca, jadi bentuk lama ditangani sebagai cadangan.
    const potong = berkas.split(PEMISAH);
    const baru = potong.length === 3;
    const olehSlug = baru ? potong[1] : '';

    return {
      pathname: b.pathname,
      kuartal: bagian[2] || '',
      klien: bagian[3] || '',
      nama: baru ? potong[2] : berkas.replace(/^\d{10,}-/, ''),
      pengunggah: olehSlug ? (namaDariSlug.get(olehSlug) || olehSlug) : '',
      ukuran: b.size,
      diunggahPada: b.uploadedAt,
    };
  });
}

export async function hapusDokumen(pathname) {
  await del(pathname);
}

export async function unduhDokumen(pathname) {
  return get(pathname, { access: 'private' });
}
