/**
 * TokenGoblin Native GTK4 / Libadwaita Preferences Window (GNOME 45–51 ESM)
 */

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Soup from 'gi://Soup';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

function addComboRow(group, settings, key, title, subtitle, options) {
    const labels = options.map(o => o[1]);
    const values = options.map(o => o[0]);
    const row = new Adw.ComboRow({
        title,
        subtitle,
        model: Gtk.StringList.new(labels),
    });
    const cur = settings.get_string(key);
    const idx = Math.max(0, values.indexOf(cur));
    row.set_selected(idx);
    row.connect('notify::selected', () => {
        const sel = row.get_selected();
        if (sel >= 0 && sel < values.length) {
            settings.set_string(key, values[sel]);
        }
    });
    group.add(row);
    return row;
}

function addSwitchRow(group, settings, key, title, subtitle) {
    const row = new Adw.SwitchRow({title, subtitle});
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(row);
    return row;
}

function addSpinRow(group, settings, key, title, subtitle, lower, upper, step = 1) {
    const row = new Adw.SpinRow({
        title,
        subtitle,
        adjustment: new Gtk.Adjustment({
            lower,
            upper,
            step_increment: step,
            value: settings.get_int(key),
        }),
    });
    row.connect('notify::value', () => {
        const val = Math.round(row.get_value());
        if (settings.get_int(key) !== val) {
            settings.set_int(key, val);
        }
    });
    group.add(row);
    return row;
}

