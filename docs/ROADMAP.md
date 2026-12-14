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
  - FIX-FEED-PAGINATION (item 70): batas 50 utas ditutup secara lokal. Feed memuat halaman 50 dengan cursor `created_at` dan `id`. Fixture 113 utas mencapai utas tertua di API lokal dan `AVD Medium_Phone_API_37.0` (`emulator-5580`). Tombol `Coba lagi` terlihat penuh dan bisa diaktifkan lewat TalkBack pada font 130%. HP asli belum diuji.
  - Catatan uji: skrip cek API meninggalkan utas akun `qa.*` di database lokal sehingga utas demo dan lama tidak terlihat. Cek API berikutnya harus membersihkan data buatannya sendiri di akhir (hanya akun yang ia buat) atau memakai database terpisah.

- [x] F3-5 Pesan pribadi (DM) antara dua akun: teks, foto, video (dikerjakan sebelum F5)
  - Temuan audit F3-5 (penerima tidak bisa melapor setelah blokir) sudah diperbaiki sesuai keputusan owner.
  - Celah kecil ("bila pengirim memblokir saat layar 'Kirim laporan dan blokir' terbuka") telah diperbaiki (14 Des 2026) lewat prefetch read-only terverifikasi server & fallback tombol aksi (`Coba blokir lagi` / `Kembali ke Pesan`) tanpa migrasi DB baru; terverifikasi di Jest/RNTL, audit keamanan/QA/`impeccable` native (19/20), dan uji E2E APK release di emulator `AVD Medium_Phone_API_37.0` (belum diuji di HP asli karena owner tidur).

## F4 — Search
- [x] F4-1 Pilihan profil dan cari nama
  - Temuan uji HP (pesan gagal muat baru muncul setelah 74 detik) sudah diperbaiki: percobaan ulang otomatis dimatikan (`baaae09`).
  - `FIX-SEARCH-SESSION-TIMEOUT` (14 Des 2026): keterbatasan penundaan ~45 detik saat sesi kedaluwarsa dan server diam sudah ditutup secara lokal (`docs/contracts/F4-1-search-session-timeout.md`, 0 migrasi DB). Total waktu tunggu pencarian, pilihan profil, dan profil orang lain (`fetchProfile` + `fetchAchievements`) dibatasi `15 detik` (mencakup penantian refresh sesi + query PostgREST), tanpa membatalkan refresh sesi global, tanpa logout diam-diam, dengan pre-abort guard anti-zombie RPC di `fetchWithTimeout` (Hermes-safe) serta penjaga `uid`/`sessionVersion`/`AbortController`. Terverifikasi di proxy lokal (`45.238 ms` → `15.003–15.015 ms`, `0` zombie RPC), 4 gerbang laptop (`typecheck`, `lint`, `npm test` 73/73 suite / 1.441 tes, `npm run db:test` 16/16 file / 1.805 tes), audit Putaran 2 `qa-tester` (LULUS) & `security-reviewer` (AMAN), APK release mandiri `x86_64` & `arm64-v8a` dengan bundle Hermes identik, serta uji E2E APK release di emulator `AVD Medium_Phone_API_37.0` (Metro mati, `0` crash, `PASS cleanup`). Belum diuji di HP asli (owner sedang tidur).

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
  - **Selesai (fondasi lokal gratis & uji emulator, 14 Des 2026):** `expo-notifications@~58.1.11` (plugin monokrom `app.json`, izin `POST_NOTIFICATIONS`, channel `now_activity`), migrasi maju `public.push_tokens` (RLS pemilik, grant kolom minimal tanpa `SELECT` kolom `token`, validasi 32–512 & regex, batas 10 token per akun tanpa menggusur saat upsert, klaim ulang atomik perangkat bersama, `ON DELETE CASCADE`), dua RPC `SECURITY INVOKER` (`register_push_token` & `revoke_push_token` tanpa menambah 12 fungsi `SECURITY DEFINER` klien), `private.push_outbox` (default-deny, trigger `AFTER INSERT` pada `public.notifications` tanpa mengubah F6-1, menghormati sakelar F6-2, blokir dua arah, payload generik anti-bocoran teks balasan/story privat, `claimed_at`, `ON DELETE CASCADE`), fungsi worker `private.*` + skrip `scripts/push-dispatch.mjs` (`npm run push:dispatch -- --dry-run` lokal & siap FCM HTTP v1 gratis saat owner mengisi kredensial), izin eksplisit Android 13+ tanpa auto-prompt, status jujur monokrom di `app/(app)/settings.tsx` (*"Pengiriman pemberitahuan HP menunggu konfigurasi proyek Firebase gratis"*), pencabutan otomatis saat izin OS dicabut / `signOut` (+ bersihkan tray notifikasi) / hapus akun, deep-link aman berbasis daftar putih (`post`, `user`, `notifications`, `story`, `messages`) menghormati guard login/onboarding, dan pembaruan jujur `src/features/privacy/content.ts`. Seluruh gerbang mutu laptop (`typecheck`, `lint`, `npm test` 70/70 suite / 1.392 tes, `npm run db:test` 16/16 file / 1.805 tes, cek API lokal nyata + `push:dispatch --dry-run` dengan `PASS cleanup`), audit independen (`qa-tester` Putaran 2 LULUS, `security-reviewer` Putaran 2 AMAN, `impeccable` native 18/20 + tombol retry diperbesar ke 52dp), build APK debug x86_64 (`-Pandroid.minSdkVersion=26`), serta uji nyata pada emulator `AVD Medium_Phone_API_37.0` (tanpa auto-prompt, dialog `POST_NOTIFICATIONS` tolak/izinkan, status jujur tanpa Firebase, notifikasi OS lokal nyata di panel notifikasi + ketuk deep-link ke `/notifications`, skema `now://post/<id>` & `now://user/<username>`, dan propagasi `pm revoke`) lulus penuh. Kotak `[ ]` F7-1 tetap terbuka sampai konfigurasi proyek Firebase gratis (`item:62`, `Needs you`), pengiriman FCM remote nyata, dan uji di HP asli owner selesai.
