# Kontrak F8-1 (Lanjutan Lokal Gratis) — APK Android Mandiri, Verifikasi Realtime Privat, & Perbaikan Celah Lapor-Blokir F3-5

**Status:** Disetujui (koordinator, 14 Des 2026).
**Lingkup:** Melanjutkan seluruh sisa bagian **100% gratis lokal** pada F8-1 (`docs/ROADMAP.md` baris 56–61) beserta perbaikan celah kecil F3-5 (`docs/ROADMAP.md` baris 27) tanpa layanan berbayar, tanpa akun cloud/toko aplikasi, tanpa dependensi npm baru, dan tanpa menyentuh HP asli owner (owner sedang tidur).

---

## 1. Tujuan, batasan tetap, dan pembagian peran

### 1.1 Tujuan (3 Lingkup Lokal Gratis)
1. **Jalur build APK Android mandiri (release/standalone tanpa Metro, 100% gratis lokal):** Menyiapkan konfigurasi Gradle/Expo dan skrip otomatis (`npm run android:apk`) untuk membangun APK release Android bertanda tangan lokal (keystore PKCS12 lokal di-gitignore, tanpa fallback diam-diam ke `debug.keystore`), mendukung **Hermes**, **R8/ProGuard**, `__DEV__ === false`, `minSdkVersion = 26` (Health Connect), `network_security_config` khusus loopback (`127.0.0.1`/`localhost`) sambil mewajibkan HTTPS untuk semua host lain, menjaga workaround Win32 `MAX_PATH` Ninja, dan mendukung ABI **`x86_64`** (emulator) serta **`arm64-v8a`** (siap pasang langsung ke HP Android owner saat bangun) / **`universal`**.
2. **Verifikasi otomatis Realtime privat F6-1 (`npm run verify:realtime-private`):** Menyediakan skrip verifikasi otomatis `scripts/verify-realtime-private.mjs` yang membuktikan terhadap Realtime nyata bahwa (a) kanal publik ditolak, (b) kanal privat milik akun lain dan `anon` ditolak, (c) broadcast palsu dari klien ke topik `notifications:<uid>` diblokir, dan (d) hanya penerima yang menerima sinyal `invalidate` kosong tanpa bocoran data pribadi — lengkap dengan pembersihan penuh (`PASS cleanup`) dan opsi `--allow-remote` agar siap dipakai ulang ketika owner menyiapkan server Supabase gratis nanti.
3. **Perbaikan celah kecil F3-5 (`docs/ROADMAP.md` baris 27):** Menyelesaikan kondisi balapan ketika pengirim pesan memblokir penerima saat layar **"Kirim laporan dan blokir"** (`app/(app)/report.tsx?kind=message&id=<id>&then=block`) sedang terbuka, sehingga blokir tetap berhasil alih-alih mentok di teks `"Akun belum bisa diblokir."` tanpa tombol, serta menyediakan tombol aksi yang jelas pada seluruh kondisi fallback jaringan maupun `not_found`.

### 1.2 Batasan tetap (wajib dipatuhi)
- **100% gratis penuh:** Tanpa layanan berbayar, tanpa akun Google Play / Apple Developer / EAS / Firebase / Supabase cloud.
- **Tanpa rahasia di git:** Keystore lokal (`*.keystore`), `keystore.properties`, berkas APK (`*.apk`, `dist/`), dan kunci layanan tidak pernah di-commit dan tidak pernah dicetak ke stdout/stderr.
- **Tanpa reset/hapus data DB lokal & tanpa migrasi baru yang merusak:** Tidak menyentuh 12 daftar `SECURITY DEFINER` klien (`safety_test.sql`, `messages_test.sql`), tidak menyentuh `Concept.md`, `docs/PRD.md`, atau `docs/DESIGN.md`, dan tidak menyentuh 3 berkas uncommitted lintas tugas GPT (`.codex/README.md`, `AGENTS.md`, `CLAUDE.md`).
- **Mode tidur owner:** Dilarang memeriksa, menyentuh, atau menjalankan `adb` ke HP asli owner. Seluruh uji perangkat hanya pada emulator **`AVD Medium_Phone_API_37.0`** (wajib verifikasi `adb -s <emu> emu avd name` = `Medium_Phone_API_37.0`) dengan catatan jujur **"belum diuji di HP asli"**.
- **Pembagian peran (`GEMINI.md`):** Ketiga lingkup menyentuh keamanan (blokir/lapor, Realtime privat, penandatanganan APK, konfigurasi keamanan jaringan Android), sehingga seluruh implementasi dikerjakan langsung oleh **orkestrator (`gemini-4-neon`)**, bukan didelegasikan ke peran `flash`. Audit independen wajib: **`qa-tester`**, **`security-reviewer`**, dan **`impeccable`** (varian native untuk perubahan UI `app/(app)/report.tsx`).

