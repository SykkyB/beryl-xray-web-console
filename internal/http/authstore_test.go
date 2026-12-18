package http

import (
	"encoding/json"
	nethttp "net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"beryl-xray-web-console/internal/config"

	"golang.org/x/crypto/bcrypt"
)

func authServer(t *testing.T, configHash string) (nethttp.Handler, *AuthStore) {
	t.Helper()
	st, err := NewAuthStore(filepath.Join(t.TempDir(), "auth.json"), configHash)
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{Cfg: &config.Config{Auth: config.AuthConfig{Username: "admin"}}, Auth: st}
	mux := nethttp.NewServeMux()
	mux.HandleFunc("GET /api/admin/auth", s.handleAdminAuth)
	mux.HandleFunc("POST /api/admin/password", s.handleAdminPassword)
	return BasicAuth("admin", st, mux), st
}

func call(h nethttp.Handler, pass, method, path, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.SetBasicAuth("admin", pass)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestDefaultPasswordThenChange(t *testing.T) {
	h, st := authServer(t, "")
	if w := call(h, "nope", "GET", "/api/admin/auth", ""); w.Code != 401 {
		t.Fatalf("wrong password: %d", w.Code)
	}
	w := call(h, "admin", "GET", "/api/admin/auth", "")
	var a map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &a)
	if w.Code != 200 || a["default_password"] != true {
		t.Fatalf("default login: %d %v", w.Code, a)
	}

	for body, want := range map[string]int{
		`{"current":"wrong","new":"longenough1"}`:                     403,
		`{"current":"admin","new":"short"}`:                           400,
		`{"current":"admin","new":"admin"}`:                           400,
		`{"current":"admin","new":"` + strings.Repeat("x", 73) + `"}`: 400,
	} {
		if w := call(h, "admin", "POST", "/api/admin/password", body); w.Code != want {
			t.Errorf("%s: got %d want %d (%s)", body, w.Code, want, w.Body)
		}
	}
	if st.Source() != "default" {
		t.Fatal("rejected requests changed the password")
	}

	if w := call(h, "admin", "POST", "/api/admin/password", `{"current":"admin","new":"s3cret-pass"}`); w.Code != 200 {
		t.Fatalf("change: %d %s", w.Code, w.Body)
	}
	// The old password was memoised by the cache; it must stop working now.
	if w := call(h, "admin", "GET", "/api/admin/auth", ""); w.Code != 401 {
		t.Fatalf("old password still accepted: %d", w.Code)
	}
	w = call(h, "s3cret-pass", "GET", "/api/admin/auth", "")
	_ = json.Unmarshal(w.Body.Bytes(), &a)
	if w.Code != 200 || a["default_password"] != false || a["source"] != "panel" {
		t.Fatalf("new password: %d %v", w.Code, a)
	}

	// Survives a restart, and the file holds no plaintext.
	raw, _ := os.ReadFile(st.Path)
	if strings.Contains(string(raw), "s3cret-pass") {
		t.Fatal("plaintext password on disk")
	}
	if fi, _ := os.Stat(st.Path); fi.Mode().Perm() != 0o600 {
		t.Fatalf("auth.json mode %v", fi.Mode().Perm())
	}
	again, err := NewAuthStore(st.Path, "")
	if err != nil || !again.Check("s3cret-pass") || again.Check("admin") {
		t.Fatalf("reload: %v", err)
	}
}

func TestConfigHashUsedUntilOverridden(t *testing.T) {
	hash, _ := bcrypt.GenerateFromPassword([]byte("from-yaml"), bcrypt.MinCost)
	h, st := authServer(t, string(hash))
	if st.Source() != "config" || call(h, "admin", "GET", "/api/admin/auth", "").Code != 401 {
		t.Fatal("default password accepted although panel.yaml sets one")
	}
	if w := call(h, "from-yaml", "POST", "/api/admin/password", `{"current":"from-yaml","new":"override-1"}`); w.Code != 200 {
		t.Fatalf("change: %d %s", w.Code, w.Body)
	}
	again, _ := NewAuthStore(st.Path, string(hash))
	if !again.Check("override-1") || again.Check("from-yaml") {
		t.Fatal("auth.json must win over panel.yaml")
	}
}

func TestCorruptAuthFileIsAnError(t *testing.T) {
	p := filepath.Join(t.TempDir(), "auth.json")
	_ = os.WriteFile(p, []byte(`{"password_bcrypt":""}`), 0o600)
	if _, err := NewAuthStore(p, ""); err == nil {
		t.Fatal("empty hash must not fall back to the default password")
	}
}
