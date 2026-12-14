# Kontrak F8-ONLINE-FIREBASE — Integrasi Server Online Gratis (Supabase Free) & Pemberitahuan HP Gratis (Firebase Spark)

**Status:** Disetujui (koordinator, 14 Des 2026 — seluruh 5 pilar).
**Lingkup:** Menghubungkan aplikasi `now` (`id.now.app`) dari lingkungan lokal ke proyek **Supabase Free** (`https://vlgeahqemrwtgmqhesgo.supabase.co`) dan **Firebase Spark** (100% gratis, Rp 0) agar APK Android mandiri dapat dipakai langsung lewat internet tanpa USB/`adb reverse` dan menerima pemberitahuan HP nyata lewat FCM HTTP v1.

---

## 1. Ringkasan Hasil Pemeriksaan Read-Only (Tahap 1)

| Pemeriksaan | Hasil Aktual | Catatan / Tindak Lanjut |
|---|---|---|
| **(a) Berkas Firebase** (`C:\Users\HP\Downloads\firebase`) | **VALID.** Ditemukan 2 berkas: `google-services.json` dan `now-app-13e57-firebase-adminsdk-fbsvc-78abe31265.json`. | `google-services.json`: `packageNameIsIdNowApp=true`, `hasProjectId=true`, `hasProjectNumber=true`, `hasApiKey=true`, `hasMobileSdkAppId=true`. Service Account: `typeIsServiceAccount=true`, `projectIdMatchesGoogleServices=true`, `hasPrivateKey=true`, `privateKeyIsPem=true`, `hasClientEmail=true`, `hasTokenUri=true`. (Nilai rahasia tidak dicetak.) |
| **(b) Jangkauan HTTPS Supabase Free** | **AKTIF.** `GET https://vlgeahqemrwtgmqhesgo.supabase.co/auth/v1/health` → **HTTP 200** (`GoTrue v2.199.0`). | Proyek online aktif dan merespons HTTPS. (`GET /rest/v1/` tanpa Bearer mengembalikan `401`, normal pada proteksi API proyek baru.) |
| **(c) Status Supabase CLI lokal** | **BELUM LOGIN.** `supabase` CLI `v3.6.0` terpasang; `npx supabase projects list` → **exit 1** (belum autentikasi akun Supabase). | Owner perlu menjalankan `npx supabase login` di terminal sendiri (atau menyetujui/melakukan link + `db push`). Catatan alat lokal: `psql` tidak terpasang di host Windows (`psql_available=False`), tetapi `docker` aktif dengan image `public.ecr.aws/supabase/postgres:17.12.0.006` sudah tersedia lokal, dan Node `v24.21.0`. |
| **(d) Kompatibilitas 34 Migrasi & `supabase/config.jsonc` untuk Supabase Cloud Free** | **KOMPATIBEL dengan 3 pengaturan dasbor wajib diverifikasi.** | Lihat rincian audit di Bagian 2. |

---

## 2. Audit Kompatibilitas `supabase/migrations/` & `supabase/config.jsonc` untuk Supabase Cloud Free

Catatan: Proyek memakai `supabase/config.jsonc` (format Supabase CLI 3.6.0, bukan `config.toml`) dan memiliki **34 berkas migrasi** di `supabase/migrations/`.

