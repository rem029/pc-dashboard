// Plasma 6 applet root passing configuration values and live Feed output to Dashboard.
import QtQuick
import QtQuick.Layouts
import org.kde.plasma.plasmoid
import org.kde.plasma.core as PlasmaCore

PlasmoidItem {
    id: root
    preferredRepresentation: fullRepresentation
    Plasmoid.backgroundHints: PlasmaCore.Types.NoBackground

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
