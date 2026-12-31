# Gym Management System — Web Portal, Check-in Monitor & Telegram Alert

Portal member web (PWA) sekaligus Backend-for-Frontend (BFF) ringan berbasis **Go** (zero external dependencies) dan **Vanilla JS** dengan tema **Modern Pixel-Art Maroon**, dilengkapi panel **Monitoring Check-in Gym** live dan worker **Notifikasi Bot Telegram** real-time (polling 1 detik).

---

## Fitur Utama

### 1. Portal Member & PWA
- **Login Dual Mode**: Masuk menggunakan **No. HP + Password** (`/bff/login`) atau **Kartu Member QR** (`/bff/login-qr`, mendukung kamera lewat `BarcodeDetector` + fallback `jsQR`).
- **Sesi Terenkripsi & Persisten**: Token API disimpan di cookie HTTP-only terenkripsi **AES-GCM** (`ciptafit_session`) bersama kode member (`member_code` / `qr_code`), tidak terekspos ke `localStorage` atau JavaScript, dan tahan page refresh.
- **UI Modern Pixel-Art Maroon**:
  - Desktop: fixed maroon sidebar (`240px`) + sticky top bar + search global.
  - Mobile-first: top bar ringkas + bottom navigation 5 menu (`Home`, `Check-in`, `Program`, `Progress`, `Akun`) + modal bottom-sheet.
- **Menu Lengkap**:
  - **Home**: Ringkasan status membership, kartu QR pass, stat card, grafik aktivitas check-in (`7 Hari`, `4 Minggu`, `6 Bulan`), promo aktif, program berjalan, dan check-in terakhir.
  - **Check-in**: Kartu Member Digital + salin kode, Self Check-in (input/scan QR gym), Riwayat Check-in Saya lengkap dengan jam:menit:detik (`HH:mm:ss`), serta tombol release **Monitoring Check-in Gym**.
  - **Program & Video**: Daftar program latihan, mulai/selesaikan sesi, riwayat latihan, dan video edukasi (YouTube embed).
  - **Progress**: Catatan metrik tubuh & target latihan, serta upload foto progress.
  - **Akun**: Langganan & paket membership, checkout + pilih metode pembayaran + upload bukti bayar, riwayat check-in, riwayat transaksi, notifikasi, bantuan & dukungan, serta tombol install PWA.
- **PWA Ready**: Dilengkapi [manifest.webmanifest](web/static/manifest.webmanifest), Service Worker cache shell ([sw.js](web/static/sw.js)), dan ikon multi-ukuran (`icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`).

### 2. Monitoring Check-in Gym & Live Alert
- **Proxy Session Laravel di BFF**: Backend Go (`monitorClient` di [web/main.go](web/main.go)) menangani login CSRF + cookie session ke panel monitoring upstream dan mengekspos endpoint khusus member terautentikasi:
  - `GET /bff/api/gym-checkins` — daftar kehadiran gym (mendukung filter `search`, `date`, `page`, plus ringkasan total hari ini).
  - `GET /bff/api/gym-checkins/alerts` — polling alert check-in terbaru untuk toast notifikasi di web UI (tanpa memutar audio/TTS).
- **Card Monitoring Mobile-Friendly**: Tombol toggle berikon pixel `#i-monitoring-gym` di bawah Kartu Member Digital; saat dibuka menampilkan feed kartu member responsif tanpa horizontal scroll.

### 3. Integrasi Bot Telegram Real-Time
- Worker background `telegramNotifier` di [web/main.go](web/main.go) aktif otomatis saat `TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_ID` terisi:
  - Polling `/api/recent-checkins` tiap **1 detik** langsung dari server (jalan 24/7 meski tidak ada browser terbuka).
  - Baseline otomatis saat startup agar histori lama tidak terkirim ulang ketika server restart, plus deduplikasi 5 menit.
  - Enrichment otomatis ke `/attendances` untuk menyertakan `member_code`, metode (`Scan QR`, `Face Recognition`, `Manual`), dan waktu check-in.
  - Format pesan HTML terstruktur (sumber portal, tipe alert normal/warning, dan detail member).

---

## Arsitektur

```mermaid
flowchart LR
  Browser["Browser / PWA"] -->|Session Cookie AES-GCM| BFF["Go BFF + Static Server (:8080)"]
  BFF -->|"/api/* (Bearer Token)"| UpstreamAPI["Upstream Member API"]
  BFF -->|"/attendances & /api/recent-checkins (Laravel Session)"| MonitorWeb["Upstream Monitoring Panel"]
  BFF -->|"Polling 1s -> HTML sendMessage"| Telegram["Telegram Bot API"]
```

### Struktur Direktori

