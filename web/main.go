package main

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"os/signal"
	"path"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

//go:embed static
var staticFiles embed.FS

const (
	cookieName       = "ciptafit_session"
	sessionAAD       = "ciptafit-session-v1"
	sessionMaxAge    = 7 * 24 * 60 * 60
	maxJSONBody      = 256 << 10
	maxLoginBody     = 64 << 10
	maxUploadBody    = 12 << 20
	maxPhotoBody     = 8 << 20
	upstreamTimeout  = 45 * time.Second
	monitorPollEvery = 1 * time.Second
	alertsCacheTTL   = 800 * time.Millisecond
	loginRateLimit   = 12
	loginRateWindow  = 5 * time.Minute
	contentTypeJSON  = "application/json; charset=utf-8"
	defaultUserAgent = "CIPTAFIT-Web/1.0"
)

type config struct {
	addr         string
	apiBase      string
	cookieSecret string
	cookieSecure bool
	trustProxy   bool
	monitorBase  string
	monitorEmail string
	monitorPin   string
	monitorPass  string
	tgToken      string
	tgChatID     string
	tgAPIBase    string
}

type server struct {
	apiBase     *url.URL
	client      *http.Client
	aead        cipher.AEAD
	cookieSec   bool
	trustProxy  bool
	staticFS    fs.FS
	fileServer  http.Handler
	indexHTML   []byte
	limiter     *rateLimiter
	staticCache map[string]string
	monitor     *monitorClient
	telegram    *telegramNotifier
}

type monitorClient struct {
	baseURL       string
	email         string
	pin           string
	pass          string
	mu            sync.Mutex
	client        *http.Client
	loggedIn      bool
	alertsCache   []byte
	alertsLastID  string
	alertsCacheAt time.Time
}

type rateLimiter struct {
	mu     sync.Mutex
	hits   map[string][]time.Time
	limit  int
	window time.Duration
}

func (l *rateLimiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	cutoff := now.Add(-l.window)
	hits := l.hits[key]
	kept := hits[:0]
	for _, t := range hits {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	if len(kept) >= l.limit {
		l.hits[key] = kept
		return false
	}
	l.hits[key] = append(kept, now)
	if len(l.hits) > 4096 {
		for k, v := range l.hits {
			if len(v) == 0 || !v[len(v)-1].After(cutoff) {
				delete(l.hits, k)
			}
		}
	}
	return true
}

func env(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envBool(key string, fallback bool) bool {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return fallback
	}
	return b
}

func loadDotEnv() {
	for _, p := range []string{".env", "../.env"} {
		raw, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		for _, line := range strings.Split(string(raw), "\n") {
			line = strings.TrimSpace(line)
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			k, v, ok := strings.Cut(line, "=")
			if !ok {
				continue
			}
			k = strings.TrimSpace(k)
			v = strings.TrimSpace(v)
			if len(v) >= 2 && ((v[0] == '"' && v[len(v)-1] == '"') || (v[0] == '\'' && v[len(v)-1] == '\'')) {
				v = v[1 : len(v)-1]
			}
			if k != "" && os.Getenv(k) == "" {
				_ = os.Setenv(k, v)
			}
		}
		return
	}
}

func loadConfig() (config, error) {
	loadDotEnv()
	cfg := config{
		addr:         env("ADDR", ":8080"),
		apiBase:      strings.TrimRight(env("API_BASE", "https://monitoring.ciptafit.com/api"), "/"),
		cookieSecret: strings.TrimSpace(os.Getenv("COOKIE_SECRET")),
		cookieSecure: envBool("COOKIE_SECURE", false),
		trustProxy:   envBool("TRUST_PROXY", false),
		monitorBase:  strings.TrimRight(env("MONITOR_BASE", "https://monitoring.ciptafit.com"), "/"),
		monitorEmail: strings.TrimSpace(os.Getenv("MONITOR_EMAIL")),
		monitorPin:   strings.TrimSpace(os.Getenv("MONITOR_PIN")),
		monitorPass:  os.Getenv("MONITOR_PASSWORD"),
		tgToken:      strings.TrimSpace(os.Getenv("TELEGRAM_BOT_TOKEN")),
		tgChatID:     strings.TrimSpace(os.Getenv("TELEGRAM_CHAT_ID")),
		tgAPIBase:    strings.TrimRight(env("TELEGRAM_API_BASE", "https://api.telegram.org"), "/"),
	}
	u, err := url.Parse(cfg.apiBase)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return cfg, fmt.Errorf("API_BASE tidak valid: %q", cfg.apiBase)
	}
	if cfg.cookieSecret == "" {
		buf := make([]byte, 32)
		if _, err := rand.Read(buf); err != nil {
			return cfg, fmt.Errorf("gagal membuat secret sementara: %w", err)
		}
		cfg.cookieSecret = base64.RawURLEncoding.EncodeToString(buf)
		log.Printf("PERINGATAN: COOKIE_SECRET kosong; memakai secret acak sementara. Semua sesi hilang saat restart.")
	}
	if len(cfg.cookieSecret) < 16 {
		return cfg, errors.New("COOKIE_SECRET minimal 16 karakter (disarankan 32+ acak)")
	}
	return cfg, nil
}

