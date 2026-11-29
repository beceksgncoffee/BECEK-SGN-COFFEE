# QRIS dengan AirPay: menyimpan API key dan memasangnya

Panduan ini untuk **AirPay Payment Gateway (ShopeePay Indonesia)**, metode `qris`. Jika yang Anda maksud AirPay yang lain
(misalnya AirPay India yang berbasis UPI), integrasinya berbeda dan paket ini tidak cocok.

## 1. Cara kerjanya (singkat)

```
Kasir (browser) ──JWT login──▶ Edge Function airpay-create ──HMAC + Secret Key──▶ AirPay /v1/checkout
        ▲                              │ simpan baris di kk_payments (pending)
        │ poll tiap 3 detik            ▼
        └────── airpay-status ◀── AirPay  ──callback──▶ airpay-webhook ──▶ kk_payments = paid
Kasir menyimpan transaksi (pay=QRIS, payRef=id pembayaran) ──▶ trigger database memeriksa: paid, jumlah sama, belum dipakai
```

- **Secret Key tidak pernah ada di browser, di `index.html`, maupun di tabel.** Hanya Edge Function yang membacanya.
- Kasir tidak bisa "memalsukan" QRIS lunas: database menolak transaksi QRIS (mode AirPay) kecuali ada pembayaran berstatus `paid`
  dari server, jumlahnya sama dengan total, dan belum dipakai transaksi lain. Tabel `kk_payments` hanya bisa ditulis oleh fungsi server.

## 2. Mengapa bukan di tabel atau di index.html

| Tempat | Aman? | Alasan |
|---|---|---|
| `index.html` / repo GitHub | **Tidak** | Publik. Siapa pun bisa membuka dan menyalin. |
| Tabel biasa (mis. `kk_settings`) | **Tidak** | Dapat dibaca semua pengguna yang login, termasuk kasir. |
| Supabase **Vault** | Bisa, tapi tidak perlu | Untuk rahasia yang dipakai dari dalam database (SQL). Kita memakai Edge Function. |
| **Edge Function Secrets** | **Ya (dipakai di sini)** | Disimpan terenkripsi di Supabase, hanya terbaca oleh kode fungsi lewat `Deno.env.get`. |

## 3. Yang Anda butuhkan dari AirPay

Setelah perjanjian komersial selesai, AirPay memberi:

1. **Client ID** dan **Secret Key** (awalnya untuk uji/sandbox).
2. **merchant_ext_id** dan **store_ext_id** (identitas merchant dan toko Anda).
3. Anda memberi AirPay **alamat callback** (langkah 7).

Mulai dari **sandbox** (`api.gw.uat.airpay.co.id`). Kredensial sandbox dan produksi berbeda.

## 4. Menyimpan API key di Supabase (Edge Function Secrets)

Daftar secret yang dibuat:

| Nama | Isi | Wajib |
|---|---|---|
| `AIRPAY_CLIENT_ID` | Client ID dari AirPay | Ya |
| `AIRPAY_SECRET_KEY` | Secret Key dari AirPay | Ya |
| `AIRPAY_MERCHANT_EXT_ID` | merchant_ext_id | Ya |
| `AIRPAY_STORE_EXT_ID` | store_ext_id | Ya |
| `AIRPAY_RETURN_URL` | Alamat halaman penutup, mis. `https://nama.github.io/repo/paid.html` (bukan alamat aplikasi) | Ya |
| `AIRPAY_ENV` | `sandbox` atau `production` (bawaan sandbox) | Disarankan |
| `AIRPAY_WEBHOOK_SIG_HEADER` | Nama header tanda tangan callback (tanyakan AirPay) | Jika berbeda dari bawaan |
| `ALLOWED_ORIGIN` | Mis. `https://nama.github.io` (membatasi CORS) | Opsional |
| `KK_SERVICE_KEY` | Secret key `sb_secret_…` | Hanya bila `SUPABASE_SERVICE_ROLE_KEY` tidak tersedia di fungsi |

`SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` disuntik otomatis oleh Supabase ke setiap Edge Function. Anda tidak perlu mengisinya.
Supabase juga tidak mengizinkan nama secret yang diawali `SUPABASE_`, karena itu nama `KK_SERVICE_KEY`.

### Cara A: lewat Dashboard (tanpa terminal)