| Area | Status untuk Cloud Free | Rincian & Risiko |
|---|---|---|
| **Ekstensi & fitur Postgres 17** | **Aman** | **0** pernyataan `CREATE EXTENSION` kustom. Hanya memakai fungsi bawaan PostgreSQL 17 (`gen_random_uuid()`, `pg_catalog.hashtextextended`, `pg_advisory_xact_lock`). |
| **Storage buckets & RLS (`media`, `dm`)** | **Aman** | Kedua bucket (`media`, `dm`, `public = false`, batas `52.428.800` B = 50 MiB, daftar MIME) dibuat langsung di SQL migrasi (`20261212090000_media_storage.sql`, `20261212150000_messages.sql`), bukan di `config.jsonc`. Batas 50 MiB cocok dengan limit global paket Supabase Free. Policy `storage.objects` tidak memakai `ALTER TABLE storage.objects`, sehingga kompatibel dengan role `postgres` Cloud. |
| **Realtime privat (`realtime.messages`)** | **Perlu verifikasi nyata pasca `db push`** | `20261213160000_notifications.sql` memasang policy `notifications_receive_broadcast` (SELECT) dan `notifications_server_broadcast_only` (restrictive INSERT) tanpa `ALTER TABLE realtime.messages`, serta `private.invalidate_notifications()` (`SECURITY DEFINER` milik `postgres`) menyisipkan baris ke `realtime.messages`. **Perhatian pada pernyataan owner:** owner menulis *"Allow public access to channels sehingga only private channels will be allowed"* — di Dashboard Supabase Realtime Settings, kanal privat-saja aktif ketika tombol **Allow public access = OFF (mati)**. Wajib dibuktikan secara objektif dengan `npm run verify:realtime-private -- --env-file=.env.online --allow-remote` (`public_rejected=true` & `recipient_received=true`). |
| **Trigger `auth.users` & hapus akun** | **Aman (verifikasi pasca `db push`)** | Trigger `on_auth_user_created` (`20261211144149_profiles.sql`) dan `delete from auth.users where id = v_uid` di `public.delete_my_account` (`20261214100000_f8_1_account_idempotency_cleanup.sql`) didukung role `postgres` di Cloud Free. |
| **Pengaturan Auth Email Confirmation** | **WAJIB DISESUAIKAN di Dashboard** | `supabase/config.jsonc` memakai `"enable_confirmations": false` dan `"minimum_password_length": 8`, sedangkan proyek Supabase Cloud Free baru menyalakan **Confirm email = ON** (dengan batas SMTP bawaan 2 email/jam) dan panjang password minimum 6. Di kode aplikasi (`src/features/auth/session.ts` baris 84–85), `signUp()` langsung mengembalikan error `'server'` bila `data.session` bernilai `null`. **Owner wajib mematikan `Confirm email` (OFF)** di **Authentication → Sign In / Providers → Email** (dan disarankan set panjang password minimum ke **8**). |
| **Schema `private` & `auto_expose_new_tables`** | **Aman (tetap diverifikasi)** | Cloud Free hanya mengekspos skema `public` di Data API (skema `private` tidak terekspos). Semua tabel/fungsi migrasi secara eksplisit menjalankan `REVOKE ALL` sebelum `GRANT` minimal. Setelah `db push`, lakukan cek baca-saja dengan publishable key untuk memastikan `anon` tidak dapat membaca tabel `public.*` dan hanya `is_username_available` yang dapat dipanggil `anon`. |
| **Koneksi DB langsung vs Pooler IPv4** | **Perhatian teknis** | Di Supabase Free, koneksi langsung `db.<ref>.supabase.co:5432` adalah **IPv6-only** (add-on IPv4 berbayar — dilarang). `npx supabase db push` via CLI v3.6.0 otomatis memakai pooler IPv4 setelah `supabase link`; untuk `scripts/push-dispatch.mjs --allow-remote`, gunakan **Supavisor Session Pooler IPv4 gratis** (`aws-0-<region>.pooler.supabase.com:5432`, `sslmode=require`). |

---

## 3. Rancangan Implementasi (5 Pilar Kontrak)

Seluruh perubahan implementasi menyentuh keamanan rahasia, penandatanganan/build APK, dan skrip kredensial; sesuai `GEMINI.md`, seluruh implementasi dikerjakan langsung oleh **orkestrator (`gemini-4-neon`)**, diikuti audit independen **`qa-tester`** dan **`security-reviewer`** (tidak ada perubahan UI layar aplikasi, sehingga `impeccable` tidak terdampak). **0 migrasi DB baru** dan **daftar 12 fungsi `SECURITY DEFINER` callable oleh `authenticated` tetap 100% utuh**.

### 3.1 Pilar 1 — Perlindungan `.gitignore` Berlapis (Wajib Sebelum Menyalin Berkas Apa Pun)

