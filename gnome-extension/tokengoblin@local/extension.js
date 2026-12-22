/**
 * TokenGoblin GNOME Shell Extension (GNOME 45–51 ESM)
 *
 * Native Adwaita / Quick Settings design:
 * - Mounted in PopupMenuSection (zero non-reactive PopupBaseMenuItem dimming)
 * - Compatible with Blur My Shell, Open Bar, Dash to Panel, Tiling Shell
 * - Shows live Antigravity (Gemini + Claude/GPT via `agy`) & Codex limits first
 * - Boxed-list layout, GNOME Blue (#3584e4) accent, symbolic icons, full keyboard focus
 * - Async Soup 3.0 polling (never blocks GNOME Shell compositor)
 */

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Soup from 'gi://Soup';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

/** Cross-version vertical BoxLayout helper (GNOME 51 removed St.BoxLayout:vertical). */
function createVBox(props = {}) {
    if (Clutter.Orientation && Clutter.Orientation.VERTICAL !== undefined) {
        return new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            ...props,
        });
    }
    return new St.BoxLayout({
        vertical: true,
        ...props,
    });
}

function fmtTokens(n) {
    const val = Number(n || 0);
    if (val >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
    if (val >= 1e3) return `${(val / 1e3).toFixed(1)}K`;
    return `${Math.round(val)}`;
}

function fmtMoney(usd, cur) {
    const sym = (cur && cur.symbol) || '$';
    const rate = Number((cur && cur.rate) || 1.0);
    const v = Number(usd || 0) * rate;
    return `${sym}${v >= 1000 ? v.toFixed(0) : v.toFixed(2)}`;
}

function fmtDuration(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    if (s <= 0) return 'now';
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    return `${Math.max(1, m)}m`;
}

function normalizeStyle(val) {
    const map = {
        'adwaita': 'adwaita',
        'adwaita-glass': 'adwaita',
        'frosted': 'frosted',
        'goblin-neon': 'frosted',
        'slate': 'slate',
        'nordic-slate': 'slate',
        'mono': 'mono',
        'minimal-mono': 'mono',
    };
    return map[val] || 'adwaita';
}

function normalizeAccent(val) {
    const map = {
        blue: 'blue',
        teal: 'teal',
        cyan: 'teal',
        green: 'green',
        goblin: 'green',
        yellow: 'yellow',
        amber: 'yellow',
        orange: 'orange',
        coral: 'orange',
        red: 'red',
        pink: 'pink',
        purple: 'purple',
        orchid: 'purple',
        slate: 'slate',
    };
    return map[val] || 'blue';
}

function normalizeLayout(val) {
    if (val === 'compact') return 'compact';
    if (val === 'detailed' || val === 'cockpit') return 'detailed';
    return 'standard';
}

const TokenGoblinIndicator = GObject.registerClass(
class TokenGoblinIndicator extends PanelMenu.Button {
    _init(extension, settings) {
        super._init(0.5, 'TokenGoblin', false);
        this._ext = extension;
        this._settings = settings;
        this._range = settings.get_string('default-range') || 'today';
        this._lastData = null;
        this._online = false;
        this._loading = true;
        this._refreshing = false;

        // --- Panel Button (Blur My Shell safe: transparent outer PanelMenu.Button) ---
        this._pillBox = new St.BoxLayout({
            style_class: 'tg-panel-box',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._dot = new St.Widget({
            style_class: 'tg-status-dot tg-status-idle',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._icon = new St.Icon({
            style_class: 'system-status-icon',
            icon_size: 16,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._label = new St.Label({
            text: 'TokenGoblin',
            style_class: 'tg-panel-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._limitsPillBox = new St.BoxLayout({
            style_class: 'tg-panel-limits-box',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._lim5hIcon = new St.Icon({
            gicon: this._resolveIcon('5h'),
            style_class: 'system-status-icon tg-panel-lim-icon',
            icon_size: 13,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._lim5hLabel = new St.Label({
            text: '—',
            style_class: 'tg-panel-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._limSep = new St.Label({
            text: '·',
            style_class: 'tg-panel-sep',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._limWkIcon = new St.Icon({
            gicon: this._resolveIcon('weekly'),
            style_class: 'system-status-icon tg-panel-lim-icon',
            icon_size: 13,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._limWkLabel = new St.Label({
            text: '—',
            style_class: 'tg-panel-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._limitsPillBox.add_child(this._lim5hIcon);
        this._limitsPillBox.add_child(this._lim5hLabel);
        this._limitsPillBox.add_child(this._limSep);
        this._limitsPillBox.add_child(this._limWkIcon);
        this._limitsPillBox.add_child(this._limWkLabel);

        this._pillBox.add_child(this._dot);
        this._pillBox.add_child(this._icon);
        this._pillBox.add_child(this._label);
        this._pillBox.add_child(this._limitsPillBox);
        this.add_child(this._pillBox);

        // --- Dropdown Popover (PopupMenuSection avoids GNOME's insensitive dimming) ---
        this._section = new PopupMenu.PopupMenuSection();
        this._popoverRoot = createVBox({
            style_class: 'tg-popover',
            x_expand: true,
        });
        this._section.actor.add_child(this._popoverRoot);
        this.menu.addMenuItem(this._section);

        this._applyVisualSettings();
        this._renderPopover();
    }

    _resolveIcon(name) {
        const iconMap = {
            goblin: 'tokengoblin-symbolic.svg',
            bolt: 'tokengoblin-bolt-symbolic.svg',
            coin: 'tokengoblin-coin-symbolic.svg',
            '5h': 'tokengoblin-5h-symbolic.svg',
            weekly: 'tokengoblin-weekly-symbolic.svg',
        };
        const file = iconMap[name];
        if (!file) return null;
        return Gio.icon_new_for_string(`${this._ext.path}/icons/${file}`);
    }

    _applyVisualSettings() {
        const pillStyle = this._settings.get_string('panel-pill-style') || 'native';
        this._pillBox.style_class = `tg-panel-box tg-panel-pill-${pillStyle}`;

        const iconChoice = this._settings.get_string('panel-icon') || 'goblin';
        if (iconChoice === 'none') {
            this._icon.visible = false;
        } else {
            this._icon.gicon = this._resolveIcon(iconChoice);
            this._icon.visible = true;
        }

        this._dot.visible = this._settings.get_boolean('show-status-dot');

        const uiStyle = normalizeStyle(this._settings.get_string('ui-style'));
        const surface = this._settings.get_string('surface-mode') || 'solid';
        const contrast = this._settings.get_string('text-contrast') || 'dark-crisp';
        const fontScale = this._settings.get_string('font-scale') || 'normal';
        const accent = normalizeAccent(this._settings.get_string('accent-color'));
        const compact = this._settings.get_boolean('compact-density');
        const width = Math.max(320, Math.min(540, this._settings.get_int('popover-width') || 360));

        this._popoverRoot.style_class = [
            'tg-popover',
            compact ? 'tg-popover-compact' : '',
            `tg-style-${uiStyle}`,
            `tg-surface-${surface}`,
            `tg-contrast-${contrast}`,
            `tg-font-${fontScale}`,
            `tg-accent-${accent}`,
        ].filter(Boolean).join(' ');
        this._popoverRoot.style = `width: ${width}px;`;
    }

    updateData(data, online) {
        this._loading = false;
        this._online = online;
        if (online && data) {
            this._lastData = data;
        }
        this._updatePanelPill();
        this._renderPopover();
    }

    _highestLimitPct(d) {
        if (d.pressure_pct !== undefined) {
            return Number(d.pressure_pct || 0);
        }
        const limitsOn = d.limits_enabled !== false;
        const budgetOn = d.budgets ? d.budgets.enabled !== false : true;
        const vals = [];
        if (limitsOn) {
            const buckets = (d.limits && Array.isArray(d.limits.buckets)) ? d.limits.buckets : [];
            if (buckets.length > 0) vals.push(Math.max(...buckets.map(b => Number(b.used_pct || 0))));
            const quotas = Array.isArray(d.quotas) ? d.quotas : [];
            if (quotas.length > 0) vals.push(Math.max(...quotas.map(q => Number(q.pct || 0))));
        }
        if (budgetOn && d.budgets) {
            vals.push(Number(d.budgets.daily_pct || 0));
        }
        return vals.length ? Math.max(...vals) : 0;
    }

    _summarizeWindowBuckets(d) {
        const buckets = (d.limits && Array.isArray(d.limits.buckets)) ? d.limits.buckets : [];
        let worst5h = null;
        let worstWk = null;
        for (const b of buckets) {
            const hay = `${b.window || ''} ${b.window_label || ''} ${b.label || ''} ${b.id || ''}`.toLowerCase().replace(/[_:-]+/g, ' ');
            const used = Number(b.used_pct || 0);
            const is5h = /\b5\s*h(ou)?r?s?\b|\bfive\s+hour\b|\b300m\b/.test(hay);
            const isWk = /\bweek(ly)?\b|\b7\s*d(ays?)?\b|\b1\s*w\b|\b168h\b|\bwk\b/.test(hay);
            if (is5h) {
                if (!worst5h || used > Number(worst5h.used_pct || 0)) worst5h = b;
            } else if (isWk) {
                if (!worstWk || used > Number(worstWk.used_pct || 0)) worstWk = b;
            }
        }
        return {b5h: worst5h, bWk: worstWk};
    }

    setRefreshing(flag) {
        this._refreshing = Boolean(flag);
        this._renderPopover();
    }

    _updatePanelPill() {
        const fmt = this._settings.get_string('pill-format') || 'compact';
        if (this._loading) {
            this._dot.style_class = 'tg-status-dot tg-status-idle';
            this._limitsPillBox.visible = false;
            this._label.visible = fmt !== 'icon';
            this._label.text = '…';
            return;
        }
        if (!this._online || !this._lastData) {
            this._dot.style_class = 'tg-status-dot tg-status-crit';
            this._limitsPillBox.visible = false;
            this._label.visible = fmt !== 'icon';
            this._label.text = 'Offline';
            return;
        }

        const d = this._lastData;
        const lvl = d.status_level || 'normal';
        this._dot.style_class =
            lvl === 'critical' ? 'tg-status-dot tg-status-crit'
            : lvl === 'warning' ? 'tg-status-dot tg-status-warn'
            : 'tg-status-dot tg-status-ok';

        if (fmt === 'icon') {
            this._label.visible = false;
            this._limitsPillBox.visible = false;
            return;
        }

        if (fmt === 'limits') {
            const {b5h, bWk} = this._summarizeWindowBuckets(d);
            if (b5h || bWk) {
                this._label.hide();
                this._limitsPillBox.show();
                const show5h = Boolean(b5h);
                const showWk = Boolean(bWk);
                this._lim5hIcon.visible = show5h;
                this._lim5hLabel.visible = show5h;
                this._limSep.visible = show5h && showWk;
                this._limWkIcon.visible = showWk;
                this._limWkLabel.visible = showWk;
                if (show5h) {
                    const rem5 = b5h.remaining_pct !== undefined ? b5h.remaining_pct : Math.max(0, 100 - Number(b5h.used_pct || 0));
                    this._lim5hLabel.text = `${Math.round(Number(rem5))}%`;
                }
                if (showWk) {
                    const remW = bWk.remaining_pct !== undefined ? bWk.remaining_pct : Math.max(0, 100 - Number(bWk.used_pct || 0));
                    this._limWkLabel.text = `${Math.round(Number(remW))}%`;
                }
                this._pillBox.queue_relayout();
                return;
            }
            this._limitsPillBox.hide();
            this._label.show();
            this._label.text = '—';
            this._pillBox.queue_relayout();
            return;
        }

        this._limitsPillBox.hide();
        this._label.show();

        const tot = d.totals || {};
        const cur = d.currency || {symbol: '$', rate: 1};
        const tokensStr = fmtTokens(tot.total_tokens);
        const costStr = fmtMoney(tot.cost_usd, cur);
        const mode = d.billing_mode || 'hybrid';
        const hiLim = d.highest_limit || null;

        if (fmt === 'tokens') {
            this._label.text = tokensStr;
        } else if (fmt === 'cost') {
            this._label.text = costStr;
        } else if (fmt === 'burn') {
            const tpm = (d.burn_rate && d.burn_rate.tokens_per_min) || 0;
            this._label.text = `${fmtTokens(tpm)}/m`;
        } else if (fmt === 'quota') {
            if (hiLim && mode !== 'api') {
                this._label.text = `${Math.round(hiLim.remaining_pct)}% left`;
            } else {
                this._label.text = `${Math.round(this._highestLimitPct(d))}%`;
            }
        } else if (fmt === 'agent') {
            const top = (d.by_agent && d.by_agent[0]) ? d.by_agent[0].name : 'idle';
            this._label.text = `${top}  ${tokensStr}`;
        } else {
            // compact: adapt cleanly for subscription-only, API-only, and hybrid limit warnings
            if (mode === 'subscription' && hiLim) {
                this._label.text = `${tokensStr}  ${Math.round(hiLim.remaining_pct)}% left`;
            } else if (mode === 'hybrid' && lvl !== 'normal' && d.pressure_source === 'limit' && hiLim) {
                this._label.text = `${tokensStr}  ${Math.round(hiLim.remaining_pct)}% left`;
            } else {
                this._label.text = `${tokensStr}  ${costStr}`;
            }
        }
    }

    _addProgressRow(parent, title, rightText, subText, usedPct, warnPct = 80, critPct = 100, barWidth = 280, opts = {}) {
        const row = createVBox({style_class: 'tg-list-row tg-gap-xs'});
        const top = new St.BoxLayout({x_expand: true, style_class: 'tg-row-head'});
        top.add_child(new St.Label({
            text: title,
            style_class: 'tg-row-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        top.add_child(new St.Label({
            text: rightText,
            style_class: 'tg-row-value tg-num',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        row.add_child(top);

        const track = new St.Bin({
            style_class: 'tg-level-track',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
        });
        const clamped = Math.max(0, Math.min(100, Number(usedPct || 0)));
        const baseFill = opts.barClass || 'tg-level-fill';
        const fillCls =
            clamped >= critPct ? 'tg-level-fill tg-level-crit'
            : clamped >= warnPct ? 'tg-level-fill tg-level-warn'
            : baseFill;
        const fillW = clamped > 0 ? Math.max(4, Math.round((clamped / 100) * barWidth)) : 0;
        track.set_child(new St.Widget({style_class: fillCls, style: `width: ${fillW}px;`}));
        row.add_child(track);

        if (subText) {
            const subCls = clamped >= critPct
                ? 'tg-row-sub tg-sub-crit'
                : clamped >= warnPct
                    ? 'tg-row-sub tg-sub-warn'
                    : 'tg-row-sub';
            row.add_child(new St.Label({text: subText, style_class: subCls}));
        }
        parent.add_child(row);
    }

    _providerDisplayName(key) {
        if (key === 'antigravity') return 'Antigravity';
        if (key === 'codex') return 'Codex';
        return key;
    }

    _agentBadge(name) {
        const low = String(name || '').toLowerCase();
        if (low.includes('antigravity') || low.includes('vscode') || low.includes('cline') || low.includes('roo') || low.includes('cursor')) {
            return 'IDE';
        }
        if (low.includes('cli') || low.includes('claude') || low.includes('codex') || low.includes('aider') || low.includes('opencode') || low.includes('goose')) {
            return 'CLI';
        }
        return '';
    }

    _addLegendItem(parent, dotClass, text) {
        const item = new St.BoxLayout({style_class: 'tg-legend-item', y_align: Clutter.ActorAlign.CENTER});
        item.add_child(new St.Widget({style_class: `tg-legend-dot ${dotClass}`, y_align: Clutter.ActorAlign.CENTER}));
        item.add_child(new St.Label({text, style_class: 'tg-legend-label tg-num', y_align: Clutter.ActorAlign.CENTER}));
        parent.add_child(item);
    }

    _renderPopover() {
        this._popoverRoot.destroy_all_children();
        const layout = normalizeLayout(this._settings.get_string('card-layout'));
        const widthPx = Math.max(260, (this._settings.get_int('popover-width') || 380) - 52);

        // 1. Header Bar
        const header = new St.BoxLayout({style_class: 'tg-header', x_expand: true});
        const titleBox = new St.BoxLayout({
            style_class: 'tg-title-box',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        titleBox.add_child(new St.Icon({
            gicon: this._resolveIcon('goblin'),
            icon_size: 20,
            style_class: 'system-status-icon',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        titleBox.add_child(new St.Label({
            text: 'TokenGoblin',
            style_class: 'tg-title',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        if (!this._loading) {
            const stateLbl = this._refreshing ? 'Refreshing…' : (this._online ? 'Live' : 'Offline');
            const stateCls = this._online ? 'tg-live-pill' : 'tg-live-pill tg-live-pill-off';
            titleBox.add_child(new St.Label({
                text: stateLbl,
                style_class: stateCls,
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }
        header.add_child(titleBox);

        const rangeBox = new St.BoxLayout({style_class: 'tg-linked', y_align: Clutter.ActorAlign.CENTER});
        for (const [key, lbl] of [['today', 'Today'], ['5h', '5h'], ['7d', '7d']]) {
            const active = this._range === key;
            const btn = new St.Button({
                label: lbl,
                style_class: active ? 'tg-seg-btn tg-seg-btn-active' : 'tg-seg-btn',
                can_focus: true,
                accessible_name: `Show ${lbl} usage`,
            });
            btn.connect('clicked', () => {
                this._range = key;
                this._ext.triggerPoll(key);
            });
            rangeBox.add_child(btn);
        }
        header.add_child(rangeBox);

        const scanBtn = new St.Button({
            style_class: 'tg-icon-btn',
            can_focus: true,
            accessible_name: 'Refresh usage and live limits',
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: 'view-refresh-symbolic', icon_size: 14}),
        });
        scanBtn.connect('clicked', () => this._ext.triggerRescan(this._range));
        header.add_child(scanBtn);
        this._popoverRoot.add_child(header);

        // 2. Loading state
        if (this._loading) {
            const loadBox = createVBox({style_class: 'tg-group tg-gap-sm'});
            loadBox.add_child(new St.Label({text: 'Connecting to tokengoblind…', style_class: 'tg-row-title'}));
            loadBox.add_child(new St.Label({text: 'Reading local usage and quota status.', style_class: 'tg-row-sub'}));
            this._popoverRoot.add_child(loadBox);
            this._addFooter();
            return;
        }

        // 3. Offline recovery state
        if (!this._online || !this._lastData) {
            const offBox = createVBox({style_class: 'tg-group tg-gap-md'});
            const inner = createVBox({style_class: 'tg-list-row tg-gap-xs'});
            inner.add_child(new St.Label({
                text: 'Daemon offline',
                style_class: 'tg-row-title',
            }));
            inner.add_child(new St.Label({
                text: `No response from 127.0.0.1:${this._settings.get_int('daemon-port')}. Start the user service to resume tracking.`,
                style_class: 'tg-row-sub',
            }));
            const startBtn = new St.Button({
                label: 'Start Daemon',
                style_class: 'tg-btn-primary',
                can_focus: true,
                x_expand: true,
            });
            startBtn.connect('clicked', () => {
                try {
                    GLib.spawn_command_line_async('systemctl --user start tokengoblin.service');
                } catch (_e) { /* ignore */ }
                this._ext.triggerPoll(this._range);
            });
            inner.add_child(startBtn);
            offBox.add_child(inner);
            this._popoverRoot.add_child(offBox);
            this._addFooter();
            return;
        }

        const d = this._lastData;
        const tot = d.totals || {};
        const cur = d.currency || {symbol: '$', rate: 1};
        const warnPct = (d.budgets && d.budgets.warn_pct) || 80;
        const critPct = (d.budgets && d.budgets.critical_pct) || 100;

        // 4. Installed Agent Limits & Optional Budget (respects mode: hybrid | subscription | api)
        const showQuotas = this._settings.get_boolean('show-quotas') && d.limits_enabled !== false;
        const showBudget = this._settings.get_boolean('show-budget') && d.budgets && d.budgets.enabled !== false;
        if (showQuotas || showBudget) {
            const providers = (d.limits && d.limits.providers) || {};
            const installedKeys = (d.limits && Array.isArray(d.limits.installed_providers))
                ? d.limits.installed_providers
                : Object.keys(providers).filter(k => providers[k] && providers[k].status !== 'not_installed');

            const limHead = new St.BoxLayout({x_expand: true, style_class: 'tg-section-head'});
            limHead.add_child(new St.Label({
                text: showQuotas ? 'Installed Agent Limits' : 'API Budget',
                style_class: 'tg-heading',
                x_expand: true,
            }));
            if (showQuotas && installedKeys.length > 0) {
                const provSummary = installedKeys.map(k => this._providerDisplayName(k)).join(' · ');
                const modeSuffix = d.billing_mode === 'subscription' ? 'Sub only' : 'Live';
                limHead.add_child(new St.Label({
                    text: `${provSummary} · ${modeSuffix}`,
                    style_class: 'tg-heading-meta',
                }));
            }
            this._popoverRoot.add_child(limHead);

            const limGroup = createVBox({style_class: 'tg-group'});
            let addedAny = false;
            if (showQuotas) {
                const liveBuckets = (d.limits && Array.isArray(d.limits.buckets)) ? d.limits.buckets : [];
                const maxBuckets = layout === 'compact' ? 2 : (layout === 'detailed' ? 8 : 6);
                for (const b of liveBuckets.slice(0, maxBuckets)) {
                    const used = Number(b.used_pct || 0);
                    const rem = Number(b.remaining_pct !== undefined ? b.remaining_pct : Math.max(0, 100 - used));
                    const resetPart = b.inactive
                        ? 'window idle'
                        : b.expired
                            ? 'resetting'
                            : b.resets_in_sec > 0
                                ? `resets in ${fmtDuration(b.resets_in_sec)}`
                                : '';
                    const pacePart = b.pace ? String(b.pace) : '';
                    const sub = [`${Math.round(used)}% used`, resetPart, pacePart].filter(Boolean).join(' · ');
                    this._addProgressRow(
                        limGroup,
                        b.label,
                        `${Math.round(rem)}% left`,
                        sub,
                        used,
                        warnPct,
                        critPct,
                        widthPx
                    );
                    addedAny = true;
                }

                // Show status ONLY for providers that are actually installed on this system
                for (const provKey of installedKeys) {
                    const prov = providers[provKey];
                    if (!prov || prov.status === 'ok' || prov.status === 'disabled' || prov.status === 'not_installed') continue;
                    const row = createVBox({style_class: 'tg-list-row tg-gap-xs'});
                    const top = new St.BoxLayout({x_expand: true, style_class: 'tg-row-head'});
                    top.add_child(new St.Label({
                        text: this._providerDisplayName(provKey),
                        style_class: 'tg-row-title',
                        x_expand: true,
                    }));
                    top.add_child(new St.Label({
                        text: prov.status === 'loading' ? 'Checking…' : 'Unavailable',
                        style_class: 'tg-row-sub',
                    }));
                    row.add_child(top);
                    if (prov.error) {
                        row.add_child(new St.Label({text: prov.error, style_class: 'tg-row-sub'}));
                    }
                    limGroup.add_child(row);
                    addedAny = true;
                }

                // Optional user-configured custom rolling caps (legacy defaults already stripped)
                if (Array.isArray(d.quotas)) {
                    for (const q of d.quotas.slice(0, 3)) {
                        this._addProgressRow(
                            limGroup,
                            `${q.label} (custom)`,
                            `${Math.round(q.pct)}%`,
                            `${fmtTokens(q.used_tokens)} / ${fmtTokens(q.token_limit)} tokens · resets in ${fmtDuration(q.resets_in_sec)}`,
                            q.pct,
                            warnPct,
                            critPct,
                            widthPx
                        );
                        addedAny = true;
                    }
                }
            }

            if (showBudget && d.budgets && d.budgets.enabled !== false) {
                const b = d.budgets;
                const subLabels = (d.subscription && Array.isArray(d.subscription.labels)) ? d.subscription.labels : [];
                const monthlyNote = b.monthly_usd !== undefined
                    ? ` · Mo ${fmtMoney(b.monthly_spent_usd, cur)} / ${fmtMoney(b.monthly_usd, cur)}`
                    : '';
                const planPrefix = (b.source === 'subscription' && subLabels.length > 0)
                    ? `${subLabels.join(', ')}`
                    : `${Math.round(b.daily_pct)}% of daily API-equiv cap`;
                this._addProgressRow(
                    limGroup,
                    b.source === 'subscription' ? 'Daily Budget (Plan)' : 'Daily Budget',
                    `${fmtMoney(b.daily_spent_usd, cur)} / ${fmtMoney(b.daily_usd, cur)}`,
                    `${planPrefix}${monthlyNote}`,
                    b.daily_pct,
                    warnPct,
                    critPct,
                    widthPx,
                    {barClass: 'tg-level-fill tg-level-ok'}
                );
                addedAny = true;
            }

            if (addedAny) {
                this._popoverRoot.add_child(limGroup);
            }
        }

        // 5. Usage Summary
        const rangeName = this._range === 'today' ? 'Today' : (this._range === '5h' ? 'Last 5 Hours' : 'Last 7 Days');
        this._popoverRoot.add_child(new St.Label({text: `Usage ${rangeName}`, style_class: 'tg-heading'}));
        const usageGroup = createVBox({style_class: 'tg-group'});

        const totalRow = createVBox({style_class: 'tg-list-row tg-gap-xs'});
        const topLine = new St.BoxLayout({x_expand: true, style_class: 'tg-row-head'});
        topLine.add_child(new St.Label({
            text: fmtTokens(tot.total_tokens),
            style_class: 'tg-hero-val tg-num',
            x_expand: true,
        }));
        topLine.add_child(new St.Label({
            text: fmtMoney(tot.cost_usd, cur),
            style_class: 'tg-hero-cost tg-num',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        totalRow.add_child(topLine);

        const detailParts = [
            `Cache hit ${tot.cache_hit_pct || 0}%`,
            `saved ${fmtMoney(tot.cache_saved_usd, cur)}`,
        ];
        if (this._settings.get_boolean('show-burn-rate')) {
            const tpm = (d.burn_rate && d.burn_rate.tokens_per_min) || 0;
            if (tpm > 0) detailParts.push(`${fmtTokens(tpm)} tok/min`);
        }
        totalRow.add_child(new St.Label({
            text: detailParts.join(' · '),
            style_class: 'tg-row-sub tg-num',
        }));

        if (this._settings.get_boolean('show-token-bar') && layout !== 'compact') {
            const totalTok = Math.max(1, Number(tot.total_tokens || 0));
            const bar = new St.BoxLayout({style_class: 'tg-split-track', x_expand: true});
            const segs = [
                [tot.input_tokens || 0, 'tg-seg-in'],
                [tot.output_tokens || 0, 'tg-seg-out'],
                [tot.cache_read_tokens || 0, 'tg-seg-cr'],
                [tot.cache_write_tokens || 0, 'tg-seg-cw'],
                [tot.reasoning_tokens || 0, 'tg-seg-think'],
            ];
            for (const [val, cls] of segs) {
                if (val <= 0) continue;
                const segW = Math.max(4, Math.round((val / totalTok) * widthPx));
                bar.add_child(new St.Widget({style_class: cls, style: `width: ${segW}px; height: 6px;`}));
            }
            totalRow.add_child(bar);

            const legend = new St.BoxLayout({style_class: 'tg-legend-row', x_expand: true});
            this._addLegendItem(legend, 'tg-seg-in', `In ${fmtTokens(tot.input_tokens)}`);
            this._addLegendItem(legend, 'tg-seg-out', `Out ${fmtTokens(tot.output_tokens)}`);
            this._addLegendItem(legend, 'tg-seg-cr', `Cache ${fmtTokens(tot.cache_read_tokens || 0)}`);
            if ((tot.cache_write_tokens || 0) > 0) {
                this._addLegendItem(legend, 'tg-seg-cw', `Write ${fmtTokens(tot.cache_write_tokens)}`);
            }
            if ((tot.reasoning_tokens || 0) > 0 || layout === 'detailed') {
                this._addLegendItem(legend, 'tg-seg-think', `Think ${fmtTokens(tot.reasoning_tokens || 0)}`);
            }
            totalRow.add_child(legend);
        }
        usageGroup.add_child(totalRow);
        this._popoverRoot.add_child(usageGroup);

        // 6. Active Agents (flat boxed list)
        if (this._settings.get_boolean('show-agents')) {
            const agentsAll = d.by_agent || [];
            this._popoverRoot.add_child(new St.Label({text: 'Active Agents', style_class: 'tg-heading'}));
            const agGroup = createVBox({style_class: 'tg-group'});
            const maxA = Math.max(1, this._settings.get_int('max-agents') || 5);
            const agents = agentsAll.slice(0, maxA);
            const activeSess = Array.isArray(d.active_sessions) ? d.active_sessions : [];
            if (!agents.length) {
                const emptyRow = createVBox({style_class: 'tg-list-row'});
                emptyRow.add_child(new St.Label({
                    text: 'No usage recorded in this window.',
                    style_class: 'tg-row-sub',
                }));
                agGroup.add_child(emptyRow);
            } else {
                for (const a of agents) {
                    const outer = createVBox({style_class: 'tg-list-row tg-gap-xs'});
                    const row = new St.BoxLayout({style_class: 'tg-row-head', x_expand: true});
                    const left = new St.BoxLayout({style_class: 'tg-title-box', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
                    if (a.active) {
                        left.add_child(new St.Widget({
                            style_class: 'tg-status-dot tg-status-ok',
                            y_align: Clutter.ActorAlign.CENTER,
                            accessible_name: 'Active',
                        }));
                    }
                    left.add_child(new St.Label({
                        text: a.name,
                        style_class: 'tg-row-title',
                        y_align: Clutter.ActorAlign.CENTER,
                    }));
                    const badge = this._agentBadge(a.name);
                    if (badge) {
                        left.add_child(new St.Label({
                            text: badge,
                            style_class: 'tg-mini-badge',
                            y_align: Clutter.ActorAlign.CENTER,
                        }));
                    }
                    row.add_child(left);
                    row.add_child(new St.Label({
                        text: `${fmtTokens(a.total_tokens)}  ${fmtMoney(a.cost_usd, cur)}`,
                        style_class: 'tg-row-value tg-num',
                        y_align: Clutter.ActorAlign.CENTER,
                    }));
                    outer.add_child(row);

                    const sessForAgent = activeSess.filter(s => s.agent === a.name);
                    const subParts = [];
                    if (sessForAgent.length > 0) {
                        const models = [...new Set(sessForAgent.map(s => s.model).filter(Boolean))].slice(0, 2);
                        if (models.length) subParts.push(models.join(', '));
                        subParts.push(`${sessForAgent.length} active session${sessForAgent.length === 1 ? '' : 's'}`);
                    } else if (layout === 'detailed' || a.cache_hit_pct) {
                        subParts.push(`${a.requests || 0} calls · ${a.cache_hit_pct || 0}% cache`);
                    }
                    if (subParts.length) {
                        outer.add_child(new St.Label({
                            text: subParts.join(' · '),
                            style_class: 'tg-row-sub tg-num',
                        }));
                    }
                    agGroup.add_child(outer);
                }
            }
            this._popoverRoot.add_child(agGroup);
        }

        this._addFooter();
    }

    _addFooter() {
        const footer = new St.BoxLayout({style_class: 'tg-footer', x_expand: true});
        const openBtn = new St.Button({
            label: 'Open Dashboard',
            style_class: 'tg-btn-primary',
            can_focus: true,
            x_expand: true,
        });
        openBtn.connect('clicked', () => {
            this.menu.close();
            const port = this._settings.get_int('daemon-port') || 18432;
            try {
                Gio.AppInfo.launch_default_for_uri(`http://127.0.0.1:${port}`, null);
            } catch (_e) {
                GLib.spawn_command_line_async(`xdg-open http://127.0.0.1:${port}`);
            }
        });

        const prefsBtn = new St.Button({
            label: 'Preferences',
            style_class: 'tg-btn-secondary',
            can_focus: true,
        });
        prefsBtn.connect('clicked', () => {
            this.menu.close();
            this._ext.openPreferences();
        });

        footer.add_child(openBtn);
        footer.add_child(prefsBtn);
        this._popoverRoot.add_child(footer);
    }

    getCurrentRange() {
        return this._range;
    }
});

export default class TokenGoblinExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._httpSession = new Soup.Session({timeout: 6});
        this._cancellable = new Gio.Cancellable();
        this._timerId = null;
        this._settingSignals = [];
        this._failCount = 0;

        this._mountIndicator();

        const visualKeys = [
            'pill-format', 'panel-icon', 'show-status-dot', 'panel-pill-style',
            'ui-style', 'card-layout', 'surface-mode', 'text-contrast', 'font-scale',
            'accent-color', 'popover-width', 'compact-density',
            'show-token-bar', 'show-agents', 'max-agents', 'show-budget',
            'show-quotas', 'show-burn-rate',
        ];
        for (const key of visualKeys) {
            this._settingSignals.push(
                this._settings.connect(`changed::${key}`, () => {
                    if (this._indicator) {
                        this._indicator._applyVisualSettings();
                        this._indicator._updatePanelPill();
                        this._indicator._renderPopover();
                    }
                })
            );
        }

        for (const key of ['panel-box', 'panel-index']) {
            this._settingSignals.push(
                this._settings.connect(`changed::${key}`, () => this._remountIndicator())
            );
        }

        for (const key of ['poll-interval', 'daemon-port']) {
            this._settingSignals.push(
                this._settings.connect(`changed::${key}`, () => this._restartTimer())
            );
        }

        this._restartTimer();
        this.triggerPoll();
    }

    _mountIndicator() {
        this._indicator = new TokenGoblinIndicator(this, this._settings);
        const box = this._settings.get_string('panel-box') || 'right';
        const idx = this._settings.get_int('panel-index') || 0;
        Main.panel.addToStatusArea(this.uuid, this._indicator, idx, box);
    }

    _remountIndicator() {
        const lastData = this._indicator ? this._indicator._lastData : null;
        const online = this._indicator ? this._indicator._online : false;
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
        this._mountIndicator();
        if (lastData) {
            this._indicator.updateData(lastData, online);
        }
    }

    _restartTimer() {
        if (this._timerId) {
            GLib.Source.remove(this._timerId);
            this._timerId = null;
        }
        const secs = Math.max(1, Math.min(60, this._settings.get_int('poll-interval') || 3));
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, secs, () => {
            this.triggerPoll();
            return GLib.SOURCE_CONTINUE;
        });
    }

    triggerRescan(rangeOverride = null) {
        if (!this._httpSession) return;
        const port = this._settings.get_int('daemon-port') || 18432;
        const msg = Soup.Message.new('POST', `http://127.0.0.1:${port}/api/scan`);
        if (!msg) return;
        this._indicator?.setRefreshing(true);
        this._httpSession.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable, () => {
            this._indicator?.setRefreshing(false);
            this.triggerPoll(rangeOverride);
        });
    }

    triggerPoll(rangeOverride = null) {
        if (!this._httpSession || !this._indicator) return;
        const port = this._settings.get_int('daemon-port') || 18432;
        const rng = rangeOverride || this._indicator.getCurrentRange() || 'today';
        const url = `http://127.0.0.1:${port}/api/summary?range=${encodeURIComponent(rng)}`;
        const msg = Soup.Message.new('GET', url);
        if (!msg) return;

        this._httpSession.send_and_read_async(
            msg,
            GLib.PRIORITY_DEFAULT,
            this._cancellable,
            (session, result) => {
                try {
                    const bytes = session.send_and_read_finish(result);
                    if (msg.status_code !== 200 || !bytes) {
                        this._failCount += 1;
                        if (this._failCount >= 2 || !this._indicator?._lastData) {
                            this._indicator?.updateData(null, false);
                        }
                        return;
                    }
                    const raw = bytes.get_data();
                    const text = new TextDecoder('utf-8').decode(raw || new Uint8Array());
                    const data = JSON.parse(text);
                    this._failCount = 0;
                    this._indicator?.updateData(data, true);
                    this._handleAlerts(data.alerts || []);
                } catch (_err) {
                    this._failCount += 1;
                    if (this._indicator && (this._failCount >= 2 || !this._indicator._lastData)) {
                        this._indicator.updateData(null, false);
                    }
                }
            }
        );
    }

    _handleAlerts(alerts) {
        if (!Array.isArray(alerts) || !alerts.length) return;
        if (!this._settings.get_boolean('enable-notifications')) return;

        const ids = [];
        for (const a of alerts) {
            ids.push(a.id);
            try {
                Main.notify(a.title || 'TokenGoblin Alert', a.body || '');
            } catch (_e) { /* ignore */ }
        }

        const port = this._settings.get_int('daemon-port') || 18432;
        const msg = Soup.Message.new('POST', `http://127.0.0.1:${port}/api/alerts/ack`);
        if (msg) {
            const payload = new TextEncoder().encode(JSON.stringify({ids}));
            msg.set_request_body_from_bytes('application/json', new GLib.Bytes(payload));
            this._httpSession?.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable, () => {});
        }
    }

    disable() {
        if (this._timerId) {
            GLib.Source.remove(this._timerId);
            this._timerId = null;
        }
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        if (this._httpSession) {
            this._httpSession.abort();
            this._httpSession = null;
        }
        for (const id of this._settingSignals) {
            this._settings?.disconnect(id);
        }
        this._settingSignals = [];

        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
        this._settings = null;
    }
}
