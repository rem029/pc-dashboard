// Shared block frame with tracked title, elided subtitle, hairline divider and overflow-safe scaling.
import QtQuick
import QtQuick.Layouts

Item {
    id: root

    default property alias content: bodyCol.data

    property string title: ""
    property string subtitle: ""
    property color accent: "#8fb3ff"
    property color textColor: "#e4e8f2"
    property color dimColor: Qt.rgba(textColor.r, textColor.g, textColor.b, 0.72)
    property color lineColor: Qt.rgba(textColor.r, textColor.g, textColor.b, 0.18)
    property string mode: "column"
    property bool showDivider: true
    property real unit: 1.0
    property bool centerBody: false

    readonly property bool boxed: mode === "row" || mode === "grid"
    readonly property int pad: boxed
        ? Math.max(8, Math.round(14 * Math.min(unit, 1.25)))
        : Math.max(5, Math.round(8 * Math.min(unit, 1.25)))
    readonly property real availW: Math.max(1, width - pad * 2)
    readonly property real availH: Math.max(1, height - pad * 2)
    readonly property real layoutW: boxed ? Math.max(availW, Math.round(248 * unit)) : availW
    readonly property real fitScale: boxed
        ? Math.min(1.0, availW / Math.max(1, frameCol.width), availH / Math.max(1, frameCol.implicitHeight))
        : 1.0

    Layout.fillWidth: true
    implicitHeight: frameCol.implicitHeight + pad * 2 + 4
    clip: boxed

    Rectangle {
        visible: root.mode === "column" && root.showDivider
        height: 1
        color: root.lineColor
        anchors {
            left: parent.left
            right: parent.right
            bottom: parent.bottom
            leftMargin: root.pad
            rightMargin: root.pad
        }
    }

    Rectangle {
        visible: root.mode === "row" && root.showDivider
        width: 1
        color: root.lineColor
        anchors {
            right: parent.right
            top: parent.top
            bottom: parent.bottom
            topMargin: Math.round(root.height * 0.06)
            bottomMargin: Math.round(root.height * 0.06)
        }
    }

    Rectangle {
        visible: root.mode === "grid" && root.showDivider
        anchors.fill: parent
        color: "transparent"
        border.width: 1
        border.color: root.lineColor
    }

    ColumnLayout {
        id: frameCol
        width: root.layoutW
        // Boxed and centred: the title stays on top, the two spacers centre the body below it.
        height: root.boxed && root.centerBody ? Math.max(implicitHeight, root.availH / root.fitScale) : implicitHeight
        spacing: Math.max(3, Math.round((root.boxed ? 6 : 4) * root.unit))
        x: root.pad + (root.boxed ? (root.availW - frameCol.width * root.fitScale) / 2 : 0)
        y: root.pad

        transform: Scale {
            origin.x: 0
            origin.y: 0
            xScale: root.fitScale
            yScale: root.fitScale
        }

        RowLayout {
            visible: root.title !== "" || root.subtitle !== ""
            Layout.fillWidth: true
            spacing: 8

            Text {
                renderType: Text.QtRendering // stays sharp when the block is scaled
                text: root.title
                color: root.accent
                font.family: "Noto Sans"
                font.weight: Font.Light
                font.pixelSize: Math.max(9, Math.round((root.boxed ? 17 : 13) * root.unit))
                font.letterSpacing: Math.round((root.boxed ? 5 : 4) * Math.min(root.unit, 1.25))
            }

            Text {
                renderType: Text.QtRendering // stays sharp when the block is scaled
                Layout.fillWidth: true
                horizontalAlignment: Text.AlignRight
                elide: Text.ElideRight
                maximumLineCount: 1
                text: root.subtitle.toUpperCase()
                color: root.dimColor
                font.family: "Noto Sans"
                font.weight: Font.Light
                font.pixelSize: Math.max(8, Math.round((root.boxed ? 12 : 10) * root.unit))
                font.letterSpacing: Math.round(2 * Math.min(root.unit, 1.2))
            }
        }

        Item { visible: root.boxed && root.centerBody; Layout.fillHeight: true }

        ColumnLayout {
            id: bodyCol
            Layout.fillWidth: true
            spacing: Math.max(2, Math.round((root.boxed ? 6 : 3) * root.unit))
        }

        Item { visible: root.boxed && root.centerBody; Layout.fillHeight: true }
    }
}
