// 重複人物（参院から衆院へ転じた青山繁晴・同名の別人・表記違い）と
// 参院年齢（参院選時点への統一）の検証
// 実行: node tests/duplicate-persons.test.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const engine = require("../js/engine.js");
const app = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const buildScript = readFileSync(
  new URL("../scripts/build_data.py", import.meta.url), "utf8");

const dataJs = readFileSync(new URL("../js/data.js", import.meta.url), "utf8");
const sandbox = { window: {} };
vm.runInNewContext(dataJs, sandbox);
const data = sandbox.window.SIM_DATA;
const senateMembersJson = JSON.parse(readFileSync(
  new URL("../data/senateMembers2026.json", import.meta.url), "utf8"));
const senateProfilesJson = JSON.parse(readFileSync(
  new URL("../data/senateProfiles2026.json", import.meta.url), "utf8"));
const houseMembersJson = JSON.parse(readFileSync(
  new URL("../data/houseMembersPreDissolution2026.json", import.meta.url), "utf8"));

let ok = true;
function check(label, cond, detail = "") {
  console.log(`${label}: ${cond ? "OK" : "NG"} ${detail}`);
  if (!cond) ok = false;
}

// ---- 対応表（参院ID -> 候補者ID）をデータに持つ ----
check("対応表: 青山繁晴 senate-004 -> hyogo-8-1（data JSON・data.js・生成スクリプト）",
  JSON.stringify(data.senateCandidateLinks) ===
    JSON.stringify({ "senate-004": "hyogo-8-1" }) &&
  senateMembersJson.find((m) => m.id === "senate-004").candidateId2026 ===
    "hyogo-8-1" &&
  data.senateMembers.find((m) => m.id === "senate-004").candidateId2026 ===
    "hyogo-8-1" &&
  data.profiles["hyogo-8-1"].name === "青山繁晴" &&
  buildScript.includes('"senateCandidateLinks"') &&
  buildScript.includes('"candidateId2026": m.get("candidateId2026")') &&
  senateMembersJson.filter((m) => m.candidateId2026).length === 1);

// ---- 参院集計から1人分除かれる／不出馬で参院に戻る ----
const tallyDefault = engine.senateTally(data.senateMembers, {});
const tallyWithdrawn = engine.senateTally(
  data.senateMembers, { "hyogo-8-1": true });
const total = (t) => Object.values(t).reduce((a, b) => a + b, 0);
check("参院集計デフォルト: 自民100・計246人（青山繁晴の参院側を除く）",
  tallyDefault.ldp === 100 && total(tallyDefault) === 246 &&
  engine.activeSenateMembers(data.senateMembers, {}).length === 246 &&
  !engine.activeSenateMembers(data.senateMembers, {})
    .some((m) => m.id === "senate-004"),
  JSON.stringify(tallyDefault));
check("不出馬切替で参院に戻る: 自民101・計247人",
  tallyWithdrawn.ldp === 101 && total(tallyWithdrawn) === 247 &&
  engine.activeSenateMembers(data.senateMembers, { "hyogo-8-1": true })
    .some((m) => m.id === "senate-004"),
  JSON.stringify(tallyWithdrawn));

// 首班指名デフォルト（維新は高市早苗）: 衆351票維持、参は119票・母数246・過半数124
const result = engine.simulate(data, {});
const houseTally = Object.fromEntries(
  Object.entries(result.tally).map(([g, t]) => [g, t.total]));
const defaultVotes = { ldp: "高市早苗", chudo: "小川淳也",
  ishin: engine.PM_COALITION_DEFAULTS.ishin, kokumin: "玉木雄一郎",
  sansei: "神谷宗幣", mirai: "安野貴博", jcp: "田村智子",
  reiwa: "奥田ふみよ", genzei: "河村たかし", hoshu: "百田尚樹",
  sdp: "福島みずほ", ind: "世耕弘成" };
const pmDefault = engine.pmElection(houseTally, tallyDefault, defaultVotes, {});
const pmWithdrawn = engine.pmElection(
  houseTally, tallyWithdrawn, defaultVotes, {});
check("首班指名デフォルト: 高市早苗 衆351票・参119票（母数246・過半数124）",
  pmDefault.winner === "高市早苗" &&
  pmDefault.house.round1["高市早苗"] === 351 &&
  pmDefault.senate.round1["高市早苗"] === 119 &&
  pmDefault.senate.total === 246 && pmDefault.senate.majority === 124,
  JSON.stringify({ house: pmDefault.house.round1["高市早苗"],
    senate: pmDefault.senate.round1["高市早苗"] }));
