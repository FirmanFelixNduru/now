# Kontrak F7-1-AUTO-PUSH — Pengiriman Pemberitahuan HP Otomatis (100% Gratis)

**Status:** Menunggu persetujuan koordinator (Tahap 1 — 14 Des 2026).
**Lingkup:** Mengotomatiskan pengiriman pemberitahuan HP Android (`id.now.app`) lewat FCM HTTP v1 pada proyek **Supabase Cloud Free** (`vlgeahqemrwtgmqhesgo`) dan **Firebase Spark** (100% gratis, Rp 0) agar notifikasi terkirim otomatis walaupun laptop owner mati, tanpa melanggar batas gratis dan tanpa menyentuh aplikasi klien yang sudah berjalan.

---

## 1. Hasil Inspeksi Read-Only (Tahap 1)

### 1.1 Proyek Supabase Cloud Free (`vlgeahqemrwtgmqhesgo`)
- **Status CLI & link:** `npx supabase functions list --project-ref vlgeahqemrwtgmqhesgo` (exit 0, `[]`) dan `npx supabase secrets list --project-ref vlgeahqemrwtgmqhesgo` (exit 0, `[]`) berjalan langsung tanpa login ulang.
- **Ekstensi & `shared_preload_libraries`:**
  - `pg_cron` (`1.6.4`) dan `pg_net` (`0.20.4`) tersedia di `pg_available_extensions` dan sudah dimuat di `shared_preload_libraries` (belum diaktifkan via `CREATE EXTENSION`).
  - `supabase_vault` (`0.3.2`, skema `vault`, fungsi `vault.create_secret` / `vault.update_secret` executable oleh `postgres` dan `service_role`) dan `pgcrypto` (`1.3`, skema `extensions`) sudah terpasang.
  - `postgres` memiliki `ext_create = true` (`CREATE` pada skema `extensions`), `rolbypassrls = true`, `rolcreatedb = true`, `rolcreaterole = true`.
- **Skema & fungsi push F7-1 di Cloud:**
  - `private.push_outbox`, `public.push_tokens`, `public.notifications` aktif (saat inspeksi: `0` baris pada keempat metrik agregat).
  - Helper `private.preview_push_outbox`, `private.claim_push_outbox`, `private.complete_push_outbox`, `private.purge_old_push_outbox`, `private.enqueue_push_outbox`, `private.cancel_push_outbox_on_block`, `private.prepare_push_token` sudah terpasang dan hanya dapat dieksekusi `postgres` (`sr_exec = false`).

### 1.2 Lingkungan Lokal
- **Berkas Service Account Firebase:** `C:\Users\HP\Downloads\firebase\now-app-13e57-firebase-adminsdk-fbsvc-78abe31265.json` ada (`True`, tidak dicetak).
- **Postgres lokal (`supabase/postgres:17.12.0.006`):** `pg_cron` (`1.6.4`), `pg_net` (`0.20.4`), `supabase_vault` (`0.3.2`), dan `pgcrypto` (`1.3`) juga tersedia serta dimuat di `shared_preload_libraries`, sehingga migrasi maju yang mengaktifkan `pg_net`/`pg_cron` kompatibel penuh dengan `npm run db:test` lokal.
- **Allowlist `SECURITY DEFINER` (`safety_test.sql` §3 & `messages_test.sql` §11):** Memeriksa tepat 12 fungsi `SECURITY DEFINER` yang memiliki `GRANT EXECUTE` ke **`authenticated`**. Fungsi `SECURITY DEFINER` yang di-`REVOKE` dari `PUBLIC, anon, authenticated` dan hanya di-`GRANT` ke `service_role` tidak mengubah allowlist 12 fungsi tersebut.
- **Runtime Deno lokal:** Tidak terpasang (`False`). Oleh karena itu, logika murni Edge Function dipisah ke modul TypeScript standar berbasis Web API (`fetch`, `crypto.subtle`, `TextEncoder`, `Response`) agar dapat diuji unit langsung di Jest/Node 24 tanpa memasang software global baru, sementara `index.ts` hanya membungkus `Deno.serve` / `Deno.env` untuk dideploy lewat `npx supabase functions deploy`.

---

## 2. Arsitektur Pengiriman Otomatis 100% Gratis

```
[Aksi user: like / follow / reply / story_reply]
   │
   ▼ (transaksi sama, trigger F7-1 yang sudah ada)
[private.push_outbox (status='pending')]
   │
   ├──(1) Trigger instan non-blocking: AFTER INSERT ON private.push_outbox
   │      └─> private.notify_push_worker()
   │          └─> Jika Vault punya `push_dispatch_url` & `push_dispatch_secret`:
   │              net.http_post(url, headers={'x-push-dispatch-secret': ...}, timeout=5000ms)
   │
   ├──(2) Sapu ulang & retry: pg_cron tiap 1 menit ('* * * * *')
   │      └─> private.dispatch_due_push_outbox()
   │          ├─> Pulihkan baris 'processing' macet > 15 menit (purge_old_push_outbox)
   │          └─> HANYA jika EXISTS baris pending jatuh tempo (next_attempt_at <= now()):
   │              panggil net.http_post(...) ke Edge Function
   │
   ▼
[Supabase Edge Function: supabase/functions/push-dispatch/index.ts]
   ├─> Verifikasi header `x-push-dispatch-secret` (constant-time) -> 401 jika tidak sah
   ├─> RPC service_claim_push_outbox(50) via SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
   ├─> OAuth2 JWT RS256 -> https://oauth2.googleapis.com/token (cache token di memori isolate)
   ├─> Kirim FCM HTTP v1 -> https://fcm.googleapis.com/v1/projects/<project_id>/messages:send
   └─> RPC service_complete_push_outbox(outbox_id, result, error, invalid_tokens)
```

