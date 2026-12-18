package http

import (
	"encoding/json"
	"errors"
	"fmt"
	nethttp "net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"golang.org/x/crypto/bcrypt"
)

// DefaultPassword is what the panel accepts until a password is set,
// either on the Administration tab or as auth.password_bcrypt in
// panel.yaml. The UI nags while it is in effect.
const DefaultPassword = "admin"

const (
	minPasswordLen = 8
	// bcrypt silently ignores everything past 72 bytes.
	maxPasswordLen = 72
	// Cost 10 ≈ 60 ms on the Beryl's A53 — enough for a LAN-only panel
	// without making the change-password request feel stuck.
	passwordCost = 10
)

// AuthStore resolves the panel password. Precedence:
//
//  1. Path (auth.json) — written by the Administration tab
//  2. the hash from panel.yaml
//  3. DefaultPassword
//
// panel.yaml is never written: it is the admin's file.
type AuthStore struct {
	Path string

	mu       sync.RWMutex
	hash     []byte
	source   string // "panel" | "config" | "default"
	onChange func()
}

type authFile struct {
	PasswordBcrypt string `json:"password_bcrypt"`
}

// NewAuthStore loads path if present. configHash is panel.yaml's
// auth.password_bcrypt and may be empty.
func NewAuthStore(path, configHash string) (*AuthStore, error) {
	a := &AuthStore{Path: path}
	raw, err := os.ReadFile(path)
	switch {
	case err == nil:
		var f authFile
		if err := json.Unmarshal(raw, &f); err != nil {
			return nil, fmt.Errorf("parse %s: %w", path, err)
		}
		if _, err := bcrypt.Cost([]byte(f.PasswordBcrypt)); err != nil {
			return nil, fmt.Errorf("%s: password_bcrypt: %w", path, err)
		}
		a.hash, a.source = []byte(f.PasswordBcrypt), "panel"
	case !errors.Is(err, os.ErrNotExist):
		return nil, fmt.Errorf("read %s: %w", path, err)
	case configHash != "":
		a.hash, a.source = []byte(configHash), "config"
	default:
		h, err := bcrypt.GenerateFromPassword([]byte(DefaultPassword), bcrypt.MinCost)
		if err != nil {
			return nil, err
		}
		a.hash, a.source = h, "default"
	}
	return a, nil
}

// Hash returns the bcrypt hash requests are checked against.
func (a *AuthStore) Hash() []byte {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.hash
}

// Source reports where the current password comes from.
func (a *AuthStore) Source() string {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.source
}

// Check reports whether password is the current one.
func (a *AuthStore) Check(password string) bool {
	return bcrypt.CompareHashAndPassword(a.Hash(), []byte(password)) == nil
}

// Set persists a new password and makes it effective immediately.
func (a *AuthStore) Set(password string) error {
	if len(password) < minPasswordLen {
		return fmt.Errorf("new password must be at least %d characters", minPasswordLen)
	}
	if len(password) > maxPasswordLen {
		return fmt.Errorf("new password must be at most %d bytes", maxPasswordLen)
	}
	h, err := bcrypt.GenerateFromPassword([]byte(password), passwordCost)
	if err != nil {
		return err
	}
	raw, err := json.MarshalIndent(authFile{PasswordBcrypt: string(h)}, "", "  ")
	if err != nil {
		return err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(a.Path), 0o755); err != nil {
		return fmt.Errorf("mkdir: %w", err)
	}
	tmp := a.Path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return fmt.Errorf("write tmp: %w", err)
	}
	if err := os.Rename(tmp, a.Path); err != nil {
		return fmt.Errorf("rename: %w", err)
	}
	a.hash, a.source = h, "panel"
	if a.onChange != nil {
		a.onChange() // drop memoised logins of the old password
	}
	return nil
}

// GET /api/admin/auth
func (s *Server) handleAdminAuth(w nethttp.ResponseWriter, _ *nethttp.Request) {
	src := s.Auth.Source()
	writeJSON(w, nethttp.StatusOK, map[string]any{
		"username":         s.Cfg.Auth.Username,
		"source":           src,
		"default_password": src == "default",
		"min_length":       minPasswordLen,
	})
}

// POST /api/admin/password   body: {current, new}
//
// The caller is already authenticated, but the current password is
// asked again so an unattended logged-in browser can't be used to lock
// the owner out.
func (s *Server) handleAdminPassword(w nethttp.ResponseWriter, r *nethttp.Request) {
	var body struct {
		Current string `json:"current"`
		New     string `json:"new"`
	}
	if err := json.NewDecoder(nethttp.MaxBytesReader(w, r.Body, 4096)).Decode(&body); err != nil {
		writeErr(w, nethttp.StatusBadRequest, fmt.Errorf("parse body: %w", err))
		return
	}
	if !s.Auth.Check(body.Current) {
		writeErr(w, nethttp.StatusForbidden, errors.New("current password is wrong"))
		return
	}
	if body.New == body.Current {
		writeErr(w, nethttp.StatusBadRequest, errors.New("new password is the same as the current one"))
		return
	}
	if strings.EqualFold(body.New, s.Cfg.Auth.Username) {
		writeErr(w, nethttp.StatusBadRequest, errors.New("new password must differ from the user name"))
		return
	}
	if err := s.Auth.Set(body.New); err != nil {
		code := nethttp.StatusInternalServerError
		if strings.HasPrefix(err.Error(), "new password") {
			code = nethttp.StatusBadRequest
		}
		writeErr(w, code, err)
		return
	}
	writeJSON(w, nethttp.StatusOK, map[string]any{"ok": true})
}
