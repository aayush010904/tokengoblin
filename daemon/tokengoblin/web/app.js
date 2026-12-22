/* TokenGoblin Web Dashboard Client (100% local, zero external dependencies) */
(function () {
  const state = {
    range: "today",
    slice: "model",
    config: null,
    summary: null,
    pricing: null,
    plans: null,
    installedCount: 0,
    failCount: 0,
    lastOpener: null,
  };

  function normalizeStyle(val) {
    const map = {
      adwaita: "adwaita",
      "adwaita-glass": "adwaita",
      frosted: "adwaita",
      slate: "slate",
      "nordic-slate": "slate",
      mono: "mono",
      "minimal-mono": "mono",
    };
    return map[val] || "adwaita";
  }

  function normalizeAccent(val) {
    const map = {
      blue: "blue",
      teal: "teal",
      cyan: "teal",
      green: "green",
      goblin: "green",
      yellow: "yellow",
      amber: "yellow",
      orange: "orange",
      coral: "orange",
      red: "red",
      pink: "pink",
      purple: "purple",
      orchid: "purple",
      slate: "slate",
    };
    return map[val] || "blue";
  }

  function providerName(key) {
    if (key === "antigravity") return "Antigravity";
    if (key === "codex") return "Codex";
    return String(key || "Agent");
  }

  function fmtTok(n) {
    n = Number(n || 0);
    if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + "K";
    return String(Math.round(n));
  }

  function fmtMoney(usd, decimals) {
    const cfg = state.config || { currency: "USD", currency_rates: { USD: 1 }, currency_symbols: { USD: "$" } };
    const code = cfg.currency || "USD";
    const rate = Number((cfg.currency_rates || {})[code] || 1);
    const sym = (cfg.currency_symbols || {})[code] || "$";
    const v = Number(usd || 0) * rate;
    if (decimals !== undefined) return sym + v.toFixed(decimals);
    return sym + (v >= 1000 ? v.toFixed(0) : v.toFixed(2));
  }

  function fmtDuration(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    if (sec <= 0) return "now";
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    return `${Math.max(1, m)}m`;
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
    root.dataset.theme = ui.theme || "auto";
    root.dataset.style = normalizeStyle(ui.style_preset);
    root.dataset.accent = normalizeAccent(ui.accent);
    root.dataset.density = ui.density || "comfortable";
    root.dataset.font = ui.font_scale || "normal";

    document.getElementById("card-heatmap").classList.toggle("hidden", ui.show_heatmap === false);
    document.getElementById("card-quotas").classList.toggle("hidden", ui.show_quotas === false);
    document.getElementById("card-sessions").classList.toggle("hidden", ui.show_sessions === false);

    document.querySelectorAll("#currency-seg button").forEach((b) => {
      const active = b.dataset.cur === (cfg.currency || "USD");
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    const activeAccent = normalizeAccent(ui.accent);
    document.querySelectorAll("#accent-swatches .accent-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.accent === activeAccent);
    });
  }

  function renderDonut(t) {
    const el = document.getElementById("donut-svg");
    const leg = document.getElementById("donut-legend");
    const segs = [
      { label: "Cache read", v: Number(t.cache_read_tokens || 0), c: "var(--c-cr)" },
      { label: "Input", v: Number(t.input_tokens || 0), c: "var(--c-in)" },
      { label: "Cache write", v: Number(t.cache_write_tokens || 0), c: "var(--c-cw)" },
      { label: "Output", v: Number(t.output_tokens || 0), c: "var(--c-out)" },
      { label: "Reasoning", v: Number(t.reasoning_tokens || 0), c: "var(--c-think)" },
    ];
    const total = segs.reduce((a, s) => a + s.v, 0);
    const r = 52, cx = 74, cy = 74, circ = 2 * Math.PI * r;
    let offset = 0;
    let circles = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--surface-well)" stroke-width="14"/>`;
    if (total > 0) {
      for (const s of segs) {
        if (s.v <= 0) continue;
        const dash = (s.v / total) * circ;
        circles += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.c}" stroke-width="14" stroke-dasharray="${dash} ${circ - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})"/>`;
        offset += dash;
      }
    }
    el.innerHTML = `
      <svg viewBox="0 0 148 148" width="148" height="148" role="img" aria-label="Token mix: ${fmtTok(total)} total tokens">
        ${circles}
        <text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="var(--fg)" font-size="18" font-weight="700" class="mono">${fmtTok(total)}</text>
        <text x="${cx}" y="${cy + 15}" text-anchor="middle" fill="var(--muted)" font-size="11.5">tokens</text>
      </svg>
    `;

    leg.innerHTML = segs.map((s) => {
      const pct = total > 0 ? Math.round((s.v / total) * 100) : 0;
      return `
        <div class="donut-row">
          <span class="lbl"><i class="swatch-dot" style="background:${s.c}"></i>${esc(s.label)}</span>
          <span class="pct">${pct}%</span>
        </div>
      `;
    }).join("");
  }

  function renderLimits(s) {
    const qBox = document.getElementById("quotas-list");
    const updatedEl = document.getElementById("limits-updated");
    const limits = s.limits || {};
    const limitsActive = s.limits_enabled !== false;
    const buckets = limitsActive && Array.isArray(limits.buckets) ? limits.buckets : [];
    const providers = limits.providers || {};
    const installedKeys = Array.isArray(limits.installed_providers)
      ? limits.installed_providers
      : Object.keys(providers).filter((k) => providers[k] && providers[k].status !== "not_installed");
    const b = s.budgets || {};
    const budgetActive = b.enabled !== false;
    const warnPct = Number(b.warn_pct || 80);
    const critPct = Number(b.critical_pct || 100);

    const cards = [];

    if (limitsActive) {
      for (const q of buckets) {
        const used = Number(q.used_pct || 0);
        const rem = q.remaining_pct !== undefined ? Number(q.remaining_pct) : Math.max(0, 100 - used);
        const frac = Math.max(0, Math.min(1, used / 100));
        const stateCls = used >= critPct ? "is-crit" : used >= warnPct ? "is-warn" : "";
        const fillCls = used >= critPct ? "fill crit" : used >= warnPct ? "fill warn" : "fill";
        const subCls = used >= critPct ? "limit-card-sub crit" : used >= warnPct ? "limit-card-sub warn" : "limit-card-sub";
        const srcLabel = q.source === "agy" ? "agy CLI" : "Codex rollout";
        const resetNote = q.inactive
          ? "Window idle"
          : q.expired
            ? "Resetting"
            : q.resets_in_sec > 0
              ? `Resets in ${fmtDuration(q.resets_in_sec)}`
              : "Live window";
        const tail = q.pace && (q.pace === "near limit" || q.pace === "limit reached" || q.pace === "fast burn")
          ? q.pace
          : srcLabel;
        const niceLabel = String(q.label || "").replace(" (", " · ").replace(")", "");
        cards.push(`
          <div class="limit-card ${stateCls}">
            <div class="limit-card-label"><span>${esc(niceLabel)}</span></div>
            <div class="limit-card-val mono">${Math.round(rem)}% left</div>
            <div class="track" role="progressbar" aria-label="${esc(q.label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(used)}">
              <div class="${fillCls}" style="transform: scaleX(${frac.toFixed(4)});"></div>
            </div>
            <div class="${subCls}">${esc(resetNote)} · ${esc(tail)}</div>
          </div>
        `);
      }

      // Show status ONLY for providers actually installed on this system
      for (const key of installedKeys) {
        const p = providers[key];
        if (!p || p.status === "ok" || p.status === "disabled" || p.status === "not_installed") continue;
        const badge = p.status === "loading" ? "Checking…" : "Unavailable";
        const detail = p.error || (p.status === "loading" ? "Querying live limit source…" : "No limit data reported.");
        cards.push(`
          <div class="limit-card">
            <div class="limit-card-label">
              <span>${esc(providerName(key))}</span>
              <span class="status-pill">${esc(badge)}</span>
            </div>
            <div class="limit-card-val mono" style="font-size:18px;color:var(--muted);">—</div>
            <div class="limit-card-sub" title="${esc(detail)}">${esc(detail)}</div>
          </div>
        `);
      }

      // Optional user-added custom rolling token caps (legacy defaults already stripped)
      for (const q of s.quotas || []) {
        const pct = Number(q.pct || 0);
        const frac = Math.max(0, Math.min(1, pct / 100));
        const stateCls = pct >= critPct ? "is-crit" : pct >= warnPct ? "is-warn" : "";
        const fillCls = pct >= critPct ? "fill crit" : pct >= warnPct ? "fill warn" : "fill";
        cards.push(`
          <div class="limit-card ${stateCls}">
            <div class="limit-card-label"><span>${esc(q.label)}</span><span class="status-pill">Custom</span></div>
            <div class="limit-card-val mono">${Math.round(pct)}%</div>
            <div class="track" role="progressbar" aria-label="${esc(q.label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}">
              <div class="${fillCls}" style="transform: scaleX(${frac.toFixed(4)});"></div>
            </div>
            <div class="limit-card-sub">${fmtTok(q.used_tokens)} / ${fmtTok(q.token_limit)} · resets in ${fmtDuration(q.resets_in_sec)}</div>
          </div>
        `);
      }
    }

    // Daily Budget gauge card (hidden in subscription-only mode or when manually disabled)
    if (budgetActive && b.daily_usd !== undefined) {
      const dPct = Number(b.daily_pct || 0);
      const dFrac = Math.max(0, Math.min(1, dPct / 100));
      const stateCls = dPct >= critPct ? "is-crit" : dPct >= warnPct ? "is-warn" : "";
      const dCls = dPct >= critPct ? "fill crit" : dPct >= warnPct ? "fill warn" : "fill ok";
      const subLabels = (s.subscription && Array.isArray(s.subscription.labels)) ? s.subscription.labels : [];
      const srcBadge = b.source === "subscription"
        ? `<span class="status-pill">Plan</span>`
        : "";
      const subNote = b.source === "subscription" && subLabels.length
        ? `${subLabels.join(", ")} · ${fmtMoney(b.monthly_spent_usd)}/${fmtMoney(b.monthly_usd, Number(b.monthly_usd) % 1 === 0 ? 0 : 2)}`
        : `Monthly ${fmtMoney(b.monthly_spent_usd)} / ${fmtMoney(b.monthly_usd)}`;
      cards.push(`
        <div class="limit-card ${stateCls}">
          <div class="limit-card-label"><span>Daily Budget</span>${srcBadge}</div>
          <div class="limit-card-val mono">${fmtMoney(b.daily_spent_usd)} <span class="of">/ ${fmtMoney(b.daily_usd, Number(b.daily_usd) % 1 === 0 ? 0 : 2)}</span></div>
          <div class="track" role="progressbar" aria-label="Daily budget" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(dPct)}">
            <div class="${dCls}" style="transform: scaleX(${dFrac.toFixed(4)});"></div>
          </div>
          <div class="limit-card-sub" title="${esc(subNote)}">${esc(subNote)}</div>
        </div>
      `);
    }

    if (!cards.length) {
      cards.push(`
        <div class="limit-card">
          <div class="limit-card-label"><span>No active limits or budget</span></div>
          <div class="limit-card-sub">Switch mode, pick a subscription, or enable budget tracking in Preferences.</div>
        </div>
      `);
    }

    qBox.innerHTML = cards.join("");
    const modeLabel = s.billing_mode === "subscription"
      ? "Subscription only"
      : s.billing_mode === "api"
        ? "API only"
        : "Subscriptions + API";
    const staleAny = Object.values(providers).some((p) => p && p.stale);
    if (buckets.length > 0) {
      const pNames = installedKeys.map(providerName).join(", ");
      updatedEl.textContent = staleAny
        ? `${modeLabel} · Cached limits (${pNames})`
        : `${modeLabel} · ${buckets.length} live window${buckets.length === 1 ? "" : "s"}`;
    } else if (!budgetActive && installedKeys.length > 0) {
      updatedEl.textContent = `${modeLabel} · Installed: ${installedKeys.map(providerName).join(", ")}`;
    } else {
      updatedEl.textContent = modeLabel;
    }
  }

  function renderSummary(s) {
    state.summary = s;
    const t = s.totals;
    document.getElementById("kpi-tokens").textContent = fmtTok(t.total_tokens);
    const cacheTotal = Number(t.cache_read_tokens || 0) + Number(t.cache_write_tokens || 0);
    document.getElementById("kpi-tokens-sub").textContent =
      `In ${fmtTok(t.input_tokens)} · Out ${fmtTok(t.output_tokens)} · Cache ${fmtTok(cacheTotal)}`;
    document.getElementById("kpi-calls").textContent = `${t.event_count || 0} calls`;

    document.getElementById("kpi-cost").textContent = fmtMoney(t.cost_usd);
    document.getElementById("kpi-cost-sub").textContent =
      `Plan equiv ${fmtMoney(t.plan_equiv_usd)} · API ${fmtMoney(t.direct_api_usd)}`;

    document.getElementById("kpi-cache").textContent = `${t.cache_hit_pct}%`;
    document.getElementById("kpi-saved").textContent = `Saved ${fmtMoney(t.cache_saved_usd)} via caching`;

    document.getElementById("kpi-burn").textContent = `${fmtTok(s.burn_rate.tokens_per_min)}/m`;
    document.getElementById("kpi-burn-sub").textContent =
      `${fmtMoney(s.burn_rate.usd_per_hour)}/hr · ${s.active_sessions.length} active session${s.active_sessions.length === 1 ? "" : "s"}`;

    renderDonut(t);
    renderLimits(s);
    renderSliceTable();

    const pill = document.getElementById("daemon-pill");
    const statusTxt = document.getElementById("daemon-status-text");
    pill.className = "daemon-state" + (s.status_level === "critical" ? " offline" : s.status_level === "warning" ? " warn" : "");
    if (s.status_level === "critical" || s.status_level === "warning") {
      const prefix = s.status_level === "critical" ? "Critical" : "Warning";
      if (s.pressure_source === "limit" && s.highest_limit && s.highest_limit.label) {
        statusTxt.textContent = `${prefix} · ${s.highest_limit.label} ${Math.round(s.highest_limit.used_pct)}%`;
      } else if (s.pressure_source === "budget") {
        statusTxt.textContent = `${prefix} · Daily budget ${Math.round(s.budgets.daily_pct)}%`;
      } else {
        statusTxt.textContent = `${prefix} · ${Math.round(s.pressure_pct || 0)}%`;
      }
    } else {
      const n = state.installedCount || 0;
      statusTxt.textContent = `Live · ${n} installed agent${n === 1 ? "" : "s"}`;
    }

    const sBox = document.getElementById("sessions-list");
    if (!s.active_sessions || s.active_sessions.length === 0) {
      sBox.innerHTML = `<div class="list-row"><span class="muted">No active sessions in the last 15 minutes.</span></div>`;
    } else {
      sBox.innerHTML = s.active_sessions.slice(0, 5).map((sess) => `
        <div class="list-row">
          <div class="list-main">
            <div class="list-title">${esc(sess.agent)} — ${esc(sess.project)}</div>
            <div class="list-sub mono">${esc(sess.model)} · ${fmtTok(sess.tokens_per_min)}/m</div>
          </div>
          <span class="status-pill ok">Active</span>
        </div>
      `).join("");
    }
  }

  function renderSliceTable() {
    if (!state.summary) return;
    const keyMap = { agent: "by_agent", model: "by_model", project: "by_project" };
    const titleMap = { agent: "Agent / source", model: "Model", project: "Project" };
    const rows = state.summary[keyMap[state.slice]] || [];
    document.getElementById("slice-col-name").textContent = titleMap[state.slice];
    document.getElementById("slice-count").textContent = `${rows.length} item${rows.length === 1 ? "" : "s"}`;
    const tbody = document.getElementById("slice-tbody");
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">No usage recorded in this range. Run <code>tokengoblin doctor</code> to inspect detected paths.</td></tr>`;
      return;
    }
    const maxTok = Math.max(1, ...rows.map((r) => Number(r.total_tokens || 0)));
    tbody.innerHTML = rows.map((r) => {
      const frac = Math.max(0.03, Number(r.total_tokens || 0) / maxTok);
      const stateTag = r.active ? ` <span class="good" style="font-size:11px;font-weight:600;">● active</span>` : "";
      return `
      <tr>
        <td style="font-family:inherit;font-weight:600;min-width:170px;">
          <div>${esc(r.name)}${stateTag}</div>
          <div class="share-track"><div class="share-fill" style="transform:scaleX(${frac.toFixed(4)})"></div></div>
        </td>
        <td class="num-col muted">${fmtTok(r.input_tokens)}</td>
        <td class="num-col muted">${fmtTok(r.output_tokens)}</td>
        <td class="num-col good" style="font-weight:600;">${r.cache_hit_pct}%</td>
        <td class="num-col" style="font-weight:600;">${fmtTok(r.total_tokens)}</td>
        <td class="num-col" style="font-weight:700;">${fmtMoney(r.cost_usd)}</td>
      </tr>`;
    }).join("");
  }

  function renderTimeline(buckets) {
    const el = document.getElementById("timeline-svg");
    if (!buckets || !buckets.length) {
      el.innerHTML = `<div class="muted" style="padding:48px 0;text-align:center;">No timeline data yet for this range.</div>`;
      return;
    }
    const maxTot = Math.max(
      ...buckets.map((b) => b.input_tokens + b.output_tokens + b.cache_read_tokens + b.cache_write_tokens + b.reasoning_tokens),
      1
    );
    const W = 680, H = 220, padL = 46, padB = 26, padT = 12, plotH = H - padB - padT;
    const step = (W - padL - 12) / buckets.length;
    const barW = Math.max(10, Math.min(44, step * 0.62));

    let svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;min-width:340px;height:auto;display:block;" role="img" aria-label="Token usage timeline">`;
    [0, 0.5, 1].forEach((f) => {
      const y = padT + plotH * (1 - f);
      svg += `<line x1="${padL}" y1="${y}" x2="${W - 10}" y2="${y}" stroke="var(--border)" stroke-dasharray="3 3"/>`;
      svg += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="var(--muted)" font-size="11" class="mono">${fmtTok(maxTot * f)}</text>`;
    });

    const labelEvery = buckets.length > 14 ? Math.ceil(buckets.length / 8) : 1;
    buckets.forEach((b, i) => {
      const x = padL + i * step + (step - barW) / 2;
      const segs = [
        [b.input_tokens, "var(--c-in)"],
        [b.output_tokens, "var(--c-out)"],
        [b.cache_read_tokens, "var(--c-cr)"],
        [b.cache_write_tokens, "var(--c-cw)"],
        [b.reasoning_tokens, "var(--c-think)"],
      ];
      const tot = segs.reduce((acc, s) => acc + s[0], 0);
      let yCur = padT + plotH;
      const info = `${b.label}: ${fmtTok(tot)} (${fmtMoney(b.cost_usd)}) — In ${fmtTok(b.input_tokens)}, Out ${fmtTok(b.output_tokens)}, Cache ${fmtTok(b.cache_read_tokens)}`;
      svg += `<g class="tg-bar" tabindex="0" aria-label="${esc(info)}" data-info="${esc(info)}" style="cursor:pointer;">`;
      svg += `<rect x="${x}" y="${padT}" width="${barW}" height="${plotH}" fill="transparent"/>`;
      segs.forEach(([val, color]) => {
        if (val <= 0) return;
        const sh = Math.max(2, (val / maxTot) * plotH);
        yCur -= sh;
        svg += `<rect x="${x}" y="${yCur}" width="${barW}" height="${Math.max(1, sh - 1)}" rx="2" fill="${color}"/>`;
      });
      if (i % labelEvery === 0) {
        svg += `<text x="${x + barW / 2}" y="${H - 7}" text-anchor="middle" fill="var(--muted)" font-size="11">${esc(b.label)}</text>`;
      }
      svg += `</g>`;
    });
    svg += `</svg>`;
    el.innerHTML = svg;

    const hoverEl = document.getElementById("chart-hover");
    el.querySelectorAll(".tg-bar").forEach((g) => {
      const show = () => { hoverEl.textContent = g.dataset.info; };
      const reset = () => { hoverEl.textContent = "Hover or focus a bar to inspect"; };
      g.addEventListener("mouseenter", show);
      g.addEventListener("mouseleave", reset);
      g.addEventListener("focus", show);
      g.addEventListener("blur", reset);
    });
  }

  function renderHeatmap(cells) {
    const el = document.getElementById("heatmap-grid");
    const list = Array.isArray(cells) ? cells : [];
    el.innerHTML = list.map((c) => `
      <div class="hm-cell ${c.level ? "hm-" + c.level : ""}" title="${esc(c.date)}: ${fmtTok(c.tokens)} tokens (${fmtMoney(c.cost_usd)})"></div>
    `).join("");
    const peak = list.reduce((m, c) => (Number(c.tokens || 0) > m ? Number(c.tokens || 0) : m), 0);
    document.getElementById("hm-peak").textContent = `Peak day: ${peak > 0 ? fmtTok(peak) + " tokens" : "0"}`;
  }

  function renderConnectors(conn) {
    const watchers = Array.isArray(conn.watchers) ? conn.watchers : [];
    const detected = watchers.filter((w) => w.detected);
    const wBox = document.getElementById("watchers-list");
    const sorted = [...detected, ...watchers.filter((w) => !w.detected)];
    wBox.innerHTML = sorted.map((w) => `
      <div class="list-row">
        <div class="list-main">
          <div class="list-title">${esc(w.name)}</div>
          <div class="list-sub mono">${w.paths && w.paths.length ? esc(w.paths[0]) : "Not detected on this system"}</div>
        </div>
        <span class="status-pill ${w.detected ? "ok" : ""}">${w.detected ? "Installed" : "Not found"}</span>
      </div>
    `).join("");

    const strip = document.getElementById("installed-watcher-summary");
    if (detected.length > 0) {
      const first = detected[0];
      const extra = detected.length > 1 ? ` + ${detected.length - 1} more` : "";
      const pathHint = first.paths && first.paths.length ? ` (${first.paths[0].replace(/^\/home\/[^/]+/, "~")})` : "";
      strip.innerHTML = `<i class="live-dot" aria-hidden="true"></i><span>Installed watcher: <strong style="color:var(--fg)">${esc(first.name)}</strong>${esc(pathHint)}${esc(extra)}</span>`;
    } else {
      strip.innerHTML = `<span>No local agent directories detected yet.</span>`;
    }

    document.getElementById("otlp-snippet").textContent = conn.otlp.env_export;
    document.getElementById("plugins-snippet").textContent = `${conn.plugins_dir}/*.py  |  *.json`;

    const pBtn = document.getElementById("btn-proxy-toggle");
    const pBox = document.getElementById("proxy-box");
    const on = Boolean(conn.proxy && conn.proxy.enabled);
    pBtn.textContent = on ? `Proxy: ON (:${conn.proxy.port})` : "Proxy: OFF";
    pBtn.classList.toggle("primary", on);
    pBox.classList.toggle("hidden", !on);
    if (on) {
      pBox.open = true;
      document.getElementById("proxy-snippet").textContent = (conn.proxy.env_exports || []).join("\n");
    }
  }

  /* --- Interactive Cost Calculator --- */
  function recalcEstimate() {
    if (!state.pricing) return;
    const model = document.getElementById("calc-model").value;
    const rates = state.pricing[model] || { input: 1.5, output: 6.0, cache_read: 0.25, cache_write: 1.85, reasoning: 6.0 };
    const calls = Math.max(1, Number(document.getElementById("calc-calls").value || 1));
    const inp = Math.max(0, Number(document.getElementById("calc-in").value || 0));
    const out = Math.max(0, Number(document.getElementById("calc-out").value || 0));
    const cr = Math.max(0, Number(document.getElementById("calc-cr").value || 0));
    const cw = Math.max(0, Number(document.getElementById("calc-cw").value || 0));
    const think = Math.max(0, Number(document.getElementById("calc-think").value || 0));

    const perCall = (
      inp * rates.input +
      out * rates.output +
      cr * rates.cache_read +
      cw * rates.cache_write +
      think * rates.reasoning
    ) / 1e6;
    const totTok = inp + out + cr + cw + think;
    const daily = perCall * calls;
    const monthly = daily * 30;
    const savedPerCall = (cr * Math.max(0, rates.input - rates.cache_read)) / 1e6;
    const savedMo = savedPerCall * calls * 30;
    const promptTot = inp + cr;
    const cachePct = promptTot > 0 ? Math.round((cr / promptTot) * 100) : 0;

    document.getElementById("calc-per-call").textContent = fmtMoney(perCall, perCall < 0.01 ? 4 : 3);
    document.getElementById("calc-tok-call").textContent = `${fmtTok(totTok)} tokens`;
    document.getElementById("calc-daily").textContent = fmtMoney(daily);
    document.getElementById("calc-monthly").textContent = `Monthly: ${fmtMoney(monthly)}`;
    document.getElementById("calc-savings").textContent = fmtMoney(savedMo);
    document.getElementById("calc-cache-pct").textContent = `${cachePct}% prompt cached`;
    document.getElementById("calc-rates").textContent =
      `Rates / 1M — In ${fmtMoney(rates.input)} · Out ${fmtMoney(rates.output)} · Cache R ${fmtMoney(rates.cache_read)} · Cache W ${fmtMoney(rates.cache_write)} · Think ${fmtMoney(rates.reasoning)}`;
  }

  async function openCalculator(opener) {
    state.lastOpener = opener;
    if (!state.pricing) {
      try {
        state.pricing = await fetch("/api/pricing").then((r) => r.json());
      } catch (_e) {
        state.pricing = {};
      }
    }
    const sel = document.getElementById("calc-model");
    if (!sel.options.length) {
      const models = Object.keys(state.pricing).sort();
      sel.innerHTML = models.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join("");
      if (state.pricing["gemini-2.5-pro"]) sel.value = "gemini-2.5-pro";
    }
    recalcEstimate();
    calcBackdrop.classList.add("open");
    document.getElementById("btn-close-calc").focus();
  }

  function closeCalculator() {
    calcBackdrop.classList.remove("open");
    if (state.lastOpener) {
      state.lastOpener.focus();
      state.lastOpener = null;
    }
  }

  async function savePatch(patch) {
    await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    state.pricing = null;
    await refreshAll();
  }

  async function refreshAll() {
    const banner = document.getElementById("error-banner");
    try {
      const [health, cfg, summary, timeline, heatmap, conn] = await Promise.all([
        fetch("/api/health").then((r) => { if (!r.ok) throw new Error("health"); return r.json(); }),
        fetch("/api/config").then((r) => r.json()),
        fetch(`/api/summary?range=${encodeURIComponent(state.range)}`).then((r) => r.json()),
        fetch(`/api/timeline?range=${encodeURIComponent(state.range)}`).then((r) => r.json()),
        fetch("/api/heatmap?days=84").then((r) => r.json()),
        fetch("/api/connectors").then((r) => r.json()),
      ]);
      banner.classList.add("hidden");
      state.failCount = 0;
      state.config = cfg;
      applyThemeFromConfig(cfg);
      const n = Number(health.watchers_detected || 0);
      state.installedCount = n;
      document.getElementById("daemon-status-text").textContent =
        `Live · ${n} installed agent${n === 1 ? "" : "s"}`;
      renderSummary(summary);
      renderTimeline(timeline.buckets);
      renderHeatmap(heatmap.cells);
      renderConnectors(conn);
    } catch (_e) {
      state.failCount += 1;
      if (state.failCount >= 2 || !state.summary) {
        banner.classList.remove("hidden");
        const pill = document.getElementById("daemon-pill");
        pill.className = "daemon-state offline";
        document.getElementById("daemon-status-text").textContent = "Offline";
      }
    }
  }

  function updateBudgetPreview() {
    const mode = document.getElementById("cfg-billing").value;
    const budgetOnEl = document.getElementById("cfg-budget-enabled");
    const autoEl = document.getElementById("cfg-budget-auto");
    const dailyEl = document.getElementById("cfg-daily");
    const monthlyEl = document.getElementById("cfg-monthly");
    const previewEl = document.getElementById("cfg-budget-preview");
    const customSub = Math.max(0, Number(document.getElementById("cfg-sub-custom").value || 0));

    const selected = Array.from(document.querySelectorAll("#cfg-sub-plans input[type=checkbox]:checked")).map((c) => c.value);
    const plansMap = state.plans || {};
    const subTotal = selected.reduce((sum, id) => sum + Number((plansMap[id] && plansMap[id].monthly_usd) || 0), 0) + customSub;
    const isSubOnly = mode === "subscription";

    budgetOnEl.disabled = isSubOnly;
    const budgetActive = !isSubOnly && budgetOnEl.checked;
    autoEl.disabled = !budgetActive;
    const autoActive = budgetActive && autoEl.checked && subTotal > 0;
    dailyEl.disabled = !budgetActive || autoActive;
    monthlyEl.disabled = !budgetActive || autoActive;

    if (isSubOnly) {
      previewEl.textContent = subTotal > 0
        ? `Dollar budget disabled (Subscription only · ${fmtMoney(subTotal)}/mo selected). Indicators & alerts track live limits.`
        : "Dollar budget disabled (Subscription only). Indicators & alerts track live limits.";
    } else if (!budgetActive) {
      previewEl.textContent = "Dollar budget disabled. Only live limit and spike alerts are active.";
    } else if (autoActive) {
      const dVal = subTotal / 30;
      previewEl.textContent = `Effective budget: ${fmtMoney(dVal)}/day · ${fmtMoney(subTotal)}/mo (from subscription)`;
    } else {
      previewEl.textContent = `Effective budget: ${fmtMoney(Number(dailyEl.value || 5))}/day · ${fmtMoney(Number(monthlyEl.value || 100))}/mo (custom)`;
    }
  }

  let chosenAccent = null;
  async function populateDrawer() {
    const cfg = state.config;
    if (!cfg) return;
    if (!state.plans) {
      try {
        const res = await fetch("/api/plans").then((r) => r.json());
        state.plans = res.plans || {};
      } catch (_e) {
        state.plans = {};
      }
    }
    const ui = cfg.ui || {};
    const lim = cfg.limits || {};
    const sub = cfg.subscription || {};
    const bud = cfg.budgets || {};
    const selectedPlans = new Set(Array.isArray(sub.plans) ? sub.plans : []);
    const plansBox = document.getElementById("cfg-sub-plans");
    const planEntries = Object.entries(state.plans);
    plansBox.innerHTML = planEntries.length
      ? planEntries.map(([id, info]) => `
          <label class="check-row" style="justify-content:space-between;">
            <span style="display:inline-flex;align-items:center;gap:8px;">
              <input type="checkbox" value="${esc(id)}" ${selectedPlans.has(id) ? "checked" : ""} />
              <span>${esc(info.label)}</span>
            </span>
            <span class="muted mono">$${Number(info.monthly_usd).toFixed(info.monthly_usd % 1 === 0 ? 0 : 2)}/mo</span>
          </label>
        `).join("")
      : `<span class="muted">Start tokengoblind to load subscription presets.</span>`;
    plansBox.querySelectorAll("input[type=checkbox]").forEach((cb) => cb.addEventListener("change", updateBudgetPreview));

    chosenAccent = normalizeAccent(ui.accent);
    document.getElementById("cfg-style").value = normalizeStyle(ui.style_preset);
    document.getElementById("cfg-theme").value = ui.theme || "auto";
    document.getElementById("cfg-font").value = ui.font_scale || "normal";
    document.getElementById("cfg-density").value = ui.density || "comfortable";
    document.getElementById("cfg-billing").value = cfg.billing_mode || "hybrid";
    document.getElementById("cfg-sub-custom").value = sub.custom_monthly_usd || 0;
    document.getElementById("cfg-budget-enabled").checked = bud.enabled !== false;
    document.getElementById("cfg-budget-auto").checked = bud.auto_from_subscription !== false;
    document.getElementById("cfg-daily").value = bud.daily_usd || 5;
    document.getElementById("cfg-monthly").value = bud.monthly_usd || 100;
    document.getElementById("cfg-warn").value = bud.warn_pct || 80;
    document.getElementById("cfg-crit").value = bud.critical_pct || 100;
    document.getElementById("cfg-spike").value = bud.spike_tokens_per_min || 10000;
    document.getElementById("cfg-alerts-enabled").checked = bud.alerts_enabled !== false;
    document.getElementById("cfg-limit-alerts-enabled").checked = bud.limit_alerts_enabled !== false;
    document.getElementById("cfg-show-heatmap").checked = ui.show_heatmap !== false;
    document.getElementById("cfg-show-quotas").checked = ui.show_quotas !== false;
    document.getElementById("cfg-show-sessions").checked = ui.show_sessions !== false;
    document.getElementById("cfg-agy-enabled").checked = lim.agy_enabled !== false;
    document.getElementById("cfg-agy-path").value = lim.agy_path || "";
    document.getElementById("cfg-codex-enabled").checked = lim.codex_enabled !== false;
    document.querySelectorAll("#accent-swatches .accent-btn").forEach((x) => {
      x.classList.toggle("active", x.dataset.accent === chosenAccent);
    });
    updateBudgetPreview();
  }

  function closeDrawer() {
    backdrop.classList.remove("open");
    if (state.lastOpener) {
      state.lastOpener.focus();
      state.lastOpener = null;
    }
  }

  // Event bindings
  document.querySelectorAll("#range-seg button").forEach((b) => {
    b.addEventListener("click", () => {
      state.range = b.dataset.range;
      document.querySelectorAll("#range-seg button").forEach((x) => {
        const active = x === b;
        x.classList.toggle("active", active);
        x.setAttribute("aria-pressed", String(active));
      });
      refreshAll();
    });
  });

  document.querySelectorAll("#currency-seg button").forEach((b) => {
    b.addEventListener("click", () => savePatch({ currency: b.dataset.cur }));
  });

  document.querySelectorAll("#slice-seg button").forEach((b) => {
    b.addEventListener("click", () => {
      state.slice = b.dataset.slice;
      document.querySelectorAll("#slice-seg button").forEach((x) => {
        const active = x === b;
        x.classList.toggle("active", active);
        x.setAttribute("aria-pressed", String(active));
      });
      renderSliceTable();
    });
  });

  document.getElementById("btn-scan").addEventListener("click", async () => {
    const btn = document.getElementById("btn-scan");
    btn.disabled = true;
    btn.textContent = "Refreshing…";
    try {
      await fetch("/api/scan", { method: "POST" });
      await refreshAll();
    } finally {
      btn.disabled = false;
      btn.textContent = "Rescan";
    }
  });

  document.getElementById("btn-retry").addEventListener("click", refreshAll);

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

  const calcBackdrop = document.getElementById("calc-backdrop");
  document.getElementById("btn-calculator").addEventListener("click", (e) => openCalculator(e.currentTarget));
  document.getElementById("btn-close-calc").addEventListener("click", closeCalculator);
  calcBackdrop.addEventListener("click", (e) => { if (e.target === calcBackdrop) closeCalculator(); });
  ["calc-model", "calc-calls", "calc-in", "calc-out", "calc-cr", "calc-cw", "calc-think"].forEach((id) => {
    document.getElementById(id).addEventListener("input", recalcEstimate);
    document.getElementById(id).addEventListener("change", recalcEstimate);
  });

  const backdrop = document.getElementById("drawer-backdrop");
  document.getElementById("btn-customize").addEventListener("click", async (e) => {
    state.lastOpener = e.currentTarget;
    await populateDrawer();
    backdrop.classList.add("open");
    document.getElementById("btn-close-drawer").focus();
  });
  ["cfg-billing", "cfg-sub-custom", "cfg-budget-enabled", "cfg-budget-auto", "cfg-daily", "cfg-monthly"].forEach((id) => {
    document.getElementById(id).addEventListener("input", updateBudgetPreview);
    document.getElementById(id).addEventListener("change", updateBudgetPreview);
  });
  document.getElementById("btn-close-drawer").addEventListener("click", closeDrawer);
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeDrawer(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (calcBackdrop.classList.contains("open")) closeCalculator();
      else if (backdrop.classList.contains("open")) closeDrawer();
    }
  });

  document.querySelectorAll("#accent-swatches .accent-btn").forEach((b) => {
    b.addEventListener("click", () => {
      chosenAccent = b.dataset.accent;
      document.documentElement.dataset.accent = chosenAccent;
      document.querySelectorAll("#accent-swatches .accent-btn").forEach((x) => {
        x.classList.toggle("active", x.dataset.accent === chosenAccent);
      });
    });
  });

  document.getElementById("btn-save-cfg").addEventListener("click", async () => {
    const selectedPlans = Array.from(document.querySelectorAll("#cfg-sub-plans input[type=checkbox]:checked")).map((c) => c.value);
    const patch = {
      billing_mode: document.getElementById("cfg-billing").value,
      subscription: {
        plans: selectedPlans,
        custom_monthly_usd: Math.max(0, Number(document.getElementById("cfg-sub-custom").value || 0)),
      },
      limits: {
        agy_enabled: document.getElementById("cfg-agy-enabled").checked,
        agy_path: document.getElementById("cfg-agy-path").value.trim(),
        codex_enabled: document.getElementById("cfg-codex-enabled").checked,
      },
      ui: {
        style_preset: document.getElementById("cfg-style").value,
        theme: document.getElementById("cfg-theme").value,
        font_scale: document.getElementById("cfg-font").value,
        accent: chosenAccent || normalizeAccent(state.config && state.config.ui && state.config.ui.accent),
        density: document.getElementById("cfg-density").value,
        enable_glow: false,
        show_heatmap: document.getElementById("cfg-show-heatmap").checked,
        show_quotas: document.getElementById("cfg-show-quotas").checked,
        show_sessions: document.getElementById("cfg-show-sessions").checked,
      },
      budgets: {
        enabled: document.getElementById("cfg-budget-enabled").checked,
        auto_from_subscription: document.getElementById("cfg-budget-auto").checked,
        daily_usd: Number(document.getElementById("cfg-daily").value || 5),
        monthly_usd: Number(document.getElementById("cfg-monthly").value || 100),
        warn_pct: Number(document.getElementById("cfg-warn").value || 80),
        critical_pct: Number(document.getElementById("cfg-crit").value || 100),
        spike_tokens_per_min: Number(document.getElementById("cfg-spike").value || 10000),
        alerts_enabled: document.getElementById("cfg-alerts-enabled").checked,
        limit_alerts_enabled: document.getElementById("cfg-limit-alerts-enabled").checked,
      },
    };
    const mName = document.getElementById("cfg-price-model").value.trim();
    const pIn = parseFloat(document.getElementById("cfg-price-in").value);
    const pOut = parseFloat(document.getElementById("cfg-price-out").value);
    if (mName && !isNaN(pIn) && !isNaN(pOut)) {
      patch.pricing_overrides = { [mName]: { input: pIn, output: pOut } };
    }
    await savePatch(patch);
    closeDrawer();
  });

  refreshAll();
  setInterval(refreshAll, 5000);
})();
