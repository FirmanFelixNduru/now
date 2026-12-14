# Serah terima tugas antar tim (Claude, GPT, Gemini)

Berkas ini satu-satunya sumber aturan serah terima dan daftar tugas berjalan. Alur fitur dan aturan produk tetap di `CLAUDE.md`.

## Aturan

1. Daftar hanya berisi tugas yang **belum selesai**. Tiap tugas punya tepat **satu pemegang** (Claude, GPT, atau Gemini) dan satu **tim asal**.
2. Hanya pemegang yang mengerjakan dan melaporkan tugas itu, ke botnya sendiri: `Now - Assistant Claude`, `Now - Assistant GPT`, atau `Now - Assistant Gemini`. Tim lain tidak mengerjakan dan tidak melaporkannya.
3. Tugas selesai dilaporkan **sekali**, lalu dihapus dari daftar dan tidak pernah ditugaskan ulang. Selesai berarti memenuhi alur `CLAUDE.md`, termasuk uji yang diwajibkan.
4. Hanya **satu orkestrator menulis** di repo pada satu waktu. Cek baris "Penulis aktif" sebelum menulis apa pun.
5. Limit bisa datang mendadak: pemegang memperbarui "Catatan" tugasnya (satu-dua baris) setiap selesai satu langkah.
6. Tim yang bukan pemegang hanya boleh mengubah berkas ini saat serah terima atau pengembalian.

## Claude/GPT → Gemini (saat limit)

Mulai ketika sisa kuota sekitar **10%**. Berhenti menulis paling lambat di sisa **5%**, lanjut setelah reset.

Cek kuota: `orca account list --json` → `result.rateLimits.claude` atau `.codex` (`session` dan `weekly`: `usedPercent`, `resetsAt`). Cadangan: `/usage` (Claude) atau `/status` (Codex). Jika tidak terbaca, tanya bot atau owner.

1. Selesaikan atau amankan langkah kecil yang sedang jalan. Jangan mulai langkah baru.
2. Isi template "Serah ke Gemini" di bawah tugasnya.
3. Ubah pemegang menjadi **Gemini** (tim asal tetap), catat waktu reset, ubah "Penulis aktif".
4. Kirim ke bot Gemini (isi dari file di scratchpad):
   `orca orchestration send --to "bot:Now - Assistant Gemini" --type handoff --subject "<ID> serah ke Gemini" --body-file <file>`
5. Pasang pengingat sekali jalan supaya tim asal bangun dan mengambil kembali:
   `orca automations create --name "<ID> ambil kembali" --bot "Now - Assistant <Claude|GPT>" --once --by <waktu reset, YYYY-MM-DDTHH:MM:SS+07:00> --prompt "Limit sudah reset. Baca docs/HANDOFF.md, lalu minta Now - Assistant Gemini mengembalikan <ID>."`
   Waktu reset diambil dari jendela kuota yang memicu (5 jam atau mingguan).
6. Berhenti.

Tim Gemini mengerjakannya dengan model, effort, dan gerbang mutu di `GEMINI.md`.

## Gemini → tim asal (saat limit tim asal reset)

1. Tuntaskan langkah kecil yang sedang jalan, lalu berhenti.
2. Isi template "Kembali dari Gemini". **Hanya** yang sudah dikerjakan, tugas tersisa, dan informasi yang mungkin diperlukan. **Tanpa panduan penyelesaian.**
3. Ubah pemegang kembali ke tim tujuan dan "Penulis aktif". Kembalikan hanya yang belum selesai (sesuai aturan sementara di bawah bila masih berlaku). Tugas yang sudah selesai cukup dilaporkan sekali lalu dihapus.
4. Lapor ke `bot:Now - Assistant Gemini`, yang menyerahkan ke bot tim tujuan.

Jika tim tujuan belum reset walau tim lain sudah, pekerjaan **tetap di Gemini**.

