# Gym Management System — Web Portal, Check-in Monitor & Telegram Alert

Portal member web (**PWA**) sekaligus Backend-for-Frontend (**BFF**) berbasis **Go** (100% standard library, tanpa dependency eksternal) dan **Vanilla JS** dengan tema **Modern Pixel-Art Maroon**, dilengkapi panel **Monitoring Check-in Gym** live di halaman Check-in serta worker **Bot Alert Telegram** real-time (polling 1 detik).

---

## Daftar Isi

- [Fitur Utama](#fitur-utama)
- [Arsitektur & Alur Data](#arsitektur--alur-data)
- [Struktur Direktori](#struktur-direktori)
- [Konfigurasi Environment](#konfigurasi-environment)
- [Setup Bot Alert Telegram](#setup-bot-alert-telegram)
- [Menjalankan Secara Lokal](#menjalankan-secara-lokal)
- [Deploy Docker & Homelab](#deploy-docker--homelab)
- [CI/CD GitHub Actions (Self-Hosted Runner)](#cicd-github-actions-self-hosted-runner)
- [Daftar Endpoint BFF](#daftar-endpoint-bff)
- [Keamanan & Hardening](#keamanan--hardening)
- [Pengujian & Troubleshooting](#pengujian--troubleshooting)

---

## Fitur Utama

### 1. Portal Member & PWA (`#/home` — `#/profile`)
- **Login Dual Mode**:
  - **No. HP + Password** (`POST /bff/login`).
  - **Kartu Member QR** (`POST /bff/login-qr`) — dukung input manual maupun scan kamera langsung di browser (`BarcodeDetector` native + fallback `jsQR`).
- **Sesi Terenkripsi & Tahan Refresh**:
  - Token API member tidak pernah disimpan di `localStorage`; token + `member_code` + `qr_code` disimpan aman di cookie HTTP-only terenkripsi **AES-256-GCM** (`ciptafit_session`) yang otomatis di-inject ke respons `/bff/session` dan `/bff/api/me`.
- **Desain Modern Pixel-Art Maroon & Responsif**:
  - **Desktop**: Fixed maroon sidebar (`240px`), sticky top bar, kolom pencarian cepat (`#global-search`), dan grid kartu rapi.
  - **Mobile-First**: Top bar ringkas, bottom navigation 5 menu (`Home`, `Check-in`, `Program`, `Progress`, `Akun`), modal bottom-sheet, dan kartu list bebas horizontal scroll.
- **9 Halaman SPA**:
  - **Home (`#/home`)**: Status membership & masa berlaku, kartu QR Member Pass + `member_code`, 4 stat card, grafik aktivitas check-in interaktif (`7 Hari`, `4 Minggu`, `6 Bulan`), promo aktif, program berjalan, dan ringkasan check-in terakhir.
  - **Check-in (`#/checkin`)**: Kartu Member Digital + tombol salin kode, Self Check-in (input/scan QR gym), **Riwayat Check-in Saya** lengkap dengan timestamp sampai detik (`HH:mm:ss`) & label metode (`Scan QR`, `Face Recognition`, `Manual`), serta tombol release **Monitoring Check-in Gym**.
  - **Program (`#/programs`)**: Daftar program latihan dari trainer, mulai/selesaikan sesi latihan, dan riwayat sesi.
  - **Progress (`#/progress`)**: Catatan perkembangan fisik, target progress, dan upload foto progress.
  - **Video (`#/videos`)**: Daftar video latihan dengan pemutar YouTube embed (`youtube-nocookie.com`).
  - **Langganan & Paket (`#/packages`)**: Katalog paket gym/PT, kode promo, pilih metode pembayaran, dan checkout.
  - **Riwayat Pembayaran (`#/payments`)**: Daftar tagihan/invoice, detail QRIS/rekening, dan upload bukti transfer.
  - **Notifikasi (`#/notifications`)**: Daftar pemberitahuan akun dengan indikator unread.
  - **Akun (`#/profile`)**: Profil member + upload foto profil, navigasi cepat (Langganan & Paket, Riwayat Check-in, Riwayat Pembayaran, Video Latihan, Notifikasi), Bantuan & Dukungan, tombol Install PWA, dan Logout.
- **PWA Ready**: Dilengkapi [manifest.webmanifest](web/static/manifest.webmanifest), Service Worker cache shell ([sw.js](web/static/sw.js)), Apple touch icon, dan dukungan install prompt (`beforeinstallprompt`).

### 2. Monitoring Check-in Gym & Live Toast UI
- **Terintegrasi untuk Member Login**: Tidak memakai tab login admin terpisah; `monitorClient` di [web/main.go](web/main.go) menyimpan sesi Laravel + token CSRF dari `.env` di sisi server BFF dan hanya mengekspos data ke user web yang sudah login member:
  - `GET /bff/api/gym-checkins`: Mengambil tabel kehadiran dari `/attendances` upstream lengkap dengan filter `search`, `date`, `page`, dan jumlah `today_count`.
  - `GET /bff/api/gym-checkins/alerts`: Proxy polling `/api/recent-checkins?last_id=<id>` setiap `1.5 detik` saat tab browser aktif untuk memunculkan toast notifikasi check-in baru (**tanpa memutar audio/TTS**) sekaligus auto-refresh card monitoring saat sedang dibuka.
- **UI Toggle Mobile-Friendly**: Tombol release berikon pixel-art `#i-monitoring-gym` ditempatkan di bawah **Kartu Member Digital**; saat diklik, card daftar kehadiran muncul tepat di bawah tombol dalam format feed kartu responsif (avatar inisial, nama, badge metode, kode member, dan jam check-in).

### 3. Bot Alert Check-in Telegram (24/7 Server Worker)
- Worker background `telegramNotifier` di [web/main.go](web/main.go) berjalan otomatis saat container/server hidup meskipun tidak ada browser yang membuka web:
  - **Polling 1 detik**: Memeriksa `/api/recent-checkins` tiap `1s` dengan short-cache `800ms`.
  - **Anti-Spam Restart**: Poll pertama setelah server menyala hanya mencatat `max(attendance_id)` sebagai baseline tanpa mengirim ulang histori check-in lama.
  - **Deduplikasi 5 Menit**: Mencegah alert identik terkirim ganda.
  - **Enrichment Otomatis**: Tiap check-in baru di-lookup ke `/attendances` hari ini untuk melengkapi `member_code`, metode (`Scan QR`, `Face Recognition`, `Manual`), dan waktu check-in.
  - **Format Pesan HTML Terstruktur**:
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
    (Untuk `type: "warning"`, header alert otomatis berubah menjadi `⚠️ PERINGATAN CHECK-IN`.)

---

## Arsitektur & Alur Data

```mermaid
flowchart LR
  Browser["Browser / PWA Client"] -->|"Cookie ciptafit_session (AES-GCM)"| BFF["Go BFF + Static Server (:8080)"]
  BFF -->|"Bearer Token (/api/*)"| MemberAPI["Upstream Member API"]
  BFF -->|"Laravel Cookie Session (/attendances & /api/recent-checkins)"| MonitorPanel["Upstream Monitoring Panel"]
  BFF -->|"Background Poll 1s -> HTTPS sendMessage"| Telegram["Telegram Bot API"]
```

---

## Struktur Direktori

```text
.
├── .github/
│   └── workflows/
│       └── deploy.yml             # CI/CD build Docker image & restart container di self-hosted runner
├── web/
│   ├── go.mod                     # Module ciptafit-web (Go 1.22, pure stdlib)
│   ├── main.go                    # HTTP server, CSP, AES-GCM session, API proxy, monitor scraper, Telegram bot worker
│   ├── main_test.go               # Unit test session member, parser HTML attendances, & poller Telegram
│   └── static/
│       ├── index.html             # Shell SPA, SVG sprite pixel-art, & meta PWA
│       ├── styles.css             # Theme maroon/putih hangat & layout responsif desktop/mobile
│       ├── app.js                 # Router SPA, semua view, parser tanggal/aktivitas, QR scanner, & monitor UI
│       ├── sw.js                  # Service Worker offline shell cache
│       ├── manifest.webmanifest   # Metadata instalasi PWA
│       ├── icons/                 # icon.svg, icon-192.png, icon-512.png, apple-touch-icon.png
│       └── vendor/                # qrcode.js (generator QR), jsqr.js (scanner kamera fallback)
├── Dockerfile                     # Multi-stage Alpine build (non-root user 10001:10001)
├── docker-compose.yml             # Konfigurasi service, port mapping, env pass-through, & healthcheck
├── .dockerignore                  # Kecualikan .env, *.exe, .git, dan file APK dari Docker build context
├── .env.example                   # Template environment variables
├── .gitignore                     # Kecualikan .env, *.exe, dan file APK dari Git
└── README.md
```

---

## Konfigurasi Environment

Salin [.env.example](.env.example) menjadi `.env` di root proyek:

| Variabel | Wajib | Default | Keterangan |
| --- | --- | --- | --- |
| `PORT` | Tidak | `8082` | Port host yang dipetakan ke `:8080` container di `docker-compose.yml` |
| `ADDR` | Tidak | `:8080` | Alamat listen server Go |
| `API_BASE` | Tidak | `https://monitoring.ciptafit.com/api` | Base URL API member upstream |
| `COOKIE_SECRET` | **Ya** (`>= 16` karakter) | Secret acak sementara | Kunci enkripsi AES-256-GCM cookie `ciptafit_session` (`32+` karakter disarankan agar sesi tidak reset saat restart) |
| `COOKIE_SECURE` | Tidak | `false` | Set `true` jika selalu diakses lewat HTTPS; biarkan `false` agar bisa HTTP lokal/Tailscale sambil tetap otomatis `Secure` saat `X-Forwarded-Proto=https` |
| `TRUST_PROXY` | Tidak | `false` (`true` di Compose) | Izinkan pembacaan `X-Forwarded-For` & `X-Forwarded-Proto` di belakang Nginx/Cloudflare Tunnel |
| `MONITOR_BASE` | Tidak | `https://monitoring.ciptafit.com` | Base URL panel monitoring upstream |
| `MONITOR_EMAIL` | Opsional | - | Email akun panel monitoring untuk fitur Monitoring Check-in & Telegram |
| `MONITOR_PIN` | Opsional | - | PIN gym akun panel monitoring |
| `MONITOR_PASSWORD` | Opsional | - | Password akun panel monitoring |
| `TELEGRAM_BOT_TOKEN` | Opsional | - | Bot token dari `@BotFather` |
| `TELEGRAM_CHAT_ID` | Opsional | - | Chat ID user (positif) atau grup (negatif `-100...`) |
| `TELEGRAM_API_BASE` | Opsional | `https://api.telegram.org` | Override URL Telegram API (dipakai juga untuk mock unit test) |

---

## Setup Bot Alert Telegram

1. Buka `@BotFather` di Telegram, kirim `/newbot`, lalu tentukan nama tampilan dan username (wajib berakhiran `bot`) untuk mendapatkan **Bot Token**.
2. Ambil **Chat ID**:
   - **Chat Pribadi (DM)**: Buka bot baru Anda, klik **Start** (`/start`), lalu buka `https://api.telegram.org/bot<TOKEN>/getUpdates` dan salin nilai `result[0].message.chat.id`.
   - **Grup Telegram**: Masukkan bot ke grup, kirim 1 pesan apa saja di grup, lalu ambil ID grup (angka negatif, mis. `-100...`) dari URL `getUpdates` yang sama.
3. Isi `TELEGRAM_BOT_TOKEN` dan `TELEGRAM_CHAT_ID` (serta `MONITOR_EMAIL`, `MONITOR_PIN`, `MONITOR_PASSWORD`) pada `.env`.
4. **Catatan**: Jangan jalankan worker Telegram secara bersamaan di laptop lokal dan di homelab container dengan token + chat ID yang sama agar notifikasi tidak terkirim ganda.

---

## Menjalankan Secara Lokal

Prasyarat: **Go 1.22+** (tidak butuh Node.js untuk runtime; Node hanya opsional saat verifikasi syntax JS).

1. Buat `.env` lokal dari template:
   ```bash
   cp .env.example .env
   ```
   Untuk dev lokal disarankan set `ADDR=:8080`, `TRUST_PROXY=false`, dan `COOKIE_SECRET` acak minimal 16 karakter.

2. Jalankan test & server:
   ```bash
   cd web
   go test -v ./...
   go run .
   ```
   Atau build binary Windows (tambahkan `-buildvcs=false` bila berada di bawah repo git induk lain):
   ```powershell
   go build -buildvcs=false -o ciptafit-web.exe .
   .\ciptafit-web.exe
   ```

3. Akses `http://localhost:8080`.
   > **Catatan Kamera QR Scanner**: Browser modern membatasi akses kamera `getUserMedia` pada non-localhost HTTP. Gunakan `http://localhost:8080` saat uji lokal atau akses lewat HTTPS (Cloudflare Tunnel / reverse proxy TLS) di HP.

---

## Deploy Docker & Homelab

1. Pastikan `.env` di direktori compose homelab sudah berisi `PORT`, `COOKIE_SECRET`, `COOKIE_SECURE`, `TRUST_PROXY`, serta `MONITOR_*` dan `TELEGRAM_*` dengan permission ketat (`chmod 600 .env`).
2. Build dan jalankan container:
   ```bash
   docker compose up -d --build
   ```
3. Verifikasi container sehat dan worker aktif:
   ```bash
   docker ps --filter name=ciptafit-web
   docker logs --tail 20 ciptafit-web
   curl -fsS http://127.0.0.1:8082/healthz
   ```
4. Jika menggunakan **Cloudflare Tunnel** atau **Nginx** di depan port `8082`, pastikan header `X-Forwarded-Proto: https` diteruskan dan `TRUST_PROXY=true` aktif.

---

## CI/CD GitHub Actions (Self-Hosted Runner)

Workflow [.github/workflows/deploy.yml](.github/workflows/deploy.yml) berjalan otomatis setiap kali ada `push` ke branch `main` menggunakan runner `[self-hosted, homelab, docker]`:

1. **Checkout code** (`actions/checkout@v4`)
2. **Build Docker image** (`docker build -t ciptafit-web:latest .`)
3. **Restart container** (`docker compose -f /homelab/compose/ciptafit/docker-compose.yml up -d --no-build`)
4. **Cleanup dangling images** (`docker image prune -f`)

> **Penting saat menambah environment variable baru**: Runner membaca `docker-compose.yml` dan `.env` statis yang ter-mount di `/homelab/compose/ciptafit/` pada host homelab. Jika Anda menambah variabel environment baru di [docker-compose.yml](docker-compose.yml) repo, sinkronkan juga file `docker-compose.yml` dan `.env` di direktori homelab tersebut.

---

## Daftar Endpoint BFF

### Auth, Session & Health
| Method & Path | Auth | Keterangan |
| --- | --- | --- |
| `GET /healthz` | Publik | Endpoint healthcheck (`200 ok`) |
| `POST /bff/login` | Publik (rate-limited) | Login `phone` + `password`, menyimpan cookie sesi terenkripsi |
| `POST /bff/login-qr` | Publik (rate-limited) | Login `qr_data`, menyimpan cookie sesi terenkripsi |
| `POST /bff/logout` | Member | Mengakhiri sesi upstream dan menghapus cookie |
| `GET /bff/session` | Opsional | Mengecek status login & data ringkas member dari sesi |

### Monitoring Check-in Gym
| Method & Path | Auth | Keterangan |
| --- | --- | --- |
| `GET /bff/api/gym-checkins` | Member | Mengambil list attendances (`?search=&date=&page=`) + `today_count` |
| `GET /bff/api/gym-checkins/alerts` | Member | Mengambil alert check-in terbaru (`?last_id=`) untuk toast browser |

### Allowlist Proxy Upstream (`/bff/api/*`)
Semua request di luar daftar di bawah ini otomatis ditolak (`404`) oleh BFF:

| Auth | Method & Path |
| --- | --- |
| Publik | `GET /settings`, `GET /packages`, `GET /payment-methods`, `GET /promos`, `GET /videos` |
| Member | `GET /me`, `POST /me/photo`, `GET /checkins`, `POST /member-scan-checkin` |
| Member | `GET /payments`, `POST /payments`, `POST /checkout`, `GET /notifications` |
| Member | `GET /programs`, `GET /programs/history`, `GET /progress`, `GET /sessions`, `POST /sessions`, `POST /sessions/{id}/complete` |

---

## Keamanan & Hardening

- **Strict Content Security Policy**: `default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` — seluruh halaman bebas inline JS/CSS dan event handler `on*`.
- **Cookie Terenkripsi**: `ciptafit_session` dienkripsi AES-256-GCM (`SameSite=Lax`, `HttpOnly`, TTL 7 hari) menggunakan kunci SHA-256 dari `COOKIE_SECRET`.
- **Rate Limiter Login**: Maksimal `12` percobaan login per IP per `5 menit` di endpoint `/bff/login` & `/bff/login-qr`.
- **Boundary Proxy & Upload**: Validasi path regex strict, batas ukuran body (`64 KB` login/aksi, `256 KB` JSON, `8 MB` foto profil, `12 MB` bukti bayar), dan penghapusan header hop-by-hop.
- **Container Non-Root**: Image final Alpine 3.21 berjalan sebagai user `10001:10001` dengan binary Go statis (`CGO_ENABLED=0`).
- **Cache-Control PWA**: `no-cache` untuk `index.html`, `sw.js`, dan `manifest.webmanifest` agar update versi asset cepat diterima klien; `no-store` untuk seluruh respons JSON BFF.

---

## Pengujian & Troubleshooting

Jalankan seluruh validasi dari root/folder `web`:
```bash
cd web
go vet ./...
go test -v ./...
node --check static/app.js
node --check static/sw.js
```

**Troubleshooting umum:**
- **Tampilan web/PWA masih versi lama setelah deploy**: Lakukan hard refresh (`Ctrl+F5`) atau tutup lalu buka ulang PWA agar Service Worker baru mengambil alih cache shell (`gms-shell-v*`).
- **Monitoring Check-in / Telegram belum aktif**: Pastikan `MONITOR_EMAIL`, `MONITOR_PIN`, `MONITOR_PASSWORD` (dan `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` untuk bot) terisi valid di `.env`, lalu cek `docker logs ciptafit-web`.
- **Pesan check-in lama tidak masuk Telegram saat restart**: Perilaku disengaja — poll pertama saat startup menjadi baseline `lastID`, sehingga hanya check-in baru setelah server hidup yang dikirim ke Telegram.
