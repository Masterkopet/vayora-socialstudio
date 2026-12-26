# Panduan setup semua koneksi akun

Panduan ini membawa Anda dari nol sampai Instagram, Facebook, YouTube, TikTok, dan Google Drive tersambung ke Vayora Social Studio, lalu memastikan semuanya siap sebelum Publikasi langsung dinyalakan. Nama menu di dashboard Meta, Google, dan TikTok sering berubah. Jika namanya berbeda, cari menu dengan fungsi yang sama.

Detail tambahan per platform ada di [INSTAGRAM.md](INSTAGRAM.md) dan [YOUTUBE.md](YOUTUBE.md).

## 1. Sebelum mulai

- **Akun:** semua langkah di Studio dikerjakan oleh akun **owner** atau **admin** di **Settings**.
- **Alamat publik HTTPS:** Studio harus bisa dibuka dari internet lewat `https://studio.vayora.id`. Meta dan TikTok mengambil foto lewat tautan publik itu, dan semua login (OAuth) kembali ke alamat itu. Di server (Coolify), `APP_ORIGIN` dan `PUBLIC_BASE_URL` harus berisi `https://studio.vayora.id`.
- **Publikasi langsung tetap mati** sampai bagian 8. Selama mati, semua koneksi bisa diuji tanpa ada yang terposting.
- **Simpan rahasia dengan aman.** Token dan secret disimpan terenkripsi di server. Jangan menempelkannya di chat atau dokumen.
- **Alat bantu:** tab Instagram, YouTube, Facebook, dan TikTok punya tombol **Uji koneksi** (Instagram menampilkannya setelah akun tersambung). Tombol itu menampilkan daftar centang berisi apa yang sudah siap dan apa yang kurang. Jalankan setiap selesai satu platform.

### Alamat pengalihan (redirect URI) yang harus didaftarkan

Alamat ini harus ditulis persis, tanpa garis miring di akhir.

| Platform | Didaftarkan di | Alamat |
|---|---|---|
| Instagram (metode lanjutan saja) | Meta, Business login settings | `https://studio.vayora.id/auth/instagram/callback` |
| Facebook | Meta, Facebook Login, Valid OAuth Redirect URIs | `https://studio.vayora.id/auth/facebook/callback` |
| YouTube dan Google Drive | Google Cloud, OAuth client | `https://studio.vayora.id/auth/youtube/callback` |
| TikTok | TikTok Developers, Login Kit | `https://studio.vayora.id/auth/tiktok/callback` |

Studio juga menampilkan alamat yang tepat di tiap panel pengaturan, tepat di bawah kolom isian.

## 2. Instagram

Cara tercepat: tempel token dari dashboard Meta. App ID dan Secret tidak diperlukan.

1. Ubah akun Instagram Vayora menjadi akun **Profesional** (Business atau Creator).
2. Buka https://developers.facebook.com/, masuk, lalu **My Apps → Create App**. Pilih use case **Other**, tipe **Business**, dan hubungkan Business portfolio Vayora.
3. Buka **Instagram → API setup**.
4. Di tab **Roles**, tambahkan akun Vayora sebagai **Instagram Tester**, lalu terima undangannya di Instagram (Settings → Apps and websites → Tester invitations).
5. Di bagian **Generate access tokens**, tekan **Add account**, masuk dengan akun Vayora, lalu **Generate token** dan salin token.
6. Di Studio buka **Settings → Instagram**, tempel token di **Connect with token**, lalu tekan tombolnya. Studio memeriksa token ke Meta dan menampilkan username.

Catatan:
- Token berawalan `IGAA…` berlaku 60 hari. Studio memperpanjangnya otomatis, termasuk saat Publikasi langsung menyala. Perpanjangan mulai berjalan 24 jam setelah token disimpan, lalu tiap kali sisa umurnya kurang dari 7 hari.
- Token berawalan `EAA…` (Unified login) dipakai lewat graph.facebook.com dan tidak diperpanjang oleh Studio.
- Mengganti ke akun Instagram lain otomatis mematikan Publikasi langsung dan menjeda antrean sampai Anda meninjau ulang.

