/* TokenGoblin Web Dashboard Client (100% local, zero external dependencies) */
(function () {
  const state = {
    range: "today",
    slice: "agent",
    config: null,
    summary: null,
  };

  function fmtTok(n) {
    n = Number(n || 0);
    if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
    return String(Math.round(n));
  }

  function fmtMoney(usd) {
    const cfg = state.config || { currency: "USD", currency_rates: { USD: 1 }, currency_symbols: { USD: "$" } };
    const code = cfg.currency || "USD";
    const rate = Number((cfg.currency_rates || {})[code] || 1);
    const sym = (cfg.currency_symbols || {})[code] || "$";
    const v = Number(usd || 0) * rate;
    return sym + (v >= 1000 ? v.toFixed(0) : v.toFixed(2));
  }

  function fmtDuration(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function applyThemeFromConfig(cfg) {
    const ui = cfg.ui || {};
    const root = document.documentElement;
    root.dataset.theme = ui.theme || "dark";
    root.dataset.style = ui.style_preset || "adwaita-glass";
    root.dataset.accent = ui.accent || "goblin";
    root.dataset.density = ui.density || "comfortable";
    root.dataset.font = ui.font_scale || "normal";
    root.dataset.radius = ui.card_radius || "rounded";
    root.dataset.glow = ui.enable_glow === false ? "off" : "on";

    document.getElementById("card-heatmap").classList.toggle("hidden", ui.show_heatmap === false);
    document.getElementById("card-quotas").classList.toggle("hidden", ui.show_quotas === false);
    document.getElementById("card-sessions").classList.toggle("hidden", ui.show_sessions === false);

    document.querySelectorAll("#currency-seg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.cur === (cfg.currency || "USD"));
    });
    document.querySelectorAll("#style-pills .preset-chip").forEach((b) => {
      b.classList.toggle("active", b.dataset.style === (ui.style_preset || "adwaita-glass"));
    });
    document.querySelectorAll(".accent-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.accent === (ui.accent || "goblin"));
    });
  }

  function renderDonut(t) {
    const el = document.getElementById("donut-svg");
    const segs = [
      { v: Number(t.input_tokens || 0), c: "var(--blue)", lbl: "Input" },
      { v: Number(t.output_tokens || 0), c: "var(--green)", lbl: "Output" },
      { v: Number(t.cache_read_tokens || 0), c: "var(--teal)", lbl: "Cache R" },
      { v: Number(t.cache_write_tokens || 0), c: "var(--amber)", lbl: "Cache W" },
      { v: Number(t.reasoning_tokens || 0), c: "var(--purple)", lbl: "Think" },
    ];
    const total = segs.reduce((a, s) => a + s.v, 0);
    const r = 52, cx = 70, cy = 70, circ = 2 * Math.PI * r;
    let offset = 0;
    let circles = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--surface-alt)" stroke-width="14"/>`;
    if (total > 0) {
      for (const s of segs) {
        if (s.v <= 0) continue;
        const dash = (s.v / total) * circ;
        circles += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.c}" stroke-width="14" stroke-dasharray="${dash} ${circ - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})"/>`;
        offset += dash;
      }
    }
    el.innerHTML = `
      <svg viewBox="0 0 140 140" width="136" height="136">
        ${circles}
        <text x="${cx}" y="${cy - 3}" text-anchor="middle" fill="var(--fg)" font-size="16" font-weight="800" class="mono">${fmtTok(total)}</text>
        <text x="${cx}" y="${cy + 14}" text-anchor="middle" fill="var(--muted)" font-size="11">tokens</text>
      </svg>
      <div class="muted" style="font-weight:700;">Token Mix</div>
    `;
  }

  function renderSummary(s) {
    state.summary = s;
    const t = s.totals;
    document.getElementById("kpi-calls").textContent = `${t.event_count || 0} calls`;
    document.getElementById("kpi-tokens").textContent = fmtTok(t.total_tokens);
    document.getElementById("kpi-tokens-sub").textContent =
      `In ${fmtTok(t.input_tokens)} · Out ${fmtTok(t.output_tokens)} · Cache ${fmtTok(t.cache_read_tokens + t.cache_write_tokens)}`;
    document.getElementById("kpi-cost").textContent = fmtMoney(t.cost_usd);
    document.getElementById("kpi-cost-sub").textContent =
      `API ${fmtMoney(t.direct_api_usd)} · Plan Equiv ${fmtMoney(t.plan_equiv_usd)}`;
    document.getElementById("kpi-cache").textContent = `${t.cache_hit_pct}%`;
    document.getElementById("kpi-saved").textContent = `Saved ${fmtMoney(t.cache_saved_usd)} via prompt cache`;
    document.getElementById("kpi-burn").textContent = `${fmtTok(s.burn_rate.tokens_per_min)}/m`;
    document.getElementById("kpi-burn-sub").textContent =
      `${fmtMoney(s.burn_rate.usd_per_hour)}/hr · ${s.active_sessions.length} active session(s)`;

    renderDonut(t);

    const dot = document.getElementById("daemon-dot");
    dot.className = "dot" + (s.status_level === "critical" ? " crit" : s.status_level === "warning" ? " warn" : "");
    document.getElementById("billing-mode-label").textContent = (state.config && state.config.billing_mode) || "hybrid";

    // Quotas & Budgets
    const qBox = document.getElementById("quotas-list");
    const b = s.budgets;
    const items = [];
    items.push({
      label: "Daily Budget",
      right: `${fmtMoney(b.daily_spent_usd)} / ${fmtMoney(b.daily_usd)} (${b.daily_pct}%)`,
      pct: Math.min(100, b.daily_pct),
      color: b.daily_pct >= b.critical_pct ? "var(--red)" : b.daily_pct >= b.warn_pct ? "var(--amber)" : "linear-gradient(90deg, var(--green), var(--teal))",
      sub: `Monthly: ${fmtMoney(b.monthly_spent_usd)} / ${fmtMoney(b.monthly_usd)} (${b.monthly_pct}%)`,
    });
    for (const q of s.quotas || []) {
      items.push({
        label: q.label,
        right: `${q.pct}% · resets ${fmtDuration(q.resets_in_sec)}`,
        pct: Math.min(100, q.pct),
        color: q.pct >= 100 ? "var(--red)" : q.pct >= 80 ? "var(--amber)" : "linear-gradient(90deg, var(--accent), var(--accent-2))",
        sub: `${fmtTok(q.used_tokens)} / ${fmtTok(q.token_limit)} tokens (${q.window_hours}h window)`,
      });
    }
    qBox.innerHTML = items.map((it) => `
      <div class="bar-row">
        <div class="bar-meta"><strong>${esc(it.label)}</strong><span class="mono muted">${esc(it.right)}</span></div>
        <div class="track"><div class="fill" style="width:${it.pct}%; background:${it.color};"></div></div>
        <div class="muted">${esc(it.sub)}</div>
      </div>
    `).join("");

    renderSliceTable();

    // Active sessions
    const sBox = document.getElementById("sessions-list");
    if (!s.active_sessions || s.active_sessions.length === 0) {
      sBox.innerHTML = `<div class="muted">No active coding agent sessions in the last 15 minutes.</div>`;
    } else {
      sBox.innerHTML = s.active_sessions.slice(0, 5).map((sess) => `
        <div class="list-item">
          <div style="min-width:0;">
            <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(sess.agent)} · ${esc(sess.project)}</div>
            <div class="muted mono">${esc(sess.model)} · ${fmtTok(sess.tokens_per_min)}/m</div>
          </div>
          <span class="dot"></span>
        </div>
      `).join("");
    }
  }

  function renderSliceTable() {
    if (!state.summary) return;
    const keyMap = { agent: "by_agent", model: "by_model", project: "by_project" };
    const titleMap = { agent: "Agent / Source", model: "Model", project: "Project / Git Repo" };
    const rows = state.summary[keyMap[state.slice]] || [];
    document.getElementById("slice-col-name").textContent = titleMap[state.slice];
    document.getElementById("slice-count").textContent = `${rows.length} item(s)`;
    const tbody = document.getElementById("slice-tbody");
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="muted" style="text-align:center;padding:28px;">No token usage recorded for this range yet. Use Antigravity, Claude Code, Codex, or VS Code — or run <code>tokengoblin doctor</code> to inspect paths.</td></tr>`;
      return;
    }
    const maxTok = Math.max(1, ...rows.map((r) => Number(r.total_tokens || 0)));
    tbody.innerHTML = rows.map((r) => {
      const pct = Math.max(3, Math.round((Number(r.total_tokens || 0) / maxTok) * 100));
      return `
      <tr>
        <td style="font-family:inherit;font-weight:700;min-width:170px;">
          <div><span class="dot ${r.active ? "" : "idle"}" style="margin-right:8px;"></span>${esc(r.name)}</div>
          <div class="mini-bar"><div style="width:${pct}%"></div></div>
        </td>
        <td class="num muted">${fmtTok(r.input_tokens)}</td>
        <td class="num muted">${fmtTok(r.output_tokens)}</td>
        <td class="num good" style="font-weight:700;">${r.cache_hit_pct}%</td>
        <td class="num" style="font-weight:700;">${fmtTok(r.total_tokens)}</td>
        <td class="num" style="font-weight:800;">${fmtMoney(r.cost_usd)}</td>
      </tr>`;
    }).join("");
  }

  function renderTimeline(buckets) {
    const el = document.getElementById("timeline-svg");
    if (!buckets || !buckets.length) {
      el.innerHTML = `<div class="muted" style="padding:36px 0;text-align:center;">No timeline data yet.</div>`;
      return;
    }
    const maxTot = Math.max(...buckets.map((b) => b.input_tokens + b.output_tokens + b.cache_read_tokens + b.cache_write_tokens + b.reasoning_tokens), 1);
    const W = 560, H = 198, padL = 44, padB = 28, padT = 12, plotH = H - padB - padT;
    const step = (W - padL - 10) / buckets.length;
    const barW = Math.max(8, Math.min(32, step * 0.64));

    let svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;min-width:380px;height:auto;">`;
    [0, 0.5, 1].forEach((f) => {
      const y = padT + plotH * (1 - f);
      svg += `<line x1="${padL}" y1="${y}" x2="${W - 8}" y2="${y}" stroke="var(--border)" stroke-dasharray="3 3"/>`;
      svg += `<text x="${padL - 6}" y="${y + 4}" text-anchor="end" fill="var(--muted)" font-size="11">${fmtTok(maxTot * f)}</text>`;
    });

    const labelEvery = buckets.length > 14 ? Math.ceil(buckets.length / 7) : 1;
    buckets.forEach((b, i) => {
      const x = padL + i * step + (step - barW) / 2;
      const segs = [
        [b.input_tokens, "var(--blue)"],
        [b.output_tokens, "var(--green)"],
        [b.cache_read_tokens, "var(--teal)"],
        [b.cache_write_tokens, "var(--amber)"],
        [b.reasoning_tokens, "var(--purple)"],
      ];
      const tot = segs.reduce((acc, s) => acc + s[0], 0);
      let yCur = padT + plotH;
      const info = `${b.label}: ${fmtTok(tot)} (${fmtMoney(b.cost_usd)}) — In ${fmtTok(b.input_tokens)}, Out ${fmtTok(b.output_tokens)}, CacheR ${fmtTok(b.cache_read_tokens)}`;
      svg += `<g class="tg-bar" data-info="${esc(info)}" style="cursor:pointer;">`;
      segs.forEach(([val, color]) => {
        if (val <= 0) return;
        const sh = Math.max(2, (val / maxTot) * plotH);
        yCur -= sh;
        svg += `<rect x="${x}" y="${yCur}" width="${barW}" height="${sh}" rx="2.5" fill="${color}"/>`;
      });
      if (i % labelEvery === 0) {
        svg += `<text x="${x + barW / 2}" y="${H - 8}" text-anchor="middle" fill="var(--muted)" font-size="11">${esc(b.label)}</text>`;
      }
      svg += `</g>`;
    });
    svg += `</svg>`;
    el.innerHTML = svg;

    el.querySelectorAll(".tg-bar").forEach((g) => {
      g.addEventListener("mouseenter", () => {
        document.getElementById("chart-hover").textContent = g.dataset.info;
      });
      g.addEventListener("mouseleave", () => {
        document.getElementById("chart-hover").textContent = "Hover a bar to inspect";
      });
    });
  }

  function renderHeatmap(cells) {
    const el = document.getElementById("heatmap-grid");
    el.innerHTML = (cells || []).map((c) => `
      <div class="hm-cell ${c.level ? "hm-" + c.level : ""}" title="${esc(c.date)}: ${fmtTok(c.tokens)} tokens (${fmtMoney(c.cost_usd)})"></div>
    `).join("");
  }

  function renderConnectors(conn) {
    const wBox = document.getElementById("watchers-list");
    wBox.innerHTML = (conn.watchers || []).map((w) => `
      <div class="list-item">
        <div style="min-width:0;">
          <div style="font-weight:700;">${esc(w.name)}</div>
          <div class="muted mono" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${w.paths && w.paths.length ? esc(w.paths[0]) : "Waiting for agent activity"}</div>
        </div>
        <span class="pill-status" style="flex-shrink:0;"><span class="dot ${w.detected ? "" : "idle"}"></span>${w.detected ? "Detected" : "Ready"}</span>
      </div>
    `).join("");

    document.getElementById("otlp-snippet").textContent = conn.otlp.env_export;
    document.getElementById("plugins-snippet").textContent = `${conn.plugins_dir}/*.py  |  *.json`;

    const pBtn = document.getElementById("btn-proxy-toggle");
    const pBox = document.getElementById("proxy-box");
    const on = Boolean(conn.proxy && conn.proxy.enabled);
    pBtn.textContent = on ? `Proxy: ON (:${conn.proxy.port})` : "Proxy: OFF";
    pBtn.classList.toggle("primary", on);
    pBox.classList.toggle("hidden", !on);
    if (on) {
      document.getElementById("proxy-snippet").textContent = (conn.proxy.env_exports || []).join("\n");
    }
  }

  async function savePatch(patch) {
    await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    refreshAll();
  }

  async function refreshAll() {
    try {
      const [health, cfg, summary, timeline, heatmap, conn] = await Promise.all([
        fetch("/api/health").then((r) => r.json()),
        fetch("/api/config").then((r) => r.json()),
        fetch(`/api/summary?range=${encodeURIComponent(state.range)}`).then((r) => r.json()),
        fetch(`/api/timeline?range=${encodeURIComponent(state.range)}`).then((r) => r.json()),
        fetch("/api/heatmap?days=84").then((r) => r.json()),
        fetch("/api/connectors").then((r) => r.json()),
      ]);
      state.config = cfg;
      applyThemeFromConfig(cfg);
      document.getElementById("daemon-status-text").textContent =
        `Daemon v${health.version} · ${health.watchers_detected} detected`;
      renderSummary(summary);
      renderTimeline(timeline.buckets);
      renderHeatmap(heatmap.cells);
      renderConnectors(conn);
    } catch (_e) {
      document.getElementById("daemon-status-text").textContent = "Daemon Offline";
      document.getElementById("daemon-dot").className = "dot crit";
    }
  }

  function populateDrawer() {
    const cfg = state.config;
    if (!cfg) return;
    const ui = cfg.ui || {};
    document.getElementById("cfg-style").value = ui.style_preset || "adwaita-glass";
    document.getElementById("cfg-theme").value = ui.theme || "dark";
    document.getElementById("cfg-font").value = ui.font_scale || "normal";
    document.getElementById("cfg-radius").value = ui.card_radius || "rounded";
    document.getElementById("cfg-density").value = ui.density || "comfortable";
    document.getElementById("cfg-billing").value = cfg.billing_mode || "hybrid";
    document.getElementById("cfg-daily").value = (cfg.budgets && cfg.budgets.daily_usd) || 5;
    document.getElementById("cfg-monthly").value = (cfg.budgets && cfg.budgets.monthly_usd) || 100;
    document.getElementById("cfg-warn").value = (cfg.budgets && cfg.budgets.warn_pct) || 80;
    document.getElementById("cfg-spike").value = (cfg.budgets && cfg.budgets.spike_tokens_per_min) || 10000;
    document.getElementById("cfg-glow").checked = ui.enable_glow !== false;
    document.getElementById("cfg-show-heatmap").checked = ui.show_heatmap !== false;
    document.getElementById("cfg-show-quotas").checked = ui.show_quotas !== false;
    document.getElementById("cfg-show-sessions").checked = ui.show_sessions !== false;
  }

  // Event bindings
  document.querySelectorAll("#range-seg button").forEach((b) => {
    b.addEventListener("click", () => {
      state.range = b.dataset.range;
      document.querySelectorAll("#range-seg button").forEach((x) => x.classList.toggle("active", x === b));
      refreshAll();
    });
  });

  document.querySelectorAll("#currency-seg button").forEach((b) => {
    b.addEventListener("click", () => savePatch({ currency: b.dataset.cur }));
  });

  document.querySelectorAll("#style-pills .preset-chip").forEach((b) => {
    b.addEventListener("click", () => savePatch({ ui: { style_preset: b.dataset.style } }));
  });

  document.querySelectorAll("#top-accents .accent-btn").forEach((b) => {
    b.addEventListener("click", () => savePatch({ ui: { accent: b.dataset.accent } }));
  });

  document.querySelectorAll("#slice-seg button").forEach((b) => {
    b.addEventListener("click", () => {
      state.slice = b.dataset.slice;
      document.querySelectorAll("#slice-seg button").forEach((x) => x.classList.toggle("active", x === b));
      renderSliceTable();
    });
  });

  document.getElementById("btn-scan").addEventListener("click", async () => {
    await fetch("/api/scan", { method: "POST" });
    refreshAll();
  });

  document.getElementById("btn-export").addEventListener("click", () => {
    window.location.href = `/api/export?range=${encodeURIComponent(state.range)}&format=csv`;
  });

  document.getElementById("btn-proxy-toggle").addEventListener("click", async () => {
    const currentlyOn = document.getElementById("btn-proxy-toggle").classList.contains("primary");
    await fetch("/api/proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !currentlyOn }),
    });
    refreshAll();
  });

  const backdrop = document.getElementById("drawer-backdrop");
  document.getElementById("btn-customize").addEventListener("click", () => {
    populateDrawer();
    backdrop.classList.add("open");
  });
  document.getElementById("btn-close-drawer").addEventListener("click", () => backdrop.classList.remove("open"));
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) backdrop.classList.remove("open"); });

  let chosenAccent = null;
  document.querySelectorAll("#accent-swatches .accent-btn").forEach((b) => {
    b.addEventListener("click", () => {
      chosenAccent = b.dataset.accent;
      document.documentElement.dataset.accent = chosenAccent;
      document.querySelectorAll(".accent-btn").forEach((x) => x.classList.toggle("active", x.dataset.accent === chosenAccent));
    });
  });

  document.getElementById("btn-save-cfg").addEventListener("click", async () => {
    const patch = {
      billing_mode: document.getElementById("cfg-billing").value,
      ui: {
        style_preset: document.getElementById("cfg-style").value,
        theme: document.getElementById("cfg-theme").value,
        font_scale: document.getElementById("cfg-font").value,
        card_radius: document.getElementById("cfg-radius").value,
        accent: chosenAccent || (state.config && state.config.ui && state.config.ui.accent) || "goblin",
        density: document.getElementById("cfg-density").value,
        enable_glow: document.getElementById("cfg-glow").checked,
        show_heatmap: document.getElementById("cfg-show-heatmap").checked,
        show_quotas: document.getElementById("cfg-show-quotas").checked,
        show_sessions: document.getElementById("cfg-show-sessions").checked,
      },
      budgets: {
        daily_usd: Number(document.getElementById("cfg-daily").value || 5),
        monthly_usd: Number(document.getElementById("cfg-monthly").value || 100),
        warn_pct: Number(document.getElementById("cfg-warn").value || 80),
        spike_tokens_per_min: Number(document.getElementById("cfg-spike").value || 10000),
      },
    };
    const mName = document.getElementById("cfg-price-model").value.trim();
    const pIn = parseFloat(document.getElementById("cfg-price-in").value);
    const pOut = parseFloat(document.getElementById("cfg-price-out").value);
    if (mName && !isNaN(pIn) && !isNaN(pOut)) {
      patch.pricing_overrides = { [mName]: { input: pIn, output: pOut } };
    }
    await savePatch(patch);
    backdrop.classList.remove("open");
  });

  refreshAll();
  setInterval(refreshAll, 5000);
})();
