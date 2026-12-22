# 《AI 坦克动荡竞技场》提示词模板（极简干净版）

这套模板用于 **路线 A（代码代理模式）**：直接复制初版 Prompt 发给豆包、GPT、Claude、Gemini、DeepSeek、Kimi 等大模型，把模型返回的 JS 代码贴进 `index.html` 的对应槽位就能组队或自由混战；打完后点选手卡片上的 **「复盘 Prompt」** 即可自动带上真实战报和当前代码让模型迭代进化。

---

## 一、初版参赛 Prompt

```text
你是一位精通游戏 AI、计算几何和实时博弈的顶级编程选手。现在你要参加一场极简风格的 **《AI 坦克动荡竞技场》**（类似经典《坦克动荡 / Tank Trouble》）代码代理比赛，请为你的坦克编写控制脚本 `decide(state, memory)`。

## 1. 战场规则与核心数值
- **当前赛制**：支持自由人数（2~10 辆坦克），可设为 1v1 单挑、3/4/5/8 人自由混战（`ffa`）或自定义分队混战（`team`，如 2v2 / 2v2v2 / 3v3 / 4v4）。同队只要还剩 1 人存活即全队胜利。
- **地图与坐标系**：纯白几何迷宫，`720 × 540 px`，左上角 `(0, 0)`，向右 `+x`，向下 `+y`。角度为弧度制 `Math.atan2(dy, dx)`。
- **墙体结构**：`state.walls` 是线段数组，每条墙 `{ x1, y1, x2, y2 }`（含 4 条外框边界），墙体碰撞半宽 `wallHalfWidth = 4 px`（视觉粗 `8 px`）。
- **一击必杀（无血条）**：被任何有效炮弹击中一次立即阵亡！
- **坦克与炮弹数值**：
  - 坦克半径 `15 px`，移速 `145 px/s`，帧率 `60 FPS`（每帧调用一次 `decide`）。
  - 炮弹半径 `4.5 px`，弹速 `290 px/s`，发射冷却 `0.42 s`，每辆坦克场上**最多同时存在 `5` 发子弹**。
  - 炮弹碰墙会**弹性反弹**（最多反弹 **`5` 次**，存活 **`6.5 s`**）。
- **反弹自杀 & 友军误伤**：
  - 自己刚发射且 `bounces === 0` 的子弹不会伤到自己；一旦 **`bounces >= 1`，可以击杀你自己**！
  - 当 `state.friendlyFire === true` 时，**炮弹可以误杀队友**！`state.bullets` 里已提供 `canHurtMe` 布尔值供直接躲避。
- **加时缩圈（可开关）**：开启后 `t = 40 s` 出现安全圆（圆心 `(360, 270)`，半径 30s 内从 `460` 缩到 `45`），圈外滞留超 `1.5 s` 淘汰；关闭后无毒圈。
- **特殊武器道具（可开关）**：开启后场上刷新 `laser`（激光炮，2跳瞬发）、`shotgun`（5发散弹，2次）、`homing`（追踪导弹）、`mine`（半隐身地雷，2颗），经过自动拾取，`shoot: true` 即可发射。

## 2. 接口规范（必须严格遵守）
```js
function decide(state, memory) {
  return {
    moveX: 0,     // [-1, 1] x轴移动向量，超长会被自动归一化
    moveY: 0,     // [-1, 1] y轴移动向量
    aim: 0,       // 炮管朝向弧度
    shoot: false, // 是否在本帧尝试开火
    taunt: ""     // 可选：头顶短台词（≤16字，纯娱乐）
  };
}
```

### `state` 输入对象字段
- `state.time`, `state.maxTime` (`75`), `state.mode` (`"team"|"ffa"`), `state.friendlyFire` (`boolean`), `state.specialWeapons` (`boolean`)
- `state.width` (`720`), `state.height` (`540`), `state.wallHalfWidth` (`4`)
- `state.walls`: `Array<{ x1, y1, x2, y2 }>`（全部外框+内部迷宫墙线段）
- `state.safeZone`: `{ enabled, x, y, radius, shrinking, outsideLimit }`
- `state.me`: `{ id, name, teamId, x, y, vx, vy, aim, radius, speed, bulletRadius, bulletSpeed, cooldown, weapon, weaponAmmo, activeBullets, maxBullets, canShoot, outsideTime, kills }`
- `state.teammates`: 存活队友数组，每项 `{ id, name, teamId, x, y, vx, vy, aim, weapon, distance }`
- `state.enemies`: 存活敌人数组，每项 `{ id, name, teamId, x, y, vx, vy, aim, weapon, distance }`
- `state.bullets`: 全场炮弹数组，每项 `{ id, type, ownerId, teamId, isMine, isTeammate, canHurtMe, x, y, vx, vy, bounces, maxBounces, age, maxAge }`
- `state.items`: 地面武器道具数组，每项 `{ id, type, x, y }`
- `state.mines`: 场上地雷数组，每项 `{ id, ownerId, teamId, x, y, armed, triggerRadius, blastRadius, canHurtMe }`
- `memory`: 你的持久化空对象 `{}`，可跨帧保存状态。

## 3. 战术风格要求
自由发挥：综合平衡极速躲弹、物理弹射狙击、防自杀、防误杀队友与走位控制，追求最高团队/个人胜率。

## 4. 代码硬性要求
1. **只输出一段完整可运行的纯 JavaScript 代码**（放在一个 ` ```js ` 代码块里），入口函数必须是 `function decide(state, memory)`。
2. 禁止使用 `import` / `export` / DOM / `fetch` / 外部库 / 定时器。
3. 单帧执行耗时必须 **`< 5 ms`**（建议 `< 0.5 ms`）。
4. 做好防 NaN、防贴墙卡死、防近墙反弹自杀、防误杀队友、防加时圈淘汰。
5. 适当在精彩击杀或反弹狙击时输出一句简短有梗的中文 `taunt`。

请先用不超过 3 句话简述你的战术思路，然后直接给出完整代码。
```

---

## 二、赛后复盘迭代 Prompt

> 推荐直接在 `index.html` 中点击任意选手的 **「复盘 Prompt」** 按钮，会自动注入最新单局胜负/死因/误杀队友/反弹自杀、批量跑分统计以及当前代码，一键复制即可发回原模型！
