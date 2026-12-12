# Arah desain — now

Minimalis ala Instagram. Dasarnya hitam, abu-abu, dan putih. Warna tambahan hanya untuk kartu
instruktur di Beranda (oren/gradient) dan kartu profil di Search (berwarna); selain itu warna lain
hanya berasal dari foto dan video pengguna. Nilai warna kartu ditetapkan di
`docs/contracts/F0-2.md`.

## Token
- background `#FFFFFF`, surface `#F5F5F5`, border `#E5E5E5`
- text `#0A0A0A`, textMuted `#666666`
- tombol utama: latar `#0A0A0A`, teks `#FFFFFF`
- radius kartu 16 (kartu instruktur besar di Beranda 24), avatar bulat; spasi kelipatan 4
- Tema terang dulu; token disusun agar tema gelap mudah ditambahkan.
- Status (error, label, belum dibaca) dibedakan dengan ikon dan teks, bukan warna.

## Referensi tata letak
Ambil susunannya saja, bukan warnanya. Warna kartu mengikuti token, bukan file referensi.

| File di `layout-reference/` | Yang ditiru | Dipakai di |
|---|---|---|
| Figma "FINAL 1 MOCK UP", bingkai 06 Beranda (22:493) | gaya poster: sapaan sangat besar, kartu instruktur besar dan deretan geser | Beranda |
| `Search.jpeg` | satu kartu profil besar lalu grid dua kolom, jumlah follower | Search (grid) |
| `Profile.jpg` | kartu statistik dan grafik batang | Profil (smartwatch, streak) |

Referensi VibeMove (tautan di `Concept.md`) belum bisa dibuka otomatis. Simpan screenshot-nya
sebagai `layout-reference/vibemove.png`.

## Navigasi bawah
Beranda · Community · [+ Utas] · Search · Profil

## Rasio media
Permintaan owner: "rasio video tidak langsung menyesuaikan dengan lebar layar sehingga terlihat sangat kecil
(hal ini juga berlaku di bagian utas video, seharusnya lebar/panjang card video nya mengikuti dari rasio
video/foto yang di upload)".

## Komponen khusus
- **Label akun:** pil kecil berikon di samping nama, "Coach" dan "Partner".
- **Lonceng notifikasi:** di kanan atas Beranda dengan penanda angka belum dibaca, membuka daftar
  notifikasi. Acuan layar Notifikasi: mockup utama "Notifikasi" (Figma 1:372).
- **Community:** feed mengikuti FINAL 1 "07 Community" (Figma 23:1216); detail utas dan tulis utas
  mengikuti mockup utama Community (Figma 1:577).
- **Search:** sebelum mengetik tampil grid pilihan profil; saat mengetik tampil daftar mirip
  Threads dengan tombol follow.
