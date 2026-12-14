// Network block: total download and upload speed of all network cards (no per-app list; see the dashboard's Network page).
import QtQuick
import QtQuick.Layouts

Block {
    id: root

    property var net: null
    property bool masked: false

    readonly property int rowFont: Math.max(11, Math.round((boxed ? 30 : 18) * unit))

    // bytes per second -> "850 KB/s", "12.4 MB/s" (1000-based, like the drive sizes)
    function speed(v) {
        if (root.masked || v === null || v === undefined || typeof v !== "number" || !isFinite(v))
            return "—";
        if (v >= 1e9) return (v / 1e9).toFixed(1) + " GB/s";
        if (v >= 1e6) return (v / 1e6).toFixed(v >= 1e8 ? 0 : 1) + " MB/s";
        if (v >= 1e3) return Math.round(v / 1e3) + " KB/s";
        return Math.round(v) + " B/s";
    }

    title: "NETWORK"
    centerBody: boxed

    ValueRow {
        Layout.fillWidth: true
        label: "↓ Down"
        value: root.speed(root.net ? root.net.downBps : null)
        labelColor: root.dimColor
        valueColor: root.textColor
        pixelSize: root.rowFont
        wide: root.boxed
    }

    ValueRow {
        Layout.fillWidth: true
        label: "↑ Up"
        value: root.speed(root.net ? root.net.upBps : null)
        labelColor: root.dimColor
        valueColor: root.textColor
        pixelSize: root.rowFont
        wide: root.boxed
    }
}