func newServer(cfg config) (*server, error) {
	apiBase, err := url.Parse(cfg.apiBase)
	if err != nil {
		return nil, err
	}
	key := sha256.Sum256([]byte(cfg.cookieSecret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	sub, err := fs.Sub(staticFiles, "static")
	if err != nil {
		return nil, err
	}
	index, err := fs.ReadFile(sub, "index.html")
	if err != nil {
		return nil, fmt.Errorf("index.html tidak ditemukan: %w", err)
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.MaxIdleConns = 20
	transport.MaxIdleConnsPerHost = 10
	transport.IdleConnTimeout = 60 * time.Second
	jar, _ := cookiejar.New(nil)
	monTransport := transport.Clone()
	mon := &monitorClient{
		baseURL: cfg.monitorBase,
		email:   cfg.monitorEmail,
		pin:     cfg.monitorPin,
		pass:    cfg.monitorPass,
		client:  &http.Client{Transport: monTransport, Jar: jar, Timeout: upstreamTimeout},
	}
	tgBase := cfg.tgAPIBase
	if tgBase == "" {
		tgBase = "https://api.telegram.org"
	}
	tg := &telegramNotifier{
		apiBase: tgBase,
		token:   cfg.tgToken,
		chatID:  cfg.tgChatID,
		client:  &http.Client{Transport: transport.Clone(), Timeout: 10 * time.Second},
		monitor: mon,
	}
	return &server{
		apiBase:    apiBase,
		client:     &http.Client{Transport: transport, Timeout: upstreamTimeout},
		aead:       aead,
		cookieSec:  cfg.cookieSecure,
		trustProxy: cfg.trustProxy,
		staticFS:   sub,
		fileServer: http.FileServer(http.FS(sub)),
		indexHTML:  index,
		limiter:    &rateLimiter{hits: make(map[string][]time.Time), limit: loginRateLimit, window: loginRateWindow},
		monitor:    mon,
		telegram:   tg,
	}, nil
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, "ok")
	})
	mux.HandleFunc("POST /bff/login", s.handleLogin)
	mux.HandleFunc("POST /bff/login-qr", s.handleLoginQR)
	mux.HandleFunc("POST /bff/logout", s.handleLogout)
	mux.HandleFunc("GET /bff/session", s.handleSession)
	mux.HandleFunc("GET /bff/api/gym-checkins", s.handleGymCheckins)
	mux.HandleFunc("GET /bff/api/gym-checkins/alerts", s.handleGymCheckinAlerts)
	mux.HandleFunc("/bff/api/", s.handleAPI)
	mux.HandleFunc("/bff/", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotFound, map[string]any{"message": "Endpoint tidak ditemukan."})
	})
	mux.HandleFunc("/", s.handleStatic)
	return securityHeaders(mux)
}

func securityHeaders(next http.Handler) http.Handler {
	const csp = "default-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-src https://www.youtube-nocookie.com https://www.youtube.com; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Permissions-Policy", "camera=(self), microphone=(), geolocation=()")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		if strings.HasPrefix(r.URL.Path, "/bff/") {
			h.Set("Cache-Control", "no-store")
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", contentTypeJSON)
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]any{"message": msg})
}

type sessionData struct {
	Token      string `json:"t"`
	MemberCode string `json:"c,omitempty"`
	QRCode     string `json:"q,omitempty"`
}

func (s *server) encryptSession(sess sessionData) (string, error) {
	raw, err := json.Marshal(sess)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, s.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	sealed := s.aead.Seal(nil, nonce, raw, []byte(sessionAAD))
	payload := append(nonce, sealed...)
	return base64.RawURLEncoding.EncodeToString(payload), nil
}

func (s *server) decryptSession(v string) (sessionData, bool) {
	raw, err := base64.RawURLEncoding.DecodeString(v)
	if err != nil {
		return sessionData{}, false
	}
	ns := s.aead.NonceSize()
	if len(raw) <= ns {
		return sessionData{}, false
	}
	plain, err := s.aead.Open(nil, raw[:ns], raw[ns:], []byte(sessionAAD))
	if err != nil {
		return sessionData{}, false
	}
	var sess sessionData
	if json.Unmarshal(plain, &sess) == nil && strings.TrimSpace(sess.Token) != "" {
		return sess, true
	}
	// Backwards compatibility with plain-token cookies
	tok := strings.TrimSpace(string(plain))
	if tok == "" {
		return sessionData{}, false
	}
	return sessionData{Token: tok}, true
}

func (s *server) sessionFromRequest(r *http.Request) (sessionData, bool) {
	c, err := r.Cookie(cookieName)
	if err != nil || c.Value == "" {
		return sessionData{}, false
	}
	return s.decryptSession(c.Value)
}

func (s *server) tokenFromRequest(r *http.Request) string {
	sess, ok := s.sessionFromRequest(r)
	if !ok {
		return ""
	}
	return sess.Token
}

func (s *server) setSessionCookie(w http.ResponseWriter, r *http.Request, sess sessionData) error {
	val, err := s.encryptSession(sess)
	if err != nil {
		return err
	}
	secure := s.cookieSec || r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    val,
		Path:     "/",
		MaxAge:   sessionMaxAge,
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
	return nil
}

func (s *server) clearSessionCookie(w http.ResponseWriter, r *http.Request) {
	secure := s.cookieSec || r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		Expires:  time.Unix(1, 0),
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
}

func (s *server) clientIP(r *http.Request) string {
	if s.trustProxy {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			first := strings.TrimSpace(strings.Split(xff, ",")[0])
			if first != "" {
				return first
			}
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil && host != "" {
		return host
	}
	return r.RemoteAddr
}

func (s *server) upstreamURL(reqPath, rawQuery string) string {
	u := *s.apiBase
	base := strings.TrimRight(u.Path, "/")
	if !strings.HasPrefix(reqPath, "/") {
		reqPath = "/" + reqPath
	}
	u.Path = base + reqPath
	u.RawPath = ""
	u.RawQuery = rawQuery
	return u.String()
}

func (s *server) callUpstream(ctx context.Context, method, reqPath, rawQuery, token, contentType string, body []byte) (*http.Response, []byte, error) {
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, s.upstreamURL(reqPath, rawQuery), reader)
	if err != nil {
		return nil, nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", defaultUserAgent)
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return resp, nil, err
	}
	return resp, data, nil
}

func parseJSONMap(body []byte) map[string]any {
	var m map[string]any
	if err := json.Unmarshal(body, &m); err != nil {
		return nil
	}
	return m
}

