package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

func TestSessionPreservesMemberCodeAcrossRefresh(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/login":
			_, _ = w.Write([]byte(`{"token":"tok123","user":{"id":122,"name":"Boang","member_code":"CF-9988","qr_code":"QR-CF-9988"}}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/me":
			// Upstream /me omits member_code & qr_code
			_, _ = w.Write([]byte(`{"data":{"id":122,"name":"Boang"}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer upstream.Close()

	srv, err := newServer(config{
		addr:         ":0",
		apiBase:      upstream.URL + "/api",
		cookieSecret: "test-secret-0123456789abcdef",
	})
	if err != nil {
		t.Fatalf("newServer: %v", err)
	}
	ts := httptest.NewServer(srv.routes())
	defer ts.Close()

	client := ts.Client()
	loginResp, err := client.Post(ts.URL+"/bff/login", "application/json", strings.NewReader(`{"phone":"08123","password":"secret"}`))
	if err != nil {
		t.Fatalf("POST /bff/login: %v", err)
	}
	defer loginResp.Body.Close()
	if loginResp.StatusCode != http.StatusOK {
		t.Fatalf("login status = %d", loginResp.StatusCode)
	}
	cookies := loginResp.Cookies()
	if len(cookies) == 0 {
		t.Fatal("expected session cookie")
	}

	checkEndpoint := func(path string) map[string]any {
		req, _ := http.NewRequest(http.MethodGet, ts.URL+path, nil)
		for _, c := range cookies {
			req.AddCookie(c)
		}
		resp, err := client.Do(req)
		if err != nil {
			t.Fatalf("GET %s: %v", path, err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("GET %s status = %d", path, resp.StatusCode)
		}
		var out map[string]any
		if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
			t.Fatalf("decode %s: %v", path, err)
		}
		return out
	}

	sessOut := checkEndpoint("/bff/session")
	user, _ := sessOut["user"].(map[string]any)
	if user == nil || user["member_code"] != "CF-9988" || user["qr_code"] != "QR-CF-9988" {
		t.Fatalf("unexpected /bff/session user: %#v", sessOut)
	}

	meOut := checkEndpoint("/bff/api/me")
	data, _ := meOut["data"].(map[string]any)
	if data == nil || data["member_code"] != "CF-9988" || data["qr_code"] != "QR-CF-9988" {
		t.Fatalf("unexpected /bff/api/me payload: %#v", meOut)
	}
}

func TestParseAttendancesHTMLAndMemberMonitor(t *testing.T) {
	sampleHTML := `<html><body>
	<table><tbody>
		<tr>
			<td>30 Des 2026, 13:45 WIB</td>
			<td><div class="flex items-center"><div><div>B</div></div><div class="ml-4"><div class="text-sm font-medium text-gray-900">Budi Santoso</div></div></div></td>
			<td>CF-202601-0042</td>
			<td><span>Scan QR</span></td>
		</tr>
	</tbody></table>
	<div>Showing <span class="font-medium">1</span> to <span class="font-medium">1</span> of <span class="font-medium">125</span> results</div>
	<a href="?page=9">9</a>
	</body></html>`

	parsed := parseAttendancesHTML([]byte(sampleHTML), 1)
	if parsed.Total != 125 || parsed.LastPage != 9 || len(parsed.Items) != 1 {
		t.Fatalf("unexpected parsed summary: %+v", parsed)
	}
	if parsed.Items[0].Name != "Budi Santoso" || parsed.Items[0].MemberCode != "CF-202601-0042" || parsed.Items[0].Method != "Scan QR" {
		t.Fatalf("unexpected item: %+v", parsed.Items[0])
	}

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/login":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"token":"tok123","user":{"id":122,"name":"Boang","member_code":"CF-9988"}}`))
		case r.Method == http.MethodGet && r.URL.Path == "/login":
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(`<form><input type="hidden" name="_token" value="csrf123"></form>`))
		case r.Method == http.MethodPost && r.URL.Path == "/login":
			http.Redirect(w, r, "/dashboard", http.StatusFound)
		case r.Method == http.MethodGet && r.URL.Path == "/dashboard":
			_, _ = w.Write([]byte(`ok`))
		case r.Method == http.MethodGet && r.URL.Path == "/attendances":
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(sampleHTML))
		case r.Method == http.MethodGet && r.URL.Path == "/api/recent-checkins":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"alerts":[{"attendance_id":50,"user_name":"Budi Santoso","message":"Check-in sukses","type":"success"}]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer upstream.Close()

	srv, err := newServer(config{
		addr:         ":0",
		apiBase:      upstream.URL + "/api",
		cookieSecret: "test-secret-0123456789abcdef",
		monitorBase:  upstream.URL,
		monitorEmail: "admin@test.local",
		monitorPin:   "123123",
		monitorPass:  "Pass123!",
	})
	if err != nil {
		t.Fatalf("newServer: %v", err)
	}
	ts := httptest.NewServer(srv.routes())
	defer ts.Close()

	client := ts.Client()
	unauthResp, err := client.Get(ts.URL + "/bff/api/gym-checkins")
	if err != nil {
		t.Fatalf("unauth GET: %v", err)
	}
	unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without member session, got %d", unauthResp.StatusCode)
	}

	loginResp, err := client.Post(ts.URL+"/bff/login", "application/json", strings.NewReader(`{"phone":"08123","password":"secret"}`))
	if err != nil {
		t.Fatalf("member login: %v", err)
	}
	loginResp.Body.Close()
	cookies := loginResp.Cookies()

	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/bff/api/gym-checkins", nil)
	for _, c := range cookies {
		req.AddCookie(c)
	}
	ciResp, err := client.Do(req)
	if err != nil {
		t.Fatalf("GET /bff/api/gym-checkins: %v", err)
	}
	defer ciResp.Body.Close()
	if ciResp.StatusCode != http.StatusOK {
		t.Fatalf("gym-checkins status = %d", ciResp.StatusCode)
	}
	var out map[string]any
	if err := json.NewDecoder(ciResp.Body).Decode(&out); err != nil {
		t.Fatalf("decode checkins: %v", err)
	}
	if int(out["total"].(float64)) != 125 {
		t.Fatalf("expected total 125, got %v", out["total"])
	}

	req2, _ := http.NewRequest(http.MethodGet, ts.URL+"/bff/api/gym-checkins/alerts?last_id=0", nil)
	for _, c := range cookies {
		req2.AddCookie(c)
	}
	alResp, err := client.Do(req2)
	if err != nil {
		t.Fatalf("GET /bff/api/gym-checkins/alerts: %v", err)
	}
	defer alResp.Body.Close()
	if alResp.StatusCode != http.StatusOK {
		t.Fatalf("alerts status = %d", alResp.StatusCode)
	}
	var alOut map[string]any
	if err := json.NewDecoder(alResp.Body).Decode(&alOut); err != nil {
		t.Fatalf("decode alerts: %v", err)
	}
	alerts, _ := alOut["alerts"].([]any)
	if len(alerts) != 1 {
		t.Fatalf("expected 1 alert, got %v", alOut)
	}
}