### Lanjut progres roadmap saat menunggu reset (aturan owner)
- Selama limit tim asal belum reset, tim Gemini tidak hanya menuntaskan tugas yang tersisa, melainkan juga **melanjutkan langkah roadmap berikutnya** yang **100% gratis** (sesuai aturan prototipe gratis penuh di `docs/PRD.md` dan `docs/ROADMAP.md`) serta tidak membutuhkan akun, login, biaya, atau keputusan owner.
- Bagian pekerjaan yang membutuhkan jawaban, akun, login, atau keputusan owner jangan menghentikan seluruh pengerjaan: sisakan bagian itu sebagai daftar **`Needs you`** (bahasa Indonesia sehari-hari), lalu lanjutkan bagian lain yang aman dan gratis.
- **Aturan sementara pengembalian (berlaku sampai 17 Des 2026 pukul 01.00 WIB / `2026-12-17T01:00:00+07:00`):** sampai limit mingguan tim Claude reset pada **17 Des 2026 pukul 01.00 WIB**, tim Gemini cukup menyerahkan kembali progres pengerjaan **hanya ke tim GPT** (`Now - Assistant GPT`) saat limit tim GPT reset. Setelah limit mingguan Claude reset, pengembalian normal per tim asal berlaku kembali.

### Fallback Android emulator & mode tidur owner (aturan owner)
- Pengujian utama tetap di HP Android owner lewat USB debugging/`scrcpy`. Aturan privasi HP pribadi owner tetap berlaku penuh: di HP owner hanya aplikasi yang diuji yang boleh dibuka.
- Jika HP owner tidak terhubung/dicopot, atau owner melapor sedang memakai HP atau sedang tidur, pengujian otomatis beralih ke Android emulator **`AVD Medium_Phone_API_37.0`** yang sudah tersedia di laptop. Jangan memasang software, SDK, atau AVD baru.
- Saat owner tidur atau belum bisa menjawab: tetap lanjutkan pekerjaan gratis yang tidak bergantung pada owner, kumpulkan semua bagian yang tertahan (akun/biaya/login/keputusan owner) ke item **`Needs you`** dengan bahasa sehari-hari, lalu laporkan seluruh daftar `Needs you` saat owner bangun agar pengerjaan bisa dilanjutkan setelah ada jawaban.

### Batas kuota Gemini, serah terima aktif, dan penjaga tiap jam
- **Ambang & cara cek kuota Gemini:** Gemini mulai menyerahkan ketika kuota menyentuh **90% terpakai** (sisa 10%) dan berhenti menulis paling lambat di **95% terpakai** (sisa 5%), berlaku untuk jendela **sesi 5 jam maupun mingguan**. Cek kuota menggunakan `orca account list --json` → `result.rateLimits.antigravity` (`session.usedPercent`, `weekly.usedPercent`, `resetsAt`) — tidak lagi mengandalkan `agy usage` sebagai cara utama karena `agy` tidak mencantumkan perintah `usage` di daftar perintah resminya.
- **Disiplin cek kuota & catatan kemajuan:** Periksa kuota di antara tiap langkah besar, dan perbarui kemajuan tiap langkah di bagian **Catatan** pada berkas ini.
- **Serah terima aktif saat Gemini menyentuh 90%/95%:** Gemini **tidak sekadar menunggu**:
  1. Tulis laporan format **"Kembali dari Gemini"** (tanpa panduan penyelesaian).
  2. Ubah pemegang ke **GPT** (`Penulis aktif: GPT`) dan serahkan lewat `bot:Now - Assistant Gemini` → handoff ke `bot:Now - Assistant GPT`.
  3. Jika GPT juga sedang limit (`result.rateLimits.codex` `>= 90%` di sesi atau mingguan): ubah status tugas menjadi **`menunggu`** dan pasang satu automation `--once` pada bot `Now - Assistant GPT` di waktu reset GPT (`resetsAt`).
- **Automation penjaga tiap jam:** Automation penjaga tiap jam milik bot `Now - Assistant Gemini` (`Penjaga: pengerjaan now tetap berjalan`, ID `11c1d9a6-1147-4454-b14b-52e5e4e80f0c`, berjalan tiap jam di menit `:00`) sudah dipasang agar pengerjaan selalu tetap berjalan saat owner tidur.

## Yang tidak boleh dilakukan Gemini

