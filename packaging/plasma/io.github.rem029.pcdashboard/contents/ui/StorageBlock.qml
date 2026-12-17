// Storage block displaying any number of drives with capacity bars, used/free GB and temperatures.
import QtQuick
import QtQuick.Layouts

Block {
    id: root

    property var drives: []
    property bool masked: false

    readonly property int driveCount: drives ? drives.length : 0
    readonly property int rowFont: {
        var base = boxed ? (driveCount <= 2 ? 21 : 17) : 17;
        return Math.max(10, Math.round(base * unit));
    }

    function hasNum(v) {
        return !root.masked && v !== null && v !== undefined && typeof v === "number" && isFinite(v);
    }

    function fmtGb(v) {
        return v >= 100 ? String(Math.round(v)) : Number(v).toFixed(1);
    }

    function tempColor(t) {
        if (!hasNum(t))
            return root.textColor;
        return t >= 85 ? "#e06c75" : (t >= 70 ? "#d8b26e" : root.textColor);
    }

    title: "STORAGE"
    subtitle: boxed ? "USED / TOTAL" : ""
    centerBody: boxed

    Repeater {
        model: root.driveCount

        ColumnLayout {
            id: driveRow
            required property int index
            readonly property var drive: (root.drives && index < root.drives.length) ? root.drives[index] : null
            readonly property bool hasUsed: drive !== null && root.hasNum(drive.usedGb)
            readonly property bool hasTotal: drive !== null && root.hasNum(drive.totalGb)
            readonly property bool hasCap: hasUsed && hasTotal && drive.totalGb > 0

            Layout.fillWidth: true
            Layout.topMargin: index > 0 ? Math.max(4, Math.round(6 * root.unit)) : 0
            spacing: Math.max(2, Math.round(3 * root.unit))

            RowLayout {
                Layout.fillWidth: true
                spacing: 8

                Text {
                    renderType: Text.QtRendering // stays sharp when the block is scaled
                    Layout.fillWidth: true
                    Layout.minimumWidth: Math.max(30, Math.round(root.rowFont * 1.6))
                    elide: Text.ElideRight
                    maximumLineCount: 1
                    text: (driveRow.drive && driveRow.drive.name ? String(driveRow.drive.name) : "").toUpperCase()
                    color: root.textColor // the drive name is the main label here, so full colour and size
                    font.family: "Noto Sans"
                    font.weight: Font.Normal
                    font.pixelSize: Math.max(10, Math.round(root.rowFont * 0.9))
                    font.letterSpacing: 1.2
                }

                Text {
                    renderType: Text.QtRendering // stays sharp when the block is scaled
                    Layout.alignment: Qt.AlignRight | Qt.AlignBaseline
                    maximumLineCount: 1
                    text: (driveRow.drive && root.hasNum(driveRow.drive.temp)) ? Math.round(driveRow.drive.temp) + " °C" : "—"
                    color: root.tempColor(driveRow.drive ? driveRow.drive.temp : null)
                    font.family: "Noto Sans"
                    font.weight: Font.Light
                    font.pixelSize: root.rowFont
                }
            }

            Bar {
                visible: driveRow.hasCap || root.masked
                pct: driveRow.hasCap ? (100 * driveRow.drive.usedGb / driveRow.drive.totalGb) : 0
                accent: root.accent
                trackColor: root.lineColor
                barHeight: root.boxed ? 3 : 2
            }

            ValueRow {
                visible: driveRow.hasCap || root.masked   // a drive without a mounted file system has no space to show
                label: driveRow.hasCap
                    ? ("Free " + root.fmtGb(Math.max(0, driveRow.drive.totalGb - driveRow.drive.usedGb)) + " GB")
                    : "Free"
                value: driveRow.hasCap
                    ? (root.fmtGb(driveRow.drive.usedGb) + " / " + root.fmtGb(driveRow.drive.totalGb) + " GB")
                    : "—"
                labelColor: root.dimColor
                valueColor: root.textColor
                pixelSize: Math.max(10, Math.round(root.rowFont * 0.94))
                wide: root.boxed
            }
        }
    }
}