func tokenKey(name string) bool {
	n := strings.ToLower(strings.ReplaceAll(name, "-", "_"))
	switch n {
	case "token", "access_token", "api_token", "auth_token", "bearer_token":
		return true
	}
	return false
}

func extractToken(v any, depth int) string {
	if depth > 5 {
		return ""
	}
	m, ok := v.(map[string]any)
	if !ok {
		return ""
	}
	for k, val := range m {
		if tokenKey(k) {
			if str, ok := val.(string); ok && strings.TrimSpace(str) != "" {
				return strings.TrimSpace(str)
			}
		}
	}
	for _, nest := range []string{"data", "result", "auth", "payload"} {
		if sub, ok := m[nest]; ok {
			if tok := extractToken(sub, depth+1); tok != "" {
				return tok
			}
		}
	}
	return ""
}

func looksLikeIdentity(m map[string]any) bool {
	for _, k := range []string{"id", "name", "phone", "member_code", "email", "role", "photo", "photo_url", "membership", "package"} {
		if _, ok := m[k]; ok {
			return true
		}
	}
	return false
}

func extractUser(v any) any {
	root, ok := v.(map[string]any)
	if !ok {
		return nil
	}
	for _, k := range []string{"user", "member", "profile"} {
		if u, ok := root[k]; ok && u != nil {
			return u
		}
	}
	if data, ok := root["data"]; ok {
		if dm, ok := data.(map[string]any); ok {
			for _, k := range []string{"user", "member", "profile"} {
				if u, ok := dm[k]; ok && u != nil {
					return u
				}
			}
			if looksLikeIdentity(dm) {
				return dm
			}
		}
	}
	if looksLikeIdentity(root) {
		return root
	}
	return nil
}

var sensitiveKeyParts = []string{"token", "password", "secret", "authorization"}

func scrubSensitive(v any) any {
	switch x := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(x))
		for k, val := range x {
			lk := strings.ToLower(k)
			skip := false
			for _, part := range sensitiveKeyParts {
				if strings.Contains(lk, part) {
					skip = true
					break
				}
			}
			if skip {
				continue
			}
			out[k] = scrubSensitive(val)
		}
		return out
	case []any:
		out := make([]any, 0, len(x))
		for _, val := range x {
			out = append(out, scrubSensitive(val))
		}
		return out
	default:
		return v
	}
}

func (s *server) fetchMe(ctx context.Context, token string) (any, int, error) {
	resp, body, err := s.callUpstream(ctx, http.MethodGet, "/me", "", token, "", nil)
	if err != nil {
		return nil, 0, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, resp.StatusCode, nil
	}
	parsed := parseJSONMap(body)
	if parsed == nil {
		return nil, resp.StatusCode, nil
	}
	if data, ok := parsed["data"]; ok {
		if dm, ok := data.(map[string]any); ok {
			return scrubSensitive(dm), resp.StatusCode, nil
		}
	}
	return scrubSensitive(parsed), resp.StatusCode, nil
}

func decodeBody(w http.ResponseWriter, r *http.Request, max int64, dst any) (int, error) {
	r.Body = http.MaxBytesReader(w, r.Body, max)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			return http.StatusRequestEntityTooLarge, errors.New("Permintaan terlalu besar.")
		}
		return http.StatusBadRequest, errors.New("Format permintaan tidak valid.")
	}
	return 0, nil
}

var cfCodePattern = regexp.MustCompile(`(?i)^CF[-_A-Z0-9]{2,}$`)

func findStringByKeys(v any, keys []string, depth int) string {
	if depth > 5 {
		return ""
	}
	switch x := v.(type) {
	case map[string]any:
		for _, k := range keys {
			if raw, ok := x[k]; ok {
				if str, ok := raw.(string); ok {
					str = strings.TrimSpace(str)
					if str != "" && len(str) <= 256 {
						return str
					}
				}
			}
		}
		for _, val := range x {
			if hit := findStringByKeys(val, keys, depth+1); hit != "" {
				return hit
			}
		}
	case []any:
		for _, item := range x {
			if hit := findStringByKeys(item, keys, depth+1); hit != "" {
				return hit
			}
		}
	}
	return ""
}

func findCFString(v any, depth int) string {
	if depth > 5 {
		return ""
	}
	switch x := v.(type) {
	case string:
		s := strings.TrimSpace(x)
		if cfCodePattern.MatchString(s) && len(s) <= 256 {
			return s
		}
	case map[string]any:
		for _, val := range x {
			if hit := findCFString(val, depth+1); hit != "" {
				return hit
			}
		}
	case []any:
		for _, item := range x {
			if hit := findCFString(item, depth+1); hit != "" {
				return hit
			}
		}
	}
	return ""
}

func extractSessionCodes(v any) (memberCode, qrCode string) {
	memberCode = findStringByKeys(v, []string{"member_code", "kode_member", "membership_code", "member_no", "member_number", "no_member", "card_number", "card_code", "code"}, 0)
	if memberCode == "" {
		memberCode = findCFString(v, 0)
	}
	qrCode = findStringByKeys(v, []string{"qr_code", "qr_data", "qr_string", "qr_value", "barcode"}, 0)
	return memberCode, qrCode
}

func injectSessionCodes(user any, sess sessionData) any {
	m, ok := user.(map[string]any)
	if !ok {
		return user
	}
	if sess.MemberCode != "" {
		if cur := findStringByKeys(m, []string{"member_code", "kode_member", "membership_code", "member_no", "member_number", "no_member"}, 0); cur == "" {
			m["member_code"] = sess.MemberCode
		}
	}
	if sess.QRCode != "" {
		if cur := findStringByKeys(m, []string{"qr_code", "qr_data", "qr_string", "qr_value", "barcode"}, 0); cur == "" {
			m["qr_code"] = sess.QRCode
		}
	}
	return m
}