Push, deploy, rilis, reset atau hapus data, menambah layanan berbayar, login atau memasukkan rahasia, memasang software/hook, serta mengubah `Concept.md`, `docs/PRD.md`, atau `docs/DESIGN.md` tanpa izin owner. Semua hal tersebut (dan bagian roadmap yang butuh akun/biaya/keputusan owner) ditanyakan ke owner dengan bahasa sehari-hari atau dicatat sebagai `Needs you` saat owner tidur. Untuk lanjutan roadmap selama menunggu limit reset, Gemini hanya boleh mengerjakan langkah berikutnya yang 100% gratis dan tidak memerlukan owner (tetap mengikuti alur kontrak & gerbang mutu).

## Daftar tugas berjalan (diperbarui 14 Des 2026)

**Penulis aktif:** -

| ID | Pemegang | Tim asal | Status | Reset tim asal |
|---|---|---|---|---|
| (tidak ada) | - | - | - | - |

- F7–F8 jalur prototipe gratis (lihat `docs/ROADMAP.md`): **F7-1** dan **F8-1** selesai penuh `[x]` (server Supabase Cloud Free `vlgeahqemrwtgmqhesgo` aktif + 34 migrasi + `OK_REALTIME`, APK online `now-online-arm64-v8a.apk` & FCM HTTP v1 nyata lulus di HP asli OPPO CPH2375 tanpa `adb reverse`/Metro). **F7-2** tetap `[ ]` menunggu pemasangan aplikasi Health Connect di HP Android 13 owner untuk uji `ExerciseSession` nyata (`Needs you`).

### Catatan
- **F8-ONLINE-FIREBASE selesai (14 Des 2026, Gemini — asal GPT item 73 / item 69):** Integrasi penuh server Supabase Cloud Free (`vlgeahqemrwtgmqhesgo`, 34 migrasi, `anon` ditolak pada 22 tabel) dan Firebase Spark gratis lulus seluruh gerbang mutu & uji HP asli:
  - Perbaikan fallback fail-closed `42501` pada `scripts/verify-realtime-private.mjs` (`verifyRemainingProfiles` → `anonClient.rpc('is_username_available')` saat `service_role` Cloud tidak punya `SELECT` pada `public.profiles`) + unit test di `__tests__/scripts/onlineCliGuards.test.ts`: lulus `npm run typecheck` (exit 0), `npm run lint` (exit 0), `npm test` (74/74 suite / 1.456 tes, exit 0), serta audit delta independen (`security-reviewer` AMAN 0 Tinggi/0 Sedang/1 Rendah opsional; `qa-tester` LULUS 0 P0/0 P1/1 P2 opsional).
  - Verifikasi Realtime privat Cloud: `OK_REALTIME` (`passed=true`, 7/7 cek keamanan privat `true`, `cleanup="PASS"`, `exit=0`).
  - Uji E2E HP asli (`OPPO CPH2375`, `f27c063e`) memakai `dist/apk/now-online-arm64-v8a.apk` (SHA-256 `589fe76386c7fff864c1c792e53f5843542cfb09bbc82c4a3a32715252994182`) tanpa `adb reverse` & tanpa Metro: `OK_BIND`, registrasi token FCM asli (`"Pemberitahuan HP aktif di perangkat ini."`), `OK_PREVIEW`, `OK_SENT`, penerimaan FCM nyata (`pkg=id.now.app`, channel `now_activity`, payload bersih tanpa PII), ketukan notifikasi membuka profil pengirim via deep-link aman, `0` crash, hapus akun A di aplikasi & B via `delete_my_account`, layar aplikasi kembali ke Login, `OK_CLEANUP`, dan terminal resident ditutup bersih (`quit`).
  - `docs/ROADMAP.md` diperbarui (`[x]` F7-1 & F8-1; F7-2 tetap `[ ]` menunggu Health Connect di HP Android 13 owner; TestFlight/Play Store tetap ditunda sesuai prototipe gratis; dispatcher on-demand sesuai F7-1; cadangan keystore di luar git oleh owner). Dihapus dari daftar tugas berjalan; `Penulis aktif` disetel `-`.
