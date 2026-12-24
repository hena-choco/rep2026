// 固定票・浮動票分離と、思想座標による票の自動配分の検証
// 実行: node tests/vote-model.test.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const engine = require("../js/engine.js");

const dataJs = readFileSync(new URL("../js/data.js", import.meta.url), "utf8");
const sandbox = { window: {} };
vm.runInNewContext(dataJs, sandbox);
const data = sandbox.window.SIM_DATA;

let ok = true;
function check(label, cond) {
  console.log(`${label}: ${cond ? "OK" : "NG"}`);
  if (!cond) ok = false;
}
function near(a, b, eps = 0.01) { return Math.abs(a - b) <= eps; }
function total(r) {
  return Object.values(r.tally).reduce((a, t) => a + t.total, 0);
}

// 0. 無変更で史実議席を完全再現（届出政党ベース・総465）
{
  const base = engine.simulate(data, {});
  check("無変更: 総465議席", total(base) === 465);
  check("無変更: 自民315・中道49・維新36・国民28・参政15・みらい11・共産4・無所属5",
    base.tally.ldp.total === 315 && base.tally.chudo.total === 49 &&
    base.tally.ishin.total === 36 && base.tally.kokumin.total === 28 &&
    base.tally.sansei.total === 15 && base.tally.mirai.total === 11 &&
    base.tally.jcp.total === 4 && base.tally.ind.total === 5);
}

// 1. 固定票割合・思想座標の初期値
check("固定票割合の初期値（自民50・中道45・維新35・国民30・参政25・みらい15・共産70・れいわ30・減税40・保守35・社民60・諸派50・無所属70）",
  JSON.stringify(engine.DEFAULT_FIXED_VOTE_SHARES) === JSON.stringify({
    ldp: 50, chudo: 45, ishin: 35, kokumin: 30, sansei: 25, mirai: 15,
    jcp: 70, reiwa: 30, genzei: 40, hoshu: 35, sdp: 60, shoha: 50, ind: 70
  }));
check("諸派の党派別固定票割合の初期値（大和50・再生30・世界平和50・一番星50・核融合30・未来進歩30・日本自由40・無所属連合30・心50・安楽死40・その他50）",
  JSON.stringify(engine.DEFAULT_SHOHA_FIXED_VOTE_SHARES) === JSON.stringify({
    yamato: 50, saisei: 30, seihei: 50, ichibanboshi: 50, kakuyugo: 30,
    miraishinpo: 30, nihonjiyu: 40, mushozokurengo: 30, shinnoto: 50,
    anraku: 40, other: 50
  }));
check("無所属候補の固定票割合の初期値（現職70・前職60・元職55・新人40）",
  JSON.stringify(engine.INDEPENDENT_FIXED_VOTE_SHARE_DEFAULTS) === JSON.stringify({
    incumbent: 70, previous: 60, former: 55, newcomer: 40
  }) &&
  engine.independentFixedVoteShareDefault({ status: "前" }) === 70 &&
  engine.independentFixedVoteShareDefault({ status: "前", isExtra: true }) === 60 &&
  engine.independentFixedVoteShareDefault({ status: "元" }) === 55 &&
  engine.independentFixedVoteShareDefault({ status: "新" }) === 40);
check("思想座標の初期値（4軸・自民・中道・維新・国民・参政・みらい・共産・れいわ・減税・保守・社民の11党）",
  JSON.stringify(engine.DEFAULT_IDEOLOGY_COORDS.ldp) === "[0,5,-3,-4]" &&
  JSON.stringify(engine.DEFAULT_IDEOLOGY_COORDS.chudo) === "[2,-2,3,0]" &&
  JSON.stringify(engine.DEFAULT_IDEOLOGY_COORDS.ishin) === "[-2,4,-2,-3]" &&
  JSON.stringify(engine.DEFAULT_IDEOLOGY_COORDS.kokumin) === "[1,1,0,-3]" &&
  JSON.stringify(engine.DEFAULT_IDEOLOGY_COORDS.sansei) === "[0,4,-5,-2]" &&
  JSON.stringify(engine.DEFAULT_IDEOLOGY_COORDS.mirai) === "[-2,0,4,2]" &&
  JSON.stringify(engine.DEFAULT_IDEOLOGY_COORDS.jcp) === "[5,-5,4,5]" &&
  JSON.stringify(engine.DEFAULT_IDEOLOGY_COORDS.reiwa) === "[5,-5,5,5]" &&
  JSON.stringify(engine.DEFAULT_IDEOLOGY_COORDS.genzei) === "[-2,4,-4,-3]" &&
  JSON.stringify(engine.DEFAULT_IDEOLOGY_COORDS.hoshu) === "[-2,5,-5,-5]" &&
  JSON.stringify(engine.DEFAULT_IDEOLOGY_COORDS.sdp) === "[4,-5,5,5]" &&
  !engine.DEFAULT_IDEOLOGY_COORDS.ind && !engine.DEFAULT_IDEOLOGY_COORDS.shoha);
check("思想座標の軸ラベル（経済・安全保障・価値観・エネルギー）",
  JSON.stringify(engine.IDEOLOGY_AXES.map((a) => [a.name, a.negative, a.positive])) ===
    JSON.stringify([
      ["経済", "市場重視", "再分配"],
      ["安全保障", "護憲", "改憲"],
      ["価値観", "保守", "リベラル"],
      ["エネルギー", "原発推進", "脱原発"]
    ]));
