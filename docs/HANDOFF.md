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
3. Ubah pemegang kembali ke **tim asal** dan "Penulis aktif". Kembalikan hanya ke tim asal, hanya yang belum selesai. Tugas yang sudah selesai cukup dilaporkan sekali lalu dihapus.
4. Lapor ke `bot:Now - Assistant Gemini`, yang menyerahkan ke bot tim asal.

Jika tim asal belum reset walau tim lain sudah, tugas **tetap di Gemini**.

Jika Gemini sendiri hampir limit (cek `agy usage`, baris "Gemini Models"; ambang sama: 10%, paling lambat 5%): tulis laporan format "Kembali dari Gemini" (tanpa panduan), ubah status menjadi **menunggu**, lapor, berhenti. Pemegang tetap Gemini sampai tim asal mengambil kembali.

## Yang tidak boleh dilakukan Gemini

Push, deploy, rilis, reset atau hapus data, menambah layanan berbayar, login atau memasukkan rahasia, mengubah `Concept.md`, `docs/PRD.md`, atau `docs/DESIGN.md`, dan pindah fase roadmap. Semua itu ditanyakan ke owner dengan bahasa sehari-hari.

## Daftar tugas berjalan (diperbarui 14 Des 2026)

**Penulis aktif:** -

| ID | Pemegang | Tim asal | Status | Reset tim asal |
|---|---|---|---|---|
| - | - | - | Tidak ada tugas aktif di semua tim (F6-1 dan F6-2 selesai) | - |

- Tim Claude, GPT, dan Gemini: tidak memegang tugas apa pun.
- F7 ke atas: belum ditugaskan, butuh persetujuan owner.

### Catatan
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
