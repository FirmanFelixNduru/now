# PRD — now

Sumber utama: `Concept.md`. Jika dokumen ini berbeda dengan `Concept.md`, `Concept.md` yang menang.

## Visi
Sosial media khusus olahraga: orang membagikan life update olahraga, mengenal instruktur, dan
saling mengikuti. Bukan aplikasi konsultasi dokter dan bukan sekadar pencatat kesehatan.

## Pengguna
- **User** — posting, story, like, balas, follow, cari profil.
- **Coach / Personal Trainer** — sama seperti user, ditambah label khusus; berbagi program lewat posting.
- **Admin** — memberi label, verifikasi sertifikat, moderasi.

## Label akun
- **Coach** — sertifikasi sudah diperiksa admin.
- **Partner** — bekerja sama dengan now.
- Satu akun bisa punya keduanya. Hanya admin yang bisa memberi atau mencabut label.
- Label tampil di samping nama: posting, story, search, profil, daftar instruktur.

## Halaman
### 1. Login dan Register
Aturan akun:
- Username 3–30 karakter: huruf kecil, angka, titik, dan garis bawah; tidak diawali atau diakhiri
  titik, tidak ada dua titik berurutan.
- Kata sandi 8–72 karakter.
- Username dan nama tampilan tidak boleh memuat kata coach, partner, admin, official, atau verified.
  Pengecualian: kata "badminton" boleh, walaupun memuat "admin"; kata terlarang lain di teks yang sama
  tetap ditolak.
- Peniruan kata-kata itu dengan huruf yang mirip juga ditolak (misalnya huruf alfabet lain, huruf
  beraksen, atau karakter tak terlihat). Nama biasa beraksen atau beraksara lain tetap boleh.
- Belum ada reset kata sandi lewat email dan verifikasi email (menghindari layanan berbayar).
- Pesan "email sudah terdaftar" tetap ditampilkan.
- Persetujuan privasi dan batas usia diputuskan sebelum rilis.

### 2. Onboarding personalisasi (opsional, bisa dilewati)
Profil dasar dan rentang usia · aktivitas dan olahraga pilihan · wellness goals · topik diminati.

### 3. Beranda
- Sapaan "Good Morning / Good Afternoon (nama depan)"; "Good Evening" untuk malam. Nama depan = kata
  pertama nama tampilan.
- Pilihan instruktur (data dummy dulu): satu kartu besar (nama, label, olahraga, sertifikasi), lalu
  kartu kecil yang digeser ke samping (nama, olahraga).
- Notifikasi: ikon lonceng di kanan atas dengan penanda jumlah belum dibaca (angka, bukan hanya
  warna); isinya like, follow baru, dan balasan.
- Suka dikelompokkan per utas lintas hari. Pelaku terbaru yang terlihat mewakili grup dan suka baru
  membuat grup kembali belum dibaca. Membatalkan suka atau follow menghilangkan notifikasinya.
  Mengulangi tindakan setelah pembatalan membuat notifikasi baru.
- Blokir di salah satu arah menyembunyikan notifikasi terkait. Suka dan balasan yang masih tersimpan
  kembali dengan status baca semula jika semua blokir dibuka. Notifikasi follow lama tetap hilang.
- Suka, follow, dan balasan utas mulai dicatat sejak F6-1 aktif. Balasan story lama yang masih
  tersimpan masuk dengan waktu pengiriman asli dan status belum dibaca.
- Ketuk suka atau balasan utas untuk membuka detail utas. Balasan utas menampilkan kutipan hingga
  100 karakter. Ketuk follow untuk membuka profil pelaku. Aksi Ikuti balik tetap terpisah.
- Balasan story tampil lengkap langsung dalam daftar privat penerima, maksimal 500 karakter,
  termasuk setelah story melewati 24 jam selama balasannya masih tersimpan.
- Aktivitas yang tiba saat daftar terbuka masuk ke “Belum dibaca” dan ditandai dibaca setelah
  ditampilkan saat layar aktif. Penanda angka tetap mencakup aktivitas baru yang belum ditampilkan.

