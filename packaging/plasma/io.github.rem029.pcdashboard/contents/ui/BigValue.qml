// Large light-weight headline figure for wide and grid blocks, with an optional small unit caption.
import QtQuick
import QtQuick.Layouts

RowLayout {
    id: root

    property string text: "—"
    property string caption: ""
    property color color: "#e4e8f2"
    property color captionColor: "#a9b0c4"
    property int pixelSize: 52

    spacing: Math.max(4, Math.round(pixelSize * 0.14))

    Text {
        renderType: Text.QtRendering // stays sharp when the block is scaled
        text: root.text
        color: root.color
        font.family: "Noto Sans"
        font.weight: Font.Light
        font.pixelSize: Math.max(14, root.pixelSize)
        maximumLineCount: 1
    }

    Text {
        renderType: Text.QtRendering // stays sharp when the block is scaled
        visible: root.caption !== ""
        Layout.alignment: Qt.AlignBottom
        bottomPadding: Math.max(2, Math.round(root.pixelSize * 0.15))
        text: root.caption.toUpperCase()
        color: root.captionColor
        font.family: "Noto Sans"
        font.weight: Font.Light
        font.pixelSize: Math.max(8, Math.round(root.pixelSize * 0.24))
        font.letterSpacing: 2.2
        maximumLineCount: 1
    }
}
