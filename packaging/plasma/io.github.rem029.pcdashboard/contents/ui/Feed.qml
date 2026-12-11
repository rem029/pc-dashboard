// Live HTTP poller for GET /api/display with bearer auth, timeout, backoff, staleness check and 60s histories.
import QtQuick

Item {
    id: root
    visible: false

    property string address: "http://127.0.0.1:8300"
    property string apiKey: ""
    property string pc: ""

    property var reply: null
    property string feedState: "setup"
    property string message: "No key yet. Right-click → Configure, and make a key in the dashboard under Settings → Desktop widget."

    property var cpuHistory: []
    property var gpuHistory: []
    property var memHistory: []
    property int historyRev: 0

    readonly property string cleanAddress: address.trim().replace(/\/+$/, "")
    readonly property string cleanKey: apiKey.trim()
    readonly property string cleanPc: pc.trim()

    property var activeXhr: null
    property double lastSampleTs: -1
    property double tsChangedAtMs: 0
    property double loadingStartedMs: 0
    property string lastResolvedPc: ""
    property int failures: 0
    property int skipTicks: 0
    property bool ready: false

    function abortInFlight() {
        abortTimer.stop();
        if (root.activeXhr) {
            var req = root.activeXhr;
            root.activeXhr = null;
            req.onreadystatechange = null;
            req.abort();
        }
    }

    function clearHistories() {
        root.cpuHistory = [];
        root.gpuHistory = [];
        root.memHistory = [];
        root.historyRev = (root.historyRev + 1) % 1000000000;
    }

    function pushPoint(arr, value) {
        var clamped = Math.max(0, Math.min(100, Number(value)));
        var next = arr.length >= 60 ? arr.slice(arr.length - 59) : arr.slice();
        next.push(clamped);
        return next;
    }

    function resetTarget() {
        abortInFlight();
        root.reply = null;
        root.lastSampleTs = -1;
        root.tsChangedAtMs = 0;
        root.lastResolvedPc = "";
        root.failures = 0;
        root.skipTicks = 0;
        clearHistories();
        restartIfConfigured();
    }

    function restartIfConfigured() {
        abortInFlight();
        root.failures = 0;
        root.skipTicks = 0;

        if (!root.cleanAddress) {
            root.reply = null;
            root.feedState = "setup";
            root.message = "No address set. Right-click → Configure, and enter your dashboard address.";
            return;
        }
        if (!root.cleanKey) {
            root.reply = null;
            root.feedState = "setup";
            root.message = "No key yet. Right-click → Configure, and make a key in the dashboard under Settings → Desktop widget.";
            return;
        }

        if (!root.reply) {
            root.feedState = "loading";
            root.message = "Connecting to " + root.cleanAddress + "…";
            root.loadingStartedMs = Date.now();
        }
        fetchOnce();
    }

    function recordUnreachable() {
        root.failures += 1;
        root.skipTicks = root.failures >= 10 ? 4 : 0;
        root.feedState = "unreachable";
        root.message = "Can't reach " + root.cleanAddress + ". Check that the dashboard is running and the address in Configure is right.";
    }

    function fetchOnce() {
        if (root.activeXhr || !root.cleanAddress || !root.cleanKey)
            return;

        var url = root.cleanAddress + "/api/display" + (root.cleanPc ? "?pc=" + encodeURIComponent(root.cleanPc) : "");
        var xhr = new XMLHttpRequest();
        root.activeXhr = xhr;
        abortTimer.restart();

        xhr.onreadystatechange = function() {
            if (xhr !== root.activeXhr || xhr.readyState !== XMLHttpRequest.DONE)
                return;
            abortTimer.stop();
            root.activeXhr = null;

            if (xhr.status === 401 || xhr.status === 403) {
                root.failures += 1;
                root.skipTicks = 4;
                root.feedState = "badkey";
                root.message = "Key wasn't accepted. Right-click → Configure, and paste a fresh key from Settings → Desktop widget.";
                return;
            }

            if (xhr.status !== 200) {
                recordUnreachable();
                return;
            }

            var data = null;
            try {
                data = JSON.parse(xhr.responseText);
            } catch (e) {
                data = null;
            }

            if (!data || data.v !== 1) {
                recordUnreachable();
                return;
            }

            root.failures = 0;
            root.skipTicks = 0;
            var nowLocal = Date.now();

            if (data.pc && root.lastResolvedPc && data.pc !== root.lastResolvedPc) {
                root.lastSampleTs = -1;
                root.tsChangedAtMs = 0;
                clearHistories();
            }
            if (data.pc)
                root.lastResolvedPc = data.pc;

            if (!data.online) {
                root.lastSampleTs = -1;
                root.tsChangedAtMs = 0;
                if (root.reply && (!data.pc || !root.reply.pc || data.pc === root.reply.pc)) {
                    root.reply = {
                        v: data.v,
                        now: data.now,
                        pcs: data.pcs,
                        pc: data.pc,
                        online: false,
                        ts: null,
                        cpu: root.reply.cpu,
                        gpu: root.reply.gpu,
                        mem: root.reply.mem,
                        fans: root.reply.fans,
                        drives: root.reply.drives,
                        alerts: data.alerts || []
                    };
                } else {
                    root.reply = data;
                }
                root.feedState = "offline";
                if (root.cleanPc && data.pcs && data.pcs.length > 0 && data.pcs.indexOf(root.cleanPc) < 0) {
                    root.message = "PC \"" + root.cleanPc + "\" was not found. Available PCs: " + data.pcs.join(", ") + ".";
                } else if (data.pc) {
                    root.message = "PC \"" + data.pc + "\" is offline. Start the dashboard agent on that PC.";
                } else {
                    root.message = "No PC is online right now. Start the dashboard agent.";
                }
                return;
            }

            root.reply = data;

            if (typeof data.ts !== "number" || !isFinite(data.ts)) {
                var refMs = root.tsChangedAtMs > 0 ? root.tsChangedAtMs : root.loadingStartedMs;
                if (refMs > 0 && (nowLocal - refMs) >= 6000) {
                    root.feedState = "stale";
                    root.message = "No live readings from \"" + (data.pc || "PC") + "\" for 6 seconds. Check that its agent is running.";
                } else {
                    root.feedState = "loading";
                    root.message = "Waiting for the first reading from \"" + (data.pc || "PC") + "\"…";
                }
                return;
            }

            if (data.ts !== root.lastSampleTs) {
                root.lastSampleTs = data.ts;
                root.tsChangedAtMs = nowLocal;

                var changed = false;
                if (data.cpu && data.cpu.usage !== null && data.cpu.usage !== undefined && isFinite(data.cpu.usage)) {
                    root.cpuHistory = pushPoint(root.cpuHistory, data.cpu.usage);
                    changed = true;
                }
                if (data.gpu && data.gpu.usage !== null && data.gpu.usage !== undefined && isFinite(data.gpu.usage)) {
                    root.gpuHistory = pushPoint(root.gpuHistory, data.gpu.usage);
                    changed = true;
                }
                if (data.mem && data.mem.usedGb !== null && data.mem.totalGb !== null && isFinite(data.mem.usedGb) && data.mem.totalGb > 0) {
                    root.memHistory = pushPoint(root.memHistory, (100 * data.mem.usedGb) / data.mem.totalGb);
                    changed = true;
                }
                if (changed)
                    root.historyRev = (root.historyRev + 1) % 1000000000;

                root.feedState = "ok";
                root.message = "";
            } else if ((nowLocal - root.tsChangedAtMs) >= 6000) {
                root.feedState = "stale";
                root.message = "Readings from \"" + (data.pc || "PC") + "\" stopped updating. Check that the agent on that PC is still running.";
            } else {
                root.feedState = "ok";
                root.message = "";
            }
        };

        xhr.open("GET", url);
        xhr.setRequestHeader("Authorization", "Bearer " + root.cleanKey);
        xhr.send();
    }

    onCleanAddressChanged: if (root.ready) resetTarget()
    onCleanPcChanged: if (root.ready) resetTarget()
    onCleanKeyChanged: if (root.ready) restartIfConfigured()

    Component.onCompleted: {
        root.ready = true;
        restartIfConfigured();
    }
    Component.onDestruction: abortInFlight()

    Timer {
        id: pollTimer
        interval: 1000
        repeat: true
        running: root.cleanAddress !== "" && root.cleanKey !== ""
        onTriggered: {
            if (root.activeXhr)
                return;
            if (root.skipTicks > 0) {
                root.skipTicks -= 1;
                return;
            }
            root.fetchOnce();
        }
    }

    Timer {
        id: abortTimer
        interval: 5000
        repeat: false
        onTriggered: {
            if (root.activeXhr) {
                root.abortInFlight();
                root.recordUnreachable();
            }
        }
    }
}
