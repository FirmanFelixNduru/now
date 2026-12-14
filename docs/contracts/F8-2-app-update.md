# Kontrak Fitur F8-2: Pembaruan Aplikasi Mandiri (`now`)

**ID:** `F8-2-APP-UPDATE`  
**Status:** Disetujui owner & koordinator — Opsi B: GitHub Actions di `FirmanFelixNduru/now` (`PUBLIC`), Tahap 2 implementasi  
**Prinsip biaya:** 100% gratis (Rp 0) — tanpa Play Store, tanpa Expo EAS Update berbayar, tanpa server tambahan.

---

## 1. Hasil Riset Mekanisme Update Tazer (`C:\KULIAH\Project-B`)

Berdasarkan pembacaan langsung (read-only) terhadap repositori Tazer:

1. **Sumber rilis (`ReleaseUpdates.kt`):**
   - Memanggil endpoint publik GitHub Releases API:  
     `GET https://api.github.com/repos/FirmanFelixNduru/Tazer/releases/latest`  
     dengan header `Accept: application/vnd.github+json` dan `User-Agent: Tazer-Android`.
   - Tidak menggunakan Expo Updates/OTA, tidak ada GitHub Actions workflow (`.github` tidak ada), dan tidak menyimpan GitHub PAT/token di dalam APK.
2. **Validasi rilis & keamanan (`ReleaseUpdates.kt`, `ReleaseUpdatesTest.kt`):**
   - `tag_name` wajib berawalan `v` diikuti SemVer valid (dengan perbandingan numerik bebas integer overflow, mendukung pre-release).
   - Mengabaikan rilis dengan `draft: true` atau `prerelease: true`, dan mengembalikan `null` jika `latest <= BuildConfig.VERSION_NAME`.
   - Memilih asset dengan `state == "uploaded"`, nama cocok `[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.apk`, dan `browser_download_url` harus persis `https://github.com/<owner>/<repo>/releases/download/<tag>/<name>` (menolak host asing, path traversal, atau query string tambahan).
   - Mengambil `body` (catatan rilis, maksimal 2000 karakter), `size` (> 0), dan `digest` (`sha256:[a-fA-F0-9]{64}`).
3. **UI Pengaturan (`ReleaseUpdateSetting.kt`, `ReleaseNotes.kt`):**
   - Bagian **Pembaruan aplikasi** di Pengaturan menampilkan versi terpasang (`BuildConfig.VERSION_NAME`) dan tombol **Cek Update** (on-demand).
   - Menangani status HTTP secara jujur: `404` (rilis publik belum tersedia), `403`/`429` (batas permintaan GitHub tercapai), dan error jaringan/parsing.
   - Jika ada versi lebih baru: menampilkan nomor versi, catatan rilis terformat (heading, bullet, bold), ukuran APK, hash SHA-256, dan tombol **Unduh Update**.
4. **Mekanisme instalasi & signing (`ReleaseUpdateSetting.kt`, `AndroidManifest.xml`, `docs/WAVE4_RELEASE_CHECKLIST.md`):**
   - **Tidak** mengunduh APK di dalam aplikasi dan **tidak** meminta izin `REQUEST_INSTALL_PACKAGES` (`FileProvider` di Tazer hanya dipakai untuk fitur kamera scan tugas).
   - Tombol **Unduh Update** membuka browser perangkat (`Intent.ACTION_VIEW` + `CATEGORY_BROWSABLE`). Pengguna mengunduh APK lewat browser lalu memasangnya lewat installer Android.
   - Karena APK rilis ditandatangani dengan keystore yang sama (`apksigner verify --verbose`), Android menimpa aplikasi terpasang tanpa uninstall sehingga data lokal dan sesi login tetap aman.

---

## 2. Perbandingan & Rancangan untuk `now` (`C:\KULIAH\Projek-Sanata`)