---

## 2. Lingkup 1 — Jalur Build APK Android Mandiri (Release Tanpa Metro)

### 2.1 Temuan inspeksi read-only saat ini
- `/android` dan `dist/` di-gitignore (`.gitignore` baris 8 & 41); perubahan manual di `android/` akan hilang jika `expo prebuild` dijalankan ulang kecuali dibungkus **Expo Config Plugin** (seperti `scripts/with-health-rationale.cjs`).
- `android/app/build.gradle` baris 112–115 masih menandatangani `buildTypes.release` memakai `signingConfigs.debug` (`debug.keystore`).
- `android/gradle.properties` sudah mengaktifkan `hermesEnabled=true`, `newArchEnabled=true`, dan `android.enableMinifyInReleaseBuilds=true` (R8). `minSdkVersion` default Expo masih 24, padahal Health Connect membutuhkan `-Pandroid.minSdkVersion=26`.
- `android/app/src/debug/AndroidManifest.xml` memasang `android:usesCleartextTraffic="true"`, sedangkan `android/app/src/main/AndroidManifest.xml` tidak. Pada build **release**, Android 9+ memblokir HTTP ke `127.0.0.1` kecuali diizinkan khusus loopback oleh `network_security_config.xml`. Mengaktifkan `usesCleartextTraffic="true"` secara global di `main` **tidak aman** karena membuka cleartext ke internet.
- `app/(app)/settings.tsx` baris 195 menyembunyikan tombol `"Uji notifikasi lokal"` ketika `__DEV__ === false`, sehingga menjadi indikator runtime langsung bahwa APK berjalan dalam mode release mandiri (`__DEV__ === false`).

### 2.2 Desain konfigurasi & berkas yang diubah/ditambah
| Berkas | Perubahan |
|---|---|
| `.gitignore` | Tambah perlindungan berlapis: `*.keystore`, `*.apk`, `keystore.properties` (selain `/android` dan `dist/` yang sudah ada). |
| `scripts/with-android-release.cjs` | Expo Config Plugin idempoten (terdaftar di `app.json`) yang memastikan pada `prebuild` maupun sinkronisasi `android/` lokal: (1) menulis `android/app/src/main/res/xml/network_security_config.xml` (`base-config cleartextTrafficPermitted="false"`, hanya mengizinkan `127.0.0.1` dan `localhost` dengan `includeSubdomains="false"`) dan mendaftarkan `android:networkSecurityConfig="@xml/network_security_config"` pada `<application>`; (2) menambahkan blok `signingConfigs.release` pada `android/app/build.gradle` yang membaca `android/keystore.properties` atau env (`NOW_RELEASE_STORE_FILE`, `NOW_RELEASE_STORE_PASSWORD`, `NOW_RELEASE_KEY_ALIAS`, `NOW_RELEASE_KEY_PASSWORD`) dan **gagal eksplisit** bila `-PnowReleaseStrict=true` tanpa konfigurasi signing release valid (tidak pernah fallback diam-diam ke `debug.keystore`); (3) menjaga `minSdkVersion` ≥ 26 serta mempertahankan blok workaround Win32 `MAX_PATH` Ninja (`cmake.buildStagingDirectory = file("../.c")` dan pemendekan path autolinking/`build.ninja`). |
| `app.json` | Daftarkan `"./scripts/with-android-release.cjs"` di array `expo.plugins`. |
| `android/app/build.gradle`, `android/app/src/main/AndroidManifest.xml`, `android/app/src/main/res/xml/network_security_config.xml` | Terapkan perubahan yang sama secara sinkron ke folder `android/` lokal (gitignored) tanpa menjalankan `prebuild --clean` yang merusak setup lokal. |
| `android/app/proguard-rules.pro` | Pertahankan minimal; tambah aturan `-keep` khusus hanya jika pengujian R8 nyata di emulator menemukan kelas native yang terpotong. |
| `scripts/build-android-apk.mjs` | Skrip Node lokal (`npm run android:apk`) dengan opsi `--abi=x86_64|arm64-v8a|universal` (default `arm64-v8a`), `--skip-verify` (default verifikasi aktif), dan `--dry-run`. |
| `package.json` | Tambah skrip `"android:apk": "node scripts/build-android-apk.mjs"`. |