func (s *server) completeLogin(w http.ResponseWriter, r *http.Request, upstreamPath string, payload any) {
	if !s.limiter.allow(s.clientIP(r)) {
		writeError(w, http.StatusTooManyRequests, "Terlalu banyak percobaan masuk. Coba lagi nanti.")
		return
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal membuat permintaan.")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), upstreamTimeout)
	defer cancel()
	resp, body, err := s.callUpstream(ctx, http.MethodPost, upstreamPath, "", "", "application/json", raw)
	if err != nil {
		log.Printf("upstream %s error: %v", upstreamPath, err)
		writeError(w, http.StatusBadGateway, "Gagal terhubung ke server. Coba lagi.")
		return
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		writeUpstreamError(w, resp.StatusCode, body)
		return
	}
	parsed := parseJSONMap(body)
	token := extractToken(parsed, 0)
	if token == "" {
		writeError(w, http.StatusBadGateway, "Token tidak ditemukan pada respons server.")
		return
	}
	memberCode, qrCode := extractSessionCodes(parsed)
	user := scrubSensitive(extractUser(parsed))
	if user == nil {
		if me, _, err := s.fetchMe(ctx, token); err == nil && me != nil {
			user = me
			if memberCode == "" || qrCode == "" {
				mc, qc := extractSessionCodes(me)
				if memberCode == "" {
					memberCode = mc
				}
				if qrCode == "" {
					qrCode = qc
				}
			}
		}
	}
	sess := sessionData{Token: token, MemberCode: memberCode, QRCode: qrCode}
	if err := s.setSessionCookie(w, r, sess); err != nil {
		writeError(w, http.StatusInternalServerError, "Gagal membuat sesi.")
		return
	}
	user = injectSessionCodes(user, sess)
	writeJSON(w, http.StatusOK, map[string]any{
		"authenticated": true,
		"user":          user,
	})
}

func writeUpstreamError(w http.ResponseWriter, status int, body []byte) {
	var parsed any
	if json.Unmarshal(body, &parsed) == nil {
		w.Header().Set("Content-Type", contentTypeJSON)
		w.WriteHeader(status)
		_, _ = w.Write(body)
		return
	}
	msg := "Permintaan gagal diproses server."
	if status == http.StatusUnauthorized {
		msg = "Sesi tidak valid atau sudah berakhir."
	}
	writeError(w, status, msg)
}

func (s *server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Phone    string `json:"phone"`
		Password string `json:"password"`
	}
	if status, err := decodeBody(w, r, maxLoginBody, &req); err != nil {
		writeError(w, status, err.Error())
		return
	}
	req.Phone = strings.TrimSpace(req.Phone)
	if req.Phone == "" || req.Password == "" {
		writeError(w, http.StatusUnprocessableEntity, "No. HP dan Password harus diisi.")
		return
	}
	s.completeLogin(w, r, "/login", map[string]string{"phone": req.Phone, "password": req.Password})
}

func (s *server) handleLoginQR(w http.ResponseWriter, r *http.Request) {
	var req struct {
		QRData string `json:"qr_data"`
	}
	if status, err := decodeBody(w, r, maxLoginBody, &req); err != nil {
		writeError(w, status, err.Error())
		return
	}
	req.QRData = strings.TrimSpace(req.QRData)
	if req.QRData == "" {
		writeError(w, http.StatusUnprocessableEntity, "Kode QR harus diisi.")
		return
	}
	s.completeLogin(w, r, "/login-qr", map[string]string{"qr_data": req.QRData})
}

func (s *server) handleLogout(w http.ResponseWriter, r *http.Request) {
	if token := s.tokenFromRequest(r); token != "" {
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()
		if _, _, err := s.callUpstream(ctx, http.MethodPost, "/logout", "", token, "application/json", []byte("{}")); err != nil {
			log.Printf("upstream /logout error: %v", err)
		}
	}
	s.clearSessionCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]any{"success": true})
}

func (s *server) handleSession(w http.ResponseWriter, r *http.Request) {
	sess, ok := s.sessionFromRequest(r)
	if !ok || sess.Token == "" {
		writeJSON(w, http.StatusOK, map[string]any{"authenticated": false})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), upstreamTimeout)
	defer cancel()
	user, status, err := s.fetchMe(ctx, sess.Token)
	if err != nil {
		log.Printf("upstream /me error: %v", err)
		writeError(w, http.StatusBadGateway, "Gagal memeriksa sesi. Coba lagi.")
		return
	}
	if status == http.StatusUnauthorized {
		s.clearSessionCookie(w, r)
		writeJSON(w, http.StatusOK, map[string]any{"authenticated": false})
		return
	}
	if status < 200 || status >= 300 {
		writeError(w, status, "Gagal memeriksa sesi.")
		return
	}
	user = injectSessionCodes(user, sess)
	writeJSON(w, http.StatusOK, map[string]any{"authenticated": true, "user": user})
}

/* ---------- Gym Check-in Monitor (upstream Laravel session) ---------- */

var (
	reCSRFToken   = regexp.MustCompile(`name=["']_token["'][^>]*value=["']([^"']+)["']`)
	reTBody       = regexp.MustCompile(`(?is)<tbody[^>]*>(.*?)</tbody>`)
	reTR          = regexp.MustCompile(`(?is)<tr[^>]*>(.*?)</tr>`)
	reTD          = regexp.MustCompile(`(?is)<td[^>]*>(.*?)</td>`)
	reMemberName  = regexp.MustCompile(`(?is)class=["'][^"']*text-gray-900[^"']*["'][^>]*>(.*?)</div>`)
	reTagStrip    = regexp.MustCompile(`(?s)<[^>]+>`)
	reSpace       = regexp.MustCompile(`\s+`)
	reTotalResult = regexp.MustCompile(`(?is)Showing(?:\s|<[^>]+>)+\d+(?:\s|<[^>]+>)+to(?:\s|<[^>]+>)+\d+(?:\s|<[^>]+>)+of(?:\s|<[^>]+>)+([0-9,]+)(?:\s|<[^>]+>)+results`)
	rePageParam   = regexp.MustCompile(`page=(\d+)`)
)