Sebelum satu pun berkas Firebase atau env online disalin/dibuat di repo, perkuat `.gitignore` secara eksplisit (selain aturan `.env.*` dan `/android` yang sudah ada) agar mustahil ter-commit:
- `google-services.json`
- `android/app/google-services.json`
- `*firebase-adminsdk*.json`
- `*-firebase-adminsdk-*.json`
- `.env.online`
- `.env.production`
- `.env.remote`

**Gerbang wajib sebelum penyalinan:** Jalankan `git check-ignore -q` untuk seluruh pola di atas; bila ada satu saja yang tidak terabaikan git, hentikan proses.

**Lokasi penyimpanan lokal berkas owner (di-gitignore penuh):**
- Salin `google-services.json` ke root proyek `./google-services.json` (gitignored).
- Berkas Service Account `now-app-13e57-firebase-adminsdk-fbsvc-78abe31265.json` tetap dapat dirujuk langsung melalui env `FCM_SERVICE_ACCOUNT_PATH` (atau lokasi aman di luar git / gitignored) — tidak pernah masuk ke `app.json`, kode klien, atau APK.
- Buat `.env.online` (gitignored) berisi hanya nilai publik klien:
  - `EXPO_PUBLIC_SUPABASE_URL=https://vlgeahqemrwtgmqhesgo.supabase.co`
  - `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_bhBf3oVUOYu0IWuHrzOuoA_WklefChG`
  (Secret key Supabase, `SUPABASE_DB_URL`, dan `FCM_SERVICE_ACCOUNT_PATH` hanya disuplai saat menjalankan skrip admin/verifikasi di laptop dan tidak pernah memakai awalan `EXPO_PUBLIC_`.)

### 3.2 Pilar 2 — Integrasi Kondisional `google-services.json` & Gradle Google Services Plugin

**Temuan versi Gradle/AGP di proyek saat ini:**
- Gradle wrapper: **`9.4.1`** (`android/gradle/wrapper/gradle-wrapper.properties`)
- Android Gradle Plugin (AGP): **`9.2.1`** (`@react-native/gradle-plugin/gradle/libs.versions.toml`) dengan `android.builtInKotlin=false` dan `android.newDsl=false` (`android/gradle.properties`)
- `expo-notifications@~58.1.11` menarik `com.google.firebase:firebase-messaging:25.0.1`
- Versi bawaan `@expo/config-plugins` (`GoogleServices.js`) masih mengunci `com.google.gms:google-services:4.4.4` (dirilis sebelum AGP 9.x) dan akan **gagal/throw** saat `prebuild` bila `googleServicesFile` di `app.json` tidak ada di checkout bersih/CI.
- Versi rilis resmi terbaru di Google Maven (`dl.google.com/.../google-services/maven-metadata.xml`): **`com.google.gms:google-services:4.6.0`** (mendukung AGP 9.x).

**Desain kondisional di `scripts/with-android-release.cjs` (`app.json` tidak meng-hardcode `googleServicesFile`):**
1. **`app.json`:** Tidak menambahkan `"googleServicesFile"` statis agar checkout bersih / CI / unit test tetap 100% hijau tanpa berkas rahasia lokal; `scripts/with-android-release.cjs` sudah terdaftar di `expo.plugins`.
2. **Validasi & salin kondisional di `syncAndroidReleaseFiles(projectRoot)` dan Expo Config Plugin (`withProjectBuildGradle`, `withAppBuildGradle`, `withDangerousMod`):**
   - Periksa keberadaan `./google-services.json` di root proyek.
   - **Jika `./google-services.json` ADA:**
     - Validasi JSON secara struktural (tanpa mencetak isinya): wajib memiliki entri `client` dengan `android_client_info.package_name === "id.now.app"`, `project_info.project_id`, `project_info.project_number`, `mobilesdk_app_id`, dan `api_key[0].current_key`.
     - Salin idempoten ke `android/app/google-services.json` (hanya menulis ulang bila isi berbeda).
     - Sisipkan blok bermarker `// [now-google-services-classpath-start]` ... `// [now-google-services-classpath-end]` di dalam `buildscript.dependencies` pada `android/build.gradle`:
       ```groovy
       classpath('com.google.gms:google-services:4.6.0')
       ```
     - Sisipkan blok bermarker `// [now-google-services-apply-start]` ... `// [now-google-services-apply-end]` di bagian akhir `android/app/build.gradle`:
       ```groovy
       if (file('google-services.json').exists()) {
           apply plugin: 'com.google.gms.google-services'
       }
       ```
   - **Jika `./google-services.json` TIDAK ADA (checkout bersih / CI / tes lokal tanpa Firebase):**
     - Hapus berkas sisa `android/app/google-services.json` bila ada agar build tidak membawa konfigurasi lama secara diam-diam.
     - Hapus blok bermarker classpath di `android/build.gradle` dan blok apply di `android/app/build.gradle` sehingga Gradle tidak mengunduh/menjalankan plugin Google Services.
