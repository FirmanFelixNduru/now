Selaraskan orkestra Claude di folder proyek ini dengan `Concept.md` dan `docs/`. Tahap ini hanya setup: skill, agent, dan `CLAUDE.md`. Jangan menulis kode aplikasi dulu.

Baca dulu: `Concept.md`, `docs/`, `CLAUDE.md`, `.claude/agents/`, `.claude/skills/fitur/SKILL.md`, dan gambar di `layout-reference/`. `docs/` sudah diperbarui; jika ada yang bertentangan dengan `Concept.md`, `Concept.md` yang menang dan beri tahu saya.

## 1. Pasang skill ke proyek (`.claude/skills/`)
Semuanya sudah ada di laptop ini. Salin, jangan unduh, dan jangan ubah pengaturan global.

| Skill | Sumber |
|---|---|
| `graphify` | sudah aktif di `C:\Users\HP\.claude\skills\graphify`, tidak perlu disalin |
| `impeccable` | salin seluruh folder `C:\Users\HP\.gemini\config\skills\impeccable` |
| `ponytail`, `ponytail-review` | salin dari `C:\Users\HP\.codex\.tmp\marketplaces\ponytail\skills\` (hanya skill, tanpa hooks) |
| `caveman` | buat `SKILL.md` dari `base.md`, `intensity-lite.md`, `intensity-full.md`, `safety.md` di `C:\Users\HP\.omp\plugins\node_modules\@kryoz\caveman-plugin\prompts\` |

- Salinan `impeccable` berasal dari alat lain: periksa path skrip di dalamnya (`.agent/skills/...`) dan sesuaikan ke `.claude/skills/impeccable`.
- Jika salah satu sumber tidak ada, berhenti dan beri tahu saya.

## 2. Selaraskan `CLAUDE.md`, agent, dan `/fitur`
- Ganti "Sanata" dengan **now** di semua file tersebut.
- Perbarui deskripsi proyek di `CLAUDE.md`: sosial media khusus olahraga dengan Beranda (termasuk notifikasi), Community, Search, Profil, dan label Coach/Partner. Program berbayar dan coaching ada di fase "Nanti".
- Tambahkan aturan: layar dibuat dengan data dummy dulu, baru disambungkan ke Supabase.
- `security-reviewer` juga memeriksa: label akun tidak bisa dipasang sendiri, notifikasi dan data pribadi tidak bisa dibaca orang lain, akun yang diblokir tidak bisa berinteraksi, dan unggahan media dibatasi.

## 3. Atur model, effort, dan skill
Pastikan frontmatter tiap agent berisi `model`, `effort`, dan `skills` persis seperti ini:

| Agent | model | effort | skills |
|---|---|---|---|
| `architect` | opus | high | ponytail, graphify (tambahkan tool Bash) |
| `backend-dev` | sonnet | high | ponytail, caveman, graphify |
| `ui-designer` | sonnet | medium | impeccable, caveman |
| `mobile-dev` | sonnet | medium | ponytail, impeccable, caveman, graphify |
| `qa-tester` | sonnet | medium | caveman, graphify |
| `security-reviewer` | opus | xhigh | graphify |

Orkestrator (sesi utama) memakai model **sonnet** dengan effort **medium**. Pastikan `.claude/settings.json` berisi `"model": "sonnet"` dan `"effortLevel": "medium"`, tanpa menghapus pengaturan lain di file itu.

## 4. Tulis aturan pemakaian skill di `CLAUDE.md`
- **graphify:** setelah F0 selesai, bangun graph sekali. Untuk pertanyaan tentang kode, tanya graph dulu sebelum membaca banyak file. Perbarui graph setelah tiap fitur.
- **ponytail:** membatasi jumlah kode dan dependensi. Tidak boleh memangkas validasi, RLS, penanganan error, aksesibilitas, atau fitur di `Concept.md`.
- **impeccable:** untuk semua pekerjaan tampilan, mengikuti `docs/DESIGN.md`. Palet hitam, abu-abu, putih tidak boleh diganti. Jalankan audit sebelum fitur bertampilan dinyatakan selesai.
- **caveman:** hanya untuk brief dan laporan antar-agent. Pesan kepada saya, teks di aplikasi, dokumen, komentar kode, dan peringatan keamanan ditulis normal.
- Perintah `/fitur` tetap dipakai.

## 5. Verifikasi dan lapor
Pastikan setiap nama di `skills:` cocok dengan folder skill yang ada. Laporkan dalam bahasa Indonesia: file yang diubah, skill yang berhasil dipasang, yang gagal, "Pertanyaan terbuka" dari `docs/PRD.md`, dan apakah `layout-reference/vibemove.*` sudah ada (jika belum, ingatkan saya dan jangan mengarang isi referensi itu). Setelah itu berhenti dan tunggu saya sebelum menjalankan `/fitur F0-1`.
