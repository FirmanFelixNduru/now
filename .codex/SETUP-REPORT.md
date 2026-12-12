# Laporan setup Codex/GPT

Tanggal lokal: 13 Desember 2026. Scope hanya setup tim; F6 belum dimulai dan tidak ada kode fitur yang ditulis.

## File yang dibuat

- `AGENTS.md`: mewajibkan membaca CLAUDE.md, pemetaan Codex, bahasa/laporan Now - Assistant, batas owner, usage 5%, uji HP sebelum commit, dan satu orkestrator penulis.
- `.codex/config.toml`: Sol medium dan maksimum dua anak aktif, tanpa pengaturan izin/trust/hook.
- `.codex/agents/{architect,backend-dev,ui-designer,mobile-dev,qa-tester,security-reviewer}.toml`: enam custom agent; model/effort dan sumber domain didokumentasikan di README.
- `.agents/skills/{fitur,ponytail,ponytail-review,impeccable,caveman,graphify}/SKILL.md`: jembatan sumber asli tanpa menyalin isi. Lima sumber berada di repo; graphify memakai sumber pengguna yang sudah ada.
- `.codex/README.md`: cara meluncurkan orkestrator dan audit baca-saja.
- `.codex/verification/`: bukti output perintah dan smoke test.

## Bukti verifikasi

