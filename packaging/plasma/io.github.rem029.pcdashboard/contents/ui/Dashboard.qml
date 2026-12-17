// Pure-QtQuick dashboard view supporting column, row, grid and auto layouts with overflow-safe scaling.
import QtQuick
import QtQuick.Layouts

Rectangle {
    id: root

    property var reply: null
    property string feedState: "setup"
    property string message: ""
    property var cpuHistory: []
    property var gpuHistory: []
    property var memHistory: []
    property int historyRev: 0
    property string layoutMode: "auto"
    property string blocks: "cpu,gpu,memory,fans,storage,network,alerts,clock,picture"
    property bool showGraphs: true
    property int textScale: 100
    property color accent: "#8fb3ff"
    property color textColor: "#e4e8f2"
    property int backgroundOpacity: 100
    property string pictureFolder: ""
    property int gridColumns: 0
    property bool clock24h: true
    property bool clockFooter: false // clock as one line under all blocks instead of its own block
    property string gpuTempSource: "edge"

    readonly property color dimColor: Qt.rgba(textColor.r, textColor.g, textColor.b, 0.72)
    readonly property color lineColor: Qt.rgba(textColor.r, textColor.g, textColor.b, 0.18)
    readonly property real clampedBgAlpha: Math.max(0, Math.min(1, backgroundOpacity / 100))
    readonly property real wantedScale: Math.max(0.5, Math.min(2.0, textScale / 100))
    readonly property bool isLive: feedState === "ok"
    readonly property bool maskNumbers: feedState === "offline" || feedState === "stale" || feedState === "unreachable"

    readonly property string effectiveLayout: {
        if (layoutMode === "column" || layoutMode === "row" || layoutMode === "grid")
            return layoutMode;
        if (width > height * 2)
            return "row";
        if (width >= 700)
            return "grid";
        return "column";
    }

    readonly property string activeBlocksKey: {
        if (!reply)
            return "";
        var raw = blocks ? blocks.split(",") : [];
        var seen = {};
        var out = [];
        var hasPicture = String(pictureFolder || "").trim() !== "";
        for (var i = 0; i < raw.length; i++) {
            var name = raw[i].trim();
            if (!name || seen[name])
                continue;
            seen[name] = true;

            if (name === "cpu") {
                if (reply.cpu !== null && reply.cpu !== undefined)
                    out.push(name);
            } else if (name === "gpu") {
                if (reply.gpu !== null && reply.gpu !== undefined)
                    out.push(name);
            } else if (name === "memory") {
                if (reply.mem !== null && reply.mem !== undefined)
                    out.push(name);
            } else if (name === "fans") {
                if (reply.fans && reply.fans.length > 0)
                    out.push(name);
            } else if (name === "storage") {
                if (reply.drives && reply.drives.length > 0)
                    out.push(name);
            } else if (name === "network") {
                // with the footer on, network speed goes in the footer line instead of its own block
                if (!clockFooter && reply.net !== null && reply.net !== undefined)
                    out.push(name);
            } else if (name === "alerts") {
                if (effectiveLayout === "grid" || (reply.alerts && reply.alerts.length > 0))
                    out.push(name);
            } else if (name === "clock") {
                if (!clockFooter)
                    out.push(name);
            } else if (name === "picture") {
                if (hasPicture)
                    out.push(name);
            }
        }
        return out.join(",");
    }

    readonly property var activeBlocks: activeBlocksKey !== "" ? activeBlocksKey.split(",") : []
    readonly property var blockNames: (blocks || "").split(",").map(function (b) { return b.trim(); })
    readonly property bool footerNet: clockFooter && !!reply && !!reply.net && blockNames.indexOf("network") >= 0
    readonly property bool showFooter: clockFooter && !!reply && (blockNames.indexOf("clock") >= 0 || footerNet)

    // bytes per second -> "850 KB/s", "12.4 MB/s" (same as NetworkBlock)
    function speed(v) {
        if (maskNumbers || v === null || v === undefined || typeof v !== "number" || !isFinite(v))
            return "—";
        if (v >= 1e9) return (v / 1e9).toFixed(1) + " GB/s";
        if (v >= 1e6) return (v / 1e6).toFixed(v >= 1e8 ? 0 : 1) + " MB/s";
        if (v >= 1e3) return Math.round(v / 1e3) + " KB/s";
        return Math.round(v) + " B/s";
    }
    property date now: new Date()

    Timer {
        interval: 1000
        repeat: true
        running: root.showFooter
        triggeredOnStart: true
        onTriggered: root.now = new Date()
    }
    readonly property bool showOnlyMessage: !reply || (activeBlocks.length === 0 && !isLive)
    readonly property bool showTopBanner: !showOnlyMessage && !isLive && message !== ""
    readonly property int outerPad: Math.max(4, Math.round(Math.min(width, height) * 0.02))

    color: Qt.rgba(1 / 255, 1 / 255, 2 / 255, clampedBgAlpha)
    clip: true

    Item {
        id: emptyMessageWrap
        visible: root.showOnlyMessage
        anchors {
            fill: parent
            margins: Math.max(10, root.outerPad * 2)
        }

        readonly property real msgFit: Math.min(1.0, height / Math.max(1, centerMsg.implicitHeight))

        Text {
            renderType: Text.QtRendering // stays sharp when the block is scaled
            id: centerMsg
            width: emptyMessageWrap.width
            y: (emptyMessageWrap.height - implicitHeight * emptyMessageWrap.msgFit) / 2
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
            text: root.message
            color: root.textColor
            font.family: "Noto Sans"
            font.weight: Font.Light
            font.pixelSize: Math.max(12, Math.min(24, Math.round(Math.min(root.width, root.height) * 0.055 * root.wantedScale)))

            transform: Scale {
                origin.x: centerMsg.width / 2
                origin.y: 0
                xScale: emptyMessageWrap.msgFit
                yScale: emptyMessageWrap.msgFit
            }
        }
    }

    Item {
        id: topBanner
        visible: root.showTopBanner
        anchors {
            top: parent.top
            left: parent.left
            right: parent.right
        }
        height: visible ? (bannerText.implicitHeight + 14) : 0

        Text {
            renderType: Text.QtRendering // stays sharp when the block is scaled
            id: bannerText
            anchors {
                left: parent.left
                right: parent.right
                top: parent.top
                leftMargin: 12
                rightMargin: 12
                topMargin: 6
            }
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
            text: root.message
            color: "#d8b26e"
            font.family: "Noto Sans"
            font.weight: Font.Normal
            font.pixelSize: Math.max(11, Math.min(18, Math.round(13 * root.wantedScale)))
        }

        Rectangle {
            height: 1
            color: root.lineColor
            anchors {
                left: parent.left
                right: parent.right
                bottom: parent.bottom
                leftMargin: 8
                rightMargin: 8
            }
        }
    }

    Item {
        id: viewport
        visible: !root.showOnlyMessage && root.activeBlocks.length > 0
        opacity: root.isLive ? 1.0 : 0.35
        anchors {
            top: topBanner.visible ? topBanner.bottom : parent.top
            left: parent.left
            right: parent.right
            bottom: footer.visible ? footer.top : parent.bottom
            margins: root.outerPad
        }

        readonly property int blockCount: Math.max(1, root.activeBlocks.length)
        readonly property real colUnit: Math.max(0.65, Math.min(2.2, width / 284)) * root.wantedScale

        readonly property real rowCellW: width / blockCount
        readonly property real rowCellH: height
        readonly property real rowUnit: Math.max(0.45, Math.min(2.5, Math.min(rowCellW / 310, rowCellH / 435))) * root.wantedScale

        readonly property int cols: root.gridColumns > 0
            ? root.gridColumns
            : Math.max(1, Math.min(blockCount, Math.round(width / 320)))
        readonly property int rows: Math.max(1, Math.ceil(blockCount / cols))
        readonly property int gridGap: 8
        readonly property real gridCellW: Math.max(1, (width - (cols - 1) * gridGap) / cols)
        readonly property real gridCellH: Math.max(1, (height - (rows - 1) * gridGap) / rows)
        readonly property real gridUnit: Math.max(0.45, Math.min(2.5, Math.min(gridCellW / 310, gridCellH / 320))) * root.wantedScale

        ColumnLayout {
            id: colContainer
            visible: root.effectiveLayout === "column"
            // Too high: shrink everything, and widen the column by the same factor so it still fills the widget.
            readonly property real heightFit: Math.min(1.0, viewport.height / Math.max(1, implicitHeight))
            readonly property real colFit: viewport.width / Math.max(1, width)
            width: Math.max(viewport.width / heightFit, 220 * viewport.colUnit)
            spacing: Math.max(2, Math.round(4 * viewport.colUnit))

            transform: Scale {
                origin.x: 0
                origin.y: 0
                xScale: colContainer.colFit
                yScale: colContainer.colFit
            }

            Repeater {
                model: root.effectiveLayout === "column" ? root.activeBlocks : []

                BlockSlot {
                    required property int index
                    required property string modelData

                    Layout.fillWidth: true
                    blockId: modelData
                    mode: "column"
                    showDivider: index < root.activeBlocks.length - 1
                    unit: viewport.colUnit
                }
            }
        }

        Item {
            id: boxedContainer
            visible: root.effectiveLayout === "row" || root.effectiveLayout === "grid"
            anchors.fill: parent

            Repeater {
                model: (root.effectiveLayout === "row" || root.effectiveLayout === "grid") ? root.activeBlocks : []

                BlockSlot {
                    required property int index
                    required property string modelData

                    readonly property bool isRow: root.effectiveLayout === "row"
                    readonly property int gridCol: index % viewport.cols
                    readonly property int gridRow: Math.floor(index / viewport.cols)

                    x: isRow ? (index * viewport.rowCellW) : (gridCol * (viewport.gridCellW + viewport.gridGap))
                    y: isRow ? 0 : (gridRow * (viewport.gridCellH + viewport.gridGap))
                    width: isRow ? viewport.rowCellW : viewport.gridCellW
                    height: isRow ? viewport.rowCellH : viewport.gridCellH

                    blockId: modelData
                    mode: root.effectiveLayout
                    showDivider: isRow ? (index < root.activeBlocks.length - 1) : true
                    unit: isRow ? viewport.rowUnit : viewport.gridUnit
                }
            }
        }
    }

    // Clock footer: time + date on one line along the bottom (setting "clockFooter").
    Item {
        id: footer
        visible: root.showFooter && !root.showOnlyMessage
        readonly property int timePx: Math.max(14, Math.min(60, Math.round(Math.min(root.width, root.height) * 0.08 * root.wantedScale)))
        height: visible ? timePx * 1.45 : 0
        anchors {
            left: parent.left
            right: parent.right
            bottom: parent.bottom
            leftMargin: root.outerPad
            rightMargin: root.outerPad
        }

        Rectangle {
            height: 1
            color: root.lineColor
            anchors { left: parent.left; right: parent.right; top: parent.top }
        }

        // time on the left edge, network speed in the middle, date on the right edge
        Text {
                renderType: Text.QtRendering // stays sharp when the block is scaled
                visible: root.footerNet
                anchors.centerIn: parent
                text: "↓ " + root.speed(root.reply && root.reply.net ? root.reply.net.downBps : null)
                    + "     ↑ " + root.speed(root.reply && root.reply.net ? root.reply.net.upBps : null)
                color: root.textColor
                font.family: "Noto Sans"
                font.weight: Font.Light
                font.pixelSize: Math.max(10, Math.round(footer.timePx * 0.62))
        }

        Text {
                visible: root.blockNames.indexOf("clock") >= 0
                renderType: Text.QtRendering // stays sharp when the block is scaled
                anchors { left: parent.left; verticalCenter: parent.verticalCenter }
                text: root.clock24h ? Qt.formatTime(root.now, "HH:mm") : Qt.formatTime(root.now, "hh:mm AP")
                color: root.textColor
                font.family: "Noto Sans"
                font.weight: Font.Light
                font.pixelSize: footer.timePx
        }

        Text {
                renderType: Text.QtRendering // stays sharp when the block is scaled
                visible: root.blockNames.indexOf("clock") >= 0
                anchors { right: parent.right; verticalCenter: parent.verticalCenter }
                text: Qt.formatDate(root.now, "dddd · d MMMM").toUpperCase()
                color: root.dimColor
                font.family: "Noto Sans"
                font.weight: Font.Light
                font.pixelSize: Math.max(10, Math.round(footer.timePx * 0.5))
                font.letterSpacing: Math.round(footer.timePx * 0.08)
        }
    }

    component BlockSlot: Item {
        id: slot

        property string blockId: ""
        property string mode: "column"
        property bool showDivider: true
        property real unit: 1.0

        implicitWidth: loader.item ? loader.item.implicitWidth : 0
        implicitHeight: loader.item ? loader.item.implicitHeight : 0

        Loader {
            id: loader
            anchors.fill: parent
            sourceComponent: {
                if (slot.blockId === "cpu") return cpuComp;
                if (slot.blockId === "gpu") return gpuComp;
                if (slot.blockId === "memory") return memComp;
                if (slot.blockId === "fans") return fansComp;
                if (slot.blockId === "storage") return storageComp;
                if (slot.blockId === "network") return netComp;
                if (slot.blockId === "alerts") return alertsComp;
                if (slot.blockId === "clock") return clockComp;
                if (slot.blockId === "picture") return pictureComp;
                return null;
            }
        }

        Component {
            id: cpuComp
            CpuBlock {
                cpu: root.reply ? root.reply.cpu : null
                history: root.cpuHistory
                historyRev: root.historyRev
                showGraphs: root.showGraphs
                masked: root.maskNumbers
                accent: root.accent
                textColor: root.textColor
                dimColor: root.dimColor
                lineColor: root.lineColor
                mode: slot.mode
                showDivider: slot.showDivider
                unit: slot.unit
            }
        }

        Component {
            id: gpuComp
            GpuBlock {
                gpu: root.reply ? root.reply.gpu : null
                history: root.gpuHistory
                historyRev: root.historyRev
                showGraphs: root.showGraphs
                tempSource: root.gpuTempSource
                masked: root.maskNumbers
                accent: root.accent
                textColor: root.textColor
                dimColor: root.dimColor
                lineColor: root.lineColor
                mode: slot.mode
                showDivider: slot.showDivider
                unit: slot.unit
            }
        }

        Component {
            id: memComp
            MemoryBlock {
                mem: root.reply ? root.reply.mem : null
                history: root.memHistory
                historyRev: root.historyRev
                showGraphs: root.showGraphs
                masked: root.maskNumbers
                accent: root.accent
                textColor: root.textColor
                dimColor: root.dimColor
                lineColor: root.lineColor
                mode: slot.mode
                showDivider: slot.showDivider
                unit: slot.unit
            }
        }

        Component {
            id: fansComp
            FansBlock {
                fans: root.reply && root.reply.fans ? root.reply.fans : []
                masked: root.maskNumbers
                accent: root.accent
                textColor: root.textColor
                dimColor: root.dimColor
                lineColor: root.lineColor
                mode: slot.mode
                showDivider: slot.showDivider
                unit: slot.unit
            }
        }

        Component {
            id: netComp
            NetworkBlock {
                net: root.reply ? root.reply.net : null
                masked: root.maskNumbers
                accent: root.accent
                textColor: root.textColor
                dimColor: root.dimColor
                lineColor: root.lineColor
                mode: slot.mode
                showDivider: slot.showDivider
                unit: slot.unit
            }
        }

        Component {
            id: storageComp
            StorageBlock {
                drives: root.reply && root.reply.drives ? root.reply.drives : []
                masked: root.maskNumbers
                accent: root.accent
                textColor: root.textColor
                dimColor: root.dimColor
                lineColor: root.lineColor
                mode: slot.mode
                showDivider: slot.showDivider
                unit: slot.unit
            }
        }

        Component {
            id: alertsComp
            AlertsBlock {
                alerts: root.reply && root.reply.alerts ? root.reply.alerts : []
                accent: root.accent
                textColor: root.textColor
                dimColor: root.dimColor
                lineColor: root.lineColor
                mode: slot.mode
                showDivider: slot.showDivider
                unit: slot.unit
            }
        }

        Component {
            id: clockComp
            ClockBlock {
                clock24h: root.clock24h
                accent: root.accent
                textColor: root.textColor
                dimColor: root.dimColor
                lineColor: root.lineColor
                mode: slot.mode
                showDivider: slot.showDivider
                unit: slot.unit
            }
        }

        Component {
            id: pictureComp
            PictureBlock {
                pictureFolder: root.pictureFolder
                textColor: root.textColor
                dimColor: root.dimColor
                lineColor: root.lineColor
                mode: slot.mode
                showDivider: slot.showDivider
                unit: slot.unit
            }
        }
    }
}