- [ ] F7-2 Health Connect (Android)
  - **Selesai (implementasi lokal & uji emulator, 14 Des 2026):** Health Connect Android read-only (`react-native-health-connect@5.2.0`, tiga izin baca `Steps`, `TotalCaloriesBurned`, `ExerciseSession`), opt-in lokal per akun/perangkat dengan pengaman generasi sesi/consent dan jurnal pencabutan (`SecureStore` + berkas privat), skema `public.health_daily` (RLS pemilik, jendela 7 hari WIB), `private.health_consents` & `private.health_erases`, RPC `public.health_access`, perluasan `public.my_streak()` untuk hari exercise nyata, kartu Profil tanpa angka contoh sebelum terhubung, pengaturan putuskan sambungan (simpan/hapus ringkasan), serta pembaruan `StreakCard` dan `app/privacy.tsx`. Seluruh gerbang mutu laptop (`typecheck`, `lint`, `npm test` 66/66 suite / 1.368 tes, pgTAP 15 file / 1.706 tes, cek API terisolasi nyata), audit independen (`qa-tester`, `security-reviewer` delta tuntas, `impeccable` native 17/20), build APK debug x86_64 (`minSdk 26`), serta uji Health Connect native nyata di emulator `AVD Medium_Phone_API_37.0` (consent, Kebijakan Privasi UU PDP, deny/grant, baca nyata `1.000` langkah sintetis & `339–341`/`1.565` kkal ke grafik 7 hari & `public.health_daily` dengan streak tetap `0 hari` tanpa exercise, putuskan simpan & hapus data server, reconnect UUID baru, dan propagasi `pm revoke READ_STEPS`) lulus penuh. Kotak `[ ]` F7-2 tetap terbuka sampai uji di HP asli owner (termasuk record `ExerciseSession` nyata yang belum tersedia di `cmd healthconnect` bawaan emulator) selesai setelah owner bangun.
  - **Catatan kosmetik kecil:** penyesuaian `paddingHorizontal` bagian `Smartwatch & Health Connect` di layar Pengaturan telah diselaraskan pada pengerjaan F7-1.
- [ ] F7-3 HealthKit (iOS) — **DITUNDA dari prototipe gratis** (butuh iPhone dan akun Apple Developer US$99/tahun)

