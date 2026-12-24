/* TokenGoblin Web Dashboard Client (100% local, zero external dependencies) */
(function () {
  const state = {
    range: "today",
    selectedDate: null,
    slice: "agent",
    config: null,
    summary: null,
    pricing: null,
    plans: null,
    installedCount: 0,
    failCount: 0,
    lastOpener: null,
  };

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function shiftIsoDate(iso, deltaDays) {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + deltaDays);
    const yy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, "0");
    const dd = String(dt.getDate()).padStart(2, "0");
    return `${yy}-${mm}-${dd}`;
  }

  function formatDayLabel(iso) {
    if (!iso) return "Today";
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    const str = dt.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    return iso === todayIso() ? `${str} (Today)` : str;
  }

  function dynamicFillClass(remainingPct) {
    const rem = Math.max(0, Math.min(100, Number(remainingPct || 0)));
    if (rem >= 70) return "fill lvl-high";
    if (rem >= 40) return "fill lvl-mid";
    if (rem >= 15) return "fill lvl-low";
    return "fill lvl-crit";
  }

  /* Official verbatim inline SVG logos (bare, zero icon tiles) */
  const LOGOS = {
    tokengoblin: (sz = 16) =>
      `<svg viewBox="0 0 16 16" width="${sz}" height="${sz}" fill="currentColor" aria-hidden="true"><path d="M8 2.2 C6.2 2.2 4.8 3.2 4.2 4.6 L1.2 3.3 L2.8 7.0 C2.9 7.8 3.3 8.5 3.8 9.0 L4.4 9.5 C5.3 10.3 6.6 10.8 8 10.8 C9.4 10.8 10.7 10.3 11.6 9.5 L12.2 9.0 C12.7 8.5 13.1 7.8 13.2 7.0 L14.8 3.3 L11.8 4.6 C11.2 3.2 9.8 2.2 8 2.2 Z M5.8 5.6 A1.1 1.1 0 1 1 5.8 7.8 A1.1 1.1 0 1 1 5.8 5.6 Z M10.2 5.6 A1.1 1.1 0 1 1 10.2 7.8 A1.1 1.1 0 1 1 10.2 5.6 Z M5.7 8.6 Q8 9.7 10.3 8.6 Q8 9.2 5.7 8.6 Z"/><polygon points="8,11.3 10.6,12.6 10.6,14.6 8,15.8 5.4,14.6 5.4,12.6"/></svg>`,
    antigravity: (sz = 16) =>
      `<svg viewBox="0 0 16 15" width="${sz}" height="${Math.round(sz * 0.94)}" fill="currentColor" aria-hidden="true"><path d="M14.0777 13.984C14.945 14.6345 16.2458 14.2008 15.0533 13.0084C11.476 9.53949 12.2349 0 7.79033 0C3.34579 0 4.10461 9.53949 0.527295 13.0084C-0.773543 14.3092 0.635692 14.6345 1.50293 13.984C4.86344 11.7076 4.64663 7.69664 7.79033 7.69664C10.934 7.69664 10.7172 11.7076 14.0777 13.984Z"/></svg>`,
    claude: (sz = 16) =>
      `<svg viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="#D97757" aria-hidden="true"><path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"/></svg>`,
    anthropic: (sz = 16) =>
      `<svg viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="currentColor" aria-hidden="true"><path d="M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z"/></svg>`,
    gemini: (sz = 16) =>
      `<svg viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="#4E86F5" aria-hidden="true"><path d="M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81"/></svg>`,
    openai: (sz = 16) =>
      `<svg viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="currentColor" aria-hidden="true"><path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"/></svg>`,
    cursor: (sz = 16) =>
      `<svg viewBox="0 0 466.73 532.09" width="${sz}" height="${sz}" fill="currentColor" aria-hidden="true"><path d="M457.43 125.94 244.42 2.96a22.13 22.13 0 0 0-22.12 0L9.3 125.94C3.55 129.26 0 135.4 0 142.05v247.99c0 6.65 3.55 12.79 9.3 16.11l213.01 122.98a22.13 22.13 0 0 0 22.12 0l213.01-122.98c5.75-3.32 9.3-9.46 9.3-16.11V142.05c0-6.65-3.55-12.79-9.3-16.11zm-13.38 26.05L238.42 508.15c-1.39 2.4-5.06 1.42-5.06-1.36V273.58c0-4.66-2.49-8.97-6.53-11.31L24.87 145.67c-2.4-1.39-1.42-5.06 1.36-5.06h411.26c5.84 0 9.49 6.33 6.57 11.39h-.01Z"/></svg>`,
    vscode: (sz = 16) =>
      `<svg viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="#007ACC" aria-hidden="true"><path d="M23.15 2.587L18.21.21a1.35 1.35 0 0 0-1.381.234l-9.59 7.95-4.506-3.38a1.32 1.32 0 0 0-1.638.118L.367 7.37a1.314 1.314 0 0 0-.083 1.776l5.772 7.323-5.772 7.324a1.314 1.314 0 0 0 .083 1.775l1.716 1.258c.465.34 1.115.348 1.638-.118l4.506-3.381 9.59 7.952c.389.323.93.383 1.381.233l4.94-2.377c.75-.361 1.23-1.12 1.23-1.95V4.537c0-.83-.48-1.589-1.23-1.95zm-6.286 16.92L8.515 12l8.35-7.507z"/></svg>`,
    copilot: (sz = 16) =>
      `<svg viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="currentColor" aria-hidden="true"><path d="M23.922 16.997C23.061 18.492 18.063 22.02 12 22.02 5.937 22.02.939 18.492.078 16.997A.641.641 0 0 1 0 16.741v-2.869a.883.883 0 0 1 .053-.22c.372-.935 1.347-2.292 2.605-2.656.167-.429.414-1.055.644-1.517a10.098 10.098 0 0 1-.052-1.086c0-1.331.282-2.499 1.132-3.368.397-.406.89-.717 1.474-.952C7.255 2.937 9.248 1.98 11.978 1.98c2.731 0 4.767.957 6.166 2.093.584.235 1.077.546 1.474.952.85.869 1.132 2.037 1.132 3.368 0 .368-.014.733-.052 1.086.23.462.477 1.088.644 1.517 1.258.364 2.233 1.721 2.605 2.656a.841.841 0 0 1 .053.22v2.869a.641.641 0 0 1-.078.256Zm-11.75-5.992h-.344a4.359 4.359 0 0 1-.355.508c-.77.947-1.918 1.492-3.508 1.492-1.725 0-2.989-.359-3.782-1.259a2.137 2.137 0 0 1-.085-.104L4 11.746v6.585c1.435.779 4.514 2.179 8 2.179 3.486 0 6.565-1.4 8-2.179v-6.585l-.098-.104s-.033.045-.085.104c-.793.9-2.057 1.259-3.782 1.259-1.59 0-2.738-.545-3.508-1.492a4.359 4.359 0 0 1-.355-.508Zm2.328 3.25c.549 0 1 .451 1 1v2c0 .549-.451 1-1 1-.549 0-1-.451-1-1v-2c0-.549.451-1 1-1Zm-5 0c.549 0 1 .451 1 1v2c0 .549-.451 1-1 1-.549 0-1-.451-1-1v-2c0-.549.451-1 1-1Zm3.313-6.185c.136 1.057.403 1.913.878 2.497.442.544 1.134.938 2.344.938 1.573 0 2.292-.337 2.657-.751.384-.435.558-1.15.558-2.361 0-1.14-.243-1.847-.705-2.319-.477-.488-1.319-.862-2.824-1.025-1.487-.161-2.192.138-2.533.529-.269.307-.437.808-.438 1.578v.021c0 .265.021.562.063.893Zm-1.626 0c.042-.331.063-.628.063-.894v-.02c-.001-.77-.169-1.271-.438-1.578-.341-.391-1.046-.69-2.533-.529-1.505.163-2.347.537-2.824 1.025-.462.472-.705 1.179-.705 2.319 0 1.211.175 1.926.558 2.361.365.414 1.084.751 2.657.751 1.21 0 1.966-.35 2.408-.916.48-.616.749-1.492.812-2.59z"/></svg>`,
    cline: (sz = 16) =>
      `<svg viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="currentColor" aria-hidden="true"><path d="m23.365 13.556-1.442-2.895V8.994c0-2.764-2.218-5.002-4.954-5.002h-2.464c.178-.367.276-.779.276-1.213A2.77 2.77 0 0 0 12.018 0a2.77 2.77 0 0 0-2.763 2.779c0 .434.098.846.276 1.213H7.067c-2.736 0-4.954 2.238-4.954 5.002v1.667L.64 13.549c-.149.29-.149.636 0 .927l1.472 2.855v1.667C2.113 21.762 4.33 24 7.067 24h9.902c2.736 0 4.954-2.238 4.954-5.002V17.33l1.44-2.865c.143-.286.143-.622.002-.91m-12.854 2.36a2.27 2.27 0 0 1-2.261 2.273 2.27 2.27 0 0 1-2.261-2.273v-4.042A2.27 2.27 0 0 1 8.249 9.6a2.267 2.267 0 0 1 2.262 2.274zm7.285 0a2.27 2.27 0 0 1-2.26 2.273 2.27 2.27 0 0 1-2.262-2.273v-4.042A2.267 2.267 0 0 1 15.535 9.6a2.267 2.267 0 0 1 2.261 2.274z"/></svg>`,
    opencode: (sz = 16) =>
      `<svg viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M4 2h16v20H4V2zm4 4v12h8V6H8zm2 6h4v4h-4v-4z"/></svg>`,
    otlp: (sz = 16) =>
      `<svg viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="currentColor" aria-hidden="true"><path d="M12.697 13.117A2.618 2.618 0 1 0 16.4 16.82a2.618 2.618 0 0 0-3.703-3.703m2.768 2.77a1.296 1.296 0 1 1-1.833-1.832a1.296 1.296 0 0 1 1.833 1.832M16.356.236L14.752 1.84a.81.81 0 0 0 0 1.144l6.263 6.263a.81.81 0 0 0 1.144 0l1.604-1.604a.81.81 0 0 0 0-1.144L17.5 .236a.81.81 0 0 0-1.144 0M14.07 4.122l-.762.762l5.748 5.747l.762-.762zM.236 17.5l1.604 1.604a.81.81 0 0 0 1.144 0l2.368-2.368l-2.748-2.748L.236 16.356a.81.81 0 0 0 0 1.144m5.845-3.512l2.748 2.748l6.263-6.263l-2.748-2.748z"/></svg>`,
    budget: (sz = 15) =>
      `<svg viewBox="0 0 16 16" width="${sz}" height="${sz}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2.5 11.5a5.5 5.5 0 1 1 11 0M8 11.5l2.8-3.4"/></svg>`,
    folder: (sz = 15) =>
      `<svg viewBox="0 0 16 16" width="${sz}" height="${sz}" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" aria-hidden="true"><path d="M2 4.2a1 1 0 0 1 1-1h3.2l1.3 1.5H13a1 1 0 0 1 1 1v6.1a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4.2z"/></svg>`,
  };

  function logoForName(raw, sz = 16) {
    const s = String(raw || "").toLowerCase();
    if ((s.includes("claude") && (s.includes("gpt") || s.includes("openai"))) || s.includes("3p")) {
      const pSz = Math.max(13, sz - 2);
      return `<span class="logo-slot">${LOGOS.claude(pSz)}${LOGOS.openai(pSz)}</span>`;
    }
    if (s.includes("antigravity") || s === "agy") return `<span class="logo-slot">${LOGOS.antigravity(sz)}</span>`;
    if (s.includes("claude") || s.includes("sonnet") || s.includes("opus") || s.includes("haiku")) return `<span class="logo-slot">${LOGOS.claude(sz)}</span>`;
    if (s.includes("anthropic")) return `<span class="logo-slot">${LOGOS.anthropic(sz)}</span>`;
    if (s.includes("gemini") || s.includes("google")) return `<span class="logo-slot">${LOGOS.gemini(sz)}</span>`;
    if (s.includes("codex") || s.includes("openai") || s.includes("chatgpt") || /\bgpt\b|gpt-|o1|o3|o4/.test(s)) return `<span class="logo-slot">${LOGOS.openai(sz)}</span>`;
    if (s.includes("cursor")) return `<span class="logo-slot">${LOGOS.cursor(sz)}</span>`;
    if (s.includes("copilot")) return `<span class="logo-slot">${LOGOS.copilot(sz)}</span>`;
    if (s.includes("cline") || s.includes("roo")) return `<span class="logo-slot">${LOGOS.cline(sz)}</span>`;
    if (s.includes("vscode") || s.includes("vs code") || s.includes("continue")) return `<span class="logo-slot">${LOGOS.vscode(sz)}</span>`;
    if (s.includes("opencode")) return `<span class="logo-slot">${LOGOS.opencode(sz)}</span>`;
    if (s.includes("otel") || s.includes("otlp")) return `<span class="logo-slot">${LOGOS.otlp(sz)}</span>`;
    if (s.includes("budget")) return `<span class="logo-slot">${LOGOS.budget(sz)}</span>`;
    return `<span class="logo-slot">${LOGOS.tokengoblin(sz)}</span>`;
  }

  function niceAgentName(raw) {
    const map = {
      antigravity: "Google Antigravity",
      "claude-code": "Claude Code",
      "codex-cli": "OpenAI Codex CLI",
      "gemini-cli": "Gemini CLI",
      "vscode-cline": "Cline",
      "vscode-roo": "Roo Code",
      "vscode-continue": "Continue",
      "vscode-copilot": "GitHub Copilot",
      opencode: "OpenCode",
      aider: "Aider",
      goose: "Goose",
    };
    return map[String(raw || "").toLowerCase()] || String(raw || "Agent");
  }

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
      blue: "blue", teal: "teal", cyan: "teal", green: "green", goblin: "green",
      yellow: "yellow", amber: "yellow", orange: "orange", coral: "orange",
      red: "red", pink: "pink", purple: "purple", orchid: "purple", slate: "slate",
    };
    return map[val] || "blue";
  }

  function providerName(key) {
    if (key === "antigravity") return "Google Antigravity";
    if (key === "codex") return "OpenAI Codex";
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
      { label: "Output", v: Number(t.output_tokens || 0), c: "var(--c-out)" },
      { label: "Cache write", v: Number(t.cache_write_tokens || 0), c: "var(--c-cw)" },
      { label: "Reasoning", v: Number(t.reasoning_tokens || 0), c: "var(--c-think)" },
    ];
    const total = segs.reduce((a, s) => a + s.v, 0);
    const r = 52, cx = 66, cy = 66, circ = 2 * Math.PI * r;
    let offset = 0;
    let circles = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--track)" stroke-width="7"/>`;
    if (total > 0) {
      for (const s of segs) {
        if (s.v <= 0) continue;
        const dash = (s.v / total) * circ;
        circles += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.c}" stroke-width="7" stroke-dasharray="${dash} ${circ - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})"/>`;
        offset += dash;
      }
    }
    el.innerHTML = `
      <svg viewBox="0 0 132 132" width="132" height="132" role="img" aria-label="Token mix: ${fmtTok(total)} total tokens">
        ${circles}
        <text x="${cx}" y="${cy + 6}" text-anchor="middle" fill="var(--fg)" font-size="18" font-weight="600" style="font-variant-numeric:tabular-nums;">${fmtTok(total)}</text>
      </svg>
    `;

    leg.innerHTML = segs.map((s) => {
      const pct = total > 0 ? Math.round((s.v / total) * 100) : 0;
      return `
        <div class="donut-row">
          <span class="lbl"><i class="swatch" style="background:${s.c}"></i>${esc(s.label)}</span>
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

    const items = [];

    if (limitsActive) {
      for (const q of buckets) {
        const used = Number(q.used_pct || 0);
        const rem = q.remaining_pct !== undefined ? Number(q.remaining_pct) : Math.max(0, 100 - used);
        const frac = Math.max(0, Math.min(1, rem / 100));
        const fillCls = dynamicFillClass(rem);
        const resetNote = q.inactive
          ? "Window idle"
          : q.expired
            ? "Resetting"
            : q.resets_in_sec > 0
              ? `Resets in ${fmtDuration(q.resets_in_sec)}`
              : "Live window";
        const paceSuffix = q.pace && (q.pace === "near limit" || q.pace === "limit reached" || q.pace === "fast burn")
          ? ` — ${q.pace}`
          : "";
        const niceLabel = String(q.label || "").replace(/\s*\(([^)]+)\)/, " $1");
        items.push(`
          <div class="limit-item">
            <div class="limit-label">${logoForName(q.label, 15)}<span>${esc(niceLabel)}</span></div>
            <div class="limit-val">${Math.round(rem)}%</div>
            <div class="track" role="progressbar" aria-label="${esc(niceLabel)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(rem)}">
              <div class="${fillCls}" style="transform: scaleX(${frac.toFixed(4)});"></div>
            </div>
            <div class="limit-sub">${esc(resetNote + paceSuffix)}</div>
          </div>
        `);
      }

      for (const key of installedKeys) {
        const p = providers[key];
        if (!p || p.status === "ok" || p.status === "disabled" || p.status === "not_installed") continue;
        const detail = p.error || (p.status === "loading" ? "Checking live limits…" : "Limit data unavailable");
        items.push(`
          <div class="limit-item">
            <div class="limit-label">${logoForName(key, 15)}<span>${esc(providerName(key))}</span></div>
            <div class="limit-val" style="color:var(--muted);">—</div>
            <div class="track"><div class="fill" style="transform:scaleX(0);"></div></div>
            <div class="limit-sub" title="${esc(detail)}">${esc(detail)}</div>
          </div>
        `);
      }

      for (const q of s.quotas || []) {
        const pct = Number(q.pct || 0);
        const frac = Math.max(0, Math.min(1, pct / 100));
        const fillCls = dynamicFillClass(100 - pct);
        items.push(`
          <div class="limit-item">
            <div class="limit-label">${logoForName(q.label, 15)}<span>${esc(q.label)}</span></div>
            <div class="limit-val">${Math.round(pct)}%</div>
            <div class="track" role="progressbar" aria-label="${esc(q.label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}">
              <div class="${fillCls}" style="transform: scaleX(${frac.toFixed(4)});"></div>
            </div>
            <div class="limit-sub">${fmtTok(q.used_tokens)} / ${fmtTok(q.token_limit)} — resets in ${fmtDuration(q.resets_in_sec)}</div>
          </div>
        `);
      }
    }

    if (budgetActive && b.daily_usd !== undefined) {
      const dPct = Number(b.daily_pct || 0);
      const dFrac = Math.max(0, Math.min(1, dPct / 100));
      const dCls = dynamicFillClass(100 - dPct);
      const subLabels = (s.subscription && Array.isArray(s.subscription.labels)) ? s.subscription.labels : [];
      const subNote = b.source === "subscription" && subLabels.length
        ? subLabels.join(", ")
        : `Monthly ${fmtMoney(b.monthly_spent_usd)} / ${fmtMoney(b.monthly_usd)}`;
      items.push(`
        <div class="limit-item">
          <div class="limit-label">${LOGOS.budget(15)}<span>Daily budget</span></div>
          <div class="limit-val">${fmtMoney(b.daily_spent_usd)} <span class="of">/ ${fmtMoney(b.daily_usd, Number(b.daily_usd) % 1 === 0 ? 0 : 2)}</span></div>
          <div class="track" role="progressbar" aria-label="Daily budget" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(dPct)}">
            <div class="${dCls}" style="transform: scaleX(${dFrac.toFixed(4)});"></div>
          </div>
          <div class="limit-sub" title="${esc(subNote)}">${esc(subNote)}</div>
        </div>
      `);
    }

    if (!items.length) {
      items.push(`
        <div class="limit-item">
          <div class="limit-label"><span>No active limits</span></div>
          <div class="limit-sub">Configure subscriptions or budget tracking in Preferences.</div>
        </div>
      `);
    }

    qBox.innerHTML = items.join("");
    const staleAny = Object.values(providers).some((p) => p && p.stale);
    updatedEl.classList.toggle("hidden", !staleAny);
    updatedEl.textContent = staleAny ? "Showing cached limit snapshot" : "";
  }

  function renderSummary(s) {
    state.summary = s;
    const t = s.totals;
    document.getElementById("kpi-tokens").textContent = fmtTok(t.total_tokens);
    const cacheTotal = Number(t.cache_read_tokens || 0) + Number(t.cache_write_tokens || 0);
    document.getElementById("kpi-tokens-sub").textContent =
      `${fmtTok(t.input_tokens)} in, ${fmtTok(t.output_tokens)} out, ${fmtTok(cacheTotal)} cached`;
    document.getElementById("kpi-calls").textContent = t.event_count ? `${t.event_count} calls` : "";

    document.getElementById("kpi-cost").textContent = fmtMoney(t.cost_usd);
    document.getElementById("kpi-cost-sub").textContent =
      `${fmtMoney(t.plan_equiv_usd)} plan, ${fmtMoney(t.direct_api_usd)} API`;

    document.getElementById("kpi-cache").textContent = `${t.cache_hit_pct}%`;
    document.getElementById("kpi-saved").textContent = `${fmtMoney(t.cache_saved_usd)} saved`;

    document.getElementById("kpi-burn").textContent = `${fmtTok(s.burn_rate.tokens_per_min)}/m`;
    document.getElementById("kpi-burn-sub").textContent = `${fmtMoney(s.burn_rate.usd_per_hour)}/hr`;

    renderDonut(t);
    renderLimits(s);
    renderSliceTable();

    const pill = document.getElementById("daemon-pill");
    const statusTxt = document.getElementById("daemon-status-text");
    pill.className = "daemon-state" + (s.status_level === "critical" ? " offline" : s.status_level === "warning" ? " warn" : "");
    if (s.status_level === "critical" || s.status_level === "warning") {
      if (s.pressure_source === "limit" && s.highest_limit && s.highest_limit.label) {
        const nice = String(s.highest_limit.label).replace(/\s*\(([^)]+)\)/, " $1");
        statusTxt.textContent = `${nice} ${Math.round(s.highest_limit.remaining_pct)}% left`;
      } else if (s.pressure_source === "budget") {
        statusTxt.textContent = `Daily budget ${Math.round(s.budgets.daily_pct)}%`;
      } else {
        statusTxt.textContent = "";
      }
    } else {
      statusTxt.textContent = "";
    }

    const sBox = document.getElementById("sessions-list");
    if (!s.active_sessions || s.active_sessions.length === 0) {
      sBox.innerHTML = `<span class="subtle">No active sessions in the last 15 minutes.</span>`;
    } else {
      sBox.innerHTML = s.active_sessions.slice(0, 5).map((sess) => `
        <div class="plain-row">
          <div class="plain-row-main">
            ${logoForName(sess.agent, 16)}
            <div>
              <div>${esc(niceAgentName(sess.agent))} — ${esc(sess.project)}</div>
              <div class="plain-row-sub">${esc(sess.model)}</div>
            </div>
          </div>
          <span class="muted num">${fmtTok(sess.tokens_per_min)}/m</span>
        </div>
      `).join("");
    }
  }

  function renderSliceTable() {
    if (!state.summary) return;
    const keyMap = { agent: "by_agent", model: "by_model", project: "by_project" };
    const titleMap = { agent: "Agent", model: "Model", project: "Project" };
    const rows = state.summary[keyMap[state.slice]] || [];
    document.getElementById("slice-col-name").textContent = titleMap[state.slice];
    document.getElementById("slice-count").textContent = `${rows.length} item${rows.length === 1 ? "" : "s"}`;
    const tbody = document.getElementById("slice-tbody");
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">No usage recorded in this range. Run tokengoblin doctor to check detected paths.</td></tr>`;
      return;
    }
    tbody.innerHTML = rows.map((r) => {
      const displayName = state.slice === "agent" ? niceAgentName(r.name) : r.name;
      const iconHtml = state.slice === "project"
        ? `<span class="logo-slot" style="color:var(--muted);">${LOGOS.folder(15)}</span>`
        : logoForName(r.name, 16);
      return `
      <tr>
        <td><span class="cell-agent">${iconHtml}<span>${esc(displayName)}</span></span></td>
        <td class="num-col td-muted">${fmtTok(r.input_tokens)}</td>
        <td class="num-col td-muted">${fmtTok(r.output_tokens)}</td>
        <td class="num-col td-muted">${r.cache_hit_pct}%</td>
        <td class="num-col td-strong">${fmtTok(r.total_tokens)}</td>
        <td class="num-col td-strong">${fmtMoney(r.cost_usd)}</td>
      </tr>`;
    }).join("");
  }

  function renderTimeline(buckets) {
    const el = document.getElementById("timeline-svg");
    if (!buckets || !buckets.length) {
      el.innerHTML = `<div class="subtle" style="padding:48px 0;">No timeline data yet for this range.</div>`;
      return;
    }
    const maxTot = Math.max(
      ...buckets.map((b) => b.input_tokens + b.output_tokens + b.cache_read_tokens + b.cache_write_tokens + b.reasoning_tokens),
      1
    );
    const W = 720, H = 224, padL = 42, padB = 28, padT = 12, plotH = H - padB - padT;
    const step = (W - padL - 12) / buckets.length;
    const barW = Math.max(10, Math.min(34, step * 0.48));

    let svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;min-width:340px;height:auto;display:block;" role="img" aria-label="Token usage timeline">`;
    [0, 0.5, 1].forEach((f) => {
      const y = padT + plotH * (1 - f);
      svg += `<line x1="${padL}" y1="${y}" x2="${W - 8}" y2="${y}" stroke="var(--rule)" stroke-width="1"/>`;
      svg += `<text x="${padL - 10}" y="${y + 4}" text-anchor="end" fill="var(--subtle)" font-size="11" style="font-variant-numeric:tabular-nums;">${fmtTok(maxTot * f)}</text>`;
    });

    const labelEvery = buckets.length > 14 ? Math.ceil(buckets.length / 8) : 1;
    buckets.forEach((b, i) => {
      const x = padL + i * step + (step - barW) / 2;
      const segs = [
        [b.cache_read_tokens, "var(--c-cr)"],
        [b.input_tokens, "var(--c-in)"],
        [b.output_tokens, "var(--c-out)"],
        [b.cache_write_tokens, "var(--c-cw)"],
        [b.reasoning_tokens, "var(--c-think)"],
      ];
      const tot = segs.reduce((acc, s) => acc + s[0], 0);
      let yCur = padT + plotH;
      const info = `${b.label}: ${fmtTok(tot)} (${fmtMoney(b.cost_usd)}) — ${fmtTok(b.input_tokens)} in, ${fmtTok(b.output_tokens)} out, ${fmtTok(b.cache_read_tokens)} cached`;
      svg += `<g class="tg-bar" tabindex="0" aria-label="${esc(info)}" data-info="${esc(info)}" style="cursor:pointer;">`;
      svg += `<rect x="${x}" y="${padT}" width="${barW}" height="${plotH}" fill="transparent"/>`;
      segs.forEach(([val, color]) => {
        if (val <= 0) return;
        const sh = Math.max(2, (val / maxTot) * plotH);
        yCur -= sh;
        svg += `<rect x="${x}" y="${yCur}" width="${barW}" height="${Math.max(1, sh - 1)}" rx="1.5" fill="${color}"/>`;
      });
      if (i % labelEvery === 0) {
        svg += `<text x="${x + barW / 2}" y="${H - 7}" text-anchor="middle" fill="var(--muted)" font-size="11.5">${esc(b.label)}</text>`;
      }
      svg += `</g>`;
    });
    svg += `</svg>`;
    el.innerHTML = svg;

    const hoverEl = document.getElementById("chart-hover");
    el.querySelectorAll(".tg-bar").forEach((g) => {
      const show = () => { hoverEl.textContent = g.dataset.info; };
      const reset = () => { hoverEl.textContent = ""; };
      g.addEventListener("mouseenter", show);
      g.addEventListener("mouseleave", reset);
      g.addEventListener("focus", show);
      g.addEventListener("blur", reset);
    });
  }

  function syncDayNavUI() {
    const labelEl = document.getElementById("day-nav-label");
    const nextBtn = document.getElementById("btn-day-next");
    const todayBtn = document.getElementById("btn-day-today");
    const today = todayIso();
    const activeDate = state.selectedDate || (state.range === "today" ? today : null);

    if (state.selectedDate) {
      labelEl.textContent = formatDayLabel(state.selectedDate);
      const isToday = state.selectedDate >= today;
      nextBtn.disabled = isToday;
      todayBtn.classList.toggle("hidden", isToday);
    } else {
      const rangeLabels = { today: formatDayLabel(today), "5h": "Last 5h", "7d": "Last 7d", "30d": "Last 30d", all: "All time" };
      labelEl.textContent = rangeLabels[state.range] || "Today";
      nextBtn.disabled = true;
      todayBtn.classList.add("hidden");
    }

    document.querySelectorAll("#heatmap-grid .hm-cell").forEach((cell) => {
      cell.classList.toggle("selected", Boolean(activeDate && cell.dataset.date === activeDate));
    });
  }

  async function selectTimelineDate(iso) {
    const today = todayIso();
    if (iso && iso > today) iso = today;
    state.selectedDate = iso;
    syncDayNavUI();
    try {
      const url = state.selectedDate
        ? `/api/timeline?date=${encodeURIComponent(state.selectedDate)}`
        : `/api/timeline?range=${encodeURIComponent(state.range)}`;
      const timeline = await fetch(url).then((r) => r.json());
      renderTimeline(timeline.buckets);
    } catch (_e) {
      /* ignore transient fetch error */
    }
  }

  function renderHeatmap(cells) {
    const el = document.getElementById("heatmap-grid");
    const list = Array.isArray(cells) ? cells : [];
    const activeDate = state.selectedDate || (state.range === "today" ? todayIso() : null);
    el.innerHTML = list.map((c) => `
      <button type="button" class="hm-cell ${c.level ? "hm-" + c.level : ""} ${activeDate === c.date ? "selected" : ""}" data-date="${esc(c.date)}" title="${esc(c.date)}: ${fmtTok(c.tokens)} tokens (${fmtMoney(c.cost_usd)}) — click to view" aria-label="${esc(c.date)}: ${fmtTok(c.tokens)} tokens"></button>
    `).join("");
    el.querySelectorAll(".hm-cell").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectTimelineDate(btn.dataset.date);
      });
    });
    const peak = list.reduce((m, c) => (Number(c.tokens || 0) > m ? Number(c.tokens || 0) : m), 0);
    document.getElementById("hm-peak").textContent = peak > 0 ? `Peak ${fmtTok(peak)}` : "";
  }

  function renderConnectors(conn) {
    const watchers = Array.isArray(conn.watchers) ? conn.watchers : [];
    const detected = watchers.filter((w) => w.detected);
    const wBox = document.getElementById("watchers-list");
    const sorted = [...detected, ...watchers.filter((w) => !w.detected)];
    wBox.innerHTML = sorted.map((w) => {
      const pHint = w.paths && w.paths.length ? w.paths[0].replace(/^\/home\/[^/]+/, "~") : "Not found";
      return `
        <div class="watcher-row">
          <span class="watcher-name">${logoForName(w.name, 15)}<span>${esc(w.name)}</span></span>
          <span class="watcher-path">${esc(pHint)}</span>
        </div>
      `;
    }).join("");

    const quickBox = document.getElementById("installed-watcher-summary");
    if (detected.length > 0) {
      quickBox.innerHTML = detected.slice(0, 6).map((w) => {
        const pHint = w.paths && w.paths.length ? w.paths[0].replace(/^\/home\/[^/]+/, "~") : "";
        return `
          <div class="watcher-row">
            <span class="watcher-name">${logoForName(w.name, 15)}<span>${esc(w.name)}</span></span>
            <span class="watcher-path">${esc(pHint)}</span>
          </div>
        `;
      }).join("");
    } else {
      quickBox.innerHTML = `<span class="subtle">No local agent directories detected yet.</span>`;
    }

    document.getElementById("otlp-snippet").textContent = conn.otlp.env_export;
    document.getElementById("plugins-snippet").textContent = `${conn.plugins_dir}/*.py  |  *.json`;

    const pBtn = document.getElementById("btn-proxy-toggle");
    const pBox = document.getElementById("proxy-box");
    const on = Boolean(conn.proxy && conn.proxy.enabled);
    pBtn.textContent = on ? `Proxy: ON (:${conn.proxy.port})` : "Proxy: OFF";
    pBtn.dataset.proxyOn = on ? "1" : "0";
    pBox.classList.toggle("hidden", !on);
    if (on) {
      pBox.open = true;
      document.getElementById("proxy-snippet").textContent = (conn.proxy.env_exports || []).join("\n");
    }
  }

  /* --- Interactive Cost Calculator --- */
  function syncQuickModelActive(model) {
    document.querySelectorAll("#calc-quick-models .calc-model-opt").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.model === model);
    });
  }

  function renderQuickModels() {
    const box = document.getElementById("calc-quick-models");
    if (!state.pricing) return;
    const preferred = ["claude-sonnet-4-6", "gemini-2.5-pro", "gpt-5.2-codex", "gpt-5-codex", "gemini-2.5-flash"];
    const picked = [];
    for (const k of preferred) {
      if (state.pricing[k] && picked.length < 4) picked.push(k);
    }
    if (picked.length < 4) {
      for (const k of Object.keys(state.pricing)) {
        if (!picked.includes(k) && picked.length < 4) picked.push(k);
      }
    }
    const current = document.getElementById("calc-model").value;
    box.innerHTML = picked.map((m) => {
      const r = state.pricing[m];
      return `
        <button type="button" class="calc-model-opt ${m === current ? "active" : ""}" data-model="${esc(m)}">
          <span class="cell-agent">${logoForName(m, 15)}<span>${esc(m)}</span></span>
          <span class="subtle num">${fmtMoney(r.input, r.input % 1 === 0 ? 0 : 2)} / ${fmtMoney(r.output, r.output % 1 === 0 ? 0 : 2)}</span>
        </button>
      `;
    }).join("");
    box.querySelectorAll(".calc-model-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById("calc-model").value = btn.dataset.model;
        syncQuickModelActive(btn.dataset.model);
        recalcEstimate();
      });
    });
  }

  function recalcEstimate() {
    if (!state.pricing) return;
    const model = document.getElementById("calc-model").value;
    syncQuickModelActive(model);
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
    document.getElementById("calc-monthly").textContent = fmtMoney(monthly);
    document.getElementById("calc-savings").textContent = fmtMoney(savedMo);
    document.getElementById("calc-cache-pct").textContent = `${cachePct}% cached`;
    document.getElementById("calc-rates").textContent =
      `Rates / 1M: ${fmtMoney(rates.input)} in, ${fmtMoney(rates.output)} out, ${fmtMoney(rates.cache_read)} cache read, ${fmtMoney(rates.cache_write)} cache write`;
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
      if (state.pricing["claude-sonnet-4-6"]) sel.value = "claude-sonnet-4-6";
      else if (state.pricing["gemini-2.5-pro"]) sel.value = "gemini-2.5-pro";
    }
    renderQuickModels();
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
      const timelineUrl = state.selectedDate
        ? `/api/timeline?date=${encodeURIComponent(state.selectedDate)}`
        : `/api/timeline?range=${encodeURIComponent(state.range)}`;
      const [health, cfg, summary, timeline, heatmap, conn] = await Promise.all([
        fetch("/api/health").then((r) => { if (!r.ok) throw new Error("health"); return r.json(); }),
        fetch("/api/config").then((r) => r.json()),
        fetch(`/api/summary?range=${encodeURIComponent(state.range)}`).then((r) => r.json()),
        fetch(timelineUrl).then((r) => r.json()),
        fetch("/api/heatmap?days=84").then((r) => r.json()),
        fetch("/api/connectors").then((r) => r.json()),
      ]);
      banner.classList.add("hidden");
      state.failCount = 0;
      state.config = cfg;
      applyThemeFromConfig(cfg);
      state.installedCount = Number(health.watchers_detected || 0);
      renderSummary(summary);
      renderTimeline(timeline.buckets);
      renderHeatmap(heatmap.cells);
      syncDayNavUI();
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
        ? `Dollar budget disabled (Subscription only, ${fmtMoney(subTotal)}/mo selected).`
        : "Dollar budget disabled (Subscription only).";
    } else if (!budgetActive) {
      previewEl.textContent = "Dollar budget disabled.";
    } else if (autoActive) {
      const dVal = subTotal / 30;
      previewEl.textContent = `Effective budget: ${fmtMoney(dVal)}/day, ${fmtMoney(subTotal)}/mo`;
    } else {
      previewEl.textContent = `Effective budget: ${fmtMoney(Number(dailyEl.value || 5))}/day, ${fmtMoney(Number(monthlyEl.value || 100))}/mo`;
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
          <label class="toggle-row">
            <span class="toggle-left">${logoForName(info.label, 15)}<span>${esc(info.label)}</span></span>
            <span class="toggle-right">
              <span class="subtle num">$${Number(info.monthly_usd).toFixed(info.monthly_usd % 1 === 0 ? 0 : 2)}/mo</span>
              <input type="checkbox" class="tg-switch" value="${esc(id)}" ${selectedPlans.has(id) ? "checked" : ""} />
            </span>
          </label>
        `).join("")
      : `<span class="subtle">Start tokengoblind to load subscription presets.</span>`;
    plansBox.querySelectorAll("input[type=checkbox]").forEach((cb) => cb.addEventListener("change", updateBudgetPreview));

    document.getElementById("cfg-theme").value = ui.theme || "auto";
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
      state.selectedDate = null;
      document.querySelectorAll("#range-seg button").forEach((x) => {
        const active = x === b;
        x.classList.toggle("active", active);
        x.setAttribute("aria-pressed", String(active));
      });
      refreshAll();
    });
  });

  document.getElementById("btn-day-prev").addEventListener("click", () => {
    const base = state.selectedDate || todayIso();
    selectTimelineDate(shiftIsoDate(base, -1));
  });
  document.getElementById("btn-day-next").addEventListener("click", () => {
    if (!state.selectedDate) return;
    const next = shiftIsoDate(state.selectedDate, 1);
    const today = todayIso();
    selectTimelineDate(next >= today ? null : next);
  });
  document.getElementById("btn-day-today").addEventListener("click", () => {
    selectTimelineDate(null);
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
    const currentlyOn = document.getElementById("btn-proxy-toggle").dataset.proxyOn === "1";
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

  const sliderPairs = [
    ["calc-in", "calc-in-range"],
    ["calc-out", "calc-out-range"],
    ["calc-cr", "calc-cr-range"],
    ["calc-calls", "calc-calls-range"],
  ];
  for (const [numId, rngId] of sliderPairs) {
    const numEl = document.getElementById(numId);
    const rngEl = document.getElementById(rngId);
    rngEl.addEventListener("input", () => {
      numEl.value = rngEl.value;
      recalcEstimate();
    });
    numEl.addEventListener("input", () => {
      rngEl.value = Math.min(Number(rngEl.max), Math.max(Number(rngEl.min), Number(numEl.value || 0)));
      recalcEstimate();
    });
  }
  ["calc-model", "calc-cw", "calc-think"].forEach((id) => {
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
        theme: document.getElementById("cfg-theme").value,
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
