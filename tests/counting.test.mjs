// 開票速報演出の検証: 確定順序を最後まで消化した集計が史実議席と一致するか
// 実行: node app/tests/counting.test.mjs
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

// 無変更条件（史実再現）
const result = engine.simulate(data, {});
const timeline = counting.buildTimeline(result, engine);
const districtEvents = timeline.events.filter((e) => e.type === "district");
const prEvents = timeline.events.filter((e) => e.type === "pr");
check(`小選挙区イベント数 289 (実際 ${districtEvents.length})`, districtEvents.length === 289);
check(`比例ブロックイベント数 11 (実際 ${prEvents.length})`, prEvents.length === 11);
check("イベントが時刻順", timeline.events.every((e, i, a) => i === 0 || a[i - 1].minute <= e.minute));
check(`最終確定 ${counting.clockLabel(timeline.finalMinute)}`, timeline.finalMinute > 0 && timeline.finalMinute <= 340);

const expected = { ldp: 315, chudo: 49, ishin: 36, kokumin: 28, sansei: 15,
  mirai: 11, jcp: 4, reiwa: 1, genzei: 1, hoshu: 0, sdp: 0, shoha: 0, ind: 5 };
const final = counting.tallyAt(timeline, timeline.finalMinute, engine);
for (const g of engine.DISPLAY_GROUPS) {
  check(`最終議席 ${g.name} ${final.tally[g.id]} (期待 ${expected[g.id]})`,
    final.tally[g.id] === expected[g.id]);
}
check(`総議席 465 (実際 ${final.seats})`, final.seats === 465);

// 途中経過は単調増加で、最終値を超えない
let prev = 0, monotonic = true;
for (let m = 0; m <= timeline.finalMinute; m += 10) {
  const t = counting.tallyAt(timeline, m, engine);
  if (t.seats < prev || t.seats > 465) monotonic = false;
  prev = t.seats;
}
check("途中経過の確定議席が単調増加", monotonic);

// テロップ
const tickers = timeline.events.flatMap((e) => e.tickers);
console.log("--- テロップ（抜粋） ---");
tickers.slice(0, 30).forEach((t) => console.log("  " + t));
check("テロップ: 自維3分の2", tickers.some((t) => t.includes("自維両党で3分の2")));
check("テロップ: 自民単独3分の2", tickers.some((t) => t.includes("自民党、3分の2の310議席を確保")));
check("テロップ: 野党第一党（中道）", tickers.some((t) => t.includes("中道改革連合") && t.includes("野党第一党")));
check("テロップ: 首相当選確実", tickers.some((t) => t.includes("首相・高市早苗氏")));
check("テロップ: 全議席確定", tickers.some((t) => t.includes("全465議席が確定")));

// 史実と違う結果でも破綻しない（中道支持率2倍）
const moved = engine.simulate(data, { supportFactors: { chudo: 2.0 } });
const movedTimeline = counting.buildTimeline(moved, engine);
const movedFinal = counting.tallyAt(movedTimeline, movedTimeline.finalMinute, engine);
check(`中道2倍時も最終集計がエンジンと一致 (中道 ${movedFinal.tally.chudo} = ${moved.tally.chudo.total})`,
  engine.DISPLAY_GROUPS.every((g) => movedFinal.tally[g.id] === moved.tally[g.id].total));
const movedTickers = movedTimeline.events.flatMap((e) => e.tickers);
check("中道2倍時テロップ: 中道50議席到達", movedTickers.some((t) => t.includes("中道改革連合、50議席に到達")));

// 比例ブロック表示サマリー: セル総数176・当選者数がエンジンと一致
const prSummary = counting.prBlockSummary(result, engine);
check(`比例ブロック表示: 11ブロック (実際 ${prSummary.length})`, prSummary.length === 11);
check(`比例セル総数 176 (実際 ${prSummary.reduce((a, b) => a + b.cells.length, 0)})`,
  prSummary.reduce((a, b) => a + b.cells.length, 0) === 176);
const prCellWinners = prSummary.flatMap((b) => b.cells).filter(Boolean);
check(`比例当選者セル数 176 (実際 ${prCellWinners.length})`, prCellWinners.length === 176);
for (const g of engine.DISPLAY_GROUPS) {
  const n = prCellWinners.filter((c) => c.group === g.id).length;
  check(`比例セル ${g.name} ${n} (エンジン ${result.tally[g.id].pr})`,
    n === result.tally[g.id].pr);
}
check("比例ブロック別: 定数とセル数が一致し得票率・配分議席を持つ",
  prSummary.every((b) => b.cells.length === b.seats &&
    b.parties.every((pr) => typeof pr.votesShare === "number" && typeof pr.seats === "number")));

console.log(ok ? "\n全項目OK" : "\nNGあり");
process.exit(ok ? 0 : 1);