3. **Kompatibilitas penuh tetap terjaga:**
   - `expo-notifications@~58.1.11` & `firebase-messaging:25.0.1` otomatis membaca resource `google_app_id`, `gcm_defaultSenderId`, `google_api_key`, dan `project_id` yang dibangkitkan oleh plugin Google Services.
   - R8/ProGuard: `firebase-messaging` AAR membawa consumer ProGuard rules sendiri dan `proguard-rules.pro` sudah mempertahankan `expo.modules.**` & Health Connect; aturan `-keep` tambahan hanya ditambah bila uji runtime R8 nyata menunjukkan kelas yang terpotong.
   - `minSdkVersion=26`, `network_security_config.xml` (`cleartextTrafficPermitted="false"` untuk semua domain non-loopback; `vlgeahqemrwtgmqhesgo.supabase.co` & `fcm.googleapis.com` wajib HTTPS), signing release ketat (`-PnowReleaseStrict=true`), penghapusan `SYSTEM_ALERT_WINDOW`, dan workaround Win32 `MAX_PATH` Ninja tetap 100% utuh.

### 3.3 Pilar 3 — Dukungan Build APK Target Online (`scripts/build-android-apk.mjs`)

Perluas `scripts/build-android-apk.mjs` (tanpa dependensi baru, tetap kompatibel mundur 100% dengan `npm run android:apk` lokal):
1. **Opsi CLI baru:**
   - `--env-file=<path>` (default `.env`): membaca berkas env yang diminta **secara eksklusif** (tidak memuat `.env` default lebih dulu bila `--env-file` ditentukan) dan meneruskan `EXPO_PUBLIC_*` hasil parsing langsung ke `env` proses `gradlew.bat` agar bundler Expo tidak pernah diam-diam jatuh balik ke `.env` lokal.
   - Jika `--env-file` menunjuk ke berkas di dalam proyek (selain `.env.example`), jalankan `assertGitIgnored()` untuk memastikannya terabaikan git.
   - Penamaan output otomatis agar artefak lokal dan online tidak saling menimpa:
     - Target loopback (`127.0.0.1` / `localhost`): `dist/apk/now-release-<abi>.apk` (perilaku lama tetap utuh).
     - Target remote (`https://...`): `dist/apk/now-online-<abi>.apk`.
   - Flag opsional `--require-firebase`: menggagalkan build (fail-fast) bila `./google-services.json` tidak ada (sehingga build target online tidak mungkin keliru terkompilasi tanpa Firebase).