check("不出馬で参院に戻すと参院は母数247・過半数124・高市120票",
  pmWithdrawn.senate.total === 247 && pmWithdrawn.senate.majority === 124 &&
  pmWithdrawn.senate.round1["高市早苗"] === 120);

// ---- ピッカーに同一人物が2行出ない ----
function electedPool(res) {
  const seen = new Set();
  const list = [];
  for (const dr of res.districtResults) {
    if (!dr.winner || seen.has(dr.winner.id)) continue;
    seen.add(dr.winner.id);
    list.push({ name: dr.winner.name, house: "衆",
      candidateId: dr.winner.id,
      group: engine.PARTY_TO_GROUP[dr.winner.party] || "shoha" });
  }
  for (const [id, w] of Object.entries(res.prWinners)) {
    if (seen.has(id)) continue;
    seen.add(id);
    list.push({ name: w.entry.name, house: "衆", candidateId: id,
      group: engine.PARTY_TO_GROUP[w.party] || "shoha" });
  }
  return list;
}
function senatePool(withdrawn) {
  return engine.activeSenateMembers(data.senateMembers, withdrawn)
    .map((m) => ({ name: m.name, house: "参", senateId: m.id,
      candidateId2026: m.candidateId2026,
      group: engine.groupOf ? engine.groupOf(m.partyCode) : m.partyCode }));
}
const nomineePool = electedPool(result).concat(senatePool({}));
check("首班指名ピッカー: 青山繁晴は衆院当選議員の1行のみ（計711人）",
  nomineePool.filter((m) => m.name === "青山繁晴").length === 1 &&
  nomineePool.find((m) => m.name === "青山繁晴").house === "衆" &&
  nomineePool.length === 711,
  `(${nomineePool.length}人)`);
const withdrawnResult = engine.simulate(
  data, { withdrawn: { "hyogo-8-1": true } });
const nomineePoolWithdrawn = electedPool(withdrawnResult)
  .concat(senatePool({ "hyogo-8-1": true }));
check("不出馬切替後: 青山繁晴は参院議員の1行のみ（計712人）",
  nomineePoolWithdrawn.filter((m) => m.name === "青山繁晴").length === 1 &&
  nomineePoolWithdrawn.find((m) => m.name === "青山繁晴").house === "参" &&
  nomineePoolWithdrawn.length === 712,
  `(${nomineePoolWithdrawn.length}人)`);
const formationPool = nomineePool.filter(
  (m) => m.group === "ldp" || m.group === "ishin");
check("組閣ピッカー: 青山繁晴は1行のみ",
  formationPool.filter((m) => m.name === "青山繁晴").length === 1);
check("画面側も有効な参院プールを使う（首班指名・決選・組閣・参院集計）",
  app.includes("function activeSenatePool()") &&
  app.includes("return electedMembers(result).concat(activeSenatePool());") &&
  app.includes("return engine.senateTally(data.senateMembers, state.withdrawn);") &&
  app.includes("activeSenatePool().forEach") &&
  app.includes("pm.senate.total") && app.includes("pm.senate.majority") &&
  !app.includes("pmGraphHtml(\"参議院 第1回投票\", pm.senate.breakdown1, 247, 124)"));

// ---- 同名の別人の区別 ----
const links = data.senateCandidateLinks;
check("人物キー: 同名の別人は別キー、表記違い・衆参転籍は同一キー",
  engine.personKey({ name: "鬼木誠", candidateId: "fukuoka-2-1" }, links) !==
    engine.personKey({ name: "鬼木誠", senateId: "senate-061" }, links) &&
  engine.personKey({ name: "高橋祐介", candidateId: "hokkaido-2-1" }, links) !==
    engine.personKey({ name: "高橋祐介", candidateId: "aichi-4-6" }, links) &&
  engine.personKey({ name: "伊藤達也", candidateId: "tokyo-22-1" }, links) !==
    engine.personKey({ name: "伊藤達也", candidateId: "gunma-4-4" }, links) &&
  engine.personKey({ name: "あべ俊子", candidateId: "pr-chugoku-ldp-20" }, links) ===
    engine.personKey({ name: "阿部俊子", candidateId: "pr-chugoku-ldp-20" }, links) &&
  engine.personKey({ name: "青山繁晴", senateId: "senate-004" }, links) ===
    engine.personKey({ name: "青山繁晴", candidateId: "hyogo-8-1" }, links));