func cleanHTMLText(s string) string {
	s = reTagStrip.ReplaceAllString(s, " ")
	s = html.UnescapeString(s)
	return strings.TrimSpace(reSpace.ReplaceAllString(s, " "))
}

type attendanceItem struct {
	Time       string `json:"time"`
	Name       string `json:"name"`
	MemberCode string `json:"member_code"`
	Method     string `json:"method"`
}

type attendancePage struct {
	Items    []attendanceItem `json:"items"`
	Total    int              `json:"total"`
	Page     int              `json:"page"`
	LastPage int              `json:"last_page"`
}

func parseAttendancesHTML(raw []byte, curPage int) attendancePage {
	if curPage < 1 {
		curPage = 1
	}
	doc := string(raw)
	out := attendancePage{
		Items:    make([]attendanceItem, 0),
		Page:     curPage,
		LastPage: 1,
	}
	if m := reTotalResult.FindStringSubmatch(doc); len(m) == 2 {
		if n, err := strconv.Atoi(strings.ReplaceAll(m[1], ",", "")); err == nil {
			out.Total = n
		}
	}
	for _, pm := range rePageParam.FindAllStringSubmatch(doc, -1) {
		if n, err := strconv.Atoi(pm[1]); err == nil && n > out.LastPage {
			out.LastPage = n
		}
	}
	if out.Total > 0 {
		calc := (out.Total + 14) / 15
		if calc > out.LastPage {
			out.LastPage = calc
		}
	}

	tb := reTBody.FindStringSubmatch(doc)
	if len(tb) < 2 {
		return out
	}
	for _, tr := range reTR.FindAllStringSubmatch(tb[1], -1) {
		tds := reTD.FindAllStringSubmatch(tr[1], -1)
		if len(tds) < 4 {
			continue
		}
		name := ""
		if nm := reMemberName.FindStringSubmatch(tds[1][1]); len(nm) == 2 {
			name = cleanHTMLText(nm[1])
		} else {
			name = cleanHTMLText(tds[1][1])
		}
		item := attendanceItem{
			Time:       cleanHTMLText(tds[0][1]),
			Name:       name,
			MemberCode: cleanHTMLText(tds[2][1]),
			Method:     cleanHTMLText(tds[3][1]),
		}
		if item.Name != "" || item.MemberCode != "" || item.Time != "" {
			out.Items = append(out.Items, item)
		}
	}
	if out.Total == 0 && len(out.Items) > 0 {
		out.Total = len(out.Items)
	}
	return out
}

