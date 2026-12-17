package http

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	nethttp "net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"beryl-xray-web-console/internal/config"
)

func sourcesMux(t *testing.T) (nethttp.Handler, string) {
	t.Helper()
	dir := t.TempDir()
	s := &Server{Cfg: &config.Config{Scout: config.ScoutConfig{SourcesFile: filepath.Join(dir, "sources.json")}}}
	mux := nethttp.NewServeMux()
	mux.HandleFunc("POST /api/sources", s.handleSourcesAdd)
	mux.HandleFunc("POST /api/sources/upload", s.handleSourcesUpload)
	mux.HandleFunc("PATCH /api/sources/{id}", s.handleSourcesUpdate)
	mux.HandleFunc("DELETE /api/sources/{id}", s.handleSourcesDelete)
	mux.HandleFunc("GET /api/sources", s.handleSourcesList)
	return mux, dir
}

func do(t *testing.T, h nethttp.Handler, method, path, body string, want int) map[string]json.RawMessage {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
	if w.Code != want {
		t.Fatalf("%s %s: got %d want %d: %s", method, path, w.Code, want, w.Body)
	}
	var out map[string]json.RawMessage
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return out
}

func find(t *testing.T, h nethttp.Handler, id string) *Source {
	t.Helper()
	var l []Source
	if err := json.Unmarshal(do(t, h, "GET", "/api/sources", "", 200)["sources"], &l); err != nil {
		t.Fatal(err)
	}
	for i := range l {
		if l[i].ID == id {
			return &l[i]
		}
	}
	return nil
}

func TestPresetURLOverrideAndReset(t *testing.T) {
	h, _ := sourcesMux(t)
	id := presetSources[0].ID
	do(t, h, "PATCH", "/api/sources/"+id, `{"url":"https://example.com/l.txt"}`, 200)
	s := find(t, h, id)
	if s.URL != "https://example.com/l.txt" || s.DefaultURL != presetSources[0].URL || !s.Enabled {
		t.Fatalf("override not applied: %+v", s)
	}
	do(t, h, "PATCH", "/api/sources/"+id, `{"url":"ftp://x/y"}`, 400)
	do(t, h, "PATCH", "/api/sources/"+id, `{"path":"/etc/passwd"}`, 400)
	do(t, h, "PATCH", "/api/sources/"+id, `{"url":""}`, 200)
	if s = find(t, h, id); s.URL != presetSources[0].URL || s.DefaultURL != "" {
		t.Fatalf("reset failed: %+v", s)
	}
}

func TestUserSourceURLEdit(t *testing.T) {
	h, _ := sourcesMux(t)
	var src Source
	_ = json.Unmarshal(do(t, h, "POST", "/api/sources", `{"name":"a","url":"https://a/x"}`, 200)["source"], &src)
	do(t, h, "PATCH", "/api/sources/"+src.ID, `{"url":"https://b/y"}`, 200)
	if s := find(t, h, src.ID); s.URL != "https://b/y" || s.Name != "a" || !s.Enabled {
		t.Fatalf("%+v", s)
	}
	do(t, h, "PATCH", "/api/sources/"+src.ID, `{"url":""}`, 400)
	do(t, h, "PATCH", "/api/sources/"+src.ID, `{"path":"/tmp/l.txt"}`, 200)
	if s := find(t, h, src.ID); s.URL != "" || s.Path != "/tmp/l.txt" {
		t.Fatalf("%+v", s)
	}
}

func TestUploadLifecycle(t *testing.T) {
	h, dir := sourcesMux(t)
	list := "# c\r\nvless://a@h:1\r\nvless://b@h:2\r\n"
	for _, body := range []string{list, "\xef\xbb\xbf" + list[5:], base64.StdEncoding.EncodeToString([]byte(list))} {
		r := do(t, h, "POST", "/api/sources/upload?name=my", body, 200)
		var src Source
		_ = json.Unmarshal(r["source"], &src)
		if string(r["lines"]) != "2" || !src.Uploaded || filepath.Dir(src.Path) != filepath.Join(dir, "lists") {
			t.Fatalf("lines=%s src=%+v", r["lines"], src)
		}
		if b, err := os.ReadFile(src.Path); err != nil || countVlessLines(b) != 2 {
			t.Fatalf("stored file: %v %q", err, b)
		}
		do(t, h, "PATCH", "/api/sources/"+src.ID, `{"url":"https://x/y"}`, 400)
		do(t, h, "DELETE", "/api/sources/"+src.ID, "", 200)
		if _, err := os.Stat(src.Path); !os.IsNotExist(err) {
			t.Fatal("file left behind")
		}
	}
	do(t, h, "POST", "/api/sources/upload?name=x", "hello", 400)
	do(t, h, "POST", "/api/sources/upload", list, 400)
	do(t, h, "POST", "/api/sources/upload?name=x", strings.Repeat("a", maxUploadBytes+1), 413)
}

func TestDeleteKeepsFilesOutsideUploadDir(t *testing.T) {
	h, dir := sourcesMux(t)
	keep := filepath.Join(dir, "keep.txt")
	_ = os.WriteFile(keep, []byte("x"), 0o600)
	_ = os.WriteFile(filepath.Join(dir, "sources.json"),
		[]byte(fmt.Sprintf(`{"user_sources":[{"id":"user:1","name":"n","path":%q,"kind":"user","uploaded":true}]}`, keep)), 0o600)
	do(t, h, "DELETE", "/api/sources/user:1", "", 200)
	if _, err := os.Stat(keep); err != nil {
		t.Fatal("deleted a file outside the upload dir")
	}
}
