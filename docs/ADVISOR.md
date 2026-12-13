# Advisor (tim Claude, GPT, dan Gemini)

Berkas ini satu-satunya sumber aturan advisor. Advisor memberi panduan; yang mengerjakan tetap peran biasa.

## Kapan dipanggil

Hanya salah satu dari dua ini:
1. Ada keputusan sulit: pilihan yang mahal dibalik (skema data, RLS, auth, arsitektur) dan dokumen acuan tidak menjawabnya.
2. Kesalahan yang sama sudah **dua kali** gagal diperbaiki.

Bukan untuk review rutin. Hanya orkestrator yang memanggil; sub-agent yang mentok melapor ke orkestrator.

Advisor tidak menggantikan persetujuan owner. Hal di daftar "Tanyakan user dulu" (`CLAUDE.md`) tetap ditanyakan ke owner.

## Batas panggilan

- Satu panggilan per masalah. Terapkan panduannya sekali.
- Masih gagal: langsung tanyakan owner (semua tim).

**Eskalasi ke Fable 5.2: NONAKTIF** (owner, 14 Des 2026: "Tidak, cukup Opus dulu"). Fable butuh usage credits berbayar. Aktif lagi hanya setelah owner sendiri mengaktifkan kredit dan mengatakannya; saat itu tim Claude boleh naik ke Fable sekali, sebelum ke owner, untuk masalah yang "sangat sulit".

**Sangat sulit** (hanya tim Claude, hanya bila eskalasi sudah aktif) berarti kedua syarat ini terpenuhi:
1. Panduan Opus sudah diterapkan dan masih gagal, **atau** Opus sendiri menulis `Keyakinan: rendah`.
2. Masalahnya punya salah satu sifat: menyangkut RLS/auth/keamanan; berisiko kehilangan data atau sulit dibatalkan; melintasi minimal dua lapisan (database, klien, native); atau tidak deterministik (race, muncul kadang-kadang).

## Brief (hemat token)

Kirim ringkasan padat, bukan riwayat percakapan atau isi berkas utuh:
- Peran: "Kamu advisor, bukan orkestrator. Ikuti `docs/ADVISOR.md`."
- Masalah atau keputusan yang diminta (ID fitur).
- Yang sudah dicoba dan hasilnya.
- Potongan error yang menentukan.
- Berkas terkait (path lengkap, rentang baris).

## Aturan jawaban advisor

- Hanya baca. Jangan menulis atau mengubah berkas, menjalankan tugasnya, menjalankan tes/database/Metro/HP, membuat sub-agent, atau mengirim pesan ke bot.
- Baca hanya berkas yang perlu. Tidak perlu membaca seluruh `CLAUDE.md` atau dokumen acuan.
- Jawab ringkas (sekitar 300 kata), dalam bahasa Indonesia: **diagnosis**, **langkah**, **risiko**, **cara membuktikan**, dan `Keyakinan: tinggi|sedang|rendah`.
- Info di brief kurang: sebutkan yang dibutuhkan, jangan menebak.

## Cara panggil

| Tim | Model / effort | Baca-saja ditegakkan oleh |
|---|---|---|
| Claude | `claude-opus-5-5` / high (Fable nonaktif) | daftar alat: Read, Grep, Glob |
| GPT | `gpt-6.3-astra` / high | sandbox `read-only` |
| Gemini | `gemini-4-carbon` / high | tidak ditegakkan penuh (lihat Gemini) |

### Claude
Panggil tool Agent dengan `subagent_type: "advisor"` (`.claude/agents/advisor.md`). Jangan memakai `fork` (mewarisi model dan seluruh konteks).

Eskalasi nonaktif: jangan memakai `model: "fable"`. Bila sudah diaktifkan owner: panggilan yang sama ditambah `model: "fable"` (`claude-fable-5-2`). Per 14 Des 2026 akun ini menolaknya (429, butuh usage credits).

### GPT
Induk terpisah, supaya sandbox benar-benar `read-only` (`$nowCodex` seperti di `.codex/README.md`):

```powershell
& $nowCodex -a never exec --strict-config --sandbox read-only -c 'approval_policy="never"' -m gpt-6.3-astra -c 'model_reasoning_effort="high"' --json $brief > $advisorLog
```

Sandbox membatasi perintah shell dan berkas; larangan aksi eksternal (MCP) tetap berupa instruksi.

Peran native `advisor` (`.codex/agents/advisor.toml`) mewarisi sandbox induk. Pakai hanya dari induk `read-only`; dari induk writable baca-saja **tidak** ditegakkan.

### Gemini
Field `model` di berkas agen hanya menerima tier, jadi Carbon dipilih lewat flag pada peluncuran terpisah, dari folder proyek:

```powershell
agy --agent advisor --model gemini-4-carbon --effort high --mode plan -p $brief
```

Jangan memanggil advisor lewat `invoke_subagent`: modelnya akan ikut induk. Advisor tidak bisa mencari atau melihat daftar folder, jadi brief harus memuat path lengkap.

Baca-saja **tidak ditegakkan penuh**: daftar alat menghilangkan alat tulis berkas dan shell, tetapi `agy` tetap memberi `call_mcp_tool` dan `manage_task`, jadi server MCP yang aktif (mis. Playwright) masih bisa dipanggil. Larangannya berupa instruksi; efek `--mode plan` belum diuji.