func (m *monitorClient) loginLocked(ctx context.Context) error {
	if m.email == "" || m.pin == "" || m.pass == "" {
		return errors.New("kredensial monitoring belum dikonfigurasi")
	}
	jar, _ := cookiejar.New(nil)
	m.client.Jar = jar
	m.loggedIn = false

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, m.baseURL+"/login", nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", defaultUserAgent)
	resp, err := m.client.Do(req)
	if err != nil {
		return err
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	resp.Body.Close()
	if err != nil {
		return err
	}
	match := reCSRFToken.FindSubmatch(body)
	if len(match) < 2 {
		return errors.New("token CSRF login monitoring tidak ditemukan")
	}

	form := url.Values{
		"_token":   {string(match[1])},
		"email":    {m.email},
		"pin":      {m.pin},
		"password": {m.pass},
	}
	postReq, err := http.NewRequestWithContext(ctx, http.MethodPost, m.baseURL+"/login", strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	postReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	postReq.Header.Set("User-Agent", defaultUserAgent)
	postReq.Header.Set("Referer", m.baseURL+"/login")
	postResp, err := m.client.Do(postReq)
	if err != nil {
		return err
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(postResp.Body, 2<<20))
	postResp.Body.Close()
	if postResp.StatusCode >= 400 || strings.Contains(postResp.Request.URL.Path, "/login") {
		return errors.New("login ke monitoring.ciptafit.com gagal (cek email, PIN, atau password)")
	}
	m.loggedIn = true
	return nil
}

func (m *monitorClient) configured() bool {
	return m != nil && m.email != "" && m.pin != "" && m.pass != ""
}

func (m *monitorClient) fetchLocked(ctx context.Context, target string, acceptJSON bool) ([]byte, error) {
	if !m.loggedIn {
		if err := m.loginLocked(ctx); err != nil {
			return nil, err
		}
	}
	for attempt := 0; attempt < 2; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("User-Agent", defaultUserAgent)
		if acceptJSON {
			req.Header.Set("Accept", "application/json")
		}
		resp, err := m.client.Do(req)
		if err != nil {
			return nil, err
		}
		body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
		resp.Body.Close()
		if err != nil {
			return nil, err
		}
		if strings.Contains(resp.Request.URL.Path, "/login") {
			if attempt == 0 {
				if err := m.loginLocked(ctx); err != nil {
					return nil, err
				}
				continue
			}
			return nil, errors.New("sesi monitoring berakhir")
		}
		if resp.StatusCode >= 400 {
			return nil, fmt.Errorf("upstream status %d", resp.StatusCode)
		}
		return body, nil
	}
	return nil, errors.New("gagal mengambil data monitoring")
}

func (m *monitorClient) fetchAttendances(ctx context.Context, search, date string, page int) (attendancePage, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if page < 1 {
		page = 1
	}
	q := url.Values{}
	if search != "" {
		q.Set("search", search)
	}
	if date != "" {
		q.Set("date", date)
	}
	if page > 1 {
		q.Set("page", strconv.Itoa(page))
	}
	target := m.baseURL + "/attendances"
	if enc := q.Encode(); enc != "" {
		target += "?" + enc
	}
	body, err := m.fetchLocked(ctx, target, false)
	if err != nil {
		return attendancePage{}, err
	}
	return parseAttendancesHTML(body, page), nil
}

func (m *monitorClient) fetchRecentCheckins(ctx context.Context, lastID string) ([]byte, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.alertsLastID == lastID && len(m.alertsCache) > 0 && time.Since(m.alertsCacheAt) < alertsCacheTTL {
		return m.alertsCache, nil
	}
	q := url.Values{}
	q.Set("last_id", lastID)
	target := m.baseURL + "/api/recent-checkins?" + q.Encode()
	body, err := m.fetchLocked(ctx, target, true)
	if err != nil {
		return nil, err
	}
	m.alertsLastID = lastID
	m.alertsCache = body
	m.alertsCacheAt = time.Now()
	return body, nil
}

type recentCheckinAlert struct {
	AttendanceID int64  `json:"attendance_id"`
	UserName     string `json:"user_name"`
	Message      string `json:"message"`
	Type         string `json:"type"`
}

type recentCheckinsResp struct {
	Alerts []recentCheckinAlert `json:"alerts"`
}

type telegramNotifier struct {
	apiBase string
	token   string
	chatID  string
	client  *http.Client
	monitor *monitorClient
}

type alertPollerState struct {
	initialized bool
	lastID      int64
	seen        map[string]time.Time
}

func (t *telegramNotifier) configured() bool {
	return t != nil && t.token != "" && t.chatID != ""
}

func (t *telegramNotifier) sendMessage(ctx context.Context, htmlText string) error {
	payload, err := json.Marshal(map[string]any{
		"chat_id":                  t.chatID,
		"text":                     htmlText,
		"parse_mode":               "HTML",
		"disable_web_page_preview": true,
	})
	if err != nil {
		return err
	}
	endpoint := fmt.Sprintf("%s/bot%s/sendMessage", t.apiBase, url.PathEscape(t.token))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return errors.New("gagal membuat request telegram")
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", defaultUserAgent)
	resp, err := t.client.Do(req)
	if err != nil {
		return errors.New("gagal menghubungi Telegram API")
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
	if resp.StatusCode >= 400 {
		return fmt.Errorf("telegram API status %d", resp.StatusCode)
	}
	return nil
}

func cleanAlertMessage(msg string) string {
	s := strings.TrimSpace(msg)
	for _, prefix := range []string{"⚠️ PENGINGAT CHECK-IN:", "⚠ PENGINGAT CHECK-IN:", "✅"} {
		s = strings.TrimSpace(strings.TrimPrefix(s, prefix))
	}
	return s
}

func (t *telegramNotifier) sourceHost() string {
	if t.monitor != nil && t.monitor.baseURL != "" {
		if u, err := url.Parse(t.monitor.baseURL); err == nil && u.Host != "" {
			return u.Host
		}
	}
	return "monitoring.ciptafit.com"
}

func (t *telegramNotifier) formatAlert(ctx context.Context, a recentCheckinAlert) string {
	alertLabel := "✅ <b>CHECK-IN MASUK</b>"
	if strings.EqualFold(strings.TrimSpace(a.Type), "warning") {
		alertLabel = "⚠️ <b>PERINGATAN CHECK-IN</b>"
	}
	name := strings.TrimSpace(a.UserName)
	if name == "" {
		name = "Member"
	}

	var memberCode, method, checkTime string
	if t.monitor.configured() && a.UserName != "" {
		lookupCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
		today := time.Now().Format("2006-01-02")
		if page, err := t.monitor.fetchAttendances(lookupCtx, a.UserName, today, 1); err == nil && len(page.Items) > 0 {
			match := page.Items[0]
			for _, it := range page.Items {
				if strings.EqualFold(strings.TrimSpace(it.Name), name) {
					match = it
					break
				}
			}
			memberCode = match.MemberCode
			method = match.Method
			checkTime = match.Time
		}
		cancel()
	}

	lines := []string{
		"🏋️ <b>Ciptafit Gym Monitor</b>",
		fmt.Sprintf("Sumber: <code>%s</code>", html.EscapeString(t.sourceHost())),
		"Alert: " + alertLabel,
		"",
		"━━━━━━━━━━━━━━",
		fmt.Sprintf("• Member : <b>%s</b>", html.EscapeString(name)),
	}
	if memberCode != "" && memberCode != "-" {
		lines = append(lines, fmt.Sprintf("• ID     : <code>%s</code>", html.EscapeString(memberCode)))
	}
	if method != "" && method != "-" {
		lines = append(lines, "• Metode : "+html.EscapeString(method))
	}
	if checkTime != "" && checkTime != "-" {
		lines = append(lines, "• Waktu  : "+html.EscapeString(checkTime))
	}
	if msg := cleanAlertMessage(a.Message); msg != "" {
		info := html.EscapeString(msg)
		if a.AttendanceID > 0 {
			info += fmt.Sprintf(" (#%d)", a.AttendanceID)
		}
		lines = append(lines, "• Info   : "+info)
	} else if a.AttendanceID > 0 {
		lines = append(lines, fmt.Sprintf("• Info   : #%d", a.AttendanceID))
	}
	return strings.Join(lines, "\n")
}

func (t *telegramNotifier) pollOnce(ctx context.Context, st *alertPollerState) error {
	if st.seen == nil {
		st.seen = make(map[string]time.Time)
	}
	now := time.Now()
	for k, ts := range st.seen {
		if now.Sub(ts) > 5*time.Minute {
			delete(st.seen, k)
		}
	}

	fetchCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	body, err := t.monitor.fetchRecentCheckins(fetchCtx, strconv.FormatInt(st.lastID, 10))
	cancel()
	if err != nil {
		return err
	}
	var parsed recentCheckinsResp
	if err := json.Unmarshal(body, &parsed); err != nil {
		return err
	}

	maxID := st.lastID
	for _, a := range parsed.Alerts {
		if a.AttendanceID > maxID {
			maxID = a.AttendanceID
		}
		if !st.initialized {
			continue
		}
		key := fmt.Sprintf("%d:%s:%s", a.AttendanceID, a.UserName, a.Message)
		if _, dup := st.seen[key]; dup {
			continue
		}
		st.seen[key] = now
		msg := t.formatAlert(ctx, a)
		sendCtx, sendCancel := context.WithTimeout(ctx, 10*time.Second)
		if err := t.sendMessage(sendCtx, msg); err != nil {
			log.Printf("telegram sendMessage error: %v", err)
		}
		sendCancel()
	}
	st.lastID = maxID
	st.initialized = true
	return nil
}

func (t *telegramNotifier) pollLoop(ctx context.Context) {
	log.Printf("Telegram check-in alert aktif (chat_id=%s, interval=%s)", t.chatID, monitorPollEvery)
	st := &alertPollerState{seen: make(map[string]time.Time)}
	if err := t.pollOnce(ctx, st); err != nil {
		log.Printf("telegram baseline poll warning: %v", err)
	}
	ticker := time.NewTicker(monitorPollEvery)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := t.pollOnce(ctx, st); err != nil {
				log.Printf("telegram poll error: %v", err)
			}
		}
	}
}