### 2.3 Alur `scripts/build-android-apk.mjs`
1. **Validasi lingkungan (fail-fast):**
   - Muat `.env`; wajib ada `EXPO_PUBLIC_SUPABASE_URL` (URL `http:`/`https:` valid) dan `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (tolak jika terdeteksi string `service_role` atau `sb_secret` agar rahasia server tidak pernah terbawa ke APK!).
   - Pastikan folder `android/` dan `android/gradlew.bat` ada serta sinkronisasi `network_security_config.xml`, `AndroidManifest.xml`, dan `signingConfigs.release` + workaround Win32 Ninja di `android/app/build.gradle` sudah terpasang.
2. **Manajemen keystore release lokal (100% gratis, 100% gitignored):**
   - Prioritas 1: Env vars `NOW_RELEASE_STORE_FILE`, `NOW_RELEASE_STORE_PASSWORD`, `NOW_RELEASE_KEY_ALIAS`, `NOW_RELEASE_KEY_PASSWORD` (bila owner suatu saat memakai keystore cadangan sendiri).
   - Prioritas 2: Berkas lokal `android/keystore.properties` + `android/app/now-local-release.keystore` (keduanya di dalam `/android` yang di-gitignore).
   - Bila belum ada keduanya: panggil `keytool` bawaan JDK (`-genkeypair -v -storetype PKCS12 -keyalg RSA -keysize 2048 -validity 10000 -alias now-release -dname "CN=now Local Release, OU=Prototype, O=now, L=Local, ST=Local, C=ID"`) dengan password acak kriptografis (`crypto.randomBytes(32).toString('hex')`, tidak pernah dicetak ke stdout/stderr) dan simpan metadata ke `android/keystore.properties`.
   - Verifikasi `git check-ignore` atas berkas keystore & `keystore.properties` sebelum melanjutkan (tolak jika tidak di-gitignore!).
3. **Build Gradle release mandiri:**
   - Petakan `--abi`: `x86_64` → `x86_64`; `arm64-v8a` → `arm64-v8a`; `universal` → `arm64-v8a,x86_64`.
   - Jalankan `android/gradlew.bat :app:assembleRelease -PnowReleaseStrict=true -Pandroid.minSdkVersion=26 -PreactNativeArchitectures=<abi>`.
   - Salin `android/app/build/outputs/apk/release/app-release.apk` ke `dist/apk/now-release-<abi>.apk` (gitignored).
4. **Verifikasi artefak APK otomatis:**
   - `apksigner verify --print-certs` → exit 0 dan subjek sertifikat **bukan** `Android Debug` (melainkan `now Local Release` atau keystore owner).
   - `aapt2 dump badging` → `package: name='id.now.app'`, `sdkVersion:'26'`, dan **`application-debuggable` tidak ada**.
   - Inspeksi arsip ZIP APK → wajib memuat `assets/index.android.bundle` dengan header magic bytecode **Hermes** (`c6 1f bc 03 c1 03 19 1f`) serta library native `lib/<abi>/` yang sesuai.
   - Cetak ringkasan aman: path output, ABI, ukuran (MiB), SHA-256, dan status verifikasi (tanpa password/kunci).

---

## 3. Lingkup 2 — Verifikasi Otomatis Realtime Privat F6-1

### 3.1 Desain `scripts/verify-realtime-private.mjs` (`npm run verify:realtime-private`)
- **Tanpa dependensi baru:** Menggunakan `@supabase/supabase-js` yang sudah terpasang dan `globalThis.WebSocket` bawaan Node 24.
- **Guard keamanan URL & rahasia:**
  - Memuat `.env`; secara default **menolak** hostname selain `127.0.0.1` atau `localhost` (konsisten dengan `scripts/cleanup-media.mjs` dan `scripts/push-dispatch.mjs`).
  - Mendukung flag eksplisit `--allow-remote` untuk dipakai ulang oleh owner ketika menguji lingkungan server Supabase gratis nanti (wajib `https:` ketika `--allow-remote` dipakai!).
  - Memperoleh `SECRET_KEY` / `SERVICE_ROLE_KEY` hanya di memori dari env (`SUPABASE_SECRET_KEY`/`SUPABASE_SERVICE_ROLE_KEY`) atau, khusus mode lokal, `npx supabase status -o env`.
  - **Dilarang** mencetak kunci, JWT, email, password, atau UID ke stdout/stderr.
- **Akun uji terisolasi & 5 skenario bukti:**
  Membuat 3 akun sintetis sementara (`rec`, `actor`, `other`) via Admin API (menggunakan `email_confirm: true` dan username acak unik `rt_*`, tanpa menyentuh data pengguna/demo lama), lalu login masing-masing melalui klien `@supabase/supabase-js` terpisah memakai `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (persis klien aplikasi):
  1. **(a) Kanal publik ditolak:**
     - Klien `rec` mencoba subscribe ke kanal publik `public-probe-<rand>` dengan `{ config: { private: false } }` **dan** ke `notifications:<rec_uid>` dengan `{ config: { private: false } }`.
     - **Wajib gagal** (`CHANNEL_ERROR` / error penolakan private-only, tidak pernah `SUBSCRIBED`).
  2. **(b) Kanal privat milik akun lain & `anon` ditolak:**
     - Klien `other` (terautentikasi) mencoba subscribe `notifications:<rec_uid>` dengan `{ config: { private: true } }` → **wajib gagal** (ditolak RLS `notifications_receive_broadcast`).
     - Klien `anon` (tanpa sesi login) mencoba subscribe `notifications:<rec_uid>` dengan `{ config: { private: true } }` dan `{ config: { private: false } }` → **wajib gagal**.
  3. **(c) Broadcast palsu dari klien ke topik `notifications:<uid>` diblokir:**
     - Klien `rec` subscribe sah ke `notifications:<rec_uid>` (`{ config: { private: true } }`) → **wajib `SUBSCRIBED`**.
     - Klien `other` subscribe sah ke `notifications:<other_uid>` (`{ config: { private: true } }`) → **wajib `SUBSCRIBED`**.
     - Klien `rec` dan `actor` mencoba mengirim pesan broadcast `event: 'invalidate'` langsung dari klien ke topik `notifications:<rec_uid>` (baik lewat REST/WebSocket send). Selama jendela pengamatan, `rec` **tidak boleh** menerima sinyal palsu tersebut (diblokir policy restrictive `notifications_server_broadcast_only`).
  4. **(d) Hanya penerima yang menerima sinyal notifikasi dari server & payload bersih:**
     - Klien `actor` melakukan interaksi nyata lewat PostgREST (`follows` ke `rec`), yang memicu trigger server `follows_notify` → `public.notifications` → `private.invalidate_notifications(rec)`.
     - **Wajib:** `rec` menerima event broadcast `invalidate` pada `notifications:<rec_uid>` dalam batas waktu (mis. 8 detik).
     - **Wajib payload bersih:** Payload tidak memuat `actor_id`, `username`, isi teks, `kind`, atau data pribadi apa pun (hanya objek kosong `{}` / tanpa properti sensitif).
     - **Wajib isolasi penerima:** Klien `other` pada `notifications:<other_uid>` **tidak** menerima event apa pun selama jendela verifikasi (2 detik setelah `rec` menerima).
  5. **(e) Pembersihan penuh dalam `finally` (`PASS cleanup`):**
     - Tutup semua channel & koneksi WebSocket (`removeAllChannels()`).
     - Hapus seluruh 3 akun uji via `admin.auth.admin.deleteUser(uid)` (cascade ke `profiles`, `follows`, `notifications`).
     - Verifikasi ulang lewat Admin API bahwa ke-3 akun dan profilnya benar-benar 0 sisa (`cleanup=PASS`).