## 3. Facebook Page

Facebook hanya bisa memposting ke **Halaman (Page)**, tidak ke profil pribadi. Anda harus menjadi admin Halaman itu, atau punya akses "Buat konten".

**Masalah yang sering terjadi:** token yang ditempel dari Graph API Explorer berumur sekitar 1 jam. Token Halaman yang dihasilkan darinya ikut kedaluwarsa. Cara di bawah menghindarinya, karena Studio memakai token pengguna jangka panjang dan menyimpan token Halaman yang tidak kedaluwarsa.

### 3.1 Siapkan aplikasi Meta

1. Di https://developers.facebook.com/apps buka aplikasi Meta Vayora. Aplikasi Instagram tadi boleh dipakai, atau buat aplikasi baru bertipe Business.
2. Tambahkan use case atau produk yang memberi izin Halaman, misalnya **Manage everything on your Page** atau **Facebook Login**. Pastikan tiga izin ini tersedia:
   - `pages_show_list`
   - `pages_manage_posts`
   - `pages_read_engagement`
3. Buka **Facebook Login → Settings**. Di **Valid OAuth Redirect URIs** tambahkan `https://studio.vayora.id/auth/facebook/callback`, lalu simpan.
4. Buka **App settings → Basic** dan salin **App ID** dan **App Secret**. Ini ID aplikasi Meta, **bukan** Instagram App ID.
5. Selama aplikasi berstatus **Development**, hanya akun dengan peran di aplikasi (admin, developer, tester) yang bisa login. Itu cukup untuk Halaman milik sendiri. Aplikasi Live dengan pengguna lain butuh App Review.

### 3.2 Sambungkan di Studio

1. Buka **Settings → Facebook → Meta app for Facebook**.
2. Isi **Meta App ID** dan **App Secret**. Isi **Page ID** hanya jika akun Anda mengelola beberapa Halaman dan ingin menentukannya sekarang. Tekan **Save Meta app**.
3. Tekan **Connect with Facebook**, masuk, dan setujui izin untuk Halaman Vayora.
4. Jika akun Anda mengelola beberapa Halaman, Studio menampilkan daftar nama. Pilih Halaman Vayora.
5. Jalankan **Test connection**. Semua item harus ✓, terutama **Token does not expire** dan kedua izin Halaman.

### 3.3 Alternatif: tempel token

Di **Or paste an access token**, tempel token dari Graph API Explorer. Jika App ID dan Secret sudah disimpan, Studio menukarnya menjadi token jangka panjang. Tanpa keduanya, token tetap pendek dan Studio menampilkan tanggal kedaluwarsanya dalam warna merah.

Jika foto gagal terposting, periksa bahwa alamat publik Studio bisa dibuka dari internet. Facebook mengambil fotonya lewat tautan bertanda tangan.

## 4. YouTube Shorts

### 4.1 Google Cloud

1. Buka https://console.cloud.google.com/ dengan akun Google pemilik channel, lalu buat proyek, misalnya "Vayora Social Studio".
2. **APIs & Services → Library**: aktifkan **YouTube Data API v3**. Jika Google Drive juga akan dipakai, aktifkan **Google Drive API**.
3. **OAuth consent screen / Google Auth Platform**: pilih tipe **External**, isi nama aplikasi dan email dukungan, tambahkan scope `youtube.upload` dan `youtube.readonly` (dan `drive.readonly` untuk Drive).
4. **Publikasikan aplikasi ke status "In production".** Ini langkah yang paling sering terlewat. Selama statusnya **Testing**, Google menghapus refresh token setiap **7 hari**, sehingga YouTube tampak terputus sendiri tiap minggu. Aplikasi yang belum diverifikasi tetap bisa dipakai pemiliknya, hanya muncul layar peringatan Google.
5. **Credentials → Create credentials → OAuth client ID**, tipe **Web application**. Di **Authorized redirect URIs** tambahkan `https://studio.vayora.id/auth/youtube/callback`.
6. Salin **Client ID** dan **Client Secret**.

