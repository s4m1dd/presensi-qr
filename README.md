# Presensi QR dengan Transposition Cipher

Sistem presensi kuliah: dosen menampilkan QR dinamis (berganti tiap 45 detik, bisa diatur), mahasiswa memindainya.
Isi QR diacak dengan **Transposisi Kolom** (kata kunci default `UPGRIS`). Enkripsi, dekripsi,
dan kunci hanya ada di **server**.

Anggota Kelompok :
1. Muhammad Josi Pratama (24670056)
2. Dimas Subekti (24670058)
3. Affan Affandi (24670067)

## Menjalankan
Butuh Node.js 22.13 atau lebih baru (memakai SQLite bawaan Node, tanpa kompilasi).

```
npm install
npm start
```
Buka http://localhost:3000

Repo ini sudah menyertakan `presensi.db` berisi **data contoh** (bukan data mahasiswa asli), jadi bisa langsung dipakai.

## Akun demo

| Peran | Username | Password |
|---|---|---|
| Dosen | `dosen01` | `password123` |
| Mahasiswa | `24010001` … `24010005` | `password123` |

Kode aktivasi kelas contoh: **`DEMO2026`** (kelas `TIF3A`, milik `dosen01`).
Sesi contoh `TIF3A` pertemuan 1 sudah berisi beberapa presensi untuk mencoba rekap dan ekspor.

Ingin mulai dari nol? Hentikan server, hapus `presensi.db` (beserta `presensi.db-wal` dan
`presensi.db-shm` bila ada), lalu jalankan lagi — server membuat database baru secara otomatis.

## Cara pakai
1. Daftar akun **dosen** (kode dosen default: `dosen123`). Di halaman **Peserta**, dosen menampilkan **kode aktivasi** kelas dan membagikannya. Mahasiswa mendaftar dengan username = NIM, password minimal 8 karakter, dan kode aktivasi itu. Mahasiswa yang sudah punya akun bisa **Gabung kelas lain** dari halamannya.
2. Dosen login, klik **Sesi baru** di dashboard (kelas, pertemuan, mata kuliah dan ruangan opsional), proyeksikan QR.
3. Mahasiswa login, klik **Buka kamera** dan scan QR (atau tempel ciphertext manual).
4. Dosen melihat rekap langsung dan bisa **unduh CSV** per sesi.
5. Menu **Rekap** menampilkan hadir per pertemuan dan persentase (merah jika di bawah batas minimal), dengan tombol **Unduh Excel**.

## Daftar peserta, status, dan presensi manual
- **Impor peserta**: di menu Peserta, isi kode kelas lalu unggah CSV atau tempel isinya (satu baris per mahasiswa: `NIM,Nama`;
  baris judul boleh ada, pemisah koma, titik koma, atau tab). Mode *Tambah/perbarui* atau *Ganti seluruh daftar*.
  Setelah ada daftar peserta, hanya mahasiswa terdaftar yang bisa presensi lewat QR, dan rekap memuat yang belum pernah hadir.
- **Kelola akun peserta**: di tabel peserta, **Reset password** membuat password sementara (tampil sekali; berikan ke mahasiswa), dan **Nonaktifkan/Aktifkan** menahan atau memulihkan login mahasiswa. Dosen hanya bisa mengubah mahasiswa di daftar pesertanya. Nonaktif berlaku untuk akun itu di semua kelas. Keduanya tercatat di Log. Mahasiswa mengganti password sendiri lewat tautan **Ganti password** di halamannya.
- **Status**: hadir, izin, sakit, alpa. Persentase kehadiran = jumlah *hadir* / jumlah pertemuan
  (izin dan sakit dihitung terpisah, tidak dihitung hadir). Yang tidak tercatat dianggap alpa.
- **Presensi manual**: di dalam sesi, dosen bisa mengubah status siapa pun di daftar *Sudah tercatat*, tombol H/I/S/A pada daftar
  *Belum presensi*, atau kolom NIM manual (bisa untuk NIM yang belum punya akun asalkan ada di daftar peserta).
  Bisa dilakukan juga setelah sesi selesai. Catatan dosen menimpa hasil scan QR, dan dapat dikembalikan ke QR.
  Mahasiswa yang sudah dicatat manual tidak bisa scan lagi untuk sesi itu.

## Mencegah QR dititipkan ke teman
QR dilihat semua orang di kelas, jadi tidak ada sistem yang menutup celah titip QR 100%. Sistem ini
membuatnya tidak berguna atau mudah ketahuan:
- **Satu akun, satu presensi** per sesi.
- **Lokasi wajib** (default): presensi ditolak jika di luar radius kelas.
- **Batas IP kampus** (opsional, `ALLOWED_IPS`): presensi hanya diterima dari jaringan kampus.
- **Jejak presensi**: IP, jenis perangkat, ID perangkat, jarak, dan akurasi lokasi disimpan.
- **Penanda di panel dosen** dan kolom Catatan pada CSV:
  - ⚠ perangkat yang sama dipakai oleh akun lain (indikasi satu HP untuk banyak akun)
  - ⚠ akurasi lokasi tidak wajar (<= 1 m), indikasi aplikasi lokasi palsu
  - ℹ IP sama dengan akun lain (hanya informasi, karena Wi-Fi kampus sering berbagi IP)
- Dosen tetap dianjurkan membandingkan jumlah presensi di layar dengan jumlah orang di kelas.