check("エネルギー軸の初期値（自民-4・中道0・維新-3・国民-3・参政-2・みらい+2・共産+5・れいわ+5・減税-3・保守-5・社民+5）",
  engine.DEFAULT_IDEOLOGY_COORDS.ldp[3] === -4 &&
  engine.DEFAULT_IDEOLOGY_COORDS.chudo[3] === 0 &&
  engine.DEFAULT_IDEOLOGY_COORDS.ishin[3] === -3 &&
  engine.DEFAULT_IDEOLOGY_COORDS.kokumin[3] === -3 &&
  engine.DEFAULT_IDEOLOGY_COORDS.sansei[3] === -2 &&
  engine.DEFAULT_IDEOLOGY_COORDS.mirai[3] === 2 &&
  engine.DEFAULT_IDEOLOGY_COORDS.jcp[3] === 5 &&
  engine.DEFAULT_IDEOLOGY_COORDS.reiwa[3] === 5 &&
  engine.DEFAULT_IDEOLOGY_COORDS.genzei[3] === -3 &&
  engine.DEFAULT_IDEOLOGY_COORDS.hoshu[3] === -5 &&
  engine.DEFAULT_IDEOLOGY_COORDS.sdp[3] === 5);

// 2. 固定票の効き方: 得票倍率 = 固定票割合 + 浮動票割合 × 支持率変化率
check("固定票: 変化率1.0では固定票割合によらず倍率1.0（史実再現）",
  engine.effectiveSupportFactor("jcp", 1.0) === 1 &&
  engine.effectiveSupportFactor("jcp", 1.0, { jcp: 0 }) === 1 &&
  engine.effectiveSupportFactor("jcp", 1.0, { jcp: 100 }) === 1);
check("固定票: 共産（固定70%）は支持率2倍で得票×1.30、みらい（固定15%）は×1.85",
  near(engine.effectiveSupportFactor("jcp", 2), 1.3) &&
  near(engine.effectiveSupportFactor("mirai", 2), 1.85));
check("固定票: 共産は支持率半減で得票×0.85、みらいは×0.575（固定票が高いほど動きにくい）",
  near(engine.effectiveSupportFactor("jcp", 0.5), 0.85) &&
  near(engine.effectiveSupportFactor("mirai", 0.5), 0.575));
check("固定票: 全政党で2倍・半減の得票倍率が式どおり（固定+浮動×変化率）",
  Object.entries(engine.DEFAULT_FIXED_VOTE_SHARES).every(([g, fixed]) =>
    near(engine.effectiveSupportFactor(g, 2), fixed / 100 + (1 - fixed / 100) * 2, 1e-9) &&
    near(engine.effectiveSupportFactor(g, 0.5), fixed / 100 + (1 - fixed / 100) * 0.5, 1e-9)));
check("固定票: 割合を0%に上書きすると変化率がそのまま掛かり、100%では動かない",
  near(engine.effectiveSupportFactor("ldp", 2, { ldp: 0 }), 2) &&
  near(engine.effectiveSupportFactor("ldp", 2, { ldp: 100 }), 1));
{
  // 小選挙区・比例とも同じ固定票割合が効く: 共産支持率2倍では
  // 比例得票率が基礎票×1.30になり、固定票0%上書きでは×2.00になる
  const doubled = engine.simulate(data, { supportFactors: { jcp: 2 } });
  const noFixed = engine.simulate(data, {
    supportFactors: { jcp: 2 }, fixedVoteShares: { jcp: 0 }
  });
  const block = data.blocks.find((b) => b.id === "kinki");
  const prShare = (r) => r.blockResults.find((b) => b.block.id === "kinki")
    .partyResults.jcp.votesShare;
  check("固定票: 比例得票にも同じ割合が適用される（共産2倍で基礎票×1.30）",
    near(prShare(doubled), block.baseShares.jcp * 1.3, 0.001) &&
    near(prShare(noFixed), block.baseShares.jcp * 2, 0.001));
  check("固定票: 固定票割合を変えても無変更（変化率1.0）では史実議席のまま",
    total(engine.simulate(data, {
      fixedVoteShares: { ldp: 0, chudo: 100, jcp: 10 }
    })) === 465 &&
    engine.simulate(data, { fixedVoteShares: { ldp: 0, chudo: 100 } })
      .tally.ldp.total === 315);
}

// 2b. 諸派の党派別・無所属の候補者別固定票割合
{
  check("諸派: 党派別の初期値で得票倍率が決まる（大和50%→2倍で×1.50、再生30%→×1.70、その他50%→×1.50）",
    near(engine.effectiveSupportFactor("yamato", 2), 1.5) &&
    near(engine.effectiveSupportFactor("saisei", 2), 1.7) &&
    near(engine.effectiveSupportFactor("other", 2), 1.5) &&
    near(engine.effectiveSupportFactor("anraku", 0.5), 0.7));
  check("諸派: 党派別上書きが効き、諸派グループ値より優先される",
    near(engine.effectiveSupportFactor("yamato", 2, { shoha: 50 }, { yamato: 0 }), 2) &&
    near(engine.effectiveSupportFactor("yamato", 2, { shoha: 0 }), 2)); // 旧形式互換
  // 比例: 諸派の比例擁立は北陸信越の安楽死制度を考える会のみ（固定40%）
  const shohaDoubled = engine.simulate(data, { supportFactors: { shoha: 2 } });
  const hokuriku = data.blocks.find((b) => b.id === "hokuriku-shinetsu");
  const hokurikuResult = shohaDoubled.blockResults
    .find((b) => b.block.id === "hokuriku-shinetsu").partyResults;
  check("諸派: 比例得票に党派別の割合が適用される（安楽死40%→2倍で基礎票×1.60）",
    near(hokurikuResult.anraku.votesShare, hokuriku.baseShares.anraku * 1.6, 0.001));
  // 小選挙区の諸派（日本大和党）候補にも党派別（50%）が効く
  const otherCand = data.constituencies.flatMap((d) => d.candidates)
    .find((c) => c.party === "yamato" && c.baseSupport > 1);
  const base = engine.simulate(data, {});
  check("諸派: 小選挙区の諸派候補は大和50%で2倍時に得票×1.50",
    near(shohaDoubled.candResult[otherCand.id].share /
      base.candResult[otherCand.id].share, 1.5, 0.001));

  // 無所属: 新・前・元による初期値が候補者ごとに効く
  const indCands = data.constituencies.flatMap((d) => d.candidates)
    .filter((c) => c.party === "ind" && c.baseSupport > 1);
  const indByStatus = {};
  for (const c of indCands) if (!indByStatus[c.status]) indByStatus[c.status] = c;
  const indDoubled = engine.simulate(data, { supportFactors: { ind: 2 } });
  const ratio = (r, c) => r.candResult[c.id].share / base.candResult[c.id].share;
  check("無所属: 前（現職70%）は支持率2倍で得票×1.30、元（55%）は×1.45、新（40%）は×1.60",
    near(ratio(indDoubled, indByStatus["前"]), 1.3, 0.001) &&
    near(ratio(indDoubled, indByStatus["元"]), 1.45, 0.001) &&
    near(ratio(indDoubled, indByStatus["新"]), 1.6, 0.001));
  const indOverride = engine.simulate(data, {
    supportFactors: { ind: 2 },
    independentFixedVoteShares: {
      [indByStatus["前"].id]: 0, [indByStatus["新"].id]: 100
    }
  });
  check("無所属: 候補者別上書き（0%→×2.00、100%→×1.00）が効く",
    near(ratio(indOverride, indByStatus["前"]), 2, 0.001) &&
    near(ratio(indOverride, indByStatus["新"]), 1, 0.001) &&
    near(ratio(indOverride, indByStatus["元"]), 1.45, 0.001));
  check("無所属: 比例用グループ値は従来どおり（初期値70%で2倍→×1.30）",
    near(engine.effectiveSupportFactor("ind", 2), 1.3) &&
    near(engine.effectiveSupportFactor("ind", 2, { ind: 0 }), 2));
  check("諸派・無所属の固定票を変えても無変更（変化率1.0）では史実議席のまま",
    (() => {
      const r = engine.simulate(data, {
        shohaFixedVoteShares: { yamato: 0, saisei: 100 },
        independentFixedVoteShares: { [indByStatus["前"].id]: 0 }
      });
      return total(r) === 465 && r.tally.ldp.total === 315 &&
        r.tally.chudo.total === 49 && r.tally.kokumin.total === 28 &&
        r.tally.ind.total === 5;
    })());
}

