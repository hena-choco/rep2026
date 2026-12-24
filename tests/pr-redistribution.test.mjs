// 比例名簿不足時の議席再配分の検証
// 実際の制度どおり、名簿候補者数を上限としてドント方式で配分し、
// あふれた議席は他党へ再配分されることを確認する。
// 実行: node tests/pr-redistribution.test.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const engine = require("../js/engine.js");
const counting = require("../js/counting.js");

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
function prTotal(r) {
  return Object.values(r.tally).reduce((a, t) => a + t.pr, 0);
}
// 全ブロックで配分議席数=当選者数、政党議席が名簿上限以内、ブロック定数を満たす
function blocksConsistent(r) {
  return r.blockResults.every((br) => {
    const parties = Object.values(br.partyResults);
    const seats = parties.reduce((a, p) => a + p.seats, 0);
    const winners = parties.reduce((a, p) => a + p.winners.length, 0);
    return seats === br.block.seats && winners === br.block.seats &&
      parties.every((p) => p.seats <= p.cap && p.seats === p.winners.length);
  });
}

// 0. 無変更で史実再現
const base = engine.simulate(data, {});
check("無変更: 総465議席・比例176議席", total(base) === 465 && prTotal(base) === 176);
check("無変更: 自民315・中道49・日本維新の会36・国民28・参政15・みらい11・共産4・無所属5",
  base.tally.ldp.total === 315 && base.tally.chudo.total === 49 &&
  base.tally.ishin.total === 36 && base.tally.kokumin.total === 28 &&
  base.tally.sansei.total === 15 && base.tally.mirai.total === 11 &&
  base.tally.jcp.total === 4 && base.tally.ind.total === 5);
check("無変更: 全ブロックで配分=当選者数・上限以内", blocksConsistent(base));

// 0b. 史実の名簿不足: 自民は上限なしドント方式なら比例81議席だが、
//     当選可能候補（名簿）の不足で67議席にとどまり、14議席が他党へ流出する
{
  let uncappedLdp = 0;
  for (const br of base.blockResults) {
    const entries = Object.entries(br.partyResults)
      .map(([party, v]) => [party, v.votesShare]);
    const seats = {};
    entries.forEach(([party]) => { seats[party] = 0; });
    for (let i = 0; i < br.block.seats; i++) {
      let best = null, bestValue = -1;
      for (const [party, share] of entries) {
        const value = share / (seats[party] + 1);
        if (value > bestValue) { bestValue = value; best = party; }
      }
      seats[best]++;
    }
    uncappedLdp += seats.ldp;
  }
  check(`史実の名簿不足: 自民は上限なしなら比例${uncappedLdp}議席・実際67議席で14議席流出`,
    uncappedLdp === 81 && base.tally.ldp.pr === 67 && uncappedLdp - base.tally.ldp.pr === 14);
  const cappedLdpBlocks = base.blockResults
    .filter((br) => br.partyResults.ldp.seats === br.partyResults.ldp.cap)
    .map((br) => br.block.id);
  check("史実の名簿不足: 南関東・東京・北陸信越・中国などで自民が名簿上限に達する",
    ["south-kanto", "tokyo", "hokuriku-shinetsu", "chugoku"]
      .every((id) => cappedLdpBlocks.includes(id)));
  // 比例の当選可能条件は小選挙区得票率10%以上（供託物没収）:
  // 北海道ブロック維新1位の山崎泉は小選挙区得票率10%未満のため対象外
  const hokkaidoIshin = base.blockResults.find((br) => br.block.id === "hokkaido")
    .partyResults.ishin;
  const yamazaki = data.proportionalLists.hokkaido.ishin
    .find((e) => e.name === "山崎泉");
  check("当選可能条件: 小選挙区得票率10%未満の重複候補は名簿上位でも比例対象外",
    yamazaki.rank === 1 &&
    base.candResult[yamazaki.candidateId].share < 10 &&
    !hokkaidoIshin.eligible.some((e) => e.candidateId === yamazaki.candidateId));
}

// 1. 中道支持率5倍: 小選挙区で勝ちすぎて比例の当選可能候補が枯渇する
//    ブロックが出るが、あふれた議席は他党へ再配分され総465が維持される
const boosted = engine.simulate(data, { supportFactors: { chudo: 5 } });
check("中道5倍: 総465議席を維持", total(boosted) === 465);
check("中道5倍: 比例176議席を維持", prTotal(boosted) === 176);
check("中道5倍: 全ブロックで配分=当選者数・上限以内・定数充足",
  blocksConsistent(boosted));
