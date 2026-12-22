/**
 * TokenGoblin Native GTK4 / Libadwaita Preferences Window (GNOME 45–51 ESM)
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
        window.set_default_size(680, 740);

        // ============================================================
        // Page 1: Themes, UI Style Presets & Readability
        // ============================================================
        const pageTheme = new Adw.PreferencesPage({
            title: 'Style & Themes',
            icon_name: 'applications-graphics-symbolic',
        });

        const styleGroup = new Adw.PreferencesGroup({
            title: 'Card Visual Theme & Layout',
            description: 'Pick a UI theme, layout density, accent color, and contrast mode. Changes apply live.',
        });
        addComboRow(styleGroup, settings, 'ui-style', 'UI Style Preset', 'Choose the look and feel of the TokenGoblin card', [
            ['adwaita-glass', 'Adwaita Glass (Luminous GNOME 51 Frosted Glass)'],
            ['goblin-neon', 'Goblin Neon (Cyber-Emerald & Electric HUD)'],
            ['nordic-slate', 'Nordic Slate (Indigo-Slate & Ice-Blue)'],
            ['minimal-mono', 'Minimal Mono (Razor-Sharp Monochrome + Accent Stripe)'],
        ]);
        addComboRow(styleGroup, settings, 'card-layout', 'Card Layout Preset', 'Choose how metrics are arranged inside the dropdown', [
            ['bento', 'Modern Bento (2-Column Stat Tiles + Share Bars)'],
            ['compact', 'Compact Strip (Minimal Height for Small Screens)'],
            ['cockpit', 'Detailed Cockpit (Full Cache % + Reasoning Chips)'],
        ]);
        addComboRow(styleGroup, settings, 'accent-color', 'Accent Palette', 'Color used for active buttons, pills, and progress bars', [
            ['goblin', 'Goblin Emerald'],
            ['blue', 'GNOME Blue'],
            ['cyan', 'Electric Cyan'],
            ['amber', 'Amber Gold'],
            ['orchid', 'Orchid Purple'],
            ['coral', 'Coral Orange'],
        ]);
        pageTheme.add(styleGroup);

        const readGroup = new Adw.PreferencesGroup({
            title: 'Readability & Blur My Shell Tuning',
            description: 'Tweak text contrast, font size, and card transparency for blurred or bright wallpapers.',
        });
        addComboRow(readGroup, settings, 'text-contrast', 'Text Contrast Mode', 'Keep Crisp White or High Contrast on dark/blurred panels', [
            ['dark-crisp', 'Crisp White Text (Dark / Blur My Shell)'],
            ['high-contrast', 'High Contrast (Pure White + Bold Borders)'],
            ['light-crisp', 'Crisp Dark Text (Light Shell Themes)'],
        ]);
        addComboRow(readGroup, settings, 'font-scale', 'Font Size Scale', 'Adjust text readability inside the popover card', [
            ['sm', 'Small (9.5pt)'],
            ['normal', 'Normal (10.5pt)'],
            ['lg', 'Large (11.8pt — Easy Reading)'],
            ['xl', 'Extra Large (13pt)'],
        ]);
        addComboRow(readGroup, settings, 'surface-mode', 'Blur My Shell Card Surface', 'Controls how much Blur My Shell glass shows behind cards', [
            ['blur-native', 'Blur My Shell Native (Translucent Glass)'],
            ['frosted', 'Frosted Glass (Higher Readability)'],
            ['solid', 'Solid Adwaita (Maximum Contrast)'],
        ]);
        addSpinRow(readGroup, settings, 'popover-width', 'Popover Width (px)', 'Width of the dropdown card', 320, 540, 10);
        addSwitchRow(readGroup, settings, 'compact-density', 'Tight Padding', 'Reduce vertical spacing inside the dropdown card');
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
        addComboRow(panelGroup, settings, 'panel-pill-style', 'Panel Pill Background', 'Keep Native Transparent for seamless Blur My Shell blending', [
            ['native', 'Native Transparent (Best for Blur My Shell)'],
            ['glass', 'Frosted Glass Pill'],
            ['tinted', 'Accent Tinted Capsule'],
        ]);
        addSwitchRow(panelGroup, settings, 'show-status-dot', 'Status Indicator Dot', 'Green (normal), Amber (80%+), Red (100%+), Gray (offline)');
        pagePanel.add(panelGroup);

        const secGroup = new Adw.PreferencesGroup({
            title: 'Visible Popover Sections',
            description: 'Toggle individual sections in the tray card.',
        });
        addComboRow(secGroup, settings, 'default-range', 'Default Timeframe', 'Initial window loaded when GNOME starts', [
            ['today', 'Today'],
            ['5h', 'Rolling 5 Hours'],
            ['7d', 'Last 7 Days'],
        ]);
        addSwitchRow(secGroup, settings, 'show-burn-rate', 'Live Burn-Rate Badge', 'Show tokens/min pill in the popover header');
        addSwitchRow(secGroup, settings, 'show-token-bar', 'Stacked Token Split Bar & Chips', 'Color-coded Input / Output / Cache / Reasoning breakdown');
        addSwitchRow(secGroup, settings, 'show-agents', 'Coding Agents Breakdown', 'Per-agent tokens, cost, and relative share bar');
        addSpinRow(secGroup, settings, 'max-agents', 'Max Agents Listed', 'Maximum agent rows displayed in the card', 1, 10, 1);
        addSwitchRow(secGroup, settings, 'show-budget', 'Daily Budget Bar', 'Show daily budget spend vs cap');
        addSwitchRow(secGroup, settings, 'show-quotas', 'Rolling Subscription Quotas', 'Show Claude / Antigravity / Codex rolling windows');
        addSwitchRow(secGroup, settings, 'enable-notifications', 'Native GNOME Budget & Spike Alerts', 'Show GNOME notification banners on 80%/100% limits or token spikes');
        pagePanel.add(secGroup);
        window.add(pagePanel);

        // ============================================================
        // Page 3: Daemon Connection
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