check("兼任一意化はID基準: 鬼木誠2人・あべ/阿部俊子1人・青山繁晴1人",
  engine.uniqueMinisters([
    { post: "法務大臣", name: "鬼木誠", candidateId: "fukuoka-2-1" },
    { post: "環境大臣", name: "鬼木誠", senateId: "senate-061" },
    { post: "財務大臣", name: "あべ俊子", candidateId: "pr-chugoku-ldp-20" },
    { post: "内閣府特命担当大臣（金融）", name: "阿部俊子",
      candidateId: "pr-chugoku-ldp-20" },
    { post: "総務大臣", name: "青山繁晴", senateId: "senate-004" },
    { post: "防衛大臣", name: "青山繁晴", candidateId: "hyogo-8-1" },
  ], links).length === 4);
const onikiSummary = engine.cabinetSummary([
  { post: "法務大臣", name: "鬼木誠", candidateId: "fukuoka-2-1" },
  { post: "環境大臣", name: "鬼木誠", senateId: "senate-061" },
], (e) => ({ age: e.candidateId ? 53 : 62,
             house: e.candidateId ? "衆" : "参",
             tags: [], profileKnown: true }), links);
check("構成サマリー: 同名の鬼木誠は衆1・参1の2人として数える",
  onikiSummary.people === 2 && onikiSummary.houseMembers === 1 &&
  onikiSummary.senateMembers === 1, JSON.stringify(onikiSummary));

// 再任照合: 表記違い（あべ俊子→阿部俊子）と同名別人（鬼木誠）
const suggestPool = [
  { name: "勝者", group: "ldp", house: "衆", candidateId: "win-1",
    tags: ["閣僚経験"], wins: 5 },
  { name: "阿部俊子", group: "ldp", house: "衆",
    candidateId: "pr-chugoku-ldp-20",
    tags: ["閣僚経験", "財務・金融分野"], wins: 8 },
  { name: "鬼木誠", group: "ldp", house: "衆", candidateId: "fukuoka-2-1",
    tags: ["閣僚経験", "法務分野"], wins: 6 },
  { name: "鬼木誠", group: "chudo", house: "参", senateId: "senate-061",
    tags: ["閣僚経験", "環境分野"], wins: 1 },
];
const suggested = engine.suggestFormationCabinet({
  posts: ["内閣総理大臣", "財務大臣", "法務大臣", "環境大臣"],
  winner: "勝者",
  preCabinet: [
    { post: "財務大臣", name: "あべ俊子", group: "ldp",
      candidateId: "pr-chugoku-ldp-20" },
    { post: "環境大臣", name: "鬼木誠", group: "chudo",
      senateId: "senate-061" },
  ],
  pool: suggestPool,
  nominatingParties: ["ldp", "chudo"],
  senateCandidateLinks: links,
});
const byPost = Object.fromEntries(suggested.map((r) => [r.post, r]));
check("再任照合: あべ俊子は阿部俊子として再任、参院鬼木誠の再任と衆院鬼木誠の提案が両立",
  byPost["財務大臣"].member === "阿部俊子" &&
  byPost["財務大臣"].source === "reappointed" &&
  byPost["環境大臣"].member === "鬼木誠" &&
  byPost["環境大臣"].source === "reappointed" &&
  byPost["法務大臣"].member === "鬼木誠" &&
  byPost["法務大臣"].source === "suggested",
  JSON.stringify(suggested));
// 衆院鬼木誠がプール外なら、参院鬼木誠を再任として引き継がない
const onikiOnlySenate = engine.suggestFormationCabinet({
  posts: ["内閣総理大臣", "法務大臣"],
  winner: "勝者",
  preCabinet: [{ post: "法務大臣", name: "鬼木誠", group: "ldp",
                 candidateId: "fukuoka-2-1" }],
  pool: [suggestPool[0],
         { ...suggestPool[3], tags: [] }],
  nominatingParties: ["ldp", "chudo"],
  senateCandidateLinks: links,
});
check("再任照合: 同名の別人（参院鬼木誠）を衆院鬼木誠の再任にしない",
  onikiOnlySenate.find((r) => r.post === "法務大臣").member === "" &&
  onikiOnlySenate.find((r) => r.post === "法務大臣").source === "",
  JSON.stringify(onikiOnlySenate));
// 表記違い全員（解散前衆院と候補者で表記が違う32人）がIDで再任照合できる
const spellingDiffs = houseMembersJson.filter(
  (m) => m.candidateName2026 && m.name !== m.candidateName2026);