// 2c. 設定の保存・読み込み（version 7）と旧設定（version 6以前）の移行
{
  // 2026年版では旧初期値（version 6）と現行初期値が同じため、
  // 旧初期値のままの設定はそのまま現行初期値になる
  const oldDefaults = { ...engine.DEFAULT_FIXED_VOTE_SHARES };
  const migrated = engine.normalizeFixedVoteSettings({
    version: 6, fixedVoteShares: oldDefaults
  });
  check("設定移行: version 6で旧初期値のままなら新しい初期値へ移行する",
    JSON.stringify(migrated.fixedVoteShares) ===
      JSON.stringify(engine.DEFAULT_FIXED_VOTE_SHARES) &&
    JSON.stringify(migrated.shohaFixedVoteShares) ===
      JSON.stringify(engine.DEFAULT_SHOHA_FIXED_VOTE_SHARES) &&
    JSON.stringify(migrated.independentFixedVoteShares) === "{}");
  const kept = engine.normalizeFixedVoteSettings({
    version: 6,
    fixedVoteShares: { ...oldDefaults, ldp: 60, jcp: 60, shoha: 80 }
  });
  check("設定移行: version 6で変更済みの項目は保持し、諸派グループ値は全党派へ引き継ぐ",
    kept.fixedVoteShares.ldp === 60 && kept.fixedVoteShares.jcp === 60 &&
    kept.fixedVoteShares.mirai === 15 &&
    Object.values(kept.shohaFixedVoteShares).every((v) => v === 80));
  const v5 = engine.normalizeFixedVoteSettings({ version: 5 });
  const noVersion = engine.normalizeFixedVoteSettings({});
  check("設定移行: version 5以前・項目なしでも新しい初期値で補われ壊れない",
    JSON.stringify(v5.fixedVoteShares) ===
      JSON.stringify(engine.DEFAULT_FIXED_VOTE_SHARES) &&
    JSON.stringify(noVersion.shohaFixedVoteShares) ===
      JSON.stringify(engine.DEFAULT_SHOHA_FIXED_VOTE_SHARES));
  const v7 = {
    version: 7,
    fixedVoteShares: { ...engine.DEFAULT_FIXED_VOTE_SHARES, ldp: 55 },
    shohaFixedVoteShares: { yamato: 150, saisei: 10 },
    independentFixedVoteShares: { "cand-a": 33, "cand-b": "x", "cand-c": -5 }
  };
  const roundTrip = engine.normalizeFixedVoteSettings(
    JSON.parse(JSON.stringify(v7)));
  check("設定保存: version 7の党派別・候補者別が往復し、不正値は範囲内・初期値に落とす",
    roundTrip.fixedVoteShares.ldp === 55 &&
    roundTrip.shohaFixedVoteShares.yamato === 100 &&
    roundTrip.shohaFixedVoteShares.saisei === 10 &&
    roundTrip.shohaFixedVoteShares.seihei === 50 &&
    roundTrip.independentFixedVoteShares["cand-a"] === 33 &&
    !("cand-b" in roundTrip.independentFixedVoteShares) &&
    roundTrip.independentFixedVoteShares["cand-c"] === 0);
}

