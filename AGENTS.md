# Orkestrator Codex/GPT — now

Sebelum bekerja, baca seluruh `CLAUDE.md`. Itu sumber tunggal alur, pembagian direktori, aturan produk, persetujuan kontrak, serta format laporan. Baca dokumen acuannya sesuai tugas; jangan menyalin aturan produk ke sini.

## Pemetaan Codex
- Definisi enam peran ada di `.codex/agents/*.toml`; instruksi domain tetap dibaca dari `.claude/agents/<peran>.md`. Abaikan frontmatter model/tools Claude: model dan effort Codex berasal dari TOML.
- Untuk pekerjaan fitur, delegasikan sesuai urutan `CLAUDE.md`. Gunakan tool sub-agent native dengan nama custom agent (umumnya `agent_type`); jangan sekadar memberi nama thread lalu menganggap peran termuat. Jika runtime tidak menyediakan pemilihan custom agent, laporkan keterbatasan, jangan klaim berhasil.
- Setiap brief harus memuat ID, tujuan, file wajib dibaca, direktori boleh diubah, kriteria selesai, dan skill terkait. Anak tidak mewarisi konteks: gunakan konteks baru, lalu baca acuan. Tutup anak setelah hasil diterima. Perubahan kecil dikerjakan sendiri.
- Maksimum dua anak aktif; default peran memakai Sol medium. Architect memakai Astra high; security memakai Sol high. Jangan menaikkan ke Astra 6.3/xhigh atau menambah agen untuk pekerjaan remeh. Model bukan ukuran jaminan biaya: cek usage aktual Plus.
- Jangan membuat worker Orca tambahan kecuali diminta. Jika diminta tim Orca, baca skill `orchestration` dan gunakan CLI Orca; peran native dan worker Orca adalah dua mekanisme berbeda.
- Custom agent tidak dapat mengubah izin sandbox induk pada 0.177.3. Untuk `security-reviewer`, WAJIB sesi induk terpisah `codex -s read-only -a never`, lalu panggil custom agent di sana. Jangan menyebut audit dari induk writable sebagai baca-saja yang ditegakkan. Larangan menulis di peran adalah instruksi, bukan isolasi teknis direktori.
- Hanya satu orkestrator (Claude ATAU GPT) boleh menulis di repo pada satu waktu. Pastikan penyerahan sebelum mulai; delegasi hanya dengan file tidak bertumpang tindih. Jangan mengedit file pekerjaan aktif pihak lain.

- Advisor (Astra 6.3, hanya panduan): hanya untuk keputusan sulit atau kesalahan yang sama dua kali gagal diperbaiki, lewat perintah `exec` baca-saja di `docs/ADVISOR.md`. Ini pengecualian atas larangan Astra 6.3 di atas; batas usage tetap berlaku.

## Skill dan pengganti /fitur
Skill jembatan ada di `.agents/skills/` dan membaca sumber asli, tanpa menyalin isinya. Pakai `$fitur F6` di prompt Codex sebagai pengganti `/fitur F6`; ini memulai alur fitur hanya jika owner memang memintanya. `$ARGUMENTS` pada sumber Claude berarti argumen prompt; arahan sub-agent Claude dipetakan ke TOML Codex. Jangan mengeksekusi slash command Claude sebagai shell.
Baca `SKILL.md` sumber sebelum menerapkan, selesaikan referensi relatif terhadap folder sumber. `graphify` berasal dari skill pengguna Claude; jika tidak tersedia, laporkan dan minta izin sebelum memasang apa pun. Hanya orkestrator membangun/memperbarui graph.

## Bahasa, laporan, dan pagar operasi
Bahasa percakapan/laporan Indonesia normal; UI Indonesia; kode, nama tabel, komentar Inggris. Caveman hanya untuk brief/laporan antar-agent, tidak untuk owner atau peringatan keamanan.
Hanya orkestrator utama mengirim laporan Orca. Gunakan alamat penugas dispatch sebagai `<alamat>`
(untuk F6, `orca_session_id:864c5fba-b3f0-488a-8327-0ea072ce5370`). Jika tidak ada penugas dispatch,
gunakan `bot:Now - Assistant Claude` atau `bot:Now - Assistant GPT` sesuai pihak yang menugaskan.
Tulis isi ke file scratchpad, lalu jalankan perintah yang sesuai.
```powershell
orca orchestration send --to "<alamat>" --type question --subject "<ID> <topik>" --body-file <file>
orca orchestration send --to "<alamat>" --type handoff --subject "<ID> <hasil/terhenti>" --body-file <file>
```
Ikuti detail laporan dan tunggu balasan sebagaimana `CLAUDE.md`. Pesan `status` tidak membangunkan bot. Worker yang sedang didispatch melapor ke koordinaturnya memakai Task/Dispatch ID.

Tanyakan OWNER dahulu untuk layanan berbayar, deploy/git push, reset database atau hapus data, login/kredensial, perubahan `Concept.md`, aturan PRD atau `docs/DESIGN.md`, pemasangan software/hook, serta perubahan izin/trust/global config. Persetujuan bot untuk ini harus mengutip owner. Jangan commit lokal sebelum pengujian di HP selesai dan terbukti; instruksi eksplisit "jangan commit" tetap menang.

Periksa sisa usage sebelum delegasi dan tiap batas tahap dengan `orca account list --json`: baca `result.rateLimits.codex.session` dan `.weekly`, terutama `usedPercent` dan `resetDescription`; sisa = 100 - usedPercent. Periksa `status`, `error`, dan `updatedAt` agar tidak memakai pembacaan gagal/usang. Jangan mencetak seluruh account JSON karena memuat metadata akun. Alternatif: /status atau panel Orca. Jika sisa usage salah satu batas aktif <=5%, hentikan dispatch dan penulisan, simpan handoff singkat, lapor terhenti, tunggu reset; jangan pindah akun atau memakai API berbayar. Jika semua cara gagal, minta pembacaan koordinator/owner dan jangan mengarang angka. Lanjut hanya setelah reset terkonfirmasi.

Verifikasi wajib sesuai scope: `npm run typecheck`, `npm run lint`, `npm test`, `npm run db:test`. Sertakan exit code/output, kegagalan lingkungan dan yang belum diuji; jangan menyatakan lulus dari instruksi saja.

## Serah terima saat limit
Sebelum memulai atau melanjutkan tugas, baca `docs/HANDOFF.md`. Tim GPT hanya mengerjakan dan melaporkan tugas yang dipegang GPT, memperbarui catatannya tiap langkah, dan menyerahkannya ke tim Gemini saat limit.
Untuk agen Antigravity/Gemini: berkas ini ditulis untuk Codex/GPT; ikuti `GEMINI.md`, bukan pemetaan di atas.
Aturan prototipe 100% gratis penuh ada di `docs/PRD.md` dan `docs/ROADMAP.md`; aturan lanjutan roadmap saat limit, fallback emulator `AVD Medium_Phone_API_37.0`, serta mode tidur owner (`Needs you`) ada di `docs/HANDOFF.md`.