const spellingOk = spellingDiffs.every((m) => {
  const rows = engine.suggestFormationCabinet({
    posts: ["内閣総理大臣", "財務大臣"],
    winner: "勝者",
    preCabinet: [{ post: "財務大臣", name: m.name,
                   candidateId: m.candidateId2026 }],
    pool: [suggestPool[0],
           { name: m.candidateName2026, group: "ldp", house: "衆",
             candidateId: m.candidateId2026, tags: [], wins: 1 }],
    nominatingParties: ["ldp"],
    senateCandidateLinks: links,
  });
  const row = rows.find((r) => r.post === "財務大臣");
  return row.member === m.candidateName2026 && row.source === "reappointed";
});
check(`再任照合: 表記違い${spellingDiffs.length}人全員が候補者IDで引き継がれる`,
  spellingDiffs.length === 32 && spellingOk,
  spellingDiffs.map((m) => `${m.name}/${m.candidateName2026}`).join("、"));
// 同一人物の衆院・参院レコードが両方プールにあっても重複配置しない
const aoyamaBoth = engine.suggestFormationCabinet({
  posts: ["内閣総理大臣", "法務大臣", "環境大臣"],
  winner: "勝者",
  preCabinet: [],
  pool: [suggestPool[0],
         { name: "青山繁晴", group: "ldp", house: "衆",
           candidateId: "hyogo-8-1", tags: ["閣僚経験"], wins: 1 },
         { name: "青山繁晴", group: "ldp", house: "参",
           senateId: "senate-004", candidateId2026: "hyogo-8-1",
           tags: ["閣僚経験"], wins: 1 }],
  nominatingParties: ["ldp"],
  senateCandidateLinks: links,
});
check("組閣提案: 青山繁晴の衆参両レコードがあっても配置は1ポストまで",
  aoyamaBoth.filter((r) => r.member === "青山繁晴").length === 1,
  JSON.stringify(aoyamaBoth));
// 設定形式は氏名保存のまま（IDは画面内でのみ保持し、保存時に落とす）
check("設定形式: 組閣行は氏名保存のまま（画面内IDは保存形式に含めない）",
  byPost["財務大臣"].candidateId === "pr-chugoku-ldp-20" &&
  byPost["環境大臣"].senateId === "senate-061" &&
  byPost["法務大臣"].candidateId === "fukuoka-2-1" &&
  engine.normalizeFormationCabinet(suggested)
    .find((r) => r.post === "環境大臣").senateId === "senate-061" &&
  app.includes("return { post: row.post, member: row.member,") &&
  app.includes("version: 11"));

// ---- 参院年齢: 参院選時点に統一 ----
const senateProfiles = Object.values(data.senateProfiles);
const displayAge = (name) => {
  const p = senateProfiles.find((x) => x.name === name);
  return p.ageAtElection + (2026 - p.electionYear);
};
check("参院年齢表示（2026年時点換算）: 片山さつき66・小野田紀美42・神谷宗幣48",
  displayAge("片山さつき") === 66 && displayAge("小野田紀美") === 42 &&
  displayAge("神谷宗幣") === 48,
  `(片山=${displayAge("片山さつき")}, 小野田=${displayAge("小野田紀美")}, ` +
  `神谷=${displayAge("神谷宗幣")})`);
const storedAge = (name) =>
  senateProfiles.find((x) => x.name === name).ageAtElection;
check("参院年齢保存値: 参院選時点（片山62・小野田38・神谷44）",
  storedAge("片山さつき") === 62 && storedAge("小野田紀美") === 38 &&
  storedAge("神谷宗幣") === 44);
check("参院年齢注記: 2026年時点換算の注記が残っていない（157人＋転用90人）",
  senateProfiles.every((p) => !(p.note || "").includes("2026年2月時点")) &&
  senateProfiles.filter(
    (p) => p.note === "年齢・略歴は参院選時点の記載").length === 157 &&
  senateProfiles.filter((p) => p.note ===
    "略歴・学歴は2017年版時点の記載。年齢は参院選時点への換算推定値")
    .length === 90);
check("参院年齢: data JSONとjs/data.js（埋め込み）が全247人一致",
  Object.keys(senateProfilesJson).length === 247 &&
  Object.entries(senateProfilesJson).every(([id, p]) =>
    data.senateProfiles[id] &&
    data.senateProfiles[id].ageAtElection === p.ageAtElection &&
    data.senateProfiles[id].electionYear === p.electionYear &&
    data.senateProfiles[id].note === p.note) &&
  senateProfiles.every((p) =>
    typeof p.ageAtElection === "number" &&
    (p.electionYear === 2022 || p.electionYear === 2025)));

console.log(ok ? "\n重複人物・参院年齢検証: 全項目OK"
               : "\n重複人物・参院年齢検証: NGあり");
process.exit(ok ? 0 : 1);
