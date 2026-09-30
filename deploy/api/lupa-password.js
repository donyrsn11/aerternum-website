// POST /api/lupa-password  { email }
//
// Kirim tautan pembuatan password baru ke EMAIL PEMULIHAN milik akun itu —
// bukan ke alamat mana pun yang diketik di formulir. Jadi orang yang tahu
// email seorang lawyer tetap tidak bisa mengarahkan tautannya ke dirinya
// sendiri.
//
// Jawabannya selalu sama persis, apa pun kenyataannya: terdaftar atau tidak,
// punya email pemulihan atau tidak, baru saja meminta atau belum. Kalau
// jawabannya berbeda-beda, halaman ini berubah jadi alat untuk memeriksa
// email siapa saja yang punya akses ke Internal System.

import { tokenAcak, sidikToken, badan } from '../lib/auth.js';
import { daftarPengguna, catatPermintaanReset } from '../lib/penyimpanan.js';
import { kirimEmail, emailSiap, alamatSitus, suratPemulihan } from '../lib/email.js';

const MASA_MENIT = 30;   // umur tautan
const JEDA_MENIT = 5;    // jarak minimal antar permintaan untuk satu alamat

const JAWABAN = 'Kalau email itu terdaftar dan punya email pemulihan, tautan untuk '
  + 'membuat password baru sudah dikirim ke sana. Tautan berlaku ' + MASA_MENIT
  + ' menit. Periksa juga folder spam.';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Metode tidak didukung' });

  // Kekurangan konfigurasi bukan rahasia siapa pun dan tidak menyangkut satu
  // pengguna tertentu, jadi yang ini boleh dijawab terus terang.
  if (!emailSiap()) {
    return res.status(503).json({ error: 'Pengiriman email belum dikonfigurasi di server. Buka /api/health.' });
  }
  const situs = alamatSitus();
  if (!situs) {
    return res.status(503).json({ error: 'Alamat situs belum dikonfigurasi di server. Buka /api/health.' });
  }

  try {
    const { email = '' } = badan(req);
    const bersih = String(email).trim().toLowerCase();

    const pengguna = (await daftarPengguna()).find(u => u.email === bersih);
    const tujuan = pengguna && pengguna.emailPemulihan;

    if (tujuan) {
      const token = tokenAcak();
      const boleh = await catatPermintaanReset({
        email: pengguna.email,
        sidik: sidikToken(token),
        masaMenit: MASA_MENIT,
        jedaMenit: JEDA_MENIT,
      });

      if (boleh) {
        const tautan = situs + '/internal?reset=' + encodeURIComponent(token);
        const { teks, html } = suratPemulihan({ nama: pengguna.nama, tautan, menit: MASA_MENIT });
        try {
          await kirimEmail({
            ke: tujuan,
            subjek: 'Password baru untuk Internal System Aerternum',
            teks,
            html,
          });
        } catch (e) {
          // Kegagalan kirim dicatat di log server saja. Kalau dilaporkan ke
          // layar, bedanya jawaban akan membocorkan email mana yang terdaftar.
          console.error('kirim email pemulihan gagal:', e.message, e.rinci || '');
        }
      }
    }

    return res.status(200).json({ ok: true, pesan: JAWABAN });
  } catch (e) {
    console.error('lupa password gagal:', e);
    // Termasuk di sini pun jawabannya dibuat sama, supaya kegagalan tidak
    // bisa dibaca sebagai "email ini ada" atau "email ini tidak ada".
    return res.status(200).json({ ok: true, pesan: JAWABAN });
  }
}
