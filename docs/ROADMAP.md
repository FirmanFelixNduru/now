# Roadmap — now

## F0 — Fondasi
- [x] F0-1 Scaffold Expo + TypeScript, lint, test, git
- [x] F0-2 Tema hitam-abu-putih plus warna kartu, dan komponen dasar (termasuk label akun)
- [x] F0-3 Kerangka navigasi bawah

## F1 — Masuk
- [x] F1-1 Layar Login dan Register
- [x] F1-2 Onboarding personalisasi yang bisa dilewati
- [x] F1-3 Supabase lokal, auth, profil

## F2 — Beranda
- [x] F2-1 Sapaan dan daftar instruktur dummy
- [x] F2-2 Lonceng dan daftar notifikasi (dummy)

## F3 — Community
- [x] F3-1 Feed dan upload utas (dummy)
- [x] F3-2 Story life update
- [x] F3-3 Sambungkan ke Supabase: posting, media, like, balas, follow, story (termasuk balasan story privat ke pembuatnya beserta aturan aksesnya)
- [x] F3-4 Label Coach dan Partner, lapor, blokir
  - Keterbatasan: feed hanya memuat 50 utas terbaru tanpa paginasi; utas yang lebih lama tidak bisa dilihat.
  - Catatan uji: skrip cek API meninggalkan utas akun `qa.*` di database lokal sehingga utas demo dan lama tidak terlihat. Cek API berikutnya harus membersihkan data buatannya sendiri di akhir (hanya akun yang ia buat) atau memakai database terpisah.

- [x] F3-5 Pesan pribadi (DM) antara dua akun: teks, foto, video (dikerjakan sebelum F5)
  - Temuan audit F3-5 (penerima tidak bisa melapor setelah blokir) sudah diperbaiki sesuai keputusan owner.
  - Celah kecil, belum diperbaiki: bila pengirim memblokir saat layar "Kirim laporan dan blokir" terbuka, laporan terkirim tetapi tampil "Akun belum bisa diblokir." tanpa tombol.

## F4 — Search
- [x] F4-1 Pilihan profil dan cari nama
  - Temuan uji HP (pesan gagal muat baru muncul setelah 74 detik) sudah diperbaiki: percobaan ulang otomatis dimatikan. Keterbatasan yang tersisa: bila sesi login sudah kedaluwarsa dan server diam, pesan bisa baru muncul sekitar 45 detik.

## F5 — Profil
- [ ] F5-1 Bio, olahraga favorit, pencapaian, utas sendiri, settings
  - Dari audit F3-4, putuskan saat merancang F5-1: (a) akun yang diblokir bisa membaca kolom profil pemblokir lagi dengan memblokir balik; (b) pemblokir tidak bisa melaporkan konten akun yang sudah ia blokir, padahal orang lain masih melihatnya.
  - Dari audit F4-1 (risiko rendah, diterima): lewat API, akun yang diblokir masih bisa menduga ia diblokir dengan membandingkan pencarian profil (kosong) dan cek ketersediaan username (terpakai).
- [ ] F5-2 Streak
- [ ] F5-3 Kartu smartwatch dengan data dummy

## F6 — Notifikasi asli
- [ ] F6-1 Sambungkan notifikasi Beranda: like, follow, balasan
- [ ] F6-2 Pengaturan notifikasi (di Profil)

## F7 — Perangkat asli (development build)
- [ ] F7-1 Push notification
- [ ] F7-2 Health Connect (Android)
- [ ] F7-3 HealthKit (iOS)

## F8 — Rilis
- [ ] F8-1 Kebijakan privasi, hapus akun, build TestFlight dan Play Internal
  - Keterbatasan dari F3-3, bereskan sebelum rilis: saat batas waktu habis, permintaan yang tertahan bisa tetap tersimpan, lalu kirim ulang membuat utas atau story ganda.

## Nanti
Program terstruktur, pembayaran, coaching 1-on-1, halaman komunitas coach.
