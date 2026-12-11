# Arah desain — now

Minimalis ala Instagram. Warna hanya hitam, abu-abu, dan putih; warna lain hanya berasal dari
foto dan video pengguna.

## Token
- background `#FFFFFF`, surface `#F5F5F5`, border `#E5E5E5`
- text `#0A0A0A`, textMuted `#666666`
- tombol utama: latar `#0A0A0A`, teks `#FFFFFF`
- radius kartu 16, avatar bulat; spasi kelipatan 4
- Tema terang dulu; token disusun agar tema gelap mudah ditambahkan.
- Status (error, label, belum dibaca) dibedakan dengan ikon dan teks, bukan warna.

## Referensi tata letak
Ambil susunannya saja, bukan warnanya.

| File di `layout-reference/` | Yang ditiru | Dipakai di |
|---|---|---|
| `Greeting-concept.jpg` | header sapaan, carousel, chip filter | Beranda |
| `Beranda.png` | kartu konten dua kolom | Beranda (instruktur) |
| `Search.jpeg` | satu kartu profil besar lalu grid dua kolom, jumlah follower, lonceng berpenanda | Search (grid), Beranda (lonceng) |
| `Profile.jpg` | kartu statistik dan grafik batang | Profil (smartwatch, streak) |

Referensi VibeMove (tautan di `Concept.md`) belum bisa dibuka otomatis. Simpan screenshot-nya
sebagai `layout-reference/vibemove.png`.

## Navigasi bawah
Beranda · Community · [+ Utas] · Search · Profil

## Komponen khusus
- **Label akun:** pil kecil berikon di samping nama, "Coach" dan "Partner".
- **Lonceng notifikasi:** di kanan atas Beranda, membuka daftar notifikasi.
- **Search:** sebelum mengetik tampil grid pilihan profil; saat mengetik tampil daftar mirip
  Threads dengan tombol follow.