### Estimasi Kuota Free Tier (500.000 invocations / bulan)
- **Saat idle (0 notifikasi jatuh tempo):** `pg_cron` mengecek tabel di dalam Postgres saja; **0 pemanggilan Edge Function** (tidak membakar kuota 500k/bulan).
- **Saat ada aktivitas:** 1–2 pemanggilan per batch (hingga 50 item/batch) + maksimal 1–2 retry untuk item gagal sementara. Jauh di bawah batas 500.000 invocations/bulan dan batas Firebase Spark (FCM gratis tanpa batas biaya).
- **Non-blocking:** `pg_net` mengeksekusi HTTP di worker latar belakang setelah transaksi user commit. Kelambatan jaringan atau kegagalan HTTP tidak pernah memperlambat atau menggagalkan `like`/`follow`/`reply` pengguna.

---

## 3. Keamanan & Privasi Ketat

1. **Autentikasi Edge Function (`PUSH_DISPATCH_SECRET`):**
   - Edge Function dideploy dengan `--no-verify-jwt` agar pemicu DB tidak perlu menyimpan `service_role` JWT di Vault, **tetapi** di baris pertama handler wajib memverifikasi header `x-push-dispatch-secret` terhadap `PUSH_DISPATCH_SECRET` (acak 256-bit) menggunakan perbandingan **constant-time** (berbasis `crypto.subtle` / XOR panjang tetap).
   - Permintaan tanpa secret atau secret salah langsung ditolak dengan HTTP `401` sebelum mengakses DB atau FCM.
   - Secret tidak pernah di-hardcode di kode, migrasi, atau git: disimpan hanya di **Supabase Edge Function Secrets** dan **Supabase Vault** (`push_dispatch_secret`, `push_dispatch_url`).
2. **Akses DB Terkunci ke `service_role` Tanpa Mengubah 12 Allowlist:**
   - Tambahkan 3 wrapper tipis `SECURITY DEFINER` (`set search_path = ''`) di skema `public`:
     - `public.service_claim_push_outbox(p_limit int default 50)` → memanggil `private.claim_push_outbox(p_limit)`
     - `public.service_complete_push_outbox(p_outbox_id bigint, p_result text, p_error text default null, p_invalid_tokens text[] default '{}')` → memanggil `private.complete_push_outbox(...)`
     - `public.service_purge_push_outbox(p_older_than interval default interval '7 days')` → memanggil `private.purge_old_push_outbox(...)`
   - Pada ketiga fungsi tersebut:
     - `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated;`
     - `GRANT EXECUTE ON FUNCTION ... TO service_role;`
     - Di dalam badan fungsi: verifikasi `coalesce(pg_catalog.current_setting('role', true), '') = 'service_role'` (atau `current_user in ('postgres', 'supabase_admin')`), jika tidak lempar `42501`.
   - Daftar 12 fungsi `SECURITY DEFINER` executable oleh `authenticated` pada `safety_test.sql` §3 & `messages_test.sql` §11 tetap **100% utuh**.
3. **Penyimpanan Rahasia Firebase Aman di Windows/PowerShell:**
   - Simpan `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, dan `FIREBASE_PRIVATE_KEY` (atau `FIREBASE_SERVICE_ACCOUNT_JSON` dalam bentuk base64/JSON satu baris) ke Supabase Edge Function Secrets langsung dari proses memori Node (`spawnSync('npx', ['supabase', 'secrets', 'set', '--project-ref', 'vlgeahqemrwtgmqhesgo', '--env-file', '-'], { input: ... })` atau argumen pipe stdin) sehingga **tidak ada berkas rahasia sementara di repo/disk** dan **newline `\n` PEM private key tidak rusak** oleh shell Windows/PowerShell.
   - Dilarang mencetak isi kunci, token OAuth, atau token FCM ke stdout/stderr/log.
4. **Validasi Endpoint Keluar & Sanitasi Error:**
   - Endpoint keluar hanya diizinkan ke `https://oauth2.googleapis.com/token` dan `https://fcm.googleapis.com/v1/projects/<FIREBASE_PROJECT_ID>/messages:send` (validasi format `project_id` `^[a-z0-9-]+$`).
   - Error yang disimpan ke `private.push_outbox.last_error` atau log Edge Function disanitasi menjadi kode singkat non-sensitif (maks 120 karakter, pola `^[A-Za-z0-9_.:-]+$` / kode HTTP FCM, tanpa token FCM, JWT, private key, atau PII).

---

