# Arsitektur — now

## Stack
- **Mobile:** Expo (React Native) + TypeScript, Expo Router, TanStack Query, Zustand
  (keduanya belum dipakai: data dibaca lewat lapisan data per fitur dengan pola store modul dan muat ulang saat fokus)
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
- `follows`, `blocks`, `reports` (utas, balasan, story, pesan, akun; hanya bisa di-insert klien). Admin membaca antrean
  lewat view `private.report_queue`
- Profil: `achievements` (maksimal 10 baris per akun, hanya dibaca klien, tersembunyi bila ada blokir di arah mana
  pun). Satu-satunya jalur tulis profil setelah onboarding adalah RPC `update_profile` (definer); username tidak bisa
  diubah. Utas satu akun dibaca lewat `profile_posts` (hak pemanggil, 20 per halaman)
- `posts`, `likes`, `replies`: satu media per utas langsung di kolom `posts` (`media_kind`, `media_path`,
  `thumb_path` pratinjau video, ukuran, durasi, serta `client_key` opsional dengan indeks unik parsial per penulis dan
  penamaan berkas deterministik `p_<client_key>` agar kirim ulang pasca-timeout tidak menggandakan utas/berkas); tabel
  `post_media` tidak dibuat. Jumlah suka/balasan dihitung server.
- `stories` (dengan `expires_at`, `media_purged_at` khusus server untuk menandai media kedaluwarsa yang sudah
  dibersihkan tanpa menghapus baris story, `client_key` opsional dengan penamaan `s_<client_key>`, kolom media yang
  sama), `story_views`, `story_replies` (balasan privat ke pembuat story; `recipient_id` diisi trigger)
- Fungsi internal ada di skema `private` (tidak diekspos API), mis. `private.blocked_between` (dua arah) dan
  `private.has_blocked` (satu arah)
- Search dan profil orang lain: view `profile_card` serta fungsi `search_profiles` dan `profile_picks`, semuanya
  berjalan dengan hak pemanggil sehingga RLS blokir berlaku
- Pesan pribadi: `messages` (pengirim dan waktu diisi server, tidak bisa diubah, kunci klien unik per pengirim agar
  kirim ulang tidak ganda), `dm_reads` (penanda baca pribadi), view `dm_threads`, fungsi `mark_dm_read` dan
  `dm_unread_count`. Pesan baru dicek berkala (5 detik) di percakapan yang terbuka, bukan Realtime
- Streak: tidak disimpan. RPC `my_streak` (definer, tanpa parameter, hanya baris milik pemanggil) menghitung hari WIB
  berturut-turut dari `posts` dan `stories`, termasuk story kedaluwarsa. Baris story tidak boleh dihapus oleh
  pembersihan otomatis; exercise (`health_daily`) ditambahkan di F7.
- `notifications`, `notification_settings`, `push_tokens`
- `health_daily` (steps, kalori terbakar, menit exercise)

## Notifikasi
- Baris `notifications` dibuat oleh database (trigger), bukan oleh klien.
- Daftar di dalam aplikasi diperbarui lewat Supabase Realtime.
- `notification_settings` menyimpan preferensi kategori (`like`, `follow`, `reply`, bawaan aktif) per akun untuk push mendatang (F7-1) dengan RLS pemilik, grant kolom minimal, dan RPC `set_notification_setting` (`SECURITY INVOKER`); tidak memengaruhi lonceng F6-1.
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
- Blokir ditegakkan di database untuk kedua arah (utas, balasan, story, profil, follow, media). Laporan tidak bisa
  dibaca klien.
- Admin di Studio: beri/cabut label dengan menambah/menghapus baris `account_labels`. Laporan: buka
  `private.report_queue`; untuk menurunkan konten, hapus baris di `posts`/`replies`/`stories`, hapus berkasnya di
  bucket `media`, lalu set `reports.status = 'actioned'` dan `handled_at` (tolak: `'dismissed'`).
