// 候補者調整・比例名簿編集がエンジン結果に反映されるかの検証
// 実行: node tests/edits.test.mjs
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

// 0. 無変更で史実再現
const base = engine.simulate(data, {});
check("無変更: 総465議席", total(base) === 465);
check("無変更: 自民315・中道49・維新36・国民28",
  base.tally.ldp.total === 315 && base.tally.chudo.total === 49 &&
  base.tally.ishin.total === 36 && base.tally.kokumin.total === 28);

// 1. 全政党分の出馬/不出馬切替: 各党の小選挙区候補を1人ずつ不出馬にすると
//    その候補は当選者・比例当選者に現れない
const parties = [...new Set(data.constituencies.flatMap((d) => d.candidates.map((c) => c.party)))];
check(`小選挙区に候補がいる政党コード ${parties.length}種`, parties.length >= 9);
let toggleOk = true;
for (const party of parties) {
  // 史実当選者（小選挙区 or 比例復活）を1人選んで不出馬にする
  let target = null;
  for (const d of data.constituencies) {
    target = d.candidates.find((c) => c.party === party && c.historicalResult !== "lost");
    if (target) break;
  }
  if (!target) continue;
  const r = engine.simulate(data, { withdrawn: { [target.id]: true } });
  const stillWinner = r.districtResults.some((dr) => dr.winner && dr.winner.id === target.id);
  const stillPr = !!r.prWinners[target.id];
  if (stillWinner || stillPr) {
    toggleOk = false;
    console.log(`  不出馬が効いていない: ${party} ${target.name}`);
  }
}
check("全政党分: 不出馬切替が当選者に反映", toggleOk);

// 2. 比例名簿の無効化: 史実の比例当選者を無効化すると当選者から外れる
const prWinnerIds = Object.keys(base.prWinners);
check(`比例当選者 ${prWinnerIds.length}人`, prWinnerIds.length === 176);
let prDisableOk = true;
for (const id of prWinnerIds.slice(0, 30)) {
  const r = engine.simulate(data, { prDisabled: { [id]: true } });
  if (r.prWinners[id]) { prDisableOk = false; console.log(`  名簿無効が効いていない: ${id}`); }
  // 小選挙区出馬自体は残る（重複候補でも小選挙区結果に現れる）
}
check("比例名簿無効化が当選者に反映（先頭30人で確認）", prDisableOk);

// 3. 比例名簿順位変更: 名簿末尾の候補を先頭にすると、その候補が比例当選する
{
  // 自民・近畿ブロック（議席あり）で確認
  const block = "kinki", party = "ldp";
  const list = data.proportionalLists[block][party];
  const order = list.map((e) => e.candidateId).reverse();
  const r = engine.simulate(data, { prOrder: { [`${block}|${party}`]: order } });
  const winners = r.blockResults.find((b) => b.block.id === block)
    .partyResults[party].winners.map((e) => e.candidateId);
  const baseWinners = base.blockResults.find((b) => b.block.id === block)
    .partyResults[party].winners.map((e) => e.candidateId);
  check("比例名簿順位変更で当選者が変わる",
    JSON.stringify(winners) !== JSON.stringify(baseWinners));
  check("順位変更後も比例議席数は不変",
    r.blockResults.find((b) => b.block.id === block).partyResults[party].seats ===
    base.blockResults.find((b) => b.block.id === block).partyResults[party].seats);
}

// 4. 選挙区移動/入れ替え: 中道候補不在区へ他区の中道候補を移すと候補として現れる
{
  const absent = data.constituencies.find(
    (d) => !d.candidates.some((c) => c.party === "chudo"));
  const mover = data.constituencies.flatMap((d) => d.candidates)
    .find((c) => c.party === "chudo" && c.historicalResult === "smd");
  const r = engine.simulate(data, { placement: { [mover.id]: absent.districtId } });
  const dr = r.districtResults.find((x) => x.district.districtId === absent.districtId);
  check(`選挙区移動: ${mover.name} が ${absent.districtName} の候補に現れる`,
    dr.rows.some((row) => row.candidate.id === mover.id));
  const home = r.districtResults.find((x) =>
    x.rows.some((row) => row.candidate.id === mover.id) &&
    x.district.districtId !== absent.districtId);
  check("選挙区移動: 元の選挙区からは消える", !home);
}

// 5. 新規擁立: 中道候補不在区に新規候補を立てると候補として現れ、
//    支持率を上げれば当選しうる。比例重複の新規候補は名簿にも入る
{
  const absent = data.constituencies.find(
    (d) => !d.candidates.some((c) => c.party === "chudo"));
  const extra = [{
    id: "extra-test-1", name: "新規太郎", party: "chudo", status: "元",
    districtId: absent.districtId, dual: true,
    prBlock: absent.proportionalBlock, prRank: 1
  }];
  const r = engine.simulate(data, { extraCandidates: extra });
  const dr = r.districtResults.find((x) => x.district.districtId === absent.districtId);
  check("新規擁立: 候補不在区に候補が現れる",
    dr.rows.some((row) => row.candidate.id === "extra-test-1"));
  const boosted = engine.simulate(data, {
    extraCandidates: extra, supportFactors: { chudo: 5 }
  });
  const dr2 = boosted.districtResults.find((x) => x.district.districtId === absent.districtId);
  check("新規擁立: 支持率上昇で当選しうる",
    dr2.winner && dr2.winner.id === "extra-test-1");
  check("新規擁立後も総議席465", total(r) === 465);
  // 支持率を極端に上げて名簿不足が起きても、あふれた議席は他党へ再配分され
  // 総議席465が維持される（実際の制度どおり）。
  check("名簿不足時も再配分で総465議席", total(boosted) === 465);
}

// 6. 比例単独の新規擁立: 名簿順位1位に置くと比例当選し、小選挙区には現れない
{
  const extra = [{
    id: "extra-test-2", name: "比例花子", party: "chudo", status: "新",
    districtId: data.constituencies[0].districtId, dual: false, prOnly: true,
    prBlock: "tokyo", prRank: 1
  }];
  const order = ["extra-test-2",
    ...data.proportionalLists.tokyo.chudo.map((e) => e.candidateId)];
  const r = engine.simulate(data, {
    extraCandidates: extra, prOrder: { "tokyo|chudo": order }
  });
  check("比例単独の新規擁立: 比例当選する", !!r.prWinners["extra-test-2"]);
  check("比例単独の新規擁立: 小選挙区に現れない",
    !r.districtResults.some((dr) => dr.rows.some((row) => row.candidate.id === "extra-test-2")));
}

// 7. 政党変更: 自民当選者を中道改革連合へ移すと議席集計が動く
{
  const winner = data.constituencies.flatMap((d) => d.candidates)
    .find((c) => c.party === "ldp" && c.historicalResult === "smd");
  const r = engine.simulate(data, { partyOverrides: { [winner.id]: "chudo" } });
  check("政党変更: 議席集計が動く",
    r.tally.ldp.total !== base.tally.ldp.total || r.tally.chudo.total !== base.tally.chudo.total);
  check("政党変更後も総議席465", total(r) === 465);
}

// 8. 議員データ件数
check(`解散前衆院議員 ${data.houseMembers.length}人`, data.houseMembers.length === 465);
check(`参院議員 ${data.senateMembers.length}人`, data.senateMembers.length === 247);

console.log(ok ? "\n編集機能検証: 全項目OK" : "\n編集機能検証: NGあり");
process.exit(ok ? 0 : 1);