- **F8-ONLINE-FIREBASE item73, GPT (14 Des 2026):** QA dan security Putaran 2 serta perbaikan delta selesai. Typecheck, lint, Jest 74 suite/1.455 tes, dan pgTAP 16 berkas/1.805 tes lulus. APK release online arm64 terverifikasi dengan Hermes dan Firebase. Seluruh 34 migrasi diterapkan ke `vlgeahqemrwtgmqhesgo`, dry-run sesudahnya menunjukkan nol migrasi tertunda, dan akses anon ditolak pada 22 tabel. Item menunggu kunci admin sesi untuk uji Realtime privat, lalu uji HP/FCM dan cleanup terverifikasi oleh koordinator.
- ### F8-ONLINE-FIREBASE kembali ke GPT (14 Des 2026 15.14 WIB — kuota sesi Gemini 96%, mingguan 69%; Codex sesi 100% reset `2026-12-14T15:27:05+07:00`)
  - **Sudah dikerjakan (+bukti):**
    - Tahap 1 selesai dan disetujui koordinator: inspeksi read-only 4 poin (berkas Firebase di `C:\Users\HP\Downloads\firebase` valid struktural tanpa cetak rahasia; Supabase Free HTTPS `/auth/v1/health` HTTP 200; audit 34 migrasi & `supabase/config.jsonc`), kontrak disetujui di `docs/contracts/F8-online-firebase.md`.
    - Tahap 2 implementasi Pilar 1–4 + perbaikan temuan Audit Putaran 1 selesai: `.gitignore` berlapis (`git check-ignore` lulus 9/9 pola), `scripts/env-file.mjs`, `scripts/with-android-release.cjs` (kondisional `com.google.gms:google-services:4.6.0` + penolakan `service_account`/`private_key`), `scripts/build-android-apk.mjs` (`--env-file` eksklusif + `EXPO_NO_DOTENV=1` + strip secret server dari env anak + `--require-firebase` + output `dist/apk/now-online-<abi>.apk` + perbaikan regex `aapt2 dump resources` + verifikasi bundle Hermes), `scripts/push-dispatch.mjs` (`--allow-remote` + penolakan loopback + TLS `PGSSLMODE=require` via `psql`/Docker image lokal dengan `--pull=never` & pembersihan residual `PG*` + zero credential di `argv`), `scripts/verify-realtime-private.mjs` (`--env-file`, tanpa `shell: true`), serta unit test `__tests__/scripts/withAndroidRelease.test.ts` & `__tests__/scripts/onlineCliGuards.test.ts`.
    - Bukti verifikasi pasca perbaikan Putaran 1: `npm run typecheck` (exit 0), `npm run lint` (exit 0), `npx jest __tests__/scripts/ --watchAll=false` (2/2 suite, 15/15 tes, exit 0). Sebelum perbaikan Putaran 1: `npm test` penuh (74/74 suite, 1.451 tes, exit 0), `npm run db:test` (16/16 berkas, 1.805 tes, 12 `SECURITY DEFINER` utuh, exit 0), audit Putaran 1 `qa-tester` (1 P0, 2 P1, 3 P2 — semua sudah diperbaiki) dan `security-reviewer` (0 Tinggi, 1 Sedang, 2 Rendah + 4 hardening — semua sudah diperbaiki).
    - **0 migrasi DB baru**, **0 dependensi npm baru**, 0 berkas rahasia/Firebase/`.env.online`/APK terlacak di git, dan 3 berkas uncommitted GPT (`.codex/README.md`, `AGENTS.md`, `CLAUDE.md`) tidak disentuh.
  - **Tugas tersisa:**
    - Re-run `npm test` penuh pasca perbaikan Putaran 1 + audit independen Putaran 2 (`qa-tester` & `security-reviewer`).
    - Penyalinan lokal gitignored `C:\Users\HP\Downloads\firebase\google-services.json` → `./google-services.json`, pembuatan `.env.online` (gitignored, hanya URL & publishable key publik), dan build + verifikasi `dist/apk/now-online-arm64-v8a.apk` (`npm run android:apk -- --env-file=.env.online --abi=arm64-v8a --require-firebase`).
    - Tahap 3 (sudah diizinkan owner di `item 69`): `npx supabase db push` ke proyek `vlgeahqemrwtgmqhesgo`, verifikasi `npm run verify:realtime-private -- --env-file=.env.online --allow-remote` + cek `anon`, pemasangan & uji nyata `dist/apk/now-online-arm64-v8a.apk` + pengiriman FCM HTTP v1 nyata (`npm run push:dispatch -- --env-file=.env.online --allow-remote`) di HP asli owner (`f27c063e`), lalu pembersihan akun uji & pengingat cadangan keystore permanen.
  - **Info untuk melanjutkan:**
    - **Working tree (`git status -sb`):** milik F8-ONLINE-FIREBASE: `M .gitignore`, `M __tests__/scripts/withAndroidRelease.test.ts`, `M docs/HANDOFF.md`, `M scripts/build-android-apk.mjs`, `M scripts/push-dispatch.mjs`, `M scripts/verify-realtime-private.mjs`, `M scripts/with-android-release.cjs`, `?? __tests__/scripts/onlineCliGuards.test.ts`, `?? docs/contracts/F8-online-firebase.md`, `?? scripts/env-file.mjs`. Milik lintas tugas GPT (tidak disentuh): `M .codex/README.md`, `M AGENTS.md`, `M CLAUDE.md`. Belum ada `./google-services.json` maupun `.env.online` di root repo.
    - **Lingkungan jalan:** Docker aktif dengan Supabase lokal berjalan & image `public.ecr.aws/supabase/postgres:17.12.0.006` tersedia lokal; `psql` tidak terpasang di host Windows; Node `v24.21.0`; Supabase CLI `v3.6.0`. HP owner tidak disentuh.
    - **Keputusan & status owner (`item 69`):** Owner sudah menyelesaikan Confirm email OFF, Realtime Allow public access OFF, `npx supabase login`, dan `npx supabase link --project-ref vlgeahqemrwtgmqhesgo` (terlihat juga dari output `db:test`: `pass --remote for now (vlgeahqemrwtgmqhesgo)`), serta mengizinkan `db push` ke server online. Info publik owner: `https://vlgeahqemrwtgmqhesgo.supabase.co`, `sb_publishable_bhBf3oVUOYu0IWuHrzOuoA_WklefChG`, berkas Firebase di `C:\Users\HP\Downloads\firebase` (`google-services.json` & `now-app-13e57-firebase-adminsdk-fbsvc-78abe31265.json`).