- **Output aman & exit code:**
  - Exit `0` hanya jika seluruh 5 asersi dan pembersihan lulus:
    `PASS public_rejected=true other_private_rejected=true anon_rejected=true client_broadcast_blocked=true recipient_received=true payload_clean=true non_recipient_silent=true cleanup=PASS`
  - Exit `1` jika ada satu pun asersi gagal atau cleanup gagal (dengan pesan gagal yang aman tanpa rahasia/PII).

---

## 4. Lingkup 3 — Perbaikan Celah Kecil F3-5 (`docs/ROADMAP.md` baris 27)

### 4.1 Akar penyebab yang terkonfirmasi
Pada `app/(app)/report.tsx` (baris 108–176) dan `src/features/safety/data.ts` (baris 128–155):
- Saat penerima (A) membuka `/report?kind=message&id=<msg_id>&then=block`, `fetchContentAuthor('message', id)` **baru dipanggil setelah** tombol **"Kirim laporan dan blokir"** ditekan.
- Bila pengirim (B) memblokir A **saat layar terbuka**:
  1. `reportContent('message', id, reason)` tetap sukses (karena `20261212190000_report_through_block.sql` mengizinkan penerima melapor melewati blokir).
  2. `fetchContentAuthor('message', id)` membaca `public.messages`, yang langsung mengembalikan `null` akibat RLS `not private.blocked_between(sender_id, recipient_id)`.
  3. Akibatnya `blockUser` tidak pernah dipanggil (padahal `public.blocks` dan `set_blocking_for_session` **mengizinkan** A memblokir balik B!), `author` tetap `null`, dan layar menampilkan `"Akun belum bisa diblokir."` tanpa tombol blokir maupun tombol pemulihan.