| Aspek | Tazer (`Project-B`) | Rancangan `now` (`Projek-Sanata`) |
|---|---|---|
| Stack klien | Kotlin + Jetpack Compose | React Native / Expo bare-prebuild (`id.now.app`) |
| Versi aplikasi | `BuildConfig.VERSION_NAME` | `Constants.expoConfig?.version` (`app.json` → `expo.version`) + `android.versionCode` |
| Dependensi tambahan | 0 | **0 dependensi npm baru** (`expo-constants`, `expo-linking` sudah terpasang) |
| Migrasi DB | 0 | **0 migrasi DB** |
| Izin Android tambahan | 0 (`ACTION_VIEW` ke browser) | **0 izin baru** (tetap tanpa `REQUEST_INSTALL_PACKAGES` & tanpa `SYSTEM_ALERT_WINDOW`) |
| Sumber rilis | GitHub Releases API publik | GitHub Releases API publik (`https://api.github.com/repos/<OWNER>/<REPO>/releases/latest`) |
| Pemilihan asset APK | `.apk` pertama yang valid | Prioritas ABI/nama APK `now-online-arm64-v8a.apk` / `now-online-universal.apk` (fallback ke `.apk` valid pertama) |
| Signing upgrade | Keystore rilis tunggal | `android/app/now-local-release.keystore` (PKCS12 gitignored) — **wajib keystore yang sama** untuk menimpa instalasi |
| Tampilan | Material 3 | Monokrom `docs/DESIGN.md` (`Card`, `Button`, `colors`, `typography`) di `app/(app)/settings.tsx` |

### Alasan Memilih Pola Tazer (`ACTION_VIEW` / `Linking.openURL`) untuk `now`
1. **Keamanan & izin minimal:** Tidak memerlukan izin sensitif `REQUEST_INSTALL_PACKAGES` yang sering ditolak Google Play Protect / sistem OEM (seperti OPPO/ColorOS) dan menambah permukaan serangan `FileProvider`.
2. **Keandalan unduhan:** Browser sistem (Chrome) menangani unduhan file ~35 MiB di background, resume koneksi, dan prompt instalasi Android secara native.
3. **Nol biaya & nol rahasia di APK:** Tidak ada token GitHub (`ghp_`/`gho_`) di dalam bundle JS/APK.

---

## 3. Arsitektur Teknis `now`

### 3.1. Konfigurasi Repositori & Versi (`app.json`, `scripts/with-android-release.cjs`, `scripts/build-android-apk.mjs`)
- Tambahkan `expo.android.versionCode` di `app.json` (mulai `1`, dinaikkan `+1` setiap rilis baru bersama `expo.version` SemVer `X.Y.Z`).
- Pastikan `scripts/with-android-release.cjs` atau proses prebuild menyinkronkan `versionCode` dan `versionName` ke `android/app/build.gradle` sehingga APK yang dibangun membawa versi yang cocok dengan tag GitHub Release `vX.Y.Z`.
- Konfigurasi target repo rilis GitHub diletakkan terpusat sebagai konstanta/env publik non-rahasia (misal `EXPO_PUBLIC_APP_UPDATE_REPO` atau konstanta resmi repo di `src/features/appUpdate/config.ts`) dengan validasi ketat format `owner/repo` (`^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`).

### 3.2. Logika Domain & Klien (`src/features/appUpdate/`)
1. `src/features/appUpdate/semver.ts`:
   - Parser & pembanding SemVer murni TypeScript (porting langsung logika aman dari `ReleaseUpdates.kt`: perbandingan digit berbasis panjang string + leksikografis agar bebas integer overflow, mendukung pre-release).
2. `src/features/appUpdate/releaseNotes.ts`:
   - Parser Markdown subset aman (heading `#`, bullet `-`/`*`/`+`, bold `**...**`, paragraf, strip backtick) tanpa HTML/WebView agar bebas XSS/injeksi.
