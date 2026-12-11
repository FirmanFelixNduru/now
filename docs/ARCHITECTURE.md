# Arsitektur — now

## Stack
- **Mobile:** Expo (React Native) + TypeScript, Expo Router, TanStack Query, Zustand
- **Backend:** Supabase (Postgres, Auth, Storage, Realtime, Edge Functions)
- **Tes:** Jest + React Native Testing Library; pgTAP untuk RLS
- **Admin (versi pertama):** Supabase Studio, tanpa dashboard khusus
- Supabase lokal membutuhkan Docker Desktop. Nyalakan hanya dengan `npm run db:start` (port terikat ke
  `127.0.0.1`), bukan `supabase start`. HP lewat USB menjangkaunya dengan `adb reverse tcp:54321 tcp:54321`.

## Cara membangun
Layar dibuat dengan data dummy dulu di balik satu lapisan data per fitur, baru disambungkan
ke Supabase.

## Data model versi pertama
- `profiles` (username, nama tampilan, bio) dan `profile_private` (rentang usia, hanya pemilik)
- `user_sports`, `user_goals`, `user_topics`, `achievements`
- `account_labels` (coach, partner), `certifications`
- `follows`, `blocks`, `reports`
- `posts`, `post_media`, `likes`, `replies`
- `stories` (dengan `expires_at`)
- `notifications`, `notification_settings`, `push_tokens`
- `health_daily` (steps, kalori terbakar, menit exercise)

## Notifikasi
- Baris `notifications` dibuat oleh database (trigger), bukan oleh klien.
- Daftar di dalam aplikasi diperbarui lewat Supabase Realtime.
- Push notification menyusul: butuh development build (Expo Notifications).

## Smartwatch
- Satu antarmuka penyedia data kesehatan; implementasi awal dummy.
- Data asli dibaca dari Health Connect (Android) dan HealthKit (iOS), tempat jam tangan
  menyinkronkan datanya.
- Butuh development build, bukan Expo Go. Untuk iPhone: build lewat EAS dan akun Apple Developer.

## Keamanan dan privasi
- Semua tabel memakai RLS.
- Sesi login disimpan terenkripsi di SecureStore.
- `account_labels` hanya bisa ditulis admin.
- Data kesehatan termasuk data pribadi spesifik menurut UU PDP (UU 27/2022): minta persetujuan
  eksplisit, privat secara default, sediakan hapus akun.
- Rentang usia, wellness goals, dan notifikasi hanya bisa dibaca pemiliknya.
- Berkas sertifikat disimpan di bucket privat.
- Batasi ukuran dan jenis berkas unggahan.

## Nanti: pembayaran
Berlaku saat program berbayar dan coaching dikerjakan.

| Produk | iOS | Android |
|---|---|---|
| Program berbayar (konten digital) | In-App Purchase | Play Billing |
| Coaching 1-on-1 langsung | boleh di luar IAP (guideline 3.1.3(d)) | **belum pasti**, cek kebijakan Google |
| Kelas grup | In-App Purchase | Play Billing |

- IAP: RevenueCat. Di luar toko: Midtrans atau Xendit.
- Produk IAP didaftarkan lebih dulu di toko, jadi coach memilih tier harga.
- Akses berbayar hanya ditulis oleh webhook yang sudah diverifikasi.
- Baca ulang teks resmi App Store dan Google Play sebelum mulai.
