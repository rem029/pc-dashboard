// Connection settings page: dashboard address, widget key, PC name and live connection test.
import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    id: root

    property string cfg_address
    property string cfg_addressDefault
    property string cfg_apiKey
    property string cfg_apiKeyDefault
    property string cfg_pc
    property string cfg_pcDefault

    property bool showKey: false
    property bool testing: false
    property string testResult: ""
    property var activeXhr: null

    function abortTest() {
        timeoutTimer.stop();
        if (root.activeXhr) {
            var req = root.activeXhr;
            root.activeXhr = null;
            req.onreadystatechange = null;
            req.abort();
        }
        root.testing = false;
    }

    function runTest() {
        abortTest();
        var base = root.cfg_address.trim().replace(/\/+$/, "");
        var key = root.cfg_apiKey.trim();
        var pc = root.cfg_pc.trim();

        if (!base) {
            root.testResult = "Enter the dashboard address first (for example http://127.0.0.1:8300).";
            return;
        }
        if (!key) {
            root.testResult = "Paste a widget key first. Make one in Settings → Desktop widget.";
            return;
        }

        var url = base + "/api/display" + (pc ? "?pc=" + encodeURIComponent(pc) : "");
        var xhr = new XMLHttpRequest();
        root.activeXhr = xhr;
        root.testing = true;
        root.testResult = "Testing…";
        timeoutTimer.restart();

        xhr.onreadystatechange = function() {
            if (xhr !== root.activeXhr || xhr.readyState !== XMLHttpRequest.DONE)
                return;
            timeoutTimer.stop();
            root.activeXhr = null;
            root.testing = false;

            if (xhr.status === 401 || xhr.status === 403) {
                root.testResult = "Key was rejected. Make a new key in the dashboard under Settings → Desktop widget.";
                return;
            }
            if (xhr.status === 0) {
                root.testResult = "Could not reach " + base + ". Check that the dashboard is running and the address is right.";
                return;
            }
            if (xhr.status !== 200) {
                root.testResult = "The server answered with HTTP " + xhr.status + ".";
                return;
            }

            var data = null;
            try {
                data = JSON.parse(xhr.responseText);
            } catch (e) {
                data = null;
            }

            if (!data || data.v !== 1) {
                root.testResult = "Got a reply, but it is not a PC Dashboard display endpoint.";
                return;
            }
            if (data.online) {
                var extra = (data.pcs && data.pcs.length > 1) ? " (available PCs: " + data.pcs.join(", ") + ")" : "";
                root.testResult = "Connected! Receiving live numbers for \"" + data.pc + "\"" + extra + ".";
            } else if (pc && data.pcs && data.pcs.length > 0 && data.pcs.indexOf(pc) < 0) {
                root.testResult = "Reached the dashboard, but PC \"" + pc + "\" was not found. Known PCs: " + data.pcs.join(", ") + ".";
            } else if (data.pc) {
                root.testResult = "Reached the dashboard, but PC \"" + data.pc + "\" is offline right now.";
            } else {
                root.testResult = "Reached the dashboard, but no PC agent is connected right now.";
            }
        };

        xhr.open("GET", url);
        xhr.setRequestHeader("Authorization", "Bearer " + key);
        xhr.send();
    }

    Component.onDestruction: abortTest()

    Timer {
        id: timeoutTimer
        interval: 5000
        repeat: false
        onTriggered: {
            var base = root.cfg_address.trim().replace(/\/+$/, "");
            root.abortTest();
            root.testResult = "Timed out after 5 seconds trying to reach " + base + ".";
        }
    }

    Kirigami.FormLayout {
        Controls.TextField {
            Kirigami.FormData.label: "Address:"
            Layout.fillWidth: true
            placeholderText: "http://127.0.0.1:8300"
            text: root.cfg_address
            onTextEdited: root.cfg_address = text
        }

        RowLayout {
            Kirigami.FormData.label: "Key:"
            Layout.fillWidth: true

            Controls.TextField {
                Layout.fillWidth: true
                placeholderText: "pcdw_…"
                echoMode: root.showKey ? TextInput.Normal : TextInput.Password
                text: root.cfg_apiKey
                onTextEdited: root.cfg_apiKey = text
            }

            Controls.Button {
                text: root.showKey ? "Hide" : "Show"
                onClicked: root.showKey = !root.showKey
            }
        }

        Controls.Label {
            Layout.fillWidth: true
            wrapMode: Text.WordWrap
            opacity: 0.75
            text: "Make a key in your dashboard under Settings → Desktop widget."
        }

        Controls.TextField {
            Kirigami.FormData.label: "PC:"
            Layout.fillWidth: true
            placeholderText: "First online PC"
            text: root.cfg_pc
            onTextEdited: root.cfg_pc = text
        }

        RowLayout {
            Kirigami.FormData.label: "Connection:"
            Layout.fillWidth: true

            Controls.Button {
                text: root.testing ? "Testing…" : "Test"
                enabled: !root.testing
                onClicked: root.runTest()
            }
        }

        Controls.Label {
            visible: root.testResult !== ""
            Layout.fillWidth: true
            wrapMode: Text.WordWrap
            text: root.testResult
        }
    }
}