// 2d. 思想座標の設定保存（4軸）と旧設定（5要素配列）の読み込み
{
  const four = engine.normalizeIdeologyCoords({
    chudo: [1, 3, 4, -5], ldp: [9, 0, 0, 0]
  }, 11);
  check("設定保存: 4軸座標が往復し、範囲外は-5〜+5に落とす",
    JSON.stringify(four.chudo) === "[1,3,4,-5]" && four.ldp[0] === 5 &&
    JSON.stringify(engine.normalizeIdeologyCoords(
      JSON.parse(JSON.stringify(four)), 11)) === JSON.stringify(four));
  // 旧設定（version 10以前）の5要素配列は2番目の要素を除いて読む
  const old5 = engine.normalizeIdeologyCoords({
    ldp: [0, 3, 5, -3, -4], chudo: [1, 2, 3, 4, -5],
    kokumin: [1, -1, 1, 0, -3]
  }, 10);
  check("設定移行: 旧設定の5要素配列は2番目の要素を除いて4軸になる",
    JSON.stringify(old5.ldp) === "[0,5,-3,-4]" &&
    JSON.stringify(old5.chudo) === "[1,3,4,-5]" &&
    JSON.stringify(old5.kokumin) === "[1,1,0,-3]" &&
    JSON.stringify(old5.jcp) === "[5,-5,4,5]");
  check("設定移行: 旧5要素配列でも配分の重みは4軸で計算される",
    near(engine.transferRate("chudo", "jcp", {
      ideologyCoords: { chudo: [2, 1, -2, 3, 0], jcp: [5, 4, -5, 4, 5] },
      coalitionPairs: [], recommended: false
    }), engine.transferRate("chudo", "jcp", {
      coalitionPairs: [], recommended: false
    }), 0.001));
  // version 7以前の4要素配列（旧順序・エネルギーなし）も移行できる
  const old4 = engine.normalizeIdeologyCoords({
    ldp: [0, 3, 5, -3], chudo: [0, 0, 0, 0], kokumin: [1, -1, 1, 0]
  }, 7);
  check("設定移行: version 7以前の旧順序4要素では2番目を除きエネルギーに初期値を補う",
    JSON.stringify(old4.ldp) === "[0,5,-3,-4]" &&
    JSON.stringify(old4.chudo) === "[0,0,0,0]" &&
    JSON.stringify(old4.kokumin) === "[1,1,0,-3]" &&
    JSON.stringify(old4.jcp) === "[5,-5,4,5]");
  // 手動配分は座標の移行で変更しない
  check("設定移行: 手動配分は変更しない",
    JSON.stringify(engine.normalizeVoteDistributionSettings({
      version: 10,
      voteDistributions: { from: { manual: true, shares: { to: 42 } } }
    })) === JSON.stringify({
      from: { manual: true, shares: { to: 42 } }
    }));
}

// 3. 配分の重み（従来の配分の重み式）の自動計算（4軸RMS）
{
  const rate = engine.transferRate("chudo", "jcp");
  console.log(`  中道→共産の配分の重み: ${rate.toFixed(1)}%（代表例・約50%）`);
  check("配分の重み代表例: 中道→共産は50.1%（4軸RMS・上乗せなし）", near(rate, 50.1, 0.05));
  check("配分の重み: 距離は4軸差のRMS（中道-共産で√11≈3.32）",
    near(engine.ideologyDistance("chudo", "jcp"), Math.sqrt(44 / 4), 0.001));
  check("配分の重み: 共産→中道も同値（推薦関係の上乗せなし）",
    near(engine.transferRate("jcp", "chudo"), rate, 0.001));
  // 連立（自民＋維新）・推薦関係の上乗せは+15を一度だけ
  const coalition = engine.transferRateDetail("ishin", "ldp");
  const noBonus = engine.transferRate("ishin", "ldp", {
    coalitionPairs: [], recommended: false
  });
  console.log(`  維新→自民の配分の重み: ${coalition.rate.toFixed(1)}%` +
    `（基礎${coalition.baseRate.toFixed(1)}%+連立・推薦15）`);
  check("配分の重み代表例: 維新→自民は基礎約70.3%+15で上限85.0%（上乗せは一度だけ）",
    coalition.coalition && coalition.recommended && coalition.bonus === 15 &&
    near(coalition.distance, Math.sqrt(7 / 4), 0.001) &&
    near(noBonus, 70.3, 0.05) && coalition.rate === 85 &&
    near(engine.transferRate("ldp", "ishin"), 85, 0.001));
  const kokuminChudo = engine.transferRateDetail("kokumin", "chudo");
  console.log(`  国民→中道の配分の重み: ${kokuminChudo.rate.toFixed(1)}%（上乗せなし）`);
  check("配分の重み代表例: 国民→中道は約57.9%（4軸RMS・上乗せなし）",
    kokuminChudo.bonus === 0 &&
    near(kokuminChudo.distance, Math.sqrt(28 / 4), 0.001) &&
    near(kokuminChudo.rate, 57.9, 0.05));
  check("配分の重み代表例: 対立する自民→共産は約10.5%",
    near(engine.transferRate("ldp", "jcp"), 10.5, 0.05));
  check("配分の重み: 連立・推薦の上乗せは上限85%",
    engine.transferRate("ishin", "ldp", {
      ideologyCoords: { ishin: [0, 0, 0, 0], ldp: [0, 0, 0, 0] }
    }) === 85);
  check("配分の重み: 同政党内は90%",
    engine.transferRate("chudo", "chudo") === 90 &&
    engine.transferRate("ldp", "ldp") === 90);
  check("配分の重み: 無所属・諸派が関わる場合は一律30%",
    engine.transferRate("ind", "chudo") === 30 &&
    engine.transferRate("chudo", "ind") === 30 &&
    engine.transferRate("yamato", "ldp") === 30 &&
    engine.transferRate("ind", "ind") === 30);
  check("配分の重み: 座標を近づけると配分の重みが上がる（座標は変更可能）",
    engine.transferRate("ldp", "chudo", {
      ideologyCoords: { ldp: [2, -2, 3, 0] }
    }) > engine.transferRate("ldp", "chudo"));
  check("配分の重み: エネルギー軸だけ近づけても配分の重みが上がる（4軸目が効く）",
    engine.transferRate("ldp", "chudo", {
      ideologyCoords: { ldp: [0, 5, -3, 0] },
      coalitionPairs: [], recommended: false
    }) > engine.transferRate("ldp", "chudo", {
      coalitionPairs: [], recommended: false
    }));
}