Batasan: ID perangkat disimpan di browser sehingga bisa lolos dengan mode incognito atau browser lain, dan
lokasi browser bisa dipalsukan. Sistem menaikkan biaya dan risiko kecurangan, bukan menghilangkannya.

## Pembatasan lokasi
Saat membuat sesi, centang **Batasi presensi di sekitar lokasi saya sekarang** dan atur radius (default 100 m).
Titik kelas diambil dari lokasi browser dosen, dan akurasi GPS dosen ikut disimpan sebagai toleransi
(maks. 50 m) supaya titik acuan yang meleset di dalam ruangan tidak menolak mahasiswa yang sebenarnya hadir.
Saat scan, mahasiswa akan diminta izin lokasi; jarak dihitung dari titik kelas dengan toleransi akurasi
perangkat mahasiswa (maks. 50 m). Presensi ditolak jika melebihi radius + toleransi tersebut.
Status pembatasan jaringan kampus bisa dilihat di **Pengaturan → Jaringan kampus**.
Catatan: lokasi dari browser bisa dipalsukan dan akurasinya bergantung perangkat, jadi ini penghalang
tambahan, bukan jaminan mutlak. Lokasi butuh `localhost` atau HTTPS.

## Pengaturan (environment variable)
| Variabel | Default | Fungsi |
|---|---|---|
| PORT | 3000 | Port server |
| KEY | UPGRIS | Kata kunci transposisi kolom (huruf A-Z) |
| QR_TTL | 45 | Masa berlaku QR (detik) |
| GRACE | 10 | Toleransi keterlambatan kirim (detik), untuk HP lambat |
| REQUIRE_LOCATION | true | Sesi wajib memakai pembatasan lokasi (`false` untuk mematikan) |
| ALLOWED_IPS | (kosong) | Daftar IP atau awalan IP yang diizinkan, pisahkan koma. Contoh: `10.20.,103.12.34.56` |
| TRUST_PROXY | false | Jumlah proxy di depan server: `1` untuk satu tunnel/proxy (ngrok, nginx), `2` bila ada dua (mis. Cloudflare + nginx). `true` dianggap `1`. Kosongkan bila tidak di belakang proxy. |
| RADIUS | 100 | Radius lokasi default (meter, 20–1000) |
| MIN_HADIR | 75 | Batas minimal kehadiran (persen) |
| DOSEN_CODE | dosen123 | Kode rahasia daftar dosen |
| SESSION_SECRET | (acak tiap start) | Kunci cookie sesi; isi agar login tidak hilang saat server dimulai ulang |
| SHOW_DEBUG | true | Tampilkan plaintext dan ciphertext di panel dosen (set `false` saat produksi) |

PowerShell: `$env:KEY="SEMARANG"; npm start`
Mac/Linux: `KEY=SEMARANG npm start`

## Tes algoritma
`npm test` menjalankan tiga berkas:

- `test.js` — verifikasi contoh dari materi (INFORMATIKAOKE dengan kunci UPGRIS menjadi FIXRAXNTEOKXMOXIAK; huruf bantu memakai X) dan rumus jarak.
- `test-aturan.js` — aturan IP (normalisasi, awalan jaringan, `::1`) dan batas radius 20–1000 m, termasuk jarak yang selalu berupa angka (tidak `NaN`).
- `test-qr.js` — padding untuk kunci 2–10 huruf, 200 payload acak bolak-balik, permutasi indeks, kunci/ciphertext tidak sah, determinisme, utuhnya format `sesi|exp|nonce#`, dan gambar QR PNG yang benar-benar terbentuk.

Bisa dijalankan sendiri: `npm run test:algoritma`, `npm run test:aturan`, atau `npm run test:qr`.

## Kamera di HP
Browser hanya mengizinkan kamera pada `localhost` atau **HTTPS**. Untuk uji dari HP lewat Wi-Fi,
pakai tunnel HTTPS (mis. ngrok) atau kolom tempel manual.

## Struktur
```
server.js          API Express + SQLite bawaan Node (node:sqlite)
transposition.js   Transposisi Kolom
config.js          Pengaturan
geo.js             Hitung jarak lokasi (haversine)
ip.js              Normalisasi IP + pencocokan daftar izin
aturan.js          Batas radius lokasi (20-1000 m)
test.js            Tes algoritma
test-aturan.js     Tes aturan IP, radius, dan jarak bebas NaN
test-qr.js         Tes padding, round-trip, dan gambar QR
presensi.db        Database SQLite (sudah berisi data demo)
public/            index.html (landing), masuk.html, daftar.html, mahasiswa.html, dashboard.html, sesi.html, rekap.html, peserta.html, log.html, pengaturan.html; ui.css, landing.css, auth.css, app.css, shell.css
```

## Catatan keamanan
Transposisi saja tergolong lemah (frekuensi huruf tidak berubah). Perlindungan nyata di sistem ini datang
dari token yang dicatat di server, masa berlaku QR yang singkat, login per akun, dan satu presensi per mahasiswa
per sesi. Transposisi berperan sebagai penyamar isi QR dan bahan pembelajaran.

Sebelum dipakai untuk kelas sungguhan, ganti `DOSEN_CODE` dan isi `SESSION_SECRET`, lalu set `SHOW_DEBUG=false`
agar plaintext QR tidak tampil di panel dosen. Data demo di `presensi.db` memang publik; jangan menaruh data
mahasiswa asli di repo.

## Lisensi
MIT — lihat [LICENSE](LICENSE).
