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
- [x] F5-1 Bio, olahraga favorit, pencapaian, utas sendiri, settings
  - Keputusan owner: akun yang diblokir membaca nama dan bio lagi dengan memblokir balik, dan menduga lewat cek username, diterima sebagai risiko; pemblokir melapor lewat "Laporkan akun" di profil yang ia blokir.
  - Untuk F8-1: salinan bukti laporan akun (`reports.snapshot`) tidak ikut terhapus saat akun terlapor dihapus.
- [x] F5-2 Streak
  - Untuk F7-2: perluas `my_streak` dengan sesi exercise. Untuk F8-1: pembersihan story kedaluwarsa hanya boleh menghapus berkas medianya, bukan barisnya (dipakai menghitung streak).
- [x] F5-3 Kartu smartwatch dengan data dummy

## F6 — Notifikasi asli
- [x] F6-1 Sambungkan notifikasi Beranda: like, follow, balasan
  - Verifikasi laptop, audit keamanan, dan uji inti serta pemulihan foreground di HP diterima koordinator.
- [x] F6-2 Pengaturan notifikasi (di Profil)
  - Keputusan owner: Rancangan A ("Pemberitahuan HP nanti"); tiga sakelar (Suka, Pengikut baru, Balasan utas/story) bawaan aktif di Pengaturan Profil untuk push mendatang (F7-1), lonceng Beranda F6-1 tetap lengkap. Verifikasi laptop, audit QA/keamanan/`impeccable`, dan uji HP diterima koordinator.

## F7 — Perangkat asli (development build — jalur prototipe gratis Android)
- **Aturan prototipe gratis penuh (owner):** seluruh proses development hingga aplikasi bisa dipakai di HP harus 100% gratis. Pemasangan prototipe memakai jalur gratis direct install / APK Android ke HP Android owner; layanan server/cloud gratis tetap membutuhkan akun owner (tidak dibuat tanpa owner).
- [ ] F7-1 Push notification (jalur gratis Android; bagian yang butuh akun/proyek cloud owner dijadikan `Needs you`)
- [ ] F7-2 Health Connect (Android)
- [ ] F7-3 HealthKit (iOS) — **DITUNDA dari prototipe gratis** (butuh iPhone dan akun Apple Developer US$99/tahun)

## F8 — Rilis (jalur prototipe gratis Android)
- [ ] F8-1 Kebijakan privasi, hapus akun, dan build pasang langsung Android (APK / direct install)
  - **Selesai (bagian lokal gratis, 14 Des 2026):** kebijakan privasi dalam aplikasi (`app/privacy.tsx`, akses pra-login dari Login & Register serta dari Pengaturan Profil tanpa checkbox/gerbang usia), hapus akun dua langkah (`public.delete_my_account`, DM terhapus di kedua sisi, `reports.snapshot` & `private.report_queue` tetap utuh), idempotensi unggah utas & story (catatan F3-3: `client_key`, `409`/`23505`, anti-late-upload), serta pembersihan media story kedaluwarsa tanpa menghapus baris `stories` (catatan F5-2) dan berkas yatim gagal terkirim (catatan F3-5) lewat `npm run media:cleanup` (`scripts/cleanup-media.mjs`). Seluruh gerbang mutu laptop (`typecheck`, `lint`, `npm test`, `npm run db:test`), cek API asli, audit independen (`qa-tester`, `security-reviewer`, `impeccable`), dan uji perangkat (HP Android OPPO CPH2375 + emulator `AVD Medium_Phone_API_37.0`) lulus penuh. Kotak `[ ]` F8-1 tetap terbuka untuk build pasang langsung APK Android, server gratis, dan aktivasi Realtime privat lingkungan rilis.
  - **Ditunda dari prototipe gratis:** build **TestFlight** (butuh Apple Developer US$99/tahun & iPhone) serta **Play Store / Play Internal** (butuh akun Google Play US$25).
  - **Jalur gratis prototipe (tersisa):** pemasangan langsung (direct install / APK Android) ke HP Android owner; server gratis untuk pemakaian di luar jaringan lokal tetap membutuhkan akun owner (tidak dibuat tanpa owner).
  - Untuk F6-1, aktifkan Realtime khusus kanal privat melalui konfigurasi lingkungan rilis. `scripts/db-start.mjs` hanya mengatur tenant Supabase lokal. Verifikasi bahwa kanal publik dan kanal privat milik akun lain ditolak, serta hanya penerima yang mendapat sinyal notifikasi.

## Nanti
Program terstruktur, pembayaran, coaching 1-on-1, halaman komunitas coach.
