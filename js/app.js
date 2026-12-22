(function () {
  'use strict';

  var TA = window.TankArena;
  var Maps = TA.Maps;
  var Engine = TA.Engine;
  var Bots = TA.Bots;
  var Prompts = TA.Prompts;
  var Renderer = TA.Renderer;
  var Recorder = TA.Recorder;

  var STORAGE_KEY = 'ai_tank_trouble_bots_v4';
  var LEGACY_KEYS = ['ai_tank_trouble_bots_v3'];
  var MAX_BOTS = 10;

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatClock(sec) {
    var m = Math.floor(sec / 60);
    var s = sec - m * 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  }

  function miniTankSvg(color, size) {
    var sz = size || 16;
    return (
      '<svg width="' + sz + '" height="' + sz + '" viewBox="0 0 24 24" style="vertical-align:middle;flex-shrink:0;">' +
        '<rect x="3" y="4" width="18" height="4" rx="1.5" fill="' + color + '" opacity="0.72"/>' +
        '<rect x="3" y="16" width="18" height="4" rx="1.5" fill="' + color + '" opacity="0.72"/>' +
        '<rect x="4" y="6.5" width="15" height="11" rx="2.5" fill="' + color + '"/>' +
        '<rect x="12" y="10.2" width="10" height="3.6" rx="1" fill="' + color + '"/>' +
        '<circle cx="11.5" cy="12" r="4.2" fill="' + color + '" stroke="#fff" stroke-width="1"/>' +
      '</svg>'
    );
  }

  var toastTimer = null;
  function showToast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('show');
    }, 2200);
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(
        function () {
          showToast('已复制到剪贴板！');
          return true;
        },
        function () {
          return fallbackCopy(text);
        }
      );
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    showToast(ok ? '已复制到剪贴板！' : '复制失败，请手动复制');
    return ok;
  }

  // App state
  var botConfigs = loadBotConfigs();
  var currentMode = 'team';
  var currentMapId = 'minimal';
  var friendlyFire = true;
  var specialWeapons = true;
  var enableZone = true;
  var showDebug = false;
  var speedMultiplier = 1;
  var isRunning = false;
  var engine = null;
  var lastReport = null;
  var lastBatch = null;
  var editingBotId = null;
  var lastHudSig = '';
  var perfTimer = 0;
  var fpsFrames = 0;
  var fpsAccum = 0;

  var canvas = $('arenaCanvas');
  var renderer = Renderer.createRenderer(canvas);
  var recorder = Recorder.createRecorder(canvas, {
    onStart: function (info) {
      renderer.setMinDpr(2);
      updateRecordBtn();
      var fmtText = info && info.isMp4 ? '超清 MP4 ' : '超清 WebM（当前浏览器不支持原生 MP4）';
      showToast('已开始' + fmtText + '录屏（1680×1400），结算后 2.5s 自动导出');
    },
    onStop: function (info) {
      renderer.setMinDpr(1);
      updateRecordBtn();
      var sizeBytes = (info && info.size) || 0;
      var ext = (info && info.ext) || 'mp4';
      var sizeText = sizeBytes >= 1024 * 1024
        ? (sizeBytes / (1024 * 1024)).toFixed(2) + ' MB'
        : Math.round(sizeBytes / 1024) + ' KB';
      showToast('高清录屏已导出下载（' + sizeText + ' .' + ext + '）！');
    },
    onError: function (msg) {
      renderer.setMinDpr(1);
      updateRecordBtn();
      showToast(msg);
    }
  });

  function updateRecordBtn() {
    var btn = $('recordBtn');
    if (!btn) return;
    if (recorder.isRecording()) {
      btn.classList.add('recording');
      btn.textContent = '● 停止导出 ' + formatClock(recorder.getElapsedSec());
    } else {
      btn.classList.remove('recording');
      btn.textContent = '⏺ 录屏导出';
    }
  }

  function updateRuleHint() {
    var el = $('ruleHint');
    if (!el) return;
    el.textContent =
      '规则：一击必杀 · 炮弹最多反弹 5 次（' +
      (friendlyFire ? '可误伤队友/反弹自杀' : '关闭友伤/反弹自杀') +
      '）· 每人最多 5 发在场 · 特殊武器：' +
      (specialWeapons ? '开' : '关') +
      ' · 40s 缩圈：' +
      (enableZone ? '开' : '关');
  }

  function normalizeBotList(arr) {
    var teamOpts = Bots.TEAM_OPTIONS || ['A', 'B', 'C', 'D'];
    return arr.slice(0, MAX_BOTS).map(function (b, idx) {
      var fallbackTeam = teamOpts[Math.floor(idx / 2) % teamOpts.length];
      return {
        id: b.id || ('slot-' + Date.now() + '-' + idx),
        name: b.name || ('选手' + (idx + 1)),
        color: b.color || Bots.PALETTE[idx % Bots.PALETTE.length],
        enabled: b.enabled !== false,
        team: teamOpts.indexOf(b.team) >= 0 ? b.team : fallbackTeam,
        code: typeof b.code === 'string' && b.code.trim() ? b.code : Bots.SIMPLE_TEMPLATE_CODE
      };
    });
  }

  function cloneDefaultBots() {
    return normalizeBotList(Bots.DEFAULT_BOTS);
  }

  function loadBotConfigs() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length >= 2) return normalizeBotList(parsed);
      }
      for (var i = 0; i < LEGACY_KEYS.length; i++) {
        var oldRaw = localStorage.getItem(LEGACY_KEYS[i]);
        if (oldRaw) {
          var oldParsed = JSON.parse(oldRaw);
          if (Array.isArray(oldParsed) && oldParsed.length >= 2) return normalizeBotList(oldParsed);
        }
      }
    } catch (e) {}
    return cloneDefaultBots();
  }

  function saveBotConfigs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(botConfigs));
    } catch (e) {}
  }

  function initMapSelect() {
    var sel = $('mapSelect');
    sel.innerHTML = '';
    Maps.getMapList().forEach(function (m) {
      var opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.name;
      opt.title = m.desc;
      sel.appendChild(opt);
    });
    sel.value = currentMapId;
  }

  function getEnabledBots() {
    return botConfigs.filter(function (b) {
      return b.enabled !== false;
    });
  }

  function validateLineup(enabled) {
    if (enabled.length < 2) {
      showToast('至少需要启用 2 个上场槽位！');
      return false;
    }
    if (currentMode === 'team') {
      var teams = {};
      enabled.forEach(function (b) { teams[b.team || 'A'] = true; });
      if (Object.keys(teams).length < 2) {
        showToast('组队模式下至少需要 2 支不同队伍才能开战！');
        return false;
      }
    }
    return true;
  }

  function createNewMatch(autoStart) {
    var enabled = getEnabledBots();
    if (!validateLineup(enabled)) {
      renderBotList();
      return;
    }
    engine = Engine.createEngine({
      mode: currentMode,
      mapId: currentMapId,
      friendlyFire: friendlyFire,
      specialWeapons: specialWeapons,
      enableZone: enableZone,
      bots: enabled,
      recordEvents: true,
      shuffleSpawns: true,
      seed: Math.floor(Math.random() * 1e8)
    });
    lastReport = engine.getMatchReport();
    lastHudSig = '';
    accTime = 0;
    lastTs = 0;
    renderer.clearEffects();
    renderer.render(engine.state, showDebug);
    $('killCardOverlay').classList.remove('show');
    isRunning = Boolean(autoStart);
    updatePlayBtn();
    updateRuleHint();
    renderBotList();
    renderHudAndPanel(true);
  }

  function ensureBotCount(target) {
    var presets = Bots.CODE_PRESETS || [Bots.SIMPLE_TEMPLATE_CODE];
    while (botConfigs.length < target && botConfigs.length < MAX_BOTS) {
      var idx = botConfigs.length;
      var suggested = Bots.PRESET_LLM_NAMES[idx] || ('选手' + (idx + 1));
      var teamOpts = Bots.TEAM_OPTIONS || ['A', 'B', 'C', 'D'];
      botConfigs.push({
        id: 'slot-' + Date.now() + '-' + idx,
        name: suggested,
        color: Bots.PALETTE[idx % Bots.PALETTE.length],
        enabled: true,
        team: teamOpts[idx % teamOpts.length],
        code: presets[idx % presets.length]
      });
    }
  }

  function applyQuickPreset(preset) {
    if (preset === '1v1') {
      ensureBotCount(2);
      currentMode = 'team';
      botConfigs.forEach(function (b, i) {
        b.enabled = i < 2;
        if (i === 0) b.team = 'A';
        if (i === 1) b.team = 'B';
      });
      showToast('已切换为 1v1 单挑');
    } else if (preset === '2v2') {
      ensureBotCount(4);
      currentMode = 'team';
      botConfigs.forEach(function (b, i) {
        b.enabled = i < 4;
        b.team = i < 2 ? 'A' : 'B';
      });
      showToast('已切换为 2v2 双队混战');
    } else if (preset === '2v2v2') {
      ensureBotCount(6);
      currentMode = 'team';
      var tMap = ['A', 'A', 'B', 'B', 'C', 'C'];
      botConfigs.forEach(function (b, i) {
        b.enabled = i < 6;
        if (i < 6) b.team = tMap[i];
      });
      showToast('已切换为 2v2v2 三队混战');
    } else if (preset === '3v3') {
      ensureBotCount(6);
      currentMode = 'team';
      botConfigs.forEach(function (b, i) {
        b.enabled = i < 6;
        b.team = i < 3 ? 'A' : 'B';
      });
      showToast('已切换为 3v3 团战');
    } else if (preset === '8ffa') {
      ensureBotCount(8);
      currentMode = 'ffa';
      botConfigs.forEach(function (b, i) {
        b.enabled = i < 8;
      });
      showToast('已切换为 8 人自由混战');
    }
    $('modeSelect').value = currentMode;
    saveBotConfigs();
    createNewMatch(false);
  }

  function updatePlayBtn() {
    var btn = $('playPauseBtn');
    if (engine && engine.state.finished) {
      btn.textContent = '↻ 再来一局';
      return;
    }
    btn.textContent = isRunning ? '⏸ 暂停对战' : '▶ 开始对战';
  }

  function renderBotList() {
    var enabledList = getEnabledBots();
    $('botActiveLabel').textContent = String(enabledList.length);
    $('botCountLabel').textContent = String(botConfigs.length);
    $('addBotBtn').disabled = botConfigs.length >= MAX_BOTS;

    var list = $('botList');
    var liveMap = {};
    if (engine && engine.state) {
      engine.state.tanks.forEach(function (t) { liveMap[t.id] = t; });
    }
    var teamOpts = Bots.TEAM_OPTIONS || ['A', 'B', 'C', 'D'];

    list.innerHTML = '';
    botConfigs.forEach(function (b, idx) {
      var inMatch = b.enabled !== false;
      var live = liveMap[b.id];
      var teamControlHtml = currentMode === 'ffa'
        ? '<span class="bot-team-select" style="cursor:default;">单人</span>'
        : '<select class="bot-team-select" data-role="team" title="选择所属队伍">' +
            teamOpts.map(function (t) {
              return '<option value="' + t + '"' + (b.team === t ? ' selected' : '') + '>队' + t + '</option>';
            }).join('') +
          '</select>';

      var card = document.createElement('div');
      card.className = 'bot-card' + ((!inMatch || (live && !live.alive)) ? ' dead' : '');
      card.style.setProperty('--bot-color', b.color);

      card.innerHTML =
        '<div class="bot-card-top">' +
          '<span class="bot-dot" data-role="color" title="点击切换坦克颜色"></span>' +
          '<input type="text" class="bot-name-input" data-role="name" value="' + escapeHtml(b.name) + '" maxlength="16" />' +
          teamControlHtml +
        '</div>' +
        '<div class="bot-meta">' +
          '<label class="bot-enable-label"><input type="checkbox" data-role="enabled" ' + (inMatch ? 'checked' : '') + ' />' +
            (inMatch ? (live ? (live.alive ? '上场 · 杀 ' + live.stats.kills : '已阵亡') : '上场') : '休战') +
          '</label>' +
          '<span>' +
            '<span class="bot-perf' + (live && live.stats.emaCallMs > 3 ? ' hot' : live && live.stats.emaCallMs >= 1 ? ' warn' : '') + '" data-role="perf" style="display:' + (inMatch && live && live.stats.ticks > 0 ? 'inline-block' : 'none') + ';">' +
              (live ? live.stats.emaCallMs.toFixed(1) + 'ms' : '') +
            '</span>' +
            (botConfigs.length > 2 ? '<button class="btn btn-sm btn-danger" data-role="remove" style="padding:1px 6px;" title="删除该槽位">删</button>' : '') +
          '</span>' +
        '</div>' +
        (live && live.stats.errors > 0
          ? '<div class="bot-error-badge">⚠ 报错 ' + live.stats.errors + ' 次：' + escapeHtml(live.stats.lastError) + '</div>'
          : '') +
        '<div class="bot-actions">' +
          '<button class="btn btn-sm" data-role="edit">📝 粘贴代码</button>' +
          '<button class="btn btn-sm" data-role="evo">🔁 复盘 Prompt</button>' +
        '</div>';

      card.querySelector('[data-role="color"]').addEventListener('click', function () {
        var curIdx = Bots.PALETTE.indexOf(b.color);
        b.color = Bots.PALETTE[(curIdx + 1) % Bots.PALETTE.length];
        saveBotConfigs();
        createNewMatch(false);
      });

      card.querySelector('[data-role="name"]').addEventListener('change', function (e) {
        b.name = e.target.value.trim() || ('选手' + (idx + 1));
        if (live) live.name = b.name;
        saveBotConfigs();
        renderHudAndPanel(true);
      });

      var teamSel = card.querySelector('[data-role="team"]');
      if (teamSel) {
        teamSel.addEventListener('change', function (e) {
          b.team = e.target.value;
          saveBotConfigs();
          var en = getEnabledBots();
          if (validateLineup(en)) createNewMatch(false);
          else renderBotList();
        });
      }

      card.querySelector('[data-role="enabled"]').addEventListener('change', function (e) {
        var prev = b.enabled;
        b.enabled = e.target.checked;
        var en = getEnabledBots();
        if (!validateLineup(en)) {
          b.enabled = prev;
          e.target.checked = prev !== false;
          return;
        }
        saveBotConfigs();
        createNewMatch(false);
      });

      var removeBtn = card.querySelector('[data-role="remove"]');
      if (removeBtn) {
        removeBtn.addEventListener('click', function () {
          var remaining = botConfigs.filter(function (x) { return x.id !== b.id; });
          var remEnabled = remaining.filter(function (x) { return x.enabled !== false; });
          if (remaining.length < 2 || remEnabled.length < 2) {
            showToast('至少需要保留 2 名上场选手！');
            return;
          }
          if (currentMode === 'team') {
            var teams = {};
            remEnabled.forEach(function (x) { teams[x.team || 'A'] = true; });
            if (Object.keys(teams).length < 2) {
              showToast('删除后只剩 1 支队伍，请先调整其他选手队伍！');
              return;
            }
          }
          botConfigs = remaining;
          saveBotConfigs();
          createNewMatch(false);
          showToast('已删除槽位：' + b.name);
        });
      }

      card.querySelector('[data-role="edit"]').addEventListener('click', function () {
        openCodeModal(b.id);
      });
      card.querySelector('[data-role="evo"]').addEventListener('click', function () {
        openPromptModal('evolution', b.id);
      });

      list.appendChild(card);
    });
  }

  function updateClockOnly() {
    if (!engine) return;
    $('hudClock').textContent = formatClock(engine.state.time);
  }

  function updatePerfBadges() {
    if (!engine) return;
    var cards = $('botList').querySelectorAll('.bot-card');
    var liveMap = {};
    engine.state.tanks.forEach(function (t) { liveMap[t.id] = t; });
    botConfigs.forEach(function (b, idx) {
      var card = cards[idx];
      if (!card) return;
      var el = card.querySelector('[data-role="perf"]');
      if (!el) return;
      var live = liveMap[b.id];
      if (!live || live.stats.ticks === 0) {
        el.style.display = 'none';
        return;
      }
      var ms = live.stats.emaCallMs;
      el.style.display = 'inline-block';
      el.textContent = ms.toFixed(1) + 'ms';
      el.className = 'bot-perf' + (ms > 3 ? ' hot' : ms >= 1 ? ' warn' : '');
      el.title = '单帧平滑耗时 ' + ms.toFixed(2) + ' ms（峰值 ' + live.stats.maxCallMs.toFixed(2) + ' ms）';
    });
  }

  function buildHudSignature(rep) {
    var botSig = rep.bots.map(function (b) {
      return b.id + ':' + b.name + ':' + (b.alive ? 1 : 0) + ':' + b.kills + ':' + b.teamKills + ':' + b.selfKills + ':' + b.weapon;
    }).join('|');
    return rep.mode + '#' + rep.shortLabel + '#' + (rep.finished ? 1 : 0) + '#' + rep.killFeed.length + '#' + botSig;
  }

  function renderHudAndPanel(force) {
    if (!engine) return;
    var rep = engine.getMatchReport();
    lastReport = rep;

    var shortMode = rep.shortLabel || (rep.mode === 'ffa' ? 'FFA' : 'team');
    $('hudClock').textContent = formatClock(rep.duration);

    var sig = buildHudSignature(rep);
    if (!force && sig === lastHudSig) return;
    lastHudSig = sig;
    $('hudModeLabel').textContent = 'AI 坦克动荡：' + shortMode;

    var hudTeams = $('hudTeams');
    if (rep.finished && rep.winnerTank) {
      var wt = rep.winnerTank;
      hudTeams.innerHTML =
        '<div class="winner-banner">' +
          '胜者：' + escapeHtml(wt.name) + '（' + (wt.alive ? '存活' : '团队获胜') + '）' +
          ' | 击杀 ' + wt.kills +
        '</div>';
    } else if (rep.mode === 'ffa') {
      hudTeams.innerHTML = rep.bots.map(function (b) {
        return (
          '<span class="team-pill ' + (b.alive ? '' : 'eliminated') + '" style="padding:3px 8px;gap:4px;">' +
            '<span class="team-member ' + (b.alive ? '' : 'dead') + '">' +
              '<span class="team-dot" style="background:' + b.color + ';"></span>' +
              escapeHtml(b.name) + ' ' + b.kills +
            '</span>' +
          '</span>'
        );
      }).join('');
    } else {
      hudTeams.innerHTML = rep.teams.map(function (tm) {
        var mHtml = tm.members.map(function (m) {
          return (
            '<span class="team-member ' + (m.alive ? '' : 'dead') + '">' +
              '<span class="team-dot" style="background:' + m.color + ';"></span>' +
              escapeHtml(m.name) + ' ' + m.kills +
            '</span>'
          );
        }).join('');
        return '<div class="team-pill ' + (tm.alive ? '' : 'eliminated') + '">' + mHtml + '</div>';
      }).join('');
    }

    // Right panel standings
    var stEl = $('standingsList');
    stEl.innerHTML = '';
    rep.bots.forEach(function (b) {
      var row = document.createElement('div');
      row.className = 'standing-row';
      row.style.setProperty('--bot-color', b.color);
      var tag = b.won ? '🏆 胜' : (b.alive ? '存活' : '阵亡');
      row.innerHTML =
        '<div class="standing-head">' +
          '<span>' + escapeHtml(b.name) + '</span>' +
          '<span>' + tag + '</span>' +
        '</div>' +
        '<div class="standing-meta">' +
          '<span>杀 ' + b.kills + (b.ricochetKills > 0 ? '(弹' + b.ricochetKills + ')' : '') + '</span>' +
          (b.teamKills > 0 ? '<span style="color:#c2410c;">误杀 ' + b.teamKills + '</span>' : '') +
          (b.selfKills > 0 ? '<span style="color:#be123c;">自杀 ' + b.selfKills + '</span>' : '') +
          '<span>' + b.survivalTime + 's</span>' +
        '</div>' +
        (b.alive ? '' : '<div style="font-size:11px;color:#475569;margin-top:2px;">' + escapeHtml(b.deathReason) + '</div>');
      stEl.appendChild(row);
    });

    // Event feed
    var fl = $('feedList');
    fl.innerHTML = '';
    if (rep.killFeed.length === 0) {
      fl.innerHTML = '<li style="color:#94a3b8;">等待开战…</li>';
    } else {
      rep.killFeed.forEach(function (item) {
        var li = document.createElement('li');
        li.style.color = item.color;
        li.textContent = '[' + item.time.toFixed(1) + 's] ' + item.text;
        fl.appendChild(li);
      });
    }

    // Kill record overlay card on match finish (matching reference video)
    if (rep.finished) {
      $('killCardMode').textContent = shortMode;
      var body = $('killCardBody');
      body.innerHTML = rep.bots.map(function (b) {
        var victimsHtml = '无';
        if (b.killedList && b.killedList.length > 0) {
          victimsHtml = b.killedList.map(function (v) {
            var cls = v.isSelf ? 'self' : (v.isTeammate ? 'tk' : '');
            var label = v.isSelf ? '自' : (v.isTeammate ? '友' : '');
            return '<span class="victim-chip ' + cls + '" title="' + escapeHtml(v.name) + '">' + miniTankSvg(v.color, 14) + label + '</span>';
          }).join('');
        }
        return (
          '<div class="kill-row ' + (b.won ? 'winner' : '') + '">' +
            miniTankSvg(b.color, 16) +
            '<span class="kill-row-name" style="color:' + b.color + ';">' + escapeHtml(b.name) + '</span>' +
            '<span class="kill-row-label">击杀:</span>' +
            '<span class="kill-victims">' + victimsHtml + '</span>' +
          '</div>'
        );
      }).join('');
      $('killCardOverlay').classList.add('show');
    }
  }

  function renderBatchPanel() {
    var box = $('batchContainer');
    if (!lastBatch) return;
    var html =
      '<div class="batch-summary"><b>' + escapeHtml(lastBatch.modeLabel) + '</b> · ' + lastBatch.count + ' 局 · ' + escapeHtml(lastBatch.mapName) + '</div>' +
      '<div class="table-scroll"><table class="stats-table">' +
      '<thead><tr><th>#</th><th>选手</th><th>胜率</th><th>场均杀</th><th>弹杀</th><th>误杀</th><th>自杀</th><th>存活</th></tr></thead><tbody>';
    lastBatch.rows.forEach(function (r, i) {
      html +=
        '<tr>' +
          '<td>' + (i + 1) + '</td>' +
          '<td><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' + r.color + ';margin-right:4px;"></span>' + escapeHtml(r.name) + '</td>' +
          '<td><b>' + r.winRate + '%</b></td>' +
          '<td>' + r.avgKills + '</td>' +
          '<td>' + r.ricochetKills + '</td>' +
          '<td style="' + (r.teamKills > 0 ? 'color:#c2410c;' : '') + '">' + r.teamKills + '</td>' +
          '<td style="' + (r.selfKills > 0 ? 'color:#be123c;' : '') + '">' + r.selfKills + '</td>' +
          '<td>' + r.avgSurvival + 's</td>' +
        '</tr>';
    });
    html += '</tbody></table></div>';
    box.innerHTML = html;
  }

  function switchRightTab(tabName) {
    document.querySelectorAll('[data-rtab]').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-rtab') === tabName);
    });
    $('tab-match').classList.toggle('active', tabName === 'match');
    $('tab-batch').classList.toggle('active', tabName === 'batch');
  }

  // Code modal
  function openCodeModal(botId) {
    editingBotId = botId;
    var bot = botConfigs.find(function (b) { return b.id === botId; });
    if (!bot) return;
    $('codeModalTitle').textContent = '📝 粘贴/编辑代码 — ' + bot.name;
    $('codeTextarea').value = bot.code || '';
    setCodeBanner('', '');
    $('codeModal').classList.add('open');
  }

  function closeCodeModal() {
    $('codeModal').classList.remove('open');
    editingBotId = null;
  }

  function setCodeBanner(type, text) {
    var el = $('codeStatusBanner');
    el.className = 'status-banner' + (type ? ' show ' + type : '');
    el.textContent = text;
  }

  function runSmokeTest() {
    var res = Engine.smokeTestBot($('codeTextarea').value, currentMapId);
    if (res.ok) {
      $('codeTextarea').value = res.cleanCode;
      setCodeBanner('ok', '✅ 通过 60 帧冒烟测试！已自动清洗代码。单帧平均 ' + res.stats.avgCallMs + ' ms（峰值 ' + res.stats.maxCallMs + ' ms）。');
    } else {
      setCodeBanner('err', '❌ ' + res.error);
    }
    return res;
  }

  // Prompt modal
  function openPromptModal(tab, botId) {
    refreshGenesisPrompt();
    populateEvoSelect(botId);
    refreshEvoPrompt();
    switchPromptTab(tab || 'genesis');
    $('promptModal').classList.add('open');
  }

  function switchPromptTab(tabName) {
    document.querySelectorAll('[data-ptab]').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-ptab') === tabName);
    });
    $('ptab-genesis').classList.toggle('active', tabName === 'genesis');
    $('ptab-evolution').classList.toggle('active', tabName === 'evolution');
  }

  function refreshGenesisPrompt() {
    var en = getEnabledBots();
    var label = en.length >= 2 ? Engine.getModeLabel(currentMode, en) : '组队混战';
    $('genesisPromptBox').value = Prompts.buildGenesisPrompt({
      style: $('promptStyleSelect').value,
      mode: currentMode,
      modeLabel: label,
      specialWeapons: specialWeapons,
      enableZone: enableZone
    });
  }

  function populateEvoSelect(preferId) {
    var sel = $('evoBotSelect');
    sel.innerHTML = '';
    botConfigs.forEach(function (b) {
      var opt = document.createElement('option');
      opt.value = b.id;
      opt.textContent = b.name;
      sel.appendChild(opt);
    });
    if (preferId && botConfigs.some(function (b) { return b.id === preferId; })) {
      sel.value = preferId;
    }
  }

  function refreshEvoPrompt() {
    var botId = $('evoBotSelect').value;
    var bot = botConfigs.find(function (b) { return b.id === botId; });
    if (!bot) return;

    var botReport = null;
    if (lastReport && lastReport.bots && engine && engine.state.time > 0.1) {
      var found = lastReport.bots.find(function (x) { return x.id === botId; });
      if (found) {
        botReport = {
          modeLabel: lastReport.modeLabel,
          mapName: lastReport.mapName,
          duration: lastReport.duration,
          totalBots: lastReport.bots.length,
          bot: found,
          killFeed: lastReport.killFeed
        };
      }
    }

    var botBatch = null;
    if (lastBatch && lastBatch.rows) {
      var brow = lastBatch.rows.find(function (x) { return x.id === botId; });
      if (brow) {
        botBatch = {
          count: lastBatch.count,
          modeLabel: lastBatch.modeLabel,
          mapName: lastBatch.mapName,
          row: brow
        };
      }
    }

    $('evoPromptBox').value = Prompts.buildEvolutionPrompt({
      botName: bot.name,
      code: bot.code,
      report: botReport,
      batchStats: botBatch
    });
  }

  // Loop
  var lastTs = 0;
  var accTime = 0;
  var uiTimer = 0;

  function loop(ts) {
    if (!lastTs) lastTs = ts;
    var rawDt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;

    fpsFrames += 1;
    fpsAccum += rawDt;
    if (fpsAccum >= 0.5) {
      var fps = Math.round(fpsFrames / fpsAccum);
      var fpsEl = $('hudFps');
      if (fpsEl) fpsEl.textContent = fps + ' FPS';
      fpsFrames = 0;
      fpsAccum = 0;
    }

    if (engine) {
      if (isRunning && !engine.state.finished) {
        accTime += rawDt * speedMultiplier;
        var fixedDt = Engine.CONFIG.DT;
        var maxSteps = Math.max(2, Math.ceil(speedMultiplier * 4));
        var steps = 0;
        var frameBudgetStart = performance.now();
        while (accTime >= fixedDt && steps < maxSteps && !engine.state.finished) {
          engine.step();
          accTime -= fixedDt;
          steps += 1;
          if (performance.now() - frameBudgetStart > 14) {
            // Drop excess backlog to avoid spiral-of-death frame freezes
            accTime = Math.min(accTime, fixedDt);
            break;
          }
        }
        renderer.consumeEvents(engine.consumeEvents());
        if (engine.state.finished) {
          isRunning = false;
          updatePlayBtn();
          renderBotList();
          renderHudAndPanel(true);
          if (recorder.isRecording()) recorder.scheduleAutoStop(2500);
        }
      }
      renderer.updateEffects(rawDt, engine.state);
      renderer.render(engine.state, showDebug);
      if (recorder.isRecording()) {
        recorder.drawFrame(engine.getMatchReport());
      }

      uiTimer += rawDt;
      if (uiTimer >= 0.12) {
        uiTimer = 0;
        if (isRunning) {
          updateClockOnly();
          renderHudAndPanel(false);
        }
        if (recorder.isRecording()) updateRecordBtn();
      }

      perfTimer += rawDt;
      if (perfTimer >= 0.5) {
        perfTimer = 0;
        if (isRunning) updatePerfBadges();
      }
    }

    requestAnimationFrame(loop);
  }

  // Bindings
  function bindEvents() {
    $('modeSelect').addEventListener('change', function (e) {
      var prev = currentMode;
      currentMode = e.target.value;
      if (!validateLineup(getEnabledBots())) {
        currentMode = prev;
        e.target.value = prev;
        return;
      }
      createNewMatch(false);
    });
    document.querySelectorAll('#quickPresets [data-preset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        applyQuickPreset(btn.getAttribute('data-preset'));
      });
    });
    $('addBotBtn').addEventListener('click', function () {
      if (botConfigs.length >= MAX_BOTS) {
        showToast('最多支持 ' + MAX_BOTS + ' 个槽位！');
        return;
      }
      var idx = botConfigs.length;
      var teamOpts = Bots.TEAM_OPTIONS || ['A', 'B', 'C', 'D'];
      var suggested = Bots.PRESET_LLM_NAMES[idx] || ('选手' + (idx + 1));
      var presets = Bots.CODE_PRESETS || [Bots.SIMPLE_TEMPLATE_CODE];
      botConfigs.push({
        id: 'slot-' + Date.now() + '-' + idx,
        name: suggested,
        color: Bots.PALETTE[idx % Bots.PALETTE.length],
        enabled: true,
        team: teamOpts[idx % teamOpts.length],
        code: presets[idx % presets.length]
      });
      saveBotConfigs();
      createNewMatch(false);
      showToast('已添加槽位：' + suggested);
    });
    $('mapSelect').addEventListener('change', function (e) {
      currentMapId = e.target.value;
      createNewMatch(false);
    });
    $('friendlyFireToggle').addEventListener('change', function (e) {
      friendlyFire = e.target.checked;
      createNewMatch(false);
    });
    $('specialWeaponsToggle').addEventListener('change', function (e) {
      specialWeapons = e.target.checked;
      createNewMatch(false);
      showToast(specialWeapons ? '已开启特殊武器道具' : '已关闭特殊武器道具（纯经典弹射）');
    });
    $('zoneToggle').addEventListener('change', function (e) {
      enableZone = e.target.checked;
      createNewMatch(false);
      showToast(enableZone ? '已开启 40s 加时缩圈' : '已关闭加时缩圈（无毒圈）');
    });
    $('theaterBtn').addEventListener('click', function () {
      document.body.classList.add('theater-mode');
      renderer.resize();
      showToast('已进入纯净剧场模式（按 Esc 退出）');
    });
    $('exitTheaterBtn').addEventListener('click', function () {
      document.body.classList.remove('theater-mode');
      renderer.resize();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && document.body.classList.contains('theater-mode')) {
        document.body.classList.remove('theater-mode');
        renderer.resize();
      }
    });
    $('recordBtn').addEventListener('click', function () {
      if (recorder.isRecording()) {
        recorder.stop();
        return;
      }
      if (!engine || engine.state.finished) {
        createNewMatch(true);
      } else if (!isRunning) {
        isRunning = true;
        accTime = 0;
        lastTs = 0;
        updatePlayBtn();
      }
      recorder.start();
    });
    $('debugToggle').addEventListener('change', function (e) {
      showDebug = e.target.checked;
    });
    $('playPauseBtn').addEventListener('click', function () {
      if (!engine || engine.state.finished) {
        createNewMatch(true);
        return;
      }
      isRunning = !isRunning;
      if (isRunning) { accTime = 0; lastTs = 0; }
      updatePlayBtn();
    });
    $('restartBtn').addEventListener('click', function () {
      createNewMatch(true);
    });
    document.querySelectorAll('#speedGroup [data-speed]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        speedMultiplier = parseFloat(btn.getAttribute('data-speed')) || 1;
        document.querySelectorAll('#speedGroup [data-speed]').forEach(function (b) {
          b.classList.toggle('btn-active', b === btn);
        });
      });
    });
    document.querySelectorAll('[data-batch]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var count = parseInt(btn.getAttribute('data-batch'), 10) || 10;
        var enabled = getEnabledBots();
        if (!validateLineup(enabled)) return;
        var t0 = performance.now();
        lastBatch = Engine.runBatch({
          count: count,
          mode: currentMode,
          friendlyFire: friendlyFire,
          specialWeapons: specialWeapons,
          enableZone: enableZone,
          mapId: currentMapId,
          rotateMaps: $('rotateMapsToggle').checked,
          bots: enabled,
          seed: Math.floor(Math.random() * 100000)
        });
        renderBatchPanel();
        switchRightTab('batch');
        showToast('已完成 ' + count + ' 局模拟（' + Math.round(performance.now() - t0) + ' ms）');
      });
    });
    document.querySelectorAll('[data-rtab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchRightTab(btn.getAttribute('data-rtab'));
      });
    });
    $('presetNamesBtn').addEventListener('click', function () {
      Bots.PRESET_LLM_NAMES.forEach(function (name, i) {
        if (botConfigs[i]) botConfigs[i].name = name;
      });
      saveBotConfigs();
      createNewMatch(false);
      showToast('已填入 6 大模型槽位名称！');
    });
    $('resetBotsBtn').addEventListener('click', function () {
      botConfigs = cloneDefaultBots();
      saveBotConfigs();
      lastBatch = null;
      $('batchContainer').innerHTML = '<div class="empty-hint">已重置为演示选手，点击「跑10局」开始测试！</div>';
      createNewMatch(false);
      showToast('已重置演示选手');
    });
    $('exportConfigBtn').addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(botConfigs, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'ai-tank-trouble-bots.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('已导出配置 JSON');
    });
    $('importConfigBtn').addEventListener('click', function () { $('importFileInput').click(); });
    $('importFileInput').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var parsed = JSON.parse(String(reader.result));
          if (!Array.isArray(parsed) || parsed.length < 2) {
            showToast('配置格式无效');
            return;
          }
          botConfigs = normalizeBotList(parsed);
          saveBotConfigs();
          createNewMatch(false);
          showToast('已导入 ' + botConfigs.length + ' 个槽位配置');
        } catch (err) {
          showToast('导入失败：JSON 错误');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    // Code modal
    $('closeCodeModalBtn').addEventListener('click', closeCodeModal);
    $('cancelCodeBtn').addEventListener('click', closeCodeModal);
    $('clearCodeBtn').addEventListener('click', function () {
      var ta = $('codeTextarea');
      ta.value = '';
      setCodeBanner('ok', '已清空原代码，直接 Ctrl+V 粘贴即可。');
      ta.focus();
    });
    $('pasteReplaceBtn').addEventListener('click', function () {
      var ta = $('codeTextarea');
      function fallbackSelect() {
        ta.focus();
        ta.select();
        var msg = '浏览器未开启自动读剪贴板权限，已帮你全选原代码，直接按 Ctrl+V 即可一键覆盖粘贴！';
        setCodeBanner('err', msg);
        showToast(msg);
      }
      if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
        fallbackSelect();
        return;
      }
      navigator.clipboard.readText().then(
        function (text) {
          if (!text || !text.trim()) {
            setCodeBanner('err', '剪贴板为空，请先复制模型生成的 JS 代码再点一键粘贴。');
            ta.focus();
            return;
          }
          ta.value = text;
          runSmokeTest();
        },
        function () {
          fallbackSelect();
        }
      );
    });
    $('templateSelect').addEventListener('change', function (e) {
      var key = e.target.value;
      if (!key) return;
      var ta = $('codeTextarea');
      if (key === 'slot_default') {
        var idx = botConfigs.findIndex(function (b) { return b.id === editingBotId; });
        var safeIdx = idx >= 0 ? idx : 0;
        var defBot = Bots.DEFAULT_BOTS[safeIdx];
        var presets = Bots.CODE_PRESETS || [Bots.SIMPLE_TEMPLATE_CODE];
        ta.value = defBot ? defBot.code : presets[safeIdx % presets.length];
        setCodeBanner('ok', '已恢复该槽位默认演示代码。');
      } else if (Bots.NAMED_TEMPLATES && Bots.NAMED_TEMPLATES[key]) {
        var tpl = Bots.NAMED_TEMPLATES[key];
        ta.value = tpl.code;
        setCodeBanner('ok', '已载入「' + tpl.label + '」。');
      }
      e.target.value = '';
    });
    $('smokeTestBtn').addEventListener('click', runSmokeTest);
    $('saveCodeBtn').addEventListener('click', function () {
      var res = runSmokeTest();
      if (!res.ok) return;
      var bot = botConfigs.find(function (b) { return b.id === editingBotId; });
      if (bot) {
        bot.code = res.cleanCode;
        saveBotConfigs();
        createNewMatch(false);
        showToast('已保存「' + bot.name + '」代码');
      }
      closeCodeModal();
    });

    // Prompt modal
    $('openPromptBtn').addEventListener('click', function () { openPromptModal('genesis'); });
    $('closePromptModalBtn').addEventListener('click', function () { $('promptModal').classList.remove('open'); });
    $('donePromptBtn').addEventListener('click', function () { $('promptModal').classList.remove('open'); });
    document.querySelectorAll('[data-ptab]').forEach(function (btn) {
      btn.addEventListener('click', function () { switchPromptTab(btn.getAttribute('data-ptab')); });
    });
    $('promptStyleSelect').addEventListener('change', refreshGenesisPrompt);
    $('evoBotSelect').addEventListener('change', refreshEvoPrompt);
    $('copyGenesisBtn').addEventListener('click', function () { copyText($('genesisPromptBox').value); });
    $('copyEvoBtn').addEventListener('click', function () { copyText($('evoPromptBox').value); });

    [$('codeModal'), $('promptModal')].forEach(function (bd) {
      bd.addEventListener('click', function (e) {
        if (e.target === bd) bd.classList.remove('open');
      });
    });

    window.addEventListener('resize', function () {
      renderer.resize();
      if (engine) renderer.render(engine.state, showDebug);
    });
  }

  initMapSelect();
  bindEvents();
  createNewMatch(false);
  requestAnimationFrame(loop);
})();