## F8 — Rilis (jalur prototipe gratis Android)
- [ ] F8-1 Kebijakan privasi, hapus akun, dan build pasang langsung Android (APK / direct install)
  - **Selesai (bagian lokal gratis, 14 Des 2026):** kebijakan privasi dalam aplikasi (`app/privacy.tsx`, akses pra-login dari Login & Register serta dari Pengaturan Profil tanpa checkbox/gerbang usia), hapus akun dua langkah (`public.delete_my_account`, DM terhapus di kedua sisi, `reports.snapshot` & `private.report_queue` tetap utuh), idempotensi unggah utas & story (catatan F3-3: `client_key`, `409`/`23505`, anti-late-upload), serta pembersihan media story kedaluwarsa tanpa menghapus baris `stories` (catatan F5-2) dan berkas yatim gagal terkirim (catatan F3-5) lewat `npm run media:cleanup` (`scripts/cleanup-media.mjs`). Seluruh gerbang mutu laptop (`typecheck`, `lint`, `npm test`, `npm run db:test`), cek API asli, audit independen (`qa-tester`, `security-reviewer`, `impeccable`), dan uji perangkat (HP Android OPPO CPH2375 + emulator `AVD Medium_Phone_API_37.0`) lulus penuh. Kotak `[ ]` F8-1 tetap terbuka untuk build pasang langsung APK Android, server gratis, dan aktivasi Realtime privat lingkungan rilis.
  - **Selesai (lanjutan lokal gratis — jalur APK mandiri & verifikasi Realtime privat, 14 Des 2026):** Expo Config Plugin idempoten `scripts/with-android-release.cjs` (`app.json`) + skrip `scripts/build-android-apk.mjs` (`npm run android:apk -- --abi=x86_64|arm64-v8a|universal`) untuk build APK release Android mandiri tanpa Metro (Hermes, R8, `minSdk 26`, `__DEV__ === false`, signing keystore PKCS12 lokal gitignored tanpa fallback `debug.keystore`, `network_security_config` wajib HTTPS & cleartext hanya loopback `127.0.0.1`/`localhost`, penghapusan `SYSTEM_ALERT_WINDOW` di release, workaround Win32 `MAX_PATH` Ninja dinamis, dan verifikasi otomatis `java -jar apksigner.jar` + `aapt2` + header Hermes), serta skrip verifikasi otomatis `scripts/verify-realtime-private.mjs` (`npm run verify:realtime-private`, default lokal + `--allow-remote` wajib `https:` untuk server gratis nanti). Lulus seluruh gerbang mutu laptop (`typecheck`, `lint`, `npm test` 71/71 suite / 1.401 tes, `npm run db:test` 16/16 file / 1.805 tes, `npm run verify:realtime-private` `PASS ... cleanup=PASS`, build & verifikasi APK `x86_64` & `arm64-v8a`), audit independen (`qa-tester` LULUS, `security-reviewer` Putaran 2 AMAN 5/5 temuan tuntas, `impeccable` native 19/20), serta uji E2E APK release mandiri `x86_64` di emulator `AVD Medium_Phone_API_37.0` dengan Metro MATI (`standaloneLaunchAndLogin`, `realtimeLiveBadge`, `devFlagFalseVerified`, `f35RaceReported`, `f35RaceBlocked`, `f35UnavailableFallback`, `zeroCrashes`, `cleanup=PASS`). Kotak `[ ]` F8-1 tetap terbuka untuk pemasangan/uji langsung `dist/apk/now-release-arm64-v8a.apk` di HP asli owner, pembuatan server Supabase cloud gratis + aktivasi Realtime private-only rilis, dan cadangan keystore permanen.
  - **Ditunda dari prototipe gratis:** build **TestFlight** (butuh Apple Developer US$99/tahun & iPhone) serta **Play Store / Play Internal** (butuh akun Google Play US$25).
  - **Jalur gratis prototipe (tersisa):** pemasangan langsung (direct install / APK Android) ke HP Android owner; server gratis untuk pemakaian di luar jaringan lokal tetap membutuhkan akun owner (tidak dibuat tanpa owner).
  - Untuk F6-1, aktifkan Realtime khusus kanal privat melalui konfigurasi lingkungan rilis. `scripts/db-start.mjs` hanya mengatur tenant Supabase lokal. Verifikasi bahwa kanal publik dan kanal privat milik akun lain ditolak, serta hanya penerima yang mendapat sinyal notifikasi.

## Nanti
Program terstruktur, pembayaran, coaching 1-on-1, halaman komunitas coach.