1. Buka Supabase → project Anda → **Edge Functions** → tab/menu **Secrets**.
2. **Add new secret**, isi *Name* dan *Value*, simpan. Ulangi untuk tiap baris tabel di atas.
3. Nilai yang sudah disimpan tidak bisa dibaca lagi dari dashboard. Simpan salinannya di password manager.

### Cara B: lewat terminal (Supabase CLI), disarankan

```bash
# 1. Pasang CLI (butuh Node.js) dan masuk
npm install -g supabase        # atau pakai: npx supabase@latest <perintah>
supabase login

# 2. Dari folder repo (yang berisi folder supabase/)
supabase init                  # sekali saja, jika belum ada supabase/config.toml
supabase link --project-ref vkubzdscygzpydevhcbn

# 3. Isi rahasia
cp .env.airpay.example .env.airpay
#    edit .env.airpay, isi semua nilainya (file ini sudah di .gitignore)
supabase secrets set --env-file .env.airpay

# 4. Periksa nama-namanya (nilai tidak ditampilkan)
supabase secrets list
```

Setelah selesai, **hapus** `.env.airpay` dari komputer bersama, atau simpan hanya di tempat terenkripsi. Jangan commit, jangan kirim lewat chat.

## 5. Pasang tabel dan fungsi server

1. **SQL:** jalankan ulang `supabase/schema.sql` di SQL Editor. Aman diulang. Ini menambah tabel `kk_payments` dan pengaman transaksi QRIS.
2. **Deploy tiga fungsi** (dari folder repo):

```bash
supabase functions deploy airpay-create  --no-verify-jwt
supabase functions deploy airpay-status  --no-verify-jwt
supabase functions deploy airpay-webhook --no-verify-jwt
```

`--no-verify-jwt` dipakai karena pemeriksaan login dilakukan di dalam kode fungsi (kompatibel dengan kunci API baru Supabase),
dan karena webhook dipanggil AirPay yang tidak punya login. Webhook dilindungi tanda tangan HMAC, bukan JWT.

## 6. Daftarkan alamat callback ke AirPay

```
https://vkubzdscygzpydevhcbn.supabase.co/functions/v1/airpay-webhook
```

Saat onboarding, **tanyakan tertulis ke AirPay**, karena dokumentasi publiknya tidak menjelaskan:

1. Nama **header** yang membawa tanda tangan pada callback.
2. Apakah tanda tangan callback memakai cara yang sama dengan request (HMAC-SHA256 atas body, Base64).
3. Respons apa yang dianggap sukses (fungsi ini membalas HTTP 200 dengan `{"ok":true}`).

Isi nama header itu ke secret `AIRPAY_WEBHOOK_SIG_HEADER` bila bukan `x-airpay-req-h`. Jika tanda tangan tidak cocok, log fungsi menulis
daftar nama header yang diterima (tanpa nilainya), sehingga mudah dicocokkan.
Selama callback belum beres, pembayaran tetap terkonfirmasi lewat pemeriksaan status (polling) saat layar tunggu di kasir terbuka.

## 7. Uji di sandbox

1. Pastikan `AIRPAY_ENV=sandbox`.
2. Di aplikasi (login Pemilik): **Pengaturan → Toko → Ubah → Mode QRIS: AirPay** → Simpan.
3. Di Kasir, buat pesanan, **Bayar → QRIS → Tampilkan QRIS**. QRIS tampil langsung di layar. Lakukan pembayaran uji sesuai petunjuk sandbox AirPay.
4. Layar menunggu berubah otomatis menjadi struk. Periksa di SQL Editor:
   ```sql
   select reference_id, amount, status, paid_at, sale_id, last_event
   from public.kk_payments order by created_at desc limit 10;
   ```
5. Coba juga: batalkan pembayaran, biarkan kedaluwarsa (10 menit), dan pastikan transaksi tidak tercatat sebelum lunas.

## 8. Pindah ke produksi

1. Dapatkan kredensial produksi dari AirPay.
2. `supabase secrets set AIRPAY_CLIENT_ID=... AIRPAY_SECRET_KEY=... AIRPAY_MERCHANT_EXT_ID=... AIRPAY_STORE_EXT_ID=... AIRPAY_ENV=production`
3. Pastikan alamat callback produksi sudah didaftarkan.
4. Uji dengan transaksi kecil sungguhan, lalu cek `kk_payments`.

## 9. Mengganti atau mencabut key

