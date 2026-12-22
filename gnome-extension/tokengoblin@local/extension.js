/**
 * TokenGoblin GNOME Shell Extension (GNOME 45–51 ESM)
 *
 * - Mounted in PopupMenuSection (zero non-reactive PopupBaseMenuItem dimming!)
 * - 100% compatible with Blur My Shell, Open Bar, Dash to Panel, Tiling Shell
 * - 4 UI Style Presets (Adwaita Glass, Goblin Neon, Nordic Slate, Minimal Mono)
 * - 3 Card Layouts (Bento, Compact, Cockpit) + High-Contrast & Font Scaling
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
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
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

        // --- Panel Button (Blur My Shell safe: transparent outer PanelMenu.Button) ---
        this._pillBox = new St.BoxLayout({
            style_class: 'tg-panel-box',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._dot = new St.Widget({
            style_class: 'tg-dot tg-dot-idle',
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

        this._pillBox.add_child(this._dot);
        this._pillBox.add_child(this._icon);
        this._pillBox.add_child(this._label);
        this.add_child(this._pillBox);

        // --- Dropdown Popover (PopupMenuSection avoids GNOME's insensitive dimming!) ---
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

        const uiStyle = this._settings.get_string('ui-style') || 'adwaita-glass';
        const surface = this._settings.get_string('surface-mode') || 'blur-native';
        const contrast = this._settings.get_string('text-contrast') || 'dark-crisp';
        const fontScale = this._settings.get_string('font-scale') || 'normal';
        const accent = this._settings.get_string('accent-color') || 'goblin';
        const compact = this._settings.get_boolean('compact-density');
        const width = Math.max(320, Math.min(540, this._settings.get_int('popover-width') || 400));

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
        this._online = online;
        if (online && data) {
            this._lastData = data;
        }
        this._updatePanelPill();
        this._renderPopover();
    }

    _updatePanelPill() {
        const fmt = this._settings.get_string('pill-format') || 'compact';
        if (!this._online || !this._lastData) {
            this._dot.style_class = 'tg-dot tg-dot-idle';
            this._label.visible = fmt !== 'icon';
            this._label.text = 'Offline';
            return;
        }

        const d = this._lastData;
        const lvl = d.status_level || 'normal';
        this._dot.style_class =
            lvl === 'critical' ? 'tg-dot tg-dot-crit'
            : lvl === 'warning' ? 'tg-dot tg-dot-warn'
            : 'tg-dot';

        if (fmt === 'icon') {
            this._label.visible = false;
            return;
        }
        this._label.visible = true;

        const tot = d.totals || {};
        const cur = d.currency || {symbol: '$', rate: 1};
        const tokensStr = fmtTokens(tot.total_tokens);
        const costStr = fmtMoney(tot.cost_usd, cur);

        if (fmt === 'tokens') {
            this._label.text = tokensStr;
        } else if (fmt === 'cost') {
            this._label.text = costStr;
        } else if (fmt === 'burn') {
            const tpm = (d.burn_rate && d.burn_rate.tokens_per_min) || 0;
            this._label.text = `${fmtTokens(tpm)}/m`;
        } else if (fmt === 'quota') {
            const dailyPct = (d.budgets && d.budgets.daily_pct) || 0;
            const maxQ = Math.max(dailyPct, ...((d.quotas || []).map(q => q.pct || 0)));
            this._label.text = `${Math.round(maxQ)}%`;
        } else if (fmt === 'agent') {
            const top = (d.by_agent && d.by_agent[0]) ? d.by_agent[0].name : 'idle';
            this._label.text = `${top} · ${tokensStr}`;
        } else {
            this._label.text = `${tokensStr} · ${costStr}`;
        }
    }

    _renderPopover() {
        this._popoverRoot.destroy_all_children();
        const layout = this._settings.get_string('card-layout') || 'bento';

        // 1. Header Bar (Goblin icon + Brand + Burn Badge + Timeframe Pills + Manual Rescan)
        const header = new St.BoxLayout({style_class: 'tg-header', x_expand: true});
        const titleBox = new St.BoxLayout({style_class: 'tg-title-box', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        titleBox.add_child(new St.Icon({
            gicon: this._resolveIcon('goblin'),
            icon_size: 18,
            style_class: 'system-status-icon',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        titleBox.add_child(new St.Label({text: 'TokenGoblin', style_class: 'tg-title', y_align: Clutter.ActorAlign.CENTER}));

        if (this._online && this._lastData && this._settings.get_boolean('show-burn-rate')) {
            const tpm = (this._lastData.burn_rate && this._lastData.burn_rate.tokens_per_min) || 0;
            titleBox.add_child(new St.Label({
                text: `${fmtTokens(tpm)}/m`,
                style_class: tpm > 0 ? 'tg-badge-good' : 'tg-badge',
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }
        header.add_child(titleBox);

        const rangeBox = new St.BoxLayout({style_class: 'tg-range-box', y_align: Clutter.ActorAlign.CENTER});
        for (const [key, lbl] of [['today', 'Today'], ['5h', '5h'], ['7d', '7d']]) {
            const btn = new St.Button({
                label: lbl,
                style_class: `tg-range-btn ${this._range === key ? 'tg-range-btn-active' : ''}`,
                can_focus: true,
            });
            btn.connect('clicked', () => {
                this._range = key;
                this._ext.triggerPoll(key);
            });
            rangeBox.add_child(btn);
        }
        header.add_child(rangeBox);

        const scanBtn = new St.Button({
            label: '↻',
            style_class: 'tg-icon-btn',
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        scanBtn.connect('clicked', () => this._ext.triggerRescan(this._range));
        header.add_child(scanBtn);
        this._popoverRoot.add_child(header);

        // 2. Offline recovery state
        if (!this._online || !this._lastData) {
            const card = createVBox({style_class: 'tg-card tg-gap-lg'});
            card.add_child(new St.Label({
                text: 'tokengoblind daemon is offline',
                style_class: 'tg-agent-name',
            }));
            card.add_child(new St.Label({
                text: `Expected on 127.0.0.1:${this._settings.get_int('daemon-port')}. Start the user service below.`,
                style_class: 'tg-muted',
            }));
            const startBtn = new St.Button({
                label: 'Start Daemon (systemd --user)',
                style_class: 'tg-btn-primary',
                x_expand: true,
            });
            startBtn.connect('clicked', () => {
                try {
                    GLib.spawn_command_line_async('systemctl --user start tokengoblin.service');
                } catch (_e) { /* ignore */ }
                this._ext.triggerPoll(this._range);
            });
            card.add_child(startBtn);
            this._popoverRoot.add_child(card);
            this._addFooter();
            return;
        }

        const d = this._lastData;
        const tot = d.totals || {};
        const cur = d.currency || {symbol: '$', rate: 1};
        const widthPx = Math.max(250, (this._settings.get_int('popover-width') || 400) - 56);

        // 3. Hero Card (Bento 2-tile, Compact Strip, or Detailed Cockpit)
        const heroCard = createVBox({style_class: 'tg-card tg-hero-card tg-gap-md'});
        if (layout === 'compact') {
            const row = new St.BoxLayout({x_expand: true});
            row.add_child(new St.Label({
                text: `${fmtTokens(tot.total_tokens)} tok`,
                style_class: 'tg-hero-tokens',
                x_expand: true,
            }));
            row.add_child(new St.Label({
                text: `${fmtMoney(tot.cost_usd, cur)}  ·  ${tot.cache_hit_pct || 0}% cache`,
                style_class: 'tg-hero-cost',
                y_align: Clutter.ActorAlign.CENTER,
            }));
            heroCard.add_child(row);
        } else {
            // Bento & Cockpit 2-column vibrant stat tiles
            const bentoRow = new St.BoxLayout({style_class: 'tg-bento-row', x_expand: true});

            const tokTile = createVBox({style_class: 'tg-tile tg-gap-xs', x_expand: true});
            tokTile.add_child(new St.Label({text: 'TOTAL TOKENS', style_class: 'tg-tile-lbl'}));
            tokTile.add_child(new St.Label({
                text: Number(tot.total_tokens || 0).toLocaleString(),
                style_class: 'tg-tile-val',
            }));
            tokTile.add_child(new St.Label({
                text: `Cache hit ${tot.cache_hit_pct || 0}%`,
                style_class: 'tg-badge-good',
                x_align: Clutter.ActorAlign.START,
            }));

            const costTile = createVBox({style_class: 'tg-tile tg-gap-xs', x_expand: true});
            costTile.add_child(new St.Label({text: 'API-EQUIV VALUE', style_class: 'tg-tile-lbl'}));
            costTile.add_child(new St.Label({
                text: fmtMoney(tot.cost_usd, cur),
                style_class: 'tg-tile-val',
            }));
            costTile.add_child(new St.Label({
                text: `Saved ${fmtMoney(tot.cache_saved_usd, cur)} via cache`,
                style_class: 'tg-muted',
            }));

            bentoRow.add_child(tokTile);
            bentoRow.add_child(costTile);
            heroCard.add_child(bentoRow);
        }

        if (this._settings.get_boolean('show-token-bar')) {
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
                const segW = Math.max(5, Math.round((val / totalTok) * widthPx));
                bar.add_child(new St.Widget({style_class: cls, style: `width: ${segW}px; height: 9px;`}));
            }
            heroCard.add_child(bar);

            const chips = new St.BoxLayout({style_class: 'tg-chips-row', x_expand: true});
            chips.add_child(new St.Label({text: `In ${fmtTokens(tot.input_tokens)}`, style_class: 'tg-chip tg-chip-in'}));
            chips.add_child(new St.Label({text: `Out ${fmtTokens(tot.output_tokens)}`, style_class: 'tg-chip tg-chip-out'}));
            chips.add_child(new St.Label({text: `Cache ${fmtTokens((tot.cache_read_tokens || 0) + (tot.cache_write_tokens || 0))}`, style_class: 'tg-chip tg-chip-cache'}));
            if (layout === 'cockpit' || (tot.reasoning_tokens || 0) > 0) {
                chips.add_child(new St.Label({text: `Think ${fmtTokens(tot.reasoning_tokens)}`, style_class: 'tg-chip tg-chip-think'}));
            }
            heroCard.add_child(chips);
        }
        this._popoverRoot.add_child(heroCard);

        // 4. Per-Agent Breakdown
        if (this._settings.get_boolean('show-agents')) {
            const agentsCard = createVBox({style_class: 'tg-card tg-gap-sm'});
            const hdr = new St.BoxLayout({x_expand: true});
            hdr.add_child(new St.Label({text: 'CODING AGENTS', style_class: 'tg-section-lbl', x_expand: true}));
            const agentsAll = d.by_agent || [];
            hdr.add_child(new St.Label({text: `${agentsAll.length} active`, style_class: 'tg-muted'}));
            agentsCard.add_child(hdr);

            const maxA = Math.max(1, this._settings.get_int('max-agents') || 5);
            const agents = agentsAll.slice(0, maxA);
            if (!agents.length) {
                agentsCard.add_child(new St.Label({
                    text: 'No agent turns in this window yet — run `tokengoblin doctor` to verify paths.',
                    style_class: 'tg-muted',
                }));
            } else {
                const topTok = Math.max(1, Number(agents[0].total_tokens || 1));
                for (const a of agents) {
                    const rowWrap = createVBox({style_class: 'tg-agent-row tg-gap-xs'});
                    const row = new St.BoxLayout({x_expand: true, style_class: 'tg-title-box'});
                    row.add_child(new St.Widget({
                        style_class: `tg-dot ${a.active ? '' : 'tg-dot-idle'}`,
                        y_align: Clutter.ActorAlign.CENTER,
                    }));
                    row.add_child(new St.Label({
                        text: a.name,
                        style_class: 'tg-agent-name',
                        x_expand: true,
                        y_align: Clutter.ActorAlign.CENTER,
                    }));
                    const extra = layout === 'cockpit' ? ` (${a.cache_hit_pct || 0}% c)` : '';
                    row.add_child(new St.Label({
                        text: `${fmtTokens(a.total_tokens)} · ${fmtMoney(a.cost_usd, cur)}${extra}`,
                        style_class: 'tg-agent-meta',
                        y_align: Clutter.ActorAlign.CENTER,
                    }));
                    rowWrap.add_child(row);

                    if (layout !== 'compact') {
                        const shareTrack = new St.Bin({style_class: 'tg-prog-track', x_expand: true, x_align: Clutter.ActorAlign.START});
                        const shareW = Math.max(6, Math.round((Number(a.total_tokens || 0) / topTok) * (widthPx - 14)));
                        shareTrack.set_child(new St.Widget({style_class: 'tg-prog-fill', style: `width: ${shareW}px; height: 4px;`}));
                        rowWrap.add_child(shareTrack);
                    }
                    agentsCard.add_child(rowWrap);
                }
            }
            this._popoverRoot.add_child(agentsCard);
        }

        // 5. Daily Budget & Rolling Subscription Quotas
        const showBudget = this._settings.get_boolean('show-budget');
        const showQuotas = this._settings.get_boolean('show-quotas');
        if (showBudget || showQuotas) {
            const barsCard = createVBox({style_class: 'tg-card tg-gap-md'});
            const addProgress = (title, rightText, pct) => {
                const box = createVBox({style_class: 'tg-gap-xs'});
                const hdr = new St.BoxLayout({x_expand: true});
                hdr.add_child(new St.Label({text: title, style_class: 'tg-bar-title', x_expand: true}));
                hdr.add_child(new St.Label({text: rightText, style_class: 'tg-muted tg-mono'}));
                box.add_child(hdr);

                const track = new St.Bin({style_class: 'tg-prog-track', x_expand: true, x_align: Clutter.ActorAlign.START});
                const clamped = Math.max(0, Math.min(100, Number(pct || 0)));
                const fillCls = clamped >= 100 ? 'tg-prog-fill tg-prog-crit' : clamped >= 80 ? 'tg-prog-fill tg-prog-warn' : 'tg-prog-fill';
                const fillW = clamped > 0 ? Math.max(5, Math.round((clamped / 100) * widthPx)) : 0;
                track.set_child(new St.Widget({style_class: fillCls, style: `width: ${fillW}px;`}));
                box.add_child(track);
                barsCard.add_child(box);
            };

            if (showBudget && d.budgets) {
                const b = d.budgets;
                addProgress(
                    'Daily Budget',
                    `${fmtMoney(b.daily_spent_usd, cur)} / ${fmtMoney(b.daily_usd, cur)} (${Math.round(b.daily_pct)}%)`,
                    b.daily_pct
                );
            }
            if (showQuotas && Array.isArray(d.quotas)) {
                const limitQ = layout === 'compact' ? 1 : 3;
                for (const q of d.quotas.slice(0, limitQ)) {
                    addProgress(
                        q.label,
                        `${Math.round(q.pct)}% · resets ${fmtDuration(q.resets_in_sec)}`,
                        q.pct
                    );
                }
            }
            this._popoverRoot.add_child(barsCard);
        }

        this._addFooter();
    }

    _addFooter() {
        const footer = new St.BoxLayout({style_class: 'tg-footer', x_expand: true});
        const openBtn = new St.Button({
            label: 'Open Full Dashboard',
            style_class: 'tg-btn-primary',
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
            label: 'Customize',
            style_class: 'tg-btn-secondary',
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
        this._httpSession = new Soup.Session({timeout: 3});
        this._cancellable = new Gio.Cancellable();
        this._timerId = null;
        this._settingSignals = [];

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
        this._httpSession.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable, () => {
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
                        this._indicator?.updateData(null, false);
                        return;
                    }
                    const raw = bytes.get_data();
                    const text = new TextDecoder('utf-8').decode(raw || new Uint8Array());
                    const data = JSON.parse(text);
                    this._indicator?.updateData(data, true);
                    this._handleAlerts(data.alerts || []);
                } catch (_err) {
                    if (this._indicator) {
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