### 4.2 Sambungkan di Studio

1. Buka **Settings → YouTube Shorts → Google Cloud settings**.
2. Isi Client ID dan Client Secret, pilih privasi video, lalu **Save YouTube settings**. Menyimpan kredensial baru mematikan Publikasi langsung dan menjeda antrean.
3. Tekan **Connect YouTube channel**, pilih akun Google pemilik channel, dan setujui izin. Studio menampilkan nama channel.

### 4.3 Batasan dari Google

- **Audit API:** video yang diunggah lewat API dari proyek yang belum lolos *YouTube API Services audit* dikunci **private** oleh YouTube, apa pun pilihan privasinya. Studio tetap mengunggah dan mencatat "locked private" di Riwayat. Ajukan audit lewat formulir *YouTube API Services – Audit and Quota Extension* agar Shorts bisa publik.
- **Kuota:** tiap unggahan memakai kuota harian proyek (bawaan 10.000 unit). Jika habis, konten ditandai gagal dengan pesan kuota. Jadwalkan ulang untuk besok.
- **Format Short:** satu video MP4 vertikal atau persegi, maksimal 3 menit.

## 5. TikTok

### 5.1 Aplikasi TikTok

1. Buka https://developers.tiktok.com/ dan buat aplikasi.
2. Tambahkan produk **Login Kit** dan **Content Posting API**.
3. Di Login Kit, daftarkan redirect URI `https://studio.vayora.id/auth/tiktok/callback`.
4. Untuk **posting foto**, verifikasi domain Studio di **URL properties**, karena TikTok mengambil foto dari domain itu.
5. Salin **Client Key** dan **Client Secret**.
6. Jika aplikasi masih **Sandbox**: tambahkan akun TikTok Vayora sebagai **Target User**. Akun di luar daftar itu ditolak saat login.

### 5.2 Pilih mode posting

| Mode | Izin yang diminta | Hasil |
|---|---|---|
| **Kotak masuk** (bawaan) | `video.upload` | Video atau foto masuk ke inbox TikTok sebagai draft. Orang menambahkan caption dan menekan Post di aplikasi TikTok. Tidak perlu audit. |
| **Direct Post** | `video.publish` ditambah `video.upload` | Terposting langsung ke profil. Butuh review aplikasi TikTok. Sebelum diaudit, hanya akun privat dengan visibilitas "Only me" yang diizinkan. |

Mulailah dengan **Kotak masuk**. Pilih Direct Post setelah TikTok menyetujuinya. Setelah mengganti mode, tekan **Reconnect TikTok**.

### 5.3 Sambungkan di Studio

1. Buka **Settings → TikTok → TikTok developer app**, isi Client Key dan Client Secret, lalu **Save TikTok app**.
2. Tekan **Connect TikTok**, masuk, dan setujui izin.
3. Jalankan **Test connection**. Semua item harus ✓, kecuali "Direct Post approved" yang hanya dinilai jika mode Direct Post dipilih.

TikTok memperbarui akses setiap 24 jam otomatis. Koneksi berlaku sampai 365 hari, lalu perlu dihubungkan ulang. Studio memberi peringatan sebelum itu.

## 6. Google Drive (untuk Import)

Google Drive memakai klien Google yang sama dengan YouTube dan alamat pengalihan yang sama. Setelah bagian 4 selesai:

1. Pastikan **Google Drive API** aktif dan scope `drive.readonly` ada di consent screen.
2. Buka halaman **Import**. Di bagian Google Drive tekan tombol hubungkan, lalu pilih akun Google yang menyimpan file. Studio hanya membaca Drive (read-only).

## 7. Peringatan di luar aplikasi (opsional)