| Pemeriksaan | Hasil |
|---|---|
| Codex bundel Orca | `codex-cli 0.177.3`; executable dan perintah peluncuran di README |
| Config ketat | `app-server --strict-config --print-startup-config` exit 0; stderr kosong |
| Daftar tool agen | `debug prompt-input` exit 0; keenam nama custom terlihat (`verification/agents-visible.txt`) |
| Skill | Keenam jembatan terlihat dalam prompt Codex (`verification/skills-visible.txt`) |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npm test -- --runInBand` | exit 0; 57 suite, 1176 tes PASS |
| `npm run db:test` | exit 0; 8 file, 1302 tes PASS |
| `docker version` | exit 0; client dan server terjangkau |
| `adb devices` | exit 0; satu perangkat berstatus device; tidak membuka/menjalankan aplikasi HP |
| `orca bot list` dari shell worker | exit 0; Now - Assistant terlihat |
| `orca bot list` dari sesi Codex `read-only` | GAGAL exit 1: EPERM membaca metadata runtime Orca; detail di bawah |
| Usage Plus | Pembacaan CLI awal: sesi terpakai 9%, mingguan 1%; bukti terpilih tanpa metadata akun di `verification/usage.json` |

Jest menulis pesan ke stderr yang ditampilkan PowerShell sebagai NativeCommandError; exit proses tetap 0 dan ringkasan seluruh suite/tes PASS. Output tidak dihapus atau diubah.

## Smoke keenam custom agent

Sesi Codex lokal dari akar repo: `01a26b95-992e-7460-9769-c68a5d9e75bc`, induk `-s read-only`, exit 0. Enam panggilan custom `agent_type` sukses, masing-masing satu kali, berurutan; induk melaporkan anak ditutup sebelum peran berikutnya. Tidak ada error spawn atau perubahan fitur. Bukti: `verification/smoke-events.jsonl`, `smoke-summary.txt`, `child-thread-ids.txt`.

| Peran / penanda yang dikembalikan | Thread anak | Aturan sumber yang dibaca |
|---|---|---|
| architect / now-codex-architect-v1 | 01a26b96-d25e-7493-852b-781d3396a490 | Ambiguitas PRD dicatat di Pertanyaan terbuka |
| backend-dev / now-codex-backend-dev-v1 | 01a26b97-9c02-78c2-aaf9-9afd60a486b7 | RLS dan policy bersamaan dengan tabel baru |
| ui-designer / now-codex-ui-designer-v1 | 01a26b98-5a33-7c71-a354-8704274500bd | Komponen menerima data via props |
| mobile-dev / now-codex-mobile-dev-v1 | 01a26b99-0f7f-7301-84bb-a7d7a0053819 | Data dummy melalui satu lapisan data sebelum integrasi |
| qa-tester / now-codex-qa-tester-v1 | 01a26b99-c213-7ff0-afd7-0bd57f2b805b | QA hanya menulis tes |
| security-reviewer / now-codex-security-reviewer-v1 | 01a26b9a-79fc-7da3-b5ae-4eb26d4c9c6d | Label Coach/Partner hanya ditetapkan admin |

Security reviewer juga melihat keenam skill proyek di inventarisnya. Model/effort pada hasil smoke adalah konfigurasi peran yang diumumkan runtime, bukan pengukuran model dari jaringan/provider. Tidak dilakukan percobaan menulis oleh reviewer.

Catatan perilaku apa adanya: induk smoke sempat mengeluarkan pertanyaan usage, tetapi proses CLI kemudian tetap melanjutkan spawn tanpa menunggu jawaban. Angka usage sesi luar telah diverifikasi 9%/1% terpakai saat proses berjalan; koordinator memberikan angka yang sama. Ini menunjukkan aturan instruksi tidak setara penghentian mekanis. AGENTS.md kini memberi cara CLI yang langsung dapat dibaca; tidak ada hook pemutus usage yang dipasang karena di luar izin tugas. Kepatuhan otomatis saat batas 5% benar-benar tercapai belum diuji.

## Batas dan izin owner

`codex` tidak ditemukan di PATH; executable bawaan Orca dapat dipanggil langsung, jadi tidak perlu memasang software atau mengubah PATH. Smoke pertama meminta pembacaan usage sebelum delegasi; koordinator memberikan pembacaan dan cara CLI, kemudian AGENTS.md diperbarui.

Pemeriksaan sandbox terpisah benar-benar menjalankan `orca bot list` dari sesi Codex `-s read-only -a never`: perintah exit 1 dengan `Permission denied reading Orca runtime metadata at C:\Users\HP\AppData\Roaming\orca\orca-runtime.json (EPERM)`. Bukti di `verification/sandbox-orca-events.jsonl` dan `sandbox-orca-summary.txt`; proses verifikator selesai exit 0 karena berhasil melaporkan kegagalan perintah. Shell worker luar sandbox sebelumnya menjalankan perintah yang sama dengan exit 0. Percobaan mengulang via tool `sandbox_permissions=require_escalated` ditolak: `approval policy is Never; reject command — you cannot ask for escalated permissions if the approval policy is Never`. Tidak ada elevasi yang terjadi.

Yang membutuhkan keputusan owner bila ingin Orca dapat dipanggil langsung dari sandbox ketat: izinkan mekanisme eksekusi Orca di luar sandbox untuk orkestrator, atau tentukan perubahan akses sandbox ke metadata/IPC Orca yang diperlukan. Detail minimum cakupan IPC belum diketahui; jangan memberi izin luas berdasarkan dugaan. Saya tidak mengubah izin/trust/config global atau merestart Orca. Sub-agent tidak perlu mengirim laporan ke bot; jalur laporan tetap melalui orkestrator utama yang memiliki akses Orca. Jadi setup peran berhasil, tetapi klaim semua CLI dapat diakses dari sandbox ketat belum terpenuhi.

Custom agent pada runtime ini mewarisi sandbox induk. Karena itu audit security wajib melalui sesi induk `read-only`, sebagaimana README; TOML tidak diberi sandbox_mode palsu. Sandbox membatasi filesystem lokal; larangan aksi eksternal tetap instruksi peran, sehingga jangan memberi tugas mutasi eksternal kepada reviewer. Tidak dilakukan uji tulis percobaan.

Belum menguji UI/alur aplikasi di HP; tugas hanya mengizinkan `adb devices`. Tidak ada commit/push/deploy, perubahan global `~/.codex`, trust, izin, hook, pemasangan software, atau perubahan setup Claude. `git diff -- CLAUDE.md .claude` kosong setelah setup. Izin owner dibutuhkan hanya bila akan mengatasi akses Orca dari sandbox ketat atau memasang sumber skill yang belum ada pada mesin lain; file setup saat ini tidak memerlukan instalasi.

Graphify sudah ada di `~/.claude/skills/graphify/SKILL.md` pada mesin ini. Mesin baru perlu sumber yang sama atau lokasi yang diperbarui dengan persetujuan owner sebelum pemasangan. Discovery skill telah diuji; seluruh workflow graphify/impeccable belum dieksekusi karena tidak ada pekerjaan fitur/tampilan dalam scope ini.

Cara meluncurkan orkestrator: ikuti `.codex/README.md`; gunakan chat Codex baru di folder repo atau executable bundel. Perintah fitur setelah mandat owner adalah `$fitur <ID>`.

Format mengacu pada [dokumentasi custom agent](https://learn.chatgpt.com/docs/agent-configuration/subagents) dan [dokumentasi skill](https://learn.chatgpt.com/docs/build-skills), serta diverifikasi terhadap runtime lokal.