func (s *server) handleGymCheckins(w http.ResponseWriter, r *http.Request) {
	if s.tokenFromRequest(r) == "" {
		writeError(w, http.StatusUnauthorized, "Silakan masuk terlebih dahulu.")
		return
	}
	if !s.monitor.configured() {
		writeJSON(w, http.StatusOK, map[string]any{
			"configured": false,
			"items":      []any{},
			"total":      0,
		})
		return
	}
	q := r.URL.Query()
	search := strings.TrimSpace(q.Get("search"))
	date := strings.TrimSpace(q.Get("date"))
	page, _ := strconv.Atoi(q.Get("page"))
	if page < 1 {
		page = 1
	}

	ctx, cancel := context.WithTimeout(r.Context(), upstreamTimeout)
	defer cancel()
	res, err := s.monitor.fetchAttendances(ctx, search, date, page)
	if err != nil {
		log.Printf("monitor fetchAttendances error: %v", err)
		writeError(w, http.StatusBadGateway, "Gagal mengambil data check-in gym.")
		return
	}

	today := time.Now().Format("2006-01-02")
	todayCount := res.Total
	if date != today || search != "" {
		if td, err := s.monitor.fetchAttendances(ctx, "", today, 1); err == nil {
			todayCount = td.Total
		}
	}

	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"configured":  true,
		"items":       res.Items,
		"total":       res.Total,
		"page":        res.Page,
		"last_page":   res.LastPage,
		"today_count": todayCount,
		"updated_at":  time.Now().Format(time.RFC3339),
	})
}

