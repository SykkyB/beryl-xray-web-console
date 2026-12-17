// panel-rerender is a maintenance helper: read profiles.json, render
// the corresponding sing-box config.json, sing-box check, atomic write,
// and (optionally) reload the service. Exists for the rare case where
// profiles.json was edited out-of-band, or to recover when an older
// panel build skipped a render after Add (the bug fixed in this commit).
//
//	./panel-rerender                               # uses /etc/xray-panel-cli/profiles.json + /etc/sing-box/config.json
//	./panel-rerender -active <profile-id>          # override selector default
//	./panel-rerender -import list.txt              # first add every new vless:// line of a file as a profile
//	./panel-rerender -no-reload                    # render only, don't restart sing-box
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"time"

	"beryl-xray-web-console/internal/runner"
	"beryl-xray-web-console/internal/singbox"
	"beryl-xray-web-console/internal/store"
	"beryl-xray-web-console/internal/ucitool"
	"beryl-xray-web-console/internal/vless"

	"github.com/google/uuid"
)

func main() {
	var (
		profilesPath = flag.String("profiles", "/etc/xray-panel-cli/profiles.json", "profiles store path")
		configPath   = flag.String("config", "/etc/sing-box/config.json", "sing-box config path")
		singboxBin   = flag.String("singbox", "/usr/bin/sing-box", "sing-box binary")
		activeID     = flag.String("active", "", "selector default (overrides UCI sing-box.config.active_profile; falls back to first profile)")
		noReload     = flag.Bool("no-reload", false, "render only, don't reload sing-box")
	)
	importPath := flag.String("import", "", "add vless:// URLs from this file to the profiles store before rendering (already-present servers are skipped)")
	flag.Parse()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	st := &store.Profiles{Path: *profilesPath}
	if *importPath != "" {
		if err := importProfiles(st, *importPath); err != nil {
			die("import: %v", err)
		}
	}
	all, err := st.List()
	if err != nil {
		die("read profiles: %v", err)
	}
	if len(all) == 0 {
		die("no profiles in %s", *profilesPath)
	}

	if *activeID == "" {
		uci := &ucitool.Tool{Runner: runner.Exec{}}
		v, _ := uci.Get(ctx, "sing-box.config.active_profile")
		*activeID = v
	}
	if *activeID == "" {
		*activeID = all[0].ID
		fmt.Fprintf(os.Stderr, "active not set; defaulting to %s (%s)\n", *activeID, all[0].Name)
	}

	r := &singbox.Renderer{
		ConfigPath: *configPath,
		SingBoxBin: *singboxBin,
		Runner:     runner.Exec{},
	}
	if err := r.WriteAndCheck(ctx, all, *activeID); err != nil {
		die("render: %v", err)
	}
	fmt.Printf("rendered %s with %d outbounds, default=%s\n", *configPath, len(all), *activeID)

	if *noReload {
		return
	}
	if _, err := exec.LookPath("/etc/init.d/sing-box"); err != nil {
		fmt.Fprintf(os.Stderr, "no procd init at /etc/init.d/sing-box; render done, skipping reload\n")
		return
	}
	out, err := exec.CommandContext(ctx, "/etc/init.d/sing-box", "reload").CombinedOutput()
	if err != nil {
		die("reload: %v: %s", err, out)
	}
	fmt.Println("sing-box reloaded")
}

// importProfiles mirrors the panel's POST /api/profiles/import-vless for
// every vless:// line in path.
func importProfiles(st *store.Profiles, path string) error {
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	existing, err := st.List()
	if err != nil {
		return err
	}
	key := func(server string, port int, id string) string { return fmt.Sprintf("%s:%d/%s", server, port, id) }
	have := map[string]bool{}
	for _, p := range existing {
		have[key(p.Server, p.Port, p.UUID)] = true
	}
	for _, line := range strings.Split(string(raw), "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "vless://") {
			continue
		}
		u, err := vless.Parse(line)
		if err != nil {
			return fmt.Errorf("parse vless: %w", err)
		}
		k := key(u.Server, u.Port, u.UUID)
		if have[k] {
			fmt.Printf("skip %s:%d (already present)\n", u.Server, u.Port)
			continue
		}
		have[k] = true
		name := u.Name
		if name == "" {
			name = u.Server
		}
		if err := st.Add(store.Profile{
			ID: uuid.New().String(), Name: name,
			Server: u.Server, Port: u.Port, UUID: u.UUID, Flow: u.Flow,
			SNI: u.SNI, Fingerprint: u.Fingerprint, PublicKey: u.PublicKey, ShortID: u.ShortID,
			Type: u.Type, Security: u.Security, Path: u.Path, Host: u.Host, RawURL: line,
		}); err != nil {
			return err
		}
		fmt.Printf("added %s (%s:%d)\n", name, u.Server, u.Port)
	}
	return nil
}

func die(format string, args ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", args...)
	os.Exit(1)
}