3. `src/features/appUpdate/githubReleases.ts`:
   - `checkLatestRelease(installedVersion, repoSlug, options?)`:
     - Memanggil `https://api.github.com/repos/${repoSlug}/releases/latest` dengan `fetch` berbatas timeout (`10_000 ms` via `AbortController`), header `Accept: application/vnd.github+json` dan `X-GitHub-Api-Version: 2022-11-28`.
     - Menolak non-HTTPS, redirect berbahaya, atau `repoSlug` tidak valid.
     - Memetakan status HTTP ke hasil terstruktur:
       - `200`: validasi JSON (`draft === false`, `prerelease === false`, `tag_name` diawali `v` + SemVer valid). Jika `latest <= installedVersion`, kembalikan status `up_to_date`.
       - `404`: `not_published` ("Rilis publik belum tersedia.").
       - `403` / `429`: `rate_limited` ("Batas permintaan GitHub tercapai. Coba lagi nanti.").
       - Lainnya / timeout / network error: `error` ("Pembaruan belum bisa diperiksa. Periksa koneksi dan coba lagi.").
     - Validasi asset APK:
       - `state === 'uploaded'`
       - `name` cocok `^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.apk$`
       - `browser_download_url === https://github.com/${repoSlug}/releases/download/${tag}/${name}` (persis, tanpa query string)
       - Prioritas pemilihan asset:
         1. Nama mengandung `arm64-v8a` (kecocokan utama HP Android modern seperti OPPO CPH2375),
         2. Atau `universal`,
         3. Atau `.apk` valid pertama yang bukan khusus `x86_64` (kecuali tidak ada pilihan lain).
       - Ekstrak `size` (bytes > 0), `digest` (`sha256:<64 hex>`), dan `body` (dipotong max `2000` karakter).
   - `openReleaseDownload(downloadUrl)`:
     - Validasi ulang URL diawali `https://github.com/${repoSlug}/releases/download/` sebelum memanggil `Linking.openURL(downloadUrl)`.

### 3.3. Tampilan Pengaturan (`app/(app)/settings.tsx` & `src/features/appUpdate/AppUpdateSection.tsx`)
Mengikuti `docs/DESIGN.md` (monokrom murni: `colors.bg`, `colors.surface`, `colors.text`, `colors.muted`, `colors.border`):
- Diletakkan di `app/(app)/settings.tsx` (bagian **Pembaruan aplikasi**, dipisahkan `divider` rapi).
- Menampilkan:
  - Judul section (`accessibilityRole="header"`): `Pembaruan aplikasi`
  - Teks versi terpasang: `Versi terpasang ${installedVersion}`
  - Tombol `Cek pembaruan` (`Button` `variant="secondary"` atau `primary` sesuai hierarki Settings, disabled + loading indicator saat memeriksa).
  - Status `accessibilityLiveRegion="polite"` saat sudah terbaru / gagal / limit GitHub.
  - Saat versi baru tersedia (`Card` `tone="surface"`):
    - Judul: `Versi ${version} tersedia`
    - Catatan rilis ter-render via komponen monokrom (tanpa Markdown mentah).
    - Metadata: `Ukuran APK ...` dan `SHA-256 ...` (disingkat/monospaced rapi dengan aksesibilitas jelas).
    - Tombol `Unduh pembaruan` (`Button` `variant="primary"`) yang membuka `downloadUrl` di browser sistem; jika gagal membuka browser, tampilkan pesan error ramah.