- **F8-ONLINE-FIREBASE Tahap 1 selesai (14 Des 2026, Gemini):** Inspeksi read-only selesai (2 berkas Firebase di `C:\Users\HP\Downloads\firebase` valid secara struktural tanpa cetak rahasia; Supabase Free HTTPS `/auth/v1/health` HTTP 200; Supabase CLI `v3.6.0` belum login; audit 34 migrasi & `supabase/config.jsonc` mengidentifikasi 3 perhatian Cloud: `Confirm email` harus OFF, toggle Realtime `Allow public access` harus diverifikasi OFF, serta `psql` host absen sehingga `--allow-remote` memakai image Docker `supabase/postgres` lokal + Supavisor Session Pooler IPv4 TLS). Kontrak ditulis di `docs/contracts/F8-online-firebase.md`; menunggu persetujuan koordinator & tindakan owner sebelum Tahap 2.
- **Status owner bangun & pemasangan APK di HP asli (14 Des 2026 12.50 WIB):**
  - Owner sudah bangun (14 Des 2026 12.50 WIB) dan menyetujui urutan: **uji HP asli dulu (`item 69`)**, lalu **server online gratis + akun Google gratis pemberitahuan HP (`item 62`)** setelah uji HP lolos.
  - `dist/apk/now-release-arm64-v8a.apk` (SHA-256 `a1eae63de0ee9b6a355a38faa896d4fded6b8a2f27965fe1dd56c2266c87cea9`, build `15c8679`) sudah terpasang oleh `Now - Assistant Claude` di HP asli owner (`OPPO CPH2375`, Android 13 / SDK 33); login contoh `raka.run` menampilkan **Beranda, Community, Search, dan Profil** tanpa crash di log (`adb reverse tcp:54321 tcp:54321` mengarah ke Supabase lokal).
  - **Yang masih belum (menunggu owner):** data olahraga Health Connect (aplikasi Health Connect / `com.google.android.apps.healthdata` belum terpasang di HP Android 13 owner, menunggu owner) dan uji langsung oleh owner sendiri di HP-nya. **Jangan mulai server online atau menyentuh HP sebelum persetujuan owner bahwa uji HP lolos.**
