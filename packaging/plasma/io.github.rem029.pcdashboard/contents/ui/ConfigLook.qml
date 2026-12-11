// Appearance settings page: text size, colours, background opacity, clock, GPU sensor and picture folder.
import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Dialogs
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM
import org.kde.kquickcontrols as KQuickControls

KCM.SimpleKCM {
    id: root

    property int cfg_textScale
    property int cfg_textScaleDefault
    property string cfg_accent
    property string cfg_accentDefault
    property string cfg_textColor
    property string cfg_textColorDefault
    property int cfg_backgroundOpacity
    property int cfg_backgroundOpacityDefault
    property bool cfg_clock24h
    property bool cfg_clock24hDefault
    property string cfg_gpuTempSource
    property string cfg_gpuTempSourceDefault
    property string cfg_pictureFolder
    property string cfg_pictureFolderDefault

    readonly property var gpuSources: [
        { value: "edge", text: "Edge (normal)" },
        { value: "hotspot", text: "Hotspot (hottest point)" }
    ]

    function urlToLocalPath(u) {
        var s = String(u || "");
        if (s.indexOf("file://") === 0)
            return decodeURIComponent(s.slice(7));
        return s;
    }

    FolderDialog {
        id: folderDialog
        title: "Choose picture folder"
        onAccepted: {
            root.cfg_pictureFolder = root.urlToLocalPath(selectedFolder);
        }
    }

    Kirigami.FormLayout {
        Controls.SpinBox {
            Kirigami.FormData.label: "Text size:"
            from: 50
            to: 200
            stepSize: 5
            value: root.cfg_textScale
            textFromValue: function(val) { return val + " %"; }
            valueFromText: function(txt) {
                var n = parseInt(txt, 10);
                return isNaN(n) ? 100 : Math.max(50, Math.min(200, n));
            }
            onValueModified: root.cfg_textScale = value
        }

        KQuickControls.ColorButton {
            Kirigami.FormData.label: "Accent colour:"
            dialogTitle: "Choose accent colour"
            showAlphaChannel: false
            color: root.cfg_accent || "#8fb3ff"
            onAccepted: (newColor) => {
                root.cfg_accent = newColor.toString();
            }
        }

        KQuickControls.ColorButton {
            Kirigami.FormData.label: "Text colour:"
            dialogTitle: "Choose text colour"
            showAlphaChannel: false
            color: root.cfg_textColor || "#e4e8f2"
            onAccepted: (newColor) => {
                root.cfg_textColor = newColor.toString();
            }
        }

        RowLayout {
            Kirigami.FormData.label: "Background opacity:"
            Layout.fillWidth: true
            spacing: 8

            Controls.Slider {
                Layout.fillWidth: true
                from: 0
                to: 100
                stepSize: 1
                value: root.cfg_backgroundOpacity
                onMoved: root.cfg_backgroundOpacity = Math.round(value)
            }

            Controls.Label {
                Layout.minimumWidth: 44
                horizontalAlignment: Text.AlignRight
                text: root.cfg_backgroundOpacity + " %"
            }
        }

        Controls.CheckBox {
            Kirigami.FormData.label: "Clock:"
            text: "24-hour time"
            checked: root.cfg_clock24h
            onToggled: root.cfg_clock24h = checked
        }

        Controls.ComboBox {
            Kirigami.FormData.label: "GPU temperature:"
            textRole: "text"
            model: root.gpuSources
            currentIndex: root.cfg_gpuTempSource === "hotspot" ? 1 : 0
            onActivated: (idx) => {
                root.cfg_gpuTempSource = root.gpuSources[idx].value;
            }
        }

        RowLayout {
            Kirigami.FormData.label: "Picture folder:"
            Layout.fillWidth: true
            spacing: 6

            Controls.TextField {
                Layout.fillWidth: true
                placeholderText: "Empty (picture block hidden)"
                text: root.cfg_pictureFolder
                onTextEdited: root.cfg_pictureFolder = text
            }

            Controls.Button {
                text: "Choose…"
                onClicked: folderDialog.open()
            }

            Controls.Button {
                text: "Clear"
                enabled: root.cfg_pictureFolder !== ""
                onClicked: root.cfg_pictureFolder = ""
            }
        }
    }
}
