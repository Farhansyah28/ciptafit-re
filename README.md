# Gym Management System — Web Portal, Check-in Monitor & Telegram Alert

Portal member gym berbasis web (**PWA**) dan Backend-for-Frontend (**BFF**) yang dibuat ulang (*clean-room web client & BFF*) dari hasil **reverse engineering** aplikasi Android **`CIPTAFIT.apk`** dan panel web **`ciptafit.com`** (`monitoring.ciptafit.com`). Dibangun dengan **Go** (100% standard library, nol dependency eksternal) dan **Vanilla JS** bertema **Modern Pixel-Art Maroon**, lengkap dengan panel **Monitoring Check-in Gym** live serta bot alert **Telegram** real-time.

> **Pemberitahuan untuk Pemilik `ciptafit.com` / `CIPTAFIT.apk`:**
> Repository ini dibuat semata-mata untuk eksplorasi teknis, portofolio pembelajaran, dan akses pribadi melalui web/PWA. Tidak ada file binary `CIPTAFIT.apk`, kredensial akun, maupun data pengguna yang dipublikasikan di repository ini.
>
> Apabila pihak pemilik resmi **Ciptafit** (`ciptafit.com` / `CIPTAFIT.apk`) berkeberatan, menginginkan penyesuaian, atau meminta **takedown** atas repository ini, silakan hubungi akun GitHub saya di **[github.com/Farhansyah28](https://github.com/Farhansyah28)** atau buka issue di **[Farhansyah28/ciptafit-re/issues](https://github.com/Farhansyah28/ciptafit-re/issues)** — repository ini akan segera dihapus atau disesuaikan sesuai permintaan.

---

## Daftar Isi

- [Pemberitahuan & Takedown](#pemberitahuan-hak-cipta--permintaan-takedown)
- [Cakupan Reverse Engineering (`CIPTAFIT.apk` & `ciptafit.com`)](#cakupan-reverse-engineering-ciptafitapk--ciptafitcom)
- [Ringkasan Sistem & Cara Kerja](#ringkasan-sistem--cara-kerja)
- [Peta Halaman & Fitur (SPA)](#peta-halaman--fitur-spa)
- [Arsitektur](#arsitektur)
- [Struktur Direktori](#struktur-direktori)
- [Konfigurasi Environment (.env)](#konfigurasi-environment-env)
- [Setup Bot Alert Telegram](#setup-bot-alert-telegram)
- [Menjalankan Secara Lokal](#menjalankan-secara-lokal)
- [Deploy Docker & Homelab](#deploy-docker--homelab)
- [CI/CD GitHub Actions (Self-Hosted Runner)](#cicd-github-actions-self-hosted-runner)
- [Referensi Endpoint BFF](#referensi-endpoint-bff)
- [Keamanan & Hardening](#keamanan--hardening)
- [Pengujian & Troubleshooting](#pengujian--troubleshooting)

---

## Ringkasan Sistem & Cara Kerja

Project ini memiliki **3 komponen utama** yang berjalan dalam satu binary/container Go (`ciptafit-web`):

1. **Portal Member & PWA (`web/static/*`)**
   - Member login via **No. HP + Password** atau **Kartu Member QR** (input kode / scan kamera via `BarcodeDetector` + fallback `jsQR`).
   - Browser hanya berkomunikasi ke BFF (`/bff/*`); token API asli disimpan di **cookie HTTP-only terenkripsi AES-256-GCM** (`ciptafit_session`), bukan di `localStorage`.
   - Saat halaman di-refresh, `member_code` & `qr_code` yang tersimpan di cookie sesi otomatis di-inject kembali ke `/bff/session` dan `/bff/api/me` agar kartu QR tidak hilang.

2. **Monitoring Check-in Gym (`monitorClient` di `web/main.go`)**
   - Tidak ada tab login admin terpisah di halaman login.
   - BFF melakukan login background menggunakan sesi Laravel + CSRF token dari variabel `MONITOR_*` di `.env`, lalu membuka akses endpoint `/bff/api/gym-checkins` dan `/bff/api/gym-checkins/alerts` khusus bagi member yang sudah login.
   - Di halaman **Check-in**, terdapat tombol release berikon pixel-art (`#i-monitoring-gym`) tepat di bawah **Kartu Member Digital** untuk membuka feed check-in gym live (filter nama/kode, filter tanggal, `Hari Ini`, `Reset`, pagination) serta toast notifikasi otomatis tiap `1.5 detik` (tanpa audio/TTS).

3. **Worker Bot Telegram Real-Time (`telegramNotifier` di `web/main.go`)**
   - Saat `TELEGRAM_BOT_TOKEN` dan `TELEGRAM_CHAT_ID` diisi, goroutine di server Go melakukan polling `/api/recent-checkins` setiap **1 detik** (24/7, tidak bergantung pada browser yang sedang terbuka).
   - Poll pertama saat startup menjadi baseline (`lastID`) agar data lama tidak dikirim ulang saat restart, dilengkapi deduplikasi 5 menit.
   - Setiap check-in baru diperkaya dengan `member_code`, metode (`Scan QR`, `Face Recognition`, `Manual`), dan jam check-in dari `/attendances`, lalu dikirim sebagai pesan HTML terstruktur ke Telegram.

---

## Peta Halaman & Fitur (SPA)

Antarmuka responsif: **Desktop** memakai fixed maroon sidebar (`240px`) + sticky top bar + search global (`#global-search`); **Mobile** memakai top bar + bottom navigation 5 menu (`Home`, `Check-in`, `Program`, `Progress`, `Akun`).

| Rute Hash | Menu | Isi & Fungsi Utama | Endpoint Upstream |
| --- | --- | --- | --- |
| `#/home` | **Home** | Sapaan & tanggal, status membership + masa berlaku, QR Member Pass + `member_code`, 4 kartu ringkasan (`Total Check-in`, `Program Latihan`, `Notifikasi Baru`, `Sisa Sesi`), grafik aktivitas check-in (`7 Hari`, `4 Minggu`, `6 Bulan`), promo aktif, program aktif, dan 3 check-in terakhir (`HH:mm:ss`) | `/me`, `/checkins`, `/programs`, `/notifications`, `/promos` |
| `#/checkin` | **Check-in** | **Kartu Member Digital** (QR + kode + tombol salin), tombol release **Monitoring Check-in Gym** (feed responsif + filter + pagination), **Self Check-in** (input/scan QR gym), dan **Riwayat Check-in Saya** (`HH:mm:ss` + normalisasi metode) | `/me`, `/checkins`, `/member-scan-checkin`, `/bff/api/gym-checkins` |
| `#/programs` | **Program** | Daftar program latihan dari trainer, mulai sesi baru, selesaikan sesi aktif, dan riwayat latihan | `/programs`, `/programs/history`, `/sessions` |
| `#/progress` | **Progress** | Ringkasan metrik tubuh, target progress, dan catatan perkembangan fisik member | `/progress` |
| `#/videos` | **Video** | Katalog video panduan latihan dengan pemutar embed `youtube-nocookie.com` | `/videos` |
| `#/packages` | **Langganan & Paket** | Daftar paket membership/PT, promo, pemilihan metode pembayaran, dan checkout | `/packages`, `/promos`, `/payment-methods`, `/checkout` |
| `#/payments` | **Riwayat Pembayaran** | Daftar tagihan/invoice, info rekening/QRIS kasir, dan upload bukti pembayaran | `/payments`, `/payment-methods` |
| `#/notifications` | **Notifikasi** | Daftar notifikasi akun dengan penanda status belum dibaca | `/notifications` |
| `#/profile` | **Akun** | Info profil & upload foto profil, akses cepat ke Langganan & Paket, Riwayat Check-in, Riwayat Pembayaran, Video Latihan, Notifikasi, Bantuan & Dukungan, Install PWA, dan Logout | `/me`, `/me/photo` |

---

## Arsitektur

```mermaid
flowchart LR
  Browser["Browser / PWA"] -->|"Cookie ciptafit_session (AES-256-GCM)"| BFF["Go BFF + Static Server (:8080)"]
  BFF -->|"Bearer Token (/api/*)"| MemberAPI["Upstream Member API"]
  BFF -->|"Laravel Cookie Session (/attendances & /api/recent-checkins)"| MonitorPanel["Upstream Monitoring Panel"]
  BFF -->|"Polling 1s -> HTTPS sendMessage"| Telegram["Telegram Bot API"]
```

---

## Struktur Direktori

```text
.
├── .github/
│   └── workflows/
│       └── deploy.yml             # Pipeline auto-deploy ke self-hosted runner homelab saat push ke main
├── web/
│   ├── go.mod                     # Module Go 1.22 (stdlib only)
│   ├── main.go                    # HTTP server, CSP, cookie AES-GCM, allowlist proxy, scraper, Telegram bot
│   ├── main_test.go               # Unit test session member, parser HTML attendances, & poller Telegram
│   └── static/
│       ├── index.html             # Shell SPA, SVG sprite ikon pixel-art, & meta PWA
│       ├── styles.css             # Desain sistem maroon/putih hangat, desktop sidebar & mobile bottom-nav
│       ├── app.js                 # Router SPA, parser tanggal multi-format, chart, QR scanner, monitor UI
│       ├── sw.js                  # Service Worker offline cache shell
│       ├── manifest.webmanifest   # Konfigurasi install PWA
│       ├── icons/                 # icon.svg, icon-192.png, icon-512.png, apple-touch-icon.png
│       └── vendor/                # qrcode.js (generator QR), jsqr.js (camera scanner fallback)
├── Dockerfile                     # Multi-stage Alpine 3.21 build (non-root user 10001:10001)
├── docker-compose.yml             # Definisi service container, port mapping, env vars, & healthcheck
├── .dockerignore                  # Kecualikan .env, *.exe, .git, dan .apk dari context build Docker
├── .env.example                   # Template environment variables
├── .gitignore                     # Kecualikan .env, *.exe, dan file APK dari Git
└── README.md
```

---

## Konfigurasi Environment (.env)

Salin [.env.example](.env.example) menjadi `.env` di root proyek.

### Tabel Variabel

| Variabel | Wajib | Default | Keterangan |
| --- | --- | --- | --- |
| `PORT` | Tidak | `8082` | Port host di Docker Compose (dipetakan ke `:8080` container) |
| `ADDR` | Tidak | `:8080` | Alamat listen server Go |
| `API_BASE` | Tidak | `https://monitoring.ciptafit.com/api` | Base URL API member upstream |
| `COOKIE_SECRET` | **Ya** (`>= 16` karakter) | Secret acak sementara | Kunci AES-256-GCM cookie sesi (disarankan `32+` karakter acak agar sesi tidak reset saat restart) |
| `COOKIE_SECURE` | Tidak | `false` | `false` mendukung akses HTTP lokal/Tailscale sekaligus otomatis `Secure` bila `X-Forwarded-Proto=https`; set `true` jika hanya HTTPS |
| `TRUST_PROXY` | Tidak | `false` (`true` di Compose) | Percayai header `X-Forwarded-For` dan `X-Forwarded-Proto` dari reverse proxy |
| `MONITOR_BASE` | Tidak | `https://monitoring.ciptafit.com` | Base URL panel web monitoring |
| `MONITOR_EMAIL` | Opsional | - | Email akun panel monitoring (wajib jika aktifkan card monitoring / bot Telegram) |
| `MONITOR_PIN` | Opsional | - | PIN gym akun panel monitoring |
| `MONITOR_PASSWORD` | Opsional | - | Password akun panel monitoring |
| `TELEGRAM_BOT_TOKEN` | Opsional | - | Token bot dari `@BotFather` |
| `TELEGRAM_CHAT_ID` | Opsional | - | Chat ID user (positif) atau grup (negatif `-100...`) |
| `TELEGRAM_API_BASE` | Opsional | `https://api.telegram.org` | Override URL API Telegram (mis. untuk testing) |

### Contoh `.env`

**1. Development Lokal:**
```env
PORT=8080
ADDR=:8080
API_BASE=https://monitoring.ciptafit.com/api
COOKIE_SECRET=ganti-dengan-secret-lokal-minimal-32-karakter
COOKIE_SECURE=false
TRUST_PROXY=false
```

**2. Produksi Docker / Homelab (dengan Monitor + Bot Telegram):**
```env
PORT=8082
API_BASE=https://monitoring.ciptafit.com/api
COOKIE_SECRET=ganti-dengan-secret-acak-minimal-32-karakter-unik
COOKIE_SECURE=false
TRUST_PROXY=true

MONITOR_BASE=https://monitoring.ciptafit.com
MONITOR_EMAIL=email_panel@example.com
MONITOR_PIN=123456
MONITOR_PASSWORD=password_panel_anda

TELEGRAM_BOT_TOKEN=123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TELEGRAM_CHAT_ID=123456789
```

---

## Setup Bot Alert Telegram

1. **Buat bot via `@BotFather`**:
   - Kirim `/newbot`, masukkan nama bot dan username berakhiran `bot`.
   - Salin **HTTP API Token** yang diberikan.
2. **Dapatkan `TELEGRAM_CHAT_ID`**:
   - **Untuk Chat Pribadi (DM)**: Buka bot Anda lalu tekan **Start** (`/start`). Buka `https://api.telegram.org/bot<TOKEN>/getUpdates` di browser dan ambil angka pada `result[0].message.chat.id`.
   - **Untuk Grup Telegram**: Undang bot ke grup, kirim 1 pesan apa saja di grup, lalu ambil angka negatif (`-100...`) dari URL `getUpdates` yang sama.
3. **Contoh Notifikasi Masuk di Telegram**:
   ```text
   🏋️ Ciptafit Gym Monitor
   Sumber: monitoring.ciptafit.com
   Alert: ✅ CHECK-IN MASUK

   ━━━━━━━━━━━━━━
   • Member : Andi Pratama
   • ID     : CF-202601-0122
   • Metode : Face Recognition
   • Waktu  : 30 Des 2026, 15:40 WIB
   • Info   : Check-in berhasil (#11)
   ```
   *(Jika upstream mengirim `type: "warning"`, header otomatis tampil `⚠️ PERINGATAN CHECK-IN`.)*
4. **Penting**: Jangan jalankan server lokal dan container homelab secara bersamaan dengan `TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_ID` yang sama agar notifikasi tidak terkirim dobel.

---

## Menjalankan Secara Lokal

Prasyarat: **Go 1.22+** (tanpa `npm` / bundler frontend).

```bash
cp .env.example .env
cd web
go test -v ./...
go run .
```

Untuk build executable di Windows:
```powershell
cd web
go build -buildvcs=false -o ciptafit-web.exe .
.\ciptafit-web.exe
```

Buka **`http://localhost:8080`** di browser.
> **Info Kamera QR**: Browser memblokir `navigator.mediaDevices.getUserMedia` di HTTP non-localhost. Untuk scan kamera di HP, akses via `https://` (mis. Cloudflare Tunnel / reverse proxy TLS) atau gunakan input kode manual.

---

## Deploy Docker & Homelab

1. Siapkan direktori compose di homelab dengan `docker-compose.yml` dan `.env` terisi lengkap (`chmod 600 .env`).
2. Build dan jalankan container:
   ```bash
   docker compose up -d --build
   ```
3. Cek status container dan log:
   ```bash
   docker ps --filter name=ciptafit-web
   docker logs --tail 30 ciptafit-web
   curl -fsS http://127.0.0.1:8082/healthz
   ```
   Jika worker Telegram aktif, log startup akan menampilkan:
   `Telegram check-in alert aktif (chat_id=..., interval=1s)`

---

## CI/CD GitHub Actions (Self-Hosted Runner)

Workflow [.github/workflows/deploy.yml](.github/workflows/deploy.yml) berjalan otomatis setiap `push` ke branch `main` di runner dengan label `[self-hosted, homelab, docker]`:

1. **Checkout code** (`actions/checkout@v4`).
2. **Build image** (`docker build -t ciptafit-web:latest .`).
3. **Restart stack** (`docker compose -f /homelab/compose/ciptafit/docker-compose.yml up -d --no-build`).
4. **Cleanup** (`docker image prune -f`).

> **Catatan Sinkronisasi Compose**: Runner mengambil `.env` dan `docker-compose.yml` dari `/homelab/compose/ciptafit/` pada host homelab. Bila Anda menambah environment variable baru di [docker-compose.yml](docker-compose.yml) repo, pastikan file di `/homelab/compose/ciptafit/` ikut diperbarui.

---

## Referensi Endpoint BFF

### Auth, Session & Monitoring
| Method & Path | Akses | Fungsi |
| --- | --- | --- |
| `GET /healthz` | Publik | Healthcheck container (`200 ok`) |
| `POST /bff/login` | Publik (rate-limited) | Login `phone` + `password`, set cookie terenkripsi |
| `POST /bff/login-qr` | Publik (rate-limited) | Login `qr_data`, set cookie terenkripsi |
| `POST /bff/logout` | Member | Logout upstream + hapus cookie sesi |
| `GET /bff/session` | Opsional | Status login + profil ringkas member |
| `GET /bff/api/gym-checkins` | Member | List check-in gym live (`?search=&date=&page=`) + `today_count` |
| `GET /bff/api/gym-checkins/alerts` | Member | Feed alert terbaru (`?last_id=`) untuk toast UI |

### Allowlist Proxy Member (`/bff/api/*`)
Request di luar daftar rute berikut otomatis ditolak (`404`):

- **Publik (`GET`)**: `/settings`, `/packages`, `/payment-methods`, `/promos`, `/videos`
- **Member (`GET`)**: `/me`, `/checkins`, `/payments`, `/programs`, `/programs/history`, `/progress`, `/notifications`, `/sessions`
- **Member (`POST`)**: `/me/photo`, `/payments`, `/checkout`, `/member-scan-checkin`, `/sessions`, `/sessions/{id}/complete`

---

## Keamanan & Hardening

- **Strict CSP**: `default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` tanpa inline script, inline style, ataupun handler `on*`.
- **Cookie AES-256-GCM**: Cookie `ciptafit_session` memakai `HttpOnly`, `SameSite=Lax`, TTL 7 hari, dengan kunci SHA-256 dari `COOKIE_SECRET`.
- **Rate Limiter Login**: Maksimal `12` percobaan per IP dalam `5 menit` pada `/bff/login` dan `/bff/login-qr`.
- **Boundary Body & Upload**: Batas request JSON/form (`64 KB`–`256 KB`), foto profil (`8 MB`), dan upload bukti pembayaran (`12 MB`), plus pembersihan header hop-by-hop.
- **Container Non-Root**: Image Alpine 3.21 berjalan dengan user non-root `10001:10001` dan binary statis `CGO_ENABLED=0`.
- **Cache Control**: `no-cache` pada shell PWA (`index.html`, `sw.js`, `manifest.webmanifest`) dan `no-store` pada seluruh respons API BFF.

---

## Pengujian & Troubleshooting

Jalankan pengecekan lengkap sebelum commit/push:
```bash
cd web
go vet ./...
go test -v ./...
node --check static/app.js
node --check static/sw.js
```

**Troubleshooting umum:**
- **Browser/PWA masih menampilkan versi lama**: Lakukan hard refresh (`Ctrl+F5`) atau tutup lalu buka ulang aplikasi PWA agar Service Worker `gms-shell-v*` memuat versi terbaru.
- **Monitoring Check-in / Telegram tidak jalan**: Periksa apakah `MONITOR_EMAIL`, `MONITOR_PIN`, `MONITOR_PASSWORD`, `TELEGRAM_BOT_TOKEN`, dan `TELEGRAM_CHAT_ID` sudah ada di `.env` container (`docker logs ciptafit-web`).
- **Check-in lama tidak masuk ke Telegram saat container baru start**: Perilaku normal — poll pertama setelah startup hanya dipakai sebagai baseline `lastID`, sehingga hanya check-in baru setelah server hidup yang dikirim ke Telegram.

---

## Cakupan Reverse Engineering (`CIPTAFIT.apk` & `ciptafit.com`)

Berikut komponen dan kontrak integrasi yang dianalisis dari binary Flutter **`CIPTAFIT.apk`** (`lib/arm64-v8a/libapp.so`) serta panel web **`monitoring.ciptafit.com`**, lalu diimplementasikan ulang dari nol di codebase Go & Vanilla JS ini:

1. **Base URL & Kontrak Endpoint API Member (`https://monitoring.ciptafit.com/api`)**
   - **Autentikasi**: `POST /login` (No. HP + password), `POST /login-qr` (payload kartu QR member), `POST /logout`, dan header `Authorization: Bearer <token>`.
   - **Profil & Kartu Member**: `GET /settings`, `GET /me`, `POST /me/photo` (upload multipart foto profil), serta pemetaan field `member_code` (`CF-*`), `qr_code`, `gym_name`, `remaining_sessions`, dan `end_date`.
   - **Check-in & Scanner QR**: `GET /checkins`, `POST /member-scan-checkin`, termasuk pemetaan key waktu (`date`, `time`, `date_time`, `datetime`, `timestamp`, `time_ago`) serta label metode (`Scan QR`, `Face Recognition`, `Manual`).
   - **Program, Sesi & Progress**: `GET /programs`, `GET /programs/history`, `GET/POST /sessions`, `POST /sessions/{id}/complete`, `GET /progress`, dan `GET /videos`.
   - **Paket, Promo, Pembayaran & Notifikasi**: `GET /packages`, `GET /promos`, `GET /payment-methods`, `POST /checkout`, `GET/POST /payments` (termasuk upload bukti bayar), dan `GET /notifications`.

2. **Struktur Navigasi & Fitur Client (`CIPTAFIT.apk`)**
   - Pemetaan 5 menu utama (`Home`, `Check-in`, `Program`, `Progress`, `Akun`) serta sub-halaman akun (`Langganan & Paket`, `Riwayat Check-in`, `Riwayat Pembayaran`, `Video`, `Notifikasi`, `Bantuan & Dukungan`).
   - Analisis modul scanner kamera (`mobile_scanner`) dan verifikasi bahwa sisi member APK tidak mengirim biometrik *face recognition* langsung (status/metode face recognition hanya ditampilkan sebagai histori dari server).

3. **Alur Sesi Panel Web & Live Alert (`https://monitoring.ciptafit.com`)**
   - Alur login berbasis cookie sesi Laravel + token CSRF (`_token`) pada `/login` (menggunakan `email`, `pin`, `password`).
   - Struktur tabel HTML `/attendances` (kolom `Waktu`, `Member`, `Member ID`, `Jenis Check-in`, query `search`, `date`, `page`, dan teks ringkasan paginasi).
   - Mekanisme polling notifikasi live `GET /api/recent-checkins?last_id=<id>` (`attendance_id`, `user_name`, `message`, `type`) untuk diteruskan ke toast UI web (tanpa audio/TTS) dan worker bot Telegram.

> **Catatan**: File `CIPTAFIT.apk` asli **tidak** ikut di-commit atau didistribusikan di repository ini (dikecualikan lewat [.gitignore](.gitignore) dan [.dockerignore](.dockerignore)).

---

## Pemberitahuan Hak Cipta & Permintaan Takedown

- Seluruh source code web & BFF di repository ini ditulis ulang secara mandiri untuk kebutuhan **portofolio, riset teknis, dan penggunaan pribadi** terhadap layanan **Ciptafit** (`ciptafit.com`).
- Hak cipta nama merek, layanan API, serta aplikasi asli **CIPTAFIT** sepenuhnya tetap dimiliki oleh pemilik resminya (`ciptafit.com`).
- Repository ini **tidak** menyimpan atau menyebarkan APK asli, database, API key, kredensial akun, maupun data member.
- Jika pemilik sah **Ciptafit (`ciptafit.com` / `CIPTAFIT.apk`)** menghendaki penghapusan, pembatasan akses, atau **takedown** repository ini (atau bagian tertentu di dalamnya), silakan hubungi langsung via GitHub saya:
  - **Profil GitHub**: [https://github.com/Farhansyah28](https://github.com/Farhansyah28)
  - **Issues Repository**: [https://github.com/Farhansyah28/ciptafit-re/issues](https://github.com/Farhansyah28/ciptafit-re/issues)

---

*English Notice (Takedown / Ownership Contact): If you are the rightful owner of `ciptafit.com` or `CIPTAFIT.apk` and would like this repository modified, made private, or taken down, please contact me via my GitHub profile at [https://github.com/Farhansyah28](https://github.com/Farhansyah28) or open an issue in this repository, and I will comply promptly.*
