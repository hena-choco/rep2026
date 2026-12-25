/* 2026衆議院議員選挙シミュレーター - 開票エンジン
 * ブラウザ (window.SimEngine) と Node (module.exports) の両方で使える。
 * 2017年版エンジンをモデルに、2026年（第51回、定数465）仕様へ調整。
 *
 * 得票モデル（史実校正済み）:
 *   候補者の予測得票率 = 選挙区の政党基礎票 × 候補者補正 × 得票倍率
 *   得票倍率 = 固定票割合 + 浮動票割合 × 支持率変化率
 *     （固定票は「絶対に動かない票」ではなく、一般的な支持率変動に対して
 *       動きにくい票（組織動員・支持習慣・地域/候補者関係・強い帰属意識）を
 *       指す。固定票割合は仮定値で、政党ごとに支持率・政策画面で変更可能。
 *       諸派は集約される党派ごと、無所属の小選挙区候補は候補者ごとに設定でき、
 *       比例の無所属はグループ値を使う。
 *       支持率変化率1.0では固定票割合によらず得票倍率1.0となり、
 *       史実再現が維持される）
 *   政党基礎票 = その選挙区の当該政党の史実候補の baseSupport ÷ その候補の補正係数
 *   → 史実どおりの配置・支持率無変更では予測 = 史実得票率となり、結果が完全再現される。
 *   政党がその選挙区に候補を立てていなかった場合は、比例ブロックの政党得票率
 *   (blocks2026.baseShares) を政党基礎票の推計値とする。
 *
 * 候補者調整での票の配分（イデオロギー別自動配分）:
 *   小選挙区候補者が不出馬になると、その予測得票率は同じ選挙区の残りの
 *   候補者全員へ、思想座標の近さに応じた配分率で自動配分される。
 *   各残存候補への重みは従来の移転率式で求める。思想座標（4軸、各-5〜+5。
 *   公約に基づく暫定評価で、支持率・政策画面で変更可能）の距離から
 *     重み = 5 + 70 × exp(-(距離÷5)²)（%）、距離は4軸差のRMS。
 *   連立相手・推薦関係なら+15（上限85）、同政党内は90、
 *   無所属・諸派が関わる場合は一律30。
 *   自動配分は合計80%を上限とし、最低20%は棄権・白票として消す。
 *   重みの合計が80%を超える場合は配分比率を保ったまま比例縮小して
 *   合計80%とし、合計が80%以下の場合はそのまま配分して残りを棄権・
 *   白票として消す（例: 重み合計60%なら配分合計60%・棄権40%）。
 *   配分先ごとに手動調整もでき（合計100%まで、一本化も可能）、手動配分は
 *   思想座標の変更で上書きされない。自動配分のままなら座標変更に追従する。
 *   複数候補が撤退した場合はそれぞれ独立に配分して合算する。
 *   配分先が後から不出馬になった場合、自動配分は残存候補で再計算する
 *   （上限80%を適用。重み合計が80%超なら再正規化され、80%以下なら
 *   残存候補の配分率は変わらず、その分は棄権になる）。手動配分は
 *   再正規化せず、その分は棄権扱いになる。
 *
 * 候補者補正係数 correction(candidate, profile):
 *   1.00 を基準に、現職(前)+0.08 / 元職(元)+0.04、当選回数×0.01 (上限10回)、
 *   地方経験タグ数×0.02 (上限3)、推薦支持あり+0.05、
 *   略歴に「大臣」「首相」を含む場合+0.06。
 *   これは候補者本人の選挙区得票への補正であり、史実再現の校正を維持するため残す。
 *
 * 内閣布陣は選挙結果に影響しない。閣僚を単一の数値で評価することはせず、
 * 布陣への評価は支持率スライダーで利用者が表現する。閣僚候補の人物像は
 * 略歴から抽出した特性タグ（traitTags）と、内閣の構成サマリー
 * （cabinetSummary、人数・平均年齢などの事実のみ）で示す。
 */
