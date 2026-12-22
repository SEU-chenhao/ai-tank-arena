(function (global) {
  'use strict';

  var TA = (global.TankArena = global.TankArena || {});
  var Maps = TA.Maps;
  var Engine = TA.Engine;

  function createRenderer(canvas) {
    var ctx = canvas.getContext('2d');
    var W = Maps.WIDTH;
    var H = Maps.HEIGHT;
    var PAD = 28;
    var CW = W + PAD * 2;
    var CH = H + PAD * 2;
    var dpr = 1;

    var tracks = [];
    var ripples = [];
    var beams = [];
    var particles = [];
    var zoom = 1;
    var camX = W / 2;
    var camY = H / 2;

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = CW * dpr;
      canvas.height = CH * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    resize();

    function clearEffects() {
      tracks.length = 0;
      ripples.length = 0;
      beams.length = 0;
      particles.length = 0;
      zoom = 1;
      camX = W / 2;
      camY = H / 2;
    }

    function consumeEvents(events) {
      if (!events || events.length === 0) return;
      for (var i = 0; i < events.length; i++) {
        var e = events[i];
        if (e.type === 'track') {
          tracks.push({ x: e.x, y: e.y, angle: e.angle, alpha: 0.28 });
          if (tracks.length > 420) tracks.shift();
        } else if (e.type === 'ripple') {
          ripples.push({ x: e.x, y: e.y, r: 4, maxR: 26, life: 0.42, maxLife: 0.42, color: e.color || '#f59e0b' });
        } else if (e.type === 'laserBeam') {
          beams.push({ points: e.points, color: e.color || '#06b6d4', life: 0.36, maxLife: 0.36 });
        } else if (e.type === 'itemSpawn') {
          ripples.push({ x: e.x, y: e.y, r: 4, maxR: 32, life: 0.45, maxLife: 0.45, color: '#0891b2' });
        } else if (e.type === 'itemPick') {
          ripples.push({ x: e.x, y: e.y, r: 6, maxR: 28, life: 0.35, maxLife: 0.35, color: '#0ea5e9' });
        } else if (e.type === 'mineDrop') {
          ripples.push({ x: e.x, y: e.y, r: 4, maxR: 18, life: 0.3, maxLife: 0.3, color: '#16a34a' });
        } else if (e.type === 'mineBlast') {
          ripples.push({ x: e.x, y: e.y, r: 8, maxR: e.radius || 46, life: 0.48, maxLife: 0.48, color: '#ef4444' });
          for (var mb = 0; mb < 20; mb++) {
            var ma = Math.random() * Math.PI * 2;
            var ms = 40 + Math.random() * 170;
            particles.push({
              x: e.x, y: e.y,
              vx: Math.cos(ma) * ms, vy: Math.sin(ma) * ms,
              r: 2.5 + Math.random() * 4,
              color: mb % 2 === 0 ? '#ef4444' : '#f59e0b',
              life: 0.45 + Math.random() * 0.2,
              maxLife: 0.65
            });
          }
        } else if (e.type === 'muzzle') {
          for (var m = 0; m < 4; m++) {
            var a = e.angle + (Math.random() - 0.5) * 0.7;
            var s = 40 + Math.random() * 80;
            particles.push({
              x: e.x, y: e.y,
              vx: Math.cos(a) * s, vy: Math.sin(a) * s,
              r: 2 + Math.random() * 1.8,
              color: '#f59e0b',
              life: 0.16, maxLife: 0.16
            });
          }
        } else if (e.type === 'explosion') {
          for (var k = 0; k < 22; k++) {
            var ang = Math.random() * Math.PI * 2;
            var spd = 40 + Math.random() * 190;
            particles.push({
              x: e.x, y: e.y,
              vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
              r: 2.5 + Math.random() * 4.5,
              color: k % 3 === 0 ? '#1f2937' : (e.color || '#ef4444'),
              life: 0.55 + Math.random() * 0.3,
              maxLife: 0.85
            });
          }
          ripples.push({ x: e.x, y: e.y, r: 8, maxR: 52, life: 0.55, maxLife: 0.55, color: e.color || '#ef4444' });
        }
      }
    }

    function updateEffects(dt, state) {
      for (var i = tracks.length - 1; i >= 0; i--) {
        tracks[i].alpha -= dt * 0.045;
        if (tracks[i].alpha <= 0) tracks.splice(i, 1);
      }
      for (var r = ripples.length - 1; r >= 0; r--) {
        var rp = ripples[r];
        rp.life -= dt;
        var p = 1 - Math.max(0, rp.life / rp.maxLife);
        rp.r = 4 + (rp.maxR - 4) * (1 - Math.pow(1 - p, 2));
        if (rp.life <= 0) ripples.splice(r, 1);
      }
      for (var b = beams.length - 1; b >= 0; b--) {
        beams[b].life -= dt;
        if (beams[b].life <= 0) beams.splice(b, 1);
      }
      for (var j = particles.length - 1; j >= 0; j--) {
        var pt = particles[j];
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vx *= 0.92;
        pt.vy *= 0.92;
        pt.life -= dt;
        if (pt.life <= 0) particles.splice(j, 1);
      }

      var targetZoom = 1;
      var tx = W / 2;
      var ty = H / 2;
      if (state && state.finished && state.winnerTankId) {
        for (var t = 0; t < state.tanks.length; t++) {
          if (state.tanks[t].id === state.winnerTankId) {
            targetZoom = 1.65;
            tx = state.tanks[t].x;
            ty = state.tanks[t].y;
            break;
          }
        }
      }
      var lerp = Math.min(1, dt * 3.8);
      zoom += (targetZoom - zoom) * lerp;
      camX += (tx - camX) * lerp;
      camY += (ty - camY) * lerp;
    }

    function drawRoundRect(x, y, w, h, r) {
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

    function drawWalls(walls, hw, showDebug) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = hw * 2;
      ctx.beginPath();
      for (var i = 4; i < walls.length; i++) {
        var w = walls[i];
        ctx.moveTo(w.x1, w.y1);
        ctx.lineTo(w.x2, w.y2);
      }
      ctx.stroke();

      ctx.strokeStyle = '#1e242b';
      ctx.lineWidth = hw * 2 + 2;
      drawRoundRect(0, 0, W, H, 8);
      ctx.stroke();

      if (showDebug) {
        ctx.fillStyle = '#0ea5e9';
        for (var j = 0; j < walls.length; j++) {
          var dw = walls[j];
          ctx.beginPath();
          ctx.arc(dw.x1, dw.y1, 2.5, 0, Math.PI * 2);
          ctx.arc(dw.x2, dw.y2, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    function drawTracks() {
      ctx.save();
      for (var i = 0; i < tracks.length; i++) {
        var tr = tracks[i];
        ctx.save();
        ctx.translate(tr.x, tr.y);
        ctx.rotate(tr.angle);
        ctx.fillStyle = 'rgba(148, 163, 184, ' + tr.alpha.toFixed(3) + ')';
        ctx.fillRect(-3, -10.5, 5, 3);
        ctx.fillRect(-3, 7.5, 5, 3);
        ctx.restore();
      }
      ctx.restore();
    }

    function drawItems(items, time) {
      if (!items || items.length === 0) return;
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var pulse = 1 + Math.sin(time * 5 + it.id) * 0.08;
        ctx.save();
        ctx.translate(it.x, it.y);
        ctx.scale(pulse, pulse);

        var accent = it.type === 'laser' ? '#06b6d4'
          : it.type === 'shotgun' ? '#ea580c'
          : it.type === 'homing' ? '#9333ea'
          : '#16a34a';

        ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
        drawRoundRect(-13, -11, 26, 26, 7);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2.2;
        drawRoundRect(-13, -13, 26, 26, 7);
        ctx.fill();
        ctx.stroke();

        // Minimalist weapon glyphs
        ctx.fillStyle = accent;
        ctx.strokeStyle = accent;
        if (it.type === 'laser') {
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(-7, 6);
          ctx.lineTo(1, -2);
          ctx.lineTo(7, -7);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(6.5, -6.5, 2.2, 0, Math.PI * 2);
          ctx.fill();
        } else if (it.type === 'shotgun') {
          ctx.beginPath();
          ctx.arc(-5, -4, 2.4, 0, Math.PI * 2);
          ctx.arc(5, -4, 2.4, 0, Math.PI * 2);
          ctx.arc(0, 4.5, 2.6, 0, Math.PI * 2);
          ctx.fill();
        } else if (it.type === 'homing') {
          ctx.beginPath();
          ctx.moveTo(0, -8);
          ctx.lineTo(6.5, 6);
          ctx.lineTo(0, 3);
          ctx.lineTo(-6.5, 6);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(0, 0, 7, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    function drawMines(mines, time) {
      if (!mines || mines.length === 0) return;
      for (var i = 0; i < mines.length; i++) {
        var mn = mines[i];
        ctx.save();
        ctx.translate(mn.x, mn.y);
        if (!mn.armed) {
          ctx.strokeStyle = 'rgba(22, 163, 74, 0.78)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(0, 0, 8, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#16a34a';
          ctx.beginPath();
          ctx.arc(0, 0, 3, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Armed stealth mine: very faint pulsing red dot
          var blink = 0.22 + 0.22 * (0.5 + 0.5 * Math.sin(time * 7 + mn.id));
          ctx.fillStyle = 'rgba(225, 29, 72, ' + blink.toFixed(3) + ')';
          ctx.beginPath();
          ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(31, 41, 55, 0.28)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.arc(0, 0, 12, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    function drawLaserPreviews(state) {
      for (var i = 0; i < state.tanks.length; i++) {
        var tk = state.tanks[i];
        if (!tk.alive || tk.weapon !== 'laser') continue;
        var sx = tk.x + Math.cos(tk.aim) * 18;
        var sy = tk.y + Math.sin(tk.aim) * 18;
        var trace = Engine.traceLaser(
          sx, sy, tk.aim, state.walls, state.wallHalfWidth,
          Engine.CONFIG.LASER_MAX_BOUNCES, Engine.CONFIG.LASER_MAX_RANGE,
          null, tk, state.friendlyFire, false
        );
        if (trace.points.length < 2) continue;
        ctx.save();
        ctx.strokeStyle = 'rgba(6, 182, 212, 0.48)';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.moveTo(trace.points[0].x, trace.points[0].y);
        for (var p = 1; p < trace.points.length; p++) {
          ctx.lineTo(trace.points[p].x, trace.points[p].y);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    function drawBeams() {
      for (var i = 0; i < beams.length; i++) {
        var bm = beams[i];
        if (!bm.points || bm.points.length < 2) continue;
        var alpha = Math.max(0, bm.life / bm.maxLife);
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(6, 182, 212, ' + (alpha * 0.4).toFixed(3) + ')';
        ctx.lineWidth = 10 * alpha + 2;
        ctx.beginPath();
        ctx.moveTo(bm.points[0].x, bm.points[0].y);
        for (var p = 1; p < bm.points.length; p++) ctx.lineTo(bm.points[p].x, bm.points[p].y);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(236, 254, 255, ' + alpha.toFixed(3) + ')';
        ctx.lineWidth = 3 * alpha + 0.8;
        ctx.stroke();
        ctx.restore();
      }
    }

    function drawRipples() {
      ctx.save();
      for (var i = 0; i < ripples.length; i++) {
        var rp = ripples[i];
        var alpha = Math.max(0, rp.life / rp.maxLife);
        ctx.strokeStyle = rp.color || '#f59e0b';
        ctx.globalAlpha = alpha * 0.85;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawTank(tank, isWinner) {
      if (!tank.alive) return;

      if (isWinner) {
        ctx.save();
        ctx.translate(tank.x, tank.y);
        var haloCol = tank.color === '#1f2937' ? '#e11d48' : tank.color;
        ctx.fillStyle = hexToRgba(haloCol, 0.14);
        ctx.beginPath();
        ctx.arc(0, 0, 56, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = hexToRgba(haloCol, 0.32);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 38, 0, Math.PI * 2);
        ctx.stroke();

        var b = 30;
        var len = 7;
        ctx.strokeStyle = haloCol;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(-b, -b + len); ctx.lineTo(-b, -b); ctx.lineTo(-b + len, -b);
        ctx.moveTo(b - len, -b); ctx.lineTo(b, -b); ctx.lineTo(b, -b + len);
        ctx.moveTo(b, b - len); ctx.lineTo(b, b); ctx.lineTo(b - len, b);
        ctx.moveTo(-b + len, b); ctx.lineTo(-b, b); ctx.lineTo(-b, b - len);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(tank.x, tank.y);

      ctx.fillStyle = 'rgba(15, 23, 42, 0.12)';
      ctx.beginPath();
      ctx.ellipse(0, 2, 16, 13, tank.bodyAngle, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.rotate(tank.bodyAngle);
      ctx.fillStyle = shadeColor(tank.color, -0.25);
      drawRoundRect(-14, -12.5, 28, 5.5, 2);
      ctx.fill();
      drawRoundRect(-14, 7, 28, 5.5, 2);
      ctx.fill();

      ctx.fillStyle = tank.color;
      ctx.strokeStyle = shadeColor(tank.color, -0.35);
      ctx.lineWidth = 1.4;
      drawRoundRect(-12.5, -8.5, 25, 17, 3.5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      drawRoundRect(-9, -5.5, 18, 4.5, 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.rotate(tank.aim);
      ctx.fillStyle = shadeColor(tank.color, -0.22);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
      ctx.lineWidth = 1;
      drawRoundRect(2, -2.8, 17, 5.6, 1.8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = tank.color;
      ctx.beginPath();
      ctx.arc(0, 0, 7.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = shadeColor(tank.color, -0.35);
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.arc(-1.8, -1.8, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.restore();
    }

    function drawTankLabel(tank) {
      if (!tank.alive) return;
      ctx.save();
      var badge = '';
      if (tank.weapon === 'laser') badge = ' ⚡激光';
      else if (tank.weapon === 'shotgun') badge = ' 散弹×' + tank.weaponAmmo;
      else if (tank.weapon === 'homing') badge = ' 导弹';
      else if (tank.weapon === 'mine') badge = ' 地雷×' + tank.weaponAmmo;

      var label = tank.name + badge;
      ctx.font = 'bold 11.5px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.strokeText(label, tank.x, tank.y - 19);
      ctx.fillStyle = tank.color === '#64748b' ? '#334155' : tank.color;
      ctx.fillText(label, tank.x, tank.y - 19);

      if (tank.taunt && tank.tauntTimer > 0) {
        ctx.font = '10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
        var tw = ctx.measureText(tank.taunt).width;
        var pw = tw + 12;
        var ph = 18;
        var px = Math.max(4, Math.min(W - pw - 4, tank.x - pw / 2));
        var py = Math.max(4, tank.y - 54);
        ctx.globalAlpha = Math.min(1, tank.tauntTimer * 2);
        ctx.fillStyle = 'rgba(17, 24, 39, 0.88)';
        drawRoundRect(px, py, pw, ph, 6);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tank.taunt, px + pw / 2, py + ph / 2 + 0.5);
      }
      ctx.restore();
    }

    function drawBullets(bullets, showDebug) {
      for (var i = 0; i < bullets.length; i++) {
        var b = bullets[i];
        var isHoming = b.type === 'homing';
        var isPellet = b.type === 'pellet';

        if (b.trail && b.trail.length > 1) {
          for (var t = 1; t < b.trail.length; t++) {
            var p0 = b.trail[t - 1];
            var p1 = b.trail[t];
            var frac = t / b.trail.length;
            ctx.strokeStyle = isHoming
              ? 'rgba(147, 51, 234, ' + (frac * 0.52).toFixed(3) + ')'
              : isPellet
                ? 'rgba(234, 88, 12, ' + (frac * 0.42).toFixed(3) + ')'
                : 'rgba(100, 116, 139, ' + (frac * 0.42).toFixed(3) + ')';
            ctx.lineWidth = frac * (isHoming ? 6 : isPellet ? 3.8 : 5.2);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.stroke();
          }
        }
        if (showDebug) {
          ctx.save();
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
          ctx.setLineDash([4, 3]);
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(b.x, b.y);
          ctx.lineTo(b.x + b.vx * 0.35, b.y + b.vy * 0.35);
          ctx.stroke();
          ctx.restore();
        }
        if (isHoming) {
          ctx.save();
          ctx.translate(b.x, b.y);
          ctx.rotate(Math.atan2(b.vy, b.vx));
          ctx.fillStyle = '#7e22ce';
          ctx.beginPath();
          ctx.moveTo(8, 0);
          ctx.lineTo(-5, -4.5);
          ctx.lineTo(-3, 0);
          ctx.lineTo(-5, 4.5);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        } else {
          ctx.fillStyle = isPellet ? '#c2410c' : '#111827';
          ctx.beginPath();
          ctx.arc(b.x, b.y, isPellet ? 3.4 : 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = b.bounces > 0 ? '#f59e0b' : 'rgba(255,255,255,0.45)';
          ctx.beginPath();
          ctx.arc(b.x - 1, b.y - 1, isPellet ? 1.1 : 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    function drawParticles() {
      ctx.save();
      for (var i = 0; i < particles.length; i++) {
        var p = particles[i];
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    function drawSafeZone(sz, time) {
      if (!sz.enabled || !sz.shrinking) return;
      ctx.save();
      ctx.strokeStyle = 'rgba(225, 29, 72, 0.72)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = -time * 26;
      ctx.beginPath();
      ctx.arc(sz.x, sz.y, Math.max(0, sz.radius), 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(225, 29, 72, 0.08)';
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.arc(sz.x, sz.y, Math.max(0, sz.radius), 0, Math.PI * 2, true);
      ctx.fill('evenodd');
      ctx.restore();
    }

    function drawDebugTeammates(state) {
      ctx.save();
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.5;
      for (var i = 0; i < state.tanks.length; i++) {
        var a = state.tanks[i];
        if (!a.alive) continue;
        for (var j = i + 1; j < state.tanks.length; j++) {
          var b = state.tanks[j];
          if (!b.alive || a.teamId !== b.teamId) continue;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    function hexToRgba(hex, a) {
      var h = (hex || '#e11d48').replace('#', '');
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      var num = parseInt(h, 16);
      return 'rgba(' + ((num >> 16) & 255) + ',' + ((num >> 8) & 255) + ',' + (num & 255) + ',' + a + ')';
    }

    function shadeColor(hex, factor) {
      var h = (hex || '#2563eb').replace('#', '');
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      var num = parseInt(h, 16);
      var k = 1 + factor;
      var r = Math.max(0, Math.min(255, Math.round(((num >> 16) & 255) * k)));
      var g = Math.max(0, Math.min(255, Math.round(((num >> 8) & 255) * k)));
      var b = Math.max(0, Math.min(255, Math.round((num & 255) * k)));
      return 'rgb(' + r + ',' + g + ',' + b + ')';
    }

    function render(state, showDebug) {
      ctx.fillStyle = '#eef1f5';
      ctx.fillRect(0, 0, CW, CH);

      ctx.save();
      ctx.translate(CW / 2, CH / 2);
      ctx.scale(zoom, zoom);
      ctx.translate(-camX, -camY);

      ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
      drawRoundRect(-2, 4, W + 4, H + 4, 10);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      drawRoundRect(0, 0, W, H, 8);
      ctx.fill();

      ctx.save();
      drawRoundRect(0, 0, W, H, 8);
      ctx.clip();

      drawTracks();
      drawSafeZone(state.safeZone, state.time);
      drawMines(state.mines, state.time);
      drawItems(state.items, state.time);
      drawLaserPreviews(state);
      if (showDebug && state.mode !== 'ffa') drawDebugTeammates(state);
      drawRipples();
      drawBeams();
      drawBullets(state.bullets, showDebug);

      for (var i = 0; i < state.tanks.length; i++) {
        var tk = state.tanks[i];
        drawTank(tk, state.finished && state.winnerTankId === tk.id);
      }

      drawParticles();
      ctx.restore();

      drawWalls(state.walls, state.wallHalfWidth, showDebug);

      for (var j = 0; j < state.tanks.length; j++) {
        drawTankLabel(state.tanks[j]);
      }

      ctx.restore();
    }

    return {
      resize: resize,
      clearEffects: clearEffects,
      consumeEvents: consumeEvents,
      updateEffects: updateEffects,
      render: render
    };
  }

  TA.Renderer = {
    createRenderer: createRenderer
  };
})(window);