// 4. 撤退時に残存候補全員へ自動配分される
{
  // 中道・共産・自民がそろう選挙区を探す（北海道1区: 自民・中道・国民・参政・共産）
  const district = data.constituencies.find((d) =>
    d.candidates.some((c) => c.party === "chudo") &&
    d.candidates.some((c) => c.party === "jcp") &&
    d.candidates.some((c) => c.party === "ldp"));
  const byParty = (party) => district.candidates.find((c) => c.party === party);
  const chudo = byParty("chudo"), jcp = byParty("jcp"), ldp = byParty("ldp");
  const kokumin = byParty("kokumin"), sansei = byParty("sansei");
  const base = engine.simulate(data, {});
  const baseShare = (c) => base.candResult[c.id].share;
  const allocOf = (applied, to) =>
    applied.allocations.find((a) => a.toCandidateId === to.id);

  // 不出馬にすると、設定なしでも残存候補全員へ自動配分される
  const moved = engine.simulate(data, { withdrawn: { [chudo.id]: true } });
  const applied = moved.voteDistributionsApplied[0];
  console.log(`  ${district.districtName}: ${chudo.name}（中道・予測${applied.predictedShare.toFixed(1)}%）撤退時の自動配分 ` +
    applied.allocations.map((a) => {
      const to = district.candidates.find((c) => c.id === a.toCandidateId);
      return `${to.name}（${to.party}）${a.share.toFixed(1)}%`;
    }).join(" / ") + ` / 棄権・白票${applied.abstentionShare.toFixed(1)}%`);
  check("自動配分: 残存候補全員が配分先になり、合計は80%以下・棄権分20%以上で合わせて100%",
    moved.voteDistributionsApplied.length === 1 && !applied.manual &&
    applied.allocations.length === district.candidates.length - 1 &&
    applied.totalShare <= 80 + 1e-9 && applied.abstentionShare >= 20 - 1e-9 &&
    near(applied.totalShare + applied.abstentionShare, 100, 1e-9));
  check("自動配分: 上限は80%（AUTO_DISTRIBUTION_CAP）",
    engine.AUTO_DISTRIBUTION_CAP === 80);
  check("自動配分: 重み合計が80%超のときは比例縮小して合計80%・棄権20%",
    applied.weightTotal > 80 && applied.normalized &&
    near(applied.totalShare, 80, 1e-9) && near(applied.abstentionShare, 20, 1e-9) &&
    applied.allocations.every((a) =>
      near(a.share, a.weight * 80 / applied.weightTotal, 1e-9)));
  check("自動配分: 配分比率は重みの比率のまま（比例縮小しても不変）",
    applied.allocations.every((a) =>
      near(a.share / applied.totalShare, a.weight / applied.weightTotal, 1e-9)) &&
    near(allocOf(applied, jcp).share / allocOf(applied, ldp).share,
      allocOf(applied, jcp).weight / allocOf(applied, ldp).weight, 1e-9));
  // 代表例: 北海道1区・道下大樹（中道）撤退（重み合計約166%→合計80%へ比例縮小）
  check("代表例: 北海道1区・道下大樹撤退は国民27.9/共産24.1/自民14.2/参政13.8/棄権20.0前後",
    district.districtName === "北海道第1区" && chudo.name === "道下大樹" &&
    near(allocOf(applied, kokumin).share, 27.9, 0.15) &&
    near(allocOf(applied, jcp).share, 24.1, 0.15) &&
    near(allocOf(applied, ldp).share, 14.2, 0.15) &&
    near(allocOf(applied, sansei).share, 13.8, 0.15) &&
    near(applied.abstentionShare, 20.0, 0.15));
  check("自動配分: 思想座標が近い政党ほど配分が多い（国民>共産>自民>参政）",
    allocOf(applied, kokumin).share > allocOf(applied, jcp).share &&
    allocOf(applied, jcp).share > allocOf(applied, ldp).share &&
    allocOf(applied, ldp).share > allocOf(applied, sansei).share);
  check("自動配分: 各配分先に撤退候補の予測得票×配分率が上乗せされる",
    applied.allocations.every((a) =>
      near(a.amount, baseShare(chudo) * a.share / 100, 0.001) &&
      near(moved.candResult[a.toCandidateId].transferIn, a.amount, 0.001) &&
      near(moved.candResult[a.toCandidateId].share,
        baseShare(district.candidates.find((c) => c.id === a.toCandidateId)) +
          a.amount, 0.001)));
  check("自動配分: 撤退候補自身は結果に現れず、総議席465を維持",
    !moved.candResult[chudo.id] && total(moved) === 465);

  // 重み合計が80%以下の場合はそのまま配分し、残りが棄権になる（正規化しない）
  {
    const eff = engine.effectiveVoteDistribution(
      { id: "from", party: "ldp" },
      [{ id: "a", party: "chudo" }, { id: "b", party: "jcp" }],
      null, data.profiles, {});
    check("自動配分: 重み合計80%以下では比例拡大せず重みどおり配分し、残りが棄権になる",
      eff.weightTotal < 80 && !eff.normalized &&
      near(eff.totalShare, eff.weightTotal, 1e-9) &&
      near(eff.abstentionShare, 100 - eff.weightTotal, 1e-9) &&
      eff.allocations.every((a) => near(a.share, a.weight, 1e-9)));
    // 重み合計60%（無所属・諸派への一律30%×2）なら配分合計60%・棄権40%
    const sixty = engine.effectiveVoteDistribution(
      { id: "from", party: "chudo" },
      [{ id: "a", party: "ind" }, { id: "b", party: "yamato" }],
      null, data.profiles, {});
    check("自動配分: 重み合計60%なら配分合計60%・棄権40%（上限まで拡大しない）",
      near(sixty.weightTotal, 60, 1e-9) && !sixty.normalized &&
      near(sixty.totalShare, 60, 1e-9) &&
      near(sixty.abstentionShare, 40, 1e-9) &&
      sixty.allocations.every((a) => near(a.share, 30, 1e-9)));
    // 配分先が同政党内1人だけ（重み90%）でも合計80%・棄権20%に収まる
    const sameParty = engine.effectiveVoteDistribution(
      { id: "from", party: "chudo" },
      [{ id: "a", party: "chudo" }],
      null, data.profiles, {});
    check("自動配分: 同政党内（重み90%）でも合計80%・棄権20%",
      near(sameParty.weightTotal, 90, 1e-9) && sameParty.normalized &&
      near(sameParty.allocations[0].share, 80, 1e-9) &&
      near(sameParty.abstentionShare, 20, 1e-9));
  }
  // 全選挙区・全候補者で自動配分の合計が80%を超えず、棄権分は20%以上
  {
    let allOk = true;
    for (const d of data.constituencies) {
      for (const c of d.candidates) {
        const eff = engine.effectiveVoteDistribution(
          c, d.candidates.filter((x) => x.id !== c.id),
          null, data.profiles, {});
        if (eff.totalShare > 80 + 1e-9 || eff.abstentionShare < 20 - 1e-9 ||
            !near(eff.totalShare + eff.abstentionShare, 100, 1e-9)) allOk = false;
        if (eff.weightTotal > 80 && !near(eff.totalShare, 80, 1e-9)) allOk = false;
        if (eff.weightTotal <= 80 &&
            !near(eff.totalShare, eff.weightTotal, 1e-9)) allOk = false;
        // 配分比率は重みの比率のまま
        if (eff.weightTotal > 0 && eff.allocations.some((a) =>
            !near(a.share / eff.totalShare, a.weight / eff.weightTotal, 1e-9))) {
          allOk = false;
        }
      }
    }
    check("自動配分: 全選挙区・全候補者で合計80%以下・棄権20%以上（超える場合のみ比例縮小、比率不変）",
      allOk);
  }

  // 手動調整: 他候補を0%にして一本化できる
  const unified = engine.simulate(data, {
    withdrawn: { [chudo.id]: true },
    voteDistributions: { [chudo.id]: { manual: true, shares: { [jcp.id]: 67 } } }
  });
  const unifiedApplied = unified.voteDistributionsApplied[0];
  check("手動配分: 他候補を0%にして共産へ一本化できる（残りは棄権）",
    unifiedApplied.manual &&
    near(allocOf(unifiedApplied, jcp).share, 67, 1e-9) &&
    unifiedApplied.allocations.filter((a) => a.toCandidateId !== jcp.id)
      .every((a) => a.share === 0) &&
    near(unifiedApplied.abstentionShare, 33, 1e-9) &&
    near(unified.candResult[jcp.id].share, baseShare(jcp) + baseShare(chudo) * 0.67, 0.001) &&
    near(unified.candResult[ldp.id].share, baseShare(ldp), 0.001));
  // 手動配分には上限80%を適用せず、合計100%まで配分できる（一本化・分割とも）
  const manualFull = engine.simulate(data, {
    withdrawn: { [chudo.id]: true },
    voteDistributions: { [chudo.id]: { manual: true, shares: { [jcp.id]: 100 } } }
  });
  const manualFullApplied = manualFull.voteDistributionsApplied[0];
  check("手動配分: 共産へ100%一本化できる（上限80%は自動配分のみ）",
    manualFullApplied.manual &&
    near(allocOf(manualFullApplied, jcp).share, 100, 1e-9) &&
    near(manualFullApplied.totalShare, 100, 1e-9) &&
    near(manualFullApplied.abstentionShare, 0, 1e-9) &&
    near(manualFull.candResult[jcp.id].share,
      baseShare(jcp) + baseShare(chudo), 0.001));
  const manualSplit = engine.simulate(data, {
    withdrawn: { [chudo.id]: true },
    voteDistributions: {
      [chudo.id]: { manual: true, shares: { [jcp.id]: 60, [kokumin.id]: 40 } }
    }
  });
  check("手動配分: 分割でも合計100%まで配分できる",
    near(manualSplit.voteDistributionsApplied[0].totalShare, 100, 1e-9) &&
    near(manualSplit.voteDistributionsApplied[0].abstentionShare, 0, 1e-9));
  check("手動配分: 表示用の自動配分率（autoShare）は上限80%の自動配分の値",
    near(allocOf(manualFullApplied, jcp).autoShare,
      allocOf(applied, jcp).share, 1e-9));
  // 手動配分の合計が100%を超える設定は比例縮小されて100%に収まる
  const over = engine.simulate(data, {
    withdrawn: { [chudo.id]: true },
    voteDistributions: {
      [chudo.id]: { manual: true, shares: { [jcp.id]: 80, [ldp.id]: 80 } }
    }
  });
  check("手動配分: 合計100%超の設定は比例縮小され合計100%になる",
    near(over.voteDistributionsApplied[0].totalShare, 100, 1e-9) &&
    near(allocOf(over.voteDistributionsApplied[0], jcp).share, 50, 1e-9) &&
    near(allocOf(over.voteDistributionsApplied[0], ldp).share, 50, 1e-9));
  // 手動配分は思想座標を変更しても上書きされず、自動配分は追従する
  const coordsMoved = { ideologyCoords: { chudo: [-5, 5, -5, -5] } };
  const manualAfterCoords = engine.simulate(data, {
    withdrawn: { [chudo.id]: true }, ...coordsMoved,
    voteDistributions: { [chudo.id]: { manual: true, shares: { [jcp.id]: 50 } } }
  });
  const autoAfterCoords = engine.simulate(data, {
    withdrawn: { [chudo.id]: true }, ...coordsMoved
  });
  check("手動配分は座標変更で上書きされず、自動配分は座標変更に追従する",
    near(allocOf(manualAfterCoords.voteDistributionsApplied[0], jcp).share, 50, 1e-9) &&
    allocOf(autoAfterCoords.voteDistributionsApplied[0], jcp).share <
      allocOf(applied, jcp).share);

  // 複数候補の撤退はそれぞれ独立に配分し合算する
  const multi = engine.simulate(data, {
    withdrawn: { [chudo.id]: true, [kokumin.id]: true }
  });
  const multiJcp = multi.voteDistributionsApplied.reduce((sum, d) => {
    const a = d.allocations.find((x) => x.toCandidateId === jcp.id);
    return sum + (a ? a.amount : 0);
  }, 0);
  check("複数撤退: それぞれ独立に配分され、配分先では合算される",
    multi.voteDistributionsApplied.length === 2 &&
    multi.voteDistributionsApplied.every((d) =>
      d.allocations.every((a) =>
        a.toCandidateId !== chudo.id && a.toCandidateId !== kokumin.id)) &&
    near(multi.candResult[jcp.id].transferIn, multiJcp, 0.001) &&
    near(multi.candResult[jcp.id].share, baseShare(jcp) + multiJcp, 0.001) &&
    total(multi) === 465);

  // 配分先が後から不出馬になった場合
  // 自動配分: 残存候補で再計算し、上限80%を適用する（北海道1区で共産が
  // 不出馬になると重み合計は約116%で、合計80%・棄権20%へ再正規化される）
  const autoRecipientGone = engine.simulate(data, {
    withdrawn: { [chudo.id]: true, [jcp.id]: true }
  });
  const chudoApplied = autoRecipientGone.voteDistributionsApplied
    .find((d) => d.fromCandidateId === chudo.id);
  check("配分先不出馬（自動）: 残存候補で再計算し、重み合計80%超では合計80%・棄権20%へ再正規化",
    chudoApplied.allocations.every((a) => a.toCandidateId !== jcp.id) &&
    chudoApplied.weightTotal > 80 && chudoApplied.normalized &&
    near(chudoApplied.totalShare, 80, 1e-9) &&
    near(chudoApplied.abstentionShare, 20, 1e-9) &&
    near(allocOf(chudoApplied, kokumin).share,
      allocOf(chudoApplied, kokumin).weight * 80 / chudoApplied.weightTotal, 1e-9) &&
    allocOf(chudoApplied, kokumin).share > allocOf(applied, kokumin).share);
  // 自動配分で重み合計が80%超のままなら、残存候補へ再正規化される
  {
    const from = { id: "from", party: "chudo" };
    const all = [
      { id: "a", party: "jcp" }, { id: "b", party: "sdp" },
      { id: "c", party: "kokumin" }, { id: "d", party: "ldp" }
    ];
    const before = engine.effectiveVoteDistribution(from, all, null, data.profiles, {});
    const after = engine.effectiveVoteDistribution(
      from, all.filter((x) => x.id !== "c"), null, data.profiles, {});
    check("配分先不出馬（自動・重み合計80%超）: 残存候補へ再正規化され合計80%・棄権20%を保つ",
      before.weightTotal > 80 && after.weightTotal > 80 &&
      near(before.totalShare, 80, 1e-9) && near(after.totalShare, 80, 1e-9) &&
      near(after.abstentionShare, 20, 1e-9) &&
      after.allocations.find((a) => a.toCandidateId === "a").share >
        before.allocations.find((a) => a.toCandidateId === "a").share);
  }
  // 自動配分で重み合計が80%以下なら、残存候補の配分率は変わらず
  // 不出馬になった配分先の分は棄権になる（再正規化で増やさない）
  {
    const from = { id: "from", party: "ldp" };
    const all = [
      { id: "a", party: "chudo" }, { id: "b", party: "jcp" },
      { id: "c", party: "sdp" }
    ];
    const before = engine.effectiveVoteDistribution(from, all, null, data.profiles, {});
    const after = engine.effectiveVoteDistribution(
      from, all.filter((x) => x.id !== "c"), null, data.profiles, {});
    check("配分先不出馬（自動・重み合計80%以下）: 配分率不変・その分は棄権",
      before.weightTotal <= 80 && after.weightTotal <= 80 &&
      !before.normalized && !after.normalized &&
      near(after.allocations.find((a) => a.toCandidateId === "a").share,
        before.allocations.find((a) => a.toCandidateId === "a").share, 1e-9) &&
      near(after.totalShare, after.weightTotal, 1e-9) &&
      near(after.abstentionShare, 100 - after.weightTotal, 1e-9) &&
      after.abstentionShare > before.abstentionShare);
  }
  // 手動配分: 再正規化せず、その分は棄権扱いになる
  const manualRecipientGone = engine.simulate(data, {
    withdrawn: { [chudo.id]: true, [jcp.id]: true },
    voteDistributions: {
      [chudo.id]: { manual: true, shares: { [jcp.id]: 50, [kokumin.id]: 30 } }
    }
  });
  const manualGoneApplied = manualRecipientGone.voteDistributionsApplied
    .find((d) => d.fromCandidateId === chudo.id);
  check("配分先不出馬（手動）: 再正規化せず、その分は棄権扱いになる",
    near(allocOf(manualGoneApplied, kokumin).share, 30, 1e-9) &&
    near(manualGoneApplied.unavailableShare, 50, 1e-9) &&
    near(manualGoneApplied.abstentionShare, 70, 1e-9) &&
    near(manualRecipientGone.candResult[kokumin.id].transferIn,
      baseShare(chudo) * 0.3 + allocOf(
        manualRecipientGone.voteDistributionsApplied
          .find((d) => d.fromCandidateId === jcp.id), kokumin).amount, 0.001));

  // 他選挙区の候補者への手動配分は棄権扱いになる
  const other = data.constituencies
    .find((d) => d.districtId !== district.districtId).candidates[0];
  const cross = engine.simulate(data, {
    withdrawn: { [chudo.id]: true },
    voteDistributions: {
      [chudo.id]: { manual: true, shares: { [other.id]: 50, [jcp.id]: 20 } }
    }
  });
  check("手動配分: 他選挙区の候補者への分は棄権扱いになる",
    near(cross.voteDistributionsApplied[0].unavailableShare, 50, 1e-9) &&
    near(cross.voteDistributionsApplied[0].abstentionShare, 80, 1e-9) &&
    near(allocOf(cross.voteDistributionsApplied[0], jcp).share, 20, 1e-9));

  // 出馬中の候補者に手動配分設定があっても配分しない
  const running = engine.simulate(data, {
    voteDistributions: { [chudo.id]: { manual: true, shares: { [jcp.id]: 90 } } }
  });
  check("撤退していない候補者の配分設定は効かない",
    running.voteDistributionsApplied.length === 0 &&
    near(running.candResult[jcp.id].share, baseShare(jcp), 0.001) &&
    total(running) === 465 && running.tally.ldp.total === 315);
}

