/**
 * TokenGoblin Native GTK4 / Libadwaita Preferences Window (GNOME 45–50 ESM)
 */

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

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
        window.set_default_size(640, 680);

        // ============================================================
        // Page 1: Panel & Appearance (including Blur My Shell tuning)
        // ============================================================
        const pageLook = new Adw.PreferencesPage({
            title: 'Appearance',
            icon_name: 'applications-graphics-symbolic',
        });

        const panelGroup = new Adw.PreferencesGroup({
            title: 'Top Bar Placement & Pill',
            description: 'Compatible with Blur My Shell, Dash to Panel, Open Bar, and Top Bar Organizer.',
        });
        addComboRow(panelGroup, settings, 'panel-box', 'Panel Area', 'Which side of the GNOME top bar holds TokenGoblin', [
            ['right', 'Right (Next to System Tray)'],
            ['center', 'Center (Next to Clock)'],
            ['left', 'Left (Next to Activities)'],
        ]);
        addSpinRow(panelGroup, settings, 'panel-index', 'Order Index', 'Position offset inside the chosen panel area (0 = leftmost)', 0, 15, 1);
        addComboRow(panelGroup, settings, 'pill-format', 'Top-Bar Display Format', 'What metric to glance at in the top bar', [
            ['compact', 'Compact (Tokens · Cost)'],
            ['tokens', 'Tokens Only'],
            ['cost', 'Cost Only'],
            ['burn', 'Live Burn Rate (tok/min)'],
            ['quota', 'Highest Budget / Quota %'],
            ['agent', 'Active Agent + Tokens'],
            ['icon', 'Minimal Icon Only'],
        ]);
        addComboRow(panelGroup, settings, 'panel-icon', 'Symbolic Panel Icon', 'Adapts automatically to light/dark panels & Blur My Shell', [
            ['goblin', 'TokenGoblin Mascot'],
            ['bolt', 'Lightning Bolt'],
            ['coin', 'Hex Token Coin'],
            ['none', 'Hide Icon'],
        ]);
        addSwitchRow(panelGroup, settings, 'show-status-dot', 'Status Indicator Dot', 'Green (normal), Amber (80%+), Red (100%+), Gray (offline)');
        pageLook.add(panelGroup);

        const blurGroup = new Adw.PreferencesGroup({
            title: 'Blur My Shell & Visual Styling',
            description: 'Use Native Transparent modes so Blur My Shell panel and menu blur shines right through.',
        });
        addComboRow(blurGroup, settings, 'panel-pill-style', 'Panel Pill Background', 'Keep Native Transparent for seamless Blur My Shell blending', [
            ['native', 'Native Transparent (Best for Blur My Shell)'],
            ['glass', 'Frosted Glass Pill'],
            ['tinted', 'Subtle Accent Tinted Pill'],
        ]);
        addComboRow(blurGroup, settings, 'surface-mode', 'Popover Card Surface', 'Controls opacity of inner cards inside the dropdown', [
            ['blur-native', 'Blur My Shell Native (Translucent Alphas)'],
            ['frosted', 'Frosted Glass (Medium Contrast)'],
            ['solid', 'Solid Adwaita (High Contrast)'],
        ]);
        addComboRow(blurGroup, settings, 'accent-color', 'Accent Color', 'Color used for active buttons and progress bars', [
            ['goblin', 'Goblin Emerald'],
            ['blue', 'GNOME Blue'],
            ['amber', 'Amber Gold'],
            ['orchid', 'Orchid Purple'],
            ['coral', 'Coral Orange'],
        ]);
        addSpinRow(blurGroup, settings, 'popover-width', 'Popover Width (px)', 'Width of the dropdown menu', 300, 520, 10);
        addSwitchRow(blurGroup, settings, 'compact-density', 'Compact Popover Density', 'Tighter padding for smaller laptop displays');
        pageLook.add(blurGroup);
        window.add(pageLook);

        // ============================================================
        // Page 2: Popover Sections & Alerts
        // ============================================================
        const pageContent = new Adw.PreferencesPage({
            title: 'Popover & Alerts',
            icon_name: 'view-list-symbolic',
        });

        const secGroup = new Adw.PreferencesGroup({
            title: 'Visible Popover Sections',
            description: 'Keep the tray dropdown minimal or show every breakdown.',
        });
        addComboRow(secGroup, settings, 'default-range', 'Default Timeframe', 'Initial window loaded when GNOME starts', [
            ['today', 'Today'],
            ['5h', 'Rolling 5 Hours'],
            ['7d', 'Last 7 Days'],
        ]);
        addSwitchRow(secGroup, settings, 'show-burn-rate', 'Live Burn-Rate Badge', 'Show tokens/min pill in the popover header');
        addSwitchRow(secGroup, settings, 'show-token-bar', 'Stacked Token Split Bar', 'Input / Output / Cache Read / Cache Write / Reasoning bar');
        addSwitchRow(secGroup, settings, 'show-agents', 'Coding Agents List', 'Per-agent tokens & cost breakdown');
        addSpinRow(secGroup, settings, 'max-agents', 'Max Agents Listed', 'Maximum agent rows displayed in the dropdown', 1, 10, 1);
        addSwitchRow(secGroup, settings, 'show-budget', 'Daily Budget Bar', 'Show daily budget spend vs cap');
        addSwitchRow(secGroup, settings, 'show-quotas', 'Rolling Subscription Quotas', 'Show Claude/Gemini/Codex rolling quota windows');
        pageContent.add(secGroup);

        const alertGroup = new Adw.PreferencesGroup({
            title: 'Desktop Notifications',
            description: 'Budget amounts, currencies, and quotas can be customized in the Full Web Dashboard.',
        });
        addSwitchRow(alertGroup, settings, 'enable-notifications', 'Native GNOME Budget & Spike Alerts', 'Show GNOME notification banners when hitting 80%/100% limits or token spikes');
        pageContent.add(alertGroup);
        window.add(pageContent);

        // ============================================================
        // Page 3: Daemon Connection
        // ============================================================
        const pageDaemon = new Adw.PreferencesPage({
            title: 'Daemon',
            icon_name: 'preferences-system-symbolic',
        });

        const connGroup = new Adw.PreferencesGroup({
            title: 'Local Collector (tokengoblind)',
            description: 'TokenGoblin strictly connects to 127.0.0.1 and never stores prompts or code.',
        });
        addSpinRow(connGroup, settings, 'daemon-port', 'Localhost Port', 'Default is 18432 (127.0.0.1)', 1024, 65535, 1);
        addSpinRow(connGroup, settings, 'poll-interval', 'Refresh Interval (seconds)', 'How often the GNOME top bar refreshes from tokengoblind', 1, 60, 1);
        pageDaemon.add(connGroup);
        window.add(pageDaemon);
    }
}
