// GPU block showing usage, edge or hotspot temperature, clock, power, VRAM and optional 60s history chart.
import QtQuick
import QtQuick.Layouts

Block {
    id: root

    property var gpu: null
    property var history: []
    property int historyRev: 0
    property bool showGraphs: true
    property string tempSource: "edge"
    property bool masked: false

    function hasNum(v) {
        return !root.masked && v !== null && v !== undefined && typeof v === "number" && isFinite(v);
    }

    function shortName(s) {
        if (!s)
            return "";
        var str = String(s);
        var idx = str.indexOf(" (");
        return (idx >= 0 ? str.slice(0, idx) : str).trim();
    }

    function fmtGb(v) {
        return v >= 100 ? String(Math.round(v)) : Number(v).toFixed(1);
    }

    function tempColor(t) {
        if (!hasNum(t))
            return root.textColor;
        return t >= 85 ? "#e06c75" : (t >= 70 ? "#d8b26e" : root.textColor);
    }

    title: "GPU"
    subtitle: shortName(gpu ? gpu.name : "")
    centerBody: boxed && !showGraphs

    readonly property var chosenTemp: tempSource === "hotspot"
        ? (gpu ? gpu.hotspot : null)
        : (gpu ? gpu.temp : null)
    readonly property string usageCompact: hasNum(gpu ? gpu.usage : null) ? Math.round(gpu.usage) + " %" : "—"
    readonly property string usageWide: hasNum(gpu ? gpu.usage : null) ? Math.round(gpu.usage) + "%" : "—"
    readonly property string tempCompact: hasNum(chosenTemp) ? Math.round(chosenTemp) + " °C" : "—"
    readonly property string tempWide: hasNum(chosenTemp) ? Math.round(chosenTemp) + "°" : "—"
    readonly property string clockText: hasNum(gpu ? gpu.mhz : null) ? Math.round(gpu.mhz) + " MHz" : "—"
    readonly property string powerText: hasNum(gpu ? gpu.watts : null) ? Number(gpu.watts).toFixed(1) + " W" : "—"
    readonly property string vramText: (gpu && hasNum(gpu.vramUsedGb) && hasNum(gpu.vramTotalGb))
        ? (fmtGb(gpu.vramUsedGb) + " / " + fmtGb(gpu.vramTotalGb) + " GB")
        : "—"
    readonly property color currentTempColor: tempColor(chosenTemp)
    readonly property int rowFont: Math.max(11, Math.round((boxed ? 22 : 18) * unit))

    RowLayout {
        visible: root.boxed
        Layout.fillWidth: true

        BigValue {
            text: root.usageWide
            color: root.textColor
            pixelSize: Math.max(20, Math.round(54 * root.unit))
        }

        Item { Layout.fillWidth: true }

        BigValue {
            text: root.tempWide
            color: root.currentTempColor
            pixelSize: Math.max(20, Math.round(54 * root.unit))
        }
    }

    ValueRow {
        visible: !root.boxed
        label: "Usage"
        value: root.usageCompact
        labelColor: root.dimColor
        valueColor: root.textColor
        pixelSize: root.rowFont
    }

    History {
        visible: root.showGraphs
        samples: root.history
        rev: root.historyRev
        accent: root.accent
        lineColor: root.lineColor
        Layout.preferredHeight: root.boxed
            ? Math.max(Math.round(34 * root.unit), Math.round(root.availH - 208 * root.unit))
            : Math.max(26, Math.round(44 * root.unit))
    }

    ValueRow {
        label: "Clock"
        value: root.clockText
        labelColor: root.dimColor
        valueColor: root.textColor
        pixelSize: root.rowFont
        wide: root.boxed
    }

    ValueRow {
        label: "Power"
        value: root.powerText
        labelColor: root.dimColor
        valueColor: root.textColor
        pixelSize: root.rowFont
        wide: root.boxed
    }

    ValueRow {
        visible: !root.boxed
        label: root.tempSource === "hotspot" ? "Hotspot" : "Temp"
        value: root.tempCompact
        labelColor: root.dimColor
        valueColor: root.currentTempColor
        pixelSize: root.rowFont
    }

    ValueRow {
        label: "VRAM"
        value: root.vramText
        labelColor: root.dimColor
        valueColor: root.textColor
        pixelSize: root.rowFont
        wide: root.boxed
    }
}