// 5. 設定保存・読み込み（version 11）と旧設定（譲る相手指定）の移行
{
  const district = data.constituencies.find((d) =>
    d.candidates.some((c) => c.party === "chudo") &&
    d.candidates.some((c) => c.party === "jcp"));
  const chudo = district.candidates.find((c) => c.party === "chudo");
  const jcp = district.candidates.find((c) => c.party === "jcp");
  const base = engine.simulate(data, {});

  const migratedManual = engine.normalizeVoteDistributionSettings({
    version: 9,
    voteTransfers: { [chudo.id]: { toCandidateId: jcp.id, rate: 50 } }
  });
  check("旧設定移行: 手動移転率はその相手への一本化配分（他候補0%）になる",
    JSON.stringify(migratedManual) === JSON.stringify({
      [chudo.id]: { manual: true, shares: { [jcp.id]: 50 } }
    }));
  const migratedAuto = engine.normalizeVoteDistributionSettings({
    version: 9,
    voteTransfers: { [chudo.id]: { toCandidateId: jcp.id, rate: null } }
  });
  check("旧設定移行: 自動計算だった場合はその相手への配分率だけ自動計算を維持する",
    JSON.stringify(migratedAuto) === JSON.stringify({
      [chudo.id]: { manual: true, shares: { [jcp.id]: null } }
    }));
  // 旧形式のまま simulate に渡しても一本化配分として効く
  const legacyAuto = engine.simulate(data, {
    withdrawn: { [chudo.id]: true },
    voteTransfers: { [chudo.id]: { toCandidateId: jcp.id, rate: null } }
  });
  const legacyApplied = legacyAuto.voteDistributionsApplied[0];
  check("旧設定移行: 自動計算の譲渡は従来どおりその相手だけに重み分が移る",
    legacyApplied.manual &&
    near(legacyApplied.allocations.find((a) => a.toCandidateId === jcp.id).share,
      engine.transferRate("chudo", "jcp"), 0.001) &&
    legacyApplied.allocations.filter((a) => a.toCandidateId !== jcp.id)
      .every((a) => a.share === 0) &&
    near(legacyAuto.candResult[jcp.id].share,
      base.candResult[jcp.id].share +
        base.candResult[chudo.id].share * engine.transferRate("chudo", "jcp") / 100,
      0.001));
  const legacyManual = engine.simulate(data, {
    withdrawn: { [chudo.id]: true },
    voteTransfers: { [chudo.id]: { toCandidateId: jcp.id, rate: 50 } }
  });
  check("旧設定移行: 手動移転率50%は一本化配分50%として効く",
    near(legacyManual.candResult[jcp.id].share,
      base.candResult[jcp.id].share + base.candResult[chudo.id].share * 0.5, 0.001));
  // 旧設定移行分（自動計算のまま）は上限80%で変えない:
  // 維新→自民の重みが連立・推薦+15で上限85%になる座標では、そのまま85%配分される
  {
    const eff = engine.effectiveVoteDistribution(
      { id: "from", party: "ishin" },
      [{ id: "a", party: "ldp" }, { id: "b", party: "chudo" }],
      { manual: true, shares: { a: null } }, data.profiles,
      { ideologyCoords: { ishin: [0, 0, 0, 0], ldp: [0, 0, 0, 0] } });
    check("旧設定移行: 自動計算の一本化配分は上限80%を適用せず重みどおり（85%）",
      eff.manual && near(eff.allocations[0].weight, 85, 1e-9) &&
      near(eff.allocations[0].share, 85, 1e-9) &&
      near(eff.allocations[1].share, 0, 1e-9) &&
      near(eff.abstentionShare, 15, 1e-9));
  }

  // 新形式の保存・読み込み往復と不正値の処理
  const saved = {
    version: 11,
    voteDistributions: {
      [chudo.id]: { manual: true, shares: { [jcp.id]: 40, "someone-else": 10 } },
      "auto-candidate": { manual: false, shares: { [jcp.id]: 90 } },
      "over-total": { manual: true, shares: { a: 80, b: 80 } },
      "bad-values": { manual: true, shares: { a: "x", b: -5, c: 150 } }
    }
  };
  const roundTrip = engine.normalizeVoteDistributionSettings(
    JSON.parse(JSON.stringify(saved)));
  check("設定保存: version 11の手動配分が往復し、自動配分はキーを持たない",
    JSON.stringify(roundTrip[chudo.id]) ===
      JSON.stringify(saved.voteDistributions[chudo.id]) &&
    !("auto-candidate" in roundTrip));
  check("設定保存: 合計100%超・不正値は比例縮小・範囲内に落とす",
    near(roundTrip["over-total"].shares.a, 50, 1e-9) &&
    near(roundTrip["over-total"].shares.b, 50, 1e-9) &&
    !("a" in roundTrip["bad-values"].shares) &&
    roundTrip["bad-values"].shares.b === 0 &&
    roundTrip["bad-values"].shares.c === 100);
  check("設定移行: 配分設定のない旧設定でも壊れず自動配分になる",
    JSON.stringify(engine.normalizeVoteDistributionSettings({ version: 5 })) === "{}" &&
    JSON.stringify(engine.normalizeVoteDistributionSettings({})) === "{}");
}

console.log(ok ? "\n固定票・票の配分検証: 全項目OK" : "\n固定票・票の配分検証: NGあり");
process.exit(ok ? 0 : 1);