Agar Anda tahu langsung saat posting gagal, koneksi putus, atau token hampir habis:

1. Di **Settings → Publishing**, cari bagian peringatan (Telegram dan webhook).
2. **Telegram:** buat bot lewat @BotFather, salin token bot, lalu isi chat ID Anda.
3. **Webhook:** isi alamat https publik (Slack, Discord, n8n, atau gateway WhatsApp).
4. Setiap masalah dikirim paling banyak sekali sehari.

## 8. Daftar periksa sebelum Publikasi langsung

- [ ] Instagram: username tampil di Settings.
- [ ] Facebook: **Test connection** semua ✓ dan "Token does not expire" ✓.
- [ ] YouTube: nama channel tampil, dan **Test connection** menandai "Consent screen is In production" ✓. Jika tandanya ℹ, hubungkan ulang channel sekali agar Studio bisa memeriksanya.
- [ ] TikTok: **Test connection** semua ✓ dan mode posting sesuai yang disetujui.
- [ ] Home: tidak ada peringatan merah tentang koneksi.
- [ ] Coba satu konten per platform dengan **Post now**, lalu periksa hasilnya di platform. Gunakan materi yang sudah disetujui, karena ini posting sungguhan.
- [ ] Setelah itu nyalakan **Live publishing** di **Settings → Publishing** dan lanjutkan antrean.

Studio mengecek koneksi otomatis setiap 6 jam. Kegagalan muncul di Home dan, jika peringatan luar aplikasi aktif, dikirim ke Telegram atau webhook.

## 9. Masalah yang sering muncul

| Gejala | Kemungkinan penyebab | Perbaikan |
|---|---|---|
| Facebook "terputus" tiap beberapa jam atau hari | Token pendek dari Graph API Explorer | Pakai **Connect with Facebook** (bagian 3.2) |
| Facebook: Halaman tidak ditemukan atau izin kurang | Akun bukan admin Halaman, atau izin belum ditambahkan | Jadikan akun admin Halaman, tambahkan tiga izin, lalu hubungkan lagi |
| Facebook: pesan "Enter the Page ID" | Akun mengelola beberapa Halaman | Pilih dari daftar nama, atau isi Page ID |
| YouTube terputus tiap minggu | Consent screen masih **Testing** | Ubah ke **In production**, lalu hubungkan ulang |
| YouTube: video selalu private | Proyek belum lolos audit API | Ajukan *Audit and Quota Extension* |
| YouTube: gagal karena kuota | Kuota harian habis | Jadwalkan ulang untuk besok |
| TikTok: `invalid_scope` | Aplikasi belum disetujui untuk Direct Post | Pakai mode Kotak masuk |
| TikTok: `invalid_client` | Client Key atau Secret salah | Salin ulang dari TikTok Developers |
| TikTok: `unauthorized_client` | Aplikasi sandbox dan akun bukan Target User | Tambahkan akun sebagai Target User, atau ajukan review |
| TikTok: foto gagal | Domain belum diverifikasi | Verifikasi domain di URL properties |
| Instagram ditolak Meta | Token salah atau kedaluwarsa | Buat token baru di dashboard Meta |
| Login dialihkan lalu muncul "belum selesai" | Redirect URI salah ketik atau belum didaftarkan | Samakan dengan alamat di bagian 1, termasuk tanpa garis miring di akhir |

Setiap kegagalan login sekarang menampilkan alasannya langsung di layar, dan tercatat di **History**.

## 10. Variabel server (alternatif)

Nilai dari server menggantikan isian di dashboard. Berguna jika konfigurasi ingin dikunci di Coolify.

| Variabel | Fungsi |
|---|---|
| `APP_ORIGIN`, `PUBLIC_BASE_URL` | Alamat publik HTTPS Studio |
| `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` | Metode lanjutan Instagram |
| `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` | Meta app untuk Facebook |
| `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | Klien Google untuk YouTube dan Drive |
| `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | Aplikasi TikTok |
