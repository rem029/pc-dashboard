// Picture block rotating through GIF, PNG and JPG files in pictureFolder every 30 seconds.
import QtQuick
import QtQuick.Layouts
import QtCore
import Qt.labs.folderlistmodel

Item {
    id: root

    property string pictureFolder: ""
    property color textColor: "#e4e8f2"
    property color dimColor: Qt.rgba(textColor.r, textColor.g, textColor.b, 0.72)
    property color lineColor: Qt.rgba(textColor.r, textColor.g, textColor.b, 0.18)
    property string mode: "column"
    property bool showDivider: true
    property real unit: 1.0

    readonly property bool boxed: mode === "row" || mode === "grid"
    readonly property int pad: boxed
        ? Math.max(6, Math.round(10 * Math.min(unit, 1.25)))
        : Math.max(4, Math.round(8 * Math.min(unit, 1.25)))

    property int currentIndex: 0

    readonly property int safeIndex: folderModel.count > 0 ? (currentIndex % folderModel.count) : 0
    readonly property url currentUrl: folderModel.count > 0 ? folderModel.get(safeIndex, "fileUrl") : ""
    readonly property string currentName: folderModel.count > 0 ? String(folderModel.get(safeIndex, "fileName") || "") : ""
    readonly property bool isGif: /\.gif$/i.test(currentName)

    function toFolderUrl(rawPath) {
        var p = String(rawPath || "").trim();
        if (!p)
            return "";
        if (p.indexOf("file://") === 0)
            return p;
        if (p === "~" || p.indexOf("~/") === 0) {
            var homeUrl = String(StandardPaths.writableLocation(StandardPaths.HomeLocation));
            var rest = p.slice(1).split("/").map(encodeURIComponent).join("/");
            return homeUrl + rest;
        }
        if (p.indexOf("/") === 0)
            return "file://" + p.split("/").map(encodeURIComponent).join("/");
        return Qt.resolvedUrl(p);
    }

    onPictureFolderChanged: currentIndex = 0

    Layout.fillWidth: true
    implicitHeight: Math.max(96, Math.round(160 * unit))
    clip: true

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

    FolderListModel {
        id: folderModel
        folder: root.toFolderUrl(root.pictureFolder)
        nameFilters: ["*.gif", "*.GIF", "*.png", "*.PNG", "*.jpg", "*.JPG", "*.jpeg", "*.JPEG"]
        showDirs: false
    }

    Timer {
        interval: 30000
        repeat: true
        running: root.visible && folderModel.count > 1
        onTriggered: {
            if (folderModel.count > 0)
                root.currentIndex = (root.currentIndex + 1) % folderModel.count;
        }
    }

    AnimatedImage {
        visible: root.isGif && folderModel.count > 0
        anchors {
            fill: parent
            margins: root.pad
        }
        source: root.isGif ? root.currentUrl : ""
        fillMode: Image.PreserveAspectFit
        smooth: true
        cache: false
        playing: visible && root.visible
        speed: /slow|earth/i.test(root.currentName) ? 0.33 : 1.0
    }

    Image {
        visible: !root.isGif && folderModel.count > 0
        anchors {
            fill: parent
            margins: root.pad
        }
        source: !root.isGif ? root.currentUrl : ""
        fillMode: Image.PreserveAspectFit
        smooth: true
        cache: false
        asynchronous: true
    }
}
