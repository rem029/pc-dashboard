// Configuration categories for the PC Dashboard widget dialog.
import QtQuick
import org.kde.plasma.configuration

ConfigModel {
    ConfigCategory {
        name: "Connection"
        icon: "network-connect"
        source: "ConfigConnection.qml"
    }
    ConfigCategory {
        name: "Layout"
        icon: "view-grid"
        source: "ConfigLayout.qml"
    }
    ConfigCategory {
        name: "Look"
        icon: "preferences-desktop-theme-global"
        source: "ConfigLook.qml"
    }
}