### 4.2 Desain perbaikan (client-only, 0 migrasi DB, 12 `SECURITY DEFINER` tetap utuh)
- **Aturan keamanan tetap dijaga ketat:** Identitas pengirim (`userId`, `username`) **100% berasal dari server (`public.messages`)**, tidak pernah dari parameter URL/route (`authorId`/`author` palsu tetap diabaikan).
- **Perubahan `src/features/safety/data.ts`:**
  - Tambahkan fungsi bertipe jelas `fetchContentAuthorResult(kind, id): Promise<{ author: ContentAuthor | null; error: 'network' | 'not_found' | null }>` (membedakan error jaringan dari baris yang memang tidak ditemukan/tersembunyi), dan delegasikan `fetchContentAuthor(kind, id)` eksisting kepadanya agar seluruh pemanggil dan tes lama tetap kompatibel 100%.
- **Perubahan `app/(app)/report.tsx`:**
  1. **Prefetch read-only terikat sesi saat `thenBlock` dibuka:**
     - Pada `useEffect` ketika `thenBlock && UUID.test(id)` aktif, panggil `fetchContentAuthorResult('message', id)` sekali di latar belakang dan simpan hasil (`author` & `error`) + promise aktif ke ref terikat `{ id, session }`.
     - **Tidak ada mutasi** (`reports` maupun `blocks`) sampai tombol **"Kirim laporan dan blokir"** benar-benar ditekan. Jika sesi berganti, `ReportScreen` me-remount lewat `key={session}` dan seluruh guard `currentSessionVersion() === session` membatalkan hasil lama.
  2. **Saat tombol "Kirim laporan dan blokir" ditekan (`send()`):**
     - Jalankan `reportContent(kind, id, reason)` terlebih dahulu (urutan lama tetap utuh: gagal lapor → tidak blokir).
     - Setelah laporan terkirim: ambil hasil lookup dari prefetch yang terverifikasi untuk `(id, session)` (tunggu jika masih berjalan; lakukan satu lookup segar hanya jika prefetch sebelumnya gagal jaringan atau belum berjalan).
     - Jika `found` tersedia dan `found.userId !== currentUserId()` → jalankan `blockUser(found.userId)`:
       - Jika berhasil → langsung `router.dismissTo('/messages')`! (Menuntaskan celah F3-5: walau pengirim memblokir saat layar terbuka, blokir dari sisi penerima tetap berhasil dan kembali ke kotak masuk).
       - Jika `blockUser` gagal → set `author = found`, `blockOutcome = 'failed'`, `sent = true`.
     - Jika `found` tidak tersedia:
       - Bila penyebabnya error jaringan (`'network'`) → set `blockOutcome = 'lookup_network'`, `sent = true`.
       - Bila penyebabnya pasti tidak ditemukan (`'not_found'`, mis. pengirim sudah memblokir sebelum layar dibuka atau akun terhapus) atau diri sendiri → set `blockOutcome = 'unavailable'`, `sent = true`.
  3. **Tampilan status setelah terkirim (`sent && thenBlock`, monokrom sesuai `docs/DESIGN.md`, target sentuh ≥ 48 dp, aksesibilitas `polite`):**
     - **`blockOutcome === 'failed'` (author diketahui, tapi `blockUser` gagal):**
       - Teks: `"Laporan terkirim. Terima kasih, admin akan meninjaunya."` + `"Akun belum bisa diblokir."`
       - Tombol: **`Blokir <username>`** (`variant="outline"`, membuka konfirmasi blokir → `/messages`) + **`Kembali ke Pesan`** (`router.dismissTo('/messages')`).
     - **`blockOutcome === 'lookup_network'` (jaringan putus saat membaca pengirim):**
       - Teks: `"Laporan terkirim. Terima kasih, admin akan meninjaunya."` + `"Akun belum bisa diblokir karena koneksi terganggu."`
       - Tombol: **`Coba blokir lagi`** (`variant="outline"`, mengulang `fetchContentAuthorResult` + `blockUser` tanpa mengirim laporan ganda; bila berubah menjadi `not_found`, beralih mulus ke keadaan `unavailable`) + **`Kembali ke Pesan`** (`router.dismissTo('/messages')`).
     - **`blockOutcome === 'unavailable'` (pengirim sudah tidak tersedia / memblokir sebelum layar dibuka):**
       - Teks: `"Laporan terkirim. Terima kasih, admin akan meninjaunya."` + `"Pengirim sudah tidak tersedia, sehingga blokir tidak dapat dilanjutkan dari sini."`
       - Tombol: **`Kembali ke Pesan`** (`router.dismissTo('/messages')`).
     - Untuk laporan biasa (`!thenBlock`, termasuk `post`, `reply`, `story`, `profile`, dan `message` tanpa `then=block`): perilaku tetap identik seperti F3-4/F5-1.