- **FIX-SEARCH-SESSION-TIMEOUT (F4-1 delta, item asal 71) selesai lokal (14 Des 2026):** Implementasi sesuai kontrak delta `docs/contracts/F4-1-search-session-timeout.md` (0 migrasi DB, client-only) selesai penuh dan diverifikasi koordinator:
  - Reproduksi proxy lokal terkendali (`qa.searchto.*@now.test`, `PASS cleanup`): sebelum `45.238 ms` (`30.235 ms` refresh 2× + `14.999 ms` RPC tanpa JWT) → sesudah `15.003–15.015 ms`, `0` zombie RPC setelah 32 dtk, refresh global tidak dibatalkan (`TOKEN_REFRESHED` pulih saat server kembali, retry `119 ms`), sesi utuh tanpa `SIGNED_OUT`.
  - Gerbang mutu laptop final (pasca perbaikan Putaran 2): `npm run typecheck` (exit 0), `npm run lint` (exit 0), `npm test` (73/73 suite / 1.441 tes, exit 0), `npm run db:test` (16/16 file / 1.805 tes, exit 0).
  - Audit independen Putaran 2: `qa-tester` LULUS (0 P0/P1/P2; P1-1 `fetchAchievements` berbagi sisa anggaran 15 dtk & `AbortSignal` tuntas), `security-reviewer` AMAN (0 Tinggi/Sedang/Rendah; 2 hardening tuntas).
  - Artefak APK release mandiri (gitignored di `dist/apk/`, `debuggable=false`, `hermes=true`, `minSdk=26`, `signed=release`, tanpa `SYSTEM_ALERT_WINDOW`, bundle Hermes identik `3.206.392 B` SHA-256 `f4aa6ab1bb66ddfad92cc1afdfd09a2e62f62ff0db1091920f2087e2d4197a5b`): `dist/apk/now-release-x86_64.apk` (`35,93 MiB`, SHA-256 `5b472dc8d5332ace8c83ffbc5853f5070cc67369b8a8d56a00a103edab0e8db1`) dan `dist/apk/now-release-arm64-v8a.apk` (`34,46 MiB`, SHA-256 `a1eae63de0ee9b6a355a38faa896d4fded6b8a2f27965fe1dd56c2266c87cea9`).
  - Uji E2E APK release mandiri `x86_64` pada `AVD Medium_Phone_API_37.0` (`emulator-5554`, Metro mati, `PORT_8081_FREE=true`, proxy lokal sementara via `adb reverse tcp:54321`): picks sehat → sesi kedaluwarsa + proxy diam menampilkan `"Pencarian gagal."` + `"Coba lagi"` (`uiFailedMs=17.542 ms` termasuk overhead input/uiautomator, `silentAuthRefreshCalls=1`, `silentZombieRpcCalls=0`, `stillOnSearchNotLoggedOut=true`) → pulih refresh `200 OK` + `"Coba lagi"` sukses (`raka.run`), `zeroCrashes=true`, `PASS cleanup`, emulator dimatikan bersih.
  - Batasan jujur & `Needs you`: **belum diuji di HP asli** (owner sedang tidur; HP asli tidak diperiksa/disentuh); uji akhir `dist/apk/now-release-arm64-v8a.apk` di HP asli setelah owner bangun. Dihapus dari daftar tugas berjalan; `Penulis aktif` disetel `-`.