### 4. Community
- Feed mirip Threads: teks, foto, video.
- Upload utas.
- Story life update (usulan: hilang setelah 24 jam).
- Balasan story hanya terkirim ke pembuat story (muncul di notifikasinya), tidak tampil ke orang lain,
  dan bukan fitur chat.
- Semua pengguna bisa posting life update olahraga dan berbagi program.
- Like, balas, follow.
- Feed berisi semua utas dari semua akun, terbaru dulu. Story yang tampil adalah semua story aktif.
- Follow hanya terlihat oleh kedua pihak. Jumlah pengikut dan mengikuti hanya tampil di profil sendiri; daftar pengikut
  tidak ada.
- Batas media: foto JPEG maksimal 1440 px; video MP4/MOV maksimal 50 MB, tanpa batas durasi. Lokasi dibuang di HP
  sebelum unggah.
- Belum ada hapus utas, balasan, atau story sendiri; moderasi lewat Studio.
- Balasan story baru terbaca oleh pembuatnya setelah notifikasi tersedia (F6-1).
- Pesan pribadi (DM, F3-5): antara dua akun, berisi teks, foto, dan video. Ikon pesan di kanan atas
  Community dengan jumlah belum dibaca, seperti lonceng di Beranda. Balasan story tetap terpisah.
  - Semua akun boleh mengirim pesan ke akun lain, kecuali bila ada blokir di arah mana pun. Percakapan baru dimulai
    dari tombol "Kirim pesan" di profil akun lain.
  - Penerima bisa melaporkan pesan dengan enam alasan yang sama. Admin hanya membuka pesan yang dilaporkan.
  - Penerima tetap bisa melaporkan pesan yang pernah diterimanya walau ada blokir di arah mana pun; isi pesan tetap
    tidak ditampilkan lagi. Konfirmasi blokir di percakapan punya pilihan "Laporkan dan blokir".
  - Bila pengirim memblokir lebih dulu, kotak masuk penerima menampilkan satu baris "Percakapan tidak tersedia",
    tanpa nama dan isi, dengan tombol "Laporkan pesan terakhir".
  - Tidak ada tanda "dibaca" untuk pengirim. Angka di ikon Pesan = jumlah pesan belum dibaca (99+).
  - Belum ada hapus atau tarik pesan. Hapus akun menghapus pesannya di kedua sisi.
  - Teks maksimal 500 karakter, satu foto atau satu video per pesan, 30 pesan per menit dan 500 per 24 jam per akun.
  - Pesan tidak terenkripsi ujung-ke-ujung (admin secara teknis bisa membacanya); dicatat di kebijakan privasi
    sebelum rilis.
  - Pesan baru muncul lewat pengecekan berkala (5 detik) di percakapan yang terbuka. Berkas yang gagal terkirim
    dibersihkan di F8-1.

### 5. Search
- Hanya mencari nama dan membuka profil, mirip Threads.
- Sebelum mengetik: tampilkan pilihan profil, maksimal 9, akun berlabel dulu lalu akun terbaru.
- Kartu pilihan tanpa jumlah pengikut (diganti olahraga favorit).
- Cari minimal 2 huruf, maksimal 20 hasil. Diri sendiri tidak muncul di hasil cari.
- Profil orang lain berisi nama, username, label, bio, olahraga favorit, pencapaian, utas akun itu, Ikuti, Blokir, dan
  Laporkan akun.

### 6. Profil pribadi
- Bio, olahraga favorit, pencapaian (contoh: "JRF Marathon 2025 Finisher").
- Streak.
- Connect smartwatch: steps, kalori terbakar, exercise.
  Sebelum terhubung, kartu hanya menampilkan ajakan menghubungkan Health Connect tanpa angka contoh.
