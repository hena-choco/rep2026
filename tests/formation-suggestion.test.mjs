// 組閣の初期配置（解散前内閣の引き継ぎ＋専門タグ自動提案）の検証
// 実行: node tests/formation-suggestion.test.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const engine = require("../js/engine.js");

const dataJs = readFileSync(new URL("../js/data.js", import.meta.url), "utf8");
const sandbox = { window: {} };
vm.runInNewContext(dataJs, sandbox);
const data = sandbox.window.SIM_DATA;
const app = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");

let ok = true;
function check(label, cond, detail = "") {
  console.log(`${label}: ${cond ? "OK" : "NG"} ${detail}`);
  if (!cond) ok = false;
}

// 史実シナリオの組閣母体（自民＋維新）プールを app.js と同じ作り方で用意する
const MEMBER_PARTY_GROUP = {
  "自由民主党": "ldp", "中道改革連合": "chudo",
  "立憲民主党": "chudo", "公明党": "chudo", "日本維新の会": "ishin",
  "国民民主党": "kokumin", "参政党": "sansei", "チームみらい": "mirai",
  "日本共産党": "jcp", "れいわ新選組": "reiwa",
  "減税日本・ゆうこく連合": "genzei", "日本保守党": "hoshu",
  "社会民主党": "sdp", "沖縄社会大衆党": "sdp",
  "幸福実現党": "shoha", "無所属": "ind"
};
function buildPool(result, nominatingParties) {
  const eligible = new Set(nominatingParties);
  const elected = new Map();
  for (const dr of result.districtResults) {
    if (!dr.winner || elected.has(dr.winner.id)) continue;
    const prof = data.profiles[dr.winner.id];
    elected.set(dr.winner.id, {
      name: dr.winner.name, house: "衆", candidateId: dr.winner.id,
      group: engine.PARTY_TO_GROUP[dr.winner.party] || "shoha",
      tags: engine.traitTags(prof),
      wins: prof && typeof prof.houseWins === "number" ? prof.houseWins : null
    });
  }
  for (const [id, w] of Object.entries(result.prWinners)) {
    if (elected.has(id)) continue;
    const prof = data.profiles[id];
    elected.set(id, {
      name: w.entry.name, house: "衆", candidateId: id,
      group: engine.PARTY_TO_GROUP[w.party] || "shoha",
      tags: engine.traitTags(prof),
      wins: prof && typeof prof.houseWins === "number" ? prof.houseWins : null
    });
  }
  const pool = [...elected.values()].filter((m) => eligible.has(m.group));
  // 参院側は衆院立候補中の参院議員（青山繁晴）のレコードを除く
  for (const m of engine.activeSenateMembers(data.senateMembers, {})) {
    const group = MEMBER_PARTY_GROUP[m.party] || "ind";
    if (!eligible.has(group)) continue;
    const prof = data.senateProfiles[m.id];
    pool.push({
      name: m.name, house: "参", group, senateId: m.id,
      candidateId2026: m.candidateId2026,
      tags: engine.traitTags(prof),
      wins: prof && typeof prof.senateWins === "number" ? prof.senateWins : null
    });
  }
  return pool;
}

const result = engine.simulate(data, {});
check("無変更で史実議席を完全再現（総465・届出政党ベース）",
  result.tally.ldp.total === 315 && result.tally.chudo.total === 49 &&
  result.tally.ishin.total === 36 && result.tally.kokumin.total === 28 &&
  Object.values(result.tally).reduce((a, t) => a + t.total, 0) === 465,
  JSON.stringify(Object.fromEntries(
    Object.entries(result.tally).map(([g, t]) => [g, t.total]))));

const pool = buildPool(result, ["ldp", "ishin"]);
const rows = engine.suggestFormationCabinet({
  winner: "高市早苗",
  preCabinet: engine.HISTORICAL_CABINET,
  pool,
  nominatingParties: ["ldp", "ishin"],
  senateCandidateLinks: data.senateCandidateLinks
});
const byPost = Object.fromEntries(rows.map((r) => [r.post, r]));
const counts = {};
for (const r of rows) counts[r.source || "blank"] = (counts[r.source || "blank"] || 0) + 1;
console.log("  史実シナリオ初期配置:",
  rows.map((r) => `${r.post}=${r.member}(${r.source})`).join(" / "));

// 1. 首相は勝者、基本16ポストのみ（デジタル大臣追加）
check("初期ポストは基本16ポストのみで首相は勝者",
  rows.length === 16 &&
  byPost["内閣総理大臣"].member === "高市早苗" &&
  byPost["内閣総理大臣"].source === "winner" &&
  rows.every((r) => engine.cabinetPostRank(r.post) <= 31));

// 2. 史実シナリオでは基本ポストの閣僚が全員当選・母体内のため再任で埋まる。
//    副総理は解散前内閣にいないため、自動提案（麻生太郎）で埋まる
check("史実シナリオ: 再任14ポスト・自動提案1（副総理）・空欄0",
  counts.winner === 1 && counts.reappointed === 14 &&
  counts.suggested === 1 && !counts.blank,
  JSON.stringify(counts));
check("再任の代表例（財務は参院・片山さつき、デジタルは松本尚、官房は木原稔）",
  byPost["副総理"].member === "麻生太郎" &&
  byPost["副総理"].source === "suggested" &&
  byPost["財務大臣"].member === "片山さつき" &&
  byPost["財務大臣"].source === "reappointed" &&
  byPost["デジタル大臣"].member === "松本尚" &&
  byPost["総務大臣"].member === "林芳正" &&
  byPost["内閣官房長官"].member === "木原稔" &&
  byPost["復興大臣"].member === "牧野たかお" &&
  rows.every((r) => !r.member || r.reason));

