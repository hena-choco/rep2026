/* 2026衆議院議員選挙シミュレーター - 開票速報の演出ロジック
 * ブラウザ (window.SimCounting) と Node (module.exports) の両方で使える純ロジック。
 *
 * エンジン (engine.js) の確定結果を受け取り、20:00 投票締め切りからの
 * 「当選確実」の確定順序・時刻、議席ボードの段階集計、速報テロップ文面を生成する。
 * 演出は結果を一切変えない: 全イベントを消化した集計はエンジンの tally と必ず一致する。
 *
 * 確定タイミングの決め方（決定的・乱数なし）:
 *   小選挙区は次点の惜敗率（接戦度）で決まる。大差の選挙区は 20:00 直後に
 *   当選確実が出て、惜敗率 95% 超の接戦区は深夜までもつれる。
 *   比例ブロックは定数の大きいブロックほど遅く確定する。
 */
(function (global) {
  "use strict";

  // 注目候補（党首級・現職閣僚）。氏名で候補者データと照合する。
  var NOTABLE = {
    "高市早苗": "首相",
    "野田佳彦": "中道改革連合共同代表",
    "斉藤鉄夫": "中道改革連合共同代表",
    "藤田文武": "日本維新の会共同代表",
    "玉木雄一郎": "国民民主党代表",
    "田村智子": "共産党委員長",
    "大石あきこ": "れいわ新選組共同代表",
    "河村たかし": "減税日本・ゆうこく連合共同代表",
    "林芳正": "総務大臣",
    "茂木敏充": "外務大臣",
    "松本洋平": "文部科学大臣",
    "上野賢一郎": "厚生労働大臣",
    "鈴木憲和": "農林水産大臣",
    "赤沢亮正": "経済産業大臣",
    "金子恭之": "国土交通大臣",
    "石原宏高": "環境大臣",
    "小泉進次郎": "防衛大臣",
    "木原稔": "官房長官",
    "松本尚": "デジタル大臣",
    "赤間二郎": "国家公安委員長",
    "平口洋": "法務大臣",
    "安住淳": "中道改革連合共同幹事長",
    "小沢一郎": "元自由党代表",
    "岡田克也": "元副総理",
    "枝野幸男": "元立憲民主党代表",
    "石破茂": "前首相",
    "岸田文雄": "元首相",
    "菅義偉": "元首相"
  };
  var MINISTER_ROLES = /大臣|首相|副総理|官房長官|国家公安委員長/;

  function hashCode(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  // 20:00 からの経過分 -> "21:35" 形式（24時以降は 25:10 のように表記）
  function clockLabel(minute) {
    var total = 20 * 60 + Math.floor(minute);
    var h = Math.floor(total / 60), m = total % 60;
    return h + ":" + (m < 10 ? "0" : "") + m;
  }

  // 小選挙区の確定時刻（20:00からの経過分）
  function districtCallMinute(dr) {
    var top = dr.rows[0], second = dr.rows[1];
    var seki = second && top.share > 0 ? second.share / top.share : 0; // 0..1
    var t = 2 + 300 * Math.pow(seki, 6);
    t += (hashCode(dr.district.districtId) % 13) * (0.3 + seki); // 決定的なばらつき
    return Math.min(Math.round(t), 340); // 最遅 1:40
  }

  // 比例ブロックの確定時刻（定数が大きいほど遅い）
  function blockCallMinute(block) {
    var t = 105 + block.seats * 5 + (hashCode(block.id) % 11);
    return Math.min(Math.round(t), 330);
  }

  // 確定時点の開票率（%）の目安
  function countingRate(minute) {
    return Math.min(100, Math.round(4 + 96 * (1 - Math.exp(-minute / 130))));
  }

  /**
   * result: engine.simulate() の戻り値
   * engine: SimEngine（表示区分の参照用）
   * 戻り値: { events, finalMinute, totalSeats }
   *   events: [{minute, type:"district"|"pr", districtResult?, blockResult?,
   *             seats:{groupId:加算議席}, tickers:[文面...]}] 時刻順
   *   先頭に minute=0 の開始イベント（締め切りテロップ）が入る。
   */
  function buildTimeline(result, engine) {
    var GROUPS = engine.DISPLAY_GROUPS;
    var groupName = {};
    GROUPS.forEach(function (g) { groupName[g.id] = g.name; });
    function groupOf(party) { return engine.PARTY_TO_GROUP[party] || "shoha"; }

    // 注目候補の最終当落（小選挙区/比例復活/落選）を引く
    var notableByName = {};
    result.districtResults.forEach(function (dr) {
      dr.rows.forEach(function (r) {
        if (NOTABLE[r.candidate.name]) {
          notableByName[r.candidate.name] = {
            candidate: r.candidate, districtResult: dr,
            smdWon: dr.winner && dr.winner.id === r.candidate.id,
            prWon: !!result.prWinners[r.candidate.id]
          };
        }
      });
    });
    // 比例単独の注目候補（山口那津男・鈴木宗男など）
    Object.keys(result.prWinners).forEach(function (id) {
      var e = result.prWinners[id].entry;
      if (e && NOTABLE[e.name] && !notableByName[e.name]) {
        notableByName[e.name] = {
          candidate: { id: id, name: e.name, party: result.prWinners[id].party },
          districtResult: null, smdWon: false, prWon: true,
          prBlock: result.prWinners[id].block
        };
      }
    });

    var events = [];
    result.districtResults.forEach(function (dr) {
      if (!dr.winner) return;
      var seats = {};
      seats[groupOf(dr.winner.party)] = 1;
      events.push({
        minute: districtCallMinute(dr), type: "district",
        districtResult: dr, seats: seats, tickers: []
      });
    });
    result.blockResults.forEach(function (br) {
      var seats = {};
      Object.keys(br.partyResults).forEach(function (p) {
        // 当選者数で加算する（名簿上限付き配分のため配分議席数と一致する）
        var n = br.partyResults[p].winners.length;
        if (n > 0) seats[groupOf(p)] = (seats[groupOf(p)] || 0) + n;
      });
      events.push({
        minute: blockCallMinute(br.block), type: "pr",
        blockResult: br, seats: seats, tickers: []
      });
    });
    events.sort(function (a, b) {
      return a.minute - b.minute || (a.type < b.type ? -1 : 1);
    });

    var totalSeats = GROUPS.reduce(function (a, g) { return a + result.tally[g.id].total; }, 0);
    var finalMinute = events.length ? events[events.length - 1].minute : 0;

    // ---- テロップ生成（累計議席を追いながら閾値の跨ぎを検出）----
    var cum = {};
    GROUPS.forEach(function (g) { cum[g.id] = 0; });
    var called = 0;
    var fired = {};
    function once(key, ev, text) {
      if (fired[key]) return;
      fired[key] = true;
      ev.tickers.push(text);
    }

    var start = { minute: 0, type: "start", seats: {}, tickers: [
      "投票締め切り　開票が始まりました",
      "注目は自民単独で過半数233議席・3分の2の310議席に届くか、中道改革連合は議席を守れるか"
    ] };
    var ministerLosses = 0;

    events.forEach(function (ev, idx) {
      Object.keys(ev.seats).forEach(function (g) { cum[g] += ev.seats[g]; called += ev.seats[g]; });
      var remaining = totalSeats - called;

      // 注目候補の当落
      if (ev.type === "district") {
        var dr = ev.districtResult;
        dr.rows.forEach(function (r) {
          var role = NOTABLE[r.candidate.name];
          if (!role) return;
          var info = notableByName[r.candidate.name];
          if (info.smdWon) {
            ev.tickers.push(role + "・" + r.candidate.name + "氏（" + groupName[groupOf(r.candidate.party)] +
              "）、" + dr.district.districtName + "で当選確実");
          } else if (!info.prWon) {
            ev.tickers.push(role + "・" + r.candidate.name + "氏（" + groupName[groupOf(r.candidate.party)] +
              "）、" + dr.district.districtName + "で落選確実");
            if (MINISTER_ROLES.test(role)) {
              ministerLosses++;
              ev.tickers.push("現職閣僚の落選はこれで" + ministerLosses + "人目");
            }
          } else {
            ev.tickers.push(role + "・" + r.candidate.name + "氏、" + dr.district.districtName +
              "で敗れるも比例復活の可能性");
          }
        });
      } else if (ev.type === "pr") {
        var br = ev.blockResult;
        Object.keys(br.partyResults).forEach(function (p) {
          br.partyResults[p].winners.forEach(function (e) {
            var role = NOTABLE[e.name];
            if (!role) return;
            var info = notableByName[e.name];
            if (info && !info.smdWon) {
              ev.tickers.push(role + "・" + e.name + "氏、" + br.block.name + "ブロックで比例当選確実");
            }
          });
        });
        ev.tickers.push("比例" + br.block.name + "ブロックの議席配分が確定");
      }

      // 議席ライン
      GROUPS.forEach(function (g) {
        if (cum[g.id] >= 233) once("maj-" + g.id, ev, groupName[g.id] + "、単独過半数233議席を確保");
        if (cum[g.id] >= 310) once("super-" + g.id, ev, groupName[g.id] + "、3分の2の310議席を確保");
      });
      if (cum.ldp + cum.ishin >= 233)
        once("ji-233", ev, "自維両党で過半数233議席を確保　政権維持へ");
      if (cum.ldp + cum.ishin >= 310)
        once("ji-310", ev, "自維両党で3分の2の310議席を確保");
      if (cum.chudo >= 50) once("chudo-50", ev, "中道改革連合、50議席に到達");
      // 野党第一党争い（中道 vs 維新・国民）が数学的に決着した時点
      if (cum.chudo > cum.ishin + remaining && cum.chudo > cum.kokumin + remaining)
        once("opp-chudo", ev, "中道改革連合、野党第一党が確実に");
      // 定期の情勢テロップ（約45分ごと）
      var next = events[idx + 1];
      if (Math.floor(ev.minute / 45) !== Math.floor((next ? next.minute : ev.minute + 45) / 45) && remaining > 0) {
        var top = GROUPS.slice().sort(function (a, b) { return cum[b.id] - cum[a.id]; })
          .filter(function (g) { return cum[g.id] > 0; }).slice(0, 4)
          .map(function (g) { return groupName[g.id] + cum[g.id]; }).join("・");
        ev.tickers.push(clockLabel(ev.minute) + "現在　開票率約" + countingRate(ev.minute) +
          "%　確定議席 " + top + "（残り" + remaining + "議席）");
      }
    });

    var last = events[events.length - 1];
    if (last) {
      var finalTop = GROUPS.slice().sort(function (a, b) {
        return result.tally[b.id].total - result.tally[a.id].total;
      }).filter(function (g) { return result.tally[g.id].total > 0; })
        .map(function (g) { return groupName[g.id] + result.tally[g.id].total; }).join("・");
      last.tickers.push("全" + totalSeats + "議席が確定　" + finalTop);
      if (ministerLosses > 0)
        last.tickers.push("現職閣僚の落選は" + ministerLosses + "人");
    }

    return { events: [start].concat(events), finalMinute: finalMinute, totalSeats: totalSeats };
  }

  // minute 時点までの累計議席（表示区分ごと）と確定済みイベント数
  function tallyAt(timeline, minute, engine) {
    var cum = {};
    engine.DISPLAY_GROUPS.forEach(function (g) { cum[g.id] = 0; });
    var calledDistricts = 0, calledBlocks = 0, seats = 0;
    timeline.events.forEach(function (ev) {
      if (ev.minute > minute) return;
      Object.keys(ev.seats).forEach(function (g) { cum[g] += ev.seats[g]; seats += ev.seats[g]; });
      if (ev.type === "district") calledDistricts++;
      if (ev.type === "pr") calledBlocks++;
    });
    return { tally: cum, seats: seats, calledDistricts: calledDistricts, calledBlocks: calledBlocks };
  }

  // 比例ブロック表示用サマリー: ブロックごとに定数分のセル（当選者）と
  // 政党別配分議席・得票率を返す。セル総数は比例定数176と一致する。
  function prBlockSummary(result, engine) {
    return result.blockResults.map(function (br) {
      var cells = [];
      var parties = Object.keys(br.partyResults).map(function (party) {
        var pr = br.partyResults[party];
        return {
          party: party,
          group: engine.PARTY_TO_GROUP[party] || "shoha",
          seats: pr.seats,
          winnerCount: pr.winners.length,
          votesShare: pr.votesShare,
          winners: pr.winners
        };
      }).sort(function (a, b) { return b.seats - a.seats || b.votesShare - a.votesShare; });
      parties.forEach(function (pr) {
        pr.winners.forEach(function (e) {
          cells.push({ name: e.name, candidateId: e.candidateId, party: pr.party, group: pr.group });
        });
      });
      // 全党合計の候補者数が定数に満たない極端な場合のみ、不足分を空席セルで埋める
      while (cells.length < br.block.seats) cells.push(null);
      return {
        block: br.block, seats: br.block.seats, cells: cells,
        parties: parties, callMinute: blockCallMinute(br.block)
      };
    });
  }

  var api = {
    NOTABLE: NOTABLE,
    clockLabel: clockLabel,
    districtCallMinute: districtCallMinute,
    blockCallMinute: blockCallMinute,
    countingRate: countingRate,
    buildTimeline: buildTimeline,
    tallyAt: tallyAt,
    prBlockSummary: prBlockSummary
  };
  global.SimCounting = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