- Laporan akun menyimpan salinan bukti di `reports.snapshot` (nama, bio, pencapaian, olahraga saat dilaporkan), diisi
  trigger dan hanya terlihat di `private.report_queue`. Salinan ikut terhapus bersama baris laporannya dan tetap utuh
  saat akun terlapor/pelapor dihapus (`ON DELETE SET NULL`).
- Hapus akun (`public.delete_my_account`, `SECURITY DEFINER`, khusus `authenticated` untuk `auth.uid()` sendiri):
  dalam satu transaksi atomik mengantrekan seluruh berkas media milik akun dan berkas DM kedua sisi ke
  `private.storage_cleanup_queue` (skema `private`, RLS default-deny), menghapus `auth.users` (cascade seluruh profil,
  konten, interaksi, dan pesan DM di kedua sisi, sambil mempertahankan `reports.snapshot`), lalu klien melakukan
  best-effort remove path milik sendiri pasca-commit, membersihkan cache memori (`clearCommunityCache`), dan `signOut`.
- Pembersihan media lokal (`npm run media:cleanup` → `scripts/cleanup-media.mjs`, hanya `127.0.0.1`/`localhost`)
  memanggil 5 fungsi internal `private.*` dan Storage API untuk mengosongkan `private.storage_cleanup_queue`, menghapus
  berkas media story kedaluwarsa lewat masa tenggang (1 jam, melewati story berstatus laporan `open`) tanpa menghapus
  baris `stories`, serta menghapus berkas yatim gagal terkirim di bucket `media`/`dm` (masa tenggang 24 jam).
- Kebijakan privasi dalam aplikasi (`app/privacy.tsx`, statis lokal di luar `Stack.Protected`) dapat dibuka dari
  Login, Register, dan Pengaturan Profil, mencatat secara jujur bahwa DM tidak terenkripsi ujung-ke-ujung dan data
  kesehatan termasuk data pribadi spesifik UU PDP.
- Teks profil dibersihkan di server (dan disalin di klien): karakter kendali dan pembalik arah ditolak, nama dan
  pencapaian harus punya karakter terlihat, huruf mirip ikut dicek untuk kata terlarang. Daftar huruf mirip dipilih
  manual, bukan seluruh tabel confusables Unicode.
- Risiko yang diterima: akun yang diblokir bisa membaca lagi nama dan bio pemblokir dengan memblokir balik (hanya bila
  sudah tahu id-nya), dan bisa menduga akun ada lewat cek ketersediaan username.
- Data kesehatan termasuk data pribadi spesifik menurut UU PDP (UU 27/2022): minta persetujuan
  eksplisit, privat secara default, sediakan hapus akun.
- Rentang usia, wellness goals, dan notifikasi hanya bisa dibaca pemiliknya.
- Berkas sertifikat disimpan di bucket privat.
- Batasi ukuran dan jenis berkas unggahan.
- Media utas dan story di bucket privat `media`, path `<uid>/...`, dibaca lewat signed URL 1 jam; foto JPEG
  maksimal 1440 px, video MP4/MOV maksimal 50 MiB. Lokasi (EXIF/GPS, kotak metadata video) dibuang di HP
  sebelum unggah; batas: telemetri GPS di dalam data video (kamera aksi, drone) belum terdeteksi.
- Media pesan pribadi di bucket privat `dm` dengan batas yang sama, hanya terbaca dua peserta, tidak bisa ditimpa.
  Pesan tidak terenkripsi ujung-ke-ujung; admin hanya membuka pesan yang dilaporkan (`private.report_queue`, jenis
  `message`).
- Penerima tetap bisa melaporkan pesan walau ada blokir (RPC `received_reportable` dan `hidden_reportable` hanya
  mengembalikan id). Risiko yang diterima: klien yang menyimpan id pesan lama bisa mencocokkannya dan tahu akun mana
  yang memblokirnya.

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
