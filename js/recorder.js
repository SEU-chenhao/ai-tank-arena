(function (global) {
  'use strict';

  var TA = (global.TankArena = global.TankArena || {});

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function formatClock(sec) {
    var m = Math.floor(sec / 60);
    var s = sec - m * 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  }

  function drawMiniTank(ctx, x, y, color, size) {
    var s = size || 14;
    ctx.save();
    ctx.translate(x, y);
    var k = s / 20;
    ctx.scale(k, k);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.72;
    roundRect(ctx, -8, -7, 16, 3.2, 1.2);
    ctx.fill();
    roundRect(ctx, -8, 3.8, 16, 3.2, 1.2);
    ctx.fill();
    ctx.globalAlpha = 1;
    roundRect(ctx, -7, -5, 13, 10, 2);
    ctx.fill();
    roundRect(ctx, 1, -1.6, 8, 3.2, 1);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-0.5, 0, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.restore();
  }

  function createRecorder(sourceCanvas, callbacks) {
    var cb = callbacks || {};
    var OUT_W = 840;
    var HUD_H = 56;
    var ARENA_H = 645;
    var OUT_H = HUD_H + ARENA_H;

    var comp = document.createElement('canvas');
    comp.width = OUT_W;
    comp.height = OUT_H;
    var ctx = comp.getContext('2d');

    var recorder = null;
    var chunks = [];
    var active = false;
    var startMs = 0;
    var autoStopTimer = null;

    function isSupported() {
      return typeof global.MediaRecorder === 'function' && typeof comp.captureStream === 'function';
    }

    function pickMimeType() {
      var cands = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
      for (var i = 0; i < cands.length; i++) {
        if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(cands[i])) return cands[i];
      }
      return '';
    }

    function drawFrame(report) {
      if (!active || !report) return;

      // Background
      ctx.fillStyle = '#eef1f5';
      ctx.fillRect(0, 0, OUT_W, OUT_H);

      // Top HUD bar
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, OUT_W, HUD_H);
      ctx.fillStyle = '#dfe5ec';
      ctx.fillRect(0, HUD_H - 1, OUT_W, 1);

      var shortMode = report.shortLabel || (report.mode === 'ffa' ? 'FFA' : 'team');
      ctx.font = 'bold 15px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#1f2937';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('AI 坦克动荡：' + shortMode, 18, HUD_H / 2);

      // Center pills or winner banner
      if (report.finished && report.winnerTank) {
        var wt = report.winnerTank;
        var bannerText = '胜者：' + wt.name + '（' + (wt.alive ? '存活' : '团队获胜') + '） | 击杀 ' + wt.kills;
        ctx.font = 'bold 14px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
        var bw = Math.min(460, ctx.measureText(bannerText).width + 36);
        ctx.fillStyle = '#111827';
        roundRect(ctx, OUT_W / 2 - bw / 2, HUD_H / 2 - 15, bw, 30, 15);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(bannerText, OUT_W / 2, HUD_H / 2 + 1);
      } else {
        // Draw compact team summary pills
        var groups = report.mode === 'ffa'
          ? report.bots.slice(0, 6).map(function (b) { return { alive: b.alive, members: [b] }; })
          : report.teams;
        ctx.font = 'bold 11.5px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
        var pillWidths = groups.map(function (g) {
          var w = 16;
          g.members.forEach(function (m) {
            w += 14 + ctx.measureText(m.name + ' ' + m.kills).width + 10;
          });
          return w;
        });
        var totalW = pillWidths.reduce(function (a, b) { return a + b; }, 0) + Math.max(0, groups.length - 1) * 8;
        var px = Math.max(185, OUT_W / 2 - totalW / 2);
        groups.forEach(function (g, gi) {
          var pw = pillWidths[gi];
          if (px + pw > OUT_W - 88) return;
          ctx.fillStyle = g.alive ? '#dcfce7' : '#e5e7eb';
          ctx.strokeStyle = g.alive ? '#86efac' : '#cbd5e1';
          ctx.lineWidth = 1;
          roundRect(ctx, px, HUD_H / 2 - 13, pw, 26, 13);
          ctx.fill();
          ctx.stroke();

          var mx = px + 10;
          ctx.textAlign = 'left';
          g.members.forEach(function (m) {
            ctx.fillStyle = m.color;
            ctx.globalAlpha = m.alive ? 1 : 0.45;
            ctx.beginPath();
            ctx.arc(mx + 4, HUD_H / 2, 3.8, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = g.alive ? '#14532d' : '#6b7280';
            var txt = m.name + ' ' + m.kills;
            ctx.fillText(txt, mx + 12, HUD_H / 2 + 0.5);
            mx += 14 + ctx.measureText(txt).width + 10;
          });
          ctx.globalAlpha = 1;
          px += pw + 8;
        });
      }

      // Clock
      ctx.font = 'bold 15px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#1f2937';
      ctx.textAlign = 'right';
      ctx.fillText(formatClock(report.duration), OUT_W - 18, HUD_H / 2);

      // Arena Canvas
      ctx.drawImage(sourceCanvas, 0, HUD_H, OUT_W, ARENA_H);

      // Victory Kill Card overlay baked into exported video
      if (report.finished && report.bots) {
        var rowH = 26;
        var visibleBots = report.bots.slice(0, 10);
        var cardW = 268;
        var cardH = 40 + visibleBots.length * rowH + 8;
        var cx = OUT_W - cardW - 22;
        var cy = HUD_H + ARENA_H / 2 - cardH / 2;

        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
        roundRect(ctx, cx, cy + 4, cardW, cardH, 12);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.2;
        roundRect(ctx, cx, cy, cardW, cardH, 12);
        ctx.fill();
        ctx.stroke();

        // Head
        ctx.font = 'bold 13px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillStyle = '#111827';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('本局击杀记录', cx + 14, cy + 20);
        ctx.fillStyle = '#1f2937';
        roundRect(ctx, cx + cardW - 68, cy + 10, 54, 20, 10);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(shortMode, cx + cardW - 41, cy + 20.5);

        ctx.fillStyle = '#e5e7eb';
        ctx.fillRect(cx + 10, cy + 36, cardW - 20, 1);

        visibleBots.forEach(function (b, idx) {
          var ry = cy + 51 + idx * rowH;
          if (b.won) {
            ctx.fillStyle = '#fff1f2';
            roundRect(ctx, cx + 8, ry - 11, cardW - 16, 22, 5);
            ctx.fill();
          }
          drawMiniTank(ctx, cx + 22, ry, b.color, 14);
          ctx.font = 'bold 11.5px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
          ctx.fillStyle = b.color;
          ctx.textAlign = 'left';
          var nm = b.name.length > 9 ? b.name.slice(0, 8) + '…' : b.name;
          ctx.fillText(nm, cx + 36, ry + 0.5);

          ctx.fillStyle = '#9ca3af';
          ctx.font = '10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
          ctx.fillText('击杀:', cx + 126, ry + 0.5);

          if (!b.killedList || b.killedList.length === 0) {
            ctx.fillStyle = '#6b7280';
            ctx.fillText('无', cx + 158, ry + 0.5);
          } else {
            var vx = cx + 164;
            b.killedList.slice(0, 4).forEach(function (v) {
              drawMiniTank(ctx, vx, ry, v.color, 13);
              vx += 21;
            });
          }
        });
        ctx.restore();
      }
    }

    function start() {
      if (active) return false;
      if (!isSupported()) {
        if (cb.onError) cb.onError('当前浏览器不支持 MediaRecorder 录屏导出');
        return false;
      }
      chunks = [];
      var stream = comp.captureStream(60);
      var mime = pickMimeType();
      try {
        recorder = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4000000 }) : new MediaRecorder(stream);
      } catch (e) {
        if (cb.onError) cb.onError('录屏启动失败：' + (e && e.message ? e.message : String(e)));
        return false;
      }
      recorder.ondataavailable = function (ev) {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = function () {
        if (autoStopTimer) { clearTimeout(autoStopTimer); autoStopTimer = null; }
        active = false;
        var blob = new Blob(chunks, { type: mime || 'video/webm' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        var stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        a.href = url;
        a.download = 'ai-tank-battle-' + stamp + '.webm';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        if (cb.onStop) cb.onStop(blob.size);
      };
      recorder.start(200);
      active = true;
      startMs = performance.now();
      if (cb.onStart) cb.onStart();
      return true;
    }

    function stop() {
      if (!active || !recorder) return;
      if (autoStopTimer) { clearTimeout(autoStopTimer); autoStopTimer = null; }
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch (e) {
        active = false;
      }
    }

    function scheduleAutoStop(delayMs) {
      if (!active || autoStopTimer) return;
      autoStopTimer = setTimeout(function () {
        stop();
      }, delayMs || 2500);
    }

    function getElapsedSec() {
      return active ? (performance.now() - startMs) / 1000 : 0;
    }

    return {
      isSupported: isSupported,
      isRecording: function () { return active; },
      start: start,
      stop: stop,
      scheduleAutoStop: scheduleAutoStop,
      getElapsedSec: getElapsedSec,
      drawFrame: drawFrame
    };
  }

  TA.Recorder = {
    createRecorder: createRecorder
  };
})(window);