- Utas milik sendiri (teks, foto, video).
- Settings dan notifikasi: pengaturan notifikasi di Profil memuat tiga sakelar kategori (Suka, Pengikut baru, dan Balasan utas/story), semuanya aktif secara bawaan, untuk pemberitahuan HP saat push tersedia nanti (F7-1); lonceng Beranda tetap memuat seluruh aktivitas.
- Pencapaian berupa teks bebas, maksimal 10 baris dan 80 karakter per baris, tidak diverifikasi admin.
- Nama tampilan bisa diubah; username tidak bisa diubah.
- Kata coach, partner, admin, dan sejenisnya boleh di bio dan pencapaian; larangannya hanya untuk username dan nama
  tampilan.

## Aturan produk
- **Prototipe 100% gratis penuh (aturan resmi owner):** Seluruh proses pengembangan prototipe hingga aplikasi bisa dipasang dan digunakan di HP harus **gratis penuh** — tanpa layanan berbayar, tanpa akun Apple Developer (US$99/tahun) dan tanpa kebutuhan iPhone, serta tanpa biaya pendaftaran Google Play (US$25). Pemasangan prototipe memakai jalur gratis (direct install / APK Android); layanan server gratis (bila dipakai nanti) tetap membutuhkan persetujuan dan akun owner.
- Konten hanya seputar olahraga. Konten di luar itu bisa dilaporkan dan diturunkan.
- Lapor dan blokir wajib ada sebelum rilis ke toko aplikasi.
- Lapor: utas, balasan, dan story, dengan satu dari enam alasan (Bukan tentang olahraga · Spam atau
  penipuan · Pelecehan atau ujaran kebencian · Konten seksual · Kekerasan atau berbahaya · Lainnya),
  tanpa kolom teks. Maksimal 20 laporan per hari per akun.
- Lapor akun: enam alasan yang sama, batas 20 per hari bersama laporan konten. Belum ada kabar ke pelapor atau sanksi
  akun. Akun boleh dilaporkan lagi oleh pelapor yang sama setelah laporan sebelumnya ditangani admin.
- Pemblokir bisa "Laporkan akun" dari profil yang ia blokir; kontennya tetap tersembunyi.
- Saat akun dilaporkan, server menyimpan salinan nama, bio, pencapaian, dan olahraganya sebagai bukti. Salinan itu
  hanya terlihat admin dan ikut terhapus bersama laporannya.
- Blokir: yang diblokir tidak diberi tahu; konten dan profil pemblokir hilang baginya. Follow di antara
  keduanya terhapus dan tidak kembali saat blokir dibuka. Suka dan balasan lama tetap disimpan, dan
  balasannya disembunyikan.
- Risiko yang diterima: akun yang diblokir bisa membaca lagi nama dan bio pemblokir dengan memblokir balik (hanya bila
  sudah tahu id-nya), dan bisa menduga sebuah akun ada lewat cek ketersediaan username.
- Instruktur di Beranda tetap data dummy; teks sertifikasinya diputuskan nanti.
- Streak: jumlah hari berturut-turut dengan minimal satu utas atau story milik sendiri (story tetap dihitung setelah
  kedaluwarsa). Hari berganti pukul 00.00 WIB untuk semua akun. Bila hari ini belum ada, yang tampil hitungan sampai
  kemarin dengan pengingat. Hanya tampil di profil sendiri sebagai satu kartu sederhana. Sesi exercise ikut dihitung
  setelah data smartwatch asli tersedia (F7); data dummy tidak dihitung.

## Nanti (di luar versi pertama)
Program terstruktur gratis/berbayar (pre-marathon, pre-competition), coaching 1-on-1 berbayar,
halaman komunitas milik coach, ulasan instruktur, chat selain pesan pribadi dua akun (mis. grup), live
streaming, reward.

## Pertanyaan terbuka
1. `Concept.md` menulis notifikasi "like, notifikasi, dan follow". Apakah "notifikasi" kedua
   maksudnya komentar/balasan?
2. Apakah satu utas boleh berisi beberapa posting bersambung?
3. Program berbayar dan coaching 1-on-1: tetap menyusul, atau masuk versi pertama?