2. **Validasi ketat (fail-fast):**
   - Host non-loopback **wajib `https:`** (tolak `http:`).
   - Tolak `service_role`, `sb_secret`, dan JWT ber-role non-`anon` pada `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
   - Jika `./google-services.json` ada, pastikan `assertGitIgnored('./google-services.json')` lulus sebelum menyinkronkan ke `android/app/google-services.json`.
3. **Anti-cache JS bundle lintas target env:**
   - Sebelum `:app:assembleRelease`, bersihkan direktori keluaran bundle JS sementara (`android/app/build/generated/assets/createBundleReleaseJsAndAssets`) agar switching antara `.env` lokal dan `.env.online` selalu mem-bundle ulang `EXPO_PUBLIC_SUPABASE_URL` yang benar sambil mempertahankan cache C++/CMake tetap cepat.
4. **Verifikasi artefak APK diperluas (`verifyApk`):**
   - Seluruh cek lama tetap wajib: `apksigner verify` (sertifikat bukan debug), `aapt2 dump badging` (`id.now.app`, `minSdkVersion 26`, tidak `debuggable`, tanpa `SYSTEM_ALERT_WINDOW`), bytecode Hermes valid, dan `lib/<abi>/` lengkap.
   - **Verifikasi target URL di bundle Hermes (aman, tanpa mencetak kunci):** pastikan `assets/index.android.bundle` memuat hostname target (mis. `vlgeahqemrwtgmqhesgo.supabase.co` pada build online) dan untuk build online **tidak** memuat `http://127.0.0.1:54321`.
   - **Verifikasi konfigurasi Firebase tertanam (saat `google-services.json` aktif):** jalankan `aapt2 dump resources <apkPath>` (atau `aapt2 dump strings`) dan verifikasi secara **boolean** bahwa resource string `google_app_id` dan `gcm_defaultSenderId` benar-benar ada di APK (`firebase=true`) — **tanpa pernah mencetak nilainya ke stdout/stderr**.

### 3.4 Pilar 4 — Pengiriman FCM HTTP v1 Nyata ke Server Online (`scripts/push-dispatch.mjs`) & Dukungan `--env-file` pada `scripts/verify-realtime-private.mjs`

**Prinsip keamanan utama:**
- **0 dependensi npm baru** (tidak menambah `pg` atau paket pihak ketiga).
- **0 perubahan migrasi DB** — seluruh **12 fungsi `SECURITY DEFINER` callable oleh `authenticated`** (`safety_test.sql` §3 & `messages_test.sql` §11) tetap **100% utuh**, dan `private.preview_push_outbox` / `private.claim_push_outbox` / `private.complete_push_outbox` tetap hanya dapat dieksekusi role `postgres`.