### 3.4. Alur Rilis: Opsi B (Dipilih Owner — GitHub Actions di `FirmanFelixNduru/now`)
- **Repositori resmi:** `https://github.com/FirmanFelixNduru/now` (**PUBLIC** — 100% gratis untuk GitHub Actions & GitHub Releases).
- **Opsi B (Dipilih Owner — GitHub Actions Workflow `.github/workflows/release-apk.yml`):**
  - Dipicu oleh `push` tag `v*.*.*` (divalidasi ketat `^v[0-9]+\.[0-9]+\.[0-9]+$` dan harus cocok dengan `app.json` `expo.version`) atau `workflow_dispatch` (input `tag` tervalidasi ketat).
  - Menggunakan 7 GitHub Actions Secrets yang sudah terpasang di `FirmanFelixNduru/now`: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `GOOGLE_SERVICES_JSON_BASE64`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
  - Menjalankan validasi tag/versi & secret, `npm ci`, `typecheck`, `lint`, `npm test`, `npx expo prebuild --platform android --clean`, build APK `arm64-v8a` (`scripts/build-android-apk.mjs`), verifikasi `apksigner` & `aapt2` (tanpa `SYSTEM_ALERT_WINDOW` maupun `REQUEST_INSTALL_PACKAGES`), lalu membuat GitHub Release dengan `now-online-arm64-v8a.apk` dan `SHA256SUMS.txt` serta membersihkan seluruh berkas sementara di `if: always()`.
- *(Catatan: Opsi A skrip rilis lokal tidak dipakai karena owner memilih Opsi B dengan 7 secrets sudah terpasang di GitHub.)*

---

## 4. Keamanan & Privasi

1. **Zero secrets in APK:** Tidak ada GitHub PAT, tidak ada keystore, tidak ada kunci privat di kode klien.
2. **Strict URL & Asset Pinning:** Klien hanya menerima URL unduhan persis `https://github.com/<owner>/<repo>/releases/download/<tag>/<name>` dengan `state === 'uploaded'`. Redirect ke domain luar atau query string tambahan ditolak.
3. **Anti-Downgrade & Integrity:** Hanya menawarkan versi dengan SemVer strictly greater (`latest > installedVersion`) dan menampilkan SHA-256 digest dari GitHub Release agar dapat diverifikasi.
4. **Keystore Continuity:** Dokumentasikan dengan jelas bahwa seluruh rilis pembaruan **wajib** memakai `android/app/now-local-release.keystore` yang sama; jika keystore berganti, Android menolak pembaruan (`INSTALL_FAILED_UPDATE_INCOMPATIBLE`).
5. **Privasi:** Request ke GitHub Releases API tidak mengirim ID pengguna, token Supabase, email, atau data perangkat pribadi (hanya header standar `Accept` dan `X-GitHub-Api-Version`).

---

## 5. Rencana Verifikasi & Audit (Tahap 2–3)

1. **Unit & Component Tests (`__tests__/features/appUpdate/`):**
   - `SemVer` parsing & perbandingan (overflow angka besar, pre-release, invalid tag, downgrade rejection).
   - `parseReleaseUpdate` (menolak draft, prerelease, asset belum `uploaded`, URL asing/query string, memprioritaskan `arm64-v8a`, membaca `digest` SHA-256 & `size`).
   - `ReleaseNotes` parser (heading, bullet, bold, strip backtick).
   - `AppUpdateSection` RNTL test (state loading, up-to-date, 404, 403/429, network error, update tersedia + klik `Unduh pembaruan` memanggil `Linking.openURL`).
2. **Gerbang Mutu Wajib:**
   - `npm run typecheck`, `npm run lint`, `npm test` (exit 0).
3. **Audit Independen:**
   - `qa-tester`: verifikasi semua kriteria terima kontrak.
   - `impeccable` (varian native): audit tampilan monokrom `AppUpdateSection` di `app/(app)/settings.tsx`.
   - `security-reviewer`: audit URL pinning, input parsing, dan ketiadaan rahasia di klien/skrip rilis.
4. **Uji Perangkat (Tahap 3 setelah rilis pertama dipublikasikan):**
   - Uji di HP asli / emulator: versi `1.0.0` mendeteksi rilis uji (atau mock/rilis nyata `v1.0.1`), membuka URL unduhan APK, mengunduh, dan memasang APK baru menimpa APK lama dengan sesi login tetap utuh.