- **FIX-FEED-PAGINATION (item 70) selesai lokal:** Empat gerbang laptop, API lokal fixture 113 utas, audit keamanan, dan audit native lulus. Di `AVD Medium_Phone_API_37.0` (`emulator-5580`), `Coba lagi` terlihat penuh dan dapat diaktifkan lewat TalkBack pada font 130%. Paket ARM64 mandiri dan kandidat x86_64 memakai bundle Hermes identik. Fixture sudah dibersihkan. `Needs you`: uji HP asli saat owner bangun dengan `dist/apk/now-release-arm64-v8a.apk`.
- **F8-1 (lanjutan lokal gratis — APK mandiri, verifikasi Realtime privat & perbaikan celah F3-5) selesai (14 Des 2026 11:04 WIB):** Seluruh 3 lingkup selesai dan lolos verifikasi koordinator:
  - Gerbang mutu laptop (pasca perubahan terakhir): `npm run typecheck` (exit 0), `npm run lint` (exit 0), `npm test` (71/71 suite / 1.401 tes, exit 0), `npm run db:test` (16/16 file / 1.805 tes, 12 definer allowlist utuh, exit 0), `npm run verify:realtime-private` (exit 0, `PASS public_rejected=true other_private_rejected=true anon_rejected=true client_broadcast_blocked=true recipient_received=true payload_clean=true non_recipient_silent=true cleanup=PASS`), uji CLI penolakan JWT `service_role` klasik (exit 1 pada kedua skrip).
  - Artefak APK release mandiri (gitignored di `dist/apk/`, tanpa `SYSTEM_ALERT_WINDOW`, `hermes=true`, `debuggable=false`, `minSdk=26`, `signed=release` `CN=now Local Release`, verifikasi `java -jar apksigner.jar` + `aapt2`): `dist/apk/now-release-x86_64.apk` (35.91 MiB, SHA-256 `58f88d06099a6ee77829abb17a6a20a152478fa8e0b923e0caee66df575a6da0`) dan `dist/apk/now-release-arm64-v8a.apk` (34.44 MiB, SHA-256 `232e25077e44652550f6877e2b31267a0afc605e613bcfb4861ab07c0cc51473`).
  - Uji E2E APK release mandiri `x86_64` pada emulator `AVD Medium_Phone_API_37.0` dengan Metro MATI (`PORT_8081_FREE`, hanya `adb reverse tcp:54321`): `standaloneLaunchAndLogin=true`, `realtimeLiveBadge=true`, `devFlagFalseVerified=true`, `f35RaceReported=true`, `f35RaceBlocked=true`, `f35UnavailableFallback=true`, `zeroCrashes=true`, `cleanup=PASS`; emulator dimatikan bersih.
  - Audit independen: `qa-tester` LULUS (0 P0/P1, 5 catatan P2 dituntaskan), `security-reviewer` Putaran 2 AMAN (5/5 temuan Putaran 1 tuntas, 0 temuan baru), `impeccable` native `app/(app)/report.tsx` 19/20 (Excellent, PASS Platform Conformance).
  - Batasan jujur: **belum diuji di HP asli** (owner sedang tidur; HP asli owner tidak disentuh/diperiksa); kotak `[ ]` F8-1 tetap terbuka untuk pasang langsung `dist/apk/now-release-arm64-v8a.apk` di HP asli owner, server Supabase cloud gratis + Realtime private-only rilis, dan cadangan keystore permanen (dicatat di `Needs you`). Dihapus dari daftar tugas berjalan; `Penulis aktif` disetel `-`.