- **Ganti:** jalankan `supabase secrets set AIRPAY_SECRET_KEY=nilai-baru` (atau ubah di Dashboard). Jika fungsi belum memakai nilai baru, deploy ulang.
- **Dicurigai bocor:** minta AirPay menerbitkan ulang key, ganti secret, lalu cek `kk_payments` dan dasbor AirPay untuk transaksi yang tidak dikenal.
- Cabut akses orang yang tidak lagi perlu: Supabase → Organization → Team. Siapa pun yang punya akses project dapat mengelola secret.
- Mematikan darurat: Pengaturan → Toko → Mode QRIS: Manual (kasir kembali mencatat QRIS manual).

## 10. Pemecahan masalah

Lihat log: Supabase → **Edge Functions** → pilih fungsi → **Logs** (atau `supabase functions logs airpay-create`).

| Gejala | Penyebab umum |
|---|---|
| "QRIS AirPay belum disiapkan di server" | Ada secret wajib yang belum diisi (`not_configured`; respons memuat nama yang kurang). |
| "Fungsi AirPay belum di-deploy" | Langkah deploy belum dijalankan, atau nama fungsi salah. |
| "AirPay menolak permintaan (Unauthorized)" | Client ID/Secret salah, atau memakai kredensial produksi di sandbox (atau sebaliknya). |
| `duplicate_reference_id` / `invalid_total_amount` | Kode di log AirPay: referensi dobel atau jumlah item tidak sama dengan total. |
| Pembayaran sudah lunas tapi layar terus menunggu | Cek `kk_payments.status`; cek log `airpay-status` dan `airpay-webhook`. |
| "Pembayaran QRIS belum terkonfirmasi server" saat menyimpan | Pembayaran belum `paid`, jumlah berbeda dengan total, atau sudah dipakai transaksi lain. |
| Uang masuk tapi transaksi tidak tersimpan (halaman tertutup) | Kasir akan melihat peringatan di tab Kasir. Susun ulang pesanan dengan total sama, pilih QRIS, pembayaran itu otomatis dipakai. |

## 11. Batasan dan hal yang perlu dikonfirmasi

- **Tidak diuji ke server AirPay asli** (butuh kredensial Anda). Logika diuji dengan tiruan: tanda tangan, jumlah ×100, status, webhook, dan aturan database.
- Dari dokumentasi AirPay yang tersedia publik, ini **belum jelas** dan perlu dikonfirmasi ke AirPay: header dan cara verifikasi tanda tangan callback;
  tanda tangan untuk request `GET` tanpa body (kode memakai HMAC atas teks kosong); header tanda tangan pada respons (respons tidak diverifikasi tanda tangannya,
  hanya mengandalkan TLS dan pemeriksaan jumlah).
- AirPay memakai **halaman checkout milik AirPay** (`checkout_url`). Aplikasi menanamkannya langsung di layar kasir (iframe), sehingga QRIS tampil otomatis tanpa tombol tambahan.
  Dokumentasi tidak menyediakan endpoint terpisah yang mengembalikan string QR mentah.
  **Belum bisa dipastikan** halaman checkout AirPay mengizinkan ditanam (iframe). Jika kotak QRIS kosong, kasir bisa memakai tombol *Buka di tab baru*, dan Anda sebaiknya meminta AirPay
  (a) mengizinkan domain GitHub Pages Anda menanam halaman checkout, atau (b) menyediakan API yang mengembalikan data QRIS langsung agar bisa digambar sendiri oleh aplikasi.
- Setelah bayar, AirPay mengarahkan ke `AIRPAY_RETURN_URL` di dalam kotak itu. Karena itu isi dengan `paid.html` (halaman sederhana yang ikut di paket ini).
- **Refund tidak otomatis.** Membatalkan transaksi di aplikasi tidak mengembalikan uang. Lakukan refund di dasbor AirPay.
- Batas QRIS di aplikasi: Rp 1.000 sampai Rp 10.000.000 per transaksi. Pembayaran kedaluwarsa dalam 10 menit.
- Biaya MDR QRIS ditentukan perjanjian dengan AirPay dan tidak dihitung otomatis di HPP/keuangan.
- Hanya QRIS yang terintegrasi. Metode "Transfer" tetap dicatat manual oleh kasir.
- Biaya Supabase: tiap pembayaran tertunda memanggil `airpay-status` tiap 3 detik selama layar tunggu terbuka (sekitar 200 panggilan per 10 menit).
