// xray-panel-cli — Phase 2D wiring:
//   - poll /api/state every 5s, render pills inside each card head
//   - toggles for killswitch / bind_switch (POST /api/{killswitch,bind_switch})
//   - start / stop / restart / reload buttons (POST /api/service)
//
// One section per concept (sing-box, killswitch, physical switch + bind),
// each grouping its status pills with the related controls.

(function () {
    const $  = (sel) => document.querySelector(sel);
    const $$ = (sel) => Array.from(document.querySelectorAll(sel));

    const cell      = (key) => $(`[data-key="${key}"]`);
    const actionResult = $("#action-result");

    function setPill(el, cls, text) {
        if (!el) return;
        el.className = "pill " + cls;
        el.textContent = text;
    }

    function renderBlock(el, block, mapper) {
        if (!el) return;
        if (!block) {
            setPill(el, "pill-muted", "—");
            return;
        }
        if (block.error) {
            setPill(el, "pill-warn", "error");
            el.title = block.error;
            return;
        }
        const m = mapper(block.value);
        setPill(el, m.cls, m.text);
        el.title = "";
    }

    function setActionResult(msg, ok) {
        actionResult.textContent = msg;
        actionResult.className = "action-result " + (ok ? "action-ok" : "action-bad");
    }

    // updateServiceGating disables Start/Restart/Reload when bind_switch
    // is ON and the physical switch is OFF, since the backend will
    // refuse those actions with 409 anyway. Stop is never gated.
    function updateServiceGating(bindOn, physState) {
        const blocked = bindOn && physState === "off";
        const gated = ["start", "restart", "reload"];
        for (const act of gated) {
            const b = document.querySelector(`button[data-action="${act}"]`);
            if (!b) continue;
            b.disabled = blocked;
            b.title = blocked
                ? "Disabled: Side switch is ON but the physical toggle is OFF — flip it ON, or release Side switch from the VPN Dashboard."
                : "";
        }
    }

    function pad2(n) { return String(n).padStart(2, "0"); }

    function formatTime(iso) {
        if (!iso) return "—";
        const d = new Date(iso);
        if (isNaN(d.getTime())) return iso;
        return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} `
             + `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    }

    async function fetchState() {
        try {
            const r = await fetch("/api/state", { credentials: "same-origin" });
            if (!r.ok) throw new Error("HTTP " + r.status);
            const s = await r.json();

            renderBlock(cell("service"), s.service, (v) =>
                v ? { cls: "pill-ok", text: "running" } : { cls: "pill-bad", text: "stopped" });

            // Rerender the profile list when running flips, so the
            // active row's button switches between Stop (running) and
            // Activate (stopped). Skip on first load (lastRunning =
            // null) since fetchProfiles fires from init() anyway.
            const newRunning = !!(s.service && s.service.ok && s.service.value);
            if (lastRunning !== null && lastRunning !== newRunning) {
                fetchProfiles();
            }
            lastRunning = newRunning;
            renderBlock(cell("tun"), s.tun, (v) =>
                v ? { cls: "pill-ok", text: "up" } : { cls: "pill-bad", text: "down" });
            renderBlock(cell("enabled"), s.enabled, (v) =>
                v ? { cls: "pill-ok", text: "enabled" } : { cls: "pill-muted", text: "disabled" });

            renderBlock(cell("active_profile"), s.active_profile, (v) =>
                v && v.name ? { cls: "pill-ok", text: v.name } : { cls: "pill-muted", text: "none" });

            renderBlock(cell("physical_switch"), s.physical_switch, (v) =>
                v === "on"  ? { cls: "pill-ok",    text: "ON" } :
                v === "off" ? { cls: "pill-muted", text: "OFF" } :
                              { cls: "pill-warn",  text: v || "unknown" });

            // Killswitch + Side switch are now read-only status lamps —
            // the actual controls live in the GL.iNet VPN Dashboard's
            // XRAY card (Kill Switch tag + Side switch selector).
            renderBlock(cell("killswitch"), s.killswitch, (v) =>
                v ? { cls: "pill-warn", text: "ON" } : { cls: "pill-muted", text: "OFF" });
            renderBlock(cell("bind_switch"), s.bind_switch, (v) =>
                v ? { cls: "pill-ok", text: "ON" } : { cls: "pill-muted", text: "OFF" });

            $("#generated-at").textContent = "Updated: " + formatTime(s.generated_at);

            // Gate Start/Restart/Reload when bind=ON and the physical
            // switch is OFF — the panel's POST /api/service would
            // return 409 anyway (matching the init script's refusal),
            // and showing buttons disabled rather than letting the
            // user click into an error is friendlier. Stop is never
            // gated.
            const bindOn = !!(s.bind_switch && s.bind_switch.ok && s.bind_switch.value);
            const phys   = s.physical_switch && s.physical_switch.ok ? s.physical_switch.value : null;
            updateServiceGating(bindOn, phys);
        } catch (err) {
            setActionResult("Failed to load /api/state: " + err.message, false);
        }
    }

    async function postJSON(url, body) {
        const r = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify(body),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || ("HTTP " + r.status));
        return data;
    }

    async function setBusy(btn, fn) {
        const before = btn.disabled;
        btn.disabled = true;
        try { await fn(); } finally { btn.disabled = before; }
    }

    function bindAction(btn) {
        btn.addEventListener("click", () => setBusy(btn, async () => {
            const action = btn.dataset.action;
            try {
                await postJSON("/api/service", { action });
                setActionResult("sing-box " + action + " — ok", true);
                await fetchState();
            } catch (err) {
                setActionResult("sing-box " + action + " failed: " + err.message, false);
            }
        }));
    }

    // ── profiles ────────────────────────────────────────────────────────

    function escapeHTML(str) {
        return String(str).replace(/[&<>"']/g, (c) => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;",
            '"': "&quot;", "'": "&#39;",
        }[c]));
    }

    async function fetchProfiles() {
        const list = $("#profile-list");
        // Don't clobber an open editor: auto-refresh would otherwise
        // wipe the form mid-typing once the 30s tick fires.
        if (list.querySelector(".profile-editor")) {
            return;
        }
        try {
            const r = await fetch("/api/profiles", { credentials: "same-origin" });
            if (!r.ok) throw new Error("HTTP " + r.status);
            const data = await r.json();
            const profiles = data.profiles || [];

            if (profiles.length === 0) {
                list.innerHTML = `<li class="profile-empty muted">No profiles yet — add one with a vless:// URL below.</li>`;
                return;
            }

            list.innerHTML = profiles.map((p) => {
                const cached = latencyCache[p.id];
                const pingPill = cached ? renderPingPill(cached) : "";
                const transport = (p.type || "tcp") + "+" + (p.security || "reality");
                return `
                <li class="profile-row${p.active ? " is-active" : ""}" data-id="${escapeHTML(p.id)}">
                    <div class="profile-info">
                        <div class="profile-name">${escapeHTML(p.name)}${p.active ? ` <span class="pill pill-ok">ACTIVE</span>` : ""} <span class="pill pill-muted">${escapeHTML(transport)}</span> ${pingPill}</div>
                        <div class="profile-meta">${escapeHTML(p.server)}:${p.port} · uuid ${escapeHTML(p.uuid_mask)}${p.flow ? " · flow " + escapeHTML(p.flow) : ""}${p.path ? " · path " + escapeHTML(p.path) : ""}</div>
                    </div>
                    <div class="profile-actions">
                        ${p.active
                            ? (lastRunning
                                ? `<button class="btn-action btn-danger"  data-act="stop"     data-id="${escapeHTML(p.id)}">Stop</button>`
                                : `<button class="btn-action btn-primary" data-act="activate" data-id="${escapeHTML(p.id)}">Activate</button>`)
                            : `<button class="btn-action btn-primary" data-act="activate" data-id="${escapeHTML(p.id)}">Activate</button>`}
                        <button class="btn-action" data-act="test" data-id="${escapeHTML(p.id)}">Test</button>
                        <button class="btn-action" data-act="edit" data-id="${escapeHTML(p.id)}">Edit</button>
                        <button class="btn-action" data-act="qr"   data-id="${escapeHTML(p.id)}" data-name="${escapeHTML(p.name)}">QR / Share</button>
                        ${p.active ? "" : `<button class="btn-action btn-danger"  data-act="delete"   data-id="${escapeHTML(p.id)}">Delete</button>`}
                    </div>
                </li>
            `}).join("");
        } catch (err) {
            list.innerHTML = `<li class="profile-empty muted">Failed to load profiles: ${escapeHTML(err.message)}</li>`;
        }
    }

    async function importVless() {
        const url = $("#vless-url").value.trim();
        const name = $("#vless-name").value.trim();
        if (!url) {
            setActionResult("VLESS URL is empty", false);
            return;
        }
        const btn = $("#vless-import");
        await setBusy(btn, async () => {
            try {
                const body = name ? { url, name } : { url };
                const data = await postJSON("/api/profiles/import-vless", body);
                setActionResult(`Profile "${data.name}" imported`, true);
                $("#vless-url").value = "";
                $("#vless-name").value = "";
                await fetchProfiles();
                await fetchState();
            } catch (err) {
                setActionResult("Import failed: " + err.message, false);
            }
        });
    }

    // ── latency test ───────────────────────────────────────────────────
    //
    // We cache the last result per profile so reopening the panel
    // doesn't blank out previous timings. Cleared on full page reload.
    const latencyCache = {};   // id → { ok, delayMs, error, at }

    // Last sing-box running state seen via fetchState. Drives the
    // active-profile row's button: when running we show "Stop"; when
    // stopped we show "Activate" so the user can resume the same
    // profile without first hunting for a Start button elsewhere.
    let lastRunning = null;

    function renderPingPill(r) {
        if (r.ok) {
            const cls = r.delayMs < 200 ? "pill-ok" :
                        r.delayMs < 500 ? "pill-warn" : "pill-bad";
            return `<span class="pill ${cls}">${r.delayMs} ms</span>`;
        }
        // Pick a short label that matches the actual failure mode so
        // the pill itself is informative, not just a tooltip.
        const err = (r.error || "").toLowerCase();
        let label = "error";
        if (err.includes("not running"))      label = "stopped";
        else if (err.includes("timeout"))     label = "timeout";
        else if (err.includes("refused"))     label = "refused";
        else if (err.includes("no such"))     label = "missing";
        return `<span class="pill pill-bad" title="${escapeHTML(r.error || "")}">${label}</span>`;
    }

    async function testProfile(id) {
        try {
            const r = await fetch("/api/profiles/" + encodeURIComponent(id) + "/delay", {
                credentials: "same-origin",
            });
            if (!r.ok) {
                const j = await r.json().catch(() => ({}));
                throw new Error(j.error || ("HTTP " + r.status));
            }
            const data = await r.json();
            latencyCache[id] = data.ok
                ? { ok: true,  delayMs: data.delay_ms, at: Date.now() }
                : { ok: false, error: data.error || "failed", at: Date.now() };
        } catch (err) {
            latencyCache[id] = { ok: false, error: err.message, at: Date.now() };
        }
        await fetchProfiles();
    }

    async function testAllProfiles() {
        const btn = $("#test-all");
        await setBusy(btn, async () => {
            try {
                const r = await fetch("/api/profiles", { credentials: "same-origin" });
                if (!r.ok) throw new Error("HTTP " + r.status);
                const data = await r.json();
                const profiles = data.profiles || [];
                if (profiles.length === 0) {
                    setActionResult("No profiles to test", false);
                    return;
                }
                setActionResult(`Testing ${profiles.length} profile(s)…`, true);
                // Sequential: clash-API does the proxy probe; serial
                // avoids overlapping probes through the same upstream.
                for (const p of profiles) {
                    await testProfile(p.id);
                }
                setActionResult("Latency test complete", true);
            } catch (err) {
                setActionResult("Test all failed: " + err.message, false);
            }
        });
    }

    async function profileAction(btn) {
        const id = btn.dataset.id;
        const act = btn.dataset.act;
        if (!id || !act) return;
        if (act === "edit") {
            await openProfileEditor(id, btn);
            return;
        }
        if (act === "test") {
            await setBusy(btn, async () => {
                await testProfile(id);
            });
            return;
        }
        if (act === "qr") {
            // No busy-spinner — modal opens immediately; QR image
            // loads async via its own src attribute.
            window.__openProfileQRModal(id, btn.dataset.name);
            return;
        }
        await setBusy(btn, async () => {
            try {
                if (act === "stop") {
                    // Mirrors the Stop button in the Sing-box card —
                    // tearing the tunnel down via the active-profile
                    // row is the natural inverse of Activate.
                    await postJSON("/api/service", { action: "stop" });
                    setActionResult("sing-box stopped", true);
                } else if (act === "activate") {
                    const data = await postJSON("/api/profiles/" + encodeURIComponent(id) + "/activate", {});
                    const note =
                        data.switched       ? " (instant switch)" :
                        data.reloaded       ? " (reloaded)"        :
                        data.started        ? " (started)"         :
                        data.pending_switch ? " (will start when the side switch flips ON)" :
                                              " (will start on next Start)";
                    setActionResult(`Profile "${data.profile_name}" activated${note}`,
                                    !data.pending_switch);
                    // The latency pill from any prior test is now stale —
                    // it was measured against a different selector default.
                    // Drop it and re-test in the background so the user
                    // sees a fresh result without staring at the old badge.
                    delete latencyCache[id];
                    testProfile(id).catch(() => {});
                } else if (act === "delete") {
                    if (!confirm("Delete this profile?")) return;
                    await fetch("/api/profiles/" + encodeURIComponent(id), {
                        method: "DELETE",
                        credentials: "same-origin",
                    }).then(async (r) => {
                        if (!r.ok) {
                            const j = await r.json().catch(() => ({}));
                            throw new Error(j.error || ("HTTP " + r.status));
                        }
                    });
                    setActionResult("Profile deleted", true);
                }
                await fetchProfiles();
                await fetchState();
            } catch (err) {
                setActionResult(act + " failed: " + err.message, false);
            }
        });
    }

    async function openProfileEditor(id, anchorBtn) {
        const row = anchorBtn.closest(".profile-row");
        if (!row) return;

        // Close any other open editors first.
        $$(".profile-editor").forEach((el) => el.remove());
        if (row.classList.contains("editing")) {
            row.classList.remove("editing");
            return;
        }
        row.classList.add("editing");

        // Pull the full profile (un-masked UUID) to pre-fill the form.
        let profile;
        try {
            const r = await fetch("/api/profiles?reveal=1", { credentials: "same-origin" });
            if (!r.ok) throw new Error("HTTP " + r.status);
            const data = await r.json();
            profile = (data.profiles || []).find((p) => p.id === id);
            if (!profile) throw new Error("not found");
        } catch (err) {
            setActionResult("Failed to load profile: " + err.message, false);
            row.classList.remove("editing");
            return;
        }

        const editor = document.createElement("div");
        editor.className = "profile-editor";
        const sel = (val, opts) => opts.map((o) => `<option value="${o}"${o === val ? " selected" : ""}>${o}</option>`).join("");
        editor.innerHTML = `
            <div class="profile-form">
                <div class="form-grid">
                    <label class="lbl-block">Name <input type="text" data-f="name" value="${escapeHTML(profile.name || "")}"></label>
                    <label class="lbl-block">Flow <input type="text" data-f="flow" value="${escapeHTML(profile.flow || "")}"></label>
                    <label class="lbl-block">Server <input type="text" data-f="server" value="${escapeHTML(profile.server || "")}"></label>
                    <label class="lbl-block">Port <input type="number" data-f="port" min="1" max="65535" value="${profile.port || ""}"></label>
                    <label class="lbl-block lbl-wide">UUID <input type="text" data-f="uuid" value="${escapeHTML(profile.uuid || "")}"></label>
                    <label class="lbl-block">Transport <select data-f="type">${sel(profile.type || "tcp", ["tcp","ws"])}</select></label>
                    <label class="lbl-block">Security <select data-f="security">${sel(profile.security || "reality", ["reality","tls"])}</select></label>
                    <label class="lbl-block">SNI <input type="text" data-f="sni" value="${escapeHTML(profile.sni || "")}"></label>
                    <label class="lbl-block">Fingerprint <input type="text" data-f="fingerprint" value="${escapeHTML(profile.fingerprint || "")}"></label>
                    <label class="lbl-block lbl-wide">Public key (Reality) <input type="text" data-f="public_key" value="${escapeHTML(profile.public_key || "")}"></label>
                    <label class="lbl-block">Short ID (Reality) <input type="text" data-f="short_id" value="${escapeHTML(profile.short_id || "")}"></label>
                    <label class="lbl-block">WS Path <input type="text" data-f="path" placeholder="/" value="${escapeHTML(profile.path || "")}"></label>
                    <label class="lbl-block">WS Host <input type="text" data-f="host" placeholder="(empty = same as Server)" value="${escapeHTML(profile.host || "")}"></label>
                </div>
                <div class="action-row">
                    <button class="btn-action btn-primary" data-edit-act="save">Save</button>
                    <button class="btn-action" data-edit-act="cancel">Cancel</button>
                </div>
            </div>
        `;
        row.after(editor);

        editor.querySelector('[data-edit-act="cancel"]').addEventListener("click", () => {
            editor.remove();
            row.classList.remove("editing");
        });
        editor.querySelector('[data-edit-act="save"]').addEventListener("click", async (e) => {
            const btn = e.target;
            await setBusy(btn, async () => {
                const body = {};
                editor.querySelectorAll("[data-f]").forEach((el) => {
                    const f = el.dataset.f;
                    let v = el.value;
                    if (f === "port") v = Number(v);
                    body[f] = v;
                });
                try {
                    const data = await fetch("/api/profiles/" + encodeURIComponent(id), {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        credentials: "same-origin",
                        body: JSON.stringify(body),
                    }).then(async (r) => {
                        const j = await r.json().catch(() => ({}));
                        if (!r.ok) throw new Error(j.error || ("HTTP " + r.status));
                        return j;
                    });
                    setActionResult(`Profile saved${data.reloaded ? " (sing-box reloaded)" : ""}`, true);
                    editor.remove();
                    row.classList.remove("editing");
                    await fetchProfiles();
                    await fetchState();
                } catch (err) {
                    setActionResult("Save failed: " + err.message, false);
                }
            });
        });
    }

    // ── live + logs ─────────────────────────────────────────────────────

    function fmtBytes(n) {
        if (!n || n < 0) return "0 B";
        const units = ["B", "KB", "MB", "GB", "TB"];
        let i = 0;
        while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
        return n.toFixed(n >= 100 || i === 0 ? 0 : (n >= 10 ? 1 : 2)) + " " + units[i];
    }

    function fmtRate(bytesPerSec) {
        if (!bytesPerSec) return "0 B/s";
        return fmtBytes(bytesPerSec) + "/s";
    }

    async function fetchLive() {
        try {
            const r = await fetch("/api/live", { credentials: "same-origin" });
            if (!r.ok) throw new Error("HTTP " + r.status);
            const s = await r.json();

            // Exit IP — surfaced in two places: the Live card header
            // (Monitor tab) and the Profiles card header (Control tab).
            // Both reflect the same poller value; the duplicate keeps
            // the relevant pill visible whichever tab is active.
            renderBlock(cell("live_exit_ip"), s.exit_ip, (v) => {
                if (!v || !v.ip) return { cls: "pill-muted", text: "—" };
                return { cls: "pill-ok", text: v.ip };
            });
            renderBlock(cell("profiles_exit_ip"), s.exit_ip, (v) => {
                if (!v || !v.ip) return { cls: "pill-muted", text: "—" };
                return { cls: "pill-ok", text: v.ip };
            });

            // Traffic
            const t = s.traffic && s.traffic.value;
            const ok = s.traffic && s.traffic.ok;
            const upRate   = ok ? fmtRate(t.up_rate)   : "—";
            const downRate = ok ? fmtRate(t.down_rate) : "—";
            const conns    = ok ? String(t.connections) : "—";
            setPill(cell("live_up_rate"),   ok ? (t.up_rate   > 0 ? "pill-ok" : "pill-muted") : "pill-warn", upRate);
            setPill(cell("live_down_rate"), ok ? (t.down_rate > 0 ? "pill-ok" : "pill-muted") : "pill-warn", downRate);
            setPill(cell("live_conn_count"),ok ? "pill-ok" : "pill-muted", conns);

            const totals = $("#live-totals");
            if (ok) {
                totals.textContent = "↑ " + fmtBytes(t.up_total) + "  ↓ " + fmtBytes(t.down_total) + "  · total since sing-box start";
            } else {
                totals.textContent = (s.traffic && s.traffic.error) ? ("error: " + s.traffic.error) : "—";
            }

            // Top flows
            const tbody = $("#flow-table tbody");
            const flows = (s.top_flows && s.top_flows.value) || [];
            if (flows.length === 0) {
                tbody.innerHTML = `<tr><td colspan="4" class="muted">No active connections.</td></tr>`;
            } else {
                tbody.innerHTML = flows.map((f) => `
                    <tr>
                        <td>
                            <div class="flow-host">${escapeHTML(f.host || f.destination)}</div>
                            ${f.host ? `<div class="flow-dest">${escapeHTML(f.destination)}</div>` : ""}
                        </td>
                        <td>${escapeHTML(f.network || "")}</td>
                        <td class="num">${fmtBytes(f.up)}</td>
                        <td class="num">${fmtBytes(f.down)}</td>
                    </tr>
                `).join("");
            }
        } catch (err) {
            $("#live-totals").textContent = "Failed to load /api/live: " + err.message;
        }
    }

    // ── log streaming via Server-Sent Events ───────────────────────────
    //
    // We replaced the 3-second polling with an EventSource that pushes
    // each new line as soon as sing-box writes it. Auto-reconnect is
    // built into the browser API; we just decide whether to render
    // lines as they arrive.

    const LOG_BUFFER_LINES = 1000;   // hard cap so DOM doesn't grow forever
    let logEventSource = null;
    let logBuffer = [];

    function logViewIsAtBottom() {
        const view = $("#log-view");
        return (view.scrollHeight - view.scrollTop - view.clientHeight) < 8;
    }

    function renderLogBuffer(forceScroll) {
        const view = $("#log-view");
        view.textContent = logBuffer.length ? logBuffer.join("\n") : "(empty)";
        const autoScroll = $("#log-autoscroll").checked;
        if (autoScroll && (forceScroll || logViewIsAtBottom())) {
            view.scrollTop = view.scrollHeight;
        }
    }

    function appendLogLine(line) {
        const wasAtBottom = logViewIsAtBottom();
        logBuffer.push(line);
        if (logBuffer.length > LOG_BUFFER_LINES) {
            logBuffer = logBuffer.slice(logBuffer.length - LOG_BUFFER_LINES);
        }
        renderLogBuffer(wasAtBottom);
    }

    function startLogStream() {
        stopLogStream();
        logBuffer = [];
        $("#log-view").textContent = "Connecting…";

        // EventSource carries the browser's cached basic-auth header
        // automatically for same-origin requests.
        const es = new EventSource("/api/logs/stream?backfill=200");

        es.onmessage = (e) => {
            appendLogLine(e.data);
        };
        es.onerror = () => {
            // Browser will auto-retry. Keep what's already shown so
            // the user sees the stream "freeze" instead of going blank.
            // If we never connected at all, show a small notice.
            if (logBuffer.length === 0) {
                $("#log-view").textContent = "Log stream disconnected — retrying…";
            }
        };
        logEventSource = es;
    }

    function stopLogStream() {
        if (logEventSource) {
            logEventSource.close();
            logEventSource = null;
        }
    }

    document.addEventListener("DOMContentLoaded", () => {
        // Killswitch + bind_switch toggles removed — those are now
        // managed from the GL.iNet VPN Dashboard XRAY card. This panel
        // shows their state as read-only pills in the header status row.
        $$("button.btn-action").forEach((b) => {
            if (b.dataset.action) bindAction(b);
        });
        $("#refresh").addEventListener("click", () => {
            fetchState();
            fetchProfiles();
            fetchLive();
            // Logs are live-streamed, but a manual refresh re-opens
            // the stream which clears any disconnect notice.
            startLogStream();
        });
        $("#vless-import").addEventListener("click", importVless);
        $("#test-all").addEventListener("click", testAllProfiles);

        // Profile row buttons are added dynamically — delegate.
        $("#profile-list").addEventListener("click", (e) => {
            const btn = e.target.closest("button[data-act]");
            if (btn) profileAction(btn);
        });

        // Tab switcher — Control / Monitor / VPN Scout. Hidden panes
        // still get their data refreshed in the background so switching
        // is instant; cheap polls won't pile up on a slow router.
        document.querySelectorAll(".tabs button[data-tab]").forEach((tab) => {
            tab.addEventListener("click", () => {
                document.querySelectorAll(".tabs button[data-tab]").forEach((t) => {
                    t.setAttribute("aria-selected", t === tab ? "true" : "false");
                });
                document.querySelectorAll("section[data-pane]").forEach((s) => {
                    s.hidden = (s.getAttribute("data-pane") !== tab.getAttribute("data-tab"));
                });
                if (tab.getAttribute("data-tab") === "admin") admin.load();
                if (tab.getAttribute("data-tab") === "scout" && !scout.loaded) {
                    scout.init();
                    scout.loaded = true;
                }
            });
        });

        $("#password-form").addEventListener("submit", (e) => { e.preventDefault(); admin.changePassword(e.target); });
        $("#default-pw-go").addEventListener("click", () => document.querySelector('.tabs button[data-tab="admin"]').click());
        admin.load();

        // Modal interactions (live on the page from boot, so wire once).
        $("#modal-cancel").addEventListener("click", () => { $("#add-profile-modal").hidden = true; });
        $("#modal-confirm").addEventListener("click", () => scout.submitAdd());
        $("#modal-copy-link").addEventListener("click", () => {
            if (scout.currentEntry && scout.currentEntry.url) {
                copyTextToClipboard(scout.currentEntry.url, "Link copied to clipboard");
            }
        });
        $("#add-source-form").addEventListener("submit", (e) => { e.preventDefault(); scout.addSource(e.target); });
        $("#upload-source-form").addEventListener("submit", (e) => { e.preventDefault(); scout.uploadSource(e.target); });
        $("#scan-start-btn").addEventListener("click", () => scout.startScan());
        $("#scan-cancel-btn").addEventListener("click", () => scout.cancelScan());

        // Profile QR modal (Control tab).
        $("#pq-close").addEventListener("click", () => { $("#profile-qr-modal").hidden = true; });
        $("#pq-copy").addEventListener("click", async () => {
            const id = $("#profile-qr-modal").dataset.profileId;
            if (!id) return;
            try {
                const r = await fetch(`/api/profiles/${encodeURIComponent(id)}/link`, { credentials: "same-origin" });
                const data = await r.json();
                copyTextToClipboard(data.url, "Link copied to clipboard");
            } catch (err) {
                setActionResult("Copy failed: " + err.message, false);
            }
        });

        fetchState();
        fetchProfiles();
        fetchLive();
        startLogStream();

        // Poll cadence picks: state changes via user actions are
        // applied via fetchState() right after the action call, so
        // background polling can be lazy. Live traffic numbers tick
        // ~every 5s, that's plenty for "is the tunnel busy?".
        setInterval(fetchState,    10000);
        setInterval(fetchProfiles, 30000);
        setInterval(fetchLive,     5000);

        // Log stream toggle — checkbox now means "live stream on/off".
        $("#log-autorefresh").addEventListener("change", (e) => {
            if (e.target.checked) startLogStream();
            else stopLogStream();
        });

        // Pause stream when tab is hidden to avoid accumulating data.
        document.addEventListener("visibilitychange", () => {
            if (document.hidden) {
                stopLogStream();
            } else if ($("#log-autorefresh").checked) {
                startLogStream();
            }
        });
    });

    // ── Administration module ──────────────────────────────────────────
    const admin = {
        async load() {
            try {
                const r = await fetch("/api/admin/auth", { credentials: "same-origin" });
                if (!r.ok) throw new Error("HTTP " + r.status);
                const a = await r.json();
                $("#default-pw-banner").hidden = !a.default_password;
                $("#password-form").elements.username.value = a.username;
                const where = a.source === "default" ? "the default password — change it now"
                            : a.source === "config"  ? "a password from panel.yaml; changing it here overrides that file"
                            :                          "a password set on this page";
                $("#admin-auth-state").textContent = `User ${a.username}, using ${where}.`;
            } catch (err) {
                $("#admin-auth-state").textContent = "Failed to load: " + err.message;
            }
        },

        async changePassword(form) {
            const f = form.elements;
            const out = $("#password-result");
            const say = (msg, ok) => { out.textContent = msg; out.className = "action-result " + (ok ? "action-ok" : "action-bad"); };
            if (f.new.value !== f.repeat.value) {
                say("The new passwords don't match", false);
                f.repeat.focus();
                return;
            }
            const btn = form.querySelector('button[type="submit"]');
            btn.disabled = true;
            try {
                await postJSON("/api/admin/password", { current: f.current.value, new: f.new.value });
                form.reset();
                say("Password changed — log in again with the new one", true);
                // The browser still holds the old password; the reload
                // makes it ask for the new one.
                setTimeout(() => location.reload(), 1500);
            } catch (err) {
                say(err.message, false);
            } finally {
                btn.disabled = false;
            }
        },
    };

    // ── VPN Scout module ───────────────────────────────────────────────
    // Lazy-loaded on first tab click (scout.init). Owns its own polling
    // and DOM state — the rest of the panel doesn't touch it.
    const scout = {
        loaded: false,
        scanID: null,
        pollTimer: null,
        currentEntry: null, // entry being previewed in the Add modal

        init() {
            scout.fetchSources();
        },

        async fetchSources() {
            try {
                const r = await fetch("/api/sources", { credentials: "same-origin" });
                if (!r.ok) throw new Error("HTTP " + r.status);
                const data = await r.json();
                scout.renderSources(data.sources || []);
            } catch (err) {
                $("#sources-list").textContent = "Failed to load sources: " + err.message;
            }
        },

        renderSources(sources) {
            const c = $("#sources-list");
            if (sources.length === 0) {
                c.innerHTML = `<div class="hint">No sources yet — add one below.</div>`;
                return;
            }
            c.innerHTML = `
                <div class="sources-toolbar">
                    <button class="btn-ghost" id="sources-refresh-all">Refresh all metadata</button>
                </div>
            ` + sources.map((s) => {
                const loc = s.uploaded ? "uploaded file" : (s.url || s.path || "");
                const editBtn = s.uploaded ? ""
                    : `<button class="btn-ghost btn-small source-edit" data-id="${escapeHTML(s.id)}">Edit</button>`;
                const removeBtn = s.kind === "user"
                    ? `<button class="btn-ghost source-delete" data-id="${escapeHTML(s.id)}">Remove</button>`
                    : `<span class="pill pill-muted">preset</span>`;
                return `
                    <div class="source-row" data-id="${escapeHTML(s.id)}">
                        <label class="source-toggle">
                            <input type="checkbox" class="source-enabled" data-id="${escapeHTML(s.id)}" ${s.enabled ? "checked" : ""}>
                            <span class="source-name">${escapeHTML(s.name)}</span>
                        </label>
                        <span class="source-loc" title="${escapeHTML(loc)}">${escapeHTML(loc)}</span>
                        <div class="source-actions">
                            <button class="btn-ghost btn-small source-refresh" data-id="${escapeHTML(s.id)}">Refresh</button>
                            ${editBtn}
                            ${removeBtn}
                        </div>
                        <div class="source-meta">${scoutSourceMetaHTML(s.meta)}</div>
                    </div>
                `;
            }).join("");
            c.querySelectorAll(".source-enabled").forEach((cb) => {
                cb.addEventListener("change", () => scout.toggleSource(cb.dataset.id, cb.checked));
            });
            c.querySelectorAll(".source-delete").forEach((b) => {
                b.addEventListener("click", () => scout.deleteSource(b.dataset.id));
            });
            c.querySelectorAll(".source-refresh").forEach((b) => {
                b.addEventListener("click", () => scout.refreshSource(b.dataset.id, b));
            });
            c.querySelectorAll(".source-edit").forEach((b) => {
                b.addEventListener("click", () => scout.editSource(sources.find((s) => s.id === b.dataset.id), b));
            });
            const all = $("#sources-refresh-all");
            if (all) all.addEventListener("click", () => scout.refreshSource(null, all));
        },

        // refreshSource: id=null → refresh all. Disables the clicked
        // button during the round-trip so the user can't spam it.
        async refreshSource(id, btn) {
            const orig = btn ? btn.textContent : "";
            if (btn) { btn.disabled = true; btn.textContent = "Refreshing…"; }
            try {
                const body = id ? { ids: [id] } : {};
                await postJSON("/api/sources/refresh", body);
                await scout.fetchSources();
                setActionResult(id ? "Refreshed source" : "Refreshed all sources", true);
            } catch (err) {
                setActionResult("Refresh failed: " + err.message, false);
            } finally {
                if (btn) { btn.disabled = false; btn.textContent = orig; }
            }
        },

        async addSource(form) {
            const fd = new FormData(form);
            const name = (fd.get("name") || "").toString().trim();
            const loc  = (fd.get("loc")  || "").toString().trim();
            if (!name || !loc) return;
            const body = { name };
            if (loc.startsWith("/")) body.path = loc; else body.url = loc;
            try {
                await postJSON("/api/sources", body);
                form.reset();
                scout.fetchSources();
                setActionResult("Source added: " + name, true);
            } catch (err) {
                setActionResult("Add source failed: " + err.message, false);
            }
        },

        // editSource swaps the location cell of a row for an inline form.
        // Presets additionally get "Default" once their URL was changed.
        editSource(src, btn) {
            const row = btn.closest(".source-row");
            if (row.querySelector(".source-edit-form")) return;
            const form = document.createElement("form");
            form.className = "source-edit-form";
            form.innerHTML = `
                <input type="text" name="loc" value="${escapeHTML(src.url || src.path || "")}" aria-label="URL or path" required>
                <button type="submit" class="btn-action btn-small">Save</button>
                ${src.default_url ? `<button type="button" class="btn-ghost btn-small" data-act="reset" title="${escapeHTML(src.default_url)}">Default</button>` : ""}
                <button type="button" class="btn-ghost btn-small" data-act="cancel">Cancel</button>`;
            row.querySelector(".source-loc").replaceWith(form);
            form.elements.loc.focus();
            form.addEventListener("submit", (e) => {
                e.preventDefault();
                const loc = form.elements.loc.value.trim();
                scout.saveSourceLoc(src.id, loc.startsWith("/") ? { path: loc } : { url: loc });
            });
            form.querySelector('[data-act="cancel"]').addEventListener("click", () => scout.fetchSources());
            const reset = form.querySelector('[data-act="reset"]');
            if (reset) reset.addEventListener("click", () => scout.saveSourceLoc(src.id, { url: "" }));
        },

        // saveSourceLoc stores the new location, then refreshes that one
        // source so a wrong URL shows up immediately.
        async saveSourceLoc(id, body) {
            try {
                const r = await fetch(`/api/sources/${encodeURIComponent(id)}`, {
                    method: "PATCH",
                    credentials: "same-origin",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(body),
                });
                const data = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(data.error || ("HTTP " + r.status));
            } catch (err) {
                setActionResult("Save failed: " + err.message, false);
                return;
            }
            await scout.refreshSource(id, null);
        },

        async uploadSource(form) {
            const file = form.elements.file.files[0];
            if (!file) return;
            const name = form.elements.name.value.trim() || file.name;
            try {
                const r = await fetch("/api/sources/upload?name=" + encodeURIComponent(name), {
                    method: "POST",
                    credentials: "same-origin",
                    headers: { "Content-Type": "text/plain" },
                    body: file,
                });
                const data = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(data.error || ("HTTP " + r.status));
                form.reset();
                await scout.refreshSource(data.source.id, null);
                setActionResult(`Uploaded ${name}: ${data.lines} servers`, true);
            } catch (err) {
                setActionResult("Upload failed: " + err.message, false);
            }
        },

        async toggleSource(id, enabled) {
            try {
                const r = await fetch(`/api/sources/${encodeURIComponent(id)}`, {
                    method: "PATCH",
                    credentials: "same-origin",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ enabled }),
                });
                if (!r.ok) throw new Error("HTTP " + r.status);
            } catch (err) {
                setActionResult("Toggle failed: " + err.message, false);
                scout.fetchSources();
            }
        },

        async deleteSource(id) {
            if (!confirm("Remove this source?")) return;
            try {
                const r = await fetch(`/api/sources/${encodeURIComponent(id)}`, {
                    method: "DELETE",
                    credentials: "same-origin",
                });
                if (!r.ok) throw new Error("HTTP " + r.status);
                scout.fetchSources();
            } catch (err) {
                setActionResult("Remove failed: " + err.message, false);
            }
        },

        async startScan() {
            const deep    = $("#scan-deep").checked;
            // parseInt("0", 10) is 0, but `|| default` would treat
            // it as falsy. Use a NaN check so the user typing 0
            // sends 0 to mean "no cap".
            const maxDeepRaw    = parseInt($("#scan-max-deep").value, 10);
            const perCountryRaw = parseInt($("#scan-per-country").value, 10);
            const hardMin       = parseInt($("#scan-hard-min").value, 10) || 20;
            const pause   = $("#scan-pause-active").checked;
            const body = {
                deep,
                hard_timeout_s: hardMin * 60,
                skip_active: pause,
            };
            if (Number.isFinite(maxDeepRaw))    body.max_deep        = maxDeepRaw;
            if (Number.isFinite(perCountryRaw)) body.max_per_country = perCountryRaw;
            try {
                const r = await postJSON("/api/scan/start", body);
                scout.scanID = r.scan_id;
                $("#scan-progress").hidden = false;
                $("#scan-cancel-btn").hidden = false;
                $("#scan-start-btn").disabled = true;
                $("#results-empty").hidden = true;
                $("#results-groups").innerHTML = "";
                scout.poll();
            } catch (err) {
                setActionResult("Scan failed to start: " + err.message, false);
            }
        },

        async poll() {
            if (!scout.scanID) return;
            try {
                const r = await fetch(`/api/scan/status?id=${encodeURIComponent(scout.scanID)}`, { credentials: "same-origin" });
                if (!r.ok) throw new Error("HTTP " + r.status);
                const s = await r.json();
                scout.renderProgress(s);
                if (["done", "cancelled", "error", "timed_out"].includes(s.stage)) {
                    scout.stopPolling();
                    scout.fetchResults();
                    if (s.stage === "error") {
                        setActionResult("Scan error: " + (s.error || "unknown"), false);
                    } else if (s.stage === "timed_out") {
                        setActionResult("Scan timed out — showing partial results", false);
                    } else if (s.stage === "cancelled") {
                        setActionResult("Scan cancelled — partial results below", true);
                    } else {
                        setActionResult("Scan complete", true);
                    }
                } else {
                    scout.pollTimer = setTimeout(scout.poll, 1500);
                }
            } catch (err) {
                // Network blip — back off briefly and retry.
                scout.pollTimer = setTimeout(scout.poll, 3000);
            }
        },

        stopPolling() {
            if (scout.pollTimer) { clearTimeout(scout.pollTimer); scout.pollTimer = null; }
            $("#scan-cancel-btn").hidden = true;
            $("#scan-start-btn").disabled = false;
        },

        renderProgress(s) {
            const pct = s.total > 0 ? Math.round(s.done * 100 / s.total) : 0;
            $("#scan-progress-fill").style.width = pct + "%";
            const parts = [
                `stage: ${s.stage}`,
                `${s.done}/${s.total || "?"}`,
                `tcp:${s.tcp_ok || 0}`,
                `tls:${s.tls_ok || 0}`,
                `deep:${s.vless_ok || 0}`,
                `elapsed:${s.elapsed_s || 0}s`,
            ];
            $("#scan-progress-text").textContent = parts.join("  ");
        },

        async cancelScan() {
            if (!scout.scanID) return;
            try {
                await fetch(`/api/scan/cancel?id=${encodeURIComponent(scout.scanID)}`, {
                    method: "POST",
                    credentials: "same-origin",
                });
            } catch (err) {
                setActionResult("Cancel failed: " + err.message, false);
            }
        },

        async fetchResults() {
            if (!scout.scanID) return;
            try {
                const r = await fetch(`/api/scan/results?id=${encodeURIComponent(scout.scanID)}`, { credentials: "same-origin" });
                if (!r.ok) throw new Error("HTTP " + r.status);
                const data = await r.json();
                scout.renderResults(data);
            } catch (err) {
                setActionResult("Fetch results failed: " + err.message, false);
            }
        },

        renderResults(d) {
            $("#results-empty").hidden = true;
            $("#results-summary").textContent =
                ` — parsed ${d.parsed || 0}, deduped −${d.deduped || 0}, tcp ${d.tcp_ok || 0}, tls ${d.tls_ok || 0}, deep ${d.deep_ok || 0}, ${d.elapsed_s || 0}s`;
            const groups = d.groups || [];
            if (groups.length === 0) {
                $("#results-groups").innerHTML = `<div class="hint">No live candidates passed the probe. Try a different source or disable Deep probe.</div>`;
                return;
            }
            $("#results-groups").innerHTML = groups.map((g, gi) => `
                <details class="country-group" ${gi === 0 ? "open" : ""}>
                    <summary>${g.flag || "🌍"} ${escapeHTML(g.country || "Unknown")} <span class="group-count">(${g.count})</span></summary>
                    <table class="results-table">
                        <thead><tr><th>Server</th><th>Transport</th><th>Latency</th><th>Name</th><th></th></tr></thead>
                        <tbody>
                            ${(g.entries || []).map((e, idx) => `
                                <tr>
                                    <td>${escapeHTML(e.server || "—")}:${e.port || ""}</td>
                                    <td><span class="pill pill-muted">${escapeHTML(e.transport + "+" + e.security)}</span></td>
                                    <td>${scoutLatencyPill(e)}</td>
                                    <td class="ellip" title="${escapeHTML(e.name || "")}">${escapeHTML(scoutCleanName(e.name) || "(no name)")}</td>
                                    <td><button class="btn-action btn-add-scout" data-gi="${gi}" data-idx="${idx}">+ Add</button></td>
                                </tr>
                            `).join("")}
                        </tbody>
                    </table>
                </details>
            `).join("");
            // Stash data so click handlers can look up entries.
            scout.lastResults = d;
            $("#results-groups").querySelectorAll(".btn-add-scout").forEach((btn) => {
                btn.addEventListener("click", () => {
                    const gi  = parseInt(btn.dataset.gi, 10);
                    const idx = parseInt(btn.dataset.idx, 10);
                    const e = d.groups[gi].entries[idx];
                    scout.openAddModal(e, d.groups[gi].country, d.groups[gi].flag);
                });
            });
        },

        async openAddModal(e, country, flag) {
            scout.currentEntry = e;
            $("#modal-server").textContent = (e.server || "") + ":" + (e.port || "");
            $("#modal-transport").textContent = e.transport + "+" + e.security;
            const lat = e.deep_ms || e.tls_ms || e.tcp_ms;
            $("#modal-latency").textContent = lat ? lat + "ms" : "—";
            $("#modal-country").textContent = (flag ? flag + " " : "") + (country || "Unknown");

            // Auto-suggest in the format: "🇩🇪 DE-3 (104.238.69.138)".
            // Index is the next free integer for that country across
            // the user's existing profiles, so back-to-back imports
            // never collide and a glance at the list shows how many
            // you have per region.
            const idx = await scout.nextCountryIndex(country);
            const cc = country || "XX";
            const ipPart = scoutShortAddr(e.server) || scoutCleanName(e.name) || "?";
            const flagPrefix = flag ? flag + " " : "🌍 ";
            $("#modal-name").value = `${flagPrefix}${cc}-${idx} (${ipPart})`;

            // Load QR for the candidate's vless:// URL. POST avoids
            // URL-length limits with long Reality keys + short IDs.
            const qrImg = $("#modal-qr");
            qrImg.removeAttribute("src");
            try {
                const r = await fetch("/api/qr", {
                    method: "POST",
                    credentials: "same-origin",
                    headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({url: e.url, size: 320}),
                });
                if (!r.ok) throw new Error("HTTP " + r.status);
                const blob = await r.blob();
                qrImg.src = URL.createObjectURL(blob);
            } catch (err) {
                qrImg.alt = "QR render failed: " + err.message;
            }

            $("#add-profile-modal").hidden = false;
        },

        // nextCountryIndex re-fetches profiles and finds the next free
        // integer N for "<flag>? CC-N" naming. Uses regex tolerant of
        // arbitrary flag prefix / spaces / trailing parenthetical so
        // it matches manually-renamed profiles too.
        async nextCountryIndex(country) {
            const cc = country || "XX";
            try {
                const r = await fetch("/api/profiles", { credentials: "same-origin" });
                if (!r.ok) return 1;
                const data = await r.json();
                const profiles = data.profiles || data || [];
                const re = new RegExp(`\\b${cc}-(\\d+)\\b`);
                let maxN = 0;
                for (const p of profiles) {
                    const m = (p.name || "").match(re);
                    if (m) {
                        const n = parseInt(m[1], 10);
                        if (n > maxN) maxN = n;
                    }
                }
                return maxN + 1;
            } catch (err) {
                return 1; // fail-open: 1 is fine; user can edit before confirming
            }
        },

        async submitAdd() {
            const e = scout.currentEntry;
            if (!e) return;
            const name = $("#modal-name").value.trim();
            if (!name) { alert("Name is required"); return; }
            try {
                await postJSON("/api/profiles/import-vless", { url: e.url, name });
                $("#add-profile-modal").hidden = true;
                setActionResult("Profile added: " + name, true);
                fetchProfiles();
            } catch (err) {
                alert("Import failed: " + err.message);
            }
        },
    };

    // Pill colour for the strictest passing stage.
    function scoutLatencyPill(e) {
        if (e.deep_ok) {
            const cls = e.deep_ms < 200 ? "pill-ok" : e.deep_ms < 500 ? "pill-warn" : "pill-bad";
            return `<span class="pill ${cls}">${e.deep_ms}ms</span>`;
        }
        if (e.tls_ok) {
            return `<span class="pill pill-warn">${e.tls_ms}ms tls</span>`;
        }
        if (e.tcp_ok) {
            return `<span class="pill pill-muted">${e.tcp_ms}ms tcp</span>`;
        }
        return `<span class="pill pill-bad">—</span>`;
    }

    // scoutSourceMetaHTML renders the per-source meta line: status pill,
    // last-fetched relative time, bytes, line count, hash (with change
    // indicator), and HTTP Last-Modified if present. Empty meta = "Never
    // fetched" hint so users know to click Refresh.
    function scoutSourceMetaHTML(meta) {
        if (!meta || !meta.last_fetched_at) {
            return `<span class="meta-empty">Never fetched — click Refresh to check</span>`;
        }
        const status = meta.last_status || "ok";
        const cls = status === "error"     ? "pill-bad"
                  : status === "unchanged" ? "pill-muted"
                  :                          "pill-ok";
        const parts = [];
        parts.push(`<span class="pill ${cls}">${escapeHTML(status)}</span>`);
        parts.push(`<span class="meta-time">${escapeHTML(relativeTime(meta.last_fetched_at))}</span>`);
        if (meta.last_bytes) {
            parts.push(`<span class="meta-bytes">${formatBytes(meta.last_bytes)}</span>`);
        }
        if (meta.last_lines) {
            parts.push(`<span class="meta-lines">${meta.last_lines} <code>vless://</code></span>`);
        }
        if (meta.content_hash) {
            const changed = meta.prev_content_hash && meta.prev_content_hash !== meta.content_hash;
            const hashCls = changed ? "meta-hash-changed" : "meta-hash";
            const label = changed ? "changed" : "same";
            parts.push(`<span class="${hashCls}" title="hash ${meta.content_hash}${meta.prev_content_hash ? ' (was ' + meta.prev_content_hash + ')' : ''}">${meta.content_hash.slice(0,8)} (${label})</span>`);
        }
        if (meta.http_last_modified) {
            parts.push(`<span class="meta-lastmod" title="HTTP Last-Modified header from origin">origin: ${escapeHTML(meta.http_last_modified)}</span>`);
        }
        if (meta.last_error) {
            parts.push(`<span class="meta-error" title="${escapeHTML(meta.last_error)}">${escapeHTML(meta.last_error.slice(0,80))}</span>`);
        }
        return parts.join(" · ");
    }

    // relativeTime returns "5 min ago" / "2h ago" / "3d ago" for an
    // RFC3339 timestamp. Falls back to the raw string if unparseable.
    function relativeTime(iso) {
        const t = Date.parse(iso);
        if (!t) return iso;
        const delta = Math.max(0, Math.floor((Date.now() - t) / 1000));
        if (delta < 60)    return `${delta}s ago`;
        if (delta < 3600)  return `${Math.floor(delta / 60)}m ago`;
        if (delta < 86400) return `${Math.floor(delta / 3600)}h ago`;
        return `${Math.floor(delta / 86400)}d ago`;
    }

    function formatBytes(n) {
        if (n < 1024)        return n + " B";
        if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
        return (n / 1024 / 1024).toFixed(2) + " MB";
    }

    // copyTextToClipboard uses the modern Clipboard API on secure
    // contexts (HTTPS/localhost) and falls back to a hidden <textarea>
    // + execCommand("copy") on http://192.168.x.x where the API is
    // blocked. Surfaces success/failure via setActionResult.
    async function copyTextToClipboard(text, okMsg) {
        try {
            if (window.isSecureContext && navigator.clipboard) {
                await navigator.clipboard.writeText(text);
                setActionResult(okMsg || "Copied to clipboard", true);
                return;
            }
        } catch (_) { /* fall through to fallback */ }
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;top:-1000px;left:-1000px;opacity:0;";
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try { ok = document.execCommand("copy"); } catch (_) {}
        document.body.removeChild(ta);
        setActionResult(ok ? (okMsg || "Copied") : "Could not copy — select manually", ok);
    }

    // Opens the per-profile QR/share modal from the Control tab's
    // Profiles list. Loads the PNG from /api/profiles/{id}/qr.png so
    // the URL is never exposed in the address bar (vless:// contains
    // the UUID, which is a credential).
    function openProfileQRModal(id, name) {
        const modal = $("#profile-qr-modal");
        modal.dataset.profileId = id;
        $("#pq-title").textContent = "Share — " + (name || "profile");
        const img = $("#pq-qr");
        img.removeAttribute("src");
        img.src = `/api/profiles/${encodeURIComponent(id)}/qr.png?size=320`;
        modal.hidden = false;
    }
    // Expose so profile-row delegation can reach it (delegation lives
    // in the Profiles section which was wired before scout module load).
    window.__openProfileQRModal = openProfileQRModal;

    // scoutShortAddr returns a compact server-identifying string for
    // the profile-name parenthetical. Plain IPs pass through; long
    // hostnames are truncated to keep names under ~50 chars total.
    function scoutShortAddr(server) {
        if (!server) return "";
        if (server.length <= 24) return server;
        // Keep the eTLD+1-ish suffix where it likely lives.
        const parts = server.split(".");
        if (parts.length >= 2) {
            const tail = parts.slice(-2).join(".");
            if (tail.length <= 24) return "…" + tail;
        }
        return server.slice(0, 21) + "…";
    }

    // scoutCleanName strips Persian/Arabic ad spam and channel @-handles
    // from a raw URL fragment so the table column isn't a wall of noise.
    // Keeps the leading flag (if any) and the first ASCII token.
    function scoutCleanName(name) {
        if (!name) return "";
        // Drop everything after the first "@" — typically a Telegram tag.
        const at = name.indexOf("@");
        if (at >= 0) name = name.slice(0, at);
        // Strip control + high-codepoint clutter except flag emoji range.
        let out = "";
        for (const ch of name) {
            const cp = ch.codePointAt(0);
            if (cp >= 0x1F1E6 && cp <= 0x1F1FF) { out += ch; continue; }
            if (cp >= 0x20 && cp < 0x7F)        { out += ch; continue; }
        }
        return out.trim().slice(0, 60);
    }

})();
