/* 2026衆議院議員選挙シミュレーター UI */
(function () {
  "use strict";
  var data = window.SIM_DATA;
  var engine = window.SimEngine;
  var GROUPS = engine.DISPLAY_GROUPS;
  var groupById = {};
  GROUPS.forEach(function (g) { groupById[g.id] = g; });
  // 参院ID -> 衆院候補者ID の対応表（参院から衆院へ転じた議員。
  // 2026年は青山繁晴 senate-004 -> hyogo-8-1 のみ。データ側で持つ）
  var SENATE_CANDIDATE_LINKS = data.senateCandidateLinks || {};
  if (!Object.keys(SENATE_CANDIDATE_LINKS).length) {
    (data.senateMembers || []).forEach(function (m) {
      if (m.candidateId2026) SENATE_CANDIDATE_LINKS[m.id] = m.candidateId2026;
    });
  }

  var PARTY_CODES = [
    ["ldp", "自民党"], ["chudo", "中道改革連合"], ["ishin", "日本維新の会"],
    ["kokumin", "国民民主党"], ["sansei", "参政党"], ["mirai", "チームみらい"],
    ["jcp", "共産党"], ["reiwa", "れいわ新選組"], ["genzei", "減税日本・ゆうこく連合"],
    ["hoshu", "日本保守党"], ["sdp", "社民党"], ["other", "諸派"], ["ind", "無所属"]
  ];
  var MEMBER_PARTY_GROUP = {
    "自由民主党": "ldp", "中道改革連合": "chudo",
    "立憲民主党": "chudo", "公明党": "chudo",
    "日本維新の会": "ishin", "国民民主党": "kokumin",
    "参政党": "sansei", "チームみらい": "mirai",
    "日本共産党": "jcp", "れいわ新選組": "reiwa",
    "減税日本・ゆうこく連合": "genzei", "日本保守党": "hoshu",
    "社会民主党": "sdp", "沖縄社会大衆党": "sdp",
    "幸福実現党": "shoha", "無所属": "ind"
  };

  function cloneLineup(lineup) {
    return (lineup || []).map(function (e) {
      var c = {}; Object.keys(e).forEach(function (k) { c[k] = e[k]; }); return c;
    });
  }
  function defaultFixedVoteShares() {
    var out = {};
    GROUPS.forEach(function (g) {
      out[g.id] = engine.DEFAULT_FIXED_VOTE_SHARES[g.id];
    });
    return out;
  }
  function defaultShohaFixedVoteShares() {
    var out = {};
    engine.SHOHA_PARTIES.forEach(function (p) {
      out[p.id] = engine.DEFAULT_SHOHA_FIXED_VOTE_SHARES[p.id];
    });
    return out;
  }
  function defaultIdeologyCoords() {
    var out = {};
    Object.keys(engine.DEFAULT_IDEOLOGY_COORDS).forEach(function (g) {
      out[g] = engine.DEFAULT_IDEOLOGY_COORDS[g].slice();
    });
    return out;
  }
  var state = {
    support: {},        // groupId -> スライダー値（支持率%）
    supportRef: {},     // groupId -> 基準支持率
    fixedVoteShares: defaultFixedVoteShares(), // groupId -> 固定票割合%（仮定値。indは比例用グループ値）
    shohaFixedVoteShares: defaultShohaFixedVoteShares(), // 諸派の政党コード -> 固定票割合%
    independentFixedVoteShares: {}, // 無所属候補candidateId -> 固定票割合%（上書きのみ）
    ideologyCoords: defaultIdeologyCoords(),   // groupId -> 4軸座標（暫定評価）
    voteDistributions: {}, // 不出馬candidateId -> {manual:true, shares:{配分先id:配分率%}}（手動分のみ。なければ自動配分）
    withdrawn: {},
    placement: {},      // candidateId -> districtId
    partyOverrides: {}, // candidateId -> partyCode
    extraCandidates: [],// 新規擁立
    prDisabled: {},     // candidateId -> true（比例名簿無効）
    prRanks: {},        // "blockId|partyCode" -> {candidateId: 順位}（同順位可）
    prOrder: {},        // "blockId|partyCode" -> [candidateId]（名簿内の並び順）
    swapSource: null,   // 入れ替え元 candidateId
    moveSource: null,   // 移動元 candidateId
    result: null,
    cabinetLineup: engine.sortCabinetPosts(cloneLineup(engine.HISTORICAL_CABINET)), // 解散前の内閣布陣（建制順）
    pmVotes: {},        // 首班指名: groupId -> 投票先候補者名
    pmRunoffVotes: {},  // 首班指名決選投票: groupId -> 投票先候補者名
    formationCabinet: null // 開票後の組閣 [{post, member, source, reason}]（null=初期配置を自動提案）
  };

  // 支持率の初期値: NHK支持率。ない政党は史実比例得票率を基準値とする
  GROUPS.forEach(function (g) {
    var ref = data.support.reference[g.id];
    if (typeof ref !== "number") {
      ref = g.id === "shoha"
        ? (data.support.calibratedPrShare.anraku || 0)
        : g.id === "ind" ? (data.support.indSmdShare || 1.0)
        : data.support.calibratedPrShare[g.id] || 0.1;
    }
    state.supportRef[g.id] = ref;
    state.support[g.id] = ref;
  });

  function supportFactors() {
    var f = {};
    GROUPS.forEach(function (g) {
      var ref = state.supportRef[g.id];
      f[g.id] = ref > 0 ? state.support[g.id] / ref : 1;
    });
    return f;
  }

  // 連立相手 = 解散前内閣に閣僚を出している政党同士（配分の重み+15の判定用）。
  // デフォルトの高市内閣は自民単独閣僚のため、連立判定は自民のみになる。
  // （維新は閣外協力。首班指名のデフォルトはエンジン側で維新→高市早苗）
  // 無所属・諸派は思想座標を持たず配分の重みが一律30%のため含めない。
  function coalitionPairs() {
    var groups = [];
    (state.cabinetLineup || []).forEach(function (e) {
      if (!e || !e.name || !e.group) return;
      if (!engine.DEFAULT_IDEOLOGY_COORDS[e.group]) return;
      if (groups.indexOf(e.group) < 0) groups.push(e.group);
    });
    var pairs = [];
    for (var i = 0; i < groups.length; i++) {
      for (var j = i + 1; j < groups.length; j++) {
        pairs.push([groups[i], groups[j]]);
      }
    }
    return pairs;
  }

  // ---- 設定の保存・書き出し・読み込み ----
  var SETTINGS_KEY = "rep2026-settings-v2";
  function collectSettings() {
    return {
      // version 3: 大臣ポストは1ポスト1行で、同一人物の複数行は兼任。
      // version 2以前の結合ポスト表記は読み込み時に分割して移行する。
      // version 4: 首班指名で連立相手は連立の首相候補をデフォルトで指名する。
      // version 5: 閣僚の数値評価と内閣布陣の選挙への影響を廃止。
      //   旧設定に残る数値評価関連の項目は読み込み時に取り除く。
      // version 6: 固定票割合・思想座標・票の譲渡先/移転率を追加。
      //   旧設定（version 5以前）にはないため、読み込み時に初期値を補う。
      // version 7: 固定票割合の初期値を更新し、諸派の党派別・
      //   無所属の候補者別の固定票割合を追加。version 6以前の設定では、
      //   旧初期値のままの項目は新しい初期値へ移行し、変更済みの項目は保持する
      //   （engine.normalizeFixedVoteSettings）。
      // version 8: 思想座標にエネルギー軸を追加。旧設定では
      //   エネルギー軸に初期値を補う（engine.normalizeIdeologyCoords）。
      // version 9: 組閣の初期配置（再任引き継ぎ＋専門タグ自動提案）と
      //   配置の根拠（formationCabinet の source/reason）を追加。旧設定の
      //   組閣行は engine.normalizeFormationCabinet で補完する。
      // version 10: 票の移転を「譲る相手を1人選ぶ」方式から、残存候補
      //   全員へのイデオロギー別自動配分（配分先ごとの手動調整可）に変更し、
      //   voteTransfers を voteDistributions に置き換えた。旧設定の
      //   譲る相手指定は、その相手への一本化配分として移行する
      //   （engine.normalizeVoteDistributionSettings）。
      // version 11: 思想座標を4軸（経済・安全保障・価値観・エネルギー）
      //   に変更。旧設定の5要素配列は2番目の要素を除いて読み込む
      //   （engine.normalizeIdeologyCoords）。手動配分は変更しない。
      version: 11, support: state.support,
      fixedVoteShares: state.fixedVoteShares,
      shohaFixedVoteShares: state.shohaFixedVoteShares,
      independentFixedVoteShares: state.independentFixedVoteShares,
      ideologyCoords: state.ideologyCoords,
      voteDistributions: state.voteDistributions,
      withdrawn: state.withdrawn, placement: state.placement,
      partyOverrides: state.partyOverrides, extraCandidates: state.extraCandidates,
      prDisabled: state.prDisabled, prRanks: state.prRanks, prOrder: state.prOrder,
      cabinetLineup: state.cabinetLineup,
      pmVotes: state.pmVotes, pmRunoffVotes: state.pmRunoffVotes,
      // 組閣配置は氏名で保存する（画面内でのみ保持する候補者ID・
      // 参院IDは保存形式に含めない。旧設定との互換を保つ）
      formationCabinet: state.formationCabinet
        ? state.formationCabinet.map(function (row) {
            return { post: row.post, member: row.member,
                     source: row.source, reason: row.reason };
          })
        : null
    };
  }
  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(collectSettings())); } catch (e) {}
  }
  function applySettings(c) {
    if (!c || typeof c !== "object") throw new Error("設定形式が不正です");
    if (c.support) GROUPS.forEach(function (g) {
      if (typeof c.support[g.id] === "number") state.support[g.id] = c.support[g.id];
    });
    // 固定票割合（version 6で追加、version 7で初期値更新＋諸派の党派別・
    // 無所属の候補者別を追加）・思想座標・票の配分。
    // 旧設定（version 6以前）も読み込めるよう、初期値の補完・移行・
    // 不正値の処理は engine.normalizeFixedVoteSettings に任せる。
    var fixedSettings = engine.normalizeFixedVoteSettings(c);
    state.fixedVoteShares = fixedSettings.fixedVoteShares;
    state.shohaFixedVoteShares = fixedSettings.shohaFixedVoteShares;
    state.independentFixedVoteShares = fixedSettings.independentFixedVoteShares;
    // 旧設定の思想座標（5要素配列）は2番目の要素を除いて読み込む
    state.ideologyCoords = engine.normalizeIdeologyCoords(c.ideologyCoords, c.version);
    // 票の配分（version 10で自動配分＋手動調整に変更）。旧設定の
    // 譲る相手指定（voteTransfers）は、その相手への一本化配分として移行する。
    state.voteDistributions = engine.normalizeVoteDistributionSettings(c);
    state.withdrawn = c.withdrawn || {};
    state.placement = c.placement || {};
    state.partyOverrides = c.partyOverrides || {};
    state.extraCandidates = Array.isArray(c.extraCandidates) ? c.extraCandidates : [];
    state.prDisabled = c.prDisabled || {};
    // 旧形式設定には prRanks がない。その場合 prOrder の位置を順位として
    // 扱うエンジンの移行ロジックで従来の挙動を再現する。
    state.prRanks = c.prRanks || {};
    state.prOrder = c.prOrder || {};
    // 旧形式設定（version 2以前）は結合ポスト表記のため、読み込み時に
    // 1ポスト1行の兼任形式へ分割する。version 3以降はそのまま保持する
    // （兼任状態もそのまま往復する）。
    var expandPosts = !(typeof c.version === "number" && c.version >= 3);
    function maybeExpand(lineup) {
      var rows = expandPosts ? engine.expandCabinetPosts(lineup) : cloneLineup(lineup);
      // 旧設定に残る数値評価関連の項目を取り除く（残っていても壊れない）
      rows.forEach(function (row) { if (row) delete row.ability; });
      return rows;
    }
    // 旧形式（preCabinet: [{post, member:"氏名（衆・政党）"}]）からの移行
    if (Array.isArray(c.cabinetLineup) && c.cabinetLineup.length) {
      state.cabinetLineup = maybeExpand(c.cabinetLineup);
    } else if (Array.isArray(c.preCabinet) && c.preCabinet.length) {
      state.cabinetLineup = engine.expandCabinetPosts(c.preCabinet).map(function (row) {
        var name = String(row.member || "").replace(/（.*$/, "");
        return memberEntry(row.post, name) || { post: row.post, name: name, group: "ind" };
      }).filter(function (e) { return e.name; });
      if (!state.cabinetLineup.length) state.cabinetLineup = cloneLineup(engine.HISTORICAL_CABINET);
    } else {
      state.cabinetLineup = cloneLineup(engine.HISTORICAL_CABINET);
    }
    state.cabinetLineup = engine.sortCabinetPosts(state.cabinetLineup);
    state.pmVotes = c.pmVotes || {};
    state.pmRunoffVotes = c.pmRunoffVotes || {};
    // version 3以前は連立相手の投票先デフォルトが自党候補だったため、
    // 保存済みの連立相手の投票先を破棄して新デフォルト（連立の首相候補）を
    // 適用する。手動で選び直せばその選択が保存される。
    if (!(typeof c.version === "number" && c.version >= 4)) {
      Object.keys(engine.PM_COALITION_DEFAULTS || {}).forEach(function (gid) {
        delete state.pmVotes[gid];
      });
    }
    var formation = c.formationCabinet || c.cabinet || null;
    state.formationCabinet = Array.isArray(formation)
      ? engine.sortCabinetPosts(engine.normalizeFormationCabinet(maybeExpand(formation)))
      : null;
    // version 8以前で組閣が基本16ポストのまま全て空欄（旧デフォルト）なら、
    // 新しい初期配置（再任＋自動提案）を適用できるよう未初期化に戻す。
    // 手動で配置した行がある旧設定はそのまま保持する。
    if (state.formationCabinet &&
        !(typeof c.version === "number" && c.version >= 9) &&
        state.formationCabinet.length === engine.FORMATION_DEFAULT_POSTS.length &&
        state.formationCabinet.every(function (row, i) {
          return row.post === engine.FORMATION_DEFAULT_POSTS[i] && !row.member;
        })) {
      state.formationCabinet = null;
    }
    state.swapSource = null; state.moveSource = null; state.result = null;
    rebuildCandHome();
    renderSliders(); renderCandidates(); renderPrLists(); renderPreCabinet();
    saveSettings();
  }
  function bindSettings() {
    document.getElementById("export-settings").addEventListener("click", function () {
      var blob = new Blob([JSON.stringify(collectSettings(), null, 2)], { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "rep2026-settings.json";
      a.click();
      URL.revokeObjectURL(a.href);
      document.getElementById("settings-note").textContent = "設定を書き出しました";
    });
    document.getElementById("import-settings").addEventListener("change", function (e) {
      var file = e.target.files[0];
      if (!file) return;
      file.text().then(function (text) {
        applySettings(JSON.parse(text));
        document.getElementById("settings-note").textContent = "設定を読み込みました";
      }).catch(function (err) {
        document.getElementById("settings-note").textContent = "読み込み失敗: " + err.message;
      });
      e.target.value = "";
    });
    document.getElementById("reset-all").addEventListener("click", function () {
      try { localStorage.removeItem(SETTINGS_KEY); } catch (e) {}
      GROUPS.forEach(function (g) { state.support[g.id] = state.supportRef[g.id]; });
      applySettings({});
      document.getElementById("settings-note").textContent = "すべての設定をリセットしました";
    });
    // 自動保存: 主要操作の後に呼ぶ代わりに、変更を定期チェックする
    var last = "";
    setInterval(function () {
      var cur = JSON.stringify(collectSettings());
      if (cur !== last) { last = cur; saveSettings(); }
    }, 1500);
    // 前回設定の復元
    try {
      var saved = localStorage.getItem(SETTINGS_KEY) ||
        localStorage.getItem("rep2026-settings-v1"); // 旧形式からの移行
      if (saved) applySettings(JSON.parse(saved));
    } catch (e) {}
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function partyTag(party) {
    var g = groupById[engine.PARTY_TO_GROUP[party] || "shoha"];
    return '<span class="party-tag" style="background:' + g.color + ";color:" +
      (g.text || "#fff") + '">' + esc(g.name) + "</span>";
  }
  // 特性タグ（略歴から抽出。判定できない人には付けない）
  function traitTagHtml(tags) {
    if (!tags || !tags.length) return "";
    return tags.map(function (t) {
      return '<span class="trait-tag">' + esc(t) + "</span>";
    }).join(" ");
  }
  // 史実当選者のID集合（衆院議員の解散時点の当選回数を出すために使う）
  var historicalWinnersCache = null;
  function historicalWinnerIds() {
    if (historicalWinnersCache) return historicalWinnersCache;
    var result = engine.simulate(data, {});
    var ids = {};
    result.districtResults.forEach(function (dr) {
      if (dr.winner) ids[dr.winner.id] = true;
    });
    Object.keys(result.prWinners).forEach(function (id) { ids[id] = true; });
    historicalWinnersCache = ids;
    return ids;
  }
  // 議員レコードから年齢・当選回数・特性タグを取り出す。
  // 衆院（解散前）: 年齢は2026年総選挙時点、当選回数は解散までの回数。
  //   houseWinsSince1996 は全候補者で未収録（null）のため、2026年当選分を
  //   含む houseWins から史実当選者のみ1を引いて代用する。
  // 参院: 年齢は参院選時点の年齢から2026年時点へ換算した概算、
  //       当選回数は参院プロフィールの senateWins（直近の参院選当選分を含む）。
  // プロフィールのない引退・不出馬議員は age/wins が null、tags が空になる。
  function houseMemberInfo(m) {
    var prof = m.candidateId2026 ? data.profiles[m.candidateId2026] : null;
    var wins = null;
    if (prof && typeof prof.houseWinsSince1996 === "number") {
      wins = prof.houseWinsSince1996;
    } else if (prof && typeof prof.houseWins === "number") {
      wins = prof.houseWins -
        (historicalWinnerIds()[m.candidateId2026] ? 1 : 0);
    }
    return {
      profile: prof,
      age: prof && typeof prof.age === "number" ? prof.age : null,
      wins: wins,
      tags: engine.traitTags(prof),
      profileKnown: !!prof && (!!prof.career ||
        engine.traitTags(prof).indexOf("閣僚経験") >= 0)
    };
  }
  function senateMemberInfo(m) {
    var prof = data.senateProfiles && data.senateProfiles[m.id];
    return {
      profile: prof || null,
      age: prof && typeof prof.ageAtElection === "number"
        ? prof.ageAtElection + (2026 - prof.electionYear) : null,
      wins: prof && typeof prof.senateWins === "number" ? prof.senateWins : null,
      tags: engine.traitTags(prof),
      profileKnown: !!prof && (!!prof.career ||
        engine.traitTags(prof).indexOf("閣僚経験") >= 0)
    };
  }
  function candidateInfo(id) {
    var prof = data.profiles[id] || null;
    return {
      profile: prof,
      age: prof && typeof prof.age === "number" ? prof.age : null,
      wins: prof && typeof prof.houseWins === "number" ? prof.houseWins : null,
      tags: engine.traitTags(prof),
      profileKnown: !!prof && (!!prof.career ||
        engine.traitTags(prof).indexOf("閣僚経験") >= 0)
    };
  }
  // null（判定できない値）は並び替えで常に後ろへ置く
  function compareNullable(a, b, dir) {
    if (a === null || a === undefined) return (b === null || b === undefined) ? 0 : 1;
    if (b === null || b === undefined) return -1;
    return (a - b) * dir;
  }
  // 内閣の構成サマリー表示（事実の集計のみ。点数化しない）
  // lookupEntry: 布陣エントリ -> プール要素（age/house/tags/profileKnown）| null
  function cabinetSummaryHtml(lineup, lookupEntry) {
    var summary = engine.cabinetSummary(lineup, function (e) {
      var m = lookupEntry(e);
      if (!m) return null;
      return { age: m.age, house: m.house, tags: m.tags,
               profileKnown: m.profileKnown };
    }, SENATE_CANDIDATE_LINKS);
    if (!summary.people) {
      return '<div class="cabinet-summary"><h3>内閣の構成</h3>' +
        "<p>閣僚が選ばれていません。</p></div>";
    }
    var items = ["閣僚 " + summary.people + "人（" + summary.posts +
      "ポスト、兼任者は1人として集計）"];
    if (summary.houseMembers || summary.senateMembers) {
      items.push("衆議院議員 " + summary.houseMembers + "人・参議院議員 " +
        summary.senateMembers + "人");
    }
    if (summary.averageAge !== null) {
      items.push("平均年齢 " + summary.averageAge.toFixed(1) + "歳（年齢判明 " +
        summary.ageKnown + "人）");
    }
    if (summary.experienceJudged) {
      items.push("閣僚経験者 " + summary.ministerExperienced + "人・初入閣 " +
        summary.firstTimeCabinet + "人（略歴で判定できた " +
        summary.experienceJudged + "人中）");
      items.push("地方首長経験者 " + summary.localChiefExperienced +
        "人・党役員経験者 " + summary.partyExecutiveExperienced + "人");
    }
    return '<div class="cabinet-summary"><h3>内閣の構成</h3><p>' +
      items.join("／") + "</p>" +
      '<p class="meta">構成は事実の集計のみで点数化しません（判定方法はREADME）。</p></div>';
  }

  // ---- タブ（7項目）----
  // 内閣編成 → 候補者調整 → 比例名簿 → 支持率・政策 → 開票 → 首班指名 → 議員データ。
  // 旧画面名（開票結果=results／組閣=formation）は統合先へのエイリアスとして
  // 受け付け、ハッシュ（#counting/results、#pm/formation など）でも遷移できる。
  var currentScreen = "cabinet-pre";
  function setHash(hash) {
    try { history.replaceState(null, "", "#" + hash); } catch (e) {}
  }
  function showScreen(name, options) {
    options = options || {};
    var countingView = options.countingView || null;
    var pmStage = options.pmStage || null;
    if (name === "results") { name = "counting"; countingView = "results"; }
    if (name === "formation") { name = "pm"; pmStage = "formation"; }
    var btn = document.querySelector('#tabs button[data-screen="' + name + '"]');
    var section = document.getElementById("screen-" + name);
    if (!btn || !section) return false;
    var alreadyActive = currentScreen === name && section.classList.contains("active");
    document.querySelectorAll("#tabs button").forEach(function (b) { b.classList.remove("active"); });
    btn.classList.add("active");
    document.querySelectorAll(".screen").forEach(function (scr) { scr.classList.remove("active"); });
    section.classList.add("active");
    currentScreen = name;
    if (name === "counting") {
      if (countingView === "results") {
        setCountingView("results");
      } else if (countingView === "live" || !alreadyActive) {
        // 他画面から開票へ入るときは、現在の設定で速報を最初から組み立てる
        // （従来の開票速報タブと同じ）。画面内の速報／結果切替ではリセットしない。
        initCounting();
      }
      setHash(countingViewState === "results" ? "counting/results" : "counting");
    } else if (name === "pm") {
      renderPm();
      setHash(pmStage === "formation" ? "pm/formation" : "pm");
      if (pmStage === "formation") scrollToFormation();
    } else {
      setHash(name);
      if (name === "cabinet-pre") renderPreCabinet();
      if (name === "prlists") renderPrLists();
      if (name === "members") renderMembers();
      // 思想座標・連立（内閣布陣）の変更を自動配分の表示に反映する
      if (name === "candidates") renderCandidates();
      if (name === "support") renderSliders();
    }
    return true;
  }
  function showScreenFromHash() {
    var raw = String(location.hash || "").replace(/^#\/?/, "");
    if (!raw) return;
    var parts = raw.split("/");
    var name = parts[0], sub = parts[1] || null;
    if (name === "counting") {
      showScreen("counting", { countingView: sub === "results" ? "results" : "live" });
    } else if (name === "pm") {
      showScreen("pm", { pmStage: sub === "formation" ? "formation" : null });
    } else {
      showScreen(name);
    }
  }
  document.querySelectorAll("#tabs button").forEach(function (btn) {
    btn.addEventListener("click", function () { showScreen(btn.dataset.screen); });
  });
  window.addEventListener("hashchange", showScreenFromHash);

  // ---- 支持率・固定票割合・思想座標スライダー ----
  function updateTransferExample() {
    var el = document.getElementById("transfer-example");
    if (!el) return;
    var rate = engine.transferRate("chudo", "jcp", {
      ideologyCoords: state.ideologyCoords, coalitionPairs: []
    });
    el.textContent = "例: 中道→共産の重み約" + Math.round(rate) +
      "%（上乗せなし）。連立・推薦+15（上限85）、同政党90、無所属・諸派30。";
  }
  function renderSliders() {
    var wrap = document.getElementById("sliders");
    wrap.innerHTML = "";
    GROUPS.forEach(function (g) {
      var row = document.createElement("div");
      row.className = "slider-row";
      var ref = state.supportRef[g.id];
      var max = Math.max(40, ref * 3);
      row.innerHTML =
        '<span class="name">' + partyTag(g.id) + "</span>" +
        '<input type="range" min="0" max="' + max.toFixed(1) + '" step="0.1" value="' + state.support[g.id] + '">' +
        '<span class="val"></span>';
      var input = row.querySelector("input");
      var val = row.querySelector(".val");
      function show() {
        var v = parseFloat(input.value);
        state.support[g.id] = v;
        var factor = ref > 0 ? v / ref : 1;
        val.textContent = v.toFixed(1) + "%（基準 " + ref.toFixed(1) + "% / 変化率 ×" + factor.toFixed(2) + "）";
      }
      input.addEventListener("input", show);
      show();
      wrap.appendChild(row);
    });
    // 固定票割合（仮定値）。得票 = 基礎票 ×（固定票割合 + 浮動票割合 × 支持率変化率）
    // 諸派は党派別スライダー、無所属は比例用グループ値（小選挙区候補は
    // 候補者調整画面で候補者ごとに設定する）。
    var fixedWrap = document.getElementById("fixed-vote-sliders");
    if (fixedWrap) {
      fixedWrap.innerHTML = "";
      function fixedSliderRow(nameHtml, value, onInput, factorFor) {
        var row = document.createElement("div");
        row.className = "slider-row";
        row.innerHTML =
          '<span class="name">' + nameHtml + "</span>" +
          '<input type="range" min="0" max="100" step="1" value="' + value + '">' +
          '<span class="val"></span>';
        var input = row.querySelector("input");
        var val = row.querySelector(".val");
        function show() {
          var v = parseFloat(input.value);
          onInput(v);
          val.textContent = "固定票 " + v + "% / 浮動票 " + (100 - v) +
            "%（支持率2倍で得票×" + factorFor(2).toFixed(2) +
            "、半減で×" + factorFor(0.5).toFixed(2) + "）";
        }
        input.addEventListener("input", show);
        show();
        return row;
      }
      GROUPS.filter(function (g) { return g.id !== "shoha"; }).forEach(function (g) {
        fixedWrap.appendChild(fixedSliderRow(
          partyTag(g.id) + (g.id === "ind" ? '<span class="meta">比例用</span>' : ""),
          state.fixedVoteShares[g.id],
          function (v) { state.fixedVoteShares[g.id] = v; },
          function (rate) {
            return engine.effectiveSupportFactor(g.id, rate, state.fixedVoteShares);
          }));
      });
      // 諸派（党派別）。2026年データに現れる党派だけを表示する。
      var presentShoha = {};
      data.constituencies.forEach(function (d) {
        d.candidates.forEach(function (c) {
          if (engine.PARTY_TO_GROUP[c.party] === "shoha") presentShoha[c.party] = true;
        });
      });
      Object.keys(data.proportionalLists).forEach(function (blockId) {
        Object.keys(data.proportionalLists[blockId]).forEach(function (party) {
          if (engine.PARTY_TO_GROUP[party] === "shoha") presentShoha[party] = true;
        });
      });
      var shohaHead = document.createElement("p");
      shohaHead.className = "meta";
      shohaHead.textContent = "諸派は党派ごとに設定します。";
      fixedWrap.appendChild(shohaHead);
      engine.SHOHA_PARTIES.filter(function (p) {
        return presentShoha[p.id];
      }).forEach(function (p) {
        fixedWrap.appendChild(fixedSliderRow(
          partyTag("shoha") + " " + esc(p.name),
          state.shohaFixedVoteShares[p.id],
          function (v) { state.shohaFixedVoteShares[p.id] = v; },
          function (rate) {
            return engine.effectiveSupportFactor(p.id, rate,
              state.fixedVoteShares, state.shohaFixedVoteShares);
          }));
      });
    }
    // 思想座標（公約に基づく暫定評価）。無所属・諸派は座標なし。
    var ideologyWrap = document.getElementById("ideology-sliders");
    if (ideologyWrap) {
      ideologyWrap.innerHTML = "";
      GROUPS.filter(function (g) {
        return engine.DEFAULT_IDEOLOGY_COORDS[g.id];
      }).forEach(function (g) {
        var box = document.createElement("div");
        box.className = "ideology-party";
        var html = '<div class="ideology-party-name">' + partyTag(g.id) + "</div>";
        engine.IDEOLOGY_AXES.forEach(function (axis, i) {
          html += '<div class="ideology-row">' +
            '<span class="ideology-axis">' + esc(axis.name) + "</span>" +
            '<span class="ideology-pole">' + esc(axis.negative) + " -5</span>" +
            '<input type="range" min="-5" max="5" step="0.5" value="' +
            state.ideologyCoords[g.id][i] + '" data-axis="' + i + '">' +
            '<span class="ideology-pole">+5 ' + esc(axis.positive) + "</span>" +
            '<span class="val"></span></div>';
        });
        box.innerHTML = html;
        box.querySelectorAll("input[type=range]").forEach(function (input) {
          var val = input.parentNode.querySelector(".val");
          function show() {
            var v = parseFloat(input.value);
            state.ideologyCoords[g.id][Number(input.dataset.axis)] = v;
            val.textContent = (v > 0 ? "+" : "") + v;
            updateTransferExample();
          }
          input.addEventListener("input", show);
          show();
        });
        ideologyWrap.appendChild(box);
      });
    }
    updateTransferExample();
  }
  renderSliders();
  document.getElementById("reset-support").addEventListener("click", function () {
    GROUPS.forEach(function (g) { state.support[g.id] = state.supportRef[g.id]; });
    state.fixedVoteShares = defaultFixedVoteShares();
    state.shohaFixedVoteShares = defaultShohaFixedVoteShares();
    state.independentFixedVoteShares = {};
    state.ideologyCoords = defaultIdeologyCoords();
    renderSliders();
    renderCandidates();
    saveSettings();
  });

  // ---- 候補者調整 ----
  var candHome = {};   // id -> {candidate, district}
  var districtById = {};
  data.constituencies.forEach(function (d) { districtById[d.districtId] = d; });
  function rebuildCandHome() {
    candHome = {};
    data.constituencies.forEach(function (d) {
      d.candidates.forEach(function (c) { candHome[c.id] = { candidate: c, district: d }; });
    });
    state.extraCandidates.forEach(function (c) {
      var d = districtById[c.districtId];
      if (!d) return;
      candHome[c.id] = {
        candidate: { id: c.id, name: c.name, party: c.party, status: c.status || "新",
                     baseSupport: 0, dual: !!c.dual, isExtra: true, prOnly: !!c.prOnly },
        district: d
      };
    });
  }
  rebuildCandHome();
  function effParty(c) { return state.partyOverrides[c.id] || c.party; }
  var prefs = [];
  data.constituencies.forEach(function (d) {
    if (prefs.indexOf(d.prefecture) < 0) prefs.push(d.prefecture);
  });
  var prefFilter = document.getElementById("pref-filter");
  prefs.forEach(function (p) {
    var o = document.createElement("option");
    o.value = p; o.textContent = p;
    prefFilter.appendChild(o);
  });

  var candPartyFilter = document.getElementById("cand-party-filter");
  GROUPS.forEach(function (g) {
    var o = document.createElement("option");
    o.value = g.id; o.textContent = g.name;
    candPartyFilter.appendChild(o);
  });
  candPartyFilter.addEventListener("change", renderCandidates);
  (function initNewCandidateForm() {
    var partySel = document.getElementById("new-cand-party");
    PARTY_CODES.forEach(function (pc) {
      var o = document.createElement("option");
      o.value = pc[0]; o.textContent = pc[1];
      partySel.appendChild(o);
    });
    var distSel = document.getElementById("new-cand-district");
    data.constituencies.forEach(function (d) {
      var o = document.createElement("option");
      o.value = d.districtId; o.textContent = d.districtName;
      distSel.appendChild(o);
    });
    document.getElementById("add-candidate").addEventListener("click", function () {
      var name = document.getElementById("new-cand-name").value.trim();
      if (!name) { alert("候補者名を入力してください"); return; }
      var districtId = distSel.value;
      var id = "extra-" + Date.now().toString(36) + "-" +
        Math.floor(Math.random() * 1e6).toString(36);
      state.extraCandidates.push({
        id: id, name: name, party: partySel.value,
        status: document.getElementById("new-cand-status").value,
        districtId: districtId,
        dual: document.getElementById("new-cand-dual").checked,
        prOnly: document.getElementById("new-cand-pronly").checked,
        prBlock: districtById[districtId].proportionalBlock,
        prRank: parseInt(document.getElementById("new-cand-rank").value, 10) || 1
      });
      document.getElementById("new-cand-name").value = "";
      rebuildCandHome();
      renderCandidates(); renderPrLists(); saveSettings();
    });
  })();

  function currentDistrictOf(id) {
    return state.placement[id] || candHome[id].district.districtId;
  }

  // 不出馬候補の票の配分UI。同じ選挙区の残りの候補者全員へ、思想座標の
  // 近さに応じた配分率で自動配分し、内訳（配分先ごとの%と棄権分）を表示する。
  // 自動配分は合計80%までで、残りは棄権・白票。配分先ごとにスライダーで
  // 手動調整でき（合計100%まで。他候補を0%にすると一本化できる）、
  // 手動配分は思想座標を変更しても上書きされない。
  // 「自動配分に戻す」で上限80%の自動配分に戻る。
  function fmtPct(v) {
    return (Math.round(v * 10) / 10).toString();
  }
  function distributionOf(c, districtCands) {
    var remaining = districtCands.filter(function (x) {
      return x.id !== c.id && !state.withdrawn[x.id] && !x.prOnly;
    }).slice().sort(function (a, b) { return b.baseSupport - a.baseSupport; });
    var distribution = engine.effectiveVoteDistribution(
      { id: c.id, party: effParty(c) },
      remaining.map(function (x) { return { id: x.id, party: effParty(x) }; }),
      state.voteDistributions[c.id], data.profiles,
      { ideologyCoords: state.ideologyCoords, coalitionPairs: coalitionPairs() });
    return { remaining: remaining, distribution: distribution };
  }
  function districtCandsOf(id) {
    var districtId = currentDistrictOf(id);
    return Object.keys(candHome).filter(function (otherId) {
      return currentDistrictOf(otherId) === districtId;
    }).map(function (otherId) { return candHome[otherId].candidate; });
  }
  function distributionSummaryText(distribution) {
    return "配分合計 約" + fmtPct(distribution.totalShare) +
      "% / 棄権・白票 約" + fmtPct(distribution.abstentionShare) + "%";
  }
  function distributionRowHtml(c, districtCands) {
    var result = distributionOf(c, districtCands);
    var remaining = result.remaining;
    var distribution = result.distribution;
    var html = '<div class="distribution-box"><div class="distribution-head">' +
      '<span class="distribution-label">票の配分</span>' +
      '<span class="meta">' + (distribution.manual
        ? "手動設定（思想座標を変更しても変わりません）"
        : "自動配分（思想座標の近さ・合計80%まで）") + "</span>" +
      (distribution.manual
        ? '<button data-distribution-auto="' + c.id + '">自動配分に戻す</button>'
        : "") +
      '<span class="val" data-distribution-summary="' + c.id + '">' +
      distributionSummaryText(distribution) + "</span></div>";
    if (!remaining.length) {
      return html + '<div class="meta">配分先がいないため、全て棄権・白票になります。</div></div>';
    }
    var byId = {};
    remaining.forEach(function (x) { byId[x.id] = x; });
    distribution.allocations.forEach(function (a) {
      var toCand = byId[a.toCandidateId];
      var reason = a.reason === "same-party" ? "同政党内"
        : a.reason === "no-coords" ? "無所属・諸派のため一律30%"
        : a.coalition && a.recommended ? "連立・推薦+15"
        : a.coalition ? "連立相手+15"
        : a.recommended ? "推薦関係+15" : "";
      var note = distribution.manual
        ? "自動配分は約" + fmtPct(a.autoShare) + "%"
        : distribution.normalized
          ? "重み約" + fmtPct(a.weight) + "%を比例縮小"
          : "重み約" + fmtPct(a.weight) + "%";
      if (reason) note += "・" + reason;
      html += '<div class="distribution-row">' +
        '<span class="distribution-name">' + partyTag(effParty(toCand)) + " " +
        esc(toCand.name) + "</span>" +
        '<input type="range" min="0" max="100" step="1" value="' +
        Math.round(a.share) + '" data-distribution-from="' + c.id +
        '" data-distribution-to="' + a.toCandidateId + '">' +
        '<span class="val" data-distribution-val="' + c.id + "|" +
        a.toCandidateId + '">約' + fmtPct(a.share) + "%（" + note + "）</span></div>";
    });
    var unavailableNote = distribution.unavailableShare > 0
      ? "（うち配分先が同選挙区で出馬していない分 約" +
        fmtPct(distribution.unavailableShare) + "%は棄権扱い）"
      : "";
    html += '<div class="distribution-row">' +
      '<span class="distribution-name">棄権・白票</span>' +
      '<span class="val" data-distribution-abstention="' + c.id + '">約' +
      fmtPct(distribution.abstentionShare) + "%</span>" +
      (unavailableNote ? '<span class="meta">' + unavailableNote + "</span>" : "") +
      "</div>" +
      '<div class="meta">自動配分は合計80%まで、残りは棄権・白票です。' +
      "配分先ごとに調整でき、手動では合計100%まで配分できます。" +
      "他候補を0%にすると一本化できます。" +
      "配分先が不出馬になると、自動配分は残存候補で再計算し、" +
      "手動配分はその分が棄権になります。</div></div>";
    return html;
  }

  // 無所属の小選挙区候補の固定票割合スライダー（候補者別・仮定値）。
  // 初期値は新・前・元で分ける（史実候補の前=現職70、新規擁立の前=前職60、
  // 元=元職55、新=新人40）。比例の無所属は支持率・政策画面のグループ値を使う。
  function independentFixedVoteRowHtml(c) {
    var candidate = { id: c.id, party: "ind", status: c.status, isExtra: !!c.isExtra };
    var dflt = engine.independentFixedVoteShareDefault(candidate);
    var overridden = typeof state.independentFixedVoteShares[c.id] === "number";
    var value = engine.candidateFixedVoteShare(candidate, state);
    var statusLabel = c.status === "前" ? (c.isExtra ? "前・前職" : "前・現職")
      : c.status === "元" ? "元・元職"
      : c.status === "新" ? "新・新人" : (c.status || "区分不明");
    return '<div class="transfer-row"><span class="transfer-label">固定票割合（無所属・候補者別）</span>' +
      '<input type="range" min="0" max="100" step="1" value="' + value +
      '" data-ind-fixed="' + c.id + '">' +
      '<span class="val" data-ind-fixed-val="' + c.id + '">固定票 ' + value +
      "% / 浮動票 " + (100 - value) + "%（" +
      (overridden ? "手動設定／初期値は" + dflt + "%（" + statusLabel + "）"
                  : "初期値・" + statusLabel) + "）</span>" +
      (overridden
        ? '<button data-ind-fixed-auto="' + c.id + '">初期値に戻す</button>' : "") +
      '<span class="meta">無所属の支持率2倍で得票×' +
      engine.candidateEffectiveSupportFactor(candidate, 2, state).toFixed(2) +
      "、半減で×" +
      engine.candidateEffectiveSupportFactor(candidate, 0.5, state).toFixed(2) +
      "。比例の無所属は支持率・政策画面のグループ値を使います</span></div>";
  }

  function renderCandidates() {
    var q = document.getElementById("district-search").value.trim();
    var pref = prefFilter.value;
    var partyFilter = candPartyFilter.value;
    var wrap = document.getElementById("district-list");
    wrap.innerHTML = "";
    // 配置後の選挙区 -> 候補者
    var byDistrict = {};
    Object.keys(candHome).forEach(function (id) {
      var did = currentDistrictOf(id);
      (byDistrict[did] = byDistrict[did] || []).push(candHome[id].candidate);
    });
    var shown = 0;
    data.constituencies.forEach(function (d) {
      if (pref && d.prefecture !== pref) return;
      var cands = (byDistrict[d.districtId] || []).slice().sort(function (a, b) {
        return b.baseSupport - a.baseSupport;
      });
      if (partyFilter) cands = cands.filter(function (c) {
        return (engine.PARTY_TO_GROUP[effParty(c)] || "shoha") === partyFilter;
      });
      if ((q || partyFilter) && !cands.length) return;
      if (q && d.districtName.indexOf(q) < 0 &&
          !cands.some(function (c) { return c.name.indexOf(q) >= 0; })) return;
      shown++;
      var div = document.createElement("div");
      div.className = "district";
      var html = "<h4>" + esc(d.districtName) +
        (state.moveSource && currentDistrictOf(state.moveSource) !== d.districtId
          ? ' <button data-move-here="' + d.districtId + '">移動中の候補者をここへ移す</button>' : "") +
        "</h4>";
      cands.forEach(function (c) {
        var p = data.profiles[c.id] || {};
        var withdrawn = !!state.withdrawn[c.id];
        var moved = currentDistrictOf(c.id) !== candHome[c.id].district.districtId;
        var partyOptions = PARTY_CODES.map(function (pc) {
          return '<option value="' + pc[0] + '"' +
            (effParty(c) === pc[0] ? " selected" : "") + ">" + pc[1] + "</option>";
        }).join("");
        html += '<div class="cand-row' + (withdrawn ? " withdrawn" : "") + '">' +
          '<label class="switch" title="出馬／不出馬の切り替え">' +
          '<input type="checkbox" data-run-toggle="' + c.id + '"' + (withdrawn ? "" : " checked") + ">" +
          '<span class="switch-label">' + (withdrawn ? "不出馬" : "出馬") + "</span></label>" +
          partyTag(effParty(c)) +
          '<button class="cand-name" data-profile="' + c.id + '">' + esc(c.name) + "</button>" +
          '<span class="meta">' + esc(c.status || "") +
          (typeof p.houseWins === "number" ? "・当選" + p.houseWins + "回" : "") +
          (c.dual ? "・比例重複" : "") + (c.prOnly ? "・比例単独" : "") +
          (c.isExtra ? "・新規擁立" : "・史実得票率" + c.baseSupport.toFixed(1) + "%") +
          (moved ? "・" + esc(candHome[c.id].district.districtName) + "から移動" : "") +
          "</span>" +
          '<span class="ops">' +
          '<select data-party-change="' + c.id + '" title="所属政党の変更">' + partyOptions + "</select>" +
          '<button data-withdraw="' + c.id + '">' + (withdrawn ? "復帰" : "撤退") + "</button>" +
          '<button data-move="' + c.id + '">' +
          (state.moveSource === c.id ? "移動取消" : "移動") + "</button>" +
          '<button data-swap="' + c.id + '">' +
          (state.swapSource === c.id ? "入れ替え取消" : state.swapSource ? "ここへ入れ替え" : "入れ替え") +
          "</button>" +
          (c.isExtra ? '<button data-delete-extra="' + c.id + '">擁立取消</button>' : "") +
          "</span></div>" +
          (effParty(c) === "ind" && !c.prOnly
            ? independentFixedVoteRowHtml(c) : "") +
          (withdrawn && !c.prOnly
            ? distributionRowHtml(c, byDistrict[d.districtId] || []) : "");
      });
      div.innerHTML = html;
      wrap.appendChild(div);
    });
    var nWithdrawn = Object.keys(state.withdrawn).filter(function (k) { return state.withdrawn[k]; }).length;
    var nMoved = Object.keys(state.placement).length;
    var nManual = Object.keys(state.voteDistributions).filter(function (k) {
      return state.withdrawn[k];
    }).length;
    document.getElementById("adjust-note").textContent =
      "表示 " + shown + "選挙区 / 不出馬 " + nWithdrawn + "人（うち票の手動配分 " +
      nManual + "人）/ 移動済み " + nMoved +
      "人 / 新規擁立 " + state.extraCandidates.length + "人（全政党分を編集可能）";
    var banner = document.getElementById("swap-banner");
    if (state.moveSource && candHome[state.moveSource]) {
      var mv = candHome[state.moveSource].candidate;
      banner.classList.remove("hidden");
      banner.textContent = "移動中: " + mv.name + "（" +
        districtById[currentDistrictOf(mv.id)].districtName +
        "）。移動先の選挙区見出しの「移動中の候補者をここへ移す」を押してください。";
    } else if (state.swapSource) {
      var src = candHome[state.swapSource].candidate;
      banner.classList.remove("hidden");
      banner.textContent = "入れ替え元: " + src.name + "（" +
        districtById[currentDistrictOf(src.id)].districtName +
        "）。入れ替え先の候補者の「ここへ入れ替え」を押してください。";
    } else {
      banner.classList.add("hidden");
    }
    bindCandidateButtons(wrap);
  }

  function bindCandidateButtons(wrap) {
    wrap.querySelectorAll("[data-ind-fixed]").forEach(function (input) {
      input.addEventListener("input", function () {
        var id = input.dataset.indFixed;
        state.independentFixedVoteShares[id] = parseFloat(input.value);
        var val = wrap.querySelector('[data-ind-fixed-val="' + id + '"]');
        if (val) {
          val.textContent = "固定票 " + input.value + "% / 浮動票 " +
            (100 - parseFloat(input.value)) + "%（手動設定）";
        }
      });
      input.addEventListener("change", function () {
        renderCandidates(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-ind-fixed-auto]").forEach(function (b) {
      b.addEventListener("click", function () {
        delete state.independentFixedVoteShares[b.dataset.indFixedAuto];
        renderCandidates(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-distribution-from]").forEach(function (input) {
      input.addEventListener("input", function () {
        var fromId = input.dataset.distributionFrom;
        var toId = input.dataset.distributionTo;
        var fromCand = candHome[fromId] && candHome[fromId].candidate;
        if (!fromCand) return;
        // 現在の実効配分を土台に手動配分として固定し、この配分先だけ変える。
        // 合計が100%を超える設定はできないよう、このスライダーを制限する。
        var current = distributionOf(fromCand, districtCandsOf(fromId)).distribution;
        var shares = {};
        current.allocations.forEach(function (a) {
          shares[a.toCandidateId] = Math.round(a.share * 100) / 100;
        });
        var existing = state.voteDistributions[fromId];
        if (existing && existing.shares) {
          Object.keys(existing.shares).forEach(function (otherId) {
            if (!(otherId in shares)) shares[otherId] = existing.shares[otherId];
          });
        }
        var othersTotal = Object.keys(shares).reduce(function (sum, otherId) {
          return sum + (otherId !== toId && typeof shares[otherId] === "number"
            ? shares[otherId] : 0);
        }, 0);
        var maxAllowed = Math.max(0, Math.floor(100 - othersTotal));
        var value = Math.min(parseFloat(input.value) || 0, maxAllowed);
        var capped = value < parseFloat(input.value);
        if (capped) input.value = value;
        shares[toId] = value;
        state.voteDistributions[fromId] = { manual: true, shares: shares };
        var val = wrap.querySelector(
          '[data-distribution-val="' + fromId + "|" + toId + '"]');
        if (val) val.textContent = value + "%（手動設定）";
        var updated = distributionOf(fromCand, districtCandsOf(fromId)).distribution;
        var summary = wrap.querySelector(
          '[data-distribution-summary="' + fromId + '"]');
        if (summary) {
          summary.textContent = distributionSummaryText(updated) +
            (capped ? "（合計100%まで）" : "");
        }
        var abstention = wrap.querySelector(
          '[data-distribution-abstention="' + fromId + '"]');
        if (abstention) {
          abstention.textContent = "約" + fmtPct(updated.abstentionShare) + "%";
        }
      });
      input.addEventListener("change", function () {
        renderCandidates(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-distribution-auto]").forEach(function (b) {
      b.addEventListener("click", function () {
        delete state.voteDistributions[b.dataset.distributionAuto];
        renderCandidates(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-run-toggle]").forEach(function (b) {
      b.addEventListener("change", function () {
        if (b.checked) delete state.withdrawn[b.dataset.runToggle];
        else state.withdrawn[b.dataset.runToggle] = true;
        renderCandidates(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-party-change]").forEach(function (sel) {
      sel.addEventListener("change", function () {
        var id = sel.dataset.partyChange;
        var orig = candHome[id] ? candHome[id].candidate.party : null;
        if (sel.value === orig) delete state.partyOverrides[id];
        else state.partyOverrides[id] = sel.value;
        renderCandidates(); renderPrLists(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-move]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.moveSource = state.moveSource === b.dataset.move ? null : b.dataset.move;
        state.swapSource = null;
        renderCandidates();
      });
    });
    wrap.querySelectorAll("[data-move-here]").forEach(function (b) {
      b.addEventListener("click", function () {
        if (!state.moveSource) return;
        var id = state.moveSource;
        state.placement[id] = b.dataset.moveHere;
        if (state.placement[id] === candHome[id].district.districtId) delete state.placement[id];
        state.moveSource = null;
        renderCandidates(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-delete-extra]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.dataset.deleteExtra;
        state.extraCandidates = state.extraCandidates.filter(function (c) { return c.id !== id; });
        delete state.withdrawn[id]; delete state.placement[id];
        delete state.partyOverrides[id]; delete state.prDisabled[id];
        delete state.voteDistributions[id];
        delete state.independentFixedVoteShares[id];
        Object.keys(state.voteDistributions).forEach(function (fromId) {
          var setting = state.voteDistributions[fromId];
          if (setting && setting.shares) delete setting.shares[id];
        });
        rebuildCandHome();
        renderCandidates(); renderPrLists(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-profile]").forEach(function (b) {
      b.addEventListener("click", function () { showProfile(b.dataset.profile); });
    });
    wrap.querySelectorAll("[data-withdraw]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.dataset.withdraw;
        if (state.withdrawn[id]) delete state.withdrawn[id];
        else state.withdrawn[id] = true;
        renderCandidates();
      });
    });
    wrap.querySelectorAll("[data-swap]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.dataset.swap;
        if (!state.swapSource) {
          state.swapSource = id;
        } else if (state.swapSource === id) {
          state.swapSource = null;
        } else {
          var a = state.swapSource, bId = id;
          var da = currentDistrictOf(a), db = currentDistrictOf(bId);
          state.placement[a] = db;
          state.placement[bId] = da;
          if (state.placement[a] === candHome[a].district.districtId) delete state.placement[a];
          if (state.placement[bId] === candHome[bId].district.districtId) delete state.placement[bId];
          state.swapSource = null;
        }
        renderCandidates();
      });
    });
  }
  document.getElementById("district-search").addEventListener("input", renderCandidates);
  prefFilter.addEventListener("change", renderCandidates);
  document.getElementById("reset-candidates").addEventListener("click", function () {
    state.withdrawn = {}; state.placement = {}; state.partyOverrides = {};
    state.voteDistributions = {};
    state.independentFixedVoteShares = {};
    state.extraCandidates = []; state.swapSource = null; state.moveSource = null;
    rebuildCandHome();
    renderCandidates(); renderPrLists(); saveSettings();
  });
  renderCandidates();

  // ---- プロフィール ----
  // 政策スタンス: データに収録がある場合のみ、質問と回答の対応が分かる形で
  // そのまま出す。無回答は「無回答」と明示し、推測で埋めない。
  // 政策スタンス未収録の場合は、その旨を表示する。
  function policyHtml(p, unrecordedNote) {
    if (p && Array.isArray(p.policy) && p.policy.length) {
      return "<dt>政策スタンス（朝日・東大調査）</dt><dd>" +
        p.policy.map(function (a, i) {
          if (a && typeof a === "object") {
            return esc(a.question || ("質問" + (i + 1))) + ": " +
              esc(a.answer || "無回答");
          }
          return "質問" + (i + 1) + ": " + esc(a || "無回答");
        }).join("<br>") + "</dd>";
    }
    return "<dt>政策スタンス（朝日・東大調査）</dt><dd>" +
      esc(unrecordedNote) + "</dd>";
  }
  function showProfile(id) {
    var p = data.profiles[id];
    if (!p && candHome[id]) {
      var c = candHome[id].candidate;
      p = { name: c.name, partyName: (PARTY_CODES.filter(function (pc) {
              return pc[0] === effParty(c); })[0] || [])[1] || effParty(c),
            districtName: districtById[currentDistrictOf(id)].districtName,
            dual: c.dual, status: c.status, career: "新規擁立候補" };
    }
    if (!p) return;
    var tags = engine.traitTags(p);
    var html = "<h3>" + esc(p.name) + (p.reading ? "（" + esc(p.reading) + "）" : "") + "</h3><dl>";
    html += "<dt>政党</dt><dd>" + esc(p.partyName || "") + "</dd>";
    if (p.districtName) html += "<dt>選挙区</dt><dd>" + esc(p.districtName) + (p.dual ? "（比例重複）" : "") + "</dd>";
    html += "<dt>特性</dt><dd>" + (tags.length ? traitTagHtml(tags) : "—") + "</dd>";
    html += "<dt>新・前・元 / 当選回数</dt><dd>" + esc(p.status || "—") + " / " +
      (typeof p.houseWins === "number" ? p.houseWins + "回（2026年当選分を含む表示）" : "—") + "</dd>";
    if (p.age) html += "<dt>年齢</dt><dd>" + p.age + "歳</dd>";
    html += "<dt>略歴</dt><dd>" + esc(p.career || "—") + "</dd>";
    html += "<dt>学歴</dt><dd>" + esc(p.education || "—") + "</dd>";
    if (p.localExperience && p.localExperience.length)
      html += "<dt>地方経験</dt><dd>" + esc(p.localExperience.join("・")) + "</dd>";
    html += "<dt>推薦・支持</dt><dd>" + esc(p.recommendation || "—") + "</dd>";
    html += policyHtml(p, "この候補者の政策スタンスは未収録です。");
    html += "</dl>";
    document.getElementById("profile-body").innerHTML = html;
    document.getElementById("profile-modal").classList.remove("hidden");
  }
  function showSenateProfile(id) {
    var m = data.senateMembers.filter(function (x) { return x.id === id; })[0];
    var p = data.senateProfiles && data.senateProfiles[id];
    if (!m) return;
    var tags = engine.traitTags(p);
    var html = "<h3>" + esc(m.name) +
      (p && p.reading ? "（" + esc(p.reading) + "）" : "") + "（参議院議員）</h3><dl>";
    html += "<dt>政党 / 会派</dt><dd>" + esc(m.party || "") +
      (m.group ? " / " + esc(m.group) : "") + "</dd>";
    html += "<dt>選挙区・区分</dt><dd>" + esc(m.constituency || "") +
      "（" + m.termEndYear + "年改選）</dd>";
    html += "<dt>特性</dt><dd>" + (tags.length ? traitTagHtml(tags) : "—") + "</dd>";
    if (p) {
      html += "<dt>新・現・元 / 参院当選回数</dt><dd>" +
        esc(p.statusAtElection || "—") + " / " +
        (typeof p.senateWins === "number"
          ? p.senateWins + "回（" + p.electionYear + "年当選分を含む表示）" : "—") + "</dd>";
      if (p.ageAtElection) html += "<dt>年齢</dt><dd>" + p.ageAtElection +
        "歳（" + p.electionYear + "年参院選時点）</dd>";
      html += "<dt>略歴</dt><dd>" + esc(p.career || "—") +
        "（" + p.electionYear + "年参院選時点）</dd>";
      html += "<dt>学歴</dt><dd>" + esc(p.education || "—") + "</dd>";
      if (p.birthplace) html += "<dt>出身地</dt><dd>" + esc(p.birthplace) + "</dd>";
      if (p.localExperience && p.localExperience.length)
        html += "<dt>地方経験</dt><dd>" + esc(p.localExperience.join("・")) + "</dd>";
      html += "<dt>推薦・支持</dt><dd>" + esc(p.recommendation || "—") + "</dd>";
      html += policyHtml(p, "参議院議員の政策スタンスは未収録です。");
      if (p.source) html += "<dt>出典</dt><dd>" + esc(p.source) + "</dd>";
      if (p.note) html += "<dt>注記</dt><dd>" + esc(p.note) + "</dd>";
    } else {
      html += policyHtml(null, "参議院議員の政策スタンスは未収録です。");
    }
    html += "</dl>";
    document.getElementById("profile-body").innerHTML = html;
    document.getElementById("profile-modal").classList.remove("hidden");
  }
  document.getElementById("profile-close").addEventListener("click", function () {
    document.getElementById("profile-modal").classList.add("hidden");
  });
  document.getElementById("profile-modal").addEventListener("click", function (e) {
    if (e.target === this) this.classList.add("hidden");
  });

  // ---- 開票結果 ----
  function runSimulation() {
    state.result = engine.simulate(data, {
      supportFactors: supportFactors(),
      fixedVoteShares: state.fixedVoteShares,
      shohaFixedVoteShares: state.shohaFixedVoteShares,
      independentFixedVoteShares: state.independentFixedVoteShares,
      ideologyCoords: state.ideologyCoords,
      voteDistributions: state.voteDistributions,
      coalitionPairs: coalitionPairs(),
      withdrawn: state.withdrawn,
      placement: state.placement,
      partyOverrides: state.partyOverrides,
      extraCandidates: state.extraCandidates,
      prDisabled: state.prDisabled,
      prRanks: state.prRanks,
      prOrder: state.prOrder
      // 内閣布陣は選挙結果に影響しない（布陣への評価は支持率で表現する）
    });
    return state.result;
  }
  function renderResults() {
    var r = runSimulation();
    var maxTotal = Math.max.apply(null, GROUPS.map(function (g) { return r.tally[g.id].total; }).concat([1]));
    var html = "<table><tr><th>政党</th><th class='num'>小選挙区</th><th class='num'>比例</th><th class='num'>合計</th><th></th></tr>";
    GROUPS.slice().sort(function (a, b) { return r.tally[b.id].total - r.tally[a.id].total; })
      .forEach(function (g) {
        var t = r.tally[g.id];
        html += "<tr><td>" + partyTag(g.id) + "</td><td class='num'>" + t.smd +
          "</td><td class='num'>" + t.pr + "</td><td class='num'><strong>" + t.total + "</strong></td>" +
          "<td style='width:40%'><div class='seat-bar' style='background:" + g.color +
          ";width:" + (t.total / maxTotal * 100) + "%'></div></td></tr>";
      });
    html += "</table><p>過半数 233議席 / 3分の2 310議席</p>";
    document.getElementById("seat-board").innerHTML = html;

    var bh = "<table><tr><th>ブロック</th><th class='num'>定数</th><th>政党別議席（得票率）</th></tr>";
    r.blockResults.forEach(function (br) {
      var parts = Object.keys(br.partyResults)
        .filter(function (p) { return br.partyResults[p].seats > 0; })
        .sort(function (a, b) { return br.partyResults[b].seats - br.partyResults[a].seats; })
        .map(function (p) {
          var pr = br.partyResults[p];
          var names = pr.winners.map(function (e) {
            return '<button class="cand-name" data-profile="' + e.candidateId + '">' + esc(e.name) + "</button>";
          }).join("、");
          return partyTag(p) + " " + pr.seats + "議席（" + pr.votesShare.toFixed(1) + "%）: " + names;
        }).join("<br>");
      bh += "<tr><td>" + esc(br.block.name) + "</td><td class='num'>" + br.block.seats +
        "</td><td>" + parts + "</td></tr>";
    });
    bh += "</table>";
    var blockWrap = document.getElementById("block-results");
    blockWrap.innerHTML = bh;
    bindCandidateButtons(blockWrap);

    renderDistrictResults();
  }
  function renderDistrictResults() {
    if (!state.result) return;
    var q = document.getElementById("result-search").value.trim();
    var html = "<table><tr><th>選挙区</th><th>当選者</th><th>政党</th><th class='num'>予測得票率</th><th>次点</th><th class='num'>惜敗率</th></tr>";
    state.result.districtResults.forEach(function (dr) {
      var w = dr.winner;
      if (!w) return;
      if (q && dr.district.districtName.indexOf(q) < 0 && w.name.indexOf(q) < 0) return;
      var second = dr.rows[1];
      html += "<tr><td>" + esc(dr.district.districtName) + "</td>" +
        '<td><button class="cand-name" data-profile="' + w.id + '">' + esc(w.name) + "</button></td>" +
        "<td>" + partyTag(w.party) + "</td>" +
        "<td class='num'>" + dr.rows[0].share.toFixed(1) + "%</td>" +
        "<td>" + (second ? esc(second.candidate.name) : "—") + "</td>" +
        "<td class='num'>" + (second ? (second.share / dr.rows[0].share * 100).toFixed(1) + "%" : "—") + "</td></tr>";
    });
    html += "</table>";
    var wrap = document.getElementById("district-results");
    wrap.innerHTML = html;
    bindCandidateButtons(wrap);
  }
  document.getElementById("run-election").addEventListener("click", renderResults);
  document.getElementById("result-search").addEventListener("input", renderDistrictResults);


  // ---- 比例名簿編集（全ブロック・全政党） ----
  var prBlockFilter = document.getElementById("pr-block-filter");
  var prPartyFilter = document.getElementById("pr-party-filter");
  data.blocks.forEach(function (b) {
    var o = document.createElement("option");
    o.value = b.id; o.textContent = b.name + "ブロック（定数" + b.seats + "）";
    prBlockFilter.appendChild(o);
  });
  (function () {
    var all = document.createElement("option");
    all.value = ""; all.textContent = "全政党";
    prPartyFilter.appendChild(all);
    PARTY_CODES.forEach(function (pc) {
      var o = document.createElement("option");
      o.value = pc[0]; o.textContent = pc[1];
      prPartyFilter.appendChild(o);
    });
    // 諸派の内訳政党も選べるようにする
    [["anraku", "安楽死制度を考える会"]].forEach(function (pc) {
      var o = document.createElement("option");
      o.value = pc[0]; o.textContent = pc[1] + "（諸派）";
      prPartyFilter.appendChild(o);
    });
  })();

  // 直近のシミュレーションでの惜敗率（同順位内の表示順・表示値に使う）
  var prSeki = {};
  // 現在の名簿（史実名簿＋新規擁立）。各候補に実効順位 effRank を持たせ、
  // 順位昇順 → 同順位内は惜敗率降順 → 名簿内の並び順で並べる。
  // 実効順位はエンジンと同じ規則（prRanks 指定 > 史実順位、旧形式の
  // prOrder のみの場合は並び順の位置）。
  function currentPrList(blockId, party) {
    var raw = ((data.proportionalLists[blockId] || {})[party] || []).slice();
    state.extraCandidates.forEach(function (c) {
      if (!c.dual && !c.prOnly) return;
      var b = c.prBlock || (districtById[c.districtId] || {}).proportionalBlock;
      if (b !== blockId) return;
      if ((state.partyOverrides[c.id] || c.party) !== party) return;
      raw.push({ name: c.name, rank: c.prRank || 999, candidateId: c.id,
                 dual: !!c.dual, status: c.status || "新", isExtra: true });
    });
    var key = blockId + "|" + party;
    var order = state.prOrder[key];
    var hasRanks = Object.prototype.hasOwnProperty.call(state.prRanks, key);
    var overrides = hasRanks ? (state.prRanks[key] || {}) : null;
    var entries = raw.map(function (e, idx) {
      var copy = {};
      Object.keys(e).forEach(function (k) { copy[k] = e[k]; });
      if (overrides && typeof overrides[e.candidateId] === "number") {
        copy.effRank = Math.max(1, Math.floor(overrides[e.candidateId]));
      } else if (!overrides && order) {
        var oi = order.indexOf(e.candidateId);
        copy.effRank = oi >= 0 ? oi + 1 : order.length + e.rank;
      } else {
        copy.effRank = e.rank;
      }
      copy._origIndex = idx;
      copy._orderIndex = order ? order.indexOf(e.candidateId) : -1;
      return copy;
    });
    entries.sort(function (a, b2) {
      if (a.effRank !== b2.effRank) return a.effRank - b2.effRank;
      var sa = a.dual && typeof prSeki[a.candidateId] === "number" ? prSeki[a.candidateId] : 0;
      var sb = b2.dual && typeof prSeki[b2.candidateId] === "number" ? prSeki[b2.candidateId] : 0;
      if (sa !== sb) return sb - sa;
      var oa = a._orderIndex >= 0 ? a._orderIndex : 1e9 + a._origIndex;
      var ob = b2._orderIndex >= 0 ? b2._orderIndex : 1e9 + b2._origIndex;
      if (oa !== ob) return oa - ob;
      return a._origIndex - b2._origIndex;
    });
    return entries;
  }
  function setPrOrder(blockId, party, entries) {
    state.prOrder[blockId + "|" + party] = entries.map(function (e) { return e.candidateId; });
  }
  // 編集対象名簿の順位指定を実体化する。旧形式（prOrder のみ）の名簿を
  // 初めて編集するときは、現在の実効順位を全員分 prRanks に書き出してから
  // 編集を適用し、従来の並びを壊さない。
  function ensurePrRanks(blockId, party) {
    var key = blockId + "|" + party;
    if (!Object.prototype.hasOwnProperty.call(state.prRanks, key)) {
      var ranks = {};
      currentPrList(blockId, party).forEach(function (e) { ranks[e.candidateId] = e.effRank; });
      state.prRanks[key] = ranks;
    }
    return state.prRanks[key];
  }

  function renderPrLists() {
    var wrap = document.getElementById("pr-list");
    if (!wrap) return;
    // 同順位内は惜敗率順に表示するため、現在の設定で一度シミュレーションする
    var sim = runSimulation();
    prSeki = {};
    Object.keys(sim.candResult).forEach(function (id) {
      prSeki[id] = sim.candResult[id].sekihairitsu;
    });
    var blockId = prBlockFilter.value || data.blocks[0].id;
    var partyFilter = prPartyFilter.value;
    var q = document.getElementById("pr-search").value.trim();
    var lists = data.proportionalLists[blockId] || {};
    var parties = Object.keys(lists);
    state.extraCandidates.forEach(function (c) {
      var b = c.prBlock || (districtById[c.districtId] || {}).proportionalBlock;
      var party = state.partyOverrides[c.id] || c.party;
      if (b === blockId && parties.indexOf(party) < 0) parties.push(party);
    });
    parties.sort(function (a, b2) {
      return (lists[b2] || []).length - (lists[a] || []).length;
    });
    wrap.innerHTML = "";
    var shown = 0, disabled = 0;
    parties.forEach(function (party) {
      if (partyFilter && party !== partyFilter) return;
      var entries = currentPrList(blockId, party);
      var visible = entries.filter(function (e) { return !q || e.name.indexOf(q) >= 0; });
      if (!visible.length) return;
      shown += visible.length;
      var div = document.createElement("div");
      div.className = "district";
      var tieCounts = {};
      entries.forEach(function (e) { tieCounts[e.effRank] = (tieCounts[e.effRank] || 0) + 1; });
      var html = "<h4>" + partyTag(party) + " 名簿 " + entries.length + "人</h4>";
      visible.forEach(function (e) {
        var off = !!state.prDisabled[e.candidateId];
        if (off) disabled++;
        var home = candHome[e.candidateId];
        var tied = tieCounts[e.effRank] > 1;
        var seki = e.dual && typeof prSeki[e.candidateId] === "number"
          ? "・予測惜敗率" + prSeki[e.candidateId].toFixed(1) + "%" : "";
        html += '<div class="cand-row' + (off ? " withdrawn" : "") + (tied ? " pr-tie" : "") + '">' +
          '<label class="switch" title="比例名簿の有効／無効">' +
          '<input type="checkbox" data-pr-toggle="' + e.candidateId + '"' + (off ? "" : " checked") + ">" +
          '<span class="switch-label">' + (off ? "無効" : "有効") + "</span></label>" +
          '<span class="meta">順位</span>' +
          '<input type="number" min="1" value="' + e.effRank + '" style="width:4em" ' +
          'title="同じ順位を複数の候補者に設定できます。同順位の重複候補は惜敗率順に当選が決まります" ' +
          'data-pr-rank="' + e.candidateId + '" data-pr-block="' + blockId +
          '" data-pr-party="' + party + '">' +
          (tied ? '<span class="pr-tie-badge">' + e.effRank + "位（同順位 " +
            tieCounts[e.effRank] + "人）</span>" : "") +
          '<button class="cand-name" data-profile="' + e.candidateId + '">' + esc(e.name) + "</button>" +
          '<span class="meta">' + esc(e.status || "") +
          (e.dual ? "・比例重複" + (home ? "（" + esc(districtById[currentDistrictOf(e.candidateId)].districtName) + "）" : "") : "・比例単独") +
          seki +
          "・史実順位" + e.rank + (e.isExtra ? "・新規擁立" : "") + "</span>" +
          '<span class="ops">' +
          '<button data-pr-up="' + e.candidateId + '" data-pr-block="' + blockId +
          '" data-pr-party="' + party + '">↑</button>' +
          '<button data-pr-down="' + e.candidateId + '" data-pr-block="' + blockId +
          '" data-pr-party="' + party + '">↓</button></span></div>';
      });
      div.innerHTML = html;
      wrap.appendChild(div);
    });
    document.getElementById("pr-note").textContent =
      "表示 " + shown + "人 / 名簿無効 " + disabled + "人（全政党分を編集可能）";
    bindCandidateButtons(wrap);
    wrap.querySelectorAll("[data-pr-toggle]").forEach(function (b) {
      b.addEventListener("change", function () {
        if (b.checked) delete state.prDisabled[b.dataset.prToggle];
        else state.prDisabled[b.dataset.prToggle] = true;
        renderPrLists(); saveSettings();
      });
    });
    // ↑↓: 表示上となり合う候補者と入れ替える。順位が異なる相手とは
    // 順位を交換し（同順位グループへ入る／出る）、同じ順位の相手とは
    // 名簿内の並び順だけを入れ替える（比例単独同士のタイブレーク用）。
    function movePr(btn, delta) {
      var blockId2 = btn.dataset.prBlock, party2 = btn.dataset.prParty;
      var entries = currentPrList(blockId2, party2);
      var id = btn.dataset.prUp || btn.dataset.prDown;
      var idx = entries.findIndex(function (e) { return e.candidateId === id; });
      var to = idx + delta;
      if (idx < 0 || to < 0 || to >= entries.length) return;
      var ranks = ensurePrRanks(blockId2, party2);
      var a = entries[idx], b2 = entries[to];
      if (a.effRank !== b2.effRank) {
        ranks[a.candidateId] = b2.effRank;
        ranks[b2.candidateId] = a.effRank;
      }
      var tmp = entries[idx]; entries[idx] = entries[to]; entries[to] = tmp;
      setPrOrder(blockId2, party2, entries);
      renderPrLists(); saveSettings();
    }
    wrap.querySelectorAll("[data-pr-up]").forEach(function (b) {
      b.addEventListener("click", function () { movePr(b, -1); });
    });
    wrap.querySelectorAll("[data-pr-down]").forEach(function (b) {
      b.addEventListener("click", function () { movePr(b, 1); });
    });
    // 順位入力: その候補者の順位だけを変更する。他の候補者と同じ順位を
    // 設定すれば同順位になり、重複候補間では惜敗率順に当選が決まる。
    // 他の候補者の順位は動かさない。
    wrap.querySelectorAll("[data-pr-rank]").forEach(function (input) {
      input.addEventListener("change", function () {
        var blockId2 = input.dataset.prBlock, party2 = input.dataset.prParty;
        var id = input.dataset.prRank;
        var entries = currentPrList(blockId2, party2);
        if (!entries.some(function (e) { return e.candidateId === id; })) return;
        var ranks = ensurePrRanks(blockId2, party2);
        ranks[id] = Math.max(1, parseInt(input.value, 10) || 1);
        // 名簿内の並び順では、同じ順位グループの末尾に置く
        var rest = entries.filter(function (e) { return e.candidateId !== id; });
        var moved = entries.find(function (e) { return e.candidateId === id; });
        var insertAt = rest.length;
        for (var i = 0; i < rest.length; i++) {
          if (rest[i].effRank > ranks[id]) { insertAt = i; break; }
        }
        rest.splice(insertAt, 0, moved);
        setPrOrder(blockId2, party2, rest);
        renderPrLists(); saveSettings();
      });
    });
  }
  prBlockFilter.addEventListener("change", renderPrLists);
  prPartyFilter.addEventListener("change", renderPrLists);
  document.getElementById("pr-search").addEventListener("input", renderPrLists);
  document.getElementById("reset-pr").addEventListener("click", function () {
    state.prDisabled = {}; state.prRanks = {}; state.prOrder = {};
    renderPrLists(); saveSettings();
  });

  // ---- 議員データ参照（解散前衆院465人・参院247人） ----
  var memberHouse = document.getElementById("member-house");
  var memberGroupFilter = document.getElementById("member-group-filter");
  var memberPartyFilter = document.getElementById("member-party-filter");
  var memberTraitFilter = document.getElementById("member-trait-filter");
  function refreshMemberFilters() {
    var members = memberHouse.value === "senate" ? data.senateMembers : data.houseMembers;
    var groups = [], parties = [];
    members.forEach(function (m) {
      var g = memberHouse.value === "senate" ? m.group : m.caucus;
      if (g && groups.indexOf(g) < 0) groups.push(g);
      if (m.party && parties.indexOf(m.party) < 0) parties.push(m.party);
    });
    memberGroupFilter.innerHTML = '<option value="">全会派</option>' + groups.sort().map(function (g) {
      return '<option value="' + esc(g) + '">' + esc(g) + "</option>";
    }).join("");
    memberPartyFilter.innerHTML = '<option value="">全政党</option>' + parties.sort().map(function (p) {
      return '<option value="' + esc(p) + '">' + esc(p) + "</option>";
    }).join("");
    var traitCounts = {};
    members.forEach(function (m) {
      var info = memberHouse.value === "senate" ? senateMemberInfo(m) : houseMemberInfo(m);
      info.tags.forEach(function (t) { traitCounts[t] = (traitCounts[t] || 0) + 1; });
    });
    memberTraitFilter.innerHTML = '<option value="">全特性</option>' +
      Object.keys(traitCounts).sort(function (a, b) {
        return traitCounts[b] - traitCounts[a] ||
          String(a).localeCompare(String(b), "ja");
      }).map(function (t) {
        return '<option value="' + esc(t) + '">' + esc(t) + "（" +
          traitCounts[t] + "人）</option>";
      }).join("");
  }
  function renderMembers() {
    var isSenate = memberHouse.value === "senate";
    var members = isSenate ? data.senateMembers : data.houseMembers;
    var q = document.getElementById("member-search").value.trim();
    var gf = memberGroupFilter.value, pf = memberPartyFilter.value;
    var tf = memberTraitFilter.value;
    members.forEach(function (m) {
      m._info = isSenate ? senateMemberInfo(m) : houseMemberInfo(m);
    });
    var rows = members.filter(function (m) {
      var g = isSenate ? m.group : m.caucus;
      if (gf && g !== gf) return false;
      if (pf && m.party !== pf) return false;
      if (tf && m._info.tags.indexOf(tf) < 0) return false;
      if (q && (m.name + " " + (m.constituency || "") + " " + (m.party || "")).indexOf(q) < 0) return false;
      return true;
    });
    var sortMode = document.getElementById("member-sort").value;
    rows.sort(function (a, b) {
      if (sortMode === "party")
        return String(a.party).localeCompare(String(b.party), "ja") ||
          String(a.name).localeCompare(String(b.name), "ja");
      if (sortMode === "wins-desc") return compareNullable(a._info.wins, b._info.wins, -1);
      if (sortMode === "wins-asc") return compareNullable(a._info.wins, b._info.wins, 1);
      if (sortMode === "age-asc") return compareNullable(a._info.age, b._info.age, 1);
      if (sortMode === "age-desc") return compareNullable(a._info.age, b._info.age, -1);
      return String(a.name).localeCompare(String(b.name), "ja");
    });
    var html = "<table><tr><th>氏名</th><th>政党</th><th>会派</th><th>選挙区・区分</th>" +
      "<th class='num'>当選回数</th><th class='num'>年齢</th><th>特性</th><th>" +
      (isSenate ? "改選年" : "2026年出馬") + "</th></tr>";
    rows.forEach(function (m) {
      var groupId = MEMBER_PARTY_GROUP[m.party];
      html += "<tr><td>" +
        (isSenate
          ? '<button class="cand-name" data-senate-profile="' + m.id + '">' + esc(m.name) + "</button>"
          : m.candidateId2026
            ? '<button class="cand-name" data-profile="' + m.candidateId2026 + '">' + esc(m.name) + "</button>"
            : "<strong>" + esc(m.name) + "</strong>") +
        "</td><td>" + (groupId ? partyTag(groupId) + " " : "") + esc(m.party || "") +
        "</td><td>" + esc((isSenate ? m.group : m.caucus) || "") +
        "</td><td>" + esc(m.constituency || m.proportionalBlock || "") +
        (m.note ? '<div class="meta">' + esc(m.note) + "</div>" : "") +
        "</td><td class='num'>" +
        (m._info.wins === null ? "—" : m._info.wins + "回") +
        "</td><td class='num'>" +
        (m._info.age === null ? "—" : m._info.age + "歳") +
        "</td><td>" + traitTagHtml(m._info.tags) + "</td><td>" +
        (isSenate ? esc(m.termEndYear || "") : (m.ranIn2026 ? "出馬" : "不出馬")) +
        "</td></tr>";
    });
    html += "</table>";
    var wrap = document.getElementById("member-list");
    wrap.innerHTML = html;
    bindCandidateButtons(wrap);
    wrap.querySelectorAll("[data-senate-profile]").forEach(function (b) {
      b.addEventListener("click", function () { showSenateProfile(b.dataset.senateProfile); });
    });
    document.getElementById("member-note").textContent =
      (isSenate ? "参議院" : "衆議院（解散前）") + " 表示 " + rows.length + " / " +
      members.length + "人" +
      (isSenate ? "（年齢は2026年時点の概算）" : "");
  }
  memberHouse.addEventListener("change", function () { refreshMemberFilters(); renderMembers(); });
  memberGroupFilter.addEventListener("change", renderMembers);
  memberPartyFilter.addEventListener("change", renderMembers);
  memberTraitFilter.addEventListener("change", renderMembers);
  document.getElementById("member-search").addEventListener("input", renderMembers);
  document.getElementById("member-sort").addEventListener("change", renderMembers);
  refreshMemberFilters();

  // ---- 開票速報（地図・テロップ演出）----
  var counting = window.SimCounting;
  // 選挙区マップ: 日本地図の形は模さず、都道府県ごとの行に選挙区セルを
  // 大きめに並べる（北海道から沖縄まで、選挙区番号順）。色分けの進行が見やすい。
  var cs = null; // 開票速報の状態
  var countingViewState = "live"; // 開票画面内の表示（live=速報／results=結果）
  // 開票画面内で速報／結果を切り替える。速報の進行状態は保持する。
  function setCountingView(view) {
    countingViewState = view === "results" ? "results" : "live";
    document.getElementById("counting-view-live")
      .classList.toggle("hidden", countingViewState !== "live");
    document.getElementById("counting-view-results")
      .classList.toggle("hidden", countingViewState !== "results");
    document.querySelectorAll("[data-counting-view]").forEach(function (b) {
      var active = b.dataset.countingView === countingViewState;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
    });
    if (countingViewState === "results") {
      renderResults();
    } else if (!cs) {
      initCounting();
    }
    if (currentScreen === "counting") {
      setHash(countingViewState === "results" ? "counting/results" : "counting");
    }
  }
  document.querySelectorAll("[data-counting-view]").forEach(function (b) {
    b.addEventListener("click", function () { setCountingView(b.dataset.countingView); });
  });

  function buildCountingMap() {
    var byPref = {}, prefOrder = [];
    data.constituencies.forEach(function (d) {
      if (!byPref[d.prefecture]) { byPref[d.prefecture] = []; prefOrder.push(d.prefecture); }
      byPref[d.prefecture].push(d);
    });
    var html = "";
    prefOrder.forEach(function (pref) {
      var districts = byPref[pref].slice().sort(function (a, b) { return a.number - b.number; });
      html += '<div class="pref-row"><div class="pref-head">' + esc(pref) +
        ' <span class="pref-count" id="pref-count-' + esc(pref) + '">0/' + districts.length +
        '確定</span></div><div class="pref-cells">';
      districts.forEach(function (d) {
        html += '<button type="button" class="district-cell uncalled" id="cell-' + d.districtId +
          '" data-pref="' + esc(pref) + '" title="' + esc(d.districtName) + '（未確定）">' +
          '<span class="cell-num">' + d.number + '</span>' +
          '<span class="cell-name"></span></button>';
      });
      html += "</div></div>";
    });
    document.getElementById("counting-map").innerHTML = html;
    document.getElementById("counting-legend").innerHTML = GROUPS.map(function (g) {
      return '<span><span class="swatch" style="background:' + g.color + '"></span>' + esc(g.name) + "</span>";
    }).join("") + '<span><span class="swatch uncalled-swatch"></span>未確定</span>';
  }

  // 比例11ブロック表示: ブロックごとに定数分のセル。当選者名入り。
  function buildCountingPr(result) {
    cs.prSummary = counting.prBlockSummary(result, engine);
    var html = "";
    cs.prSummary.forEach(function (bs) {
      html += '<div class="pref-row pr-block-row" id="pr-block-' + bs.block.id + '">' +
        '<div class="pref-head">' + esc(bs.block.name) + 'ブロック' +
        '<span class="pref-count">定数' + bs.seats + '・<span class="pr-state">未確定</span></span></div>' +
        '<div><div class="pref-cells">';
      bs.cells.forEach(function (cell, i) {
        html += '<button type="button" class="district-cell pr-cell uncalled" ' +
          'id="pr-cell-' + bs.block.id + "-" + i + '" title="' +
          esc(bs.block.name) + 'ブロック（未確定）">' +
          '<span class="cell-num">' + (i + 1) + '</span><span class="cell-name"></span></button>';
      });
      html += '</div><div class="pr-block-detail meta">配分確定後に政党別議席・得票率を表示します</div></div></div>';
    });
    document.getElementById("counting-pr").innerHTML = html;
  }

  function revealPrBlock(br, minute) {
    var bs = (cs.prSummary || []).filter(function (x) { return x.block.id === br.block.id; })[0];
    if (!bs) return;
    bs.cells.forEach(function (cell, i) {
      var el = document.getElementById("pr-cell-" + bs.block.id + "-" + i);
      if (!el) return;
      if (!cell) {
        el.className = "district-cell pr-cell vacant";
        el.title = bs.block.name + "ブロック 空席（候補者不足）";
        el.querySelector(".cell-name").textContent = "空席";
        return;
      }
      var g = groupById[cell.group];
      el.className = "district-cell pr-cell just-called";
      el.style.background = g.color;
      el.style.color = g.text || "#fff";
      el.title = bs.block.name + "ブロック " + cell.name + "（" + g.name +
        "）比例当選確実 " + counting.clockLabel(minute);
      el.querySelector(".cell-name").textContent = cell.name;
      el.onclick = function () { showProfile(cell.candidateId); };
      setTimeout(function () { el.classList.remove("just-called"); }, 2000);
    });
    var row = document.getElementById("pr-block-" + bs.block.id);
    if (row) {
      row.querySelector(".pr-state").textContent =
        "確定 " + counting.clockLabel(minute);
      row.querySelector(".pr-block-detail").innerHTML = bs.parties
        .filter(function (pr) { return pr.seats > 0 || pr.votesShare >= 1; })
        .map(function (pr) {
          return partyTag(pr.party) + " " + pr.winnerCount + "議席（得票率" +
            pr.votesShare.toFixed(1) + "%）";
        }).join("　");
    }
  }

  function updatePrefCounts() {
    var counts = {}, totals = {};
    document.querySelectorAll("#counting-map .district-cell").forEach(function (cell) {
      var pref = cell.dataset.pref;
      totals[pref] = (totals[pref] || 0) + 1;
      if (!cell.classList.contains("uncalled")) counts[pref] = (counts[pref] || 0) + 1;
    });
    Object.keys(totals).forEach(function (pref) {
      var el = document.getElementById("pref-count-" + pref);
      if (el) el.textContent = (counts[pref] || 0) + "/" + totals[pref] + "確定";
    });
  }

  function initCounting() {
    if (cs && cs.timer) clearInterval(cs.timer);
    var result = runSimulation();
    cs = {
      result: result,
      timeline: counting.buildTimeline(result, engine),
      minute: -1,       // 未開始
      eventIndex: 0,    // 次に消化するイベント
      timer: null,
      finished: false
    };
    buildCountingMap();
    buildCountingPr(result);
    document.getElementById("ticker-log").innerHTML = "";
    document.getElementById("counting-recent").innerHTML = "";
    document.getElementById("ticker-text").textContent = "開票開始を押してください";
    document.getElementById("counting-to-results").classList.add("hidden");
    document.getElementById("counting-finished-note").classList.add("hidden");
    document.getElementById("counting-start").disabled = false;
    document.getElementById("counting-pause").disabled = true;
    renderCountingBoard();
    updateCountingClock();
    setCountingView("live");
  }

  function updateCountingClock() {
    var m = Math.max(cs.minute, 0);
    document.getElementById("counting-clock").textContent = counting.clockLabel(m);
    var t = counting.tallyAt(cs.timeline, m, engine);
    document.getElementById("counting-progress").textContent =
      "開票率 約" + (cs.minute < 0 ? 0 : counting.countingRate(m)) + "% / 確定 " +
      t.seats + "・" + cs.timeline.totalSeats + "議席（小選挙区 " + t.calledDistricts +
      "/289・比例ブロック " + t.calledBlocks + "/11）";
  }

  function renderCountingBoard() {
    var t = counting.tallyAt(cs.timeline, Math.max(cs.minute, 0), engine);
    var maxTotal = Math.max.apply(null, GROUPS.map(function (g) { return t.tally[g.id]; }).concat([233]));
    var html = "<table><tr><th>政党</th><th class='num'>確定議席</th><th></th></tr>";
    GROUPS.slice().sort(function (a, b) { return t.tally[b.id] - t.tally[a.id]; }).forEach(function (g) {
      html += "<tr><td>" + partyTag(g.id) + "</td><td class='num'><strong>" + t.tally[g.id] +
        "</strong></td><td style='width:45%'><div class='seat-bar' style='background:" + g.color +
        ";width:" + (t.tally[g.id] / maxTotal * 100) + "%'></div></td></tr>";
    });
    html += "</table><p>過半数 233議席 / 3分の2 310議席</p>";
    document.getElementById("counting-board").innerHTML = html;
  }

  function pushTicker(minute, text) {
    var tt = document.getElementById("ticker-text");
    tt.textContent = text;
    tt.classList.remove("flash");
    void tt.offsetWidth; // アニメーション再始動
    tt.classList.add("flash");
    var li = document.createElement("li");
    li.innerHTML = '<span class="time">' + counting.clockLabel(minute) + "</span>" + esc(text);
    var log = document.getElementById("ticker-log");
    log.insertBefore(li, log.firstChild);
  }

  // minute まで時刻を進め、跨いだイベントを消化する
  function advanceCountingTo(minute) {
    if (!cs || cs.finished && minute <= cs.minute) return;
    cs.minute = Math.min(minute, cs.timeline.finalMinute);
    var recent = [];
    while (cs.eventIndex < cs.timeline.events.length &&
           cs.timeline.events[cs.eventIndex].minute <= cs.minute) {
      var ev = cs.timeline.events[cs.eventIndex++];
      if (ev.type === "district") {
        var dr = ev.districtResult;
        var cell = document.getElementById("cell-" + dr.district.districtId);
        if (cell) {
          var g = groupById[engine.PARTY_TO_GROUP[dr.winner.party] || "shoha"];
          cell.className = "district-cell just-called";
          cell.style.background = g.color;
          cell.style.color = g.text || "#fff";
          cell.title = dr.district.districtName + " " + dr.winner.name + "（" + g.name +
            "）当選確実 " + counting.clockLabel(ev.minute);
          cell.querySelector(".cell-name").textContent = dr.winner.name;
          cell.onclick = function () { showProfile(dr.winner.id); };
          (function (c) {
            setTimeout(function () { c.classList.remove("just-called"); }, 2000);
          })(cell);
        }
        recent.push(ev);
      }
      if (ev.type === "pr") revealPrBlock(ev.blockResult, ev.minute);
      ev.tickers.forEach(function (text) { pushTicker(ev.minute, text); });
    }
    if (recent.length) {
      var ul = document.getElementById("counting-recent");
      recent.slice(-8).reverse().forEach(function (ev) {
        var dr = ev.districtResult;
        var li = document.createElement("li");
        li.innerHTML = '<span class="time">' + counting.clockLabel(ev.minute) + "</span> " +
          esc(dr.district.districtName) + " " + partyTag(dr.winner.party) + " " +
          '<button class="cand-name" data-profile="' + dr.winner.id + '">' + esc(dr.winner.name) +
          "</button> 当選確実";
        ul.insertBefore(li, ul.firstChild);
      });
      while (ul.children.length > 10) ul.removeChild(ul.lastChild);
      bindCandidateButtons(ul);
    }
    renderCountingBoard();
    updateCountingClock();
    updatePrefCounts();
    if (cs.eventIndex >= cs.timeline.events.length) finishCounting();
  }

  function finishCounting() {
    if (cs.finished) return;
    cs.finished = true;
    if (cs.timer) { clearInterval(cs.timer); cs.timer = null; }
    document.getElementById("counting-pause").disabled = true;
    document.getElementById("counting-start").disabled = true;
    document.getElementById("counting-to-results").classList.remove("hidden");
    // 開票終了後は同じ開票画面の結果表示へ自然につなぐ（速報へ戻ることもできる）
    document.getElementById("counting-finished-note").classList.remove("hidden");
    setCountingView("results");
  }

  document.getElementById("counting-start").addEventListener("click", function () {
    if (!cs) initCounting();
    if (cs.timer || cs.finished) return;
    if (cs.minute < 0) advanceCountingTo(0);
    document.getElementById("counting-start").disabled = true;
    document.getElementById("counting-pause").disabled = false;
    cs.timer = setInterval(function () {
      var speed = parseFloat(document.getElementById("counting-speed").value); // 1秒あたりの進行分
      advanceCountingTo(cs.minute + speed * 0.1);
    }, 100);
  });
  document.getElementById("counting-pause").addEventListener("click", function () {
    if (cs && cs.timer) { clearInterval(cs.timer); cs.timer = null; }
    document.getElementById("counting-start").disabled = false;
    document.getElementById("counting-start").textContent = "再開";
    document.getElementById("counting-pause").disabled = true;
  });
  document.getElementById("counting-skip").addEventListener("click", function () {
    if (!cs) initCounting();
    advanceCountingTo(Math.max(cs.minute, 0) + 30);
  });
  document.getElementById("counting-finish").addEventListener("click", function () {
    if (!cs) initCounting();
    advanceCountingTo(cs.timeline.finalMinute);
  });
  document.getElementById("counting-reset").addEventListener("click", function () {
    document.getElementById("counting-start").textContent = "開票開始";
    initCounting();
  });
  document.getElementById("counting-to-results").addEventListener("click", function () {
    setCountingView("results");
  });

  // ---- 内閣編成（解散前）・首班指名・組閣（開票後） ----
  // 閣僚候補プール: 解散前衆院465人・参院247人
  var memberPool = []; // {name, house, partyName, caucus, constituency, group,
                       //  age, wins, tags, profileKnown, candidateId?, senateId?}
  data.houseMembers.forEach(function (m) {
    var info = houseMemberInfo(m);
    memberPool.push({
      name: m.name, house: "衆", partyName: m.party, caucus: m.caucus || "",
      constituency: m.constituency || m.proportionalBlock || "",
      group: MEMBER_PARTY_GROUP[m.party] || "ind",
      candidateId: m.candidateId2026 || undefined,
      age: info.age, wins: info.wins, tags: info.tags,
      profileKnown: info.profileKnown,
      label: m.name + "（衆・" + m.party + (m.constituency ? "・" + m.constituency : "") + "）"
    });
  });
  data.senateMembers.forEach(function (m) {
    var info = senateMemberInfo(m);
    memberPool.push({
      name: m.name, house: "参", partyName: m.party, caucus: m.group || "",
      constituency: m.constituency || "",
      group: MEMBER_PARTY_GROUP[m.party] || "ind",
      senateId: m.id, houseType: "senate",
      candidateId2026: m.candidateId2026 || undefined,
      age: info.age, wins: info.wins, tags: info.tags,
      profileKnown: info.profileKnown,
      label: m.name + "（参・" + m.party + (m.constituency ? "・" + m.constituency : "") + "）"
    });
  });
  // 氏名 -> プール要素の配列（同名の別人がいるため配列で持つ。
  // 例: 鬼木誠は立憲参院と自民衆院の2人）
  var poolByName = {};
  memberPool.forEach(function (m) {
    (poolByName[m.name] = poolByName[m.name] || []).push(m);
  });
  // 氏名でプール要素を引く。政党区分・衆参が分かればそれで絞り込む。
  function findPoolByName(name, group, houseType) {
    var sameName = poolByName[name] || [];
    if (!sameName.length) return null;
    var filtered = sameName;
    if (group) {
      var byGroup = filtered.filter(function (m) { return m.group === group; });
      if (byGroup.length) filtered = byGroup;
    }
    if (houseType) {
      var byHouse = filtered.filter(function (m) {
        return (m.houseType || (m.house === "参" ? "senate" : "house")) === houseType;
      });
      if (byHouse.length) filtered = byHouse;
    }
    return filtered[0];
  }
  // 解散前衆院の表記と候補者の表記が違う同一人物（あべ俊子／阿部俊子など
  // 32人）の氏名 -> 候補者ID。同名の別人がいて候補者IDが一意に決まらない
  // 氏名は登録しない。
  var candidateIdByName = {};
  var ambiguousCandidateNames = {};
  function registerCandidateName(name, candidateId) {
    if (!name || !candidateId) return;
    if (candidateIdByName[name] && candidateIdByName[name] !== candidateId) {
      ambiguousCandidateNames[name] = true;
      delete candidateIdByName[name];
    } else if (!ambiguousCandidateNames[name]) {
      candidateIdByName[name] = candidateId;
    }
  }
  data.houseMembers.forEach(function (m) {
    registerCandidateName(m.name, m.candidateId2026);
    var prof = m.candidateId2026 ? data.profiles[m.candidateId2026] : null;
    if (prof) registerCandidateName(prof.name, m.candidateId2026);
  });
  // 解散前内閣の布陣を組閣の再任照合へ渡す前に、IDのない旧形式行へ
  // 表記違いから候補者IDを補う（保存形式自体は変えない）。
  function enrichPreCabinetForFormation(lineup) {
    return (lineup || []).map(function (row) {
      var copy = {};
      Object.keys(row || {}).forEach(function (k) { copy[k] = row[k]; });
      if (!copy.candidateId && !copy.senateId && copy.name &&
          candidateIdByName[copy.name]) {
        copy.candidateId = candidateIdByName[copy.name];
      }
      return copy;
    });
  }
  // 首班指名・組閣で有効な参院議員プール。衆院に立候補している
  // 参院議員（青山繁晴）の参院側レコードは除き、候補者調整で
  // 不出馬に切り替えた場合は参院議員として戻す。
  // 内閣編成（解散前）のピッカーは memberPool 全体を使う。
  function activeSenatePool() {
    return memberPool.filter(function (m) {
      return m.house === "参" &&
        engine.isActiveSenateMember(m, state.withdrawn);
    });
  }

  // プール要素から内閣布陣エントリを作る（同名の議員がいるため氏名では引かない）。
  function memberEntryFromPool(post, pool) {
    if (!pool) return null;
    var entry = { post: post, name: pool.name, group: pool.group };
    if (pool.candidateId) entry.candidateId = pool.candidateId;
    if (pool.senateId) entry.senateId = pool.senateId;
    if (pool.houseType) entry.house = pool.houseType;
    return entry;
  }
  function memberEntry(post, name) {
    return memberEntryFromPool(post, findPoolByName(name));
  }
  // 布陣エントリに対応するプール要素（候補者ID・参院IDを優先し、
  // IDがなければ氏名＋政党区分・衆参で引く。同名の別人を混同しない）
  function poolEntryForLineup(row) {
    if (!row) return null;
    var rowKeys = engine.personIdentityKeys(row, SENATE_CANDIDATE_LINKS)
      .filter(function (k) { return k.indexOf("name:") !== 0; });
    if (rowKeys.length) {
      var byId = memberPool.filter(function (m) {
        var keys = engine.personIdentityKeys(m, SENATE_CANDIDATE_LINKS);
        return rowKeys.some(function (k) { return keys.indexOf(k) >= 0; });
      })[0];
      if (byId) return byId;
    }
    return findPoolByName(row.name || row.member, row.group, row.house);
  }
  // 組閣行に対応するプール要素。画面内IDがあればIDで照合し
  // （同名の別人は照合しない）、なければ氏名で引く。
  function poolEntryInPool(row, pool) {
    if (!row || !(row.name || row.member)) return null;
    var rowKeys = engine.personIdentityKeys(row, SENATE_CANDIDATE_LINKS)
      .filter(function (k) { return k.indexOf("name:") !== 0; });
    if (rowKeys.length) {
      return (pool || []).filter(function (m) {
        var keys = engine.personIdentityKeys(m, SENATE_CANDIDATE_LINKS);
        return rowKeys.some(function (k) { return keys.indexOf(k) >= 0; });
      })[0] || null;
    }
    return (pool || []).filter(function (m) {
      return m.name === (row.name || row.member);
    })[0] || null;
  }

  // ---- 兼任表示ヘルパー ----
  // 現在編集中の行（excludeIndex）を除いた、人物キー -> 他ポスト一覧。
  // ピッカーで「既に他ポストを兼任中」と分かるようにするために使う。
  // IDを持つ行はIDキー（候補者ID・参院IDの両方）で登録し、同名の
  // 別人には兼任中バッジを付けない。IDのない行（組閣行など）は
  // 氏名キーで登録する。
  function otherPostsByPerson(rows, nameKey, excludeIndex) {
    var map = {};
    (rows || []).forEach(function (row, i) {
      if (i === excludeIndex) return;
      var name = row && row[nameKey];
      if (!name) return;
      var entry = { name: name, candidateId: row.candidateId,
                    candidateId2026: row.candidateId2026,
                    senateId: row.senateId };
      var keys = engine.personIdentityKeys(entry, SENATE_CANDIDATE_LINKS);
      var idKeys = keys.filter(function (k) {
        return k.indexOf("name:") !== 0;
      });
      (idKeys.length ? idKeys : keys).forEach(function (k) {
        (map[k] = map[k] || []).push(row.post);
      });
    });
    return map;
  }
  function assignmentsFor(assignments, m) {
    if (!assignments) return [];
    var keys = engine.personIdentityKeys(m, SENATE_CANDIDATE_LINKS);
    for (var i = 0; i < keys.length; i++) {
      if (assignments[keys[i]]) return assignments[keys[i]];
    }
    return [];
  }

  // ---- 議員ピッカー（ポップアップ式選択）----
  // pool の各要素: {name, house:"衆"|"参", partyName, caucus,
  //   constituency, group, age, wins, tags, profileKnown, candidateId?}
  // opts.assignments: {人物キー: [他ポスト,...]} があれば兼任中バッジを表示する。
  // 既に他ポストに入っている人物もそのまま選択できる（兼任可能）。
  var pickerState = null;
  function openPicker(opts) {
    pickerState = opts;
    document.getElementById("picker-title").textContent = opts.title || "議員を選択";
    var parties = [], caucuses = [];
    opts.pool.forEach(function (m) {
      if (m.partyName && parties.indexOf(m.partyName) < 0) parties.push(m.partyName);
      if (m.caucus && caucuses.indexOf(m.caucus) < 0) caucuses.push(m.caucus);
    });
    document.getElementById("picker-party").innerHTML =
      '<option value="">全政党</option>' + parties.sort().map(function (x) {
        return '<option value="' + esc(x) + '">' + esc(x) + "</option>";
      }).join("");
    document.getElementById("picker-caucus").innerHTML =
      '<option value="">全会派</option>' + caucuses.sort().map(function (x) {
        return '<option value="' + esc(x) + '">' + esc(x) + "</option>";
      }).join("");
    var traitCounts = {};
    opts.pool.forEach(function (m) {
      (m.tags || []).forEach(function (t) {
        traitCounts[t] = (traitCounts[t] || 0) + 1;
      });
    });
    document.getElementById("picker-trait").innerHTML =
      '<option value="">全特性</option>' +
      Object.keys(traitCounts).sort(function (a, b) {
        return traitCounts[b] - traitCounts[a] ||
          String(a).localeCompare(String(b), "ja");
      }).map(function (t) {
        return '<option value="' + esc(t) + '">' + esc(t) + "（" +
          traitCounts[t] + "人）</option>";
      }).join("");
    ["picker-search", "picker-constituency"]
      .forEach(function (id) { document.getElementById(id).value = ""; });
    document.getElementById("picker-house").value = "";
    document.getElementById("picker-party").value = "";
    document.getElementById("picker-caucus").value = "";
    document.getElementById("picker-trait").value = "";
    document.getElementById("picker-sort").value = "name";
    document.getElementById("picker-modal").classList.remove("hidden");
    renderPickerList();
  }
  function closePicker() {
    document.getElementById("picker-modal").classList.add("hidden");
    pickerState = null;
  }
  function renderPickerList() {
    if (!pickerState) return;
    var house = document.getElementById("picker-house").value;
    var q = document.getElementById("picker-search").value.trim();
    var party = document.getElementById("picker-party").value;
    var caucus = document.getElementById("picker-caucus").value;
    var cq = document.getElementById("picker-constituency").value.trim();
    var trait = document.getElementById("picker-trait").value;
    var sortMode = document.getElementById("picker-sort").value;
    var rows = pickerState.pool.filter(function (m) {
      if (house && m.house !== house) return false;
      if (q && m.name.indexOf(q) < 0) return false;
      if (party && m.partyName !== party) return false;
      if (caucus && m.caucus !== caucus) return false;
      if (cq && (m.constituency || "").indexOf(cq) < 0) return false;
      if (trait && (m.tags || []).indexOf(trait) < 0) return false;
      return true;
    });
    rows.sort(function (a, b) {
      if (sortMode === "party")
        return String(a.partyName).localeCompare(String(b.partyName), "ja") ||
          String(a.name).localeCompare(String(b.name), "ja");
      if (sortMode === "wins-desc") return compareNullable(a.wins, b.wins, -1);
      if (sortMode === "wins-asc") return compareNullable(a.wins, b.wins, 1);
      if (sortMode === "age-asc") return compareNullable(a.age, b.age, 1);
      if (sortMode === "age-desc") return compareNullable(a.age, b.age, -1);
      return String(a.name).localeCompare(String(b.name), "ja");
    });
    // 表示上限は設けず、該当者全員を表示する（首班指名の当選議員465人、
    // 内閣編成の衆参712人でも描画できる）。上限があると氏名順で後ろの
    // 議員（例: 枝野幸男・志位和夫）が検索なしでは選択できず、首班指名で
    // 他党候補を選べないように見えてしまうため。
    var html = "<table><tr><th>衆/参</th><th>名前</th><th>政党</th><th>会派</th>" +
      "<th>選挙区</th><th class='num'>当選回数</th><th class='num'>年齢</th>" +
      "<th>特性</th><th></th></tr>";
    rows.forEach(function (m) {
      var others = assignmentsFor(pickerState.assignments, m);
      var concurrent = others.length
        ? ' <span class="concurrent-badge" title="兼任中: ' + esc(others.join("・")) +
          '">兼任中（他' + others.length + "ポスト）</span>" +
          '<br><span class="meta">' + esc(others.join("・")) + "</span>"
        : "";
      html += "<tr><td>" + esc(m.house) + "</td><td><strong>" + esc(m.name) + "</strong>" +
        concurrent + "</td>" +
        "<td>" + partyTag(m.group) + " " + esc(m.partyName || "") + "</td>" +
        "<td>" + esc(m.caucus || "") + "</td><td>" + esc(m.constituency || "") + "</td>" +
        "<td class='num'>" + (m.wins === null || m.wins === undefined ? "—" : m.wins + "回") + "</td>" +
        "<td class='num'>" + (m.age === null || m.age === undefined ? "—" : m.age + "歳") + "</td>" +
        "<td>" + traitTagHtml(m.tags) + "</td>" +
        '<td><button data-picker-select="' + pickerState.pool.indexOf(m) +
        '">選択</button></td></tr>';
    });
    html += "</table>";
    if (rows.some(function (m) { return m.house === "参"; })) {
      html += '<p class="meta">参議院議員の年齢は2026年時点の概算です。' +
        "特性タグは略歴から判定できる範囲で付けています。</p>";
    }
    if (!rows.length) html = "<p>条件に合う議員がいません。</p>";
    var wrap = document.getElementById("picker-list");
    wrap.innerHTML = html;
    document.getElementById("picker-note").textContent =
      "該当 " + rows.length + "人";
    wrap.querySelectorAll("[data-picker-select]").forEach(function (b) {
      b.addEventListener("click", function () {
        var chosen = pickerState.pool[parseInt(b.dataset.pickerSelect, 10)];
        var cb = pickerState.onSelect;
        closePicker();
        if (cb) cb(chosen);
      });
    });
  }
  ["picker-house", "picker-party", "picker-caucus", "picker-trait", "picker-sort"]
    .forEach(function (id) {
      document.getElementById(id).addEventListener("change", renderPickerList);
    });
  ["picker-search", "picker-constituency"]
    .forEach(function (id) {
      document.getElementById(id).addEventListener("input", renderPickerList);
    });
  document.getElementById("picker-close").addEventListener("click", closePicker);
  document.getElementById("picker-cancel").addEventListener("click", closePicker);
  document.getElementById("picker-clear").addEventListener("click", function () {
    var cb = pickerState && pickerState.onSelect;
    closePicker();
    if (cb) cb(null);
  });
  document.getElementById("picker-modal").addEventListener("click", function (e) {
    if (e.target === this) closePicker();
  });

  function renderPreCabinet() {
    state.cabinetLineup = engine.sortCabinetPosts(state.cabinetLineup);
    var lineup = state.cabinetLineup;
    var isHistorical = JSON.stringify(lineup.map(function (e) { return e.post + "|" + e.name; })) ===
      JSON.stringify(engine.sortCabinetPosts(engine.HISTORICAL_CABINET).map(function (e) { return e.post + "|" + e.name; }));
    var effectHtml = cabinetSummaryHtml(lineup, poolEntryForLineup) +
      "<p>" + (isHistorical
        ? "現在の布陣は史実の第1次高市内閣です。"
        : "現在の布陣は史実の内閣とは異なります。") +
      "布陣自体は結果に影響しません（連立相手の判定のみ）。</p>";
    document.getElementById("cabinet-effect").innerHTML = effectHtml;

    var html = '<div class="toolbar"><button id="reset-lineup">史実の第1次高市内閣に戻す</button>' +
      '<span class="meta">「選択」で議員ピッカーから選べます。兼任・特命担当大臣の創設も可能です。</span></div>' +
      "<table><tr><th>ポスト</th><th>大臣</th><th>政党</th><th>特性</th><th></th></tr>";
    lineup.forEach(function (row, i) {
      var pool = row.name ? poolEntryForLineup(row) : null;
      html += "<tr><td>" + esc(row.post) + "</td><td>" +
        (row.name ? "<strong>" + esc(row.name) + "</strong> " : "（空席） ") +
        '<button data-pick-lineup="' + i + '">選択</button></td><td>' +
        (row.name ? partyTag(row.group) : "—") +
        "</td><td>" + (pool ? traitTagHtml(pool.tags) : "") +
        '</td><td><button data-remove-lineup-post="' + i + '">ポスト削除</button></td></tr>';
    });
    html += "</table>" +
      '<div class="toolbar"><input type="text" id="new-lineup-post" ' +
      'placeholder="内閣府特命担当大臣（○○担当）">' +
      '<button id="add-lineup-post">特命担当大臣を創設</button></div>';
    var wrap = document.getElementById("pre-cabinet");
    wrap.innerHTML = html;
    wrap.querySelectorAll("[data-pick-lineup]").forEach(function (b) {
      b.addEventListener("click", function () {
        var i = parseInt(b.dataset.pickLineup, 10);
        openPicker({
          title: state.cabinetLineup[i].post + " を選択",
          pool: memberPool,
          assignments: otherPostsByPerson(state.cabinetLineup, "name", i),
          onSelect: function (chosen) {
            if (!chosen) {
              state.cabinetLineup[i] = { post: state.cabinetLineup[i].post, name: "", group: "ind" };
            } else {
              state.cabinetLineup[i] =
                memberEntryFromPool(state.cabinetLineup[i].post, chosen);
            }
            state.result = null;
            renderPreCabinet(); saveSettings();
          }
        });
      });
    });
    wrap.querySelectorAll("[data-remove-lineup-post]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.cabinetLineup.splice(parseInt(b.dataset.removeLineupPost, 10), 1);
        state.result = null;
        renderPreCabinet(); saveSettings();
      });
    });
    document.getElementById("add-lineup-post").addEventListener("click", function () {
      var input = document.getElementById("new-lineup-post");
      var name = input.value.trim() || "内閣府特命担当大臣";
      if (name.indexOf("特命担当大臣") < 0) name = "内閣府特命担当大臣（" + name + "）";
      state.cabinetLineup.push({ post: name, name: "", group: "ind" });
      state.cabinetLineup = engine.sortCabinetPosts(state.cabinetLineup);
      renderPreCabinet(); saveSettings();
    });
    document.getElementById("reset-lineup").addEventListener("click", function () {
      state.cabinetLineup = engine.sortCabinetPosts(cloneLineup(engine.HISTORICAL_CABINET));
      state.result = null;
      renderPreCabinet(); saveSettings();
    });
  }

  // ---- 首班指名 ----
  // デフォルト投票先の党首。参政党・チームみらい・日本保守党・社民党の
  // 党首は参議院議員のため、指名対象には参院議員も含める（史実の首班
  // 指名でも衆参両院で神谷宗幣・安野貴博らが指名された）。
  var PM_LEADERS = {
    ldp: "高市早苗", chudo: "小川淳也", ishin: "藤田文武",
    kokumin: "玉木雄一郎", sansei: "神谷宗幣", mirai: "安野貴博",
    jcp: "田村智子", reiwa: "奥田ふみよ",
    genzei: "河村たかし", hoshu: "百田尚樹", sdp: "福島みずほ"
  };
  function electedMembers(result) {
    // [{name, house, partyName, caucus, constituency, group, age, wins,
    //   tags, profileKnown, candidateId}] 小選挙区当選＋比例当選
    var list = [], seen = {};
    result.districtResults.forEach(function (dr) {
      if (!dr.winner || seen[dr.winner.id]) return;
      seen[dr.winner.id] = true;
      var info = candidateInfo(dr.winner.id);
      list.push({ name: dr.winner.name, house: "衆",
        partyName: groupById[engine.PARTY_TO_GROUP[dr.winner.party] || "shoha"].name,
        caucus: "", constituency: dr.district.districtName,
        group: engine.PARTY_TO_GROUP[dr.winner.party] || "shoha",
        age: info.age, wins: info.wins, tags: info.tags,
        profileKnown: info.profileKnown,
        candidateId: dr.winner.id });
    });
    Object.keys(result.prWinners).forEach(function (id) {
      if (seen[id]) return;
      seen[id] = true;
      var w = result.prWinners[id];
      var info = candidateInfo(id);
      list.push({ name: w.entry.name, house: "衆",
        partyName: groupById[engine.PARTY_TO_GROUP[w.party] || "shoha"].name,
        caucus: "", constituency: (data.profiles[id] || {}).districtName || "比例単独",
        group: engine.PARTY_TO_GROUP[w.party] || "shoha",
        age: info.age, wins: info.wins, tags: info.tags,
        profileKnown: info.profileKnown,
        candidateId: id });
    });
    return list;
  }
  // 参院の党派別人数。衆院に立候補している参院議員（青山繁晴）の
  // 参院側レコードは数えない（デフォルトで自民100・計246人。
  // 不出馬に切り替えると参院に戻り自民101・計247人）。
  function senateTally() {
    return engine.senateTally(data.senateMembers, state.withdrawn);
  }
  // 首班指名の指名対象: 衆院当選議員＋参議院議員（首相は国会議員から
  // 指名されるため、参院議員の党首も指名できる）。同一人物が衆参
  // 両方に現れないよう、衆院立候補中の参院議員の参院側レコードは除く。
  function nomineeMembers(result) {
    return electedMembers(result).concat(activeSenatePool());
  }
  function defaultPmVotes(result) {
    var nominees = nomineeMembers(result);
    var votes = {};
    GROUPS.forEach(function (g) {
      var mine = nominees.filter(function (m) { return m.group === g.id; });
      if (!mine.length) return;
      var coalitionLeader = (engine.PM_COALITION_DEFAULTS || {})[g.id];
      if (coalitionLeader && nominees.some(function (m) { return m.name === coalitionLeader; })) {
        votes[g.id] = coalitionLeader;
        return;
      }
      var leader = PM_LEADERS[g.id];
      if (leader && mine.some(function (m) { return m.name === leader; })) {
        votes[g.id] = leader;
      } else {
        var houseMine = mine.filter(function (m) { return m.house === "衆"; });
        var pool = houseMine.length ? houseMine : mine;
        pool.sort(function (a, b) {
          var wa = (data.profiles[a.candidateId] || {}).houseWins || a.wins || 0;
          var wb = (data.profiles[b.candidateId] || {}).houseWins || b.wins || 0;
          return wb - wa;
        });
        votes[g.id] = pool[0].name;
      }
    });
    return votes;
  }

  // 首班指名の得票グラフ: 候補者ごとに、投票政党の色で積み上げた横棒。
  // breakdown は engine.pmElection の breakdown1 / runoffBreakdown。
  function pmGraphHtml(title, breakdown, totalSeats, majority) {
    if (!breakdown) return "";
    var names = Object.keys(breakdown).sort(function (a, b) {
      return breakdown[b].total - breakdown[a].total;
    });
    var html = "<h4>" + esc(title) + "（過半数" + majority + "票）</h4>" +
      '<div class="pm-graph">';
    names.forEach(function (name) {
      var row = breakdown[name];
      html += '<div class="pm-graph-row"><span class="pm-graph-name">' + esc(name) +
        '</span><span class="pm-graph-bar">';
      GROUPS.forEach(function (g) {
        var v = row.byParty[g.id];
        if (!v) return;
        var pct = v / totalSeats * 100;
        html += '<span class="pm-graph-seg" title="' + esc(g.name) + " " + v + '票" ' +
          'style="background:' + g.color + ";color:" + (g.text || "#fff") +
          ";width:" + pct + '%">' + (pct >= 4 ? v : "") + "</span>";
      });
      html += '<span class="pm-majority-line" style="left:' +
        (majority / totalSeats * 100) + '%" title="過半数' + majority + '票"></span>';
      html += '</span><span class="pm-graph-total">' + row.total + "票</span></div>";
    });
    html += "</div>";
    return html;
  }

  // 首班指名の計算コンテキスト。首班指名画面の2段（首班指名選挙・組閣）で共有し、
  // 勝者・勝者を指名した政党が組閣段へ引き継がれる。
  function pmContext() {
    var r = runSimulation();
    var elected = electedMembers(r);
    var nominees = nomineeMembers(r);
    var nomineeNames = {};
    nominees.forEach(function (m) { nomineeNames[m.name] = m; });
    var defaults = defaultPmVotes(r);
    GROUPS.forEach(function (g) {
      if (!state.pmVotes[g.id] || !nomineeNames[state.pmVotes[g.id]]) {
        if (defaults[g.id]) state.pmVotes[g.id] = defaults[g.id];
        else delete state.pmVotes[g.id];
      }
    });
    var houseTally = {}, sTally = senateTally();
    GROUPS.forEach(function (g) { houseTally[g.id] = r.tally[g.id].total; });
    var pm = engine.pmElection(houseTally, sTally, state.pmVotes, state.pmRunoffVotes);
    return { result: r, elected: elected, nominees: nominees, houseTally: houseTally, senateTally: sTally, pm: pm };
  }

  function renderPm() {
    var ctx = pmContext();
    var r = ctx.result, elected = ctx.elected, nominees = ctx.nominees;
    var houseTally = ctx.houseTally, sTally = ctx.senateTally, pm = ctx.pm;

    function totalsText(totals) {
      return Object.keys(totals).sort(function (a, b) { return totals[b] - totals[a]; })
        .map(function (n) { return esc(n) + " " + totals[n] + "票"; }).join("／") || "—";
    }
    var html = "<p>政党ごとに投票先候補者を選択できます（衆院当選議員・参議院議員から選択）。" +
      "参議院は衆院立候補中の参院議員を除く" + pm.senate.total +
      "人（過半数" + pm.senate.majority + "票）です。</p>" +
      "<table><tr><th>政党</th><th class='num'>衆議院議席</th><th class='num'>参議院議席</th>" +
      "<th>投票先候補者</th>" +
      (pm.house.decisiveRound === 2 || pm.senate.decisiveRound === 2
        ? "<th>決選投票の投票先（空欄＝第1回と同じ／脱落候補なら棄権）</th>" : "") +
      "</tr>";
    GROUPS.filter(function (g) { return houseTally[g.id] > 0 || sTally[g.id] > 0; })
      .sort(function (a, b) { return houseTally[b.id] - houseTally[a.id]; })
      .forEach(function (g) {
        html += "<tr><td>" + partyTag(g.id) + "</td><td class='num'>" + houseTally[g.id] +
          "</td><td class='num'>" + sTally[g.id] + "</td><td>" +
          (state.pmVotes[g.id] ? "<strong>" + esc(state.pmVotes[g.id]) + "</strong> " : "（未選択） ") +
          '<button data-pick-pm-vote="' + g.id + '">選択</button></td>';
        if (pm.house.decisiveRound === 2 || pm.senate.decisiveRound === 2) {
          html += "<td>" +
            (state.pmRunoffVotes[g.id]
              ? "<strong>" + esc(state.pmRunoffVotes[g.id]) + "</strong> " : "（第1回と同じ） ") +
            '<button data-pick-pm-runoff="' + g.id + '">選択</button></td>';
        }
        html += "</tr>";
      });
    html += "</table>" +
      "<p>衆議院 第1回投票: " + totalsText(pm.house.round1) +
      (pm.house.runoff ? "<br>衆議院 決選投票（" + pm.house.finalists.map(esc).join(" vs ") +
        "）: " + totalsText(pm.house.runoff) : "") +
      "<br>参議院 第1回投票: " + totalsText(pm.senate.round1) +
      (pm.senate.runoff ? "<br>参議院 決選投票（" + pm.senate.finalists.map(esc).join(" vs ") +
        "）: " + totalsText(pm.senate.runoff) : "") +
      "</p><p>首班指名の勝者: <strong>" + esc(pm.winner || "—") + "</strong>" +
      (pm.house.winner !== pm.senate.winner
        ? "（両院で結果が異なるため、憲法の規定により衆議院の議決が優先します）" : "") +
      "<br>勝者を指名した政党（組閣の母体）: " +
      (pm.nominatingParties.length
        ? pm.nominatingParties.map(function (gid) { return partyTag(gid); }).join(" ")
        : "—") + "</p>";
    html += pmGraphHtml("衆議院 第1回投票", pm.house.breakdown1,
        pm.house.total, pm.house.majority) +
      (pm.house.runoffBreakdown
        ? pmGraphHtml("衆議院 決選投票", pm.house.runoffBreakdown,
            pm.house.total, pm.house.majority) : "") +
      pmGraphHtml("参議院 第1回投票", pm.senate.breakdown1,
        pm.senate.total, pm.senate.majority) +
      (pm.senate.runoffBreakdown
        ? pmGraphHtml("参議院 決選投票", pm.senate.runoffBreakdown,
            pm.senate.total, pm.senate.majority) : "") +
      '<p class="meta">棒の色は投票した政党の色、縦線は過半数ラインです。</p>' +
      '<div class="toolbar"><button id="go-formation">組閣へ進む</button></div>';
    var wrap = document.getElementById("pm-vote");
    wrap.innerHTML = html;
    // 首班指名の結果（勝者・指名政党）を同じ画面の下段・組閣へ引き継ぐ
    renderFormation(r, pm, elected);
    document.getElementById("go-formation").addEventListener("click", function () {
      setHash("pm/formation");
      scrollToFormation();
    });
    wrap.querySelectorAll("[data-pick-pm-vote]").forEach(function (b) {
      b.addEventListener("click", function () {
        var gid = b.dataset.pickPmVote;
        openPicker({
          title: groupById[gid].name + " の投票先候補者を選択",
          pool: nominees,
          onSelect: function (chosen) {
            if (chosen) state.pmVotes[gid] = chosen.name;
            else delete state.pmVotes[gid];
            renderPm(); saveSettings();
          }
        });
      });
    });
    wrap.querySelectorAll("[data-pick-pm-runoff]").forEach(function (b) {
      b.addEventListener("click", function () {
        var gid = b.dataset.pickPmRunoff;
        openPicker({
          title: groupById[gid].name + " の決選投票先を選択",
          pool: nominees,
          onSelect: function (chosen) {
            if (chosen) state.pmRunoffVotes[gid] = chosen.name;
            else delete state.pmRunoffVotes[gid];
            renderPm(); saveSettings();
          }
        });
      });
    });

  }

  function scrollToFormation() {
    var stage = document.getElementById("pm-stage-formation");
    if (stage && stage.scrollIntoView) {
      stage.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }
  function renderFormationScreen() {
    var ctx = pmContext();
    renderFormation(ctx.result, ctx.pm, ctx.elected);
  }

  function renderFormation(result, pm, elected) {
    var eligible = {};
    pm.nominatingParties.forEach(function (gid) { eligible[gid] = true; });
    var pool = [];
    elected.forEach(function (m) {
      if (eligible[m.group]) pool.push(m);
    });
    // 参院側は衆院立候補中の参院議員（青山繁晴）のレコードを除く
    // （当選していれば衆院当選議員としてプールに入る）。
    activeSenatePool().forEach(function (m) {
      if (eligible[m.group]) pool.push(m);
    });
    // 勝者が参院議員で母体政党に含まれない場合も首相ポストに置けるよう加える
    if (pm.winner && !pool.some(function (m) { return m.name === pm.winner; })) {
      var winnerEntry = elected.concat(activeSenatePool()).filter(function (m) {
        return m.name === pm.winner;
      })[0];
      if (winnerEntry) pool.push(winnerEntry);
    }
    var poolNames = {};
    pool.forEach(function (m) { poolNames[m.name] = true; });

    if (!state.formationCabinet) {
      // 組閣の初期配置: 基本16ポストのみ（国家公安委員会委員長・内閣府
      // 特命担当大臣・その他の担当大臣は含めない。必要に応じて追加する）。
      // 首相は勝者、解散前内閣の閣僚は再任として引き継ぎ、空いたポストは
      // 専門タグで自動提案する。以後は手動変更を上書きしない
      // （再適用ボタンで明示的に作り直す場合を除く）。
      state.formationCabinet = engine.suggestFormationCabinet({
        winner: pm.winner,
        preCabinet: enrichPreCabinetForFormation(state.cabinetLineup),
        pool: pool,
        nominatingParties: pm.nominatingParties,
        senateCandidateLinks: SENATE_CANDIDATE_LINKS
      });
    }
    state.formationCabinet = engine.sortCabinetPosts(
      engine.normalizeFormationCabinet(state.formationCabinet));
    // 制約外の選択は外す（従来仕様）。画面内IDがある行はIDで判定し、
    // 同名の別人がプールに残っていても制約外として外す。
    // 首相ポストは勝者に合わせる。
    state.formationCabinet.forEach(function (row) {
      if (row.member && !poolEntryInPool(row, pool)) {
        row.member = ""; row.source = ""; row.reason = "";
        delete row.candidateId; delete row.senateId;
      }
      if (row.post === "内閣総理大臣" && pm.winner && poolNames[pm.winner]) {
        var winnerEntry = pool.filter(function (m) {
          return m.name === pm.winner;
        })[0];
        row.member = pm.winner;
        row.source = "winner"; row.reason = "首班指名の勝者";
        if (winnerEntry && winnerEntry.candidateId)
          row.candidateId = winnerEntry.candidateId;
        else delete row.candidateId;
        if (winnerEntry && winnerEntry.senateId)
          row.senateId = winnerEntry.senateId;
        else delete row.senateId;
      }
    });

    var html = "<p>勝者「" + esc(pm.winner || "—") + "」を指名した政党（" +
      (pm.nominatingParties.map(function (gid) { return groupById[gid].name; }).join("・") || "—") +
      "）の当選衆議院議員と参議院議員 " + pool.length + "人から閣僚を選べます。</p>" +
      '<p class="meta">初期配置は自動提案です（再任＝解散前内閣から引き継ぎ、' +
      "自動提案＝専門タグ一致などを優先）。手動変更は上書きされません。</p>" +
      '<div class="toolbar">' +
      '<button id="formation-reapply">自動提案を再適用</button>' +
      '<button id="formation-clear">空欄に戻す（首相以外）</button></div>' +
      cabinetSummaryHtml(state.formationCabinet, function (e) {
        return poolEntryInPool(e, pool);
      }) +
      "<table><tr><th>ポスト</th><th>大臣</th><th>根拠</th><th>特性</th><th></th></tr>";
    state.formationCabinet.forEach(function (row, i) {
      var chosen = poolEntryInPool(row, pool);
      html += "<tr><td>" + esc(row.post) + "</td><td>" +
        (row.member ? "<strong>" + esc(row.member) + "</strong> " : "（空席） ") +
        '<button data-pick-formation="' + i + '">選択</button></td>' +
        "<td>" + (row.member && row.reason
          ? '<span class="formation-source">' + esc(row.reason) + "</span>" : "") +
        "</td><td>" + (chosen ? traitTagHtml(chosen.tags) : "") + "</td>" +
        '<td><button data-remove-formation-post="' + i + '">ポスト削除</button></td></tr>';
    });
    html += "</table>" +
      '<div class="toolbar"><input type="text" id="new-formation-post" ' +
      'placeholder="国家公安委員会委員長／内閣府特命担当大臣（○○担当）など">' +
      '<button id="add-formation-post">ポストを追加</button></div>';
    var wrap = document.getElementById("cabinet-posts");
    wrap.innerHTML = html;
    wrap.querySelectorAll("[data-pick-formation]").forEach(function (b) {
      b.addEventListener("click", function () {
        var i = parseInt(b.dataset.pickFormation, 10);
        openPicker({
          title: state.formationCabinet[i].post + " を選択",
          pool: pool,
          assignments: otherPostsByPerson(state.formationCabinet, "member", i),
          onSelect: function (chosen) {
            var row = state.formationCabinet[i];
            row.member = chosen ? chosen.name : "";
            row.source = chosen ? "manual" : "";
            row.reason = chosen ? "手動選択" : "";
            // 画面内ID（設定保存時は氏名のみに落とす）
            if (chosen && chosen.candidateId)
              row.candidateId = chosen.candidateId;
            else delete row.candidateId;
            if (chosen && chosen.senateId) row.senateId = chosen.senateId;
            else delete row.senateId;
            renderFormationScreen(); saveSettings();
          }
        });
      });
    });
    wrap.querySelectorAll("[data-remove-formation-post]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.formationCabinet.splice(parseInt(b.dataset.removeFormationPost, 10), 1);
        renderFormationScreen(); saveSettings();
      });
    });
    document.getElementById("add-formation-post").addEventListener("click", function () {
      var input = document.getElementById("new-formation-post");
      var name = input.value.trim() || "内閣府特命担当大臣";
      if (name.indexOf("大臣") < 0 && name.indexOf("委員長") < 0) {
        name = "内閣府特命担当大臣（" + name + "）";
      }
      state.formationCabinet.push({ post: name, member: "", source: "", reason: "" });
      state.formationCabinet = engine.sortCabinetPosts(state.formationCabinet);
      renderFormationScreen(); saveSettings();
    });
    document.getElementById("formation-reapply").addEventListener("click", function () {
      // 現在のポスト構成（追加ポスト含む）に対して初期配置を作り直す。
      // 明示的な操作なので手動配置も置き換わる。追加ポストにも根拠表示付きで適用する。
      state.formationCabinet = engine.suggestFormationCabinet({
        posts: state.formationCabinet.map(function (row) { return row.post; }),
        winner: pm.winner,
        preCabinet: enrichPreCabinetForFormation(state.cabinetLineup),
        pool: pool,
        nominatingParties: pm.nominatingParties,
        senateCandidateLinks: SENATE_CANDIDATE_LINKS
      });
      renderFormationScreen(); saveSettings();
    });
    document.getElementById("formation-clear").addEventListener("click", function () {
      state.formationCabinet = engine.clearFormationCabinet(
        state.formationCabinet, pm.winner);
      renderFormationScreen(); saveSettings();
    });
  }

  renderPreCabinet();
  bindSettings();
  showScreenFromHash(); // ディープリンク（#support、#results、#formation など）
})();