## 4. Anti-Ganda, Sakelar F6-2, Blokir, & Kompatibilitas Lokal

1. **Anti-ganda & pembersihan token:** Memakai ulang penuh `private.push_outbox` (`notification_id unique`, `FOR UPDATE OF o SKIP LOCKED`, `claimed_at`, backoff retry maks 3x, `UNREGISTERED` menghapus baris terkait di `public.push_tokens`).
2. **Sakelar F6-2 & blokir dua arah:** Tetap dihormati ganda — saat `enqueue_push_outbox` (trigger F7-1), saat `blocks_cancel_push_outbox`, dan saat `claim_push_outbox` (re-check `notification_settings`, `blocked_between`, `read_at is null`, `posts` masih ada).
3. **Kompatibilitas lokal & `npm run db:test`:**
   - `private.notify_push_worker()` dan `private.dispatch_due_push_outbox()` mengecek keberadaan `push_dispatch_url` dan `push_dispatch_secret` di `vault.decrypted_secrets` (dan hanya menjalankan `net.http_post` jika `url` diawali `https://`). Di lingkungan lokal / `npm run db:test`, kedua secret Vault tidak disetel sehingga fungsi langsung keluar bersih (zero-op, 0 HTTP call liar, 0 error).
   - `scripts/push-dispatch.mjs` tetap dipertahankan utuh untuk inspeksi manual / `--dry-run`.
   - Logika murni Edge Function di `supabase/functions/push-dispatch/lib.ts` diuji unit lewat Jest (`__tests__/functions/pushDispatch.test.ts`), dan `index.ts` menjaga `npm run typecheck` (`tsc --noEmit`) tetap exit 0.

---

## 5. Rencana Verifikasi, Uji Nyata, & Daftar Kebutuhan Owner

### 5.1 Gerbang Mutu Laptop (Tahap 2 — sebelum deploy)
1. `npm run typecheck` (exit 0), `npm run lint` (exit 0), `npm test` (termasuk `__tests__/functions/pushDispatch.test.ts`, exit 0).
2. `npm run db:test` (pgTAP baru untuk `service_*_push_outbox`, RBAC `anon`/`authenticated`/`service_role`, trigger `push_outbox_notify_worker` zero-op saat tanpa Vault secret, dan regresi 12 `SECURITY DEFINER` allowlist, exit 0).
3. Audit independen wajib: **`qa-tester`** (verifikasi kriteria terima kontrak) dan **`security-reviewer`** (audit baca-saja diff migrasi, Edge Function `lib.ts` + `index.ts`, dan tes).

### 5.2 Deploy Terkendali ke `vlgeahqemrwtgmqhesgo` (Tahap 3)
1. `npx supabase db push` (menerapkan migrasi maju baru ke Cloud).
2. Set Edge Function Secrets (`PUSH_DISPATCH_SECRET`, kredensial Firebase dari `C:\Users\HP\Downloads\firebase\now-app-13e57-firebase-adminsdk-fbsvc-78abe31265.json`) via stdin tanpa file sementara di repo dan tanpa cetak nilai rahasia.
3. Set Vault secrets di Cloud DB (`push_dispatch_url` & `push_dispatch_secret`) melalui `npx supabase db query --remote=vlgeahqemrwtgmqhesgo` tanpa masuk git/log.
4. `npx supabase functions deploy push-dispatch --project-ref vlgeahqemrwtgmqhesgo --no-verify-jwt`.

### 5.3 Uji E2E Nyata (Tanpa Menjalankan `scripts/push-dispatch.mjs`)
- **Perangkat:** HP asli owner (`f27c063e`, hanya jika tersambung, tidak terkunci, dan tidak sedang dipakai aplikasi lain; jika tidak, fallback ke `AVD Medium_Phone_API_37.0` dengan catatan jujur `belum diuji di HP asli`).
- **Skenario wajib (2 akun uji terisolasi di Cloud):**
  1. Aksi nyata (pengikut baru + suka atau balasan) memicu pengiriman otomatis ke HP **tanpa** menjalankan `npm run push:dispatch`.
  2. Verifikasi **tidak ada pemberitahuan ganda** (cek panel notifikasi & status `sent` tunggal di `private.push_outbox`).
  3. Verifikasi **sakelar F6-2 dimatikan** menahan pengiriman pemberitahuan.
  4. Verifikasi **blokir dua arah** menahan pengiriman pemberitahuan.
  5. Pembersihan total: hapus akun uji, token uji, dan data uji (`0` baris tersisa di Cloud), dan kembalikan aplikasi HP ke layar Login dengan rapi.

### 5.4 Kebutuhan Tindakan Owner
- **Tidak ada tindakan owner yang diperlukan untuk memulai Tahap 2 maupun Tahap 3:** Supabase CLI sudah terautentikasi dan terhubung ke `vlgeahqemrwtgmqhesgo`, berkas Service Account Firebase tersedia lokal, dan izin eksplisit owner (*"ya. suruh gemini buat"*) untuk menyimpan secret Firebase serta men-deploy Edge Function + migrasi otomatis ke `vlgeahqemrwtgmqhesgo` sudah tercatat pada prompt tugas ini.
