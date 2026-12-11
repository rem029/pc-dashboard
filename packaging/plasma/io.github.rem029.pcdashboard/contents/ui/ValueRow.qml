// Single metric row with a tracked uppercase label that elides and a right-aligned light value.
import QtQuick
import QtQuick.Layouts

RowLayout {
    id: root

    property string label: ""
    property string value: "—"
    property color labelColor: "#a9b0c4"
    property color valueColor: "#e4e8f2"
    property int pixelSize: 18
    property bool wide: false

    Layout.fillWidth: true
    spacing: Math.max(6, Math.round(pixelSize * 0.4))

    Text {
        renderType: Text.QtRendering // stays sharp when the block is scaled
        Layout.fillWidth: true
        Layout.minimumWidth: Math.max(24, Math.round(root.pixelSize * 1.4))
        elide: Text.ElideRight
        maximumLineCount: 1
        text: root.label.toUpperCase()
        color: root.labelColor
        font.family: "Noto Sans"
        font.weight: Font.Light
        font.pixelSize: Math.max(8, Math.round(root.pixelSize * (root.wide ? 0.66 : 0.61)))
        font.letterSpacing: root.wide ? 2.2 : 1.8
    }

    Text {
        renderType: Text.QtRendering // stays sharp when the block is scaled
        Layout.alignment: Qt.AlignRight | Qt.AlignBaseline
        horizontalAlignment: Text.AlignRight
        maximumLineCount: 1
        text: root.value
        color: root.valueColor
        font.family: "Noto Sans"
        font.weight: Font.Light
        font.pixelSize: Math.max(10, root.pixelSize)
    }
}
