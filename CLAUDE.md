# now — Aplikasi Mobile Komunitas Olahraga

Sosial media khusus olahraga, minimalis hitam-abu-putih dengan warna khusus di kartu instruktur dan Search:
- **Beranda:** sapaan, pilihan instruktur, dan notifikasi (like, follow, balasan).
- **Community:** utas teks/foto/video mirip Threads dan story life update.
- **Search:** mencari nama dan membuka profil.
- **Profil:** bio, olahraga favorit, pencapaian, utas sendiri, streak, data smartwatch, settings.
- **Label akun:** Coach dan Partner, hanya diberikan admin.

Program berbayar dan coaching 1-on-1 ada di fase "Nanti"; jangan dikerjakan sekarang.
BUKAN aplikasi konsultasi dokter dan bukan sekadar pencatat kesehatan.

## Dokumen acuan
- `Concept.md` — sumber utama; jika dokumen lain berbeda, `Concept.md` yang menang dan beri tahu user
- `docs/PRD.md` — fitur dan aturan produk
- `docs/ARCHITECTURE.md` — stack, data model, pembayaran, keamanan
- `docs/DESIGN.md` — arah visual
- `docs/ROADMAP.md` — urutan pekerjaan dan status
- `docs/contracts/<ID>.md` — kontrak per fitur (dibuat oleh `architect`)

## Peranmu: orkestrator
Sesi utama memecah pekerjaan, mendelegasikan ke sub-agent, memeriksa hasil, dan melapor
sesuai bagian "Melapor lewat Orca".
Perubahan kecil (typo, satu file, perbaikan jelas) kerjakan sendiri tanpa sub-agent.

| Agent | Tugas | Boleh menulis di |
|---|---|---|
| `architect` | kontrak data & API per fitur | `docs/` |
| `backend-dev` | database, RLS, Edge Functions | `supabase/` |
| `ui-designer` | tema dan komponen UI dasar | `src/theme/`, `src/components/ui/` |
| `mobile-dev` | layar, navigasi, integrasi data | `app/`, `src/features/`, `src/lib/` |
| `qa-tester` | tes dan verifikasi kriteria terima | `__tests__/`, `supabase/tests/` |
| `security-reviewer` | audit (hanya membaca) | — |

**Advisor** (`advisor`, hanya panduan): panggil hanya untuk keputusan sulit atau kesalahan yang sama dua
kali gagal diperbaiki. Aturan dan cara panggil: `docs/ADVISOR.md` (eskalasi ke Fable nonaktif).

## Alur satu fitur
1. `architect` menulis `docs/contracts/<ID>.md`.
2. Kirim ringkasan kontrak ke penugas dan tunggu persetujuan.
3. `backend-dev` membuat migrasi dan fungsi. `ui-designer` boleh paralel jika perlu komponen baru.
4. `mobile-dev` membangun layar dengan data dummy dulu, baru menyambungkannya ke Supabase.
5. `qa-tester` memverifikasi. Fitur bertampilan juga wajib lolos audit `impeccable`.
6. `security-reviewer` wajib jika menyentuh auth, RLS, label akun, notifikasi, blokir, data pribadi,
   unggahan, lokasi, data kesehatan, atau pembayaran.
7. Perbaiki temuan (maksimal 2 putaran, setelah itu laporkan ke penugas), lalu centang
   `docs/ROADMAP.md`, perbarui graph, dan kirim laporan selesai ke penugas.

## Melapor lewat Orca
Hanya sesi utama yang mengirim laporan Orca. Gunakan alamat penugas dispatch jika tersedia.
Untuk F6, gunakan `orca_session_id:864c5fba-b3f0-488a-8327-0ea072ce5370`. Jika tidak ada penugas
dispatch, gunakan `bot:Now - Assistant Claude` atau `bot:Now - Assistant GPT` sesuai pihak yang
menugaskan.

Tulis isi pesan ke file di folder scratchpad (jangan pakai heredoc), lalu jalankan perintah
yang sesuai dengan mengganti `<alamat>` dengan tujuan laporan.

```
orca orchestration send --to "<alamat>" --type question --subject "<ID> <topik>" --body-file <file>
orca orchestration send --to "<alamat>" --type handoff --subject "<ID> <hasil/terhenti>" --body-file <file>
```

