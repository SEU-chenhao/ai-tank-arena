(function (global) {
  'use strict';

  var TA = (global.TankArena = global.TankArena || {});

  var WIDTH = 720;
  var HEIGHT = 540;
  var COLS = 8;
  var ROWS = 6;
  var CELL = 90; // 8 * 90 = 720, 6 * 90 = 540
  var WALL_HALF_WIDTH = 4;

  function borderWalls() {
    return [
      { x1: 0, y1: 0, x2: WIDTH, y2: 0 },
      { x1: WIDTH, y1: 0, x2: WIDTH, y2: HEIGHT },
      { x1: WIDTH, y1: HEIGHT, x2: 0, y2: HEIGHT },
      { x1: 0, y1: HEIGHT, x2: 0, y2: 0 }
    ];
  }

  function cellSeg(c1, r1, c2, r2) {
    return { x1: c1 * CELL, y1: r1 * CELL, x2: c2 * CELL, y2: r2 * CELL };
  }

  function cellCenter(c, r) {
    return { x: (c + 0.5) * CELL, y: (r + 0.5) * CELL };
  }

  // 10 dispersed spawn positions across the 8x6 grid for 1v1 up to 10-tank battles
  var DEFAULT_SPAWNS = [
    cellCenter(0, 0),
    cellCenter(7, 5),
    cellCenter(7, 0),
    cellCenter(0, 5),
    cellCenter(3, 1),
    cellCenter(4, 4),
    cellCenter(1, 2),
    cellCenter(6, 3),
    cellCenter(4, 0),
    cellCenter(3, 5)
  ];

  // Clean sparse L / T segments inspired by Tank Trouble videos
  var MINIMAL_INTERNAL = [
    cellSeg(1, 1, 2, 1),
    cellSeg(2, 1, 2, 2),
    cellSeg(1, 3, 1, 5),
    cellSeg(1, 4, 2, 4),
    cellSeg(3, 2, 5, 2),
    cellSeg(4, 0, 4, 1),
    cellSeg(3, 4, 3, 5),
    cellSeg(5, 3, 5, 5),
    cellSeg(6, 1, 7, 1),
    cellSeg(6, 1, 6, 3),
    cellSeg(6, 4, 7, 4),
    cellSeg(4, 4, 5, 4)
  ];

  var CROSS_INTERNAL = [
    cellSeg(2, 1, 2, 2),
    cellSeg(1, 2, 2, 2),
    cellSeg(6, 1, 6, 2),
    cellSeg(6, 2, 7, 2),
    cellSeg(2, 4, 2, 5),
    cellSeg(1, 4, 2, 4),
    cellSeg(6, 4, 6, 5),
    cellSeg(6, 4, 7, 4),
    cellSeg(3, 2, 3, 4),
    cellSeg(5, 2, 5, 4),
    cellSeg(4, 1, 4, 2),
    cellSeg(4, 4, 4, 5)
  ];

  var PILLARS_INTERNAL = [
    cellSeg(2, 1, 2, 2),
    cellSeg(6, 1, 6, 2),
    cellSeg(2, 4, 2, 5),
    cellSeg(6, 4, 6, 5),
    cellSeg(3, 3, 5, 3),
    cellSeg(4, 1, 4, 2),
    cellSeg(4, 4, 4, 5)
  ];

  var MAP_META = {
    minimal: {
      id: 'minimal',
      name: '极简迷宫',
      desc: '视频同款白底稀疏 L/T 形几何墙，通道宽敞，弹道与走位极其清爽。'
    },
    cross: {
      id: 'cross',
      name: '对称回廊',
      desc: '左右上下完全对称的极简几何墙段，适合 2v2 与 2v2v2 组队夹击。'
    },
    pillars: {
      id: 'pillars',
      name: '开放方阵',
      desc: '极少量短墙掩体，节奏飞快，充满正面对枪与斜角弹射。'
    },
    random: {
      id: 'random',
      name: '随机极简迷宫',
      desc: '每局随机生成连通迷宫并打通约 45% 内墙，绝无死胡同，局局新鲜。'
    }
  };

  function generateRandomMinimalWalls(seed) {
    var rng = (typeof seed === 'number' ? seed : Math.floor(Math.random() * 1e9)) >>> 0;
    function rand() {
      rng = (rng * 1664525 + 1013904223) >>> 0;
      return rng / 4294967296;
    }

    // Track internal vertical walls vWall[r][c] between (c,r) and (c+1,r)
    // and horizontal walls hWall[r][c] between (c,r) and (c,r+1)
    var vWall = [];
    var hWall = [];
    var visited = [];
    for (var r = 0; r < ROWS; r++) {
      vWall[r] = [];
      visited[r] = [];
      for (var c = 0; c < COLS; c++) {
        visited[r][c] = false;
        if (c < COLS - 1) vWall[r][c] = true;
      }
    }
    for (var hr = 0; hr < ROWS - 1; hr++) {
      hWall[hr] = [];
      for (var hc = 0; hc < COLS; hc++) {
        hWall[hr][hc] = true;
      }
    }

    // Recursive backtracker spanning tree to ensure full connectivity
    var stack = [{ c: Math.floor(rand() * COLS), r: Math.floor(rand() * ROWS) }];
    visited[stack[0].r][stack[0].c] = true;
    while (stack.length > 0) {
      var cur = stack[stack.length - 1];
      var dirs = [];
      if (cur.r > 0 && !visited[cur.r - 1][cur.c]) dirs.push({ dc: 0, dr: -1 });
      if (cur.r < ROWS - 1 && !visited[cur.r + 1][cur.c]) dirs.push({ dc: 0, dr: 1 });
      if (cur.c > 0 && !visited[cur.r][cur.c - 1]) dirs.push({ dc: -1, dr: 0 });
      if (cur.c < COLS - 1 && !visited[cur.r][cur.c + 1]) dirs.push({ dc: 1, dr: 0 });
      if (dirs.length === 0) {
        stack.pop();
        continue;
      }
      var d = dirs[Math.floor(rand() * dirs.length)];
      var nr = cur.r + d.dr;
      var nc = cur.c + d.dc;
      if (d.dc === 1) vWall[cur.r][cur.c] = false;
      else if (d.dc === -1) vWall[cur.r][nc] = false;
      else if (d.dr === 1) hWall[cur.r][cur.c] = false;
      else if (d.dr === -1) hWall[nr][cur.c] = false;
      visited[nr][nc] = true;
      stack.push({ c: nc, r: nr });
    }

    // Knock down ~45% of remaining internal walls for clean, open Tank Trouble feel
    for (var rr = 0; rr < ROWS; rr++) {
      for (var cc = 0; cc < COLS - 1; cc++) {
        if (vWall[rr][cc] && rand() < 0.45) vWall[rr][cc] = false;
      }
    }
    for (var hrr = 0; hrr < ROWS - 1; hrr++) {
      for (var hcc = 0; hcc < COLS; hcc++) {
        if (hWall[hrr][hcc] && rand() < 0.45) hWall[hrr][hcc] = false;
      }
    }

    // Merge collinear adjacent segments for fewer wall entries & faster bot raycasts
    var segs = borderWalls();
    for (var c2 = 0; c2 < COLS - 1; c2++) {
      var startR = -1;
      for (var r2 = 0; r2 <= ROWS; r2++) {
        var active = r2 < ROWS && vWall[r2][c2];
        if (active && startR === -1) startR = r2;
        if (!active && startR !== -1) {
          segs.push(cellSeg(c2 + 1, startR, c2 + 1, r2));
          startR = -1;
        }
      }
    }
    for (var r3 = 0; r3 < ROWS - 1; r3++) {
      var startC = -1;
      for (var c3 = 0; c3 <= COLS; c3++) {
        var hActive = c3 < COLS && hWall[r3][c3];
        if (hActive && startC === -1) startC = c3;
        if (!hActive && startC !== -1) {
          segs.push(cellSeg(startC, r3 + 1, c3, r3 + 1));
          startC = -1;
        }
      }
    }
    return segs;
  }

  function cloneWalls(walls) {
    var out = new Array(walls.length);
    for (var i = 0; i < walls.length; i++) {
      var w = walls[i];
      out[i] = { x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2 };
    }
    return out;
  }

  function cloneSpawns(spawns) {
    var out = new Array(spawns.length);
    for (var i = 0; i < spawns.length; i++) {
      out[i] = { x: spawns[i].x, y: spawns[i].y };
    }
    return out;
  }

  function buildMap(mapId, seed) {
    var id = MAP_META[mapId] ? mapId : 'minimal';
    var meta = MAP_META[id];
    var walls;
    if (id === 'random') {
      walls = generateRandomMinimalWalls(seed);
    } else if (id === 'cross') {
      walls = borderWalls().concat(cloneWalls(CROSS_INTERNAL));
    } else if (id === 'pillars') {
      walls = borderWalls().concat(cloneWalls(PILLARS_INTERNAL));
    } else {
      walls = borderWalls().concat(cloneWalls(MINIMAL_INTERNAL));
    }
    return {
      id: id,
      name: meta.name,
      desc: meta.desc,
      width: WIDTH,
      height: HEIGHT,
      wallHalfWidth: WALL_HALF_WIDTH,
      walls: walls,
      spawns: cloneSpawns(DEFAULT_SPAWNS)
    };
  }

  function getMapList() {
    return [MAP_META.minimal, MAP_META.cross, MAP_META.pillars, MAP_META.random];
  }

  function getMap(mapId) {
    return buildMap(mapId, 20261222);
  }

  TA.Maps = {
    WIDTH: WIDTH,
    HEIGHT: HEIGHT,
    COLS: COLS,
    ROWS: ROWS,
    CELL: CELL,
    WALL_HALF_WIDTH: WALL_HALF_WIDTH,
    buildMap: buildMap,
    getMap: getMap,
    getMapList: getMapList,
    cloneWalls: cloneWalls
  };
})(window);
