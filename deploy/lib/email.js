// Pengiriman email keluar, khusus untuk tautan pemulihan password.
//
// Memakai Resend (https://resend.com) lewat HTTP biasa, bukan pustaka npm —
// jadi satu-satunya dependensi repo ini tetap @vercel/blob. Kalau suatu saat
// pindah layanan, hanya berkas ini yang perlu diganti.
//
// Kunci API hanya ada di process.env dan tidak pernah sampai ke browser.

const API = 'https://api.resend.com/emails';

// Alamat pengirim. Domainnya harus sudah diverifikasi di Resend, kalau tidak
// Resend menolak kirim. Bisa ditimpa lewat EMAIL_PENGIRIM bila kelak memakai
// domain lain.
function pengirim() {
  return (process.env.EMAIL_PENGIRIM || '').trim()
    || 'Aerternum Legal Partnership <noreply@aerternum-legal.com>';
}

export function emailSiap() {
  return !!(process.env.RESEND_API_KEY || '').trim();
}

// Alamat dasar situs, dipakai menyusun tautan pemulihan.
//
// SENGAJA tidak diambil dari header Host. Header itu dikirim oleh peminta dan
// bisa dipalsukan, sehingga tautan pemulihan bisa dibelokkan ke situs orang
// lain — dan orang itu akan menerima token milik korban.
export function alamatSitus() {
  const eksplisit = (process.env.SITUS_URL || '').trim();
  if (eksplisit) return eksplisit.replace(/\/+$/, '');

  const bawaan = (process.env.VERCEL_PROJECT_PRODUCTION_URL || '').trim();
  if (bawaan) return 'https://' + bawaan.replace(/^https?:\/\//, '').replace(/\/+$/, '');

  return '';
}

export async function kirimEmail({ ke, subjek, teks, html }) {
  if (!emailSiap()) {
    const e = new Error('Pengiriman email belum dikonfigurasi (RESEND_API_KEY belum diisi).');
    e.status = 503;
    throw e;
  }

  const r = await fetch(API, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: pengirim(), to: [ke], subject: subjek, text: teks, html }),
  });

  if (!r.ok) {
    // Isi balasan Resend dicatat di log server saja. Ia bisa memuat alamat
    // tujuan, jadi tidak pernah diteruskan ke browser.
    let keterangan = '';
    try { keterangan = JSON.stringify(await r.json()); } catch (e) { keterangan = String(r.status); }
    const err = new Error('Layanan email menolak permintaan (' + r.status + ')');
    err.rinci = keterangan;
    throw err;
  }
}

// Isi email pemulihan. Satu tempat, supaya versi teks dan versi HTML tidak
// pernah berbeda isinya.
export function suratPemulihan({ nama, tautan, menit }) {
  const sapaan = nama ? nama : 'Rekan';
  const teks = [
    'Halo ' + sapaan + ',',
    '',
    'Ada permintaan pembuatan password baru untuk akun Anda di Internal System',
    'Aerternum Legal Partnership. Buka tautan berikut untuk memasang password baru:',
    '',
    tautan,
    '',
    'Tautan ini berlaku ' + menit + ' menit dan hanya bisa dipakai satu kali.',
    '',
    'Kalau bukan Anda yang meminta, abaikan saja email ini — password lama tetap berlaku',
    'dan tidak ada yang berubah.',
    '',
    'Aerternum Legal Partnership',
  ].join('\n');

  const html = `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#EFECE4;font-family:'Helvetica Neue',Arial,sans-serif;color:#1E1714;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #E4DCCB;border-radius:6px;padding:34px 32px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:.24em;text-transform:uppercase;color:#C0212F;margin-bottom:22px;">Internal System</div>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.65;">Halo ${escapeHtml(sapaan)},</p>
    <p style="margin:0 0 22px;font-size:15px;line-height:1.65;">Ada permintaan pembuatan password baru untuk akun Anda di Internal System Aerternum Legal Partnership.</p>
    <p style="margin:0 0 24px;"><a href="${escapeHtml(tautan)}" style="display:inline-block;background:#1E1714;color:#F4F2EC;text-decoration:none;border-radius:30px;padding:13px 26px;font-size:15px;font-weight:700;">Buat password baru</a></p>
    <p style="margin:0 0 20px;font-size:13.5px;line-height:1.65;color:#6B6259;">Tautan ini berlaku <strong>${menit} menit</strong> dan hanya bisa dipakai satu kali. Kalau tombol di atas tidak berfungsi, salin alamat ini ke peramban:<br><span style="word-break:break-all;color:#8A8276;">${escapeHtml(tautan)}</span></p>
    <p style="margin:0;padding-top:20px;border-top:1px solid #EFE9DD;font-size:13px;line-height:1.65;color:#8A8276;">Kalau bukan Anda yang meminta, abaikan saja email ini. Password lama tetap berlaku dan tidak ada yang berubah.</p>
  </div>
</body></html>`;

  return { teks, html };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}
