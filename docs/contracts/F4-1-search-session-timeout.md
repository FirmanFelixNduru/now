# Kontrak Delta F4-1: Batas Waktu Pencarian saat Sesi Kedaluwarsa (`FIX-SEARCH-SESSION-TIMEOUT`)

Status: **selesai & terverifikasi secara lokal (uji HP asli menunggu owner bangun)**.
Merujuk dan memperluas: [docs/contracts/F4-1.md](F4-1.md) (bagian 3–4 dan 6–7), [src/lib/fetchWithTimeout.ts](../../src/lib/fetchWithTimeout.ts), dan perbaikan sebelumnya (`baaae09`, `db: { retry: false }`).
Perubahan database: **0 migrasi** (client-only; seluruh view `profile_card`, RPC `search_profiles` & `profile_picks`, dan RLS F4-1 tetap utuh tanpa perubahan).

## 1. Akar Masalah & Bukti Reproduksi Awal (Sebelum Perbaikan)

Reproduksi terkendali menggunakan akun sintetis (`qa.searchto.*@now.test`, dibersihkan penuh `PASS cleanup`) terhadap Supabase lokal melalui proxy HTTP lokal terkendali (`passthrough` → `silent`) dengan sesi kedaluwarsa (`expires_at = now - 120s`) dan stack aktual `@supabase/supabase-js@2.120.0` + `@supabase/auth-js@2.120.0` + `fetchWithTimeout` (`REQUEST_TIMEOUT_MS = 15_000 ms`, `db: { retry: false }`):

| Fase | Hasil Ukur Nyata (Sebelum Perbaikan) | Penyebab Teknis |
|---|---|---|
| Baseline pencarian sehat (`passthrough`) | `67 ms` (1 baris) | Jalur normal tanpa refresh |
| **Fase refresh auth** (`POST /auth/v1/token?grant_type=refresh_token`) | **`30.235 ms`** (2 percobaan: `3→15.009 ms`, jeda backoff `~218 ms`, `15.227→30.238 ms`) | `GoTrueClient._refreshAccessToken()` mengulang `AuthRetryableFetchError` dengan backoff eksponensial selama `Date.now() + nextBackOff - startedAt < AUTO_REFRESH_TICK_DURATION_MS` (`30.000 ms`). Setelah percobaan ke-1 gagal di `15.006 ms`, `15.006 + 200 < 30.000`, sehingga SDK mengirim percobaan ke-2 (`+15 s`). *(Catatan: pada offline cepat / `TypeError` instan, loop ini juga dapat mengulang hingga 8 kali ≈ `25–26 detik`.)* |
| **Fase query pencarian** (`POST /rest/v1/rpc/search_profiles`) | **`14.999 ms`** (`atMs = 30.239`, `isBearerJwt = false`) | `_getSessionToken()` di `@supabase/supabase-js` mengabaikan `error` dari `auth.getSession()`, mengembalikan `null`, lalu `fetchWithAuth` tetap mengirim request PostgREST tanpa JWT user ke server yang diam (`+15 s`). |
| **Total waktu tunggu UI** sebelum gagal | **`45.238 ms` (~45,2 detik)** (+ hingga `300 ms` debounce ketik = ~45,5 detik) | Jumlah seri: `30,2 s` refresh auth + `15,0 s` query PostgREST. |
| Status sesi setelah gagal | `sessionStillStored = true`, `signedOutEmitted = false` | `GoTrueClient._callRefreshToken` mempertahankan sesi pada `AuthRetryableFetchError` (tidak logout diam-diam). |

Pola yang sama berlaku untuk seluruh pembacaan F4-1 di `src/features/search/data.ts` (`searchProfiles`, `fetchProfilePicks`, `fetchProfile`) serta pada jendela proactive refresh (`EXPIRY_MARGIN_MS = 90 detik`).

## 2. Aturan & Rancangan Perbaikan Delta