(function (global) {
  "use strict";

  // 政党カラーは指定色に統一（背景が政党カラーの要素の文字色は全政党 #fff）
  var DISPLAY_GROUPS = [
    { id: "ldp", name: "自民党", color: "#BD2C40", text: "#fff" },
    { id: "chudo", name: "中道改革連合", color: "#016FB5", text: "#fff" },
    { id: "ishin", name: "日本維新の会", color: "#8BC34A", text: "#fff" },
    { id: "kokumin", name: "国民民主党", color: "#ECB73F", text: "#fff" },
    { id: "sansei", name: "参政党", color: "#f56e28", text: "#fff" },
    { id: "mirai", name: "チームみらい", color: "#66FFCC", text: "#fff" },
    { id: "jcp", name: "共産党", color: "#7957DA", text: "#fff" },
    { id: "reiwa", name: "れいわ新選組", color: "#E5007F", text: "#fff" },
    { id: "genzei", name: "減税日本・ゆうこく連合", color: "#18378A", text: "#fff" },
    { id: "hoshu", name: "日本保守党", color: "#367CD1", text: "#fff" },
    { id: "sdp", name: "社民党", color: "#4FC3F7", text: "#fff" },
    { id: "shoha", name: "諸派", color: "#757575", text: "#fff" },
    { id: "ind", name: "無所属", color: "#BDBDBD", text: "#fff" }
  ];
  // 政党コード -> 表示区分
  var PARTY_TO_GROUP = {
    ldp: "ldp", chudo: "chudo", ishin: "ishin", kokumin: "kokumin",
    sansei: "sansei", mirai: "mirai", jcp: "jcp", reiwa: "reiwa",
    genzei: "genzei", hoshu: "hoshu", sdp: "sdp",
    cdp: "chudo", komei: "chudo",
    yamato: "shoha", saisei: "shoha", seihei: "shoha",
    ichibanboshi: "shoha", kakuyugo: "shoha", miraishinpo: "shoha",
    nihonjiyu: "shoha", mushozokurengo: "shoha", shinnoto: "shoha",
    anraku: "shoha", other: "shoha", ind: "ind"
  };

  // 首班指名のデフォルト投票先（連立相手は連立の首相候補を指名する）。
  // 2026年は自民党・日本維新の会の連立で、維新も高市早苗を指名した。
  var PM_COALITION_DEFAULTS = { ishin: "高市早苗" };

  // ---- 固定票・浮動票（仮定値。支持率・政策画面で政党ごとに変更可能）----
  // 固定票は「絶対に動かない票」ではなく、一般的な支持率変動に対して
  // 動きにくい票（組織動員・支持習慣・地域/候補者関係・強い帰属意識）を指す。
  // 表示区分ごとの固定票割合（%）。残りが浮動票割合で、支持率変化率に連動する。
  // 得票倍率 = 固定票割合 + 浮動票割合 × 支持率変化率 のため、
  // 支持率変化率1.0（無変更）では割合によらず基礎票どおりになる。
  // shoha / ind はグループ値で、諸派は党派別・無所属の小選挙区候補は
  // 候補者別の値が優先される（ind グループ値は比例の無所属に使う）。
  var DEFAULT_FIXED_VOTE_SHARES = {
    ldp: 50, chudo: 45, ishin: 35, kokumin: 30, sansei: 25, mirai: 15,
    jcp: 70, reiwa: 30, genzei: 40, hoshu: 35, sdp: 60, shoha: 50, ind: 70
  };
  // 諸派に集約される党派（政党コード）。
  var SHOHA_PARTIES = [
    { id: "yamato", name: "日本大和党" },
    { id: "saisei", name: "再生の道" },
    { id: "seihei", name: "世界平和党" },
    { id: "ichibanboshi", name: "一番星" },
    { id: "kakuyugo", name: "核融合党" },
    { id: "miraishinpo", name: "未来進歩党" },
    { id: "nihonjiyu", name: "日本自由党" },
    { id: "mushozokurengo", name: "無所属連合" },
    { id: "shinnoto", name: "心の党" },
    { id: "anraku", name: "安楽死制度を考える会" },
    { id: "other", name: "諸派（その他）" }
  ];
  // 諸派の党派別固定票割合の初期値（%・仮定値）。
  var DEFAULT_SHOHA_FIXED_VOTE_SHARES = {
    yamato: 50, saisei: 30, seihei: 50, ichibanboshi: 50, kakuyugo: 30,
    miraishinpo: 30, nihonjiyu: 40, mushozokurengo: 30, shinnoto: 50,
    anraku: 40, other: 50
  };
  // 無所属の小選挙区候補の固定票割合の初期値（%・仮定値。候補者調整画面で
  // 候補者ごとに変更可能）。新・前・元で分ける:
  //   現職70 … 史実候補の「前」（解散時点の衆議院議員）
  //   前職60 … 新規擁立候補の「前」（前職として擁立する想定）
  //   元職55 … 「元」
  //   新人40 … 「新」
  var INDEPENDENT_FIXED_VOTE_SHARE_DEFAULTS = {
    incumbent: 70, previous: 60, former: 55, newcomer: 40
  };
  // 設定バージョン6以前の固定票割合の初期値（移行判定用）。
  // 旧設定で初期値のままだった項目は新しい初期値へ移行し、
  // 利用者が変更した項目はその値を保持する。
  var LEGACY_FIXED_VOTE_SHARES_V6 = {
    ldp: 50, chudo: 45, ishin: 35, kokumin: 30, sansei: 25, mirai: 15,
    jcp: 70, reiwa: 30, genzei: 40, hoshu: 35, sdp: 60, shoha: 50, ind: 70
  };

  // ---- 思想座標（公約に基づく暫定評価。支持率・政策画面で政党ごとに変更可能）----
  // 4軸とも -5〜+5。無所属・諸派は座標を持たない（移転率は一律30%）。
  var IDEOLOGY_AXES = [
    { id: "economy", name: "経済", negative: "市場重視", positive: "再分配" },
    { id: "constitution", name: "安全保障", negative: "護憲", positive: "改憲" },
    { id: "society", name: "価値観", negative: "保守", positive: "リベラル" },
    { id: "energy", name: "エネルギー", negative: "原発推進", positive: "脱原発" }
  ];
  // 表示区分 -> [経済, 安全保障, 価値観, エネルギー]
  // エネルギー軸（-5=原発推進、+5=脱原発）の初期値も暫定評価。
  var DEFAULT_IDEOLOGY_COORDS = {
    ldp: [0, 5, -3, -4],
    chudo: [2, -2, 3, 0],
    ishin: [-2, 4, -2, -3],
    kokumin: [1, 1, 0, -3],
    sansei: [0, 4, -5, -2],
    mirai: [-2, 0, 4, 2],
    jcp: [5, -5, 4, 5],
    reiwa: [5, -5, 5, 5],
    genzei: [-2, 4, -4, -3],
    hoshu: [-2, 5, -5, -5],
    sdp: [4, -5, 5, 5]
  };

  // 連立相手のデフォルト（史実の自民＋維新）。UIからは解散前内閣に閣僚を
  // 出している政党同士の組み合わせが coalitionPairs として渡される。
  var DEFAULT_COALITION_PAIRS = [["ldp", "ishin"]];

  // 自動配分の合計の上限（%）。残り（最低20%）は棄権・白票になる。
  // 手動配分には適用せず、合計100%まで配分できる。
  var AUTO_DISTRIBUTION_CAP = 80;

  // 候補者プロフィールの推薦・支持表記（例: "公明", "共産/社民"）と表示区分の対応。
  var RECOMMENDATION_ALIASES = {
    ldp: ["自民"], chudo: ["中道", "立憲", "公明"], ishin: ["維新"],
    kokumin: ["国民"], sansei: ["参政"], mirai: ["みらい"],
    jcp: ["共産"], reiwa: ["れいわ"], genzei: ["減税", "ゆうこく"],
    hoshu: ["保守"], sdp: ["社民"],
    shoha: [], ind: []
  };
  // 政党単位の推薦関係（推薦する側 -> 推薦される側。方向あり）。
  // 2026年は自民・維新の連立関係を推薦関係としても扱う。
  var RECOMMENDATION_PAIRS = [
    ["ishin", "ldp"], ["ldp", "ishin"]
  ];

  function groupOf(party) {
    return PARTY_TO_GROUP[party] || party || "shoha";
  }
  function clampNumber(v, min, max, fallback) {
    return typeof v === "number" && isFinite(v)
      ? Math.min(max, Math.max(min, v)) : fallback;
  }
  function isValidShare(v) {
    return typeof v === "number" && isFinite(v);
  }
  // 固定票割合（%）。overrides は表示区分 -> %、
  // shohaOverrides は諸派の政党コード -> %。不正値は初期値に落とす。
  // 諸派の党派は、党派別設定 > 諸派グループ設定（旧形式互換）>
  // 党派別初期値 > グループ初期値 の順で決まる。
  function fixedVoteShare(party, overrides, shohaOverrides) {
    var g = groupOf(party);
    if (g === "shoha" && party !== "shoha") {
      if (shohaOverrides && isValidShare(shohaOverrides[party])) {
        return clampNumber(shohaOverrides[party], 0, 100, 50);
      }
      if (overrides && isValidShare(overrides.shoha)) {
        return clampNumber(overrides.shoha, 0, 100, 50);
      }
      if (isValidShare(DEFAULT_SHOHA_FIXED_VOTE_SHARES[party])) {
        return DEFAULT_SHOHA_FIXED_VOTE_SHARES[party];
      }
    }
    var fallback = typeof DEFAULT_FIXED_VOTE_SHARES[g] === "number"
      ? DEFAULT_FIXED_VOTE_SHARES[g] : 50;
    return clampNumber(overrides && overrides[g], 0, 100, fallback);
  }
  // 無所属の小選挙区候補の固定票割合の初期値（%・仮定値）。
  // candidate: {status, isExtra}。史実候補の「前」は解散時点の現職（70）、
  // 新規擁立候補の「前」は前職（60）として扱う。
  function independentFixedVoteShareDefault(candidate) {
    var status = candidate && candidate.status;
    if (status === "現" || status === "現職") {
      return INDEPENDENT_FIXED_VOTE_SHARE_DEFAULTS.incumbent;
    }
    if (status === "前") {
      return candidate.isExtra
        ? INDEPENDENT_FIXED_VOTE_SHARE_DEFAULTS.previous
        : INDEPENDENT_FIXED_VOTE_SHARE_DEFAULTS.incumbent;
    }
    if (status === "前職") return INDEPENDENT_FIXED_VOTE_SHARE_DEFAULTS.previous;
    if (status === "元" || status === "元職") {
      return INDEPENDENT_FIXED_VOTE_SHARE_DEFAULTS.former;
    }
    if (status === "新" || status === "新人") {
      return INDEPENDENT_FIXED_VOTE_SHARE_DEFAULTS.newcomer;
    }
    return DEFAULT_FIXED_VOTE_SHARES.ind;
  }
  // 候補者単位の固定票割合（%）。candidate: {id, party, status, isExtra}
  // （party は実効政党）。settings: {fixedVoteShares, shohaFixedVoteShares,
  // independentFixedVoteShares}。無所属は候補者別設定があればそれを、
  // なければ新・前・元による初期値を使う。それ以外は政党（諸派は党派）別。
  function candidateFixedVoteShare(candidate, settings) {
    settings = settings || {};
    if (candidate && groupOf(candidate.party) === "ind") {
      var overrides = settings.independentFixedVoteShares;
      if (overrides && isValidShare(overrides[candidate.id])) {
        return clampNumber(overrides[candidate.id], 0, 100,
          independentFixedVoteShareDefault(candidate));
      }
      return independentFixedVoteShareDefault(candidate);
    }
    return fixedVoteShare(candidate && candidate.party,
      settings.fixedVoteShares, settings.shohaFixedVoteShares);
  }
  // 支持率変化率と固定票割合から得票倍率を求める。
  // 変化率1.0では固定票割合によらず1.0（史実再現）。
  function effectiveSupportFactor(party, changeRate, fixedVoteShares, shohaFixedVoteShares) {
    var rate = typeof changeRate === "number" && isFinite(changeRate) ? changeRate : 1.0;
    var fixed = fixedVoteShare(party, fixedVoteShares, shohaFixedVoteShares) / 100;
    return fixed + (1 - fixed) * rate;
  }
  // 候補者単位の得票倍率（無所属は候補者別の固定票割合で計算する）。
  function candidateEffectiveSupportFactor(candidate, changeRate, settings) {
    var rate = typeof changeRate === "number" && isFinite(changeRate) ? changeRate : 1.0;
    var fixed = candidateFixedVoteShare(candidate, settings) / 100;
    return fixed + (1 - fixed) * rate;
  }
  /**
   * 設定オブジェクトから固定票割合まわりを取り出し、正規化する
   * （設定の保存・読み込み用。version 7で諸派の党派別・無所属の候補者別を追加）。
   * - version 6以前: 固定票割合が旧初期値のままの項目は新しい初期値へ移行し、
   *   利用者が変更した項目は保持する。諸派グループ値を変更していた場合は
   *   その値を全党派の出発点とする。無所属の候補者別設定はないため空になる。
   * - version 5以前（固定票割合自体がない）: 全項目が新しい初期値になる。
   * - 不正値は初期値・範囲内に落とす。
   * 戻り値: {fixedVoteShares, shohaFixedVoteShares, independentFixedVoteShares}
   */
  function normalizeFixedVoteSettings(settings) {
    settings = settings || {};
    var legacy = !(typeof settings.version === "number" && settings.version >= 7);
    var src = settings.fixedVoteShares || {};
    var fixedVoteShares = {};
    DISPLAY_GROUPS.forEach(function (g) {
      var v = src[g.id];
      if (isValidShare(v) &&
          !(legacy && v === LEGACY_FIXED_VOTE_SHARES_V6[g.id])) {
        fixedVoteShares[g.id] = clampNumber(v, 0, 100, DEFAULT_FIXED_VOTE_SHARES[g.id]);
      } else {
        fixedVoteShares[g.id] = DEFAULT_FIXED_VOTE_SHARES[g.id];
      }
    });
    var shohaSrc = settings.shohaFixedVoteShares || {};
    // 旧設定で諸派グループ値を変更していた場合は全党派へ引き継ぐ
    var legacyShoha = legacy && isValidShare(src.shoha) &&
      src.shoha !== LEGACY_FIXED_VOTE_SHARES_V6.shoha
      ? clampNumber(src.shoha, 0, 100, 50) : null;
    var shohaFixedVoteShares = {};
    SHOHA_PARTIES.forEach(function (p) {
      var v = shohaSrc[p.id];
      if (isValidShare(v)) {
        shohaFixedVoteShares[p.id] = clampNumber(v, 0, 100,
          DEFAULT_SHOHA_FIXED_VOTE_SHARES[p.id]);
      } else if (legacyShoha !== null) {
        shohaFixedVoteShares[p.id] = legacyShoha;
      } else {
        shohaFixedVoteShares[p.id] = DEFAULT_SHOHA_FIXED_VOTE_SHARES[p.id];
      }
    });
    var independentFixedVoteShares = {};
    var indSrc = settings.independentFixedVoteShares;
    if (indSrc && typeof indSrc === "object") {
      Object.keys(indSrc).forEach(function (id) {
        if (isValidShare(indSrc[id])) {
          independentFixedVoteShares[id] = clampNumber(indSrc[id], 0, 100, 50);
        }
      });
    }
    return {
      fixedVoteShares: fixedVoteShares,
      shohaFixedVoteShares: shohaFixedVoteShares,
      independentFixedVoteShares: independentFixedVoteShares
    };
  }
  // 思想座標（4要素の配列）。overrides は表示区分 -> 配列。
  // 旧設定の5要素配列は、2番目の要素を除いて読み込む。
  // version 10以前の4要素配列は旧順序のため、2番目の要素を除き、
  // エネルギー軸に初期値を補う。座標のない区分（無所属・諸派）は null。
  function ideologyCoords(party, overrides, version) {
    var g = groupOf(party);
    var raw = overrides && Array.isArray(overrides[g]) ? overrides[g] : null;
    var src = raw || DEFAULT_IDEOLOGY_COORDS[g];
    if (!src) return null;
    if (raw && raw.length >= 5) {
      src = [raw[0], raw[2], raw[3], raw[4]];
    } else if (raw && raw.length === 4 &&
        typeof version === "number" && version <= 10) {
      var energyDefault = DEFAULT_IDEOLOGY_COORDS[g]
        ? DEFAULT_IDEOLOGY_COORDS[g][3] : 0;
      src = [raw[0], raw[2], raw[3], energyDefault];
    }
    var out = [];
    for (var i = 0; i < IDEOLOGY_AXES.length; i++) {
      var dflt = DEFAULT_IDEOLOGY_COORDS[g] ? DEFAULT_IDEOLOGY_COORDS[g][i] : 0;
      out.push(clampNumber(src[i], -5, 5, dflt));
    }
    return out;
  }
  // 設定保存・読み込み用に全政党分の思想座標を正規化する。
  // 旧設定の5要素配列は2番目の要素を除き、不正値は初期値・範囲内に落とす。
  function normalizeIdeologyCoords(overrides, version) {
    var out = {};
    Object.keys(DEFAULT_IDEOLOGY_COORDS).forEach(function (g) {
      out[g] = ideologyCoords(g, overrides, version);
    });
    return out;
  }
  // 思想座標の距離（4軸差のRMS）。どちらかに座標がなければ null。
  function ideologyDistance(fromParty, toParty, overrides) {
    var a = ideologyCoords(fromParty, overrides);
    var b = ideologyCoords(toParty, overrides);
    if (!a || !b) return null;
    var sum = 0;
    for (var i = 0; i < a.length; i++) sum += (a[i] - b[i]) * (a[i] - b[i]);
    return Math.sqrt(sum / a.length);
  }
  function isCoalitionPair(fromParty, toParty, coalitionPairs) {
    var a = groupOf(fromParty), b = groupOf(toParty);
    var pairs = Array.isArray(coalitionPairs) ? coalitionPairs : DEFAULT_COALITION_PAIRS;
    return pairs.some(function (p) {
      return Array.isArray(p) &&
        ((groupOf(p[0]) === a && groupOf(p[1]) === b) ||
         (groupOf(p[0]) === b && groupOf(p[1]) === a));
    });
  }
  // 政党単位の推薦関係（方向あり）か。
  function isRecommendationPair(fromParty, toParty) {
    var a = groupOf(fromParty), b = groupOf(toParty);
    return RECOMMENDATION_PAIRS.some(function (p) {
      return p[0] === a && p[1] === b;
    });
  }
  // プロフィールの推薦・支持に当該政党（表示区分）が含まれるか。
  function hasRecommendation(profile, party) {
    var aliases = RECOMMENDATION_ALIASES[groupOf(party)] || [];
    if (!profile || !profile.recommendation || !aliases.length) return false;
    var tokens = String(profile.recommendation).split("/")
      .map(function (t) { return t.trim(); });
    return aliases.some(function (alias) { return tokens.indexOf(alias) >= 0; });
  }
  /**
   * 移転率の自動計算（%）の内訳。
   * options: {ideologyCoords, coalitionPairs, coalition, recommended}
   *   coalition / recommended を明示すればそれを優先し、なければ
   *   coalitionPairs（省略時は史実の自民＋維新）から連立を、
   *   政党単位の推薦関係（RECOMMENDATION_PAIRS、方向あり）から推薦を判定する。
   * 戻り値: {rate, baseRate, distance, bonus, coalition, recommended, reason}
   *   reason: "same-party" | "no-coords" | "distance"
   */
  function transferRateDetail(fromParty, toParty, options) {
    options = options || {};
    var fromGroup = groupOf(fromParty), toGroup = groupOf(toParty);
    var coalition = typeof options.coalition === "boolean"
      ? options.coalition
      : isCoalitionPair(fromParty, toParty, options.coalitionPairs);
    var recommended = typeof options.recommended === "boolean"
      ? options.recommended
      : isRecommendationPair(fromParty, toParty);
    // 無所属・諸派は座標を持たず、関わる場合は一律30%
    // （同政党内90%よりこちらを優先する）。
    if (fromGroup === "ind" || fromGroup === "shoha" ||
        toGroup === "ind" || toGroup === "shoha") {
      return { rate: 30, baseRate: 30, distance: null, bonus: 0,
               coalition: coalition, recommended: recommended, reason: "no-coords" };
    }
    if (fromGroup === toGroup) {
      return { rate: 90, baseRate: 90, distance: 0, bonus: 0,
               coalition: coalition, recommended: recommended, reason: "same-party" };
    }
    var distance = ideologyDistance(fromParty, toParty, options.ideologyCoords);
    if (distance === null) {
      return { rate: 30, baseRate: 30, distance: null, bonus: 0,
               coalition: coalition, recommended: recommended, reason: "no-coords" };
    }
    var baseRate = 5 + 70 * Math.exp(-Math.pow(distance / 5, 2));
    var bonus = coalition || recommended ? 15 : 0;
    return {
      rate: Math.min(85, baseRate + bonus),
      baseRate: baseRate, distance: distance, bonus: bonus,
      coalition: coalition, recommended: recommended, reason: "distance"
    };
  }
  function transferRate(fromParty, toParty, options) {
    return transferRateDetail(fromParty, toParty, options).rate;
  }
  /**
   * 候補者単位の配分の重み（従来の移転率）の自動計算。推薦関係は両候補の
   * プロフィールから判定する（配分先が撤退候補の政党から推薦を受けている、
   * またはその逆）。
   * fromCandidate / toCandidate: {party} を持つ候補者（実効政党）。
   * profiles: candidateId -> プロフィール。
   */
  function autoTransferRateDetail(fromCandidate, toCandidate, profiles, options) {
    options = options || {};
    var recommended = typeof options.recommended === "boolean"
      ? options.recommended
      : isRecommendationPair(fromCandidate.party, toCandidate.party) ||
        hasRecommendation(profiles && profiles[toCandidate.id], fromCandidate.party) ||
        hasRecommendation(profiles && profiles[fromCandidate.id], toCandidate.party);
    var merged = {};
    Object.keys(options).forEach(function (k) { merged[k] = options[k]; });
    merged.recommended = recommended;
    return transferRateDetail(fromCandidate.party, toCandidate.party, merged);
  }

  /**
   * 票の配分設定の正規化（1候補分）。
   * 設定の形: {manual: true, shares: {配分先candidateId: 配分率%}}
   *   - 設定がない／manual でない場合は自動配分として null を返す。
   *   - shares に載っていない配分先は0%（一本化は他候補を0にすることで表す）。
   *   - shares の値が null の配分先は、旧設定（譲る相手指定・移転率が
   *     自動計算）からの移行分で、その相手への配分率だけ従来どおり
   *     自動計算の重みを使う（他候補は0%のまま）。
   *   - 数値の合計が100%を超える不正な設定は比例縮小して合計100%にする。
   */
  function normalizeVoteDistributionSetting(setting, fromCandidateId) {
    if (!setting || typeof setting !== "object" || setting.manual !== true) {
      return null;
    }
    var src = setting.shares && typeof setting.shares === "object"
      ? setting.shares : {};
    var shares = {};
    var numericTotal = 0;
    Object.keys(src).forEach(function (toId) {
      if (!toId || toId === fromCandidateId) return;
      if (src[toId] === null) { shares[toId] = null; return; }
      if (isValidShare(src[toId])) {
        shares[toId] = clampNumber(src[toId], 0, 100, 0);
        numericTotal += shares[toId];
      }
    });
    if (numericTotal > 100) {
      Object.keys(shares).forEach(function (toId) {
        if (shares[toId] !== null) shares[toId] = shares[toId] * 100 / numericTotal;
      });
    }
    return { manual: true, shares: shares };
  }

  /**
   * 設定オブジェクトから票の配分設定を取り出し、正規化する
   * （設定の保存・読み込み用。version 10で voteDistributions を追加）。
   * 旧設定（version 9以前）の voteTransfers（譲る相手を1人指定）は、
   * その相手への一本化配分として移行する。移転率を手動設定していた場合は
   * その率を配分率とし、自動計算だった場合は配分率を null として
   * その相手への自動計算を維持する（他候補への配分は0%）。
   * 戻り値: {不出馬candidateId: {manual: true, shares: {...}}}
   *   （自動配分の候補者はキー自体を持たない）
   */
  function normalizeVoteDistributionSettings(settings) {
    settings = settings || {};
    var out = {};
    var src = settings.voteDistributions;
    if (src && typeof src === "object") {
      Object.keys(src).forEach(function (fromId) {
        var normalized = normalizeVoteDistributionSetting(src[fromId], fromId);
        if (normalized) out[fromId] = normalized;
      });
    }
    var legacy = settings.voteTransfers;
    if (legacy && typeof legacy === "object") {
      Object.keys(legacy).forEach(function (fromId) {
        if (out[fromId]) return; // 新形式があればそちらを優先する
        var t = legacy[fromId];
        if (!t || typeof t.toCandidateId !== "string" || !t.toCandidateId ||
            t.toCandidateId === fromId) return;
        var shares = {};
        shares[t.toCandidateId] = isValidShare(t.rate)
          ? clampNumber(t.rate, 0, 100, 0) : null;
        out[fromId] = { manual: true, shares: shares };
      });
    }
    return out;
  }

  /**
   * 不出馬候補の票の配分内訳を決める。
   * fromCandidate: 不出馬候補（実効政党を持つ）。
   * remainingCandidates: 同じ選挙区で出馬している残りの候補者（実効政党）。
   * setting: 手動配分設定（normalizeVoteDistributionSetting の形）または
   *   null/省略（自動配分）。
   * 自動配分: 各残存候補への重み（autoTransferRateDetail）を配分比率とし、
   *   合計は AUTO_DISTRIBUTION_CAP（80%）を上限とする。重み合計が80%を
   *   超える場合は比率を保ったまま比例縮小して合計80%にし（棄権20%）、
   *   合計が80%以下なら重みをそのまま配分率として残りが棄権・白票になる。
   * 手動配分: shares の配分率をそのまま使い（載っていない候補は0%）、
   *   合計100%まで配分できる。残存候補にいない配分先（後から不出馬・
   *   他選挙区へ移動など）の分は再正規化せず棄権扱いにする。
   *   合計が100%を超える場合は比例縮小する。旧設定移行分（shares の値が
   *   null）は従来どおりその相手への重み分を配分し、上限80%は適用しない。
   * 戻り値: {manual, allocations: [{toCandidateId, party, weight, autoShare,
   *   share, coalition, recommended, reason, distance}],
   *   weightTotal, totalShare, abstentionShare, unavailableShare, normalized}
   *   weight は自動計算の重み（%）、autoShare は自動配分した場合の配分率、
   *   share は実際に適用する配分率（いずれも撤退候補の予測得票に対する%）。
   */
  function effectiveVoteDistribution(fromCandidate, remainingCandidates,
      setting, profiles, options) {
    options = options || {};
    var remaining = (remainingCandidates || []).filter(function (c) {
      return c && c.id && c.id !== fromCandidate.id;
    });
    var details = remaining.map(function (toCand) {
      return autoTransferRateDetail(fromCandidate, toCand, profiles, options);
    });
    var weightTotal = details.reduce(function (a, d) { return a + d.rate; }, 0);
    var normalized = weightTotal > AUTO_DISTRIBUTION_CAP;
    var autoFactor = normalized ? AUTO_DISTRIBUTION_CAP / weightTotal : 1;
    var manualSetting = normalizeVoteDistributionSetting(setting, fromCandidate.id);
    var allocations = remaining.map(function (toCand, i) {
      var detail = details[i];
      var share;
      if (manualSetting) {
        var raw = Object.prototype.hasOwnProperty.call(
          manualSetting.shares, toCand.id)
          ? manualSetting.shares[toCand.id] : 0;
        // null は旧設定移行分。その相手への配分率だけ自動計算の重みを使う。
        share = raw === null ? detail.rate : raw;
      } else {
        share = detail.rate * autoFactor;
      }
      return {
        toCandidateId: toCand.id,
        party: toCand.party,
        weight: detail.rate,
        autoShare: detail.rate * autoFactor,
        share: share,
        coalition: detail.coalition,
        recommended: detail.recommended,
        reason: detail.reason,
        distance: detail.distance
      };
    });
    var totalShare = allocations.reduce(function (a, x) { return a + x.share; }, 0);
    if (totalShare > 100) {
      // 手動配分で合計が100%を超えた場合（旧設定移行分の自動計算を含む）は
      // 比例縮小して合計100%にする。
      allocations.forEach(function (x) { x.share = x.share * 100 / totalShare; });
      totalShare = 100;
    }
    var unavailableShare = 0;
    if (manualSetting) {
      var remainingIds = {};
      remaining.forEach(function (c) { remainingIds[c.id] = true; });
      Object.keys(manualSetting.shares).forEach(function (toId) {
        var v = manualSetting.shares[toId];
        if (!remainingIds[toId] && typeof v === "number") unavailableShare += v;
      });
    }
    return {
      manual: !!manualSetting,
      allocations: allocations,
      weightTotal: weightTotal,
      totalShare: totalShare,
      abstentionShare: Math.max(0, 100 - totalShare),
      unavailableShare: unavailableShare,
      normalized: normalized
    };
  }

  function correction(candidate, profile) {
    var c = 1.0;
    var status = (profile && profile.status) || candidate.status;
    if (status === "前") c += 0.08;
    else if (status === "元") c += 0.04;
    var wins = profile && typeof profile.houseWins === "number" ? profile.houseWins : 0;
    c += Math.min(wins, 10) * 0.01;
    var local = profile && profile.localExperience ? profile.localExperience.length : 0;
    c += Math.min(local, 3) * 0.02;
    if (profile && profile.recommendation) c += 0.05;
    if (profile && profile.career && /(大臣|首相)/.test(profile.career)) c += 0.06;
    return c;
  }

  // 第1次高市内閣（2025年10月21日発足）の解散時点（2026年1月23日）の布陣。
  // 兼務ポストを分割した64ポスト・19人（全員自由民主党。連立相手の
  // 日本維新の会は閣外協力のため閣僚なし）。副総理は置かれていない。
  var HISTORICAL_CABINET = [
    { post: "内閣総理大臣", name: "高市早苗", group: "ldp", candidateId: "nara-2-1" },
    { post: "総務大臣", name: "林芳正", group: "ldp", candidateId: "yamaguchi-3-1" },
    { post: "法務大臣", name: "平口洋", group: "ldp", candidateId: "hiroshima-2-1" },
    { post: "外務大臣", name: "茂木敏充", group: "ldp", candidateId: "tochigi-5-1" },
    { post: "財務大臣", name: "片山さつき", group: "ldp", house: "senate", senateId: "senate-067" },
    { post: "文部科学大臣", name: "松本洋平", group: "ldp", candidateId: "tokyo-19-1" },
    { post: "厚生労働大臣", name: "上野賢一郎", group: "ldp", candidateId: "shiga-2-1" },
    { post: "農林水産大臣", name: "鈴木憲和", group: "ldp", candidateId: "yamagata-2-1" },
    { post: "経済産業大臣", name: "赤沢亮正", group: "ldp", candidateId: "tottori-2-1" },
    { post: "国土交通大臣", name: "金子恭之", group: "ldp", candidateId: "kumamoto-4-1" },
    { post: "環境大臣", name: "石原宏高", group: "ldp", candidateId: "tokyo-3-1" },
    { post: "防衛大臣", name: "小泉進次郎", group: "ldp", candidateId: "kanagawa-11-1" },
    { post: "内閣官房長官", name: "木原稔", group: "ldp", candidateId: "kumamoto-1-1" },
    { post: "デジタル大臣", name: "松本尚", group: "ldp", candidateId: "chiba-13-1" },
    { post: "復興大臣", name: "牧野たかお", group: "ldp", house: "senate", senateId: "senate-201" },
    { post: "国家公安委員会委員長", name: "赤間二郎", group: "ldp", candidateId: "kanagawa-14-1" },
    { post: "内閣府特命担当大臣（金融）", name: "片山さつき", group: "ldp", house: "senate", senateId: "senate-067" },
    { post: "内閣府特命担当大臣（原子力損害賠償・廃炉等支援機構）", name: "赤沢亮正", group: "ldp", candidateId: "tottori-2-1" },
    { post: "内閣府特命担当大臣（原子力防災）", name: "石原宏高", group: "ldp", candidateId: "tokyo-3-1" },
    { post: "内閣府特命担当大臣（サイバー安全保障）", name: "松本尚", group: "ldp", candidateId: "chiba-13-1" },
    { post: "内閣府特命担当大臣（防災）", name: "赤間二郎", group: "ldp", candidateId: "kanagawa-14-1" },
    { post: "内閣府特命担当大臣（海洋政策）", name: "赤間二郎", group: "ldp", candidateId: "kanagawa-14-1" },
    { post: "内閣府特命担当大臣（沖縄及び北方対策）", name: "黄川田仁志", group: "ldp", candidateId: "saitama-3-1" },
    { post: "内閣府特命担当大臣（消費者及び食品安全）", name: "黄川田仁志", group: "ldp", candidateId: "saitama-3-1" },
    { post: "内閣府特命担当大臣（こども政策）", name: "黄川田仁志", group: "ldp", candidateId: "saitama-3-1" },
    { post: "内閣府特命担当大臣（少子化対策）", name: "黄川田仁志", group: "ldp", candidateId: "saitama-3-1" },
    { post: "内閣府特命担当大臣（若者活躍）", name: "黄川田仁志", group: "ldp", candidateId: "saitama-3-1" },
    { post: "内閣府特命担当大臣（男女共同参画）", name: "黄川田仁志", group: "ldp", candidateId: "saitama-3-1" },
    { post: "内閣府特命担当大臣（地方創生）", name: "黄川田仁志", group: "ldp", candidateId: "saitama-3-1" },
    { post: "内閣府特命担当大臣（アイヌ施策）", name: "黄川田仁志", group: "ldp", candidateId: "saitama-3-1" },
    { post: "内閣府特命担当大臣（共生・共助）", name: "黄川田仁志", group: "ldp", candidateId: "saitama-3-1" },
    { post: "内閣府特命担当大臣（経済財政政策）", name: "城内実", group: "ldp", candidateId: "shizuoka-7-1" },
    { post: "内閣府特命担当大臣（規制改革）", name: "城内実", group: "ldp", candidateId: "shizuoka-7-1" },
    { post: "内閣府特命担当大臣（クールジャパン戦略）", name: "小野田紀美", group: "ldp", house: "senate", senateId: "senate-062" },
    { post: "内閣府特命担当大臣（知的財産戦略）", name: "小野田紀美", group: "ldp", house: "senate", senateId: "senate-062" },
    { post: "内閣府特命担当大臣（科学技術政策）", name: "小野田紀美", group: "ldp", house: "senate", senateId: "senate-062" },
    { post: "内閣府特命担当大臣（宇宙政策）", name: "小野田紀美", group: "ldp", house: "senate", senateId: "senate-062" },
    { post: "内閣府特命担当大臣（人工知能戦略）", name: "小野田紀美", group: "ldp", house: "senate", senateId: "senate-062" },
    { post: "内閣府特命担当大臣（経済安全保障）", name: "小野田紀美", group: "ldp", house: "senate", senateId: "senate-062" },
    { post: "租税特別措置・補助金見直し担当大臣", name: "片山さつき", group: "ldp", house: "senate", senateId: "senate-067" },
    { post: "原子力経済被害担当大臣", name: "赤沢亮正", group: "ldp", candidateId: "tottori-2-1" },
    { post: "GX実行推進担当大臣", name: "赤沢亮正", group: "ldp", candidateId: "tottori-2-1" },
    { post: "産業競争力担当大臣", name: "赤沢亮正", group: "ldp", candidateId: "tottori-2-1" },
    { post: "国際博覧会担当大臣", name: "赤沢亮正", group: "ldp", candidateId: "tottori-2-1" },
    { post: "水循環政策担当大臣", name: "金子恭之", group: "ldp", candidateId: "kumamoto-4-1" },
    { post: "国際園芸博覧会担当大臣", name: "金子恭之", group: "ldp", candidateId: "kumamoto-4-1" },
    { post: "沖縄基地負担軽減担当大臣", name: "木原稔", group: "ldp", candidateId: "kumamoto-1-1" },
    { post: "拉致問題担当大臣", name: "木原稔", group: "ldp", candidateId: "kumamoto-1-1" },
    { post: "デジタル行財政改革担当大臣", name: "松本尚", group: "ldp", candidateId: "chiba-13-1" },
    { post: "行政改革担当大臣", name: "松本尚", group: "ldp", candidateId: "chiba-13-1" },
    { post: "国家公務員制度担当大臣", name: "松本尚", group: "ldp", candidateId: "chiba-13-1" },
    { post: "福島原発事故再生総括担当大臣", name: "牧野たかお", group: "ldp", house: "senate", senateId: "senate-201" },
    { post: "防災庁設置準備担当大臣", name: "牧野たかお", group: "ldp", house: "senate", senateId: "senate-201" },
    { post: "国土強靱化担当大臣", name: "牧野たかお", group: "ldp", house: "senate", senateId: "senate-201" },
    { post: "領土問題担当大臣", name: "赤間二郎", group: "ldp", candidateId: "kanagawa-14-1" },
    { post: "女性活躍担当大臣", name: "黄川田仁志", group: "ldp", candidateId: "saitama-3-1" },
    { post: "共生社会担当大臣", name: "黄川田仁志", group: "ldp", candidateId: "saitama-3-1" },
    { post: "地域未来戦略担当大臣", name: "黄川田仁志", group: "ldp", candidateId: "saitama-3-1" },
    { post: "日本成長戦略担当大臣", name: "城内実", group: "ldp", candidateId: "shizuoka-7-1" },
    { post: "賃上げ環境整備担当大臣", name: "城内実", group: "ldp", candidateId: "shizuoka-7-1" },
    { post: "スタートアップ担当大臣", name: "城内実", group: "ldp", candidateId: "shizuoka-7-1" },
    { post: "全世代型社会保障改革担当大臣", name: "城内実", group: "ldp", candidateId: "shizuoka-7-1" },
    { post: "感染症危機管理担当大臣", name: "城内実", group: "ldp", candidateId: "shizuoka-7-1" },
    { post: "外国人との秩序ある共生社会推進担当大臣", name: "小野田紀美", group: "ldp", house: "senate", senateId: "senate-062" }
  ];

  // 人物の同一性キー。候補者ID・参院IDを氏名より優先する。
  // 同名の別人（例: 立憲参院の鬼木誠と自民衆院の鬼木誠）を区別し、
  // 表記違いの同一人物（例: 解散前衆院のあべ俊子と候補者の阿部俊子。
  // 候補者IDは同じ）を同一人物として扱うため。
  // senateCandidateLinks は参院ID -> 衆院候補者ID の対応表
  // （データ側 senateCandidateLinks。2026年は青山繁晴のみ）で、
  // 参院レコードと衆院候補者レコードを同一人物として結ぶ。
  // IDがない旧形式エントリは氏名キーに落ちる（設定は氏名保存のまま）。
  function personIdentityKeys(entry, senateCandidateLinks) {
    if (!entry) return [];
    var links = senateCandidateLinks || {};
    var candidateId = entry.candidateId || entry.candidateId2026 || null;
    var senateId = entry.senateId || null;
    if (!candidateId && senateId && links[senateId])
      candidateId = links[senateId];
    if (!senateId && candidateId) {
      Object.keys(links).forEach(function (sid) {
        if (links[sid] === candidateId) senateId = sid;
      });
    }
    var keys = [];
    if (candidateId) keys.push("candidate:" + candidateId);
    if (senateId) keys.push("senate:" + senateId);
    var name = entry.name || entry.member;
    if (name) keys.push("name:" + name);
    return keys;
  }
  function personKey(entry, senateCandidateLinks) {
    var keys = personIdentityKeys(entry, senateCandidateLinks);
    return keys.length ? keys[0] : null;
  }
  // 閣僚エントリの人物キー（兼任一意化用）。空席は null。
  function ministerKey(entry, senateCandidateLinks) {
    return personKey(entry, senateCandidateLinks);
  }

  // 参院議員レコードが首班指名・組閣・参院集計で有効かどうか。
  // 参院から衆院へ転じた議員（candidateId2026 を持つ。2026年は
  // 青山繁晴のみ）は、衆院に立候補している間は参院側レコードを
  // 除く（同一人物が衆参両方のプールに現れないようにする）。
  // 候補者調整で不出馬（withdrawn[candidateId]）に切り替えた場合は
  // 参院議員として戻す。内閣編成（解散前）・議員データでは
  // 解散時点の参院議員としてそのまま表示する。
  function isActiveSenateMember(member, withdrawn) {
    if (!member) return false;
    if (!member.candidateId2026) return true;
    return !!(withdrawn && withdrawn[member.candidateId2026]);
  }
  function activeSenateMembers(senateMembers, withdrawn) {
    return (senateMembers || []).filter(function (m) {
      return isActiveSenateMember(m, withdrawn);
    });
  }
  // 参院の党派別人数（表示区分ごと）。衆院立候補中の参院議員の
  // 参院側レコードは数えない（デフォルトでは自民100・計246人）。
  function senateTally(senateMembers, withdrawn) {
    var tally = {};
    DISPLAY_GROUPS.forEach(function (g) { tally[g.id] = 0; });
    activeSenateMembers(senateMembers, withdrawn).forEach(function (m) {
      var gid = groupOf(m.partyCode || m.party);
      if (gid in tally) tally[gid]++;
    });
    return tally;
  }

  // 兼任者を1人として数えるための一意化（最初に現れたエントリを残す）。
  // ID基準で判定するため、同名の別人は別人として数え、
  // 表記違いの同一人物（同じ候補者ID）は1人として数える。
  function uniqueMinisters(lineup, senateCandidateLinks) {
    var seen = {}, out = [];
    (lineup || []).forEach(function (e) {
      var key = ministerKey(e, senateCandidateLinks);
      if (!key || seen[key]) return;
      seen[key] = true;
      out.push(e);
    });
    return out;
  }

  var HISTORICAL_MINISTER_COUNT = uniqueMinisters(HISTORICAL_CABINET).length; // 19人

  // 結合表記のポスト名を個別ポストへ分割する（旧形式設定の移行用）。
  // 例: 「副総理・内閣府特命担当大臣（行政刷新）」
  //       → ["副総理", "内閣府特命担当大臣（行政刷新）"]
  //     「内閣府特命担当大臣（金融・新しい公共・少子化対策・男女共同参画）」
  //       → 特命担当大臣4ポスト
  //     「総務大臣・内閣府特命担当大臣（沖縄及び北方対策）国家公安委員会委員長・…」
  //       のように区切りが欠けた結合表記にも対応する。
  // 公式ポスト名自体に「・」を含むものは分割しない
  var KNOWN_POSTS_WITH_DOT = [
    "原子力損害賠償・廃炉等支援機構担当大臣", "社会保障・税一体改革担当大臣",
    "内閣府特命担当大臣（原子力損害賠償・廃炉等支援機構）",
    "内閣府特命担当大臣（共生・共助）", "租税特別措置・補助金見直し担当大臣",
    "まち・ひと・しごと創生担当大臣",
    "東京オリンピック競技大会・東京パラリンピック競技大会担当大臣"
  ];
  function splitCabinetPost(post) {
    if (!post) return [post];
    if (KNOWN_POSTS_WITH_DOT.indexOf(String(post).trim()) >= 0) return [post];
    var s = String(post).trim().replace(/）(?=(国家公安委員会委員長|内閣府特命担当大臣|内閣官房長官|副総理|国家戦略担当大臣|郵政民営化担当大臣))/g, "）・");
    var parts = [], depth = 0, cur = "";
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (ch === "（") depth++;
      else if (ch === "）") depth = Math.max(0, depth - 1);
      if (ch === "・" && depth === 0) { parts.push(cur); cur = ""; }
      else cur += ch;
    }
    if (cur) parts.push(cur);
    var out = [];
    parts.forEach(function (part) {
      part = part.trim();
      if (!part) return;
      var m = part.match(/^内閣府特命担当大臣（(.+)）$/);
      if (m && m[1].indexOf("・") >= 0) {
        m[1].split("・").forEach(function (inner) {
          inner = inner.trim();
          if (inner) out.push("内閣府特命担当大臣（" + inner + "）");
        });
      } else {
        out.push(part);
      }
    });
    return out.length ? out : [post];
  }

  // 結合ポストを含む布陣（旧形式設定）を、兼任の形（1ポスト1行）へ展開する。
  // {post, name, ...} 形式と {post, member} 形式の両方に対応し、担当者は保持する。
  function expandCabinetPosts(lineup) {
    var out = [];
    (lineup || []).forEach(function (e) {
      if (!e) return;
      splitCabinetPost(e.post).forEach(function (post) {
        var copy = {};
        Object.keys(e).forEach(function (k) { copy[k] = e[k]; });
        copy.post = post;
        out.push(copy);
      });
    });
    return out;
  }


  // ---- 建制順（公式の閣僚名簿の順序）----
  // 内閣総理大臣 → 副総理 → 各省大臣（建制順）→ 内閣官房長官 → 復興大臣
  // → 国家公安委員会委員長 → 内閣府特命担当大臣 → その他の担当大臣。
  // 兼任ポストはそれぞれの建制順の位置に分散して表示する。
  var MINISTRY_ORDER = ["総務大臣", "法務大臣", "外務大臣", "財務大臣",
    "文部科学大臣", "厚生労働大臣", "農林水産大臣", "経済産業大臣",
    "国土交通大臣", "環境大臣", "防衛大臣", "デジタル大臣"];
  function cabinetPostRank(post) {
    var p = String(post || "");
    if (p === "内閣総理大臣") return 0;
    if (p === "副総理") return 1;
    var mi = MINISTRY_ORDER.indexOf(p);
    if (mi >= 0) return 10 + mi;
    if (p === "内閣官房長官") return 30;
    if (p === "復興大臣") return 31;
    if (p === "国家公安委員会委員長") return 32;
    if (p.indexOf("内閣府特命担当大臣") === 0) return 40;
    return 50; // その他の担当大臣・ユーザーが追加したポスト
  }
  // 同順位内では史実内閣での並びを優先し、未知のポストは入力順を保つ（安定ソート）。
  function sortCabinetPosts(lineup) {
    var known = {};
    HISTORICAL_CABINET.forEach(function (e, i) {
      if (!(e.post in known)) known[e.post] = i;
    });
    return (lineup || []).map(function (e, i) { return { e: e, i: i }; })
      .sort(function (a, b) {
        var ra = cabinetPostRank(a.e && a.e.post), rb = cabinetPostRank(b.e && b.e.post);
        if (ra !== rb) return ra - rb;
        var ka = a.e && a.e.post in known ? known[a.e.post] : 10000 + a.i;
        var kb = b.e && b.e.post in known ? known[b.e.post] : 10000 + b.i;
        return ka - kb;
      }).map(function (x) { return x.e; });
  }
  // 組閣（開票後）の初期ポスト: 基本ポストのみ。
  // 国家公安委員会委員長・内閣府特命担当大臣・その他の○○担当大臣は含めず、
  // 必要に応じてユーザーがポスト追加で入れる。
  var FORMATION_DEFAULT_POSTS = ["内閣総理大臣", "副総理"].concat(MINISTRY_ORDER,
    ["内閣官房長官", "復興大臣"]);
  function formationDefaultCabinet() {
    return FORMATION_DEFAULT_POSTS.map(function (post) {
      return { post: post, member: "" };
    });
  }

// ---- 組閣（開票後）の初期配置: 解散前内閣の引き継ぎ＋専門タグで自動提案 ----
  // 首相は首班指名の勝者。解散前内閣の閣僚のうち組閣母体（勝者を指名した
  // 政党）の当選衆院議員・参院議員として残っている人は同じポストへ再任として
  // 引き継ぐ（兼任も引き継ぐ。落選・母体外の人は置かない）。空いたポストは
  // 専門分野タグが合う閣僚経験者を優先して提案し、同一人物の重複配置は
  // 避ける（兼任は引き継ぎ分のみ）。根拠（source/reason）を各行に持たせ、
  // 画面表示と設定保存に使う。手動変更後の行は source:"manual" とする。
  var FORMATION_POST_SPECIALTY = {
    "総務大臣": "総務分野", "法務大臣": "法務分野", "外務大臣": "外交分野",
    "財務大臣": "財務・金融分野", "文部科学大臣": "文教分野",
    "厚生労働大臣": "厚生労働分野", "農林水産大臣": "農林水産分野",
    "経済産業大臣": "経済産業分野", "国土交通大臣": "国土交通分野",
    "環境大臣": "環境分野", "防衛大臣": "防衛分野",
    "国家公安委員会委員長": "法務分野"
  };
  // 専門分野タグのないポスト・追加ポストは、ポスト名のキーワードや
  // 党役員経験などの特性タグで優先候補を決める。
  function formationPreferredTag(post) {
    var p = String(post || "");
    if (FORMATION_POST_SPECIALTY[p]) return FORMATION_POST_SPECIALTY[p];
    if (p === "副総理" || p === "内閣官房長官") return "党役員経験";
    if (p === "復興大臣") return "地方首長経験";
    if (/金融|経済財政|税|デフレ/.test(p)) return "財務・金融分野";
    if (/外交|沖縄|北方|領土|海洋|ロシア/.test(p)) return "外交分野";
    if (/防衛|安全保障|基地/.test(p)) return "防衛分野";
    if (/少子化|男女共同参画|女性活躍|消費者|食品安全|社会保障|働き方|厚生|労働|1億総活躍|人づくり/.test(p))
      return "厚生労働分野";
    if (/農林|水産|食料/.test(p)) return "農林水産分野";
    if (/国土|防災|地方創生|まち・ひと・しごと|水循環|交通|建設/.test(p))
      return "国土交通分野";
    if (/教育|科学技術|宇宙|文部|文化/.test(p)) return "文教分野";
    if (/経済産業|産業|知的財産|クールジャパン|規制改革|行政改革|国家公務員|原子力経済|廃炉/.test(p))
      return "経済産業分野";
    if (/総務|マイナンバー|情報通信|IT|郵政|地方分権/.test(p)) return "総務分野";
    if (/法務|司法|公安/.test(p)) return "法務分野";
    if (/環境|原子力防災|福島原発/.test(p)) return "環境分野";
    if (/オリンピック|パラリンピック|スポーツ/.test(p)) return "芸能・スポーツ経験";
    return null;
  }

  // options: {posts:[ポスト名]（省略時は基本16ポスト）, winner:勝者氏名,
  //   preCabinet:解散前内閣 [{post,name,candidateId?,senateId?,group?}],
  //   pool:組閣母体の当選衆院議員＋参院議員
  //     [{name, group, house, tags, wins, candidateId?, senateId?,
  //       candidateId2026?}],
  //   nominatingParties:[groupId]（省略時は pool 全員が母体内とみなす）,
  //   senateCandidateLinks:{参院ID:衆院候補者ID}（同一人物の対応表）}
  // 人物の照合は候補者ID・参院IDを優先する（同名の別人は区別し、
  // 表記違いの同一人物は同じ候補者IDで照合する）。IDがない旧形式の
  // 解散前内閣エントリは氏名で照合し、同名が複数いる場合は
  // 政党区分（group）が合う人を優先する。
  // 戻り値: [{post, member, source, reason}]（member は氏名。設定形式は
  // 氏名保存のまま）
  //   source: "winner"|"reappointed"|"suggested"|""（空欄）
  function suggestFormationCabinet(options) {
    options = options || {};
    var links = options.senateCandidateLinks || {};
    var posts = (options.posts && options.posts.length
      ? options.posts : FORMATION_DEFAULT_POSTS).slice();
    var eligible = null;
    if (Array.isArray(options.nominatingParties)) {
      eligible = {};
      options.nominatingParties.forEach(function (g) { eligible[g] = true; });
    }
    // プールは人物キー（ID優先）で一意化する。同一人物の衆院レコードと
    // 参院レコードが両方入っていても1人分として扱い、先に入った方
    // （通常は当選衆院議員）を残す。同名の別人は別キーで両方残る。
    var poolByKey = {};
    var poolByName = {};
    (options.pool || []).forEach(function (m) {
      if (!m || !m.name) return;
      // 勝者は母体政党に含まれなくても首相ポストに置けるよう残す
      if (eligible && !eligible[m.group] && m.name !== options.winner) return;
      var key = personKey(m, links);
      if (!key || poolByKey[key]) return;
      poolByKey[key] = m;
      (poolByName[m.name] = poolByName[m.name] || []).push(m);
    });
    var poolList = Object.keys(poolByKey).map(function (k) {
      return poolByKey[k];
    });
    // 解散前内閣エントリ・勝者名に対応するプール要素を引く。
    function findInPool(entry) {
      if (!entry) return null;
      var key = personKey(entry, links);
      if (key && poolByKey[key]) return poolByKey[key];
      var name = entry.name || entry.member;
      var sameName = (name && poolByName[name]) || [];
      // IDを持つエントリがIDで照合できなかった場合、IDを持つ同名の
      // 別人へ氏名で照合してはいけない（例: 自民衆院の鬼木誠が
      // プール外で、立憲参院の鬼木誠だけが残っている場合）。
      // IDを持たないプール要素への氏名照合だけを許す。
      if (entry.candidateId || entry.candidateId2026 || entry.senateId) {
        sameName = sameName.filter(function (m) {
          return !m.candidateId && !m.candidateId2026 && !m.senateId;
        });
      }
      if (!sameName.length) return null;
      if (entry.group) {
        var sameGroup = sameName.filter(function (m) {
          return m.group === entry.group;
        });
        if (sameGroup.length) return sameGroup[0];
      }
      return sameName[0];
    }
    var rows = posts.map(function (post) {
      return { post: post, member: "", source: "", reason: "" };
    });
    var rowByPost = {};
    rows.forEach(function (row) {
      if (!rowByPost[row.post]) rowByPost[row.post] = row;
    });
    // 配置済みの人物キー（重複配置の判定はID基準。同名の別人は
    // 一方が配置済みでも他方は提案できる）
    var used = {};
    function place(row, poolEntry, source, reason) {
      row.member = poolEntry.name;
      row.source = source;
      row.reason = reason;
      // IDは画面内での同名別人の区別・構成サマリーの一意化に使う。
      // 設定へ保存する際は氏名のみに落とす（保存形式は従来どおり）。
      if (poolEntry.candidateId) row.candidateId = poolEntry.candidateId;
      else delete row.candidateId;
      if (poolEntry.senateId) row.senateId = poolEntry.senateId;
      else delete row.senateId;
      used[personKey(poolEntry, links)] = true;
    }
    // 1. 首相は首班指名の勝者
    var pmRow = rowByPost["内閣総理大臣"];
    var winnerEntry = options.winner
      ? findInPool({ name: options.winner }) : null;
    if (pmRow && winnerEntry) {
      place(pmRow, winnerEntry, "winner", "首班指名の勝者");
    }
    // 2. 解散前内閣から再任として引き継ぐ（同じポスト・兼任も含む）。
    //    照合はID優先のため、表記違い（あべ俊子→阿部俊子）でも
    //    同じ候補者IDで引き継がれ、表示名はプール側の表記になる。
    (options.preCabinet || []).forEach(function (e) {
      if (!e || !e.post || e.post === "内閣総理大臣") return;
      var row = rowByPost[e.post];
      if (!row || row.member) return;
      var poolEntry = findInPool(e);
      if (!poolEntry) return;
      place(row, poolEntry, "reappointed", "再任（解散前内閣から引き継ぎ）");
    });
    // 3. 空いたポストへ専門タグで自動提案（同一人物の重複配置なし。
    //    再任で兼任している人は used に入るが、再任分自体は上の
    //    引き継ぎで複数ポストに入る）
    rows.forEach(function (row) {
      if (row.member || row.post === "内閣総理大臣") return;
      var tag = formationPreferredTag(row.post);
      var candidates = poolList.filter(function (m) {
          return !used[personKey(m, links)];
        })
        .map(function (m) {
          var tags = m.tags || [];
          var tagMatch = !!(tag && tags.indexOf(tag) >= 0);
          var minister = tags.indexOf("閣僚経験") >= 0;
          // 優先順位: 専門タグ一致＋閣僚経験 > 専門タグ一致 > 閣僚経験。
          // どれにも当たらない人は提案せず空欄のままにする。
          var tier = tagMatch && minister ? 3 : tagMatch ? 2 : minister ? 1 : 0;
          return { member: m, tagMatch: tagMatch, minister: minister, tier: tier };
        })
        .filter(function (c) { return c.tier > 0; })
        .sort(function (a, b) {
          if (b.tier !== a.tier) return b.tier - a.tier;
          var wa = typeof a.member.wins === "number" ? a.member.wins : -1;
          var wb = typeof b.member.wins === "number" ? b.member.wins : -1;
          if (wb !== wa) return wb - wa;
          var ha = a.member.house === "参" ? 1 : 0;
          var hb = b.member.house === "参" ? 1 : 0;
          if (ha !== hb) return ha - hb;
          return String(a.member.name).localeCompare(String(b.member.name), "ja");
        });
      if (!candidates.length) return;
      var chosen = candidates[0];
      place(row, chosen.member, "suggested", "自動提案（" +
        (chosen.tagMatch ? tag + "タグ一致" : "") +
        (chosen.tagMatch && chosen.minister ? "・" : "") +
        (chosen.minister ? "閣僚経験者" : "") + "）");
    });
    return rows;
  }

  // 「空欄に戻す」: 首相（勝者）以外を空欄化する。ポスト自体は残す。
  function clearFormationCabinet(rows, winner) {
    return (rows || []).map(function (row) {
      if (row && row.post === "内閣総理大臣" && winner) {
        var pmRow = { post: row.post, member: winner,
                      source: "winner", reason: "首班指名の勝者" };
        // 同じ勝者の行なら画面内IDを引き継ぐ
        if (row.member === winner) {
          if (row.candidateId) pmRow.candidateId = row.candidateId;
          if (row.senateId) pmRow.senateId = row.senateId;
        }
        return pmRow;
      }
      return { post: row && row.post, member: "", source: "", reason: "" };
    });
  }

  // 旧設定の組閣行（source/reason なし）も壊れず読めるよう正規化する。
  // 由来不明の配置は手動扱いにせず、根拠表示なし（source:""）のまま残す。
  var FORMATION_SOURCES = ["winner", "reappointed", "suggested", "manual", ""];
  function normalizeFormationCabinet(rows) {
    if (!Array.isArray(rows)) return rows;
    return rows.filter(function (row) { return row && row.post; })
      .map(function (row) {
        var source = FORMATION_SOURCES.indexOf(row.source) >= 0 ? row.source : "";
        var normalized = {
          post: row.post,
          member: typeof row.member === "string" ? row.member : "",
          source: row.member ? source : "",
          reason: row.member && typeof row.reason === "string" ? row.reason : ""
        };
        // 画面内ID（設定保存時は氏名のみに落とす。旧設定にはない）
        if (normalized.member && typeof row.candidateId === "string")
          normalized.candidateId = row.candidateId;
        if (normalized.member && typeof row.senateId === "string")
          normalized.senateId = row.senateId;
        return normalized;
      });
  }

  // ---- 特性タグ（略歴からの抽出）----
  // 略歴は「党代表〈元〉財務相・県議」のように「・」と「〈元〉」で区切られた
  // 役職・経歴の列挙。トークンごとに判定し、判定できない人には付けない。
  // 衆院候補者プロフィールの略歴は2026年総選挙時点（解散時点の閣僚ポストを含む）、
  // 参院プロフィールの略歴は直近の参院選（2022年／2025年。転用分は
  // 2013年／2016年）時点のものである。
  function careerTokens(career) {
    return String(career || "").split(/[・〈〉]/)
      .map(function (t) { return t.trim(); })
      .filter(function (t) { return t.length > 0; });
  }

  // 閣僚級ポスト（国務大臣・副総理・官房長官・国家公安委員会委員長、
  // 旧防衛庁・科学技術庁・経済企画庁長官）。副大臣・政務官・首相補佐官・
  // ○○相秘書官・水産庁長官などは含めない。
  function isMinisterToken(t) {
    if (t === "首相" || t === "副総理" || t === "官房長官" ||
        t === "内閣官房長官" || t === "国家公安委員長") return true;
    if (/^(防衛庁|科技庁|科学技術庁|経企庁|経済企画庁)長官$/.test(t)) return true;
    if (/相$/.test(t)) return true; // 財務相・外相・行政刷新相など略称表記
    if (/(^|[^副])大臣$/.test(t)) return true;
    return false;
  }

  function isPartyExecutiveToken(t) {
    if (/党首$/.test(t)) return true;
    if (/^党(副)?総裁$/.test(t)) return true;
    // 全国政党の代表・副代表・代表代行・共同代表（県・道などの地方組織代表は除く）
    if (/^(党|民主党|民進党|民進|自由党|旧自由党|新進党|保守党|国民新党|維新の党|みんなの党|新党さきがけ|大阪維新の会|結いの党|生活の党|社民党|公明党|自民党|日本共産党|共産党|新党今はひとり|スポーツ平和党|新党大地)(代表|副代表|代表代行|代表代理|共同代表)$/.test(t)) return true;
    // 幹事長（県幹事長・都議会幹事長・団体幹事長は除く）
    if (/^(党|民進党|民主党|民主|新進党|自民党|国民新党|自由党|維新の党)?(参院)?(副)?幹事長(代理|代行)?$/.test(t) &&
        /幹事長/.test(t) && t !== "幹事長") return true;
    if (/^党参院(副)?幹事長$/.test(t)) return true;
    // 政調会長・総務会長（県組織のものは除く）
    if (/^(党|民進党|民主党|維新の党|党国会議員団)(政調会長|政調副会長|政調会長代理|政調筆頭副会長)$/.test(t)) return true;
    if (/^社民党政審会長$/.test(t)) return true;
    if (/^党(総務会長|総務副会長|総務会長代理)$/.test(t)) return true;
    // 国対委員長
    if (/(国対委員長|国対副委員長|国会対策委員長|国会対策副委員長)$/.test(t)) return true;
    if (/^(党|民進党|民主党)(選挙対策委員長|組織委員長)$/.test(t)) return true;
    if (/^党(副)?委員長$/.test(t)) return true; // 共産党委員長など
    return false;
  }

  // 専門分野。役職・所属から判定できる範囲のみ。党総務会長のような
  // 党運営役職は「総務分野」に数えない。
  var SPECIALTY_RULES = [
    ["財務・金融分野", /財務|大蔵|財政金融|金融相|金融行革|金融庁|税制調査会|税調|公認会計士|税理士|銀行.*支店長|経済評論家/],
    ["外交分野", /外相|外務|外交|大使館/],
    ["防衛分野", /防衛|国防|安全保障調査会/],
    ["厚生労働分野", /厚労|厚相|労相|厚生|労働省|少子化|医師|看護|理学療法士|検査技師|保育/],
    ["農林水産分野", /農水|農林|水産|農業|農協/],
    ["国土交通分野", /国交|国土交通|建設相|運輸相|建設省|運輸省/],
    ["文教分野", /文科|文教|文相|教育|教諭|教員|講師/],
    ["経済産業分野", /経産|経済産業|通産|産業競争力/],
    ["総務分野", /総務相|総務副大臣|総務政務官|総務省|総務委員長|自治相|自治省|郵政|郵便局/],
    ["法務分野", /法相|法務|司法|弁護士|検事|判事/],
    ["環境分野", /環境/]
  ];

  // 解散時点の史実内閣の閣僚氏名。参院議員の略歴は直近の参院選時点の
  // 記載で入閣前のものがあるため、略歴に閣僚ポストがなくても閣僚経験者
  // として扱う（2009年版と同じ扱い）。
  var HISTORICAL_MINISTER_NAMES = {};
  HISTORICAL_CABINET.forEach(function (e) {
    if (e.name) HISTORICAL_MINISTER_NAMES[e.name] = true;
  });

  // profile: {name, career} を含むプロフィール（候補者・参院とも可）。
  // 戻り値: 特性タグの配列（表示順）。略歴がなければ空配列
  // （ただし史実内閣の閣僚は閣僚経験タグのみ付く）。
  function traitTags(profile) {
    var tokens = careerTokens(profile && profile.career);
    var has = {};
    if (profile && HISTORICAL_MINISTER_NAMES[profile.name])
      has["閣僚経験"] = true;
    if (!tokens.length)
      return has["閣僚経験"] ? ["閣僚経験"] : [];
    function anyToken(re) {
      return tokens.some(function (t) { return re.test(t); });
    }
    if (tokens.indexOf("首相") >= 0) has["首相経験"] = true;
    if (tokens.some(isMinisterToken)) has["閣僚経験"] = true;
    if (anyToken(/(副大臣|政務官|政務次官)$/) || anyToken(/^(内閣)?官房副長官$/))
      has["副大臣・政務官等経験"] = true;
    if (tokens.some(isPartyExecutiveToken)) has["党役員経験"] = true;
    // 地方首長（知事・市長・町長・村長・区長。副知事・副市長は除く）
    if (anyToken(/(^|[^副])(知事|市長|町長|村長|区長)$/)) has["地方首長経験"] = true;
    if (anyToken(/(県議|市議|町議|村議|区議|都議|府議|道議)(長|会議員)?$/)) has["地方議員経験"] = true;
    // 官僚（中央省庁の職員・幹部。政治任用の閣僚級庁長官は除く）
    if (tokens.some(function (t) {
      if (isMinisterToken(t)) return false;
      return /(財務省|経産省|総務省|外務省|農水省|国交省|通産省|建設省|厚労省|大蔵省|法務省|文科省|郵政省|自治省|防衛省|環境省|内閣府|内閣官房|金融庁|警察庁|消防庁|公正取引委員会|会計検査院|人事院).*職員$/.test(t) ||
        /事務次官$/.test(t) || /審議官$/.test(t) ||
        /庁(長官|課長|部長|次長)$/.test(t) ||
        /(省|庁).*(局長|部長|課長|参事官|企画官)$/.test(t) ||
        /大使館.*書記官$/.test(t);
    })) has["官僚経験"] = true;
    // 地方行政（副知事・副市長・自治体職員・自治体幹部）
    if (tokens.some(function (t) {
      if (/(副知事|副市長)$/.test(t)) return true;
      if (/婦人の会/.test(t)) return false;
      if (/(道|県|市|町|村|自治体)(非常勤|臨時)?職員$/.test(t)) return true;
      if (/(県|市|町|村).*(総務部長|部長|課長)$/.test(t) && !/党/.test(t)) return true;
      return false;
    })) has["地方行政経験"] = true;
    if (anyToken(/(社員|会社長|社長|取締役|会社役員|執行役員|銀行員|総研研究員|会社会長|会社常務|銀行.*支店長)$/))
      has["民間経験"] = true;
    if (anyToken(/(議員秘書|政治家秘書)$/)) has["議員秘書経験"] = true;
    if (anyToken(/弁護士/)) has["弁護士"] = true;
    if (anyToken(/医師/)) has["医師"] = true;
    if (anyToken(/教授/)) has["教授"] = true;
    if (anyToken(/記者|アナウンサー|キャスター|リポーター|新聞社員|編集局|新聞.*(編集|政治部)|編集委員/))
      has["報道経験"] = true;
    if (anyToken(/歌手|俳優|女優|タレント|選手|プロレス/)) has["芸能・スポーツ経験"] = true;
    if (anyToken(/労組|労連|総連|自治労|労働組合|^連合/)) has["労働組合経験"] = true;
    SPECIALTY_RULES.forEach(function (rule) {
      var matched = tokens.some(function (t) {
        if (/秘書官$/.test(t)) return false; // 外相秘書官などは専門分野に数えない
        return rule[1].test(t);
      });
      if (matched) has[rule[0]] = true;
    });
    var order = ["首相経験", "閣僚経験", "副大臣・政務官等経験", "党役員経験",
      "地方首長経験", "地方議員経験", "官僚経験", "地方行政経験", "民間経験",
      "議員秘書経験", "弁護士", "医師", "教授", "報道経験", "芸能・スポーツ経験",
      "労働組合経験"]
      .concat(SPECIALTY_RULES.map(function (r) { return r[0]; }));
    return order.filter(function (label) { return has[label]; });
  }

  // 内閣の構成サマリー（事実の集計のみ。点数化せず、選挙結果にも影響しない）。
  // lineup: [{post, name|member, ...}]（兼任者は1人として数える）
  // lookup: (entry) -> {age, house:"衆"|"参", tags:[...], profileKnown:bool} | null
  //   age が数値でない人は平均年齢の分母から除く。profileKnown が false の人は
  //   閣僚経験・初入閣の判定対象から除く（判定できない項目は数えない）。
  // 性別はデータにないため集計しない。
  function cabinetSummary(lineup, lookup, senateCandidateLinks) {
    var people = uniqueMinisters(lineup, senateCandidateLinks).filter(function (e) {
      return e && (e.name || e.member);
    });
    var summary = {
      posts: (lineup || []).length,
      people: people.length,
      houseMembers: 0,
      senateMembers: 0,
      averageAge: null,
      ageKnown: 0,
      ministerExperienced: 0,
      firstTimeCabinet: 0,
      experienceJudged: 0,
      localChiefExperienced: 0,
      partyExecutiveExperienced: 0
    };
    var ageSum = 0;
    people.forEach(function (e) {
      var info = lookup ? lookup(e) : null;
      if (!info) return;
      if (info.house === "参" || info.house === "senate") summary.senateMembers++;
      else if (info.house === "衆" || info.house === "house") summary.houseMembers++;
      if (typeof info.age === "number" && isFinite(info.age)) {
        ageSum += info.age;
        summary.ageKnown++;
      }
      if (info.profileKnown) {
        summary.experienceJudged++;
        var tags = info.tags || [];
        if (tags.indexOf("閣僚経験") >= 0) summary.ministerExperienced++;
        else summary.firstTimeCabinet++;
        if (tags.indexOf("地方首長経験") >= 0) summary.localChiefExperienced++;
        if (tags.indexOf("党役員経験") >= 0) summary.partyExecutiveExperienced++;
      }
    });
    if (summary.ageKnown > 0) summary.averageAge = ageSum / summary.ageKnown;
    return summary;
  }

  /**
   * 首班指名選挙の計算。
   * houseTally / senateTally: {groupId: 議席数}
   * votes: {groupId: 投票先候補者名}（第1回投票）
   * runoffVotes: {groupId: 投票先候補者名}（決選投票。省略時は第1回と同じで、
   *   脱落候補へ投票した政党は棄権として扱う）
   * 過半数は衆議院233票。参議院は母数（senateTally の合計）から求める
   * （衆院立候補中の参院議員を除いたデフォルトでは母数246人・過半数124票、
   * 不出馬に切り替えて参院に戻した場合は母数247人・過半数124票）。
   * 過半数に届かなければ上位2名の決選投票で相対多数により決める。
   * 両院で結果が異なれば憲法の規定により衆議院の議決が優先する。
   * 戻り値: {house: {round1, runoff, winner, decisiveRound, total, majority},
   *          senate: 同様, winner, nominatingParties}
   * nominatingParties は、衆議院の決定的な投票で勝者を指名した政党（組閣の母体）。
   */
  function pmElection(houseTally, senateTally, votes, runoffVotes) {
    function count(tally, voteMap, allowed) {
      var totals = {};
      Object.keys(tally || {}).forEach(function (g) {
        var cand = voteMap && voteMap[g];
        if (!cand || !(tally[g] > 0)) return;
        if (allowed && allowed.indexOf(cand) < 0) return; // 脱落候補への投票は棄権
        totals[cand] = (totals[cand] || 0) + tally[g];
      });
      return totals;
    }
    // 候補者ごとの得票を投票政党別に分解する（グラフ表示用）。
    // 戻り値: {candidate: {total, byParty:{groupId:票数}}, abstain:{total,byParty}}
    function breakdown(tally, voteMap, allowed) {
      var out = {};
      Object.keys(tally || {}).forEach(function (g) {
        if (!(tally[g] > 0)) return;
        var cand = voteMap && voteMap[g];
        var key = cand && (!allowed || allowed.indexOf(cand) >= 0) ? cand : "棄権";
        if (!out[key]) out[key] = { total: 0, byParty: {} };
        out[key].total += tally[g];
        out[key].byParty[g] = (out[key].byParty[g] || 0) + tally[g];
      });
      return out;
    }
    function topTwo(totals) {
      return Object.keys(totals).sort(function (a, b) { return totals[b] - totals[a]; }).slice(0, 2);
    }
    function tallyTotal(tally) {
      return Object.keys(tally || {}).reduce(function (a, g) {
        return a + (tally[g] > 0 ? tally[g] : 0);
      }, 0);
    }
    function runHouse(tally, majority) {
      var total = tallyTotal(tally);
      var round1 = count(tally, votes, null);
      var breakdown1 = breakdown(tally, votes, null);
      var ranked = topTwo(round1);
      if (ranked.length && round1[ranked[0]] >= majority) {
        return { round1: round1, runoff: null, breakdown1: breakdown1,
                 runoffBreakdown: null, winner: ranked[0], decisiveRound: 1,
                 total: total, majority: majority };
      }
      if (ranked.length < 2) {
        return { round1: round1, runoff: null, breakdown1: breakdown1,
                 runoffBreakdown: null, winner: ranked[0] || null, decisiveRound: 1,
                 total: total, majority: majority };
      }
      var runoffMap = {};
      Object.keys(tally || {}).forEach(function (g) {
        runoffMap[g] = (runoffVotes && runoffVotes[g]) || (votes && votes[g]);
      });
      var runoff = count(tally, runoffMap, ranked);
      var winner = (runoff[ranked[0]] || 0) >= (runoff[ranked[1]] || 0) ? ranked[0] : ranked[1];
      return { round1: round1, runoff: runoff, breakdown1: breakdown1,
               runoffBreakdown: breakdown(tally, runoffMap, ranked),
               winner: winner, decisiveRound: 2, finalists: ranked,
               total: total, majority: majority };
    }
    var house = runHouse(houseTally, 233);
    var senateTotal = tallyTotal(senateTally);
    var senate = runHouse(senateTally, Math.floor(senateTotal / 2) + 1);
    var winner = house.winner; // 衆議院の優越
    var decisiveVotes = {};
    Object.keys(houseTally || {}).forEach(function (g) {
      decisiveVotes[g] = house.decisiveRound === 2
        ? ((runoffVotes && runoffVotes[g]) || (votes && votes[g]))
        : (votes && votes[g]);
    });
    var nominatingParties = Object.keys(houseTally || {}).filter(function (g) {
      return houseTally[g] > 0 && decisiveVotes && decisiveVotes[g] === winner;
    });
    return { house: house, senate: senate, winner: winner, nominatingParties: nominatingParties };
  }

  /**
   * state: {
   *   supportFactors: {groupId: 変化率}  // 1.0 = 基準（史実）
   *   fixedVoteShares: {groupId: 固定票割合%} // 省略時は初期値。
   *                                        // 得票倍率 = 固定 + 浮動 × 変化率。
   *                                        // ind は比例の無所属のグループ値
   *   shohaFixedVoteShares: {partyCode: 固定票割合%}
   *                                        // 諸派の党派別。省略時は党派別初期値
   *                                        // （fixedVoteShares.shoha があれば
   *                                        //   旧形式互換としてそちらを優先）
   *   independentFixedVoteShares: {candidateId: 固定票割合%}
   *                                        // 無所属の小選挙区候補の候補者別上書き。
   *                                        // 省略時は新・前・元による初期値
   *   ideologyCoords: {groupId: [4軸座標]} // 省略時は初期値（暫定評価）
   *   voteDistributions: {candidateId: {manual: true,
   *                        shares: {配分先candidateId: 配分率%}}}
   *                                        // 不出馬候補の票の手動配分（候補者単位）。
   *                                        // キーがない候補者は思想座標の近さで
   *                                        // 自動配分する。shares にない配分先は0%。
   *                                        // 配分先が同じ選挙区で出馬していない
   *                                        // 場合はその分が棄権になる（再正規化なし）
   *   voteTransfers: {candidateId: {toCandidateId, rate}}
   *                                        // 旧形式（譲る相手を1人指定）。読み込み時に
   *                                        // その相手への一本化配分へ移行する
   *                                        // （normalizeVoteDistributionSettings）。
   *   coalitionPairs: [[groupId, groupId]] // 連立相手（配分の重み+15）。
   *                                        // 省略時は史実の自民＋維新
   *   withdrawn: {candidateId: true}      // 小選挙区の不出馬（全政党分）
   *   placement: {candidateId: districtId} // 入れ替え・移動後の配置（省略時は史実の選挙区）
   *   partyOverrides: {candidateId: partyCode} // 所属政党の変更
   *   extraCandidates: [{id,name,party,status,districtId,dual,prBlock,prRank}]
   *                                        // 新規擁立（dual=trueで比例重複にも追加）
   *   prDisabled: {candidateId: true}     // 比例名簿の無効化（小選挙区出馬とは別）
   *   prRanks: {"blockId|partyCode": {candidateId: 順位}}
   *                                        // 比例名簿順位の上書き。同順位可。
   *                                        // キーが存在する名簿では、指定のない
   *                                        // 候補者は史実順位（新規擁立は prRank）を使う
   *   prOrder: {"blockId|partyCode": [candidateId,...]}
   *                                        // 名簿内の並び順。同順位・同惜敗率時の
   *                                        // 決定的なタイブレークに使う。
   *                                        // prRanks がない旧形式設定では、並び順の
   *                                        // 位置（1始まり）を順位として扱い、
   *                                        // 従来の挙動をそのまま再現する
   *   cabinetLineup: 解散前の内閣布陣。選挙結果には影響しないため無視される
   *                                        // （旧形式設定との互換のため受け付けるだけ）
   * }
   * data: {constituencies, proportionalLists, blocks, profiles}
   */
  function simulate(data, state) {
    state = state || {};
    var factors = state.supportFactors || {};
    var withdrawn = state.withdrawn || {};
    var placement = state.placement || {};
    var partyOverrides = state.partyOverrides || {};
    var extraCandidates = state.extraCandidates || [];
    var prDisabled = state.prDisabled || {};
    var prOrder = state.prOrder || {};
    var prRanks = state.prRanks || {};
    // 票の配分設定（手動分のみ）。旧形式 voteTransfers は一本化配分へ移行する。
    var voteDistributions = normalizeVoteDistributionSettings(state);
    var profiles = data.profiles || {};
    // 内閣布陣（state.cabinetLineup）自体は選挙結果に影響しない。
    // 布陣への評価は支持率変化率（supportFactors）で利用者が表現する。
    // 連立相手の組み合わせ（coalitionPairs）は配分の重みの+15判定にのみ使う。

    // 得票倍率 = 固定票割合 + 浮動票割合 × 支持率変化率。
    // 変化率1.0では固定票割合によらず1.0となり史実再現を維持する。
    // factor は政党（諸派は党派）単位で比例得票に使い、
    // factorForCandidate は小選挙区候補単位（無所属は候補者別）で使う。
    function factor(party) {
      var g = PARTY_TO_GROUP[party] || "shoha";
      return effectiveSupportFactor(party, factors[g], state.fixedVoteShares,
        state.shohaFixedVoteShares);
    }
    function factorForCandidate(c) {
      var g = PARTY_TO_GROUP[c.party] || "shoha";
      return candidateEffectiveSupportFactor(c, factors[g], state);
    }

    var blockById = {};
    data.blocks.forEach(function (b) { blockById[b.id] = b; });

    // 候補者の史実の選挙区と、選挙区×政党の基礎票
    var candById = {};
    var partyBase = {}; // districtId -> party -> 基礎票
    data.constituencies.forEach(function (d) {
      partyBase[d.districtId] = {};
      d.candidates.forEach(function (c) {
        candById[c.id] = { candidate: c, homeDistrict: d };
        var corr = correction(c, profiles[c.id]);
        var base = c.baseSupport / corr;
        // 同一政党が複数いる場合は最大の基礎票を採用
        if (!partyBase[d.districtId][c.party] || base > partyBase[d.districtId][c.party]) {
          partyBase[d.districtId][c.party] = base;
        }
      });
    });

    // 新規擁立候補を登録（史実候補と同じ扱い。基礎票は政党基礎票/ブロック得票率から推計）
    var districtById = {};
    data.constituencies.forEach(function (d) { districtById[d.districtId] = d; });
    extraCandidates.forEach(function (c) {
      var home = districtById[c.districtId];
      if (!home || candById[c.id]) return;
      candById[c.id] = {
        candidate: {
          id: c.id, name: c.name, party: c.party, partyName: c.partyName || c.party,
          status: c.status || "新", baseSupport: 0, dual: !!c.dual,
          proportionalBlock: home.proportionalBlock, isExtra: true, smd: !c.prOnly
        },
        homeDistrict: home
      };
    });
    function effCandidate(c) {
      var party = partyOverrides[c.id];
      if (!party || party === c.party) return c;
      var copy = {};
      Object.keys(c).forEach(function (k) { copy[k] = c[k]; });
      copy.party = party;
      copy.originalParty = c.party;
      return copy;
    }

    // 配置後の選挙区ごとに候補者を集める
    var districtCands = {};
    data.constituencies.forEach(function (d) { districtCands[d.districtId] = []; });
    Object.keys(candById).forEach(function (id) {
      if (withdrawn[id]) return;
      if (candById[id].candidate.smd === false) return; // 比例単独の新規擁立
      var entry = candById[id];
      var districtId = placement[id] || entry.homeDistrict.districtId;
      if (!districtCands[districtId]) districtCands[districtId] = [];
      districtCands[districtId].push(effCandidate(entry.candidate));
    });

    // 候補者がその選挙区に出馬した場合の予測得票率（配分の上乗せ前）。
    // 不出馬候補の配分する票の原資も同じ計算で求める。
    function predictedShare(c, d) {
      var base = partyBase[d.districtId][c.party];
      if (typeof base !== "number") {
        var blk = blockById[d.proportionalBlock];
        base = blk && blk.baseShares[c.party] ? blk.baseShares[c.party] : 1.0;
      }
      return base * correction(c, profiles[c.id]) * factorForCandidate(c);
    }

    // 票の配分: 不出馬候補の予測得票率を、同じ選挙区で出馬している残りの
    // 候補者全員へ思想座標の近さに応じて配分し、各候補に上乗せする
    // （自動配分は合計80%まで、配分されなかった残りは棄権・白票として
    // 消える。手動配分は合計100%まで）。
    // 手動配分が設定された候補者はその配分率を使う。複数候補が撤退した
    // 場合はそれぞれ独立に配分して合算する（撤退候補同士では受け渡さず、
    // 配分の原資に他の撤退候補からの上乗せは含めない）。
    var transferIn = {}; // toCandidateId -> 上乗せ得票率
    var voteDistributionsApplied = [];
    var voteTransfersApplied = []; // 配分先ごとの平坦な一覧（互換用）
    Object.keys(candById).forEach(function (fromId) {
      if (!withdrawn[fromId]) return;
      var fromEntry = candById[fromId];
      if (fromEntry.candidate.smd === false) return; // 比例単独は配分する票を持たない
      var districtId = placement[fromId] || fromEntry.homeDistrict.districtId;
      if (!districtById[districtId]) return;
      var fromCand = effCandidate(fromEntry.candidate);
      var remaining = districtCands[districtId] || [];
      var distribution = effectiveVoteDistribution(
        fromCand, remaining, voteDistributions[fromId], profiles, {
          ideologyCoords: state.ideologyCoords,
          coalitionPairs: state.coalitionPairs
        });
      var predicted = predictedShare(fromCand, districtById[districtId]);
      var allocations = distribution.allocations.map(function (a) {
        var amount = predicted * a.share / 100;
        if (amount) {
          transferIn[a.toCandidateId] =
            (transferIn[a.toCandidateId] || 0) + amount;
        }
        var applied = {
          fromCandidateId: fromId,
          toCandidateId: a.toCandidateId,
          districtId: districtId,
          share: a.share,
          rate: a.share,
          weight: a.weight,
          autoRate: a.weight,
          autoShare: a.autoShare,
          manual: distribution.manual,
          overridden: distribution.manual,
          amount: amount,
          coalition: a.coalition,
          recommended: a.recommended,
          reason: a.reason
        };
        if (a.share > 0) voteTransfersApplied.push(applied);
        return applied;
      });
      voteDistributionsApplied.push({
        fromCandidateId: fromId,
        districtId: districtId,
        manual: distribution.manual,
        predictedShare: predicted,
        allocations: allocations,
        weightTotal: distribution.weightTotal,
        totalShare: distribution.totalShare,
        abstentionShare: distribution.abstentionShare,
        unavailableShare: distribution.unavailableShare,
        normalized: distribution.normalized
      });
    });

    // 小選挙区の予測得票率と勝者（share は配分の上乗せ後、
    // baseShare は上乗せ前、transferIn は上乗せ分）
    var districtResults = [];
    var candResult = {}; // id -> {share, districtId, won, sekihairitsu}
    data.constituencies.forEach(function (d) {
      var rows = (districtCands[d.districtId] || []).map(function (c) {
        var baseShare = predictedShare(c, d);
        var added = transferIn[c.id] || 0;
        return { candidate: c, share: baseShare + added,
                 baseShare: baseShare, transferIn: added };
      });
      rows.sort(function (a, b) { return b.share - a.share; });
      var winnerShare = rows.length ? rows[0].share : 0;
      rows.forEach(function (r, i) {
        candResult[r.candidate.id] = {
          share: r.share,
          baseShare: r.baseShare,
          transferIn: r.transferIn,
          districtId: d.districtId,
          won: i === 0,
          sekihairitsu: winnerShare > 0 ? (r.share / winnerShare) * 100 : 0
        };
      });
      districtResults.push({
        district: d,
        rows: rows,
        winner: rows.length ? rows[0].candidate : null
      });
    });

    // 比例: ブロックごとにドント方式で政党議席を決め、名簿順（同順位は惜敗率順）で当選者を決める
    var blockResults = [];
    var prWinners = {}; // candidateId -> {block, party}
    data.blocks.forEach(function (b) {
      var lists = {};
      Object.keys(data.proportionalLists[b.id] || {}).forEach(function (party) {
        lists[party] = data.proportionalLists[b.id][party].slice();
      });
      extraCandidates.forEach(function (c) {
        if (!c.dual && !c.prOnly) return;
        var blockId = c.prBlock || (districtById[c.districtId] || {}).proportionalBlock;
        if (blockId !== b.id) return;
        var party = partyOverrides[c.id] || c.party;
        (lists[party] = lists[party] || []).push({
          name: c.name, rank: typeof c.prRank === "number" ? c.prRank : 999,
          candidateId: c.id, dual: !!c.dual, status: c.status || "新", isExtra: true
        });
      });
      var partyVotes = {};
      Object.keys(lists).forEach(function (party) {
        var share = b.baseShares[party] || 0;
        partyVotes[party] = share * factor(party);
      });
      // 当選可能な名簿候補（小選挙区当選者・小選挙区得票率10%未満の重複候補・
      // 無効化された候補を除く）を先に確定する。その人数が政党ごとの
      // 獲得議席の上限になる。
      var eligibleByParty = {};
      Object.keys(lists).forEach(function (party) {
        var key = b.id + "|" + party;
        var order = prOrder[key];
        var hasRanks = Object.prototype.hasOwnProperty.call(prRanks, key);
        var rankOverrides = hasRanks ? (prRanks[key] || {}) : null;
        // 実効順位: prRanks の指定があればそれ、なければ史実順位。
        // prRanks がなく prOrder だけがある旧形式設定では、並び順の位置を
        // 順位として扱い従来の挙動を再現する（未掲載者はその後ろ）。
        function effRank(e) {
          if (rankOverrides) {
            var r = rankOverrides[e.candidateId];
            if (typeof r === "number" && isFinite(r)) return Math.max(1, Math.floor(r));
            return e.rank;
          }
          if (order) {
            var i = order.indexOf(e.candidateId);
            return i >= 0 ? i + 1 : order.length + e.rank;
          }
          return e.rank;
        }
        var eligible = lists[party].filter(function (e) {
          if (prDisabled[e.candidateId]) return false;
          if (e.dual && withdrawn[e.candidateId]) return false;
          var cr = candResult[e.candidateId];
          if (e.dual) {
            if (!cr) return false;          // 撤退等で小選挙区に出ていない
            if (cr.won) return false;       // 小選挙区当選者は比例対象外
            if (cr.share < 10) return false; // 小選挙区得票率10%未満（供託物没収）は比例対象外
          }
          return true;
        }).map(function (e) {
          // 元データを書き換えないよう複製し、実効順位と惜敗率を持たせる。
          // 惜敗率は小選挙区得票率÷当選者得票率（得票数比と同値）。
          // 比例単独候補には惜敗率がないため 0 とする。
          var copy = {};
          Object.keys(e).forEach(function (k) { copy[k] = e[k]; });
          copy.effRank = effRank(e);
          copy.sekihairitsu = e.dual && candResult[e.candidateId]
            ? candResult[e.candidateId].sekihairitsu : 0;
          copy._origIndex = lists[party].indexOf(e);
          copy._orderIndex = order ? order.indexOf(e.candidateId) : -1;
          return copy;
        });
        // 当選順: 名簿順位の昇順 → 同順位内は惜敗率の高い順
        // （実際の制度どおり）→ 同惜敗率は名簿内の並び順（prOrder、
        // なければ史実名簿の並び順）。比例単独候補は惜敗率0として扱うため、
        // 同順位の重複候補（惜敗率あり）より後になり、比例単独同士では
        // 名簿内の並び順で決まる。
        eligible.sort(function (a, b2) {
          if (a.effRank !== b2.effRank) return a.effRank - b2.effRank;
          if (a.sekihairitsu !== b2.sekihairitsu) return b2.sekihairitsu - a.sekihairitsu;
          var oa = a._orderIndex >= 0 ? a._orderIndex : 1e9 + a._origIndex;
          var ob = b2._orderIndex >= 0 ? b2._orderIndex : 1e9 + b2._origIndex;
          if (oa !== ob) return oa - ob;
          return a._origIndex - b2._origIndex;
        });
        eligibleByParty[party] = eligible;
      });
      // ドント方式（名簿候補者数を上限とする）。上限に達した政党は
      // 以後の配分から除外され、あふれた議席は他党へ再配分される。
      // 全党合計の当選可能候補者数が定数に満たない場合のみ欠員が出る。
      var seats = {};
      Object.keys(partyVotes).forEach(function (p) { seats[p] = 0; });
      for (var s = 0; s < b.seats; s++) {
        var best = null, bestVal = -1;
        Object.keys(partyVotes).forEach(function (p) {
          if (seats[p] >= eligibleByParty[p].length) return; // 名簿上限に達した政党は除外
          var v = partyVotes[p] / (seats[p] + 1);
          if (v > bestVal) { bestVal = v; best = p; }
        });
        if (best === null || bestVal <= 0) break;
        seats[best]++;
      }
      // 名簿から当選者を確定（配分議席数は上限以内なので当選者数と一致する）
      var partyResults = {};
      Object.keys(lists).forEach(function (party) {
        var eligible = eligibleByParty[party];
        var winners = eligible.slice(0, seats[party] || 0);
        winners.forEach(function (e) {
          prWinners[e.candidateId] = { block: b.id, party: party, entry: e };
        });
        partyResults[party] = {
          votesShare: partyVotes[party],
          seats: seats[party] || 0,
          winners: winners,
          eligible: eligible,
          cap: eligible.length
        };
      });
      blockResults.push({ block: b, partyResults: partyResults });
    });

    // 議席集計（表示10区分）
    var tally = {};
    DISPLAY_GROUPS.forEach(function (g) { tally[g.id] = { smd: 0, pr: 0, total: 0 }; });
    districtResults.forEach(function (r) {
      if (r.winner) tally[PARTY_TO_GROUP[r.winner.party] || "shoha"].smd++;
    });
    Object.keys(prWinners).forEach(function (id) {
      tally[PARTY_TO_GROUP[prWinners[id].party] || "shoha"].pr++;
    });
    DISPLAY_GROUPS.forEach(function (g) { tally[g.id].total = tally[g.id].smd + tally[g.id].pr; });

    return {
      districtResults: districtResults,
      blockResults: blockResults,
      candResult: candResult,
      prWinners: prWinners,
      tally: tally,
      voteDistributionsApplied: voteDistributionsApplied,
      voteTransfersApplied: voteTransfersApplied
    };
  }

  var api = {
    DISPLAY_GROUPS: DISPLAY_GROUPS,
    PARTY_TO_GROUP: PARTY_TO_GROUP,
    groupOf: groupOf,
    HISTORICAL_CABINET: HISTORICAL_CABINET,
    HISTORICAL_MINISTER_COUNT: HISTORICAL_MINISTER_COUNT,
    personKey: personKey,
    personIdentityKeys: personIdentityKeys,
    ministerKey: ministerKey,
    uniqueMinisters: uniqueMinisters,
    isActiveSenateMember: isActiveSenateMember,
    activeSenateMembers: activeSenateMembers,
    senateTally: senateTally,
    splitCabinetPost: splitCabinetPost,
    expandCabinetPosts: expandCabinetPosts,
    cabinetPostRank: cabinetPostRank,
    sortCabinetPosts: sortCabinetPosts,
    FORMATION_DEFAULT_POSTS: FORMATION_DEFAULT_POSTS,
    formationDefaultCabinet: formationDefaultCabinet,
    formationPreferredTag: formationPreferredTag,
    suggestFormationCabinet: suggestFormationCabinet,
    clearFormationCabinet: clearFormationCabinet,
    normalizeFormationCabinet: normalizeFormationCabinet,
    correction: correction,
    traitTags: traitTags,
    cabinetSummary: cabinetSummary,
    pmElection: pmElection,
    PM_COALITION_DEFAULTS: PM_COALITION_DEFAULTS,
    DEFAULT_FIXED_VOTE_SHARES: DEFAULT_FIXED_VOTE_SHARES,
    SHOHA_PARTIES: SHOHA_PARTIES,
    DEFAULT_SHOHA_FIXED_VOTE_SHARES: DEFAULT_SHOHA_FIXED_VOTE_SHARES,
    INDEPENDENT_FIXED_VOTE_SHARE_DEFAULTS: INDEPENDENT_FIXED_VOTE_SHARE_DEFAULTS,
    IDEOLOGY_AXES: IDEOLOGY_AXES,
    DEFAULT_IDEOLOGY_COORDS: DEFAULT_IDEOLOGY_COORDS,
    DEFAULT_COALITION_PAIRS: DEFAULT_COALITION_PAIRS,
    AUTO_DISTRIBUTION_CAP: AUTO_DISTRIBUTION_CAP,
    fixedVoteShare: fixedVoteShare,
    independentFixedVoteShareDefault: independentFixedVoteShareDefault,
    candidateFixedVoteShare: candidateFixedVoteShare,
    effectiveSupportFactor: effectiveSupportFactor,
    candidateEffectiveSupportFactor: candidateEffectiveSupportFactor,
    normalizeFixedVoteSettings: normalizeFixedVoteSettings,
    ideologyCoords: ideologyCoords,
    normalizeIdeologyCoords: normalizeIdeologyCoords,
    ideologyDistance: ideologyDistance,
    isCoalitionPair: isCoalitionPair,
    RECOMMENDATION_PAIRS: RECOMMENDATION_PAIRS,
    isRecommendationPair: isRecommendationPair,
    hasRecommendation: hasRecommendation,
    transferRate: transferRate,
    transferRateDetail: transferRateDetail,
    autoTransferRateDetail: autoTransferRateDetail,
    normalizeVoteDistributionSetting: normalizeVoteDistributionSetting,
    normalizeVoteDistributionSettings: normalizeVoteDistributionSettings,
    effectiveVoteDistribution: effectiveVoteDistribution,
    simulate: simulate
  };
  global.SimEngine = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
