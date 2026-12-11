// Rolling 60-second usage line chart rendered from Feed's sample array and revision counter.
import QtQuick
import QtQuick.Layouts

Canvas {
    id: root

    property var samples: []
    property int rev: 0
    property color accent: "#8fb3ff"
    property color lineColor: Qt.rgba(1, 1, 1, 0.18)
    property int points: 60

    Layout.fillWidth: true
    implicitHeight: 44

    onRevChanged: requestPaint()
    onSamplesChanged: requestPaint()
    onAccentChanged: requestPaint()
    onLineColorChanged: requestPaint()
    onWidthChanged: requestPaint()
    onHeightChanged: requestPaint()
    Component.onCompleted: requestPaint()

    onPaint: {
        var ctx = getContext("2d");
        ctx.reset();
        var w = width;
        var h = height;
        if (w <= 1 || h <= 1)
            return;

        ctx.fillStyle = Qt.rgba(lineColor.r, lineColor.g, lineColor.b, lineColor.a);
        ctx.fillRect(0, h - 1, w, 1);

        var a = samples;
        if (!a || a.length < 2 || points < 2)
            return;

        var step = w / (points - 1);
        var count = Math.min(a.length, points);
        var startIdx = a.length - count;
        var x0 = w - (count - 1) * step;

        function yPos(val) {
            var clamped = Math.max(0, Math.min(100, Number(val) || 0));
            return h - 1 - (h - 3) * clamped / 100;
        }

        ctx.beginPath();
        ctx.moveTo(x0, h - 1);
        for (var i = 0; i < count; i++)
            ctx.lineTo(x0 + i * step, yPos(a[startIdx + i]));
        ctx.lineTo(w, h - 1);
        ctx.closePath();

        var grd = ctx.createLinearGradient(0, 0, 0, h);
        grd.addColorStop(0, Qt.rgba(accent.r, accent.g, accent.b, 0.25));
        grd.addColorStop(1, Qt.rgba(accent.r, accent.g, accent.b, 0.0));
        ctx.fillStyle = grd;
        ctx.fill();

        ctx.beginPath();
        for (var j = 0; j < count; j++) {
            var px = x0 + j * step;
            var py = yPos(a[startIdx + j]);
            if (j === 0)
                ctx.moveTo(px, py);
            else
                ctx.lineTo(px, py);
        }
        ctx.strokeStyle = accent;
        ctx.lineWidth = Math.max(1.5, Math.min(2.5, h / 24));
        ctx.stroke();
    }
}