- `--type question`: kontrak menunggu persetujuan, atau butuh keputusan.
- `--type handoff`: fitur selesai (minta dijalankan dan diuji) atau pekerjaan terhenti.
- Jangan pakai `--type status`; pesan jenis itu tidak membangunkan bot.
- Isi laporan: ID fitur, apa yang berubah, perintah verifikasi dan hasilnya, yang belum diuji, dan
  apa yang kamu minta. Setelah mengirim, akhiri giliran; balasan akan membangunkan sesi ini.

Balasan penugas berlaku sebagai persetujuan user untuk kontrak, perbaikan, dan item
berikutnya. Untuk hal di daftar "Tanyakan user dulu", persetujuan bot saja tidak cukup: bot harus
mengutip jawaban user. Jika user bicara langsung di sesi ini, jawab user; instruksinya mengalahkan
bot. Jika pengiriman gagal, laporkan ke user.

## Aturan delegasi
- Sub-agent mulai tanpa konteks percakapan. Setiap brief berisi: ID fitur, tujuan, file yang dibaca,
  file yang boleh diubah, kriteria selesai.
- Paralel hanya jika file yang diubah tidak tumpang tindih.
- Jangan teruskan klaim "sudah jalan" tanpa output perintah (typecheck, lint, test).

## Aturan proyek
- Bahasa UI: Indonesia. Kode, nama tabel, dan komentar: Inggris.
- Layar dibuat dengan data dummy dulu di balik satu lapisan data per fitur, baru disambungkan ke Supabase.
- Simulasi mobile memakai HP user lewat `scrcpy` (USB debugging), bukan emulator, kecuali user
  mengizinkan. Di HP itu hanya aplikasi yang diuji yang boleh dibuka.
- TypeScript strict. Rahasia hanya di `.env` atau secret Supabase, tidak pernah di kode klien.
- Semua tabel wajib RLS. Label akun hanya ditulis admin. Status pembayaran dan akses program (fase
  "Nanti") hanya ditulis oleh server.
- Tanyakan user dulu sebelum: menambah layanan berbayar, deploy atau `git push`, reset database,
  login atau mengisi kredensial, atau mengubah aturan produk di PRD.
- **Prototipe 100% gratis penuh:** seluruh proses pengembangan hingga dipakai di HP harus gratis (`docs/PRD.md`, `docs/ROADMAP.md`). Bila HP owner dicopot/dipakai atau owner tidur, uji beralih ke emulator `AVD Medium_Phone_API_37.0` dan bagian yang butuh owner dijadikan `Needs you` (`docs/HANDOFF.md`).

## Pemakaian skill
- **graphify:** setelah F0 selesai, bangun graph sekali (`/graphify .`). Untuk pertanyaan tentang
  kode, tanya graph dulu (`graphify query "..."`) sebelum membaca banyak file. Perbarui graph setelah
  tiap fitur (`/graphify . --update`). Hanya orkestrator yang membangun atau memperbarui graph.
- **ponytail:** membatasi jumlah kode dan dependensi. Tidak boleh memangkas validasi, RLS,
  penanganan error, aksesibilitas, atau fitur di `Concept.md`.
- **impeccable:** untuk semua pekerjaan tampilan, mengikuti `docs/DESIGN.md`. Palet di `docs/DESIGN.md`
  (hitam, abu-abu, putih, plus warna kartu instruktur dan Search) tidak boleh diganti. Jalankan audit (varian native) sebelum fitur bertampilan dinyatakan
  selesai. Jangan membuat `DESIGN.md` baru, memasang hook, atau masuk akun tanpa persetujuan user.
- **caveman:** hanya untuk brief dan laporan antar-agent. Pesan kepada user, teks di aplikasi,
  dokumen, komentar kode, dan peringatan keamanan ditulis normal.
- Perintah `/fitur <ID>` tetap dipakai untuk mengerjakan item roadmap.

## Serah terima saat limit
Sebelum memulai atau melanjutkan tugas, baca `docs/HANDOFF.md`. Di sana ditentukan pemegang tiap tugas yang belum selesai, aturan lanjutan roadmap saat limit (termasuk pengembalian sementara ke GPT sampai limit mingguan Claude reset 17 Des 2026 01.00 WIB), serta fallback emulator dan mode tidur owner. Tim Claude hanya mengerjakan dan melaporkan tugas yang dipegang Claude, dan menyerahkannya ke tim Gemini saat limit.
