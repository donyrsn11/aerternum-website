// POST /api/reset-password
//
//   { token }          periksa apakah tautannya masih berlaku
//   { token, baru }    pasang password baru, lalu matikan tautannya
//
// Jalur ini terbuka tanpa login — memang itu gunanya. Yang menggantikan login
// adalah tokennya sendiri: 32 byte acak, hanya ada di email penerima, berumur
// 30 menit, dan sekali pakai.
//
// Email pemilik akun diambil dari catatan token di server, tidak pernah dari
// isian di halaman. Jadi tidak ada cara mengubah password milik orang lain
// walau tokennya sendiri yang dipegang.

import { badan, sidikToken } from '../lib/auth.js';
import { tokenResetBerlaku, pakaiTokenReset, ubahPassword } from '../lib/penyimpanan.js';

const PANJANG_MINIMAL = 12;
const PESAN_TOKEN = 'Tautan ini sudah tidak berlaku. Tautan hanya bisa dipakai sekali dan '
  + 'kedaluwarsa setelah 30 menit. Silakan minta tautan baru dari halaman login.';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Metode tidak didukung' });

  try {
    const { token = '', baru } = badan(req);
    if (!token) return res.status(400).json({ error: 'Tautan tidak lengkap.' });

    const sidik = sidikToken(token);

    // Tanpa password baru: hanya memeriksa, tokennya belum dipakai habis.
    if (baru === undefined || baru === null) {
      if (!(await tokenResetBerlaku(sidik))) return res.status(400).json({ error: PESAN_TOKEN });
      return res.status(200).json({ ok: true });
    }

    if (String(baru).length < PANJANG_MINIMAL) {
      return res.status(400).json({ error: 'Password baru minimal ' + PANJANG_MINIMAL + ' karakter.' });
    }

    // Diperiksa dan dipakai habis dalam satu langkah, supaya tautan yang sama
    // tidak bisa dipakai dua kali.
    const email = await pakaiTokenReset(sidik);
    if (!email) return res.status(400).json({ error: PESAN_TOKEN });

    await ubahPassword(email, String(baru));
    return res.status(200).json({ ok: true });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    console.error('reset password gagal:', e);
    return res.status(500).json({ error: 'Terjadi gangguan pada server.' });
  }
}
