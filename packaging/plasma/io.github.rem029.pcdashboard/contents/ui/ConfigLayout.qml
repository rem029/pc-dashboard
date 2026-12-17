// Layout settings page: arrangement mode, visible blocks and their order, graphs and grid columns.
import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    id: root

    property string cfg_layoutMode
    property string cfg_layoutModeDefault
    property string cfg_blocks
    property string cfg_blocksDefault
    property string cfg_blockOrder
    property string cfg_blockOrderDefault
    property bool cfg_showGraphs
    property bool cfg_showGraphsDefault
    property int cfg_gridColumns
    property bool cfg_clockFooter
    property bool cfg_clockFooterDefault
    property int cfg_gridColumnsDefault

    property bool syncing: false

    readonly property var knownBlocks: [
        { id: "cpu", label: "CPU" },
        { id: "gpu", label: "GPU" },
        { id: "memory", label: "Memory" },
        { id: "fans", label: "Fans" },
        { id: "storage", label: "Storage" },
        { id: "network", label: "Network" },
        { id: "alerts", label: "Alerts" },
        { id: "clock", label: "Clock" },
        { id: "picture", label: "Picture" }
    ]

    readonly property var layoutModes: [
        { value: "auto", text: "Automatic (by widget shape)" },
        { value: "column", text: "Column (tall sidebar)" },
        { value: "row", text: "Row (wide bar)" },
        { value: "grid", text: "Grid (equal cards)" }
    ]

    function labelFor(blockId) {
        for (var i = 0; i < knownBlocks.length; i++) {
            if (knownBlocks[i].id === blockId)
                return knownBlocks[i].label;
        }
        return "";
    }

    function loadBlocksFromConfig() {
        if (root.syncing)
            return;
        var visibleList = root.cfg_blocks ? root.cfg_blocks.split(",") : [];
        var visibleMap = {};
        for (var i = 0; i < visibleList.length; i++) {
            var v = visibleList[i].trim();
            if (v)
                visibleMap[v] = true;
        }

        var orderRaw = root.cfg_blockOrder ? root.cfg_blockOrder.split(",") : [];
        var ordered = [];
        var seen = {};
        for (var j = 0; j < orderRaw.length; j++) {
            var k = orderRaw[j].trim();
            if (k && !seen[k] && labelFor(k) !== "") {
                seen[k] = true;
                ordered.push(k);
            }
        }
        for (var m = 0; m < knownBlocks.length; m++) {
            var defId = knownBlocks[m].id;
            if (!seen[defId]) {
                seen[defId] = true;
                ordered.push(defId);
            }
        }

        blockModel.clear();
        for (var n = 0; n < ordered.length; n++) {
            var id = ordered[n];
            blockModel.append({
                blockId: id,
                blockLabel: labelFor(id),
                shown: !!visibleMap[id]
            });
        }
    }

    function saveBlocksToConfig() {
        root.syncing = true;
        var allIds = [];
        var shownIds = [];
        for (var i = 0; i < blockModel.count; i++) {
            var row = blockModel.get(i);
            allIds.push(row.blockId);
            if (row.shown)
                shownIds.push(row.blockId);
        }
        root.cfg_blockOrder = allIds.join(",");
        root.cfg_blocks = shownIds.join(",");
        root.syncing = false;
    }

    function layoutIndexFor(mode) {
        for (var i = 0; i < layoutModes.length; i++) {
            if (layoutModes[i].value === mode)
                return i;
        }
        return 0;
    }

    onCfg_blocksChanged: loadBlocksFromConfig()
    onCfg_blockOrderChanged: loadBlocksFromConfig()
    Component.onCompleted: loadBlocksFromConfig()

    ListModel {
        id: blockModel
    }

    Kirigami.FormLayout {
        Controls.ComboBox {
            Kirigami.FormData.label: "Layout:"
            textRole: "text"
            model: root.layoutModes
            currentIndex: root.layoutIndexFor(root.cfg_layoutMode)
            onActivated: (idx) => {
                root.cfg_layoutMode = root.layoutModes[idx].value;
            }
        }

        ColumnLayout {
            Kirigami.FormData.label: "Blocks:"
            Kirigami.FormData.buddyFor: blocksCol
            id: blocksCol
            spacing: 4
            Layout.fillWidth: true

            Repeater {
                model: blockModel

                RowLayout {
                    required property int index
                    required property string blockId
                    required property string blockLabel
                    required property bool shown

                    Layout.fillWidth: true
                    spacing: 6

                    Controls.CheckBox {
                        Layout.fillWidth: true
                        text: blockLabel
                        checked: shown
                        onToggled: {
                            blockModel.setProperty(index, "shown", checked);
                            root.saveBlocksToConfig();
                        }
                    }

                    Controls.ToolButton {
                        icon.name: "go-up"
                        text: "↑"
                        display: Controls.AbstractButton.IconOnly
                        enabled: index > 0
                        Controls.ToolTip.visible: hovered
                        Controls.ToolTip.text: "Move up"
                        onClicked: {
                            if (index > 0) {
                                blockModel.move(index, index - 1, 1);
                                root.saveBlocksToConfig();
                            }
                        }
                    }

                    Controls.ToolButton {
                        icon.name: "go-down"
                        text: "↓"
                        display: Controls.AbstractButton.IconOnly
                        enabled: index < blockModel.count - 1
                        Controls.ToolTip.visible: hovered
                        Controls.ToolTip.text: "Move down"
                        onClicked: {
                            if (index < blockModel.count - 1) {
                                blockModel.move(index, index + 1, 1);
                                root.saveBlocksToConfig();
                            }
                        }
                    }
                }
            }
        }

        Controls.CheckBox {
            Kirigami.FormData.label: "Graphs:"
            text: "Show 60-second usage charts"
            checked: root.cfg_showGraphs
            onToggled: root.cfg_showGraphs = checked
        }

        Controls.CheckBox {
            Kirigami.FormData.label: "Clock:"
            text: "Show the clock and network speed as one line at the bottom (not as their own blocks)"
            checked: root.cfg_clockFooter
            onToggled: root.cfg_clockFooter = checked
        }

        Controls.SpinBox {
            Kirigami.FormData.label: "Grid columns:"
            from: 0
            to: 8
            value: root.cfg_gridColumns
            textFromValue: function(val) {
                return val === 0 ? "Automatic" : String(val);
            }
            valueFromText: function(txt) {
                if (txt.toLowerCase().indexOf("auto") >= 0)
                    return 0;
                var n = parseInt(txt, 10);
                return isNaN(n) ? 0 : Math.max(0, Math.min(8, n));
            }
            onValueModified: root.cfg_gridColumns = value
        }
    }
}
