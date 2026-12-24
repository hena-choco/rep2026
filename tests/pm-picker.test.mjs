// 首班指名の投票先選択: 他党候補の指名（第1回・決選投票）と
// 議員ピッカーの全件表示（200人上限の撤廃）の検証
// 実行: node tests/pm-picker.test.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const engine = require("../js/engine.js");
const app = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");

const dataJs = readFileSync(new URL("../js/data.js", import.meta.url), "utf8");
const sandbox = { window: {} };
vm.runInNewContext(dataJs, sandbox);
const data = sandbox.window.SIM_DATA;

let ok = true;
function check(label, cond, detail = "") {
  console.log(`${label}: ${cond ? "OK" : "NG"} ${detail}`);
  if (!cond) ok = false;
}

// 無変更で史実議席（届出政党ベース・総465）を完全再現
const result = engine.simulate(data, {});
const expected = { ldp: 315, chudo: 49, ishin: 36, kokumin: 28, sansei: 15,
  mirai: 11, jcp: 4, reiwa: 1, genzei: 1, hoshu: 0, sdp: 0, shoha: 0, ind: 5 };
const houseTally = Object.fromEntries(
  Object.entries(result.tally).map(([g, t]) => [g, t.total]));
check("無変更で史実議席を完全再現（総465）",
  Object.entries(expected).every(([g, n]) => houseTally[g] === n) &&
  Object.values(houseTally).reduce((a, n) => a + n, 0) === 465,
  JSON.stringify(houseTally));

// 当選議員全員（小選挙区＋比例）が首班指名ピッカーの候補になる
const seen = new Set();
const electedNames = [];
for (const dr of result.districtResults) {
  if (dr.winner && !seen.has(dr.winner.id)) {
    seen.add(dr.winner.id);
    electedNames.push(dr.winner.name);
  }
}
for (const id of Object.keys(result.prWinners)) {
  if (!seen.has(id)) {
    seen.add(id);
    electedNames.push(result.prWinners[id].entry.name);
  }
}
check("当選議員は465人（首班指名ピッカーのpool）",
  electedNames.length === 465, `(${electedNames.length}人)`);
// 内閣編成ピッカーのpool（解散前衆院＋参院）は712人
check("内閣編成ピッカーのpoolは衆参712人",
  data.houseMembers.length + data.senateMembers.length === 712,
  `(${data.houseMembers.length}+${data.senateMembers.length})`);
// 氏名順では野田佳彦・田村智子が200人目より後ろで、旧200人上限では
// 検索なしに表示されなかった（上限撤廃の再現条件）
const byName = [...electedNames].sort((a, b) => a.localeCompare(b, "ja"));
check("氏名順で野田佳彦・田村智子は200人目より後ろ",
  byName.indexOf("野田佳彦") >= 200 && byName.indexOf("田村智子") >= 200,
  `(野田佳彦=${byName.indexOf("野田佳彦") + 1}人目, ` +
  `田村智子=${byName.indexOf("田村智子") + 1}人目)`);

// ピッカー共通描画: 表示上限なしで該当者全員を描画する
const pickerStart = app.indexOf("function renderPickerList()");
const pickerEnd = app.indexOf('["picker-house"', pickerStart);
const pickerBody = app.slice(pickerStart, pickerEnd);
check("ピッカーは表示上限なしで全件描画する（200人上限・先頭表示の文言なし）",
  pickerStart >= 0 && pickerEnd > pickerStart &&
  !/\.slice\(0,\s*\d+\)/.test(pickerBody) &&
  !pickerBody.includes("先頭") &&
  pickerBody.includes("rows.forEach") &&
  pickerBody.includes('"該当 " + rows.length + "人"'));
