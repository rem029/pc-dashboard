// Thin hairline progress bar for 0-100% capacity or usage ratios.
import QtQuick
import QtQuick.Layouts

Rectangle {
    id: root

    property real pct: 0
    property color accent: "#8fb3ff"
    property color trackColor: Qt.rgba(1, 1, 1, 0.18)
    property int barHeight: 2

    Layout.fillWidth: true
    implicitHeight: barHeight
    height: barHeight
    radius: barHeight / 2
    color: trackColor

    Rectangle {
        width: parent.width * Math.max(0, Math.min(1, isFinite(root.pct) ? root.pct / 100 : 0))
        height: parent.height
        radius: height / 2
        color: root.accent

        Behavior on width {
            NumberAnimation { duration: 350 }
        }
    }
}