const cappedChudo = boosted.blockResults.filter((br) => {
  const p = br.partyResults.chudo;
  return p && p.seats === p.cap && p.votesShare > 50;
});
check(`中道5倍: 名簿上限に達したブロックがある (${cappedChudo.length}ブロック)`,
  cappedChudo.length > 0);
// 上限に達したブロックでも定数は他党の議席で埋まっている
check("中道5倍: 上限ブロックの定数は他党へ再配分されて充足",
  cappedChudo.every((br) => {
    const others = Object.entries(br.partyResults)
      .filter(([party]) => party !== "chudo")
      .reduce((a, [, p]) => a + p.seats, 0);
    return br.partyResults.chudo.seats + others === br.block.seats && others > 0;
  }));

// 2. 社民支持率20倍: 名簿の薄い政党が複数ブロックで上限に達する
const sdpBoosted = engine.simulate(data, { supportFactors: { sdp: 20 } });
check("社民20倍: 総465議席を維持", total(sdpBoosted) === 465);
check("社民20倍: 全ブロックで配分=当選者数・上限以内・定数充足",
  blocksConsistent(sdpBoosted));
const cappedSdp = sdpBoosted.blockResults.filter((br) => {
  const p = br.partyResults.sdp;
  return p && p.seats === p.cap && p.seats > 0;
});
check(`社民20倍: 名簿上限に達したブロックがある (${cappedSdp.length}ブロック)`,
  cappedSdp.length > 0);

// 3. 開票速報の比例セル表示: 空席セルが出ず、政党別議席=当選者数
const summary = counting.prBlockSummary(boosted, engine);
const cells = summary.flatMap((bs) => bs.cells);
check(`比例セル: 空席なしで176セル (実際 ${cells.filter(Boolean).length})`,
  cells.length === 176 && cells.every(Boolean));
check("比例セル: 政党別配分議席と当選者数が一致",
  summary.every((bs) => bs.parties.every((p) => p.seats === p.winnerCount)));
const timeline = counting.buildTimeline(boosted, engine);
const finalTally = counting.tallyAt(timeline, timeline.finalMinute, engine);
check("開票速報: 最終集計が総465議席", finalTally.seats === 465);

// 4. 首班指名票数: 衆議院の票数合計が465になる
const houseTally = {};
for (const g of engine.DISPLAY_GROUPS) houseTally[g.id] = boosted.tally[g.id].total;
const pm = engine.pmElection(houseTally,
  { ldp: 101, chudo: 60, ishin: 19, kokumin: 25, sansei: 15, mirai: 1, jcp: 7, reiwa: 5, hoshu: 2, sdp: 2, ind: 10 },
  { chudo: "野田佳彦", ldp: "高市早苗" }, {});
const pmTotal = Object.values(pm.house.breakdown1).reduce((a, b) => a + b.total, 0);
check(`首班指名: 衆議院票数合計465 (実際 ${pmTotal})`, pmTotal === 465);

// 5. 極端な場合のみ欠員: 四国ブロックの名簿をほぼ全て無効化すると
//    当選可能候補者数が定数6に満たず、その分だけ欠員になる
const shikokuIds = Object.values(data.proportionalLists.shikoku)
  .flatMap((list) => list.map((e) => e.candidateId));
const prDisabled = {};
shikokuIds.slice(2).forEach((id) => { prDisabled[id] = true; });
const vacant = engine.simulate(data, { prDisabled });
const shikoku = vacant.blockResults.find((br) => br.block.id === "shikoku");
const shikokuWinners = Object.values(shikoku.partyResults)
  .reduce((a, p) => a + p.winners.length, 0);
check(`候補者不足時のみ欠員: 四国は当選者${shikokuWinners}人で定数6未満`,
  shikokuWinners < 6);
check("候補者不足時のみ欠員: 他ブロックは定数充足",
  vacant.blockResults.filter((br) => br.block.id !== "shikoku").every((br) =>
    Object.values(br.partyResults).reduce((a, p) => a + p.winners.length, 0) === br.block.seats));

console.log(ok ? "ALL OK" : "FAILED");
process.exit(ok ? 0 : 1);
