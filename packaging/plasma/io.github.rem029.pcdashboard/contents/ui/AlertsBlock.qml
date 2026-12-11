// Alerts block listing each firing alert in the warning colour, or "No alerts" in grid layout.
import QtQuick
import QtQuick.Layouts

Block {
    id: root

    property var alerts: []
    readonly property int alertCount: alerts ? alerts.length : 0
    readonly property color warningColor: "#d8b26e"

    title: "ALERTS"
    subtitle: alertCount > 0 ? (alertCount + " FIRING") : ""
    centerBody: boxed && alertCount === 0

    Text {
        renderType: Text.QtRendering // stays sharp when the block is scaled
        visible: root.alertCount === 0
        Layout.fillWidth: true
        horizontalAlignment: root.boxed ? Text.AlignHCenter : Text.AlignLeft
        text: "No alerts"
        color: root.dimColor
        font.family: "Noto Sans"
        font.weight: Font.Light
        font.pixelSize: Math.max(11, Math.round((root.boxed ? 20 : 15) * root.unit))
    }

    Repeater {
        model: root.alertCount

        ColumnLayout {
            required property int index
            readonly property var item: (root.alerts && index < root.alerts.length) ? root.alerts[index] : null

            Layout.fillWidth: true
            Layout.topMargin: index > 0 ? Math.max(4, Math.round(5 * root.unit)) : 0
            spacing: 2

            Text {
                renderType: Text.QtRendering // stays sharp when the block is scaled
                Layout.fillWidth: true
                Layout.preferredWidth: root.layoutW
                Layout.maximumWidth: root.layoutW
                elide: Text.ElideRight
                maximumLineCount: 1
                text: item && item.title ? String(item.title) : ""
                color: root.warningColor
                font.family: "Noto Sans"
                font.weight: Font.Medium
                font.pixelSize: Math.max(10, Math.round((root.boxed ? 17 : 14) * root.unit))
            }

            Text {
                renderType: Text.QtRendering // stays sharp when the block is scaled
                visible: item !== null && item.text !== undefined && String(item.text) !== ""
                Layout.fillWidth: true
                Layout.preferredWidth: root.layoutW
                Layout.maximumWidth: root.layoutW
                wrapMode: Text.WordWrap
                // Column: always two lines high, so the column's width can't change its own height.
                maximumLineCount: root.boxed ? 6 : 2
                elide: Text.ElideRight
                Layout.preferredHeight: root.boxed ? implicitHeight : Math.ceil(font.pixelSize * 2.9)
                text: item && item.text ? String(item.text) : ""
                color: root.warningColor
                font.family: "Noto Sans"
                font.weight: Font.Light
                font.pixelSize: Math.max(9, Math.round((root.boxed ? 14 : 12) * root.unit))
            }
        }
    }
}
