# Tim Codex/GPT proyek now

Aturan tetap di `../CLAUDE.md`; pemetaan Codex di `../AGENTS.md`. Tidak ada konfigurasi global, trust, izin, hook, software, atau setup Claude yang diubah.

## Peluncuran

Di Orca, pilih folder `C:\KULIAH\Projek-Sanata`, buat chat Codex baru, pilih `gpt-6.2-sol` / medium. Minta membaca AGENTS.md dan CLAUDE.md. Pastikan orkestrator Claude sudah menyerahkan repo sebelum GPT menulis. Chat yang sudah terbuka sebelum setup perlu chat baru agar custom agents termuat.

CLI bundel Orca yang diverifikasi: `C:\Users\HP\AppData\Roaming\orca\agent-runtimes\codex\0.177.3\bin\codex.exe` (`codex-cli 0.177.3`). `codex` tidak ada di PATH saat verifikasi; tidak perlu instalasi atau perubahan PATH untuk memakai executable ini. Pada pembaruan Orca, periksa kembali lokasi/versinya.

```powershell
Set-Location C:\KULIAH\Projek-Sanata
$nowCodex = 'C:\Users\HP\AppData\Roaming\orca\agent-runtimes\codex\0.177.3\bin\codex.exe'
& $nowCodex --strict-config -m gpt-6.2-sol 'Baca AGENTS.md dan CLAUDE.md; tunggu brief owner.'
```

Sesudah diminta owner, prompt `$fitur <ID>` menggantikan `/fitur <ID>` Claude. Jangan menjalankan fitur hanya untuk memeriksa setup.

Security reviewer harus dipanggil dari sesi induk terpisah:

```powershell
& $nowCodex --strict-config -s read-only -a never -m gpt-6.2-sol 'Panggil custom agent security-reviewer untuk audit baca-saja pada <scope>; baca acuan dan laporkan temuan tanpa mutasi.'
```

Perintah ini memperketat sesi tersebut, tidak mengubah izin global. Jangan memasukkan sandbox_mode ke custom agent TOML: versi ini mewarisi sandbox induk. Jangan memakai bypass sandbox/hook trust. Jika proyek tidak dipercaya atau runtime meminta aktivasi izin/hook, berhenti dan tanyakan owner; jangan mengubah trust agar setup terlihat berhasil.

Keterbatasan terverifikasi: `orca bot list` dari sandbox read-only gagal EPERM membaca metadata runtime Orca, sementara shell worker utama dapat mengaksesnya. Audit tetap baca-saja dan hasilnya dikembalikan ke orkestrator utama untuk pelaporan. Jangan mengubah izin/trust sebagai solusi diam-diam; lihat SETUP-REPORT.md untuk keputusan owner yang masih diperlukan bila akses langsung dari sandbox ketat diinginkan.

| Peran | Model | Effort | Sumber domain |
|---|---|---|---|
| architect | gpt-6.2-astra | high | .claude/agents/architect.md |
| backend-dev | gpt-6.2-sol | medium | .claude/agents/backend-dev.md |
| ui-designer | gpt-6.2-sol | medium | .claude/agents/ui-designer.md |
| mobile-dev | gpt-6.2-sol | medium | .claude/agents/mobile-dev.md |
| qa-tester | gpt-6.1-sol | medium | .claude/agents/qa-tester.md |
| security-reviewer | gpt-6.2-sol | high | .claude/agents/security-reviewer.md |

Advisor (`gpt-6.3-astra` high, `.codex/agents/advisor.toml`) hanya dipanggil sesuai [docs/ADVISOR.md](../docs/ADVISOR.md).

Maksimum dua anak aktif menghemat konteks/usage. Pemilihan ini bukan klaim harga relatif; pantau usage Plus aktual lewat cara di AGENTS.md. Astra 6.3 tidak dijadikan default.

Enam skill jembatan ada di `.agents/skills` pada akar repo. Lima membaca sumber proyek `.claude/skills`; graphify membaca skill pengguna `~/.claude/skills/graphify`. Jembatan merupakan file kecil yang bisa disimpan Git, bukan junction Windows atau salinan isi skill. Graphify tetap ketergantungan mesin: di mesin baru minta owner menyediakan sumbernya bila belum ada.

## Dokumentasi format yang diperiksa

- [Custom agents dan pewarisan izin](https://learn.chatgpt.com/docs/agent-configuration/subagents)
- [Lokasi dan format skill](https://learn.chatgpt.com/docs/build-skills)

Format diverifikasi lagi secara lokal dengan `app-server --strict-config --print-startup-config` dan `debug prompt-input`. Bukti dan batas pengujian ada di `SETUP-REPORT.md` dan `verification/`.
