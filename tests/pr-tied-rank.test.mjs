// 比例名簿の同順位と惜敗率による当選者決定の検証
// 実行: node tests/pr-tied-rank.test.mjs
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
function total(r) {
  return Object.values(r.tally).reduce((a, t) => a + t.total, 0);
}
function partyResult(r, block, party) {
  return r.blockResults.find((b) => b.block.id === block).partyResults[party];
}
function winnerNames(r, block, party) {
  return partyResult(r, block, party).winners.map((e) => e.name);
}

// 0. 史実名簿の同順位候補数と、無変更時の史実再現
{
  let tied = 0, groups = 0;
  for (const parties of Object.values(data.proportionalLists)) {
    for (const entries of Object.values(parties)) {
      const counts = {};
      entries.forEach((e) => { counts[e.rank] = (counts[e.rank] || 0) + 1; });
      Object.values(counts).forEach((n) => { if (n > 1) { tied += n; groups++; } });
    }
  }
  check(`史実名簿の同順位候補 ${tied}人（${groups}グループ）`, tied === 705 && groups === 60);
}
const base = engine.simulate(data, {});
check("無変更: 史実議席を完全再現（総465）",
  total(base) === 465 && base.tally.ldp.total === 315 && base.tally.chudo.total === 49 &&
  base.tally.ishin.total === 36 && base.tally.kokumin.total === 28 &&
  base.tally.sansei.total === 15 && base.tally.mirai.total === 11 &&
  base.tally.jcp.total === 4 && base.tally.ind.total === 5);

// 東北ブロック・中道改革連合（配分3議席）で確認する。
// 史実: 1位 庄子賢一（比例単独）、2位 有田芳生（比例単独）、
// 3位同順位 金子恵美（惜敗率約93.9%）・緑川貴士（約82.0%）・
// 岡田華子（約80.9%）ほか。当選は庄子・有田・金子。
const block = "tohoku", party = "chudo", key = `${block}|${party}`;
const list = data.proportionalLists[block][party];
const idOf = (name) => list.find((e) => e.name === name).candidateId;
check("史実: 同順位グループの途中で議席が切れ、惜敗率の高い金子恵美が当選",
  JSON.stringify(winnerNames(base, block, party)) ===
  JSON.stringify(["庄子賢一", "有田芳生", "金子恵美"]));

// 1. 下位候補を上位と同順位にすると、惜敗率順で当選者が決まる
{
  // 緑川（3位）を庄子（1位）と同順位にすると、惜敗率のある緑川が先に当選する
  const r = engine.simulate(data, {
    prRanks: { [key]: { [idOf("緑川貴士")]: 1 } }
  });
  check("同順位化: 惜敗率の高い方が先に当選（緑川→庄子→有田）",
    JSON.stringify(winnerNames(r, block, party)) ===
    JSON.stringify(["緑川貴士", "庄子賢一", "有田芳生"]));
  check("同順位化: 実効順位が先頭2人とも1位",
    partyResult(r, block, party).winners.slice(0, 2).every((e) => e.effRank === 1));
}

// 2. 配分議席が同順位グループの途中で切れるケース
{
  // 金子・緑川・岡田を全員1位同順位にすると、惜敗率順に当選する
  const r = engine.simulate(data, {
    prRanks: { [key]: {
      [idOf("金子恵美")]: 1, [idOf("緑川貴士")]: 1, [idOf("岡田華子")]: 1
    } }
  });
  check("同順位グループ途中で切れる: 惜敗率上位が当選",
    JSON.stringify(winnerNames(r, block, party)) ===
    JSON.stringify(["金子恵美", "緑川貴士", "岡田華子"]));
  // 升田だけを1位に上げると、惜敗率が低くても順位優先で当選する
  const r2 = engine.simulate(data, {
    prRanks: { [key]: { [idOf("升田世喜男")]: 1 } }
  });
  check("順位優先: 1位同順位の升田が当選し、3位の金子は落選",
    JSON.stringify(winnerNames(r2, block, party)) ===
    JSON.stringify(["升田世喜男", "庄子賢一", "有田芳生"]));
}