- **Pembaruan tes (`__tests__/messages/reportAfterBlock.test.tsx` & `__tests__/safety/data.test.ts`):**
  - Perbarui asersi di `reportAfterBlock.test.tsx` (menegaskan tidak ada mutasi `reports`/`rpc:set_blocking_for_session` sebelum tombol ditekan) dan tambahkan uji:
    1. Pengirim memblokir saat layar terbuka (prefetch dapat pengirim, lookup pasca-submit mengembalikan `null`) → laporan terkirim, `blockUser` tetap dipanggil dengan pengirim dari server, dan navigasi ke `/messages`.
    2. Gagal jaringan saat baca pengirim → tampil tombol **`Coba blokir lagi`** → saat ditekan, retry berhasil memblokir dan pindah ke `/messages` tanpa mengirim ulang `reports`.
    3. Pengirim sudah tidak tersedia sebelum layar dibuka (`data: null`) → tampil pesan jujur (bukan `"Akun belum bisa diblokir."` buntu) + tombol **`Kembali ke Pesan`** → `router.dismissTo('/messages')`.
    4. Pergantian sesi saat prefetch berjalan → hasil sesi lama diabaikan total.

---

## 5. Rencana verifikasi, audit, dan kriteria terima

### 5.1 Gerbang mutu laptop
1. `npm run typecheck` — exit 0.
2. `npm run lint` — exit 0.
3. `npm test` — seluruh suite Jest/RNTL lulus (exit 0), termasuk tes baru celah F3-5.
4. `npm run db:test` — seluruh 16 berkas pgTAP tetap lulus (exit 0), daftar 12 `SECURITY DEFINER` klien tetap utuh.
5. `npm run verify:realtime-private` — exit 0 terhadap Supabase lokal, membuktikan seluruh 5 asersi (a–e) dan `cleanup=PASS`.
6. `npm run android:apk -- --abi=x86_64` — exit 0; `apksigner verify` lulus (sertifikat bukan debug), `aapt2 dump badging` bukan `debuggable` & `minSdk 26`, bytecode Hermes + `lib/x86_64/` terverifikasi.
7. `npm run android:apk -- --abi=arm64-v8a` — exit 0; sertifikat release lokal, bukan `debuggable`, bytecode Hermes + `lib/arm64-v8a/` terverifikasi (siap dipasang langsung ke HP Android owner saat bangun).
8. `git status --short` — memastikan 0 keystore, 0 `keystore.properties`, 0 berkas `.apk` terlacak, dan 3 berkas lintas tugas GPT tidak tersentuh.