export default class TokenGoblinPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(680, 740);

        // ============================================================
        // Page 1: Themes, UI Style Presets & Readability
        // ============================================================
        const pageTheme = new Adw.PreferencesPage({
            title: 'Style & Themes',
            icon_name: 'applications-graphics-symbolic',
        });

        const styleGroup = new Adw.PreferencesGroup({
            title: 'Appearance',
            description: 'Changes apply immediately to the panel popover.',
        });
        addComboRow(styleGroup, settings, 'ui-style', 'Style', 'Surface style for the popover', [
            ['adwaita', 'Adwaita (Native)'],
            ['frosted', 'Frosted (Blur My Shell)'],
            ['slate', 'Slate'],
            ['mono', 'Monochrome'],
        ]);
        addComboRow(styleGroup, settings, 'card-layout', 'Layout', 'How limits and usage rows are arranged', [
            ['standard', 'Standard'],
            ['compact', 'Compact'],
            ['detailed', 'Detailed (cache % and reasoning)'],
        ]);
        addComboRow(styleGroup, settings, 'accent-color', 'Accent Color', 'Color for primary actions and progress bars', [
            ['blue', 'Blue (GNOME)'],
            ['teal', 'Teal'],
            ['green', 'Green'],
            ['yellow', 'Yellow'],
            ['orange', 'Orange'],
            ['red', 'Red'],
            ['pink', 'Pink'],
            ['purple', 'Purple'],
            ['slate', 'Slate'],
        ]);
        pageTheme.add(styleGroup);

        const readGroup = new Adw.PreferencesGroup({
            title: 'Readability',
            description: 'Adjust contrast, text size, and surface opacity.',
        });
        addComboRow(readGroup, settings, 'text-contrast', 'Text Contrast', 'Match your shell theme', [
            ['dark-crisp', 'Dark Shell'],
            ['high-contrast', 'High Contrast'],
            ['light-crisp', 'Light Shell'],
        ]);
        addComboRow(readGroup, settings, 'font-scale', 'Font Scale', 'Text size inside the popover', [
            ['sm', 'Small (9pt)'],
            ['normal', 'Normal (10pt)'],
            ['lg', 'Large (11pt)'],
            ['xl', 'Extra Large (12pt)'],
        ]);
        addComboRow(readGroup, settings, 'surface-mode', 'Surface Opacity', 'Controls background translucency for Blur My Shell', [
            ['solid', 'Solid Adwaita'],
            ['frosted', 'Frosted'],
            ['blur-native', 'Translucent'],
        ]);
        addSpinRow(readGroup, settings, 'popover-width', 'Popover Width (px)', 'Width of the dropdown popover', 320, 540, 10);
        addSwitchRow(readGroup, settings, 'compact-density', 'Compact Padding', 'Reduce vertical spacing between rows');
        pageTheme.add(readGroup);
        window.add(pageTheme);

        // ============================================================
        // Page 2: Top Panel Pill & Sections
        // ============================================================
        const pagePanel = new Adw.PreferencesPage({
            title: 'Top Bar & Sections',
            icon_name: 'view-list-symbolic',
        });

        const panelGroup = new Adw.PreferencesGroup({
            title: 'Top Bar Placement & Pill',
            description: 'Compatible with Blur My Shell, Dash to Panel, Open Bar, Tiling Shell, and Top Bar Organizer.',
        });
        addComboRow(panelGroup, settings, 'panel-box', 'Panel Area', 'Which side of the GNOME top bar holds TokenGoblin', [
            ['right', 'Right (Next to System Tray)'],
            ['center', 'Center (Next to Clock)'],
            ['left', 'Left (Next to Activities)'],
        ]);
        addSpinRow(panelGroup, settings, 'panel-index', 'Order Index', 'Position offset inside the chosen panel area', 0, 15, 1);
        addComboRow(panelGroup, settings, 'pill-format', 'Top-Bar Display Format', 'Metric shown directly on the GNOME panel', [
            ['compact', 'Compact (Tokens · Cost / Limit)'],
            ['limits', '5h & Weekly Limits (Icons)'],
            ['tokens', 'Tokens Only'],
            ['cost', 'Cost Only'],
            ['burn', 'Live Burn Rate (tok/min)'],
            ['quota', 'Highest Budget / Limit %'],
            ['agent', 'Active Agent + Tokens'],
            ['icon', 'Minimal Icon Only'],
        ]);
        addComboRow(panelGroup, settings, 'panel-icon', 'Symbolic Panel Icon', 'Adapts automatically to light/dark panels & Blur My Shell', [
            ['goblin', 'TokenGoblin Mascot'],
            ['bolt', 'Lightning Bolt'],
            ['coin', 'Hex Token Coin'],
            ['none', 'Hide Icon'],
        ]);
        addComboRow(panelGroup, settings, 'panel-pill-style', 'Panel Background', 'Transparent matches the native GNOME top bar', [
            ['native', 'Transparent'],
            ['glass', 'Subtle Translucent'],
            ['tinted', 'Accent Tinted'],
        ]);
        addSwitchRow(panelGroup, settings, 'show-status-dot', 'Status Dot', 'Green (normal), yellow (80%+), red (100%+ or offline)');
        pagePanel.add(panelGroup);

        const secGroup = new Adw.PreferencesGroup({
            title: 'Popover Sections',
            description: 'Choose which sections appear in the popover.',
        });
        addComboRow(secGroup, settings, 'default-range', 'Default Timeframe', 'Initial window loaded when GNOME starts', [
            ['today', 'Today'],
            ['5h', 'Last 5 Hours'],
            ['7d', 'Last 7 Days'],
        ]);
        addSwitchRow(secGroup, settings, 'show-quotas', 'Installed Agent Limits', 'Automatically shows live limits only for agents installed on this system');
        addSwitchRow(secGroup, settings, 'show-budget', 'Daily Budget Bar', 'Show daily API-equivalent spend against your cap');
        addSwitchRow(secGroup, settings, 'show-burn-rate', 'Burn Rate', 'Show tokens/min when usage is active');
        addSwitchRow(secGroup, settings, 'show-token-bar', 'Token Split Bar', 'Show Input, Output, Cache, and Reasoning breakdown');
        addSwitchRow(secGroup, settings, 'show-agents', 'Agents List', 'Per-agent tokens and cost');
        addSpinRow(secGroup, settings, 'max-agents', 'Max Agents Listed', 'Maximum agent rows displayed', 1, 10, 1);
        addSwitchRow(secGroup, settings, 'enable-notifications', 'Desktop Notifications', 'Notify on budget/limit thresholds or token spikes');
        pagePanel.add(secGroup);
        window.add(pagePanel);

        // ============================================================
        // Page 3: Subscription, Budget & Limit Alerts (synced to tokengoblind)
        // ============================================================
        const pageSub = new Adw.PreferencesPage({
            title: 'Plan & Budget',
            icon_name: 'preferences-other-symbolic',
        });

        const modeGroup = new Adw.PreferencesGroup({
            title: 'Mode & Subscriptions',
            description: 'Connecting to tokengoblind to load your plan and budget settings…',
        });
        const modeValues = ['hybrid', 'subscription', 'api'];
        const modeRow = new Adw.ComboRow({
            title: 'Tracking Mode',
            subtitle: 'Use live limits, dollar budgets, or both',
            model: Gtk.StringList.new([
                'Both (Subscriptions + API)',
                'Subscription only (limits, no $ budget)',
                'API pay-as-you-go (budget focus)',
            ]),
            sensitive: false,
        });
        modeGroup.add(modeRow);
        pageSub.add(modeGroup);

        const plansGroup = new Adw.PreferencesGroup({
            title: 'Active Subscription Plan(s)',
            description: 'Selected plans determine your monthly & daily budget automatically when enabled.',
        });
        const customSubRow = new Adw.SpinRow({
            title: 'Custom Monthly Plan (USD)',
            subtitle: 'Added to any selected plans above (0 to disable)',
            digits: 2,
            adjustment: new Gtk.Adjustment({lower: 0, upper: 5000, step_increment: 5, value: 0}),
            sensitive: false,
        });
        pageSub.add(plansGroup);

        const budGroup = new Adw.PreferencesGroup({
            title: 'Budget & Limit Alerts',
            description: 'Status dot and desktop notifications follow active limits and/or budget.',
        });
        const budgetEnabledRow = new Adw.SwitchRow({
            title: 'Enable Dollar Budget',
            subtitle: 'Automatically disabled in Subscription-only mode',
            sensitive: false,
        });
        const autoSubRow = new Adw.SwitchRow({
            title: 'Derive Budget from Subscription',
            subtitle: 'Set monthly cap to plan total and daily cap to total ÷ 30',
            sensitive: false,
        });
        const dailySpin = new Adw.SpinRow({
            title: 'Daily Budget (USD)',
            digits: 2,
            adjustment: new Gtk.Adjustment({lower: 0.5, upper: 1000, step_increment: 0.5, value: 5}),
            sensitive: false,
        });
        const monthlySpin = new Adw.SpinRow({
            title: 'Monthly Budget (USD)',
            digits: 2,
            adjustment: new Gtk.Adjustment({lower: 1, upper: 20000, step_increment: 5, value: 100}),
            sensitive: false,
        });
        const warnSpin = new Adw.SpinRow({
            title: 'Warning Threshold (%)',
            adjustment: new Gtk.Adjustment({lower: 10, upper: 100, step_increment: 5, value: 80}),
            sensitive: false,
        });
        const critSpin = new Adw.SpinRow({
            title: 'Critical Threshold (%)',
            adjustment: new Gtk.Adjustment({lower: 20, upper: 100, step_increment: 5, value: 100}),
            sensitive: false,
        });
        const alertsRow = new Adw.SwitchRow({
            title: 'Enable Alerts',
            subtitle: 'Send budget, limit, and spike alerts to desktop notifications',
            sensitive: false,
        });
        const limitAlertsRow = new Adw.SwitchRow({
            title: 'Alert on Live Subscription Limits',
            subtitle: 'Notify when Antigravity / Codex windows cross warning or critical %',
            sensitive: false,
        });

        budGroup.add(budgetEnabledRow);
        budGroup.add(autoSubRow);
        budGroup.add(dailySpin);
        budGroup.add(monthlySpin);
        budGroup.add(warnSpin);
        budGroup.add(critSpin);
        budGroup.add(alertsRow);
        budGroup.add(limitAlertsRow);
        pageSub.add(budGroup);
        window.add(pageSub);

        // Wire live async sync with tokengoblind (single source of truth in config.json)
        const http = new Soup.Session({timeout: 4});
        const port = settings.get_int('daemon-port') || 18432;
        const baseUrl = `http://127.0.0.1:${port}`;
        let daemonCfg = null;
        let plansCatalog = {};
        let planRows = [];
        let syncing = false;

        const apiGet = (path, cb) => {
            const msg = Soup.Message.new('GET', `${baseUrl}${path}`);
            if (!msg) return cb(null);
            http.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (s, res) => {
                try {
                    const bytes = s.send_and_read_finish(res);
                    if (msg.status_code !== 200 || !bytes) return cb(null);
                    const text = new TextDecoder('utf-8').decode(bytes.get_data() || new Uint8Array());
                    cb(JSON.parse(text));
                } catch (_e) {
                    cb(null);
                }
            });
        };

        const refreshSensitivity = () => {
            if (!daemonCfg) return;
            const mode = modeValues[modeRow.get_selected()] || 'hybrid';
            const isSubOnly = mode === 'subscription';
            const selected = planRows.filter(p => p.row.get_active()).map(p => p.id);
            const subTotal = selected.reduce((sum, id) => sum + Number((plansCatalog[id] && plansCatalog[id].monthly_usd) || 0), 0)
                + Number(customSubRow.get_value() || 0);
            const budOn = !isSubOnly && budgetEnabledRow.get_active();
            const autoOn = budOn && autoSubRow.get_active() && subTotal > 0;

            budgetEnabledRow.set_sensitive(!isSubOnly);
            autoSubRow.set_sensitive(budOn);
            dailySpin.set_sensitive(budOn && !autoOn);
            monthlySpin.set_sensitive(budOn && !autoOn);

            if (isSubOnly) {
                budGroup.set_description('Dollar budget disabled (Subscription-only mode). Indicators & notifications track live limits.');
            } else if (!budOn) {
                budGroup.set_description('Dollar budget disabled. Notifications track live limits and burn spikes.');
            } else if (autoOn) {
                budGroup.set_description(`Effective budget: $${(subTotal / 30).toFixed(2)}/day · $${subTotal.toFixed(2)}/mo (from subscription)`);
            } else {
                budGroup.set_description(`Effective budget: $${dailySpin.get_value().toFixed(2)}/day · $${monthlySpin.get_value().toFixed(2)}/mo (custom)`);
            }
        };

        const pushConfigPatch = () => {
            if (syncing || !daemonCfg) return;
            const mode = modeValues[modeRow.get_selected()] || 'hybrid';
            const selectedPlans = planRows.filter(p => p.row.get_active()).map(p => p.id);
            const patch = {
                billing_mode: mode,
                subscription: {
                    plans: selectedPlans,
                    custom_monthly_usd: Math.max(0, Number(customSubRow.get_value() || 0)),
                },
                budgets: {
                    enabled: budgetEnabledRow.get_active(),
                    auto_from_subscription: autoSubRow.get_active(),
                    daily_usd: Number(dailySpin.get_value() || 5),
                    monthly_usd: Number(monthlySpin.get_value() || 100),
                    warn_pct: Math.round(warnSpin.get_value() || 80),
                    critical_pct: Math.round(critSpin.get_value() || 100),
                    alerts_enabled: alertsRow.get_active(),
                    limit_alerts_enabled: limitAlertsRow.get_active(),
                },
            };
            refreshSensitivity();
            const msg = Soup.Message.new('POST', `${baseUrl}/api/config`);
            if (!msg) return;
            const payload = new TextEncoder().encode(JSON.stringify(patch));
            msg.set_request_body_from_bytes('application/json', new GLib.Bytes(payload));
            http.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, () => {});
        };

        apiGet('/api/plans', (plansResp) => {
            apiGet('/api/config', (cfgResp) => {
                if (!plansResp || !cfgResp) {
                    modeGroup.set_description(`Daemon offline at ${baseUrl}. Start tokengoblin.service to edit subscription & budget settings.`);
                    return;
                }
                syncing = true;
                plansCatalog = plansResp.plans || {};
                daemonCfg = cfgResp;
                const sub = cfgResp.subscription || {};
                const bud = cfgResp.budgets || {};
                const selectedSet = new Set(Array.isArray(sub.plans) ? sub.plans : []);

                modeGroup.set_description('Changes sync immediately with tokengoblind and the web dashboard.');
                modeRow.set_selected(Math.max(0, modeValues.indexOf(cfgResp.billing_mode || 'hybrid')));
                modeRow.set_sensitive(true);

                for (const [id, info] of Object.entries(plansCatalog)) {
                    const price = Number(info.monthly_usd || 0);
                    const row = new Adw.SwitchRow({
                        title: info.label || id,
                        subtitle: `$${price % 1 === 0 ? price.toFixed(0) : price.toFixed(2)} / month`,
                        active: selectedSet.has(id),
                    });
                    row.connect('notify::active', pushConfigPatch);
                    plansGroup.add(row);
                    planRows.push({id, row});
                }
                plansGroup.add(customSubRow);
                customSubRow.set_value(Number(sub.custom_monthly_usd || 0));
                customSubRow.set_sensitive(true);

                budgetEnabledRow.set_active(bud.enabled !== false);
                autoSubRow.set_active(bud.auto_from_subscription !== false);
                dailySpin.set_value(Number(bud.daily_usd || 5));
                monthlySpin.set_value(Number(bud.monthly_usd || 100));
                warnSpin.set_value(Number(bud.warn_pct || 80));
                critSpin.set_value(Number(bud.critical_pct || 100));
                alertsRow.set_active(bud.alerts_enabled !== false);
                limitAlertsRow.set_active(bud.limit_alerts_enabled !== false);

                for (const w of [warnSpin, critSpin, alertsRow, limitAlertsRow]) {
                    w.set_sensitive(true);
                }

                modeRow.connect('notify::selected', pushConfigPatch);
                customSubRow.connect('notify::value', pushConfigPatch);
                budgetEnabledRow.connect('notify::active', pushConfigPatch);
                autoSubRow.connect('notify::active', pushConfigPatch);
                dailySpin.connect('notify::value', pushConfigPatch);
                monthlySpin.connect('notify::value', pushConfigPatch);
                warnSpin.connect('notify::value', pushConfigPatch);
                critSpin.connect('notify::value', pushConfigPatch);
                alertsRow.connect('notify::active', pushConfigPatch);
                limitAlertsRow.connect('notify::active', pushConfigPatch);

                syncing = false;
                refreshSensitivity();
            });
        });

        // ============================================================
        // Page 4: Daemon Connection
        // ============================================================
        const pageDaemon = new Adw.PreferencesPage({
            title: 'Daemon',
            icon_name: 'preferences-system-symbolic',
        });

        const connGroup = new Adw.PreferencesGroup({
            title: 'Local Collector (tokengoblind)',
            description: 'Connects strictly to 127.0.0.1. Budgets, currency, and custom pricing live in the Full Web Dashboard.',
        });
        addSpinRow(connGroup, settings, 'daemon-port', 'Localhost Port', 'Default is 18432 (127.0.0.1)', 1024, 65535, 1);
        addSpinRow(connGroup, settings, 'poll-interval', 'Refresh Interval (seconds)', 'How often the top bar refreshes from tokengoblind', 1, 60, 1);
        pageDaemon.add(connGroup);
        window.add(pageDaemon);
    }
}
