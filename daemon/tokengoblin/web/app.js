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
    document.documentElement.dataset.theme = ui.theme || "auto";
    document.documentElement.dataset.accent = ui.accent || "goblin";
    document.documentElement.dataset.density = ui.density || "comfortable";
    document.getElementById("card-heatmap").classList.toggle("hidden", ui.show_heatmap === false);
    document.getElementById("card-quotas").classList.toggle("hidden", ui.show_quotas === false);
    document.getElementById("card-sessions").classList.toggle("hidden", ui.show_sessions === false);

    document.querySelectorAll("#currency-seg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.cur === (cfg.currency || "USD"));
    });
    document.querySelectorAll("#accent-swatches .accent-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.accent === (ui.accent || "goblin"));
    });
  }

  function renderSummary(s) {
    state.summary = s;
    const t = s.totals;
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
      color: b.daily_pct >= b.critical_pct ? "var(--red)" : b.daily_pct >= b.warn_pct ? "var(--amber)" : "var(--green)",
      sub: `Monthly: ${fmtMoney(b.monthly_spent_usd)} / ${fmtMoney(b.monthly_usd)} (${b.monthly_pct}%)`,
    });
    for (const q of s.quotas || []) {
      items.push({
        label: q.label,
        right: `${q.pct}% · resets ${fmtDuration(q.resets_in_sec)}`,
        pct: Math.min(100, q.pct),
        color: q.pct >= 100 ? "var(--red)" : q.pct >= 80 ? "var(--amber)" : "var(--accent)",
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
            <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(sess.agent)} · ${esc(sess.project)}</div>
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
      tbody.innerHTML = `<tr><td colspan="6" class="muted" style="text-align:center;padding:24px;">No token usage recorded for this range yet. Start any coding agent or run <code>tokengoblin log</code>!</td></tr>`;
      return;
    }
    tbody.innerHTML = rows.map((r) => `
      <tr>
        <td style="font-family:inherit;font-weight:600;">
          <span class="dot ${r.active ? "" : "idle"}" style="margin-right:7px;"></span>${esc(r.name)}
        </td>
        <td class="num muted">${fmtTok(r.input_tokens)}</td>
        <td class="num muted">${fmtTok(r.output_tokens)}</td>
        <td class="num good">${r.cache_hit_pct}%</td>
        <td class="num">${fmtTok(r.total_tokens)}</td>
        <td class="num" style="font-weight:700;">${fmtMoney(r.cost_usd)}</td>
      </tr>
    `).join("");
  }

  function renderTimeline(buckets) {
    const el = document.getElementById("timeline-svg");
    if (!buckets || !buckets.length) {
      el.innerHTML = `<div class="muted" style="padding:36px 0;text-align:center;">No timeline data yet.</div>`;
      return;
    }
    const maxTot = Math.max(...buckets.map((b) => b.input_tokens + b.output_tokens + b.cache_read_tokens + b.cache_write_tokens + b.reasoning_tokens), 1);
    const W = 680, H = 200, padL = 44, padB = 28, padT = 12, plotH = H - padB - padT;
    const step = (W - padL - 10) / buckets.length;
    const barW = Math.max(8, Math.min(34, step * 0.62));

    let svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;min-width:460px;height:auto;">`;
    [0, 0.5, 1].forEach((f) => {
      const y = padT + plotH * (1 - f);
      svg += `<line x1="${padL}" y1="${y}" x2="${W - 8}" y2="${y}" stroke="var(--border)" stroke-dasharray="3 3"/>`;
      svg += `<text x="${padL - 6}" y="${y + 4}" text-anchor="end" fill="var(--muted)" font-size="11">${fmtTok(maxTot * f)}</text>`;
    });

    const labelEvery = buckets.length > 14 ? Math.ceil(buckets.length / 8) : 1;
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
        const sh = Math.max(1.5, (val / maxTot) * plotH);
        yCur -= sh;
        svg += `<rect x="${x}" y="${yCur}" width="${barW}" height="${sh}" rx="2" fill="${color}"/>`;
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
        <div>
          <div style="font-weight:600;">${esc(w.name)}</div>
          <div class="muted mono">${w.paths && w.paths.length ? esc(w.paths[0]) : "Waiting for agent logs"}</div>
        </div>
        <span class="pill-status"><span class="dot ${w.detected ? "" : "idle"}"></span>${w.detected ? "Detected" : "Ready"}</span>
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
        `Daemon v${health.version} · ${health.watchers_detected} watcher(s)`;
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
    document.getElementById("cfg-theme").value = (cfg.ui && cfg.ui.theme) || "auto";
    document.getElementById("cfg-density").value = (cfg.ui && cfg.ui.density) || "comfortable";
    document.getElementById("cfg-billing").value = cfg.billing_mode || "hybrid";
    document.getElementById("cfg-daily").value = (cfg.budgets && cfg.budgets.daily_usd) || 5;
    document.getElementById("cfg-monthly").value = (cfg.budgets && cfg.budgets.monthly_usd) || 100;
    document.getElementById("cfg-warn").value = (cfg.budgets && cfg.budgets.warn_pct) || 80;
    document.getElementById("cfg-spike").value = (cfg.budgets && cfg.budgets.spike_tokens_per_min) || 10000;
    document.getElementById("cfg-show-heatmap").checked = !(cfg.ui && cfg.ui.show_heatmap === false);
    document.getElementById("cfg-show-quotas").checked = !(cfg.ui && cfg.ui.show_quotas === false);
    document.getElementById("cfg-show-sessions").checked = !(cfg.ui && cfg.ui.show_sessions === false);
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
    b.addEventListener("click", async () => {
      await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currency: b.dataset.cur }),
      });
      refreshAll();
    });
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
      document.querySelectorAll("#accent-swatches .accent-btn").forEach((x) => x.classList.toggle("active", x === b));
    });
  });

  document.getElementById("btn-save-cfg").addEventListener("click", async () => {
    const patch = {
      billing_mode: document.getElementById("cfg-billing").value,
      ui: {
        theme: document.getElementById("cfg-theme").value,
        accent: chosenAccent || (state.config && state.config.ui && state.config.ui.accent) || "goblin",
        density: document.getElementById("cfg-density").value,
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
    await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    backdrop.classList.remove("open");
    refreshAll();
  });

  refreshAll();
  setInterval(refreshAll, 5000);
})();
