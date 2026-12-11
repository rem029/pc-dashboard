// Connection settings page: local widget address and live connection test (no key; the dashboard picks this PC).
import QtQuick
import QtQuick.Controls as Controls
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    id: root

    property string cfg_address
    property string cfg_addressDefault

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

        if (!base) {
            root.testResult = "Enter the dashboard address first (normally http://127.0.0.1:8301).";
            return;
        }

        var url = base + "/api/display";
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

            if (xhr.status === 503) {
                var why = "";
                try { why = JSON.parse(xhr.responseText).error || ""; } catch (e) { why = ""; }
                root.testResult = why || "Reached the dashboard, but this PC's agent is not connected.";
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
                root.testResult = "Connected! Receiving live numbers for \"" + data.pc + "\".";
            } else if (data.pc) {
                root.testResult = "Reached the dashboard, but PC \"" + data.pc + "\" is offline right now.";
            } else {
                root.testResult = "Reached the dashboard, but no PC agent is connected right now.";
            }
        };

        xhr.open("GET", url);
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
            placeholderText: "http://127.0.0.1:8301"
            text: root.cfg_address
            onTextEdited: root.cfg_address = text
        }

        Controls.Label {
            Layout.fillWidth: true
            wrapMode: Text.WordWrap
            opacity: 0.75
            text: "No key needed: the dashboard on this PC answers here and shows this PC only. The port is 8301 unless DISPLAY_PORT was changed."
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
