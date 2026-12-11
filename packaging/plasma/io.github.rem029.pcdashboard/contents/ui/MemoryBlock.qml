// Memory block showing used, free and total RAM in GB with optional 60s usage chart.
import QtQuick
import QtQuick.Layouts

Block {
    id: root

    property var mem: null
    property var history: []
    property int historyRev: 0
    property bool showGraphs: true
    property bool masked: false

    function hasNum(v) {
        return !root.masked && v !== null && v !== undefined && typeof v === "number" && isFinite(v);
    }

    function fmtGb(v) {
        return v >= 100 ? String(Math.round(v)) : Number(v).toFixed(1);
    }

    readonly property bool hasUsed: hasNum(mem ? mem.usedGb : null)
    readonly property bool hasTotal: hasNum(mem ? mem.totalGb : null)
    readonly property string usedDigits: hasUsed ? fmtGb(mem.usedGb) : "—"
    readonly property string usedText: hasUsed ? fmtGb(mem.usedGb) + " GB" : "—"
    readonly property string totalText: hasTotal ? fmtGb(mem.totalGb) + " GB" : "—"
    readonly property string freeText: (hasUsed && hasTotal)
        ? fmtGb(Math.max(0, mem.totalGb - mem.usedGb)) + " GB"
        : "—"
    readonly property real usedPct: (hasUsed && hasTotal && mem.totalGb > 0)
        ? (100 * mem.usedGb / mem.totalGb)
        : 0
    readonly property int rowFont: Math.max(11, Math.round((boxed ? 23 : 18) * unit))

    title: "MEMORY"
    subtitle: hasTotal ? totalText : ""
    centerBody: boxed && !showGraphs

    BigValue {
        visible: root.boxed
        text: root.usedDigits
        caption: root.hasUsed ? "GB USED" : ""
        color: root.textColor
        captionColor: root.dimColor
        pixelSize: Math.max(20, Math.round(54 * root.unit))
    }

    History {
        visible: root.showGraphs
        samples: root.history
        rev: root.historyRev
        accent: root.accent
        lineColor: root.lineColor
        Layout.preferredHeight: root.boxed
            ? Math.max(Math.round(36 * root.unit), Math.round(root.availH - 144 * root.unit))
            : Math.max(26, Math.round(44 * root.unit))
    }

    Bar {
        visible: !root.showGraphs
        pct: root.usedPct
        accent: root.accent
        trackColor: root.lineColor
        barHeight: root.boxed ? 3 : 2
    }

    ValueRow {
        visible: !root.boxed
        label: "Used"
        value: root.usedText
        labelColor: root.dimColor
        valueColor: root.textColor
        pixelSize: root.rowFont
    }

    ValueRow {
        label: "Free"
        value: root.freeText
        labelColor: root.dimColor
        valueColor: root.textColor
        pixelSize: root.rowFont
        wide: root.boxed
    }

    ValueRow {
        visible: !root.boxed || !root.showGraphs
        label: "Total"
        value: root.totalText
        labelColor: root.dimColor
        valueColor: root.textColor
        pixelSize: root.rowFont
        wide: root.boxed
    }
}