### 5.2 Audit independen wajib
1. **`qa-tester`:** Memverifikasi seluruh kriteria terima kontrak ini (tes unit, skrip Realtime, artefak APK release, dan bukti uji emulator).
2. **`security-reviewer`:** Audit baca-saja atas diff dan seluruh berkas terdampak — terutama `network_security_config.xml` (cleartext hanya loopback), penandatanganan APK (tanpa fallback debug, tanpa rahasia di kode/log/git), `scripts/verify-realtime-private.mjs` (guard URL, tanpa bocoran PII/token, isolasi kanal), serta `app/(app)/report.tsx` & `src/features/safety/data.ts` (anti-forged-link, session-scoping, tidak ada oracle blokir baru).
3. **`impeccable` (varian native):** Audit layar `app/(app)/report.tsx` (kepatuhan `docs/DESIGN.md` monokrom, target sentuh ≥ 48 dp, dukungan huruf sistem besar, label aksesibilitas TalkBack).

### 5.3 Uji APK mandiri pada emulator `AVD Medium_Phone_API_37.0` (Metro MATI)
- **Prasyarat ketat:**
  - Dilarang menjalankan `adb` ke HP asli owner.
  - Verifikasi `adb -s <emu> emu avd name` = `Medium_Phone_API_37.0`.
  - Pastikan **tidak ada proses Metro berjalan** dan tidak ada `adb reverse tcp:8081`. Hanya `adb reverse tcp:54321 tcp:54321` untuk Supabase lokal.
- **Skenario uji nyata dengan `dist/apk/now-release-x86_64.apk`:**
  1. Pasang bersih (`adb -s <emu> install -r dist/apk/now-release-x86_64.apk`) dan jalankan `id.now.app` tanpa Metro → terbuka langsung ke layar Login/Beranda tanpa Dev Launcher atau error bundle (membuktikan Hermes + R8 jalan mulus).
  2. Login akun demo → cek Beranda, lonceng notifikasi (termasuk menerima sinyal invalidasi Realtime privat live saat akun lain menyukai/mengikuti!), Community, Profil, dan Kebijakan Privasi.
  3. Buka **Pengaturan** → verifikasi status push jujur dan tombol `"Uji notifikasi lokal"` khusus dev **TIDAK MUNCUL** (bukti runtime `__DEV__ === false`).
  4. Uji **celah F3-5 end-to-end**: akun A menerima pesan dari akun B, membuka layar **"Kirim laporan dan blokir"**, lalu saat layar terbuka akun B memblokir A (via API lokal), kemudian A memilih alasan dan menekan **"Kirim laporan dan blokir"** → verifikasi laporan terkirim, A tetap berhasil memblokir B, dan layar kembali mulus ke `/messages` (serta verifikasi tampilan fallback `not_found` bila B sudah memblokir sebelum layar dibuka).
  5. Bersihkan seluruh data uji sementara yang dibuat selama uji emulator agar database lokal tetap rapi, ambil tangkapan layar bukti, dan catat jujur **"belum diuji di HP asli"** (owner tidur).

---

## 6. Di luar lingkup (tetap dicatat di `Needs you` untuk owner)
- Pemasangan langsung `dist/apk/now-release-arm64-v8a.apk` dan pengujian akhir pada **HP asli owner** (serta penutupan kotak `[ ]` F8-1 / F7-1 / F7-2 setelah uji HP asli selesai).
- Penyimpanan cadangan keystore release permanen di tempat aman milik owner bila APK akan didistribusikan dan diperbarui berkala.
- Pembuatan akun/proyek **Supabase cloud gratis** dan pengaktifan mode **Realtime private-only** ("Allow public access = OFF") di Dashboard proyek rilis (setelah aktif, cukup jalankan `npm run verify:realtime-private -- --allow-remote` untuk memverifikasi).
- Konfigurasi proyek **Firebase gratis** (`item:62`) untuk pengiriman FCM remote F7-1.