// ピッカーは共通関数で、内閣編成・首班指名・決選投票・組閣の全てが使う
check("ピッカーは共通（内閣編成・首班指名・決選投票・組閣の4か所）",
  (app.match(/openPicker\(\{/g) || []).length === 4 &&
  (app.match(/function renderPickerList\(\)/g) || []).length === 1);
// フィルタ初期値は全政党・全会派（任意に絞り込める形を残す）
check("ピッカーフィルタ初期値は全政党・全会派",
  app.includes("'<option value=\"\">全政党</option>'") &&
  app.includes("'<option value=\"\">全会派</option>'") &&
  app.includes('document.getElementById("picker-party").value = "";') &&
  app.includes('document.getElementById("picker-caucus").value = "";'));
// 首班指名・決選投票ともpoolは当選議員全員で、自党に絞っていない
check("首班指名・決選投票のpoolは衆院当選議員＋参院議員全員（政党で絞らない）",
  (app.match(/pool: nominees,/g) || []).length === 2 &&
  app.includes('data-pick-pm-vote') && app.includes('data-pick-pm-runoff') &&
  app.includes('sansei: "神谷宗幣"') && app.includes('mirai: "安野貴博"') &&
  app.includes('chudo: "小川淳也"') && app.includes('nomineeMembers'));

// 参議院集計（cabinet.test.mjs と同じ区分）
// 参院集計は衆院立候補中の参院議員（青山繁晴）の参院側レコードを除く
const senateTally = engine.senateTally(data.senateMembers, {});

// デフォルト投票先: 維新は高市早苗、他は自党候補 → 高市早苗351票
const defaultVotes = { ldp: "高市早苗", chudo: "小川淳也",
  ishin: engine.PM_COALITION_DEFAULTS.ishin, kokumin: "玉木雄一郎",
  sansei: "神谷宗幣", mirai: "安野貴博", jcp: "田村智子",
  reiwa: "奥田ふみよ", genzei: "河村たかし", hoshu: "百田尚樹",
  sdp: "福島みずほ", ind: "世耕弘成" };
const pmDefault = engine.pmElection(houseTally, senateTally, defaultVotes, {});
check("デフォルト: 維新は高市早苗を指名し351票・組閣母体は自民＋維新",
  engine.PM_COALITION_DEFAULTS.ishin === "高市早苗" &&
  pmDefault.winner === "高市早苗" &&
  pmDefault.house.round1["高市早苗"] === 351 &&
  ["ldp", "ishin"].every((g) => pmDefault.nominatingParties.includes(g)) &&
  pmDefault.nominatingParties.length === 2,
  JSON.stringify(pmDefault.house.round1));

// 他党候補の指名（第1回）: 中道改革連合が高市早苗を指名できる
const pmChudoToTakaichi = engine.pmElection(houseTally, senateTally,
  { ...defaultVotes, chudo: "高市早苗" }, {});
check("他党指名: 中道改革連合が高市早苗を指名（351+49=400票・母体に中道）",
  pmChudoToTakaichi.winner === "高市早苗" &&
  pmChudoToTakaichi.house.round1["高市早苗"] === 400 &&
  pmChudoToTakaichi.house.breakdown1["高市早苗"].byParty.chudo === 49 &&
  ["ldp", "ishin", "chudo"].every((g) => pmChudoToTakaichi.nominatingParties.includes(g)),
  JSON.stringify(pmChudoToTakaichi.house.round1));
// 他党候補の指名（第1回）: 自民党が小川淳也を指名できる
const pmLdpToNoda = engine.pmElection(houseTally, senateTally,
  { ...defaultVotes, ldp: "小川淳也" }, {});
check("他党指名: 自民党が小川淳也を指名（49+315=364票で勝者・母体は自民＋中道）",
  pmLdpToNoda.winner === "小川淳也" &&
  pmLdpToNoda.house.round1["小川淳也"] === 364 &&
  pmLdpToNoda.house.breakdown1["小川淳也"].byParty.ldp === 315 &&
  ["ldp", "chudo"].every((g) => pmLdpToNoda.nominatingParties.includes(g)) &&
  !pmLdpToNoda.nominatingParties.includes("ishin"),
  JSON.stringify(pmLdpToNoda.house.round1));

// 決選投票でも他党候補を指名できる（過半数なし→上位2名の決選）
const runoffTally = { ldp: 200, chudo: 150, ishin: 115 };
const runoffSenate = { ldp: 82, chudo: 90, ishin: 75 };
const runoffVotes = { ldp: "高市早苗", chudo: "小川淳也", ishin: "藤田文武" };
// 維新が決選で他党の小川淳也へ投票
const pmRunoffIshin = engine.pmElection(runoffTally, runoffSenate,
  runoffVotes, { ishin: "小川淳也" });
check("決選投票の他党指名: 維新が小川淳也へ投票（150+115=265票で勝者）",
  pmRunoffIshin.house.decisiveRound === 2 &&
  pmRunoffIshin.winner === "小川淳也" &&
  pmRunoffIshin.house.runoff["小川淳也"] === 265 &&
  ["chudo", "ishin"].every((g) => pmRunoffIshin.nominatingParties.includes(g)),
  JSON.stringify(pmRunoffIshin.house.runoff));
// 自民党が決選で他党の小川淳也へ投票（維新は高市早苗へ）
const pmRunoffLdp = engine.pmElection(runoffTally, runoffSenate,
  runoffVotes, { ldp: "小川淳也", ishin: "高市早苗" });
check("決選投票の他党指名: 自民党が小川淳也へ投票（150+200=350票で勝者）",
  pmRunoffLdp.house.decisiveRound === 2 &&
  pmRunoffLdp.winner === "小川淳也" &&
  pmRunoffLdp.house.runoff["小川淳也"] === 350 &&
  pmRunoffLdp.house.runoffBreakdown["小川淳也"].byParty.ldp === 200 &&
  ["chudo", "ldp"].every((g) => pmRunoffLdp.nominatingParties.includes(g)) &&
  !pmRunoffLdp.nominatingParties.includes("ishin"),
  JSON.stringify(pmRunoffLdp.house.runoff));

// 設定保存・読み込みで投票先（他党候補含む）を保持する
check("設定保存・読み込みで投票先を保持（pmVotes/pmRunoffVotes往復）",
  app.includes("pmVotes: state.pmVotes, pmRunoffVotes: state.pmRunoffVotes") &&
  app.includes("state.pmVotes = c.pmVotes || {};") &&
  app.includes("state.pmRunoffVotes = c.pmRunoffVotes || {};"));
// 当選議員である限り、保存済みの投票先はデフォルトで上書きされない
check("指名対象（衆院当選議員・参院議員）への投票先はデフォルトで上書きされない",
  app.includes("if (!state.pmVotes[g.id] || !nomineeNames[state.pmVotes[g.id]])"));

// PM_LEADERS の全エントリが指名対象プール（無変更時の衆院当選議員＋
// 参院議員）で自党区分として解決できるか。氏名表記のずれがあると
// デフォルト投票先が黙って代替候補に落ちるため、ここで検出する。
// 例外なし（れいわは参院データ表記の奥田ふみよで解決する）。
{
  const pmLeaders = Object.fromEntries(
    [...app.match(/var PM_LEADERS = \{[^}]+\};/)[0]
      .matchAll(/(\w+):\s*"([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const memberPartyGroup = Object.fromEntries(
    [...app.match(/var MEMBER_PARTY_GROUP = \{[^}]+\};/)[0]
      .matchAll(/"([^"]+)":\s*"([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const nomineePool = [];
  const nomineeSeen = new Set();
  for (const dr of result.districtResults) {
    if (dr.winner && !nomineeSeen.has(dr.winner.id)) {
      nomineeSeen.add(dr.winner.id);
      nomineePool.push({ name: dr.winner.name,
        group: engine.PARTY_TO_GROUP[dr.winner.party] || "shoha" });
    }
  }
  for (const [id, w] of Object.entries(result.prWinners)) {
    if (!nomineeSeen.has(id)) {
      nomineeSeen.add(id);
      nomineePool.push({ name: w.entry.name,
        group: engine.PARTY_TO_GROUP[w.party] || "shoha" });
    }
  }
  for (const m of engine.activeSenateMembers(data.senateMembers, {})) {
    nomineePool.push({ name: m.name,
      group: memberPartyGroup[m.party] || "ind" });
  }
  const unresolvedLeaders = Object.entries(pmLeaders)
    .filter(([g, name]) => !nomineePool.some(
      (m) => m.name === name && m.group === g))
    .map(([g, name]) => `${g}:${name}`);
  check("PM_LEADERSが指名対象プールで自党区分として解決できる（既知の落選例外を除く）",
    JSON.stringify(unresolvedLeaders) ===
      JSON.stringify([]),
    `(未解決=${unresolvedLeaders.join(",") || "なし"})`);
}

console.log(ok ? "\n首班指名ピッカー検証: 全項目OK" : "\n首班指名ピッカー検証: NGあり");
process.exit(ok ? 0 : 1);
