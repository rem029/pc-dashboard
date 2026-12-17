// Clock block showing current time in 12h or 24h format with a tracked uppercase date line.
import QtQuick
import QtQuick.Layouts

Block {
    id: root

    property bool clock24h: true
    property date now: new Date()

    centerBody: true

    Timer {
        interval: 1000
        repeat: true
        running: root.visible
        triggeredOnStart: true
        onTriggered: root.now = new Date()
    }

    ColumnLayout {
        Layout.fillWidth: true
        spacing: Math.max(2, Math.round(3 * root.unit))

        Text {
            renderType: Text.QtRendering // stays sharp when the block is scaled
            Layout.fillWidth: true
            horizontalAlignment: Text.AlignHCenter
            maximumLineCount: 1
            text: root.clock24h
                ? Qt.formatTime(root.now, "HH:mm")
                : Qt.formatTime(root.now, "hh:mm AP")
            color: root.textColor
            font.family: "Noto Sans"
            font.weight: Font.Light
            font.pixelSize: Math.max(18, Math.round((root.boxed ? 50 : 36) * root.unit))
        }

        Text {
            renderType: Text.QtRendering // stays sharp when the block is scaled
            Layout.fillWidth: true
            horizontalAlignment: Text.AlignHCenter
            elide: Text.ElideRight
            maximumLineCount: 1
            text: Qt.formatDate(root.now, "dddd · d MMMM").toUpperCase()
            color: root.dimColor
            font.family: "Noto Sans"
            font.weight: Font.Light
            font.pixelSize: Math.max(8, Math.round((root.boxed ? 13 : 11) * root.unit))
            font.letterSpacing: Math.round(2.5 * Math.min(root.unit, 1.25))
        }
    }
}