```text
.
├── web/
│   ├── go.mod                 # Module Go 1.22 (hanya stdlib, tanpa dependency eksternal)
│   ├── main.go                # HTTP server, BFF proxy, AES-GCM cookie, monitor scraper, Telegram worker
│   ├── main_test.go           # Unit test sesi member, parser HTML attendances, & worker Telegram
│   └── static/
│       ├── index.html         # Shell SPA + SVG pixel-art icon sprite + PWA meta tags
│       ├── styles.css         # Desain maroon & putih hangat, responsif desktop/mobile
│       ├── app.js             # Router hash SPA, render semua view, chart, QR scanner, monitor polling
│       ├── sw.js              # Service Worker offline shell cache
│       ├── manifest.webmanifest
│       ├── icons/             # icon.svg, icon-192.png, icon-512.png, apple-touch-icon.png
│       └── vendor/            # qrcode.js, jsqr.js
├── Dockerfile                 # Multi-stage Alpine build (non-root user 10001)
├── docker-compose.yml         # Service definition + healthcheck (/healthz)
├── .env.example               # Template konfigurasi environment
└── .gitignore
```

---

## Konfigurasi Environment

Salin [.env.example](.env.example) menjadi `.env` lalu sesuaikan nilainya:

| Variabel | Wajib | Default | Keterangan |
| --- | --- | --- | --- |
| `PORT` | Tidak | `8082` | Port host saat dijalankan lewat `docker-compose.yml` |
| `ADDR` | Tidak | `:8080` | Alamat listen server Go di dalam container/lokal |
| `API_BASE` | Tidak | `https://monitoring.ciptafit.com/api` | Base URL API member upstream |
| `COOKIE_SECRET` | **Ya** (min 16 karakter) | Secret acak sementara | Kunci enkripsi AES-256-GCM cookie sesi (`32+` karakter disarankan) |
| `COOKIE_SECURE` | Tidak | `false` | Set `true` jika hanya lewat HTTPS; `false` agar support HTTP lokal/Tailscale + auto `Secure` via `X-Forwarded-Proto=https` |
| `TRUST_PROXY` | Tidak | `true` (`docker-compose`) | Membaca `X-Forwarded-For` & `X-Forwarded-Proto` dari reverse proxy |
| `MONITOR_BASE` | Tidak | `https://monitoring.ciptafit.com` | Base URL panel web monitoring untuk scraping `/attendances` |
| `MONITOR_EMAIL` | Opsional | - | Email akun panel monitoring (aktifkan fitur Monitoring Check-in & Telegram) |
| `MONITOR_PIN` | Opsional | - | PIN gym akun panel monitoring |
| `MONITOR_PASSWORD` | Opsional | - | Password akun panel monitoring |
| `TELEGRAM_BOT_TOKEN` | Opsional | - | Token bot dari `@BotFather` |
| `TELEGRAM_CHAT_ID` | Opsional | - | ID chat/grup tujuan alert Telegram |

---

## Menjalankan Secara Lokal

Prasyarat: **Go 1.22+** (tidak memerlukan `npm` atau build step frontend).

1. Siapkan environment lokal:
   ```bash
   cp .env.example .env
   ```
   Isi minimal `COOKIE_SECRET` (dan `ADDR=:8080` / `TRUST_PROXY=false` untuk dev lokal).

2. Jalankan test dan server:
   ```bash
   cd web
   go test -v ./...
   go run .
   ```
   Atau build binary (di Windows jika folder berada di bawah git root lain, tambahkan `-buildvcs=false`):
   ```bash
   go build -buildvcs=false -o ciptafit-web.exe .
   ```

3. Buka `http://localhost:8080` di browser.

---

## Deploy dengan Docker / Homelab

1. Pastikan `.env` di root proyek sudah terisi lengkap (terutama `COOKIE_SECRET`, `PORT`, `MONITOR_*`, dan `TELEGRAM_*` jika memakai alert Telegram).
2. Build dan jalankan container:
   ```bash
   docker compose up -d --build
   ```
3. Cek status healthcheck & log:
   ```bash
   docker ps --filter name=ciptafit-web
   docker logs -f ciptafit-web
   curl -fsS http://127.0.0.1:8082/healthz
   ```

---

## Endpoint BFF Utama

| Method & Path | Auth | Fungsi |
| --- | --- | --- |
| `GET /healthz` | Publik | Healthcheck container (`200 ok`) |
| `POST /bff/login` | Publik (rate-limited) | Login No. HP + Password, set cookie terenkripsi |
| `POST /bff/login-qr` | Publik (rate-limited) | Login kode kartu member QR, set cookie terenkripsi |
| `POST /bff/logout` | Member | Logout upstream + hapus cookie sesi |
| `GET /bff/session` | Opsional | Status autentikasi + data ringkas member dari sesi |
| `GET /bff/api/gym-checkins` | Member | Daftar check-in gym live (`search`, `date`, `page`) |
| `GET /bff/api/gym-checkins/alerts` | Member | Feed polling check-in terbaru untuk toast web |
| `GET/POST /bff/api/*` | Sesuai allowlist | Proxy aman ke endpoint member upstream (`/me`, `/checkins`, `/programs`, `/progress`, `/packages`, `/payments`, `/videos`, `/notifications`, dll) |

---

## Keamanan & Pengujian

- **Content Security Policy (CSP)**: `script-src 'self'`, `style-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'` tanpa inline script/event handler di HTML.
- **Privasi Credential**: File `.env`, binary `*.exe`, dan `.apk` dikecualikan lewat [.gitignore](.gitignore) serta [.dockerignore](.dockerignore).
- **Verifikasi**:
  ```bash
  cd web
  go vet ./...
  go test -v ./...
  node --check static/app.js
  node --check static/sw.js
  ```