### 2.1 Anggaran Waktu Total Pencarian (`SEARCH_TIMEOUT_MS = 15_000 ms`)
- Tetapkan `SEARCH_TIMEOUT_MS = REQUEST_TIMEOUT_MS` (`15.000 ms`) di `src/features/search/data.ts`.
- Setiap pembacaan F4-1 (`fetchProfilePicks`, `searchProfiles`, `fetchProfile`) berjalan di balik satu helper internal `runSearchRead` dengan **satu anggaran waktu total `15.000 ms`** yang mencakup **penantian resolusi/refresh sesi sekaligus eksekusi query PostgREST**.
  - Bila refresh sesi selesai dalam `< 15 s` (mis. `6 s`) lalu query selesai dalam `2 s` (total `8 s ≤ 15 s`), hasil tampil normal.
  - Bila refresh sesi lambat (mis. `10 s`) lalu query masih berjalan melewati total `15 s`, pencarian berhenti tepat di total `15 s` (`error: 'network'`), sedangkan sesi hasil refresh di `10 s` tetap tersimpan untuk retry berikutnya.
  - Bila server diam sejak awal saat sesi kedaluwarsa, pencarian gagal pada `~15 s` (bukan `~45,2 s`), dan tidak menunggu percobaan ulang auth maupun query lanjutan.

### 2.2 Isolasi Terhadap Refresh Sesi Global & Anti-Logout Diam-Diam
- **Tidak membatalkan refresh sesi global:** `runSearchRead` membuat `AbortController` khusus per panggilan pencarian yang hanya diteruskan ke `.abortSignal(controller.signal)` pada builder PostgREST (`rpc('profile_picks')`, `rpc('search_profiles', ...)`, `from('profile_card')...maybeSingle()`). `GoTrueClient._callRefreshToken` (`refreshingDeferred`) tidak di-abort dan tidak dimodifikasi, sehingga layar lain tetap berbagi refresh global dan pemulihan sesi tetap berlangsung normal di latar belakang.
- **Anti-zombie PostgREST RPC (`src/lib/fetchWithTimeout.ts`):** tambahkan penjaga pre-abort di awal `fetchWithTimeout`: jika `init?.signal?.aborted` sudah `true` saat `fetchWithTimeout` dipanggil, langsung lempar `AbortError` sebelum memasang timer atau memanggil `fetch(...)`. Dampaknya: ketika `getAccessToken()` pada panggilan pencarian yang sudah timeout akhirnya selesai kemudian hari, `fetchWithAuth` tidak pernah membuka soket/RPC zombie ke PostgREST.
- **Tidak ada logout diam-diam:** tidak memanggil `signOut()` atau menghapus `SecureStore` saat timeout/gangguan jaringan sementara. `GoTrueClient` tetap mempertahankan sesi pada `AuthRetryableFetchError`.
- **Catatan batas SDK yang jujur:** jika gangguan server berlangsung melebihi `30,2 s` sampai seluruh percobaan refresh global gagal, `@supabase/auth-js@2.120.0` memberlakukan cooldown internal `REFRESH_FAILURE_COOLDOWN_MS = 60 s` (anti-storm) untuk refresh token yang sama; kita tidak memodifikasi properti privat SDK. Jika server pulih selama percobaan refresh global masih berjalan (atau sesi baru saja berhasil di-refresh), `Coba lagi` langsung berhasil dengan token baru.

### 2.3 Perlindungan UID, Generasi Permintaan, Respons Terlambat, Retry, Pindah Layar, & Ganti Akun
- **Di `src/features/search/data.ts` (`runSearchRead`):**
  - Menerima opsi opsional `options?: { signal?: AbortSignal }` (tetap kompatibel mundur bila dipanggil tanpa argumen kedua).
  - Menangkap `uid = currentUserId()` dan `sessionVersion = currentSessionVersion()` di awal; jika `uid === null` atau `options?.signal?.aborted`, langsung mengembalikan fallback tanpa memanggil Supabase.
  - Berlangganan `subscribeToSession`: jika `currentUserId() !== uid || currentSessionVersion() !== sessionVersion` terjadi saat permintaan berjalan (logout / ganti akun), segera membatalkan `controller` dan menghentikan permintaan dengan fallback tanpa menunggu `15 s`.
  - Memasang penanganan rejection pasif pada promise query agar tidak pernah memicu `UnhandledPromiseRejection` saat timeout/abort menang dalam `Promise.race`.
  - Sebelum mengembalikan data hasil query, memverifikasi ulang `!controller.signal.aborted && currentUserId() === uid && currentSessionVersion() === sessionVersion`; hasil yang tiba setelah timeout, abort, logout, atau ganti akun dibuang total.
  - Seluruh timer, listener `AbortSignal`, dan langganan sesi dibersihkan pada blok `finally`.
