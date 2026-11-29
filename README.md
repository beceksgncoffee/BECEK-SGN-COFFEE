# Becek.sgn — Kasir, Absensi, dan Manajemen Coffee Shop (Kupang, NTT)

Satu halaman web (`index.html`) dengan database Supabase, tiga peran akses, dan sinkron antar perangkat.
Deploy: GitHub Pages. Database: Supabase (Postgres). Ekspor ke Excel tersedia di Pengaturan.

## Peran

| Fitur | Pemilik | Manajer | Kasir |
|---|---|---|---|
| Kasir (jual) | ✔ | ✔ | ✔ (harga dicek server) |
| Batalkan transaksi | ✔ | ✔ | ✘ |
| Absensi (absen masuk/pulang) | ✔ | ✔ | ✔ |
| Koreksi absensi | ✔ | ✔ | ✘ |
| Tugas harian (centang) | ✔ | ✔ | ✔ |
| Laporan penjualan | ✔ | ✔ | ✔ |
| Stok, resep, opname | ✔ | ✔ | ✘ |
| HPP produk (rincian bahan, margin, saran harga) | ✔ | ✔ | ✘ |
| Keuangan | ✔ | ✔ tanpa biaya Gaji | ✘ |
| Menu, karyawan, daftar tugas | ✔ | ✔ | ✘ |
| QRIS otomatis (AirPay) | ✔ | ✔ | ✔ |
| Tarif gaji, penggajian | ✔ | ✘ | ✘ |
| Pengaturan toko (pajak, unit) | ✔ | ✘ | ✘ |
| Kelola pengguna dan peran | ✔ | ✘ | ✘ |

Aturan ini ditegakkan di database (Row Level Security), bukan hanya disembunyikan di layar.

## Pasang (sekali, sekitar 10 menit)

1. **Database.** Buka Supabase → project Anda → *SQL Editor* → tempel isi `supabase/schema.sql` → *Run*. Aman dijalankan ulang.
2. **Pengaturan Auth.** Supabase → *Authentication → Providers → Email*: aktifkan. Pilih salah satu:
   - *Confirm email* **mati**: karyawan bisa langsung masuk setelah daftar (praktis untuk toko kecil).
   - *Confirm email* **hidup**: karyawan harus klik tautan di email dulu.
   Lalu *Authentication → URL Configuration*: isi **Site URL** dengan alamat GitHub Pages Anda (`https://NAMA.github.io/REPO/`).
3. **Daftar akun Anda** di aplikasi (tab *Daftar*). Akun baru belum punya akses.
4. **Jadikan diri Anda Pemilik.** Di *SQL Editor* jalankan (ganti emailnya):
   ```sql
   update public.kk_profiles set role = 'owner' where email = 'EMAIL-ANDA@contoh.com';
   ```
   Muat ulang aplikasi. Ini satu-satunya langkah yang harus lewat SQL, supaya tidak ada orang asing yang bisa mengangkat dirinya jadi pemilik.
5. **Karyawan lain** mendaftar sendiri, lalu muncul di *Pengaturan → Pengguna dan akses* sebagai **Menunggu**. Pilih peran Kasir/Manajer, tekan *Simpan*.

## Pasang di semua perangkat (PWA)

Aplikasi bisa dipasang seperti aplikasi biasa dari browser, tanpa toko aplikasi. Harus dibuka lewat alamat **https** (GitHub Pages sudah https).

| Perangkat | Cara |
|---|---|
| Android (Chrome) | Tombol **Pasang aplikasi** di pojok atas, atau menu ⋮ → *Instal aplikasi* |
| iPhone / iPad (Safari) | Ketuk **Bagikan** → **Tambah ke Layar Utama** |
| Windows / Linux / ChromeOS (Chrome, Edge) | Ikon instal di bilah alamat, atau tombol **Pasang aplikasi** |
| Mac (Chrome, Edge) | Ikon instal di bilah alamat. Safari: *File → Tambahkan ke Dock* |

Setelah terpasang, aplikasi terbuka layar penuh dengan ikon sendiri. Tampilan cangkang bisa dibuka tanpa internet, tetapi **data dan transaksi tetap butuh internet**.
Versi baru muncul otomatis; jika ada pembaruan, muncul tombol *Muat ulang*.

