// Fans block rendering any number of fan RPM rows in place without rebuilding delegates each second.
import QtQuick
import QtQuick.Layouts

Block {
    id: root

    property var fans: []
    property bool masked: false

    readonly property int fanCount: fans ? fans.length : 0
    readonly property int rowFont: {
        var base = boxed ? (fanCount <= 4 ? 30 : (fanCount <= 6 ? 24 : 20)) : 18;
        return Math.max(11, Math.round(base * unit));
    }

    function hasNum(v) {
        return !root.masked && v !== null && v !== undefined && typeof v === "number" && isFinite(v);
    }

    title: "FANS"
    subtitle: "RPM"
    centerBody: boxed

    Repeater {
        model: root.fanCount

        ValueRow {
            required property int index
            readonly property var fan: (root.fans && index < root.fans.length) ? root.fans[index] : null

            label: fan && fan.name ? String(fan.name) : ""
            value: (fan && root.hasNum(fan.rpm)) ? String(Math.round(fan.rpm)) : "—"
            labelColor: root.dimColor
            valueColor: root.textColor
            pixelSize: root.rowFont
            wide: root.boxed
        }
    }
}