- **Di `app/(app)/(tabs)/search.tsx`:**
  - Memakai `useSessionVersion()` + `currentUserId()`.
  - `SearchScreen` menyimpan `activeController` (`useRef<AbortController | null>`) bersama penghitung generasi `latest`:
    - Permintaan baru, `Coba lagi`, pengosongan input (`word === null`), keluar/blur tab (`useFocusEffect` cleanup), unmount, atau perubahan `sessionVersion` akan membatalkan timer debounce, menaikkan `latest.current`, dan memanggil `activeController.current?.abort()`.
    - Saat `sessionVersion` berubah (ganti akun / logout), `text`, `textRef`, dan `results` di-reset agar tidak ada hasil/kata kunci lintas akun yang tertinggal.
    - `apply` hanya menerima jawaban jika `request === latest.current && currentSessionVersion() === session && currentUserId() === uid`.
  - `Picks` diberi `key={sessionVersion}`, meneruskan `{ signal }` ke `fetchProfilePicks`, membatalkan pada cleanup `useFocusEffect`, dan memverifikasi `sessionVersion` & `uid` sebelum `setResult`.
  - Teks UI dan perilaku F4-1 tetap persis sama (`"Pencarian gagal."`, `"Pilihan profil belum bisa dimuat."`, `"Coba lagi"`, tetap mempertahankan hasil lama saat fokus reload gagal).
- **Di `app/(app)/user/[username].tsx`:**
  - `Profile` diberi `key={`${sessionVersion}:${username}`}`, meneruskan `{ signal }` ke `fetchProfile`, membatalkan pada cleanup/unmount, dan menjaga `apply` dengan `!cancelled && currentSessionVersion() === session && currentUserId() === uid`.

### 2.4 Keamanan & RLS
- Tidak ada perubahan migrasi, view, RPC, policy RLS, atau fungsi `SECURITY DEFINER`.
- Tidak ada `console.*`, tidak ada pencatatan token/JWT/query/username, dan tidak ada data dummy/stale lintas akun.
- Pemetaan error tetap generik (`'network'` / `'not_found'`), tanpa membocorkan detail error auth/server ke layar.

## 3. Daftar Berkas yang Akan Diubah (Tahap 2)
- `src/lib/fetchWithTimeout.ts` — pre-abort guard bila `init?.signal?.aborted` (atau `Request.signal`) sudah `true`, melempar `Error` ber-`name = 'AbortError'` (aman di Hermes tanpa `DOMException`).
- `src/features/search/data.ts` — `SEARCH_TIMEOUT_MS`, ekspor `runSearchRead` (batas total 15 s, `.abortSignal`, guard microtask, penjaga UID/`sessionVersion`, cleanup penuh) untuk `fetchProfilePicks`, `searchProfiles`, dan `fetchProfile`.
- `src/features/profile/data.ts` — `fetchAchievements(userId, options?: SearchRequestOptions)` memakai `runSearchRead` + `.abortSignal(signal)` agar berbagi sisa anggaran 15 s & `AbortSignal` bersama `fetchProfile` di layar profil orang lain.
- `app/(app)/(tabs)/search.tsx` — wrapper `<SearchContent key={sessionVersion} />` (reset sinkron 0-frame saat ganti akun), penjaga `sessionVersion`/`uid`, `AbortController` per pencarian & picks, cleanup blur/unmount tanpa macet di spinner.
- `app/(app)/user/[username].tsx` — `key` per `sessionVersion:username`, penerusan `AbortSignal` & sisa anggaran `SEARCH_TIMEOUT_MS` bersama ke `fetchProfile` + `fetchAchievements`, dan penjaga `sessionVersion`/`uid`.
- `__tests__/helpers/recordingSupabase.ts`, `__tests__/helpers/fakeSearch.ts`, `__tests__/helpers/fakeProfile.ts` — dukungan chaining `.abortSignal(...)` & opsi `SearchRequestOptions`.
- `__tests__/fetchWithTimeout.test.ts`, `__tests__/search/data.test.ts`, `__tests__/search/sessionTimeout.test.ts`, `__tests__/search/screen.test.tsx`, `__tests__/search/profile.test.tsx` — verifikasi lengkap unit, integrasi real-SDK, blur/refocus, dan isolasi akun.
- `docs/ROADMAP.md` & `docs/HANDOFF.md` — pembaruan catatan F4-1 setelah verifikasi penuh.

