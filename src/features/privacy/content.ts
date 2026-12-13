// Static privacy policy copy for `app/privacy.tsx`. Contract: docs/contracts/F8-1.md §4.5 & §5.2.
export type PrivacySection = {
  id: string;
  title: string;
  paragraphs: readonly string[];
  bullets?: readonly string[];
  highlight?: boolean;
};

export const PRIVACY_UPDATED_LABEL = 'Diperbarui 14 Desember 2026 · Prototipe lokal';

export const PRIVACY_SECTIONS: readonly PrivacySection[] = [
  {
    id: 'about',
    title: 'Tentang kebijakan ini',
    paragraphs: [
      'Kebijakan privasi ini berlaku untuk aplikasi sosial media olahraga now pada versi prototipe lokal.',
      'Dokumen ini menjelaskan secara jujur data apa saja yang dikumpulkan, bagaimana kami menyimpannya, siapa yang dapat melihatnya, serta cara menghapus akunmu secara permanen.',
    ],
  },
  {
    id: 'collected-data',
    title: 'Data yang kami kumpulkan',
    paragraphs: [
      'Saat kamu mendaftar dan memakai now, data yang disimpan meliputi:',
    ],
    bullets: [
      'Akun dan profil publik: username, nama tampilan, bio, olahraga favorit, pencapaian, serta label resmi akun (seperti Coach atau Partner bila ditetapkan).',
      'Data personalisasi privat: rentang usia, wellness goals, dan topik yang diminati untuk menyesuaikan pengalamanmu tanpa ditampilkan ke pengguna lain.',
      'Konten dan interaksi: utas, story 24 jam, suka, balasan, balasan story privat, daftar akun yang diikuti, dan daftar akun yang kamu blokir.',
      'Notifikasi, preferensi, dan token perangkat: catatan aktivitas interaksi di aplikasi, pilihan kategori notifikasi yang kamu aktifkan, serta token notifikasi perangkat (FCM) jika kamu mengizinkan pemberitahuan HP. Token perangkat dipakai hanya untuk mengirim pemberitahuan tanpa menyertakan teks balasan privat, dan dihapus saat kamu keluar atau menghapus akun.',
      'Foto dan video tanpa lokasi: sebelum berkas diunggah, aplikasi menghapus metadata lokasi EXIF/GPS pada foto dan kotak lokasi standar pada video langsung di perangkatmu. Namun, kamera aksi atau drone tertentu dapat menyematkan telemetri di dalam aliran video yang tidak selalu terjangkau oleh penghapusan metadata standar.',
    ],
  },
  {
    id: 'direct-messages',
    title: 'Pesan pribadi (DM)',
    highlight: true,
    paragraphs: [
      'Pesan pribadi di now tidak terenkripsi ujung-ke-ujung (end-to-end encrypted). Secara teknis administrator dapat mengakses data di server, tetapi sesuai kebijakan moderasi admin hanya membuka pesan yang dilaporkan oleh penerima.',
      'Jika kamu menghapus akun, seluruh pesan pribadi di percakapanmu ikut terhapus di kedua sisi (baik dari tampilanmu maupun lawan bicaramu).',
    ],
  },
  {
    id: 'health-smartwatch',
    title: 'Data kesehatan & smartwatch',
    paragraphs: [
      'Data langkah harian, kalori terbakar, dan menit latihan termasuk data pribadi spesifik menurut Undang-Undang Pelindungan Data Pribadi (UU No. 27 Tahun 2022).',
      'Pada build Android yang mendukung Health Connect, now hanya membaca langkah, kalori total, dan sesi olahraga setelah kamu menyetujui sambungan untuk akun ini di perangkat ini dan memberi izin Android.',
      'Ringkasan harian disimpan secara privat untuk Profil sendiri dan streak. Kamu bisa memutuskan sambungan, menghapus ringkasan dari server, dan mencabut izin baca melalui pengaturan Health Connect di Android.',
    ],
  },
  {
    id: 'moderation-reports',
    title: 'Moderasi & salinan bukti laporan',
    paragraphs: [
      'Laporan yang kamu kirim terhadap akun, konten, atau pesan bersifat rahasia dan tidak dapat dilihat oleh pengguna lain.',
      'Saat suatu akun dilaporkan, server menyimpan salinan bukti profil pada saat laporan dibuat (nama tampilan, bio, pencapaian, dan olahraga favorit) yang hanya terlihat oleh administrator untuk pemeriksaan moderasi.',
      'Salinan bukti laporan tersebut tidak ikut terhapus ketika akun terlapor dihapus, dan baru terhapus bersama baris laporannya.',
    ],
  },
  {
    id: 'media-cleanup',
    title: 'Penyimpanan media & pembersihan berkala',
    paragraphs: [
      'Foto dan video pada utas, story, dan pesan pribadi disimpan di bucket penyimpanan privat dan diakses memakai tautan bertanda tangan sementara yang berlaku selama 1 jam.',
      'Media story yang sudah kedaluwarsa (lewat 24 jam) dan berkas unggahan yang gagal terkirim dibersihkan secara berkala. Catatan tanggal story tetap disimpan selama akun aktif untuk menghitung streak olahragamu, sedangkan media story yang sedang dilaporkan tetap disimpan sampai laporan selesai ditinjau.',
    ],
  },
  {
    id: 'rights-delete-account',
    title: 'Hakmu & cara menghapus akun',
    paragraphs: [
      'Kamu dapat memperbarui nama tampilan, bio, olahraga favorit, dan preferensi notifikasi kapan saja di dalam aplikasi.',
      'Kamu juga dapat menghapus akunmu secara permanen kapan saja melalui menu Profil → Pengaturan → Hapus akun. Tindakan ini menghapus profil, data personalisasi, seluruh utas, story, interaksi, dan pesan pribadi di kedua sisi, dengan pengecualian salinan bukti laporan akun yang tetap disimpan sementara untuk keperluan moderasi.',
    ],
  },
];