**Perluasan `scripts/push-dispatch.mjs`:**
1. **Opsi CLI:** `--dry-run`, `--limit=1..100`, `--env-file=<path>` (default `.env`), `--allow-remote`.
2. **Guard URL & rahasia:**
   - Tanpa `--allow-remote`: tetap hanya mengizinkan `EXPO_PUBLIC_SUPABASE_URL` loopback (`127.0.0.1` / `localhost`) dan memakai `docker exec -i supabase_db_now psql ...` seperti sebelumnya.
   - Dengan `--allow-remote`:
     - `EXPO_PUBLIC_SUPABASE_URL` wajib non-loopback dan **`https:`**.
     - Wajib tersedia `SUPABASE_DB_URL` di environment (format `postgres://` atau `postgresql://` menuju host non-loopback — gunakan **Supavisor Session Pooler IPv4 gratis** `aws-0-<region>.pooler.supabase.com:5432`, **bukan** host direct IPv6).
     - Tolak `sslmode=disable`, `allow`, atau `prefer`; paksa **`PGSSLMODE=require`** (atau `verify-full` bila `PGSSLROOTCERT` disediakan).
     - Jika `FCM_SERVICE_ACCOUNT_PATH` berada di dalam repo, verifikasi `git check-ignore`.
     - **Zero secret leakage:** `SUPABASE_DB_URL` diurai menjadi `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, `PGSSLMODE` di memori lalu dikirim **hanya lewat environment variable**, **tidak pernah** ditaruh pada argumen CLI (`argv`) dan tidak pernah dicetak ke stdout/stderr.
3. **Eksekutor `psql` TLS untuk `--allow-remote` (100% gratis, jalan di Windows tanpa `psql` lokal):**
   - Prioritas 1: jika binary `psql` tersedia di `PATH`, panggil `psql -X -v ON_ERROR_STOP=1 -qAt ...` dengan `PG*` di `options.env`.
   - Prioritas 2 (Windows saat ini, `psql_available=False`, `docker_available=True`): jalankan `docker run --rm -i -e PGHOST -e PGPORT -e PGDATABASE -e PGUSER -e PGPASSWORD -e PGSSLMODE --entrypoint psql <local_supabase_postgres_image> -X -v ON_ERROR_STOP=1 -qAt ...`, dengan `<local_supabase_postgres_image>` dipilih dari image lokal yang sudah ada (`public.ecr.aws/supabase/postgres:17.12.0.006`) sehingga:
     - Tidak perlu mengunduh image atau memasang software baru,
     - Tidak memerlukan container Supabase lokal sedang menyala,
     - Flag `-e PGPASSWORD` (tanpa `=nilai`) membuat Docker mewarisi nilai dari `process.env` anak sehingga sandi tidak pernah terlihat di daftar proses/argv,
     - Seluruh kueri SQL memakai parameter aman `-v` seperti implementasi F7-1.
4. **Dukungan `--env-file=<path>` di `scripts/verify-realtime-private.mjs`:**
   - Tambahkan opsi `--env-file=<path>` (default `.env`, eksklusif tidak tercampur `.env` lokal) agar perintah `npm run verify:realtime-private -- --env-file=.env.online --allow-remote` dapat berjalan bersih tanpa mengubah `.env` lokal.

### 3.5 Pilar 5 — Rencana Verifikasi & Langkah Interaktif yang Memerlukan Izin/Tindakan Owner

#### A. Gerbang mutu laptop (Tahap 2 — setelah kontrak disetujui)
1. `git check-ignore` atas seluruh berkas sensitif (`google-services.json`, `*firebase-adminsdk*.json`, `.env.online`, `keystore.properties`, `*.keystore`, `*.apk`).
2. `npm run typecheck` — exit 0.
3. `npm run lint` — exit 0.
4. `npm test` — seluruh suite Jest/RNTL lulus (exit 0), termasuk tes unit baru untuk:
   - `with-android-release.cjs` (mode ada `google-services.json` → inject classpath `4.6.0` + apply plugin + salin file; mode tanpa `google-services.json` → bersih tanpa plugin dan checkout bersih tetap lolos; validasi `package_name` mismatch ditolak),
   - `build-android-apk.mjs` (parsing `--env-file`, penolakan `http:` non-lokal & `service_role`/`sb_secret`, penamaan `now-online-<abi>.apk` vs `now-release-<abi>.apk`, `--require-firebase`),
   - `push-dispatch.mjs` (`--allow-remote` tanpa `https:` atau tanpa `SUPABASE_DB_URL` ditolak, `sslmode=disable` ditolak, `--env-file`, zero secret di output/argv),
   - `verify-realtime-private.mjs` (`--env-file` + `--allow-remote`).
5. `npm run db:test` — seluruh 16 berkas pgTAP tetap lulus (exit 0), **12 fungsi `SECURITY DEFINER` tetap 100% utuh**.
6. Audit independen wajib: **`qa-tester`** (verifikasi seluruh kriteria terima kontrak) dan **`security-reviewer`** (audit baca-saja diff & berkas: `.gitignore`, `with-android-release.cjs`, `build-android-apk.mjs`, `push-dispatch.mjs`, `verify-realtime-private.mjs`).
7. Build APK online nyata: `npm run android:apk -- --env-file=.env.online --abi=arm64-v8a --require-firebase` → exit 0, output `dist/apk/now-online-arm64-v8a.apk`, verifikasi `apksigner`, `aapt2` (`debuggable=false`, `minSdk=26`, tanpa `SYSTEM_ALERT_WINDOW`), Hermes bundle memuat host online (tanpa `127.0.0.1`), dan `firebase=true` (`google_app_id` & `gcm_defaultSenderId` tertanam tanpa mencetak nilainya).

#### B. Langkah interaktif yang memerlukan tindakan / otorisasi eksplisit owner (Tahap 3)
1. **Pengaturan Dashboard Supabase Free (`vlgeahqemrwtgmqhesgo`):**
   - **Authentication → Sign In / Providers → Email:** matikan **Confirm email = OFF** (wajib agar daftar akun di aplikasi langsung mendapat sesi), dan disarankan set panjang password minimum ke **8**.
   - **Realtime → Settings:** pastikan tombol **Allow public access** dalam posisi **OFF** (mati → hanya kanal privat yang diizinkan).
2. **Autentikasi CLI & dorong 34 migrasi ke Supabase Cloud Free (wajib izin owner):**
   - Owner menjalankan `npx supabase login` di terminal sendiri (CLI menolak login otomatis oleh agen).
   - Setelah owner login dan menyetujui, jalankan `npx supabase link --project-ref vlgeahqemrwtgmqhesgo` dan `npx supabase db push` (memerlukan database password proyek dari owner — tidak disimpan di git dan tidak dicetak).
3. **Verifikasi server online secara nyata:**
   - Jalankan `npm run verify:realtime-private -- --env-file=.env.online --allow-remote` (membutuhkan `SUPABASE_SECRET_KEY` proyek online sementara di env sesi, tidak ditulis ke git/log) → wajib `PASS public_rejected=true ... recipient_received=true payload_clean=true non_recipient_silent=true cleanup=PASS`.
   - Verifikasi `anon` tidak bisa membaca tabel `public.*` selain `is_username_available`.
4. **Uji nyata APK online + FCM HTTP v1 di HP asli owner (oleh koordinator/owner):**
   - Pasang `dist/apk/now-online-arm64-v8a.apk` di HP asli owner **tanpa `adb reverse`** (lewat internet/Wi-Fi langsung).
   - Login / buat akun uji di server online → buka Pengaturan → tekan **"Izinkan notifikasi"** → verifikasi status berubah menjadi **"Pemberitahuan HP aktif di perangkat ini."** (bukti `google-services.json` + FCM token benar-benar terdaftar di `public.push_tokens` online!).
   - Picu interaksi nyata (mis. follow/like/reply dari akun uji kedua) → jalankan `npm run push:dispatch -- --env-file=.env.online --allow-remote` (memakai `SUPABASE_DB_URL` Supavisor Session Pooler IPv4 + `FCM_SERVICE_ACCOUNT_PATH` ke berkas Service Account di laptop owner) → verifikasi notifikasi **FCM nyata masuk ke panel notifikasi HP asli owner** dan ketuk notifikasi membuka rute tujuan yang benar via deep-link aman.
   - Bersihkan seluruh akun/data uji sementara di server online setelah uji lolos.
5. **Pengingat cadangan keystore permanen:**
   - Keystore release lokal (`android/app/now-local-release.keystore` + `android/keystore.properties`, keduanya di-gitignore) harus dicadangkan owner di penyimpanan aman pribadinya (di luar git) jika APK akan diperbarui berkala di HP tanpa perlu uninstall.

---

## 4. Keputusan yang Diminta Sebelum Masuk Tahap 2

1. **Persetujuan kontrak `docs/contracts/F8-online-firebase.md`:**
   - Apakah rancangan 5 pilar di atas (`.gitignore` berlapis, plugin kondisional `com.google.gms:google-services:4.6.0` di `with-android-release.cjs` tanpa hardcode `googleServicesFile` di `app.json`, `--env-file` & output terpisah `now-online-<abi>.apk` + verifikasi boolean Firebase di `build-android-apk.mjs`, serta `--allow-remote` berbasis `psql` TLS via image Docker Supabase Postgres lokal / `PG*` env vars tanpa dependensi npm baru dan tanpa menyentuh 12 `SECURITY DEFINER` di `push-dispatch.mjs`) disetujui untuk Tahap 2?
2. **Konfirmasi/tindakan owner untuk Tahap 3 (setelah Tahap 2 hijau):**
   - Mematikan **Confirm email = OFF** (dan panjang password minimum 8) di Dashboard Auth proyek Supabase `vlgeahqemrwtgmqhesgo`, serta memastikan toggle Realtime **Allow public access = OFF**.
   - Menjalankan `npx supabase login` di terminal owner dan memberi izin + kredensial sesi (DB password, Secret key sementara untuk `verify:realtime-private`, serta URL Supavisor Session Pooler IPv4) untuk `supabase link` + `db push` + uji FCM nyata.