- **F7-1 selesai (bagian lokal gratis & uji emulator, 14 Des 2026 06:10 WIB):** Lulus seluruh gerbang mutu laptop (`typecheck`, `lint`, `npm test` 70/70 suite / 1.392 tes, `npm run db:test` 16/16 file / 1.805 tes dengan 12 definer allowlist utuh, cek API lokal nyata + `npm run push:dispatch -- --dry-run` dengan `PASS cleanup`), audit independen Putaran 2 (`qa-tester` LULUS, `security-reviewer` AMAN 6/6 temuan tuntas, `impeccable` native 18/20 + tombol retry P2 diperbesar ke 52dp & padding `Smartwatch & Health Connect` sejajar), build APK debug x86_64 (`-Pandroid.minSdkVersion=26`, workaround Ninja `MAX_PATH` terjaga), dan uji nyata pada emulator `AVD Medium_Phone_API_37.0` (tanpa auto-prompt, dialog `POST_NOTIFICATIONS` tolak/izinkan, status jujur tanpa Firebase, notifikasi OS lokal di panel notifikasi + klik deep-link ke `/notifications`, skema `now://post/<id>` & `now://user/<username>`, propagasi `pm revoke`). Batasan jujur: **belum diuji di HP asli** (owner tidur) dan pengiriman FCM remote menunggu konfigurasi proyek Firebase gratis owner (`item:62` / `Needs you`). Dihapus dari daftar tugas berjalan; `docs/ROADMAP.md` diperbarui dengan kotak `[ ]` F7-1 tetap terbuka.
- **F7-2 selesai (implementasi lokal & uji emulator, 14 Des 2026 05:17 WIB):** Lulus seluruh gerbang mutu laptop (`typecheck`, `lint`, `npm test` 66/66 suite / 1.368 tes, pgTAP 15 file / 1.706 tes, API terisolasi nyata), audit independen (`qa-tester`, `security-reviewer` delta tuntas, `impeccable` native 17/20), build APK debug x86_64 `minSdk 26`, dan uji Health Connect native nyata di emulator `AVD Medium_Phone_API_37.0` (`1.000` langkah sintetis & `339–341`/`1.565` kkal, consent/Kebijakan Privasi/deny/grant/sync/disconnect simpan & hapus/reconnect UUID baru/propagasi `pm revoke READ_STEPS`). Batasan jujur: fixture `ExerciseSession` native belum tersedia di `cmd healthconnect` bawaan emulator (kontribusi exercise ke `my_streak()` baru terbukti di pgTAP/API nyata/Jest) dan **belum diuji di HP asli** karena owner tidur. Dihapus dari daftar tugas berjalan; `docs/ROADMAP.md` diperbarui dengan kotak `[ ]` F7-2 tetap terbuka sampai uji HP asli owner (termasuk `ExerciseSession` nyata) selesai serta mencatat catatan kosmetik kecil `paddingHorizontal` bagian `Smartwatch & Health Connect` di Pengaturan.
- **Status owner tidur (14 Des 2026 ~01.55 WIB):** Owner sedang tidur. Sampai owner mengabarkan sudah bangun: jangan sentuh HP asli owner; semua uji perangkat menggunakan emulator `AVD Medium_Phone_API_37.0` dengan catatan belum diuji di HP asli; pertanyaan/keputusan yang butuh owner ditahan sebagai item `Needs you`; pekerjaan gratis yang aman tetap dilanjutkan.
- **F8-1 (bagian lokal gratis) selesai (14 Des 2026 02:07 WIB):** Lulus seluruh gerbang mutu laptop (`typecheck`, `lint`, `npm test` 63/63 suites / 1324 tes, `npm run db:test` 14/14 files / 1614 tes, cek API asli + `cleanup-media.mjs`), audit independen (`qa-tester`, `security-reviewer` Putaran 2, `impeccable` 18/20), serta uji perangkat penuh di HP Android OPPO CPH2375 dan emulator `AVD Medium_Phone_API_37.0` oleh koordinator. Dihapus dari daftar tugas berjalan; `docs/ROADMAP.md` diperbarui dengan kotak `[ ]` F8-1 tetap terbuka untuk build APK pasang langsung, server gratis, dan Realtime privat rilis.
- **F6-2 selesai (14 Des 2026):** Implementasi Rancangan A, seluruh gerbang mutu laptop (`typecheck`, `lint`, `npm test`, `npm run db:test`), audit independen (`qa-tester`, `security-reviewer`, `impeccable`), dan uji HP owner oleh koordinator telah lulus; dihapus dari daftar tugas berjalan. F7 ke atas menunggu izin owner.

## Template: Serah ke Gemini

```
### <ID> serah ke Gemini (<waktu>)
Tim asal: <Claude|GPT> | Reset: <waktu> (jendela 5 jam/mingguan)
Sudah dikerjakan (+bukti: perintah, exit code, berkas):
Harus dilanjutkan:
Panduan (langkah 1, 2, 3; berkas; cara cek tiap langkah):
Working tree (berkas belum commit, mana milik tugas ini):
Lingkungan jalan (Docker/Supabase, Metro, HP, proses):
Batasan/izin:
```

## Template: Kembali dari Gemini

```
### <ID> kembali ke <Claude|GPT> (<waktu>)
Sudah dikerjakan (+bukti):
Tugas tersisa:
Info untuk melanjutkan (working tree, lingkungan jalan, temuan, keputusan owner):
```