## QRIS otomatis dengan AirPay

Lihat **[docs/AIRPAY.md](docs/AIRPAY.md)**: cara menyimpan API key dengan aman di Supabase (Edge Function Secrets), deploy fungsi, webhook, uji sandbox, dan produksi.

## Deploy ke GitHub Pages

1. Buat repo, unggah seluruh isi folder ini (`index.html`, `paid.html`, `manifest.webmanifest`, `sw.js`, `icons/`, `supabase/`, `docs/`, `.github/`, `README.md`).
2. Repo → *Settings → Pages → Build and deployment → Source: GitHub Actions*.
3. Push ke branch `main`. Alamat situs muncul di tab *Actions*.

URL project dan kunci publishable sudah tertanam di bagian atas skrip `index.html` (`CONFIG`).

## Keamanan — penting

- Kunci `sb_publishable_…` memang boleh publik. **Jangan pernah** menaruh kunci `service_role` / `secret` di repo atau di `index.html`.
- Jangan dimatikan: Row Level Security pada tabel `kk_*`. Itu satu-satunya pagar data.
- Peran tidak bisa diubah dari klien. Hanya pemilik, lewat fungsi `kk_set_role`, dan pemilik terakhir tidak bisa diturunkan.
- Penjualan divalidasi di server: kasir hanya bisa menjual dengan harga menu yang berlaku dan total yang cocok. Kasir tidak bisa mengedit atau menghapus transaksi.
- Jika memakai email tanpa konfirmasi, siapa pun yang tahu alamat situs bisa membuat akun, tetapi akunnya tidak bisa melihat atau menulis data apa pun sampai Pemilik memberi peran.

## Multi perangkat

- Perubahan di satu perangkat muncul di perangkat lain dalam hitungan detik (Supabase Realtime). Indikator *Tersambung* di pojok atas menunjukkan statusnya.
- Saat tab kembali dibuka atau internet pulih, data dimuat ulang otomatis.
- Satu akun boleh dipakai di beberapa perangkat sekaligus. Disarankan satu akun per orang agar jejak siapa-mengubah-apa jelas (`updated_by` tersimpan di database).

## Batasan yang perlu diketahui

- **Tidak ada antrean offline.** Tanpa internet, transaksi baru gagal tersimpan dan aplikasi memberi tahu. Jangan pakai untuk lokasi tanpa sinyal.
- Nomor struk dibuat per perangkat. Dua kasir yang menjual pada detik yang sama bisa mendapat nomor sama (id transaksi tetap unik).
- Hanya data 62 hari terakhir yang dimuat (penjualan, absensi, stok masuk/keluar, biaya). Data lama tetap di database; ekspor bulanan dulu bila perlu arsip.
- Kasir secara teknis bisa membaca daftar menu beserta HPP, stok, dan karyawan (termasuk hash PIN absen) lewat API. PIN absen hanya mencegah salah ketuk, bukan pengaman kuat.
- Kasir bisa mengubah baris absensi (diperlukan untuk absen pulang), dan bisa memberi diskon sampai 100% pada transaksinya sendiri. Gunakan laporan untuk memantau.
- Manajer tidak melihat biaya kategori *Gaji*, jadi laba bersih di layarnya belum dikurangi gaji.
- Versi Google Apps Script / Google Sheets dari percakapan sebelumnya **tidak dipakai lagi** di paket ini. Data tetap bisa diekspor ke Excel (.xlsx) dari Pengaturan, dan dibuka di Google Sheets.

## Catatan teknis

- Tiap jenis data = satu tabel `kk_*` berisi dokumen JSON (`id`, `data`). Gaji karyawan dipisah ke `kk_staffpay` agar hanya Pemilik yang bisa membacanya.
- Library: supabase-js 2.97.0 (jsDelivr, cadangan unpkg) dan SheetJS 0.18.5 (cdnjs).
- Skema SQL diuji di PostgreSQL 16 dengan 37 skenario hak akses per peran. Antarmuka diuji dengan klien Supabase tiruan. **Belum diuji langsung ke project Supabase Anda** (tidak terjangkau dari lingkungan pembuatan). Lakukan uji singkat setelah pasang: daftar, jadikan pemilik, buat satu akun kasir, jual satu transaksi.
