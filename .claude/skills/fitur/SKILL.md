---
name: fitur
description: Mengerjakan satu item roadmap now lewat tim sub-agent. Pakai /fitur <ID>, misalnya /fitur F1-2.
---
Item yang diminta: $ARGUMENTS
Jika kosong, ambil item pertama di `docs/ROADMAP.md` yang belum dicentang.

Jalankan "Alur satu fitur" di `CLAUDE.md`, dengan mendelegasikan ke sub-agent di `.claude/agents/`.
Pengecualian untuk F0-1 (scaffold): kerjakan langsung di sesi utama, tanpa kontrak.

Jangan mengerjakan item fase "Nanti" tanpa permintaan user.
Graph: setelah F0 selesai bangun sekali (`/graphify .`), sesudah itu perbarui tiap fitur (`/graphify . --update`).

Setelah selesai, laporkan ke Now - Assistant (lihat `CLAUDE.md`): apa yang dibuat, hasil verifikasi,
hal yang belum diuji, item berikutnya.