func TestTelegramNotifierPollsAndForwardsNewCheckin(t *testing.T) {
	var mu sync.Mutex
	pollStep := 0
	var sentMessages []map[string]any

	sampleHTML := `<html><body><table><tbody><tr>
		<td>30 Des 2026, 15:40 WIB</td>
		<td><div class="text-sm font-medium text-gray-900">Andi Pratama</div></td>
		<td>CF-202601-0122</td>
		<td><span>Face Recognition</span></td>
	</tr></tbody></table><div>Showing <span>1</span> to <span>1</span> of <span>1</span> results</div></body></html>`

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/login":
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(`<form><input type="hidden" name="_token" value="csrf123"></form>`))
		case r.Method == http.MethodPost && r.URL.Path == "/login":
			http.Redirect(w, r, "/dashboard", http.StatusFound)
		case r.Method == http.MethodGet && r.URL.Path == "/dashboard":
			_, _ = w.Write([]byte(`ok`))
		case r.Method == http.MethodGet && r.URL.Path == "/attendances":
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(sampleHTML))
		case r.Method == http.MethodGet && r.URL.Path == "/api/recent-checkins":
			w.Header().Set("Content-Type", "application/json")
			mu.Lock()
			pollStep++
			step := pollStep
			mu.Unlock()
			if step == 1 {
				_, _ = w.Write([]byte(`{"alerts":[{"attendance_id":10,"user_name":"Old Member","message":"Old","type":"success"}]}`))
				return
			}
			_, _ = w.Write([]byte(`{"alerts":[{"attendance_id":11,"user_name":"Andi Pratama","message":"✅ Check-in berhasil","type":"success"}]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer upstream.Close()

	tgMock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/botsecret-token-123/sendMessage" {
			t.Fatalf("unexpected telegram path: %s", r.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode telegram body: %v", err)
		}
		mu.Lock()
		sentMessages = append(sentMessages, body)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer tgMock.Close()

	srv, err := newServer(config{
		addr:         ":0",
		apiBase:      upstream.URL + "/api",
		cookieSecret: "test-secret-0123456789abcdef",
		monitorBase:  upstream.URL,
		monitorEmail: "admin@test.local",
		monitorPin:   "123123",
		monitorPass:  "Pass123!",
		tgToken:      "secret-token-123",
		tgChatID:     "100000001",
		tgAPIBase:    tgMock.URL,
	})
	if err != nil {
		t.Fatalf("newServer: %v", err)
	}

	st := &alertPollerState{}
	ctx := context.Background()

	// Step 1: Baseline poll must not spam old alerts
	if err := srv.telegram.pollOnce(ctx, st); err != nil {
		t.Fatalf("baseline pollOnce: %v", err)
	}
	if len(sentMessages) != 0 || st.lastID != 10 {
		t.Fatalf("expected 0 sent on baseline and lastID=10, got sent=%d lastID=%d", len(sentMessages), st.lastID)
	}

	// Step 2: New alert arrives -> forwarded with attendance enrichment
	if err := srv.telegram.pollOnce(ctx, st); err != nil {
		t.Fatalf("second pollOnce: %v", err)
	}
	if len(sentMessages) != 1 || st.lastID != 11 {
		t.Fatalf("expected 1 sent and lastID=11, got sent=%d lastID=%d", len(sentMessages), st.lastID)
	}
	txt, _ := sentMessages[0]["text"].(string)
	if !strings.Contains(txt, "Sumber:") || !strings.Contains(txt, "CHECK-IN MASUK") || !strings.Contains(txt, "Andi Pratama") || !strings.Contains(txt, "CF-202601-0122") || !strings.Contains(txt, "Face Recognition") {
		t.Fatalf("unexpected telegram text: %q", txt)
	}

	// Step 3: Duplicate alert on immediate next poll is ignored
	srv.monitor.alertsCache = nil
	if err := srv.telegram.pollOnce(ctx, st); err != nil {
		t.Fatalf("third pollOnce: %v", err)
	}
	if len(sentMessages) != 1 {
		t.Fatalf("expected duplicate alert suppressed, got sent=%d", len(sentMessages))
	}
}

