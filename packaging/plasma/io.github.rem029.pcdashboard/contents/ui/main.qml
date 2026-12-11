// Plasma 6 applet root passing configuration values and live Feed output to Dashboard.
import QtQuick
import QtQuick.Layouts
import org.kde.plasma.plasmoid
import org.kde.plasma.core as PlasmaCore
import org.kde.kirigami as Kirigami

PlasmoidItem {
    id: root
    // On the desktop: the full dashboard. In a panel (taskbar): a small icon + CPU number; click opens the dashboard as a popup.
    readonly property bool inPanel: Plasmoid.formFactor === PlasmaCore.Types.Horizontal || Plasmoid.formFactor === PlasmaCore.Types.Vertical
    preferredRepresentation: inPanel ? compactRepresentation : fullRepresentation
    Plasmoid.backgroundHints: inPanel ? PlasmaCore.Types.DefaultBackground : PlasmaCore.Types.NoBackground
    toolTipMainText: "PC Dashboard"
    toolTipSubText: feed.reply && feed.reply.cpu
        ? "CPU " + (feed.reply.cpu.usage === null ? "–" : Math.round(feed.reply.cpu.usage) + " %")
          + (feed.reply.cpu.temp === null ? "" : ", " + Math.round(feed.reply.cpu.temp) + " °C")
        : feed.message

    compactRepresentation: MouseArea {
        Layout.minimumWidth: row.implicitWidth
        Layout.preferredWidth: row.implicitWidth
        hoverEnabled: true
        onClicked: root.expanded = !root.expanded
        Row {
            id: row
            anchors.verticalCenter: parent.verticalCenter
            spacing: Kirigami.Units.smallSpacing
            Kirigami.Icon {
                source: "utilities-system-monitor"
                width: Kirigami.Units.iconSizes.smallMedium
                height: width
                anchors.verticalCenter: parent.verticalCenter
            }
            Text {
                anchors.verticalCenter: parent.verticalCenter
                color: Kirigami.Theme.textColor
                renderType: Text.QtRendering
                text: feed.reply && feed.reply.cpu && feed.reply.cpu.temp !== null
                    ? Math.round(feed.reply.cpu.temp) + "°" : ""
            }
        }
    }

    Layout.minimumWidth: 160
    Layout.minimumHeight: 120
    Layout.preferredWidth: 300
    Layout.preferredHeight: 640

    Feed {
        id: feed
        address: Plasmoid.configuration.address
        apiKey: Plasmoid.configuration.apiKey
        pc: Plasmoid.configuration.pc
    }

    fullRepresentation: Item {
        Layout.minimumWidth: 160
        Layout.minimumHeight: 120
        Layout.preferredWidth: 300
        Layout.preferredHeight: 640
        Layout.fillWidth: true
        Layout.fillHeight: true

        Dashboard {
            anchors.fill: parent
            reply: feed.reply
            feedState: feed.feedState
            message: feed.message
            cpuHistory: feed.cpuHistory
            gpuHistory: feed.gpuHistory
            memHistory: feed.memHistory
            historyRev: feed.historyRev
            layoutMode: Plasmoid.configuration.layoutMode
            blocks: Plasmoid.configuration.blocks
            showGraphs: Plasmoid.configuration.showGraphs
            textScale: Plasmoid.configuration.textScale
            accent: Plasmoid.configuration.accent || "#8fb3ff"
            textColor: Plasmoid.configuration.textColor || "#e4e8f2"
            backgroundOpacity: Plasmoid.configuration.backgroundOpacity
            pictureFolder: Plasmoid.configuration.pictureFolder
            gridColumns: Plasmoid.configuration.gridColumns
            clock24h: Plasmoid.configuration.clock24h
            gpuTempSource: Plasmoid.configuration.gpuTempSource
        }
    }
}