// 3. 落選した閣僚・組閣母体外の閣僚は置かれない
const poolWithoutKihara = pool.filter((m) => m.name !== "木原稔");
const rowsLost = engine.suggestFormationCabinet({
  winner: "高市早苗",
  preCabinet: engine.HISTORICAL_CABINET,
  pool: poolWithoutKihara,
  nominatingParties: ["ldp", "ishin"]
});
check("落選閣僚（プール外）は再任されず、官房長官は別人が提案される",
  rowsLost.every((r) => r.member !== "木原稔") &&
  rowsLost.find((r) => r.post === "内閣官房長官").member !== "" &&
  rowsLost.find((r) => r.post === "内閣官房長官").source === "suggested",
  JSON.stringify(rowsLost.find((r) => r.post === "内閣官房長官")));
// 維新単独が母体の場合、解散前内閣の閣僚（全員自民）は母体外で再任されない
const rowsIshinOnly = engine.suggestFormationCabinet({
  winner: "藤田文武",
  preCabinet: engine.HISTORICAL_CABINET,
  pool,
  nominatingParties: ["ishin"] // 自民が母体外
});
check("組閣母体外の閣僚（自民・木原稔ら）は再任されない",
  rowsIshinOnly.find((r) => r.post === "内閣総理大臣").member === "藤田文武" &&
  rowsIshinOnly.every((r) => r.source !== "reappointed") &&
  rowsIshinOnly.every((r) => r.member !== "木原稔"));

// 4. 空きポストには専門タグ一致の閣僚経験者が提案され、重複配置しない
const syntheticPool = [
  { name: "勝者", group: "ldp", house: "衆", tags: ["閣僚経験"], wins: 5 },
  { name: "財務経験者", group: "ldp", house: "衆",
    tags: ["閣僚経験", "財務・金融分野"], wins: 3 },
  { name: "財務専門家", group: "ldp", house: "衆",
    tags: ["財務・金融分野"], wins: 9 },
  { name: "閣僚経験のみ", group: "ldp", house: "参",
    tags: ["閣僚経験"], wins: 2 },
  { name: "無関係", group: "ldp", house: "衆", tags: [], wins: 1 }
];
const synthetic = engine.suggestFormationCabinet({
  posts: ["内閣総理大臣", "財務大臣", "法務大臣", "環境大臣"],
  winner: "勝者",
  preCabinet: [],
  pool: syntheticPool,
  nominatingParties: ["ldp"]
});
const synByPost = Object.fromEntries(synthetic.map((r) => [r.post, r]));
check("専門タグ一致＋閣僚経験者を最優先で提案し根拠を表示",
  synByPost["財務大臣"].member === "財務経験者" &&
  synByPost["財務大臣"].source === "suggested" &&
  synByPost["財務大臣"].reason.includes("財務・金融分野タグ一致") &&
  synByPost["財務大臣"].reason.includes("閣僚経験者"),
  JSON.stringify(synByPost["財務大臣"]));
check("提案は同一人物を重複配置せず、該当者がいなければ空欄",
  new Set(synthetic.filter((r) => r.member).map((r) => r.member)).size ===
    synthetic.filter((r) => r.member).length &&
  synthetic.every((r) => r.member !== "無関係") &&
  synthetic.filter((r) => !r.member).length === 1,
  synthetic.map((r) => `${r.post}=${r.member || "空欄"}`).join(" / "));

// 5. 空欄に戻せる（首相以外）
const cleared = engine.clearFormationCabinet(rows, "高市早苗");
check("空欄に戻す: 首相以外が空欄化されポストは残る",
  cleared.length === 16 &&
  cleared[0].post === "内閣総理大臣" && cleared[0].member === "高市早苗" &&
  cleared.slice(1).every((r) => r.member === "" && r.source === "" && r.reason === ""));

// 6. 旧設定（source/reason なし）でも壊れない
const normalized = engine.normalizeFormationCabinet([
  { post: "内閣総理大臣", member: "高市早苗" },
  { post: "副総理", member: "麻生太郎", source: "unknown", reason: 123 },
  { post: "総務大臣" },
  null, { member: "ポストなし" }
]);
check("旧形式の組閣行を正規化できる（由来不明は根拠表示なし）",
  normalized.length === 3 &&
  normalized[0].member === "高市早苗" && normalized[0].source === "" &&
  normalized[1].source === "" && normalized[1].reason === "" &&
  normalized[2].member === "");
check("設定保存は version 11 で組閣の根拠を含み、旧設定を正規化して読む",
  app.includes("version: 11") &&
  // 組閣配置の保存形式は氏名のみ（画面内IDは保存しない）
  app.includes("formationCabinet: state.formationCabinet") &&
  app.includes("return { post: row.post, member: row.member,") &&
  app.includes("engine.normalizeFormationCabinet(maybeExpand(formation))"));
check("画面に自動提案の明記と再適用・空欄化ボタンがある",
  app.includes("初期配置は自動提案です") &&
  app.includes('id="formation-reapply"') &&
  app.includes('id="formation-clear"') &&
  app.includes("手動変更は上書きされません"));

console.log(ok ? "\n組閣初期配置検証: 全項目OK" : "\n組閣初期配置検証: NGあり");
process.exit(ok ? 0 : 1);