func (s *server) handleGymCheckinAlerts(w http.ResponseWriter, r *http.Request) {
	if s.tokenFromRequest(r) == "" {
		writeError(w, http.StatusUnauthorized, "Silakan masuk terlebih dahulu.")
		return
	}
	if !s.monitor.configured() {
		writeJSON(w, http.StatusOK, map[string]any{"alerts": []any{}})
		return
	}
	lastID := strings.TrimSpace(r.URL.Query().Get("last_id"))
	if lastID == "" {
		lastID = "0"
	}
	if _, err := strconv.ParseInt(lastID, 10, 64); err != nil {
		lastID = "0"
	}

	ctx, cancel := context.WithTimeout(r.Context(), upstreamTimeout)
	defer cancel()
	body, err := s.monitor.fetchRecentCheckins(ctx, lastID)
	if err != nil {
		log.Printf("monitor fetchRecentCheckins error: %v", err)
		writeError(w, http.StatusBadGateway, "Gagal memeriksa check-in terbaru.")
		return
	}
	w.Header().Set("Content-Type", contentTypeJSON)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

type routePolicy struct {
	method  string
	path    string
	pattern *regexp.Regexp
	auth    bool
	maxBody int64
}

var apiRoutes = []routePolicy{
	{method: "GET", path: "/settings"},
	{method: "GET", path: "/packages"},
	{method: "GET", path: "/payment-methods"},
	{method: "GET", path: "/promos"},
	{method: "GET", path: "/videos"},
	{method: "GET", path: "/me", auth: true},
	{method: "GET", path: "/checkins", auth: true},
	{method: "GET", path: "/payments", auth: true},
	{method: "POST", path: "/payments", auth: true, maxBody: maxUploadBody},
	{method: "POST", path: "/checkout", auth: true, maxBody: maxJSONBody},
	{method: "POST", path: "/member-scan-checkin", auth: true, maxBody: maxLoginBody},
	{method: "POST", path: "/me/photo", auth: true, maxBody: maxPhotoBody},
	{method: "GET", path: "/programs", auth: true},
	{method: "GET", path: "/programs/history", auth: true},
	{method: "GET", path: "/progress", auth: true},
	{method: "GET", path: "/notifications", auth: true},
	{method: "GET", path: "/sessions", auth: true},
	{method: "POST", path: "/sessions", auth: true, maxBody: maxLoginBody},
	{method: "POST", pattern: regexp.MustCompile(`^/sessions/[A-Za-z0-9_-]+/complete$`), auth: true, maxBody: maxLoginBody},
}

func isMultipart(contentType string) bool {
	mt, _, err := mime.ParseMediaType(contentType)
	return err == nil && mt == "multipart/form-data"
}

func (s *server) handleAPI(w http.ResponseWriter, r *http.Request) {
	reqPath := strings.TrimPrefix(r.URL.Path, "/bff/api")
	if reqPath == "" {
		reqPath = "/"
	}
	var policy *routePolicy
	pathKnown := false
	for i := range apiRoutes {
		p := &apiRoutes[i]
		match := false
		if p.pattern != nil {
			match = p.pattern.MatchString(reqPath)
		} else {
			match = p.path == reqPath
		}
		if !match {
			continue
		}
		pathKnown = true
		if p.method == r.Method {
			policy = p
			break
		}
	}
	if policy == nil {
		if pathKnown {
			writeError(w, http.StatusMethodNotAllowed, "Metode tidak diizinkan untuk endpoint ini.")
			return
		}
		writeError(w, http.StatusNotFound, "Endpoint tidak diizinkan.")
		return
	}
	sess, hasSess := s.sessionFromRequest(r)
	token := sess.Token
	if policy.auth && (!hasSess || token == "") {
		writeError(w, http.StatusUnauthorized, "Silakan masuk terlebih dahulu.")
		return
	}
	contentType := r.Header.Get("Content-Type")
	var body []byte
	if r.Method == http.MethodPost {
		if policy.maxBody > 0 {
			r.Body = http.MaxBytesReader(w, r.Body, policy.maxBody)
		}
		data, err := io.ReadAll(r.Body)
		if err != nil {
			var mbe *http.MaxBytesError
			if errors.As(err, &mbe) {
				writeError(w, http.StatusRequestEntityTooLarge, "Ukuran permintaan terlalu besar.")
				return
			}
			writeError(w, http.StatusBadRequest, "Gagal membaca permintaan.")
			return
		}
		if policy.maxBody > 0 && len(data) == 0 && reqPath == "/checkout" {
			data = []byte("{}")
			contentType = "application/json"
		}
		body = data
	}
	if reqPath == "/payments" && r.Method == http.MethodPost && !isMultipart(contentType) {
		writeError(w, http.StatusUnsupportedMediaType, "Upload bukti pembayaran harus multipart/form-data.")
		return
	}
	if (reqPath == "/me/photo" || reqPath == "/member-scan-checkin" || reqPath == "/sessions") && r.Method == http.MethodPost {
		// multipart for photo, JSON for the rest; upstream validates details.
		if reqPath == "/me/photo" && !isMultipart(contentType) {
			writeError(w, http.StatusUnsupportedMediaType, "Upload foto harus multipart/form-data.")
			return
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), upstreamTimeout)
	defer cancel()
	resp, respBody, err := s.callUpstream(ctx, r.Method, reqPath, r.URL.RawQuery, token, contentType, body)
	if err != nil {
		log.Printf("upstream %s %s error: %v", r.Method, reqPath, err)
		writeError(w, http.StatusBadGateway, "Gagal terhubung ke server. Coba lagi.")
		return
	}
	if resp.StatusCode == http.StatusUnauthorized && token != "" {
		s.clearSessionCookie(w, r)
	}
	if reqPath == "/me" && r.Method == http.MethodGet && resp.StatusCode >= 200 && resp.StatusCode < 300 && (sess.MemberCode != "" || sess.QRCode != "") {
		if parsed := parseJSONMap(respBody); parsed != nil {
			if data, ok := parsed["data"].(map[string]any); ok {
				injectSessionCodes(data, sess)
			} else {
				injectSessionCodes(parsed, sess)
			}
			if enriched, err := json.Marshal(parsed); err == nil {
				respBody = enriched
			}
		}
	}
	if ct := resp.Header.Get("Content-Type"); ct != "" {
		w.Header().Set("Content-Type", ct)
	} else {
		w.Header().Set("Content-Type", contentTypeJSON)
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(resp.StatusCode)
	_, _ = w.Write(respBody)
}

func (s *server) handleStatic(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeError(w, http.StatusMethodNotAllowed, "Metode tidak diizinkan.")
		return
	}
	clean := path.Clean("/" + r.URL.Path)
	rel := strings.TrimPrefix(clean, "/")
	if rel == "" {
		rel = "index.html"
	}
	if info, err := fs.Stat(s.staticFS, rel); err == nil && !info.IsDir() {
		if rel == "index.html" || rel == "sw.js" || rel == "manifest.webmanifest" {
			w.Header().Set("Cache-Control", "no-cache")
		} else {
			w.Header().Set("Cache-Control", "public, max-age=300")
		}
		switch path.Ext(rel) {
		case ".webmanifest":
			w.Header().Set("Content-Type", "application/manifest+json; charset=utf-8")
		case ".svg":
			w.Header().Set("Content-Type", "image/svg+xml")
		default:
			if ct := mime.TypeByExtension(path.Ext(rel)); ct != "" {
				w.Header().Set("Content-Type", ct)
			}
		}
		s.fileServer.ServeHTTP(w, r)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/bff/") {
		writeError(w, http.StatusNotFound, "Endpoint tidak ditemukan.")
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodHead {
		return
	}
	_, _ = w.Write(s.indexHTML)
}

func main() {
	cfg, err := loadConfig()
	if err != nil {
		log.Fatal(err)
	}
	srv, err := newServer(cfg)
	if err != nil {
		log.Fatal(err)
	}
	httpServer := &http.Server{
		Addr:              cfg.addr,
		Handler:           srv.routes(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       90 * time.Second,
		MaxHeaderBytes:    32 << 10,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if srv.telegram.configured() && srv.monitor.configured() {
		go srv.telegram.pollLoop(ctx)
	}

	errCh := make(chan error, 1)
	go func() {
		log.Printf("CIPTAFIT web listening on %s (API: %s)", cfg.addr, cfg.apiBase)
		errCh <- httpServer.ListenAndServe()
	}()

	select {
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	case <-ctx.Done():
		log.Printf("Menutup server dengan aman...")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(shutdownCtx); err != nil {
			log.Printf("shutdown error: %v", err)
		}
	}
}