*(3 berkas lintas tugas GPT `.codex/README.md`, `AGENTS.md`, `CLAUDE.md` tidak disentuh.)*

## 4. Rencana Pengujian & Kriteria Terima (Tahap 2)
1. **Unit & Integrasi Jest (fake timers + real Supabase client):**
   - `fetchWithTimeout`: sinyal yang sudah aborted langsung gagal dengan `AbortError`, `fetch` dipanggil `0` kali, `0` timer tersisa.
   - `search/data.ts` + real `@supabase/supabase-js` (sesi kedaluwarsa + server diam): `searchProfiles`, `fetchProfilePicks`, `fetchProfile` gagal di `15.000 ms` (bukan `45.200 ms`), `0` zombie RPC pasca-timeout, global refresh tetap jalan & bisa pulih normal tanpa `SIGNED_OUT`, retry berhasil setelah refresh pulih.
   - `SearchScreen` & `UserScreen`: respons terlambat dibuang, `Coba lagi` mengulang kata yang sama, clear/unmount/blur membatalkan permintaan aktif, ganti akun (`SIGNED_OUT` → `SIGNED_IN` akun B) mereset state dan membuang hasil akun A.
2. **Reproduksi Proxy/Server Lokal Terkendali (Sebelum vs Sesudah, akun sintetis + `PASS cleanup`):**
   - Sebelum: `~45,2 s` (`30,2 s` refresh + `15,0 s` RPC).
   - Sesudah: `~15,0 s` pada sesi kedaluwarsa + server diam, `0` zombie RPC, `sessionStillStored = true`, `signedOutEmitted = false`, refresh global yang pulih saat server kembali membuat `Coba lagi` sukses.
3. **Gerbang Mutu Laptop (pasca perubahan terakhir):**
   - `npm run typecheck` (exit 0)
   - `npm run lint` (exit 0)
   - `npm test` (seluruh suite Jest lulus, exit 0)
   - `npm run db:test` (regresi keamanan, exit 0)
4. **Audit Independen:**
   - `qa-tester` (edge-case, regresi, bukti nyata)
   - `security-reviewer` (auth/session handling, isolasi UID/lintas akun, anti-logout diam-diam, RLS/token hygiene)
   - *(Audit `impeccable` tidak wajib bila 0 perubahan visual/layout/copy; tetap dipastikan tidak ada regresi visual.)*
5. **Rebuild & Verifikasi APK Release Mandiri (F8-1):**
   - `npm run android:apk -- --abi=x86_64` dan `--abi=arm64-v8a` (`debuggable=false`, tanpa `SYSTEM_ALERT_WINDOW`, `apksigner`/`aapt2`/Hermes terverifikasi, bundle Hermes `x86_64` & `arm64-v8a` identik).
6. **Uji Nyata Emulator `AVD Medium_Phone_API_37.0` (Metro MATI, tanpa menyentuh HP asli owner):**
   - Verifikasi eksplisit `adb -s <serial> emu avd name` → `Medium_Phone_API_37.0`.
   - Skenario pencarian normal, sesi kedaluwarsa + server diam terkendali (gagal dalam ~15 s, bukan ~45 s), pemulihan + `Coba lagi` berhasil, nol crash di logcat, tangkapan layar bukti, cleanup penuh fixture uji, dan matikan emulator bersih.

## 5. Keputusan Produk (`Needs you`)
**Tidak ada keputusan produk baru** yang perlu ditahan sebagai `Needs you` (copy error, batas `15 detik`, dan seluruh aturan F4-1 mengikuti kontrak & PRD yang sudah disetujui). Satu-satunya `Needs you` yang tetap berlaku adalah uji akhir `dist/apk/now-release-arm64-v8a.apk` di HP asli owner setelah owner bangun.
