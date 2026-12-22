(function (global) {
  'use strict';

  var TA = (global.TankArena = global.TankArena || {});

  var STYLE_HINTS = {
    free: '自由发挥：综合平衡极速躲弹、物理弹射狙击、防自杀、防误杀队友与走位控制，追求最高团队/个人胜率。',
    ricochet: '几何弹射大师：利用 `state.walls` 线段法向量做 1~2 次弹性反弹预判，擅长绕过直角墙盲杀敌人，同时严格避免反弹自杀或误伤队友。',
    aggressive: '激进突击型：主动拉近到中近距离压制敌人，保持高频走位与提前量直瞄射击，逼迫对手失误。',
    survivor: '极限生存老六：把前瞻躲避所有危险子弹（含队友与自己反弹弹）和避开加时圈放在第一优先级，专抓对手开火后的空档反杀。',
    teamwork: '团队配合型：主动与队友保持交叉火力角度（避免重叠被一炮双响），严格校验射击路径不误伤队友，优先集火离队友最近的敌人。'
  };

  function buildGenesisPrompt(options) {
    var opts = options || {};
    var styleKey = opts.style || 'free';
    var mode = opts.mode === 'ffa' ? 'ffa' : 'team';
    var modeLabel = opts.modeLabel || (mode === 'ffa' ? '自由混战 FFA' : '组队混战');
    var specialWeapons = opts.specialWeapons !== false;
    var enableZone = opts.enableZone !== false;
    var styleText = STYLE_HINTS[styleKey] || STYLE_HINTS.free;
    var modeDesc =
      mode === 'ffa'
        ? modeLabel + '（各自为战，无队友）'
        : modeLabel + '（按自定义队伍分队，同队只要还剩 1 人存活即全队胜利）';

    var specialBlock = specialWeapons
      ? [
          '- **特殊武器道具（当前已开启）**：场上会刷新 4 种武器道具，经过自动拾取；只需照常返回 `shoot: true` 即可发射：',
          '  - `laser`（激光炮，1发）：瞬发 2 跳反弹射线（射程 780），一击必杀且反弹段可自杀。',
          '  - `shotgun`（散弹，2发）：单次发射 5 颗扇形高速短程弹丸（最多 2 跳，1.6s）。',
          '  - `homing`（追踪导弹，1发）：0.35s 后自动平滑制导追踪最近敌方（最多 3 跳，6.0s）。',
          '  - `mine`（地雷，2颗）：车尾布雷，1.4s 后激活半隐身，触发半径 26、爆炸半径 46（己方先离开 34px 后才会被触发）。'
        ].join('\n')
      : '- **特殊武器道具（当前已关闭）**：本场为纯粹的经典弹射炮弹对战，无地图道具。';

    var zoneBlock = enableZone
      ? '- **加时缩圈（当前已开启）**：`t = 40 s` 后开启安全圆（圆心 `(360, 270)`，半径 30s 内从 `460` 缩到 `45`）。圈外累计滞留超过 `1.5 s` 会被直接淘汰。单局最长 `75 s`。'
      : '- **加时缩圈（当前已关闭）**：本场无毒圈限制（引擎仅在 `180 s` 设有防卡死上限）。';

    return [
      '你是一位精通游戏 AI、计算几何和实时博弈的顶级编程选手。现在你要参加一场极简风格的 **《AI 坦克动荡竞技场》**（类似经典《坦克动荡 / Tank Trouble》）代码代理比赛，请为你的坦克编写控制脚本 `decide(state, memory)`。',
      '',
      '## 1. 战场规则与核心数值',
      '- **当前赛制**：' + modeDesc + '（同队只要还剩 1 人存活即全队胜利）。',
      '- **地图与坐标系**：纯白几何迷宫，`720 × 540 px`，左上角 `(0, 0)`，向右 `+x`，向下 `+y`。角度为弧度制 `Math.atan2(dy, dx)`。',
      '- **墙体结构**：`state.walls` 是线段数组，每条墙 `{ x1, y1, x2, y2 }`（含 4 条外框边界），墙体碰撞半宽 `wallHalfWidth = 4 px`（视觉粗 `8 px`）。',
      '- **一击必杀（无血条）**：被任何有效炮弹击中一次立即阵亡！',
      '- **坦克与炮弹数值**：',
      '  - 坦克半径 `15 px`，移速 `145 px/s`，帧率 `60 FPS`（每帧调用一次 `decide`）。',
      '  - 炮弹半径 `4.5 px`，弹速 `290 px/s`，发射冷却 `0.42 s`，每辆坦克场上**最多同时存在 `5` 发子弹**。',
      '  - 炮弹碰墙会**弹性反弹**（最多反弹 **`5` 次**，存活 **`6.5 s`**）。',
      '- **反弹自杀 & 友军误伤**：',
      '  - 自己刚发射且 `bounces === 0` 的子弹不会伤到自己；一旦 **`bounces >= 1`，可以击杀你自己**！',
      '  - 当 `state.friendlyFire === true` 时，**炮弹可以误杀队友**！`state.bullets` 里已提供 `canHurtMe` 布尔值供直接躲避。',
      specialBlock,
      zoneBlock,
      '',
      '## 2. 接口规范（必须严格遵守）',
      '```js',
      'function decide(state, memory) {',
      '  return {',
      '    moveX: 0,     // [-1, 1] x轴移动向量，超长会被自动归一化',
      '    moveY: 0,     // [-1, 1] y轴移动向量',
      '    aim: 0,       // 炮管朝向弧度',
      '    shoot: false, // 是否在本帧尝试开火',
      '    taunt: ""     // 可选：头顶短台词（≤16字，纯娱乐）',
      '  };',
      '}',
      '```',
      '',
      '### `state` 输入对象字段',
      '- `state.time`, `state.maxTime` (`75`), `state.mode` (`"team"|"ffa"`), `state.friendlyFire` (`boolean`), `state.specialWeapons` (`boolean`)',
      '- `state.width` (`720`), `state.height` (`540`), `state.wallHalfWidth` (`4`)',
      '- `state.walls`: `Array<{ x1, y1, x2, y2 }>`（全部外框+内部迷宫墙线段）',
      '- `state.safeZone`: `{ enabled, x, y, radius, shrinking, outsideLimit }`',
      '- `state.me`: `{ id, name, teamId, x, y, vx, vy, aim, radius, speed, bulletRadius, bulletSpeed, cooldown, weapon, weaponAmmo, activeBullets, maxBullets, canShoot, outsideTime, kills }`',
      '- `state.teammates`: 存活队友数组，每项 `{ id, name, teamId, x, y, vx, vy, aim, weapon, distance }`',
      '- `state.enemies`: 存活敌人数组，每项 `{ id, name, teamId, x, y, vx, vy, aim, weapon, distance }`',
      '- `state.bullets`: 全场炮弹数组，每项 `{ id, type, ownerId, teamId, isMine, isTeammate, canHurtMe, x, y, vx, vy, bounces, maxBounces, age, maxAge }`（`type`: `"normal"|"pellet"|"homing"`）',
      '- `state.items`: 地面武器道具数组，每项 `{ id, type, x, y }`（`type`: `"laser"|"shotgun"|"homing"|"mine"`）',
      '- `state.mines`: 场上地雷数组，每项 `{ id, ownerId, teamId, x, y, armed, triggerRadius, blastRadius, canHurtMe }`',
      '- `memory`: 你的持久化空对象 `{}`，可跨帧保存状态。',
      '',
      '## 3. 战术风格要求',
      styleText,
      '',
      '## 4. 代码硬性要求',
      '1. **只输出一段完整可运行的纯 JavaScript 代码**（放在一个 ` ```js ` 代码块里），入口函数必须是 `function decide(state, memory)`。',
      '2. 禁止使用 `import` / `export` / DOM / `fetch` / 外部库 / 定时器。',
      '3. 单帧执行耗时必须 **`< 5 ms`**（建议 `< 0.5 ms`）。',
      '4. 做好防 NaN、防贴墙卡死、防近墙反弹自杀、防误杀队友、防加时圈淘汰。',
      '5. 适当在精彩击杀或反弹狙击时输出一句简短有梗的中文 `taunt`。',
      '',
      '请先用不超过 3 句话简述你的战术思路，然后直接给出完整代码。'
    ].join('\n');
  }

  function buildEvolutionPrompt(options) {
    var opts = options || {};
    var botName = opts.botName || '我的坦克';
    var code = (opts.code || '').trim();
    var report = opts.report || null;
    var batchStats = opts.batchStats || null;

    var lines = [];
    if (report) {
      lines.push('### 最新单局战报（' + report.modeLabel + ' · 地图：' + report.mapName + ' · 时长 ' + report.duration + 's）');
      lines.push('- **胜负结果**：' + (report.bot.won ? '🏆 胜利' : '❌ 败北') + '（第 ' + report.bot.rank + ' 名 / 共 ' + report.totalBots + ' 辆）');
      lines.push('- **生存/死因**：' + report.bot.survivalTime + ' s · ' + report.bot.deathReason);
      lines.push('- **击杀与失误**：击杀敌方 ' + report.bot.kills + '（含反弹杀 ' + report.bot.ricochetKills + '），误杀队友 ' + report.bot.teamKills + '，反弹自杀 ' + report.bot.selfKills + '，开火 ' + report.bot.shots + ' 发');
      lines.push('- **撞墙与性能**：撞墙帧占比 ' + report.bot.wallHitRate + '%，单帧平均 ' + report.bot.avgCallMs + ' ms（峰值 ' + report.bot.maxCallMs + ' ms），报错 ' + report.bot.errors + ' 次' + (report.bot.lastError ? '（' + report.bot.lastError + '）' : ''));
      if (report.killFeed && report.killFeed.length > 0) {
        lines.push('- **本局事件**：');
        report.killFeed.slice(0, 6).forEach(function (item) {
          lines.push('  - [' + item.time.toFixed(1) + 's] ' + item.text);
        });
      }
    }

    if (batchStats) {
      lines.push('');
      lines.push('### 批量跑分统计（' + batchStats.modeLabel + ' · 共 ' + batchStats.count + ' 局 · ' + batchStats.mapName + '）');
      lines.push('- **胜率**：' + batchStats.row.winRate + '%（' + batchStats.row.wins + ' / ' + batchStats.row.matches + ' 胜）');
      lines.push('- **场均击杀**：' + batchStats.row.avgKills + '（累计反弹击杀 ' + batchStats.row.ricochetKills + '）');
      lines.push('- **致命失误**：累计误杀队友 ' + batchStats.row.teamKills + ' 次，累计反弹自杀 ' + batchStats.row.selfKills + ' 次，运行报错 ' + batchStats.row.totalErrors + ' 次');
      lines.push('- **场均存活**：' + batchStats.row.avgSurvival + ' s · 最常见死因：' + batchStats.row.topDeathReason);
    }

    if (lines.length === 0) {
      lines.push('（当前暂无战报数据，请先跑一局对战或批量跑分。）');
    }

    return [
      '你的坦克代理「' + botName + '」刚刚在极简版 **《AI 坦克动荡竞技场》**（一击必杀、5 次弹射、支持组队混战与友伤）完成了一轮测试。请你根据以下战报和当前代码进行深度复盘与升级！',
      '',
      '## 1. 本轮实测战报',
      lines.join('\n'),
      '',
      '## 2. 你的当前代码',
      '```js',
      code || '// 暂无代码',
      '```',
      '',
      '## 3. 复盘与升级要求',
      '1. 先用 3~5 条精准诊断本轮暴露的致命短板（例如：反弹自杀、误杀队友、躲弹不及时、撞墙卡角、不会几何反弹击杀或加时圈淘汰等）。',
      '2. 保留有效部分，做实质性的算法升级，不要只改数字敷衍。',
      '3. 严格保持入口函数为 `function decide(state, memory)`，纯 JS、无外部依赖、单帧耗时 `< 5 ms`。',
      '4. 将升级后的完整代码放在一个 ` ```js ` 代码块中输出，方便直接复制回竞技场开打。'
    ].join('\n');
  }

  TA.Prompts = {
    STYLE_HINTS: STYLE_HINTS,
    buildGenesisPrompt: buildGenesisPrompt,
    buildEvolutionPrompt: buildEvolutionPrompt
  };
})(window);