// 3. 比例単独候補の同順位: 惜敗率がないため名簿内の並び順で決まる
{
  const extras = [
    { id: "extra-tie-1", name: "比例甲", party: "chudo", status: "新",
      districtId: data.constituencies[0].districtId, dual: false, prOnly: true,
      prBlock: "tokyo", prRank: 1 },
    { id: "extra-tie-2", name: "比例乙", party: "chudo", status: "新",
      districtId: data.constituencies[0].districtId, dual: false, prOnly: true,
      prBlock: "tokyo", prRank: 1 }
  ];
  // 史実候補を全員下位に下げ、比例単独2人の同順位だけで競わせる
  const ranks = {};
  data.proportionalLists.tokyo.chudo.forEach((e) => { ranks[e.candidateId] = 99; });
  const r = engine.simulate(data, {
    extraCandidates: extras, prRanks: { "tokyo|chudo": ranks }
  });
  const winners = winnerNames(r, "tokyo", "chudo");
  check("比例単独同順位: 名簿内の並び順（甲→乙）で当選",
    winners[0] === "比例甲" && winners[1] === "比例乙");
  // 並び順（prOrder）を入れ替えると当選順も入れ替わる
  const order = ["extra-tie-2", "extra-tie-1",
    ...data.proportionalLists.tokyo.chudo.map((e) => e.candidateId)];
  const r2 = engine.simulate(data, {
    extraCandidates: extras, prRanks: { "tokyo|chudo": ranks },
    prOrder: { "tokyo|chudo": order }
  });
  const winners2 = winnerNames(r2, "tokyo", "chudo");
  check("比例単独同順位: 並び順を変えると当選順も変わる（乙→甲）",
    winners2[0] === "比例乙" && winners2[1] === "比例甲");
}

// 4. 重複候補と比例単独が同順位の場合: 惜敗率のある重複候補が先
{
  const extras = [
    { id: "extra-tie-3", name: "比例丙", party: "chudo", status: "新",
      districtId: data.constituencies[0].districtId, dual: false, prOnly: true,
      prBlock: block, prRank: 1 }
  ];
  // 金子・緑川も1位同順位にし、庄子は下位へ。惜敗率のある重複候補が先になる
  const r = engine.simulate(data, {
    extraCandidates: extras,
    prRanks: { [key]: {
      [idOf("庄子賢一")]: 99, [idOf("金子恵美")]: 1, [idOf("緑川貴士")]: 1 } }
  });
  check("重複＋比例単独の同順位: 重複候補（金子・緑川）が比例単独より先に当選",
    JSON.stringify(winnerNames(r, block, party)) ===
    JSON.stringify(["金子恵美", "緑川貴士", "比例丙"]));
}

// 5. 旧形式設定（prOrder のみ）からの移行: 並び順の位置が順位になる
{
  const order = list.map((e) => e.candidateId).reverse();
  const r = engine.simulate(data, { prOrder: { [key]: order } });
  const eligible = partyResult(r, block, party).eligible;
  check("旧形式 prOrder: 実効順位が並び順どおり一意になる",
    eligible.every((e, i) => e.effRank === i + 1 ||
      // 小選挙区当選者等で対象外になった候補の分だけ順位が飛ぶ
      e.effRank > i + 1));
  check("旧形式 prOrder: 先頭に置いた候補が当選する",
    !!r.prWinners[order.find((id) =>
      partyResult(r, block, party).eligible.some((e) => e.candidateId === id))]);
}

// 6. 設定の書き出し／読み込み（JSON往復）で同順位が保持される
{
  const settings = { prRanks: { [key]: { [idOf("緑川貴士")]: 1 } },
                     prOrder: { [key]: list.map((e) => e.candidateId) } };
  const restored = JSON.parse(JSON.stringify(settings));
  const r = engine.simulate(data, restored);
  check("JSON往復後も同順位が保持され惜敗率順で当選",
    JSON.stringify(winnerNames(r, block, party)) ===
    JSON.stringify(["緑川貴士", "庄子賢一", "有田芳生"]));
}

// 7. 名簿不足時の再配分と整合（同順位編集＋支持率を極端に上げる）
{
  const r = engine.simulate(data, {
    supportFactors: { chudo: 5 },
    prRanks: { [key]: { [idOf("緑川貴士")]: 1 } }
  });
  check("同順位編集＋名簿不足でも再配分で総465議席", total(r) === 465);
}

console.log(ok ? "\n同順位検証: 全項目OK" : "\n同順位検証: NGあり");
process.exit(ok ? 0 : 1);
