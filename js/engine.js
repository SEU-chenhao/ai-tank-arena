(function (global) {
  'use strict';

  var TA = (global.TankArena = global.TankArena || {});
  var Maps = TA.Maps;

  var CONFIG = {
    DT: 1 / 60,
    MAX_TIME: 75,
    WIDTH: Maps.WIDTH,
    HEIGHT: Maps.HEIGHT,
    WALL_HALF_WIDTH: Maps.WALL_HALF_WIDTH,
    TANK_RADIUS: 15,
    TANK_SPEED: 145,
    BULLET_RADIUS: 4.5,
    BULLET_SPEED: 290,
    MAX_BOUNCES: 5,
    BULLET_MAX_AGE: 6.5,
    COOLDOWN: 0.42,
    MAX_ACTIVE_BULLETS: 5,
    ZONE_START_TIME: 40,
    ZONE_SHRINK_DURATION: 30,
    ZONE_INITIAL_RADIUS: 460,
    ZONE_FINAL_RADIUS: 45,
    ZONE_OUTSIDE_LIMIT: 1.5,
    ITEM_FIRST_SPAWN: 3.5,
    ITEM_SPAWN_INTERVAL: 7.5,
    ITEM_MAX_COUNT: 2,
    ITEM_RADIUS: 14,
    LASER_MAX_BOUNCES: 2,
    LASER_MAX_RANGE: 780,
    SHOTGUN_PELLETS: 5,
    SHOTGUN_SPEED: 340,
    SHOTGUN_MAX_AGE: 1.6,
    SHOTGUN_MAX_BOUNCES: 2,
    HOMING_SPEED: 225,
    HOMING_TURN_RATE: 2.6,
    HOMING_ARM_TIME: 0.35,
    HOMING_MAX_AGE: 6.0,
    HOMING_MAX_BOUNCES: 3,
    MINE_ARM_TIME: 1.4,
    MINE_TRIGGER_RADIUS: 26,
    MINE_BLAST_RADIUS: 46,
    MINE_SELF_CLEAR_DIST: 34,
    MINE_MAX_AGE: 16
  };

  var WEAPON_META = {
    normal: { id: 'normal', label: '普通炮', ammo: 0, cooldown: 0.42 },
    laser: { id: 'laser', label: '激光炮', ammo: 1, cooldown: 0.55 },
    shotgun: { id: 'shotgun', label: '散弹', ammo: 2, cooldown: 0.52 },
    homing: { id: 'homing', label: '追踪导弹', ammo: 1, cooldown: 0.55 },
    mine: { id: 'mine', label: '地雷', ammo: 2, cooldown: 0.48 }
  };

  var WEAPON_POOL = ['laser', 'shotgun', 'homing', 'mine'];

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function normalizeAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function distSq(ax, ay, bx, by) {
    var dx = ax - bx;
    var dy = ay - by;
    return dx * dx + dy * dy;
  }

  function dist(ax, ay, bx, by) {
    return Math.hypot(ax - bx, ay - by);
  }

  function closestPointOnSegment(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1;
    var dy = y2 - y1;
    var lenSq = dx * dx + dy * dy;
    var t = 0;
    if (lenSq > 1e-8) {
      t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
    }
    return { x: x1 + t * dx, y: y1 + t * dy };
  }

  function stripLLMCode(rawCode) {
    if (typeof rawCode !== 'string') return '';
    var text = rawCode.trim();
    if (!text) return '';

    var fenceRegex = /```(?:javascript|js|ts|typescript)?\s*\r?\n([\s\S]*?)```/gi;
    var match;
    var blocks = [];
    while ((match = fenceRegex.exec(text)) !== null) {
      blocks.push(match[1].trim());
    }
    if (blocks.length > 0) {
      for (var i = 0; i < blocks.length; i++) {
        if (/\bdecide\b/.test(blocks[i])) return blocks[i];
      }
      blocks.sort(function (a, b) {
        return b.length - a.length;
      });
      return blocks[0];
    }
    return text;
  }

  var _compileCache = {};
  var _compileCacheKeys = [];
  var COMPILE_CACHE_MAX = 64;

  function compileBotCode(rawCode) {
    var clean = stripLLMCode(rawCode);
    if (!clean) {
      return { ok: false, fn: null, cleanCode: '', error: '代码为空，请输入或粘贴包含 decide(state, memory) 的 JS 函数。' };
    }

    if (Object.prototype.hasOwnProperty.call(_compileCache, clean)) {
      return { ok: true, fn: _compileCache[clean], cleanCode: clean, error: null };
    }

    var prepared = clean
      .replace(/^\s*export\s+default\s+/gm, '')
      .replace(/^\s*export\s+(?=(?:function|const|let|var)\s+)/gm, '');

    var wrapped =
      '"use strict";\n' +
      'var __decide__;\n' +
      'try {\n' +
      prepared + '\n' +
      '  if (typeof decide === "function") { __decide__ = decide; }\n' +
      '} catch (__e) { throw __e; }\n' +
      'return __decide__;';

    var compiledFn = null;
    try {
      compiledFn = new Function(wrapped)();
    } catch (e1) {
      try {
        var maybeFn = new Function('"use strict";\n' + prepared)();
        if (typeof maybeFn === 'function') {
          compiledFn = maybeFn;
        } else {
          return { ok: false, fn: null, cleanCode: clean, error: '语法错误：' + (e1 && e1.message ? e1.message : String(e1)) };
        }
      } catch (e2) {
        return { ok: false, fn: null, cleanCode: clean, error: '语法错误：' + (e1 && e1.message ? e1.message : String(e1)) };
      }
    }

    if (typeof compiledFn !== 'function') {
      return { ok: false, fn: null, cleanCode: clean, error: '未找到有效的入口函数 `function decide(state, memory)`。' };
    }

    if (_compileCacheKeys.length >= COMPILE_CACHE_MAX) {
      var oldest = _compileCacheKeys.shift();
      delete _compileCache[oldest];
    }
    _compileCache[clean] = compiledFn;
    _compileCacheKeys.push(clean);

    return { ok: true, fn: compiledFn, cleanCode: clean, error: null };
  }

  function formatTeamShape(teams) {
    if (!teams || teams.length === 0) return '空';
    var counts = teams.map(function (t) { return t.memberIds.length; });
    counts.sort(function (a, b) { return b - a; });
    return counts.join('v');
  }

  function assignTeams(botDefs, mode) {
    var m = mode === 'ffa' ? 'ffa' : 'team';
    var teamDefs = [];
    var assignments = [];

    if (m === 'ffa') {
      for (var i = 0; i < botDefs.length; i++) {
        var tid = 'team-' + i;
        teamDefs.push({ id: tid, key: String(i + 1), name: botDefs[i].name, memberIds: [botDefs[i].id] });
        assignments.push(tid);
      }
      var ffaShort = botDefs.length === 2 ? '1v1' : botDefs.length + '人FFA';
      var ffaLabel = botDefs.length === 2 ? '1v1 单挑' : botDefs.length + '人自由混战';
      return { mode: 'ffa', shortLabel: ffaShort, modeLabel: ffaLabel, teams: teamDefs, tankTeams: assignments };
    }

    var byKey = {};
    var order = [];
    for (var j = 0; j < botDefs.length; j++) {
      var rawKey = (botDefs[j].team || 'A').toString().toUpperCase();
      if (!byKey[rawKey]) {
        byKey[rawKey] = { id: 'team-' + rawKey, key: rawKey, name: '队' + rawKey, memberIds: [] };
        order.push(rawKey);
      }
      byKey[rawKey].memberIds.push(botDefs[j].id);
      assignments.push(byKey[rawKey].id);
    }
    order.sort();
    for (var k = 0; k < order.length; k++) {
      teamDefs.push(byKey[order[k]]);
    }
    var shape = formatTeamShape(teamDefs);
    var label = shape === '1v1' ? '1v1 单挑' : shape + ' 组队混战';
    return { mode: 'team', shortLabel: shape, modeLabel: label, teams: teamDefs, tankTeams: assignments };
  }

  function getModeLabel(mode, botDefs) {
    if (Array.isArray(botDefs) && botDefs.length > 0) {
      return assignTeams(botDefs, mode).modeLabel;
    }
    if (mode === 'ffa') return '自由混战 FFA';
    return '组队混战';
  }

  function traceLaser(startX, startY, angle, walls, wallHalfWidth, maxBounces, maxRange, tanks, shooter, friendlyFire, hitTanks) {
    var stepSize = 5;
    var dx = Math.cos(angle);
    var dy = Math.sin(angle);
    var x = startX;
    var y = startY;
    var bounces = 0;
    var traveled = 0;
    var pts = [{ x: x, y: y }];
    var hitTank = null;

    var wallHitDist = wallHalfWidth + 1.5;
    var wallHitDistSq = wallHitDist * wallHitDist;
    var tankHitDist = CONFIG.TANK_RADIUS + 2;
    var tankHitDistSq = tankHitDist * tankHitDist;

    while (traveled < maxRange) {
      x += dx * stepSize;
      y += dy * stepSize;
      traveled += stepSize;

      // Wall collision & reflection
      var bestD2 = Infinity;
      var bestCp = null;
      for (var i = 0; i < walls.length; i++) {
        var w = walls[i];
        var cp = closestPointOnSegment(x, y, w.x1, w.y1, w.x2, w.y2);
        var wx = x - cp.x;
        var wy = y - cp.y;
        var d2 = wx * wx + wy * wy;
        if (d2 < wallHitDistSq && d2 < bestD2) {
          bestD2 = d2;
          bestCp = cp;
        }
      }

      if (bestCp) {
        pts.push({ x: bestCp.x, y: bestCp.y });
        if (bounces >= maxBounces) {
          return { points: pts, hitTank: null, bounces: bounces };
        }
        var ndx = x - bestCp.x;
        var ndy = y - bestCp.y;
        var nd = Math.hypot(ndx, ndy);
        var nx = nd > 1e-6 ? ndx / nd : -dx;
        var ny = nd > 1e-6 ? ndy / nd : -dy;
        var dot = dx * nx + dy * ny;
        if (dot < 0) {
          dx -= 2 * dot * nx;
          dy -= 2 * dot * ny;
        }
        var nl = Math.hypot(dx, dy) || 1;
        dx /= nl;
        dy /= nl;
        x = bestCp.x + nx * (wallHitDist + 1);
        y = bestCp.y + ny * (wallHitDist + 1);
        bounces += 1;
        continue;
      }

      if (hitTanks && tanks) {
        for (var ti = 0; ti < tanks.length; ti++) {
          var tk = tanks[ti];
          if (!tk.alive) continue;
          if (tk.id === shooter.id && bounces === 0) continue;
          if (tk.teamId === shooter.teamId && tk.id !== shooter.id && !friendlyFire) continue;
          if (distSq(x, y, tk.x, tk.y) <= tankHitDistSq) {
            pts.push({ x: x, y: y });
            hitTank = tk;
            return { points: pts, hitTank: hitTank, bounces: bounces };
          }
        }
      }
    }

    pts.push({ x: x, y: y });
    return { points: pts, hitTank: null, bounces: bounces };
  }

  function createEngine(options) {
    var opts = options || {};
    var rawMode = opts.mode === 'ffa' ? 'ffa' : 'team';
    var friendlyFire = opts.friendlyFire !== false;
    var specialWeapons = opts.specialWeapons !== false;
    var enableZone = opts.enableZone !== false;
    var recordEvents = opts.recordEvents !== false;
    var rngSeed = typeof opts.seed === 'number' ? opts.seed : Math.floor(Math.random() * 1e9);

    var rngState = rngSeed >>> 0;
    function rand() {
      rngState = (rngState * 1664525 + 1013904223) >>> 0;
      return rngState / 4294967296;
    }

    var mapDef = Maps.buildMap(opts.mapId || 'minimal', rngSeed);
    var walls = mapDef.walls;
    // Freeze walls once so every bot receives a safe read-only reference with zero per-frame cloning
    for (var wf = 0; wf < walls.length; wf++) {
      Object.freeze(walls[wf]);
    }
    Object.freeze(walls);
    var spawns = mapDef.spawns;

    var rawBots = (opts.bots || []).slice(0, 10);
    var teamInfo = assignTeams(rawBots, rawMode);
    var mode = teamInfo.mode;

    var spawnOrder = [];
    for (var si = 0; si < spawns.length; si++) spawnOrder.push(si);
    if (opts.shuffleSpawns !== false) {
      for (var k = spawnOrder.length - 1; k > 0; k--) {
        var j = Math.floor(rand() * (k + 1));
        var tmp = spawnOrder[k];
        spawnOrder[k] = spawnOrder[j];
        spawnOrder[j] = tmp;
      }
    }

    var tanks = [];
    var memories = {};
    var compiled = {};

    for (var i = 0; i < rawBots.length; i++) {
      var b = rawBots[i];
      var sp = spawns[spawnOrder[i % spawnOrder.length]];
      var angleToCenter = Math.atan2(CONFIG.HEIGHT / 2 - sp.y, CONFIG.WIDTH / 2 - sp.x);
      var comp = typeof b._compiledFn === 'function'
        ? { ok: true, fn: b._compiledFn, error: null }
        : compileBotCode(b.code || '');
      compiled[b.id] = comp.ok ? comp.fn : null;
      memories[b.id] = {};

      tanks.push({
        id: b.id,
        name: b.name || 'Bot-' + (i + 1),
        color: b.color || '#2563eb',
        teamId: teamInfo.tankTeams[i],
        x: sp.x,
        y: sp.y,
        vx: 0,
        vy: 0,
        bodyAngle: angleToCenter,
        aim: angleToCenter,
        alive: true,
        cooldown: 0.26 + (i % 6) * 0.03,
        weapon: 'normal',
        weaponAmmo: 0,
        outsideTimer: 0,
        taunt: '',
        tauntTimer: 0,
        deathTime: null,
        deathReason: '',
        killedList: [],
        stats: {
          kills: 0,
          teamKills: 0,
          selfKills: 0,
          ricochetKills: 0,
          shots: 0,
          itemsPicked: 0,
          wallHits: 0,
          ticks: 0,
          errors: 0,
          lastError: comp.ok ? '' : (comp.error || '编译失败'),
          maxCallMs: 0,
          totalCallMs: 0,
          emaCallMs: 0,
          survivalTime: 0
        },
        muzzleFlash: 0,
        trailDist: 0,
        lastAction: null,
        aiPhase: i % 2
      });
    }

    var state = {
      mode: mode,
      shortLabel: teamInfo.shortLabel,
      modeLabel: teamInfo.modeLabel,
      friendlyFire: friendlyFire,
      specialWeapons: specialWeapons,
      enableZone: enableZone,
      mapId: mapDef.id,
      mapName: mapDef.name,
      width: CONFIG.WIDTH,
      height: CONFIG.HEIGHT,
      wallHalfWidth: CONFIG.WALL_HALF_WIDTH,
      walls: walls,
      teams: teamInfo.teams,
      time: 0,
      maxTime: CONFIG.MAX_TIME,
      tick: 0,
      finished: false,
      winnerTeamId: null,
      winnerTankId: null,
      tanks: tanks,
      bullets: [],
      items: [],
      mines: [],
      nextBulletId: 1,
      nextItemId: 1,
      nextMineId: 1,
      nextItemTimer: CONFIG.ITEM_FIRST_SPAWN,
      safeZone: {
        enabled: enableZone,
        x: CONFIG.WIDTH / 2,
        y: CONFIG.HEIGHT / 2,
        radius: CONFIG.ZONE_INITIAL_RADIUS,
        shrinking: false
      },
      killFeed: [],
      events: []
    };

    function pushEvent(evt) {
      if (!recordEvents) return;
      state.events.push(evt);
    }

    function pushFeed(text, color) {
      state.killFeed.unshift({ time: state.time, text: text, color: color || '#1f2937' });
      if (state.killFeed.length > 18) state.killFeed.pop();
    }

    function countActiveBullets(ownerId) {
      var n = 0;
      for (var i = 0; i < state.bullets.length; i++) {
        if (state.bullets[i].ownerId === ownerId && state.bullets[i].type === 'normal') n += 1;
      }
      return n;
    }

    function findTankById(id) {
      for (var i = 0; i < state.tanks.length; i++) {
        if (state.tanks[i].id === id) return state.tanks[i];
      }
      return null;
    }

    function resolveTankWalls(tank) {
      var minDist = CONFIG.TANK_RADIUS + CONFIG.WALL_HALF_WIDTH;
      var minDistSq = minDist * minDist;
      var collided = false;

      for (var pass = 0; pass < 2; pass++) {
        for (var i = 0; i < walls.length; i++) {
          var w = walls[i];
          var cp = closestPointOnSegment(tank.x, tank.y, w.x1, w.y1, w.x2, w.y2);
          var dx = tank.x - cp.x;
          var dy = tank.y - cp.y;
          var d2 = dx * dx + dy * dy;
          if (d2 < minDistSq) {
            collided = true;
            if (d2 > 1e-6) {
              var d = Math.sqrt(d2);
              var push = minDist - d;
              tank.x += (dx / d) * push;
              tank.y += (dy / d) * push;
            } else {
              var sx = w.x2 - w.x1;
              var sy = w.y2 - w.y1;
              var sl = Math.hypot(sx, sy) || 1;
              var nx = -sy / sl;
              var ny = sx / sl;
              if (nx * (CONFIG.WIDTH / 2 - tank.x) + ny * (CONFIG.HEIGHT / 2 - tank.y) < 0) {
                nx = -nx;
                ny = -ny;
              }
              tank.x += nx * minDist;
              tank.y += ny * minDist;
            }
          }
        }
      }

      var pad = CONFIG.TANK_RADIUS + CONFIG.WALL_HALF_WIDTH;
      if (tank.x < pad) { tank.x = pad; collided = true; }
      if (tank.x > CONFIG.WIDTH - pad) { tank.x = CONFIG.WIDTH - pad; collided = true; }
      if (tank.y < pad) { tank.y = pad; collided = true; }
      if (tank.y > CONFIG.HEIGHT - pad) { tank.y = CONFIG.HEIGHT - pad; collided = true; }
      return collided;
    }

    function resolveTankToTank() {
      var minD = CONFIG.TANK_RADIUS * 2;
      var minD2 = minD * minD;
      for (var i = 0; i < state.tanks.length; i++) {
        var a = state.tanks[i];
        if (!a.alive) continue;
        for (var j = i + 1; j < state.tanks.length; j++) {
          var b = state.tanks[j];
          if (!b.alive) continue;
          var dx = b.x - a.x;
          var dy = b.y - a.y;
          var d2 = dx * dx + dy * dy;
          if (d2 < minD2) {
            var d = d2 > 1e-6 ? Math.sqrt(d2) : 0.01;
            var overlap = (minD - d) * 0.5;
            var nx = dx / d;
            var ny = dy / d;
            a.x -= nx * overlap;
            a.y -= ny * overlap;
            b.x += nx * overlap;
            b.y += ny * overlap;
            resolveTankWalls(a);
            resolveTankWalls(b);
          }
        }
      }
    }

    function spawnItem() {
      if (!specialWeapons || state.items.length >= CONFIG.ITEM_MAX_COUNT) return;
      for (var attempt = 0; attempt < 40; attempt++) {
        var col = Math.floor(rand() * Maps.COLS);
        var row = Math.floor(rand() * Maps.ROWS);
        var ix = (col + 0.5) * Maps.CELL;
        var iy = (row + 0.5) * Maps.CELL;
        if (state.safeZone.shrinking && dist(ix, iy, state.safeZone.x, state.safeZone.y) > state.safeZone.radius - 30) {
          continue;
        }
        var bad = false;
        for (var ti = 0; ti < state.tanks.length; ti++) {
          if (state.tanks[ti].alive && distSq(ix, iy, state.tanks[ti].x, state.tanks[ti].y) < 56 * 56) {
            bad = true;
            break;
          }
        }
        if (bad) continue;
        for (var ii = 0; ii < state.items.length; ii++) {
          if (distSq(ix, iy, state.items[ii].x, state.items[ii].y) < 90 * 90) {
            bad = true;
            break;
          }
        }
        if (bad) continue;
        var type = WEAPON_POOL[Math.floor(rand() * WEAPON_POOL.length)];
        state.items.push({
          id: state.nextItemId++,
          type: type,
          x: ix,
          y: iy,
          bornAt: state.time
        });
        pushEvent({ type: 'itemSpawn', x: ix, y: iy, itemType: type });
        return;
      }
    }

    function buildBotView(me) {
      var teammates = [];
      var enemies = [];
      for (var i = 0; i < state.tanks.length; i++) {
        var t = state.tanks[i];
        if (!t.alive || t.id === me.id) continue;
        var entry = {
          id: t.id,
          name: t.name,
          teamId: t.teamId,
          x: t.x,
          y: t.y,
          vx: t.vx,
          vy: t.vy,
          aim: t.aim,
          weapon: t.weapon,
          distance: dist(me.x, me.y, t.x, t.y)
        };
        if (t.teamId === me.teamId) teammates.push(entry);
        else enemies.push(entry);
      }

      var bullets = [];
      for (var b = 0; b < state.bullets.length; b++) {
        var bl = state.bullets[b];
        var isMine = bl.ownerId === me.id;
        var isTeam = bl.teamId === me.teamId && !isMine;
        var canHurtMe = isMine ? bl.bounces >= 1 : (isTeam ? state.friendlyFire : true);
        bullets.push({
          id: bl.id,
          type: bl.type,
          ownerId: bl.ownerId,
          teamId: bl.teamId,
          isMine: isMine,
          isTeammate: isTeam,
          canHurtMe: canHurtMe,
          x: bl.x,
          y: bl.y,
          vx: bl.vx,
          vy: bl.vy,
          bounces: bl.bounces,
          maxBounces: bl.maxBounces,
          age: bl.age,
          maxAge: bl.maxAge
        });
      }

      var items = state.items.map(function (it) {
        return { id: it.id, type: it.type, x: it.x, y: it.y };
      });

      var mines = state.mines.map(function (mn) {
        var isMine = mn.ownerId === me.id;
        var isTeam = mn.teamId === me.teamId && !isMine;
        var canHurtMe = isMine ? mn.ownerCleared : (isTeam ? state.friendlyFire : true);
        return {
          id: mn.id,
          ownerId: mn.ownerId,
          teamId: mn.teamId,
          x: mn.x,
          y: mn.y,
          armed: mn.armed,
          triggerRadius: CONFIG.MINE_TRIGGER_RADIUS,
          blastRadius: CONFIG.MINE_BLAST_RADIUS,
          canHurtMe: canHurtMe
        };
      });

      var activeMine = countActiveBullets(me.id);
      var canShoot = me.cooldown <= 0 && (me.weapon !== 'normal' || activeMine < CONFIG.MAX_ACTIVE_BULLETS);
      return {
        time: state.time,
        maxTime: state.maxTime,
        mode: state.mode,
        friendlyFire: state.friendlyFire,
        specialWeapons: state.specialWeapons,
        width: CONFIG.WIDTH,
        height: CONFIG.HEIGHT,
        wallHalfWidth: CONFIG.WALL_HALF_WIDTH,
        walls: walls,
        safeZone: {
          enabled: state.safeZone.enabled,
          x: state.safeZone.x,
          y: state.safeZone.y,
          radius: state.safeZone.radius,
          shrinking: state.safeZone.shrinking,
          outsideLimit: CONFIG.ZONE_OUTSIDE_LIMIT
        },
        me: {
          id: me.id,
          name: me.name,
          teamId: me.teamId,
          x: me.x,
          y: me.y,
          vx: me.vx,
          vy: me.vy,
          aim: me.aim,
          radius: CONFIG.TANK_RADIUS,
          speed: CONFIG.TANK_SPEED,
          bulletRadius: CONFIG.BULLET_RADIUS,
          bulletSpeed: CONFIG.BULLET_SPEED,
          cooldown: me.cooldown,
          weapon: me.weapon,
          weaponAmmo: me.weaponAmmo,
          activeBullets: activeMine,
          maxBullets: CONFIG.MAX_ACTIVE_BULLETS,
          canShoot: canShoot,
          outsideTime: me.outsideTimer,
          kills: me.stats.kills
        },
        teammates: teammates,
        enemies: enemies,
        bullets: bullets,
        items: items,
        mines: mines
      };
    }

    function eliminateTank(target, killer, reason, isRicochet, weaponLabel) {
      if (!target.alive) return;
      target.alive = false;
      target.deathTime = state.time;
      target.stats.survivalTime = state.time;
      var wTag = weaponLabel ? '「' + weaponLabel + '」' : '';

      if (reason === 'zone') {
        target.deathReason = '超时滞留加时圈外被淘汰';
        pushFeed(target.name + ' 滞留加时圈外淘汰', '#d97706');
      } else if (killer && killer.id === target.id) {
        target.deathReason = weaponLabel === '地雷' ? '踩到自己的地雷自杀' : ('被自己的' + (wTag || '反弹炮弹') + '自杀');
        killer.stats.selfKills += 1;
        killer.killedList.push({ id: target.id, name: target.name, color: target.color, isSelf: true, isTeammate: false, isRicochet: Boolean(isRicochet) });
        pushFeed(target.name + ' ' + target.deathReason + '！', '#e11d48');
      } else if (killer && killer.teamId === target.teamId) {
        target.deathReason = '被队友 ' + killer.name + ' ' + (wTag || (isRicochet ? '反弹' : '')) + '误杀';
        killer.stats.teamKills += 1;
        killer.killedList.push({ id: target.id, name: target.name, color: target.color, isSelf: false, isTeammate: true, isRicochet: Boolean(isRicochet) });
        pushFeed(killer.name + ' 误杀了队友 ' + target.name + (wTag ? ' ' + wTag : '') + '！', '#ea580c');
      } else if (killer) {
        killer.stats.kills += 1;
        if (isRicochet) killer.stats.ricochetKills += 1;
        var how = wTag || (isRicochet ? '反弹' : '');
        target.deathReason = '被 ' + killer.name + ' ' + (how ? how + ' ' : '') + '击杀';
        killer.killedList.push({ id: target.id, name: target.name, color: target.color, isSelf: false, isTeammate: false, isRicochet: Boolean(isRicochet) });
        pushFeed(killer.name + ' ' + (how ? how + ' ' : '') + '击毁 ' + target.name, killer.color);
      } else {
        target.deathReason = '阵亡';
      }

      pushEvent({ type: 'explosion', x: target.x, y: target.y, color: target.color });
    }

    function fireWeapon(tk) {
      var w = tk.weapon || 'normal';
      var barrel = CONFIG.TANK_RADIUS + CONFIG.BULLET_RADIUS + 1.5;

      function safeSpawn(angle, offset) {
        var sx = tk.x + Math.cos(angle) * offset;
        var sy = tk.y + Math.sin(angle) * offset;
        for (var wi = 0; wi < walls.length; wi++) {
          var wl = walls[wi];
          var cp = closestPointOnSegment(sx, sy, wl.x1, wl.y1, wl.x2, wl.y2);
          if (dist(sx, sy, cp.x, cp.y) < CONFIG.WALL_HALF_WIDTH + CONFIG.BULLET_RADIUS) {
            return { x: tk.x + Math.cos(angle) * 4, y: tk.y + Math.sin(angle) * 4 };
          }
        }
        return { x: sx, y: sy };
      }

      if (w === 'laser') {
        var lsp = safeSpawn(tk.aim, CONFIG.TANK_RADIUS + 2);
        var trace = traceLaser(
          lsp.x, lsp.y, tk.aim, walls, CONFIG.WALL_HALF_WIDTH,
          CONFIG.LASER_MAX_BOUNCES, CONFIG.LASER_MAX_RANGE,
          state.tanks, tk, friendlyFire, true
        );
        pushEvent({ type: 'laserBeam', points: trace.points, color: '#06b6d4' });
        if (trace.hitTank) {
          eliminateTank(trace.hitTank, tk, 'laser', trace.bounces > 0, '激光炮');
        }
        tk.cooldown = WEAPON_META.laser.cooldown;
        tk.weaponAmmo -= 1;
        tk.stats.shots += 1;
      } else if (w === 'shotgun') {
        var count = CONFIG.SHOTGUN_PELLETS;
        var spread = 0.62;
        for (var p = 0; p < count; p++) {
          var off = (count === 1 ? 0 : (p / (count - 1) - 0.5) * spread);
          var ang = tk.aim + off;
          var sp = safeSpawn(ang, barrel);
          state.bullets.push({
            id: state.nextBulletId++,
            type: 'pellet',
            ownerId: tk.id,
            teamId: tk.teamId,
            x: sp.x,
            y: sp.y,
            vx: Math.cos(ang) * CONFIG.SHOTGUN_SPEED,
            vy: Math.sin(ang) * CONFIG.SHOTGUN_SPEED,
            bounces: 0,
            maxBounces: CONFIG.SHOTGUN_MAX_BOUNCES,
            age: 0,
            maxAge: CONFIG.SHOTGUN_MAX_AGE,
            trail: [{ x: sp.x, y: sp.y }]
          });
        }
        tk.cooldown = WEAPON_META.shotgun.cooldown;
        tk.weaponAmmo -= 1;
        tk.stats.shots += 1;
        pushEvent({ type: 'muzzle', x: tk.x + Math.cos(tk.aim) * barrel, y: tk.y + Math.sin(tk.aim) * barrel, angle: tk.aim });
      } else if (w === 'homing') {
        var hsp = safeSpawn(tk.aim, barrel + 2);
        state.bullets.push({
          id: state.nextBulletId++,
          type: 'homing',
          ownerId: tk.id,
          teamId: tk.teamId,
          x: hsp.x,
          y: hsp.y,
          vx: Math.cos(tk.aim) * CONFIG.HOMING_SPEED,
          vy: Math.sin(tk.aim) * CONFIG.HOMING_SPEED,
          bounces: 0,
          maxBounces: CONFIG.HOMING_MAX_BOUNCES,
          age: 0,
          maxAge: CONFIG.HOMING_MAX_AGE,
          trail: [{ x: hsp.x, y: hsp.y }]
        });
        tk.cooldown = WEAPON_META.homing.cooldown;
        tk.weaponAmmo -= 1;
        tk.stats.shots += 1;
        pushEvent({ type: 'muzzle', x: hsp.x, y: hsp.y, angle: tk.aim });
      } else if (w === 'mine') {
        var mx = tk.x - Math.cos(tk.aim) * 14;
        var my = tk.y - Math.sin(tk.aim) * 14;
        mx = clamp(mx, CONFIG.WALL_HALF_WIDTH + 10, CONFIG.WIDTH - CONFIG.WALL_HALF_WIDTH - 10);
        my = clamp(my, CONFIG.WALL_HALF_WIDTH + 10, CONFIG.HEIGHT - CONFIG.WALL_HALF_WIDTH - 10);
        state.mines.push({
          id: state.nextMineId++,
          ownerId: tk.id,
          teamId: tk.teamId,
          x: mx,
          y: my,
          age: 0,
          armed: false,
          ownerCleared: false
        });
        tk.cooldown = WEAPON_META.mine.cooldown;
        tk.weaponAmmo -= 1;
        tk.stats.shots += 1;
        pushEvent({ type: 'mineDrop', x: mx, y: my });
      } else {
        if (countActiveBullets(tk.id) >= CONFIG.MAX_ACTIVE_BULLETS) return;
        var nsp = safeSpawn(tk.aim, barrel);
        state.bullets.push({
          id: state.nextBulletId++,
          type: 'normal',
          ownerId: tk.id,
          teamId: tk.teamId,
          x: nsp.x,
          y: nsp.y,
          vx: Math.cos(tk.aim) * CONFIG.BULLET_SPEED,
          vy: Math.sin(tk.aim) * CONFIG.BULLET_SPEED,
          bounces: 0,
          maxBounces: CONFIG.MAX_BOUNCES,
          age: 0,
          maxAge: CONFIG.BULLET_MAX_AGE,
          trail: [{ x: nsp.x, y: nsp.y }]
        });
        tk.cooldown = CONFIG.COOLDOWN;
        tk.muzzleFlash = 0.08;
        tk.stats.shots += 1;
        pushEvent({ type: 'muzzle', x: nsp.x, y: nsp.y, angle: tk.aim });
      }

      if (tk.weapon !== 'normal' && tk.weaponAmmo <= 0) {
        tk.weapon = 'normal';
        tk.weaponAmmo = 0;
      }
    }

    function updateBullet(bl, dt) {
      bl.age += dt;
      if (bl.age >= bl.maxAge) return false;

      // Homing missile steering after short arming delay
      if (bl.type === 'homing' && bl.age >= CONFIG.HOMING_ARM_TIME) {
        var best = null;
        var bestD2 = Infinity;
        for (var e = 0; e < state.tanks.length; e++) {
          var cand = state.tanks[e];
          if (!cand.alive || cand.teamId === bl.teamId) continue;
          var d2 = distSq(bl.x, bl.y, cand.x, cand.y);
          if (d2 < bestD2) {
            bestD2 = d2;
            best = cand;
          }
        }
        if (best) {
          var curAng = Math.atan2(bl.vy, bl.vx);
          var desired = Math.atan2(best.y - bl.y, best.x - bl.x);
          var diff = normalizeAngle(desired - curAng);
          var maxTurn = CONFIG.HOMING_TURN_RATE * dt;
          var nextAng = curAng + clamp(diff, -maxTurn, maxTurn);
          bl.vx = Math.cos(nextAng) * CONFIG.HOMING_SPEED;
          bl.vy = Math.sin(nextAng) * CONFIG.HOMING_SPEED;
        }
      }

      var subSteps = 3;
      var subDt = dt / subSteps;
      var br = bl.type === 'pellet' ? 3.4 : bl.type === 'homing' ? 5.2 : CONFIG.BULLET_RADIUS;
      var hitWallDist = br + CONFIG.WALL_HALF_WIDTH;
      var hitWallDistSq = hitWallDist * hitWallDist;

      for (var s = 0; s < subSteps; s++) {
        bl.x += bl.vx * subDt;
        bl.y += bl.vy * subDt;

        if (s === subSteps - 1) {
          bl.trail.push({ x: bl.x, y: bl.y });
          if (bl.trail.length > (bl.type === 'homing' ? 16 : bl.type === 'pellet' ? 7 : 12)) {
            bl.trail.shift();
          }
        }

        var bestD2W = Infinity;
        var bestCp = null;
        for (var i = 0; i < walls.length; i++) {
          var w = walls[i];
          var cp = closestPointOnSegment(bl.x, bl.y, w.x1, w.y1, w.x2, w.y2);
          var dx = bl.x - cp.x;
          var dy = bl.y - cp.y;
          var d2w = dx * dx + dy * dy;
          if (d2w < hitWallDistSq && d2w < bestD2W) {
            bestD2W = d2w;
            bestCp = cp;
          }
        }

        if (bestCp) {
          var ndx = bl.x - bestCp.x;
          var ndy = bl.y - bestCp.y;
          var nd = Math.hypot(ndx, ndy);
          var sp = Math.hypot(bl.vx, bl.vy) || 1;
          var nx = nd > 1e-6 ? ndx / nd : -bl.vx / sp;
          var ny = nd > 1e-6 ? ndy / nd : -bl.vy / sp;
          var dot = bl.vx * nx + bl.vy * ny;
          if (dot < 0) {
            bl.vx -= 2 * dot * nx;
            bl.vy -= 2 * dot * ny;
          }
          bl.x = bestCp.x + nx * (hitWallDist + 0.6);
          bl.y = bestCp.y + ny * (hitWallDist + 0.6);
          bl.bounces += 1;
          pushEvent({ type: 'ripple', x: bestCp.x, y: bestCp.y, color: bl.type === 'homing' ? '#9333ea' : '#f59e0b' });
          if (bl.bounces > bl.maxBounces) return false;
        }

        var hitTankDist = CONFIG.TANK_RADIUS + br;
        var hitTankDistSq = hitTankDist * hitTankDist;
        for (var ti = 0; ti < state.tanks.length; ti++) {
          var tk = state.tanks[ti];
          if (!tk.alive) continue;
          if (tk.id === bl.ownerId && bl.bounces === 0) continue;
          if (tk.teamId === bl.teamId && tk.id !== bl.ownerId && !state.friendlyFire) continue;
          if (distSq(bl.x, bl.y, tk.x, tk.y) <= hitTankDistSq) {
            var killer = findTankById(bl.ownerId);
            var wLabel = bl.type === 'pellet' ? '散弹' : bl.type === 'homing' ? '追踪导弹' : '';
            eliminateTank(tk, killer, 'bullet', bl.bounces > 0, wLabel);
            return false;
          }
        }
      }

      return true;
    }

    function updateMines(dt) {
      for (var i = state.mines.length - 1; i >= 0; i--) {
        var mn = state.mines[i];
        mn.age += dt;
        if (mn.age >= CONFIG.MINE_ARM_TIME) {
          mn.armed = true;
        }
        var owner = findTankById(mn.ownerId);
        if (!mn.ownerCleared) {
          if (!owner || !owner.alive || dist(owner.x, owner.y, mn.x, mn.y) > CONFIG.MINE_SELF_CLEAR_DIST) {
            mn.ownerCleared = true;
          }
        }

        var triggered = mn.age >= CONFIG.MINE_MAX_AGE;
        if (!triggered && mn.armed) {
          for (var ti = 0; ti < state.tanks.length; ti++) {
            var tk = state.tanks[ti];
            if (!tk.alive) continue;
            if (tk.id === mn.ownerId && !mn.ownerCleared) continue;
            if (tk.teamId === mn.teamId && tk.id !== mn.ownerId && !state.friendlyFire) continue;
            if (dist(tk.x, tk.y, mn.x, mn.y) <= CONFIG.MINE_TRIGGER_RADIUS) {
              triggered = true;
              break;
            }
          }
        }

        if (triggered) {
          pushEvent({ type: 'mineBlast', x: mn.x, y: mn.y, radius: CONFIG.MINE_BLAST_RADIUS });
          for (var k = 0; k < state.tanks.length; k++) {
            var vt = state.tanks[k];
            if (!vt.alive) continue;
            if (vt.teamId === mn.teamId && vt.id !== mn.ownerId && !state.friendlyFire) continue;
            if (dist(vt.x, vt.y, mn.x, mn.y) <= CONFIG.MINE_BLAST_RADIUS) {
              eliminateTank(vt, owner, 'mine', false, '地雷');
            }
          }
          state.mines.splice(i, 1);
        }
      }
    }

    function getAliveTeams() {
      var aliveSet = {};
      var list = [];
      for (var i = 0; i < state.tanks.length; i++) {
        var t = state.tanks[i];
        if (!t.alive) continue;
        if (!aliveSet[t.teamId]) {
          aliveSet[t.teamId] = true;
          list.push(t.teamId);
        }
      }
      return list;
    }

    function pickWinningTank(winnerTeamId) {
      var candidates = state.tanks.filter(function (t) {
        return !winnerTeamId || t.teamId === winnerTeamId;
      });
      candidates.sort(function (a, b) {
        if (a.alive !== b.alive) return a.alive ? -1 : 1;
        if (b.stats.kills !== a.stats.kills) return b.stats.kills - a.stats.kills;
        return (b.deathTime || 0) - (a.deathTime || 0);
      });
      return candidates[0] || null;
    }

    function finishMatch(reason) {
      state.finished = true;
      for (var i = 0; i < state.tanks.length; i++) {
        if (state.tanks[i].alive) state.tanks[i].stats.survivalTime = state.time;
      }
      var aliveTeams = getAliveTeams();
      if (aliveTeams.length === 1) {
        state.winnerTeamId = aliveTeams[0];
        var wt = pickWinningTank(state.winnerTeamId);
        state.winnerTankId = wt ? wt.id : null;
        if (wt) {
          pushFeed('🏆 胜者：' + wt.name + '（' + (state.mode === 'ffa' ? '个人夺冠' : '团队获胜') + '）', wt.color);
        }
      } else if (aliveTeams.length > 1) {
        var scores = aliveTeams.map(function (tid) {
          var alive = 0;
          var kills = 0;
          for (var j = 0; j < state.tanks.length; j++) {
            var t = state.tanks[j];
            if (t.teamId === tid) {
              if (t.alive) alive += 1;
              kills += t.stats.kills;
            }
          }
          return { tid: tid, alive: alive, kills: kills };
        });
        scores.sort(function (a, b) {
          if (b.alive !== a.alive) return b.alive - a.alive;
          return b.kills - a.kills;
        });
        state.winnerTeamId = scores[0].tid;
        var mv = pickWinningTank(state.winnerTeamId);
        state.winnerTankId = mv ? mv.id : null;
        pushFeed('⏰ 时间到！' + (mv ? mv.name : '优胜方') + ' 凭生存/击杀优势胜出', mv ? mv.color : '#1f2937');
      } else {
        state.winnerTeamId = null;
        state.winnerTankId = null;
        pushFeed('💥 全军覆没！本局平局', '#64748b');
      }
      pushEvent({ type: 'matchEnd', winnerTankId: state.winnerTankId, reason: reason });
    }

    function step() {
      if (state.finished) return state;
      var dt = CONFIG.DT;
      state.time += dt;
      state.tick += 1;

      if (enableZone && state.time >= CONFIG.ZONE_START_TIME) {
        state.safeZone.shrinking = true;
        var p = clamp((state.time - CONFIG.ZONE_START_TIME) / CONFIG.ZONE_SHRINK_DURATION, 0, 1);
        state.safeZone.radius =
          CONFIG.ZONE_INITIAL_RADIUS + (CONFIG.ZONE_FINAL_RADIUS - CONFIG.ZONE_INITIAL_RADIUS) * p;
      }

      if (specialWeapons) {
        state.nextItemTimer -= dt;
        if (state.nextItemTimer <= 0) {
          spawnItem();
          state.nextItemTimer = CONFIG.ITEM_SPAWN_INTERVAL;
        }
      }

      var actions = new Array(state.tanks.length);
      for (var i = 0; i < state.tanks.length; i++) {
        var t = state.tanks[i];
        t.muzzleFlash = Math.max(0, t.muzzleFlash - dt);
        t.tauntTimer = Math.max(0, t.tauntTimer - dt);
        if (t.tauntTimer <= 0) t.taunt = '';
        if (!t.alive) {
          actions[i] = null;
          continue;
        }
        t.cooldown = Math.max(0, t.cooldown - dt);

        var fn = compiled[t.id];
        if (!fn) {
          actions[i] = { moveX: 0, moveY: 0, aim: t.aim, shoot: false, taunt: '' };
          continue;
        }

        // Staggered 30Hz AI with adaptive throttling for heavy LLM scripts (physics remains 60Hz)
        var ema = t.stats.emaCallMs;
        var interval = ema > 4.5 ? 4 : ema > 2.2 ? 3 : 2;
        var shouldThink = t.lastAction === null || ((state.tick + t.aiPhase) % interval === 0);

        if (!shouldThink) {
          actions[i] = {
            moveX: t.lastAction.moveX,
            moveY: t.lastAction.moveY,
            aim: t.lastAction.aim,
            shoot: false,
            taunt: ''
          };
          continue;
        }

        var view = buildBotView(t);
        var res = null;
        var t0 = performance.now();
        try {
          res = fn(view, memories[t.id]);
        } catch (err) {
          t.stats.errors += 1;
          t.stats.lastError = (err && err.message ? err.message : String(err)).slice(0, 120);
          res = null;
        }
        var elapsed = performance.now() - t0;
        t.stats.totalCallMs += elapsed;
        t.stats.emaCallMs = t.stats.ticks === 0 ? elapsed : (t.stats.emaCallMs * 0.85 + elapsed * 0.15);
        if (elapsed > t.stats.maxCallMs) t.stats.maxCallMs = elapsed;
        t.stats.ticks += 1;

        var mx = 0;
        var my = 0;
        var aim = t.aim;
        var shoot = false;
        var taunt = '';
        if (res && typeof res === 'object') {
          if (Number.isFinite(res.moveX)) mx = res.moveX;
          if (Number.isFinite(res.moveY)) my = res.moveY;
          if (Number.isFinite(res.aim)) aim = normalizeAngle(res.aim);
          shoot = Boolean(res.shoot);
          if (typeof res.taunt === 'string' && res.taunt.trim()) {
            taunt = res.taunt.trim().slice(0, 16);
          }
        }
        var mag = Math.hypot(mx, my);
        if (mag > 1) {
          mx /= mag;
          my /= mag;
        }
        t.lastAction = { moveX: mx, moveY: my, aim: aim };
        actions[i] = { moveX: mx, moveY: my, aim: aim, shoot: shoot, taunt: taunt };
      }

      for (var j = 0; j < state.tanks.length; j++) {
        var tk = state.tanks[j];
        var ac = actions[j];
        if (!tk.alive || !ac) continue;

        var prevX = tk.x;
        var prevY = tk.y;
        tk.vx = ac.moveX * CONFIG.TANK_SPEED;
        tk.vy = ac.moveY * CONFIG.TANK_SPEED;
        tk.x += tk.vx * dt;
        tk.y += tk.vy * dt;
        if (Math.hypot(ac.moveX, ac.moveY) > 0.12) {
          tk.bodyAngle = Math.atan2(ac.moveY, ac.moveX);
        }
        tk.aim = ac.aim;

        if (ac.taunt && ac.taunt !== tk.taunt) {
          tk.taunt = ac.taunt;
          tk.tauntTimer = 2.4;
        }

        if (resolveTankWalls(tk)) tk.stats.wallHits += 1;

        tk.trailDist += Math.hypot(tk.x - prevX, tk.y - prevY);
        if (tk.trailDist >= 6) {
          tk.trailDist = 0;
          pushEvent({ type: 'track', x: tk.x, y: tk.y, angle: tk.bodyAngle });
        }

        if (ac.shoot && tk.cooldown <= 0) {
          fireWeapon(tk);
        }
      }

      resolveTankToTank();

      // Item pickups
      if (state.items.length > 0) {
        var pickR2 = (CONFIG.TANK_RADIUS + CONFIG.ITEM_RADIUS) * (CONFIG.TANK_RADIUS + CONFIG.ITEM_RADIUS);
        for (var ii = state.items.length - 1; ii >= 0; ii--) {
          var it = state.items[ii];
          for (var pt = 0; pt < state.tanks.length; pt++) {
            var ptk = state.tanks[pt];
            if (!ptk.alive) continue;
            if (distSq(ptk.x, ptk.y, it.x, it.y) <= pickR2) {
              var meta = WEAPON_META[it.type];
              if (meta) {
                ptk.weapon = meta.id;
                ptk.weaponAmmo = meta.ammo;
                ptk.stats.itemsPicked += 1;
                pushEvent({ type: 'itemPick', x: it.x, y: it.y, itemType: it.type });
                pushFeed(ptk.name + ' 拾取「' + meta.label + '」×' + meta.ammo, '#0891b2');
              }
              state.items.splice(ii, 1);
              break;
            }
          }
        }
      }

      if (enableZone && state.safeZone.shrinking) {
        for (var zi = 0; zi < state.tanks.length; zi++) {
          var zt = state.tanks[zi];
          if (!zt.alive) continue;
          if (dist(zt.x, zt.y, state.safeZone.x, state.safeZone.y) > state.safeZone.radius) {
            zt.outsideTimer += dt;
            if (zt.outsideTimer >= CONFIG.ZONE_OUTSIDE_LIMIT) {
              eliminateTank(zt, null, 'zone', false);
            }
          } else {
            zt.outsideTimer = Math.max(0, zt.outsideTimer - dt * 1.5);
          }
        }
      }

      if (state.mines.length > 0) updateMines(dt);

      for (var bi = state.bullets.length - 1; bi >= 0; bi--) {
        if (!updateBullet(state.bullets[bi], dt)) state.bullets.splice(bi, 1);
      }

      var aliveTeams = getAliveTeams();
      if (aliveTeams.length <= 1) {
        finishMatch('elimination');
      } else if (enableZone && state.time >= state.maxTime) {
        finishMatch('timeout');
      } else if (!enableZone && state.time >= 180) {
        // Safety cap only when zone is disabled so batch runs never stall forever
        finishMatch('timeout');
      }

      return state;
    }

    function getMatchReport() {
      var list = state.tanks.slice();
      list.sort(function (a, b) {
        var aWin = state.finished && state.winnerTeamId && a.teamId === state.winnerTeamId;
        var bWin = state.finished && state.winnerTeamId && b.teamId === state.winnerTeamId;
        if (aWin !== bWin) return aWin ? -1 : 1;
        if (a.alive !== b.alive) return a.alive ? -1 : 1;
        if (b.stats.kills !== a.stats.kills) return b.stats.kills - a.stats.kills;
        return (b.deathTime || state.time) - (a.deathTime || state.time);
      });

      var bots = list.map(function (t, idx) {
        var st = t.stats;
        var survival = t.alive ? state.time : (t.deathTime || 0);
        var avgCallMs = st.ticks > 0 ? st.totalCallMs / st.ticks : 0;
        var wallRate = st.ticks > 0 ? (st.wallHits / st.ticks) * 100 : 0;
        var won = Boolean(state.finished && state.winnerTeamId && t.teamId === state.winnerTeamId);
        return {
          rank: idx + 1,
          id: t.id,
          name: t.name,
          color: t.color,
          teamId: t.teamId,
          alive: t.alive,
          won: won,
          weapon: t.weapon,
          weaponAmmo: t.weaponAmmo,
          kills: st.kills,
          ricochetKills: st.ricochetKills,
          teamKills: st.teamKills,
          selfKills: st.selfKills,
          shots: st.shots,
          itemsPicked: st.itemsPicked,
          wallHits: st.wallHits,
          wallHitRate: Math.round(wallRate * 10) / 10,
          survivalTime: Math.round(survival * 10) / 10,
          deathReason: t.alive ? '存活至终局' : t.deathReason,
          killedList: t.killedList.slice(),
          errors: st.errors,
          lastError: st.lastError,
          avgCallMs: Math.round(avgCallMs * 100) / 100,
          emaCallMs: Math.round(st.emaCallMs * 100) / 100,
          maxCallMs: Math.round(st.maxCallMs * 100) / 100
        };
      });

      var winnerTank = state.winnerTankId ? findTankById(state.winnerTankId) : null;
      return {
        mode: state.mode,
        shortLabel: state.shortLabel,
        modeLabel: state.modeLabel,
        friendlyFire: state.friendlyFire,
        specialWeapons: state.specialWeapons,
        enableZone: state.enableZone,
        mapId: state.mapId,
        mapName: state.mapName,
        duration: Math.round(state.time * 10) / 10,
        finished: state.finished,
        winnerTeamId: state.winnerTeamId,
        winnerTank: winnerTank
          ? { id: winnerTank.id, name: winnerTank.name, color: winnerTank.color, alive: winnerTank.alive, kills: winnerTank.stats.kills }
          : null,
        teams: state.teams.map(function (tm) {
          var members = tm.memberIds.map(function (id) {
            var tk = findTankById(id);
            return tk ? { id: tk.id, name: tk.name, color: tk.color, alive: tk.alive, kills: tk.stats.kills, deathReason: tk.deathReason } : null;
          }).filter(Boolean);
          return { id: tm.id, name: tm.name, alive: members.some(function (m) { return m.alive; }), members: members };
        }),
        bots: bots,
        killFeed: state.killFeed.slice()
      };
    }

    function consumeEvents() {
      if (state.events.length === 0) return [];
      var out = state.events.slice();
      state.events.length = 0;
      return out;
    }

    return {
      state: state,
      step: step,
      getMatchReport: getMatchReport,
      consumeEvents: consumeEvents
    };
  }

  function smokeTestBot(rawCode, mapId) {
    var comp = compileBotCode(rawCode);
    if (!comp.ok) return { ok: false, cleanCode: comp.cleanCode, error: comp.error, stats: null };
    var dummy = 'function decide(state) { return { moveX: 0, moveY: 0, aim: 0, shoot: false }; }';
    var eng = createEngine({
      mapId: mapId || 'minimal',
      mode: 'ffa',
      specialWeapons: true,
      enableZone: true,
      recordEvents: false,
      seed: 42,
      shuffleSpawns: false,
      bots: [
        { id: 'test', name: 'TestBot', color: '#2563eb', _compiledFn: comp.fn },
        { id: 'dummy', name: 'Dummy', color: '#94a3b8', code: dummy }
      ]
    });
    for (var f = 0; f < 60; f++) {
      eng.step();
      if (eng.state.finished) break;
    }
    var rep = eng.getMatchReport();
    var me = rep.bots.find(function (b) { return b.id === 'test'; });
    if (!me) return { ok: false, cleanCode: comp.cleanCode, error: '测试引擎异常：未找到测试 Bot。', stats: null };
    if (me.errors > 0) {
      return { ok: false, cleanCode: comp.cleanCode, error: '60 帧冒烟测试触发 ' + me.errors + ' 次运行时错误：' + me.lastError, stats: me };
    }
    if (me.avgCallMs > 5) {
      return { ok: false, cleanCode: comp.cleanCode, error: '单帧平均耗时过高 (' + me.avgCallMs + ' ms > 5 ms)，请简化循环。', stats: me };
    }
    return { ok: true, cleanCode: comp.cleanCode, error: null, stats: me };
  }

  function runBatch(opts) {
    var count = clamp(opts.count || 10, 1, 100);
    var mode = opts.mode === 'ffa' ? 'ffa' : 'team';
    var friendlyFire = opts.friendlyFire !== false;
    var specialWeapons = opts.specialWeapons !== false;
    var enableZone = opts.enableZone !== false;
    var mapId = opts.mapId || 'minimal';
    var rotateMaps = Boolean(opts.rotateMaps);
    var bots = (opts.bots || []).slice(0, 10);
    var teamPreview = assignTeams(bots, mode);

    var prepared = bots.map(function (b) {
      var comp = compileBotCode(b.code || '');
      return { id: b.id, name: b.name, color: b.color, team: b.team, code: b.code, _compiledFn: comp.ok ? comp.fn : null };
    });

    var agg = {};
    for (var i = 0; i < prepared.length; i++) {
      var pb = prepared[i];
      agg[pb.id] = {
        id: pb.id, name: pb.name, color: pb.color,
        matches: 0, wins: 0, kills: 0, ricochetKills: 0, teamKills: 0, selfKills: 0,
        survival: 0, errors: 0, deathReasons: {}
      };
    }

    var mapIds = ['minimal', 'cross', 'pillars', 'random'];
    for (var m = 0; m < count; m++) {
      var curMap = rotateMaps ? mapIds[m % mapIds.length] : mapId;
      var eng = createEngine({
        mapId: curMap,
        mode: mode,
        friendlyFire: friendlyFire,
        specialWeapons: specialWeapons,
        enableZone: enableZone,
        bots: prepared,
        recordEvents: false,
        shuffleSpawns: true,
        seed: (opts.seed || 1000) + m * 7919
      });
      var guard = (enableZone ? CONFIG.MAX_TIME : 180) * 60 + 10;
      while (!eng.state.finished && guard-- > 0) eng.step();
      var rep = eng.getMatchReport();
      for (var k = 0; k < rep.bots.length; k++) {
        var b = rep.bots[k];
        var a = agg[b.id];
        a.matches += 1;
        if (b.won) a.wins += 1;
        a.kills += b.kills;
        a.ricochetKills += b.ricochetKills;
        a.teamKills += b.teamKills;
        a.selfKills += b.selfKills;
        a.survival += b.survivalTime;
        a.errors += b.errors;
        if (!b.alive) a.deathReasons[b.deathReason] = (a.deathReasons[b.deathReason] || 0) + 1;
      }
    }

    var rows = prepared.map(function (pb) {
      var a = agg[pb.id];
      var n = Math.max(1, a.matches);
      var topDeath = '存活较多';
      var topCnt = 0;
      Object.keys(a.deathReasons).forEach(function (r) {
        if (a.deathReasons[r] > topCnt) { topCnt = a.deathReasons[r]; topDeath = r; }
      });
      return {
        id: a.id, name: a.name, color: a.color,
        matches: a.matches, wins: a.wins,
        winRate: Math.round((a.wins / n) * 1000) / 10,
        avgKills: Math.round((a.kills / n) * 100) / 100,
        ricochetKills: a.ricochetKills, teamKills: a.teamKills, selfKills: a.selfKills,
        avgSurvival: Math.round((a.survival / n) * 10) / 10,
        totalErrors: a.errors, topDeathReason: topDeath
      };
    });

    rows.sort(function (a, b) {
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      if (b.avgKills !== a.avgKills) return b.avgKills - a.avgKills;
      return b.avgSurvival - a.avgSurvival;
    });

    return {
      count: count,
      mode: mode,
      shortLabel: teamPreview.shortLabel,
      modeLabel: teamPreview.modeLabel,
      mapName: rotateMaps ? '全地图轮换' : Maps.buildMap(mapId, 1).name,
      rows: rows
    };
  }

  TA.Engine = {
    CONFIG: CONFIG,
    WEAPON_META: WEAPON_META,
    traceLaser: traceLaser,
    assignTeams: assignTeams,
    getModeLabel: getModeLabel,
    stripLLMCode: stripLLMCode,
    compileBotCode: compileBotCode,
    createEngine: createEngine,
    smokeTestBot: smokeTestBot,
    runBatch: runBatch
  };
})(window);
