// CPU block showing usage, temperature, clock speed, package power and optional 60s history chart.
import QtQuick
import QtQuick.Layouts

Block {
    id: root

    property var cpu: null
    property var history: []
    property int historyRev: 0
    property bool showGraphs: true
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

    function tempColor(t) {
        if (!hasNum(t))
            return root.textColor;
        return t >= 85 ? "#e06c75" : (t >= 70 ? "#d8b26e" : root.textColor);
    }

    title: "CPU"
    subtitle: shortName(cpu ? cpu.name : "")
    centerBody: boxed && !showGraphs

    readonly property string usageCompact: hasNum(cpu ? cpu.usage : null) ? Math.round(cpu.usage) + " %" : "—"
    readonly property string usageWide: hasNum(cpu ? cpu.usage : null) ? Math.round(cpu.usage) + "%" : "—"
    readonly property string tempCompact: hasNum(cpu ? cpu.temp : null) ? Math.round(cpu.temp) + " °C" : "—"
    readonly property string tempWide: hasNum(cpu ? cpu.temp : null) ? Math.round(cpu.temp) + "°" : "—"
    readonly property string clockText: hasNum(cpu ? cpu.mhz : null) ? Math.round(cpu.mhz) + " MHz" : "—"
    readonly property string powerText: hasNum(cpu ? cpu.watts : null) ? Number(cpu.watts).toFixed(1) + " W" : "—"
    readonly property color currentTempColor: tempColor(cpu ? cpu.temp : null)
    readonly property int rowFont: Math.max(11, Math.round((boxed ? 23 : 18) * unit))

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
            ? Math.max(Math.round(36 * root.unit), Math.round(root.availH - 176 * root.unit))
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
        label: "Temp"
        value: root.tempCompact
        labelColor: root.dimColor
        valueColor: root.currentTempColor
        pixelSize: root.rowFont
    }
}
