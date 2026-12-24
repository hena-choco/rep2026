// 内閣布陣（選挙結果に影響しないこと）・特性タグ・構成サマリー・首班指名選挙の検証
// 実行: node tests/cabinet.test.mjs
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
function check(label, cond, detail = "") {
  console.log(`${label}: ${cond ? "OK" : "NG"} ${detail}`);
  if (!cond) ok = false;
}

// 政党カラー・表示名
const expectedColors = {
  ldp: "#BD2C40", chudo: "#016FB5", ishin: "#8BC34A", kokumin: "#ECB73F",
  sansei: "#C68031", mirai: "#66FFCC", jcp: "#7957DA", reiwa: "#CA307A",
  genzei: "#333E82", hoshu: "#367CD1", sdp: "#4FC3F7",
  shoha: "#757575", ind: "#BDBDBD",
};
check("政党カラー統一",
  engine.DISPLAY_GROUPS.every((g) => g.color === expectedColors[g.id]));
check("政党カラー背景の文字色は全て白",
  engine.DISPLAY_GROUPS.every((g) => g.text === "#fff"));
check("日本維新の会の表示名",
  engine.DISPLAY_GROUPS.find((g) => g.id === "ishin").name === "日本維新の会");

// 史実内閣がデフォルトで、補正は全政党ちょうど1.0
// 兼務ポストは1ポスト1行に分割され、全64ポストを19人が兼任する
// （第1次高市内閣・全員自民、維新は閣外協力、副総理なし）
check("史実内閣は64ポスト・19人",
  engine.HISTORICAL_CABINET.length === 64 &&
  engine.HISTORICAL_MINISTER_COUNT === 19 &&
  engine.uniqueMinisters(engine.HISTORICAL_CABINET).length === 19 &&
  engine.HISTORICAL_CABINET.every((e) => e.group === "ldp") &&
  !engine.HISTORICAL_CABINET.some((e) => e.post === "副総理"),
  `(${engine.HISTORICAL_CABINET.length}ポスト・${engine.HISTORICAL_MINISTER_COUNT}人)`);
const postCountByName = {};
for (const e of engine.HISTORICAL_CABINET) {
  postCountByName[e.name] = (postCountByName[e.name] || 0) + 1;
}
check("史実内閣の兼任者（黄川田12・城内7・小野田7・赤沢6・松本尚5ほか11人）",
  postCountByName["黄川田仁志"] === 12 && postCountByName["城内実"] === 7 &&
  postCountByName["小野田紀美"] === 7 && postCountByName["赤沢亮正"] === 6 &&
  postCountByName["松本尚"] === 5 && postCountByName["牧野たかお"] === 4 &&
  postCountByName["赤間二郎"] === 4 &&
  Object.values(postCountByName).filter((n) => n > 1).length === 11,
  JSON.stringify(Object.fromEntries(
    Object.entries(postCountByName).filter(([, n]) => n > 1))));
// 公式ポスト名自体に「・」を含む3ポストを除き、結合表記は残っていない
const officialDotPosts = [
  "内閣府特命担当大臣（原子力損害賠償・廃炉等支援機構）",
  "内閣府特命担当大臣（共生・共助）",
  "租税特別措置・補助金見直し担当大臣",
];
check("分割後のポスト名に結合表記（・）が残っていない（公式名の・は除く）",
  engine.HISTORICAL_CABINET.every((e) =>
    officialDotPosts.includes(e.post) ||
    engine.splitCabinetPost(e.post).length === 1) &&
  officialDotPosts.every((post) =>
    engine.HISTORICAL_CABINET.some((e) => e.post === post)),
  engine.HISTORICAL_CABINET.map((e) => e.post).join(" / "));

// 旧形式の結合ポストは兼任形式へ展開できる（担当者を保持）
const expandedOld = engine.expandCabinetPosts([
  { post: "副総理・内閣府特命担当大臣（行政刷新）", name: "麻生太郎", group: "ldp" },
  { post: "総務大臣・内閣府特命担当大臣（沖縄及び北方対策）国家公安委員会委員長・内閣府特命担当大臣（消費者）",
    name: "小此木八郎", group: "ldp" },
  { post: "内閣府特命担当大臣（金融・新しい公共・少子化対策・男女共同参画）",
    member: "松山政司" },
  { post: "内閣府特命担当大臣（経済財政政策・科学技術政策）・国家戦略担当大臣",
    name: "茂木敏充", group: "ldp" },
  { post: "内閣府特命担当大臣（防災）・郵政民営化担当大臣", name: "江崎鉄磨", group: "ldp" },
]);
check("旧形式の結合ポストを分割展開できる",
  expandedOld.length === 2 + 4 + 4 + 3 + 2 &&
  expandedOld.filter((e) => e.name === "麻生太郎").length === 2 &&
  expandedOld.filter((e) => e.name === "小此木八郎").length === 4 &&
  expandedOld.filter((e) => e.member === "松山政司").length === 4 &&
  expandedOld.every((e) => engine.splitCabinetPost(e.post).length === 1),
  expandedOld.map((e) => `${e.post}:${e.name || e.member}`).join(" / "));
// 閣僚の数値評価と内閣布陣の補正は廃止済み
check("エンジンに数値評価・内閣補正の関数が残っていない",
  !Object.keys(engine).some((k) => /ability|cabinetFactor|ministerDistrict/i.test(k)),
  Object.keys(engine).join(","));

// 兼任者は構成サマリーで1人として数える: 史実内閣に兼任ポストを追加しても
// 閣僚人数は変わらない
const extraConcurrent = [
  ...engine.HISTORICAL_CABINET,
  { post: "内閣府特命担当大臣（兼任テスト）", name: "高市早苗", group: "ldp",
    candidateId: "nara-2-1" },
  { post: "内閣府特命担当大臣（兼任テスト2）", name: "林芳正", group: "ldp",
    candidateId: "yamaguchi-3-1" },
];
check("兼任ポストを追加しても閣僚人数は19人のまま",
  engine.uniqueMinisters(extraConcurrent).length === 19);
// 同一人物を何ポストに任命しても1人分として数える
const singlePost = [{ post: "副総理", name: "兼任テスト大臣", group: "ldp" }];
const manyPosts = Array.from({ length: 5 }, (_, i) => ({
  post: `ポスト${i + 1}`, name: "兼任テスト大臣", group: "ldp" }));
const lookupNone = () => null;
check("同一人物の複数ポスト任命は構成サマリーで1人分として数える",
  engine.cabinetSummary(singlePost, lookupNone).people === 1 &&
  engine.cabinetSummary(manyPosts, lookupNone).people === 1 &&
  engine.cabinetSummary(manyPosts, lookupNone).posts === 5);

// 無変更で史実議席を完全再現
const base = engine.simulate(data, { cabinetLineup: engine.HISTORICAL_CABINET });
const expected = { ldp: 315, chudo: 49, ishin: 36, kokumin: 28, sansei: 15,
  mirai: 11, jcp: 4, reiwa: 1, genzei: 1, hoshu: 0, sdp: 0, shoha: 0, ind: 5 };
check("史実内閣・無変更で史実議席を完全再現",
  Object.entries(expected).every(([g, n]) => base.tally[g].total === n),
  JSON.stringify(Object.fromEntries(Object.entries(base.tally).map(([g, t]) => [g, t.total]))));

// 兼任ポストを追加しただけでは結果は変わらない
const extraResult = engine.simulate(data, { cabinetLineup: extraConcurrent });
check("兼任ポスト追加のみでは史実議席のまま",
  Object.entries(expected).every(([g, n]) => extraResult.tally[g].total === n),
  JSON.stringify(Object.fromEntries(
    Object.entries(extraResult.tally).map(([g, t]) => [g, t.total]))));

// 布陣をどう変えても議席は変わらない（内閣布陣は選挙結果に影響しない）
const tallyOf = (r) => Object.fromEntries(
  Object.entries(r.tally).map(([g, t]) => [g, t.total]));
const lineupVariants = {
  "空の布陣": [],
  "全ポスト空席": engine.HISTORICAL_CABINET.map((m) => ({ post: m.post, name: "", group: "ind" })),
  "閣僚1人を新人へ交代": engine.HISTORICAL_CABINET.map((m) =>
    m.name === "黄川田仁志" ? { ...m, name: "新人", candidateId: undefined } : m),
  "中道改革連合中心の布陣": engine.HISTORICAL_CABINET.map((m) => ({ ...m, group: "chudo" })),
  "旧設定の数値項目が残った布陣": engine.HISTORICAL_CABINET.map((m) => ({ ...m, ability: 200 })),
  "首相だけの布陣": [{ post: "内閣総理大臣", name: "野田佳彦", group: "chudo" }],
};
for (const [label, lineup] of Object.entries(lineupVariants)) {
  const r = engine.simulate(data, { cabinetLineup: lineup });
  check(`布陣変更で議席が変わらない: ${label}`,
    JSON.stringify(tallyOf(r)) === JSON.stringify(expected) &&
    !("cabinetFactors" in r),
    JSON.stringify(tallyOf(r)));
}
// 支持率を動かせば結果は変わる（布陣への評価は支持率で表現する）
const supportMoved = engine.simulate(data, {
  cabinetLineup: lineupVariants["中道改革連合中心の布陣"],
  supportFactors: { chudo: 2.0 },
});
check("支持率を動かすと議席が変わる",
  supportMoved.tally.chudo.total > 49, `(49→${supportMoved.tally.chudo.total})`);

// 首班指名: 史実議席で各党が自党候補へ投票すると高市早苗が過半数で勝つ
const houseTally = Object.fromEntries(
  Object.entries(base.tally).map(([g, t]) => [g, t.total]));
// 参院集計は衆院立候補中の参院議員（青山繁晴）の参院側レコードを除く
const senateTally = engine.senateTally(data.senateMembers, {});
const votes = { ldp: "高市早苗", chudo: "小川淳也", ishin: "藤田文武",
  kokumin: "玉木雄一郎", sansei: "神谷宗幣", mirai: "安野貴博",
  jcp: "田村智子", reiwa: "奥田ふみよ", genzei: "河村たかし",
  hoshu: "百田尚樹", sdp: "福島みずほ", shoha: "諸派候補", ind: "世耕弘成" };
const pm = engine.pmElection(houseTally, senateTally, votes, {});
check("首班指名: 高市早苗が衆議院で過半数（315票）",
  pm.winner === "高市早苗" && pm.house.round1["高市早苗"] === 315 &&
  pm.house.decisiveRound === 1,
  JSON.stringify(pm.house.round1));
check("組閣の母体は勝者を指名した政党のみ",
  JSON.stringify(pm.nominatingParties) === JSON.stringify(["ldp"]),
  JSON.stringify(pm.nominatingParties));

// 投票先変更: 維新が高市早苗へ投票すると母体に維新が加わる
const pm2 = engine.pmElection(houseTally, senateTally,
  { ...votes, ishin: "高市早苗" }, {});
check("投票先変更で組閣の母体が変わる",
  pm2.house.round1["高市早苗"] === 351 &&
  pm2.nominatingParties.includes("ldp") && pm2.nominatingParties.includes("ishin"),
  JSON.stringify(pm2.nominatingParties));

// 連立デフォルト: 維新は高市早苗を指名し、自民＋維新が組閣母体
check("首班指名デフォルト: 維新は高市早苗を指名",
  engine.PM_COALITION_DEFAULTS.ishin === "高市早苗",
  JSON.stringify(engine.PM_COALITION_DEFAULTS));
const pmCoalition = engine.pmElection(houseTally, senateTally,
  { ...votes, ...engine.PM_COALITION_DEFAULTS }, {});
check("連立指名: 高市早苗351票・組閣母体は自民＋維新",
  pmCoalition.winner === "高市早苗" &&
  pmCoalition.house.round1["高市早苗"] === 351 &&
  ["ldp", "ishin"].every((g) => pmCoalition.nominatingParties.includes(g)),
  JSON.stringify(pmCoalition.nominatingParties));

// 参院党派別人数（2026年1月時点・政党別）と参政・みらいの首班指名集計
check("参院党派別人数（青山繁晴の参院側を除き自民100・中道区分60・維新19・国民25・参政15・みらい1ほか計246）",
  senateTally.ldp === 100 && senateTally.chudo === 60 && senateTally.ishin === 19 &&
  senateTally.kokumin === 25 && senateTally.sansei === 15 && senateTally.mirai === 1 &&
  senateTally.jcp === 7 && senateTally.reiwa === 5 && senateTally.hoshu === 2 &&
  senateTally.sdp === 2 && senateTally.ind === 10 &&
  Object.values(senateTally).reduce((a, b) => a + b, 0) === 246,
  JSON.stringify(senateTally));
check("参政・みらいは衆参とも党首（参院議員）を指名して集計される",
  pmCoalition.house.round1["神谷宗幣"] === 15 &&
  pmCoalition.senate.round1["神谷宗幣"] === 15 &&
  pmCoalition.house.round1["安野貴博"] === 11 &&
  pmCoalition.senate.round1["安野貴博"] === 1 &&
  pmCoalition.senate.round1["百田尚樹"] === 2 &&
  pmCoalition.senate.round1["福島みずほ"] === 2,
  JSON.stringify({ house: pmCoalition.house.round1, senate: pmCoalition.senate.round1 }));
check("参院は過半数124票に届かず決選投票（高市119→決選で勝者。母数246・過半数124）",
  pmCoalition.senate.round1["高市早苗"] === 119 &&
  pmCoalition.senate.total === 246 && pmCoalition.senate.majority === 124 &&
  pmCoalition.senate.decisiveRound === 2 &&
  pmCoalition.senate.winner === "高市早苗" &&
  pmCoalition.winner === "高市早苗",
  JSON.stringify(pmCoalition.senate));

// 決選投票: 過半数に届かない場合は上位2名で相対多数
const pm3 = engine.pmElection(
  { ldp: 200, chudo: 150, ishin: 115 }, { ldp: 82, chudo: 90, ishin: 75 },
  { ldp: "候補A", chudo: "候補B", ishin: "候補C" },
  { ishin: "候補B" });
check("決選投票で相対多数の候補が勝つ",
  pm3.house.decisiveRound === 2 && pm3.winner === "候補B" &&
  pm3.house.runoff["候補B"] === 265,
  JSON.stringify(pm3.house));
check("決選投票で勝者を指名した政党が組閣の母体",
  pm3.nominatingParties.includes("chudo") && pm3.nominatingParties.includes("ishin") &&
  !pm3.nominatingParties.includes("ldp"),
  JSON.stringify(pm3.nominatingParties));

// 特性タグ: 略歴から判定できる範囲で付け、判定できない人には付けない
const profileByName = {};
for (const m of data.houseMembers) {
  profileByName[m.name] = m.candidateId2026 ? data.profiles[m.candidateId2026] : null;
}
// 同名の別人（鬼木誠は自民衆院と立憲参院）がいるため、参院プロフィールで
// 衆院側を上書きしない
for (const m of data.senateMembers) {
  if (!(m.name in profileByName)) profileByName[m.name] = data.senateProfiles[m.id];
}
const tagsOf = (name) => engine.traitTags(profileByName[name]);
check("特性タグ代表例: 高市早苗（首相・閣僚・党役員）",
  ["首相経験", "閣僚経験", "党役員経験"].every((t) => tagsOf("高市早苗").includes(t)),
  tagsOf("高市早苗").join("・"));
check("特性タグ代表例: 麻生太郎（財務・金融分野／外交分野／民間経験）",
  ["首相経験", "閣僚経験", "財務・金融分野", "外交分野", "民間経験"]
    .every((t) => tagsOf("麻生太郎").includes(t)),
  tagsOf("麻生太郎").join("・"));
check("特性タグ代表例: 鈴木憲和（官僚経験・農林水産分野）",
  ["閣僚経験", "官僚経験", "農林水産分野"].every((t) => tagsOf("鈴木憲和").includes(t)),
  tagsOf("鈴木憲和").join("・"));
check("特性タグ代表例: 蓮舫（閣僚経験・党役員経験・報道経験）",
  ["閣僚経験", "党役員経験", "報道経験"].every((t) => tagsOf("蓮舫").includes(t)),
  tagsOf("蓮舫").join("・"));
check("特性タグ代表例: 逢坂誠二（地方首長経験）／尾崎正直（地方首長・官僚）",
  tagsOf("逢坂誠二").includes("地方首長経験") &&
  ["地方首長経験", "官僚経験", "国土交通分野"]
    .every((t) => tagsOf("尾崎正直").includes(t)),
  `${tagsOf("逢坂誠二").join("・")} / ${tagsOf("尾崎正直").join("・")}`);
check("特性タグ代表例: 山添拓（弁護士・法務分野）／今井絵理子（芸能・スポーツ経験）",
  tagsOf("山添拓").includes("弁護士") && tagsOf("山添拓").includes("法務分野") &&
  tagsOf("今井絵理子").includes("芸能・スポーツ経験"),
  `${tagsOf("山添拓").join("・")} / ${tagsOf("今井絵理子").join("・")}`);
// 副大臣・政務官・首相補佐官・○○相秘書官は閣僚経験に数えない。
// ただし解散時点の史実内閣の閣僚は、参院略歴が入閣前の記載でも
// 閣僚経験タグが付く（片山さつき・小野田紀美・牧野たかお）
check("史実内閣の参院閣僚には閣僚経験タグが付く（片山さつき・小野田紀美・牧野たかお）",
  tagsOf("片山さつき").includes("閣僚経験") &&
  tagsOf("片山さつき").includes("副大臣・政務官等経験") &&
  tagsOf("小野田紀美").includes("閣僚経験") &&
  tagsOf("牧野たかお").includes("閣僚経験"),
  `${tagsOf("片山さつき").join("・")} / ${tagsOf("小野田紀美").join("・")}`);
// プロフィールのない引退・不出馬議員にはタグを付けない
check("プロフィールなしの議員には特性タグを付けない",
  engine.traitTags(null).length === 0 && tagsOf("志位和夫").length === 0);
// 712人全体の付与状況（判定できない人には無理に付けない）
const tagCounts = {};
let noTagCount = 0;
const poolProfiles = [
  ...data.houseMembers.map((m) =>
    m.candidateId2026 ? data.profiles[m.candidateId2026] : null),
  ...data.senateMembers.map((m) => data.senateProfiles[m.id]),
];
for (const prof of poolProfiles) {
  const tags = engine.traitTags(prof);
  if (!tags.length) noTagCount++;
  for (const t of tags) tagCounts[t] = (tagCounts[t] || 0) + 1;
}
check("特性タグ付与人数（712人中、閣僚経験113人・地方首長経験36人）",
  poolProfiles.length === 712 &&
  tagCounts["閣僚経験"] === 113 && tagCounts["地方首長経験"] === 36 &&
  tagCounts["首相経験"] === 5,
  JSON.stringify(tagCounts));

// 内閣の構成サマリー: 史実内閣（64ポスト・19人、衆16・参3）
function poolInfo(name) {
  const house = data.houseMembers.find((m) => m.name === name);
  if (house) {
    const prof = house.candidateId2026 ? data.profiles[house.candidateId2026] : null;
    return { age: prof ? prof.age : null, house: "衆",
             tags: engine.traitTags(prof),
             profileKnown: !!prof && (!!prof.career ||
               engine.traitTags(prof).includes("閣僚経験")) };
  }
  const senate = data.senateMembers.find((m) => m.name === name);
  if (senate) {
    const prof = data.senateProfiles[senate.id];
    return { age: typeof prof.ageAtElection === "number"
               ? prof.ageAtElection + (2026 - prof.electionYear) : null,
             house: "参", tags: engine.traitTags(prof),
             profileKnown: !!prof && (!!prof.career ||
               engine.traitTags(prof).includes("閣僚経験")) };
  }
  return null;
}
const histSummary = engine.cabinetSummary(
  engine.HISTORICAL_CABINET, (e) => poolInfo(e.name || e.member));
check("構成サマリー: 史実内閣は64ポスト・19人（衆16・参3）",
  histSummary.posts === 64 && histSummary.people === 19 &&
  histSummary.houseMembers === 16 && histSummary.senateMembers === 3,
  JSON.stringify(histSummary));
// 牧野たかおの年齢も判明し、平均年齢の分母は19人全員
// 参院年齢を参院選時点に統一したため、片山さつき66歳・小野田紀美42歳
// （2026年時点換算）となり、平均は1132/19=59.578...歳
check("構成サマリー: 史実内閣の平均年齢59.6歳（19人判明）",
  histSummary.ageKnown === 19 &&
  Math.abs(histSummary.averageAge - 1132 / 19) < 1e-9,
  `(平均=${histSummary.averageAge})`);
// 史実内閣の閣僚は全員が閣僚経験者として判定される
check("構成サマリー: 閣僚経験者19人・初入閣0人（19人中）",
  histSummary.experienceJudged === 19 &&
  histSummary.ministerExperienced === 19 && histSummary.firstTimeCabinet === 0,
  JSON.stringify(histSummary));
// 判定できない人は分母から除く（プロフィールなし・年齢不明・プール外）
const mixedSummary = engine.cabinetSummary([
  { post: "内閣総理大臣", name: "高市早苗" },
  { post: "副総理", name: "高市早苗" },
  { post: "財務大臣", name: "志位和夫" },
  { post: "外務大臣", name: "プール外の人物" },
  { post: "法務大臣", name: "" },
], (e) => poolInfo(e.name || e.member));
check("構成サマリー: 兼任1人・判定不能者は分母から除外",
  mixedSummary.people === 3 && mixedSummary.ageKnown === 1 &&
  mixedSummary.experienceJudged === 1 &&
  mixedSummary.ministerExperienced === 1 && mixedSummary.firstTimeCabinet === 0 &&
  Math.abs(mixedSummary.averageAge - 64) < 1e-9,
  JSON.stringify(mixedSummary));

// 解散前衆院議員の当選回数: houseWinsSince1996 は全候補者で未収録のため、
// houseWins（2026年当選分を含む）から史実当選者のみ1を引いて表示する。
// app.js の実関数を取り出して検証する。
{
  const appJs = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
  const extractFunction = (name) => {
    const start = appJs.indexOf(`function ${name}(`);
    let depth = 0;
    for (let i = appJs.indexOf("{", start); i < appJs.length; i++) {
      if (appJs[i] === "{") depth++;
      else if (appJs[i] === "}" && --depth === 0) return appJs.slice(start, i + 1);
    }
    throw new Error(`function ${name} not closed`);
  };
  const winsApi = vm.runInNewContext(
    "var historicalWinnersCache = null;\n" +
    extractFunction("historicalWinnerIds") + "\n" +
    extractFunction("houseMemberInfo") + "\n" +
    "({ historicalWinnerIds, houseMemberInfo });",
    { data, engine });
  const houseInfos = data.houseMembers.map((m) => ({
    member: m, info: winsApi.houseMemberInfo(m) }));
  const winsOf = (name) =>
    houseInfos.find((x) => x.member.name === name).info.wins;
  check("解散前衆院の当選回数: 453人に表示・不出馬12人は判定不能（—）",
    houseInfos.filter((x) => x.info.wins !== null).length === 453 &&
    houseInfos.filter((x) => x.info.wins === null).length === 12 &&
    houseInfos.filter((x) => x.info.wins === null)
      .every((x) => !x.member.candidateId2026 && !x.member.ranIn2026),
    `(表示${houseInfos.filter((x) => x.info.wins !== null).length}人・` +
    `—${houseInfos.filter((x) => x.info.wins === null).length}人)`);
  check("解散前衆院の当選回数: 史実当選者は2026年分を除く（逢沢13・赤羽10・落選者はそのまま）",
    winsOf("逢沢一郎") === 13 && winsOf("赤羽一嘉") === 10 &&
    winsOf("青柳陽一郎") === 5,
    `(逢沢一郎=${winsOf("逢沢一郎")}回, 赤羽一嘉=${winsOf("赤羽一嘉")}回, ` +
    `青柳陽一郎=${winsOf("青柳陽一郎")}回)`);
}

// 参院プロフィールの充足率（読み・当選回数は247人全員、
// 略歴は247人全員、学歴は246人（中条きよしのみ表記なし））
const senateProfiles = Object.values(data.senateProfiles || {});
check("参院プロフィール247人分（読み・略歴・当選回数247人、学歴246人）",
  senateProfiles.length === 247 &&
  senateProfiles.filter((p) => p.career).length === 247 &&
  senateProfiles.filter((p) => p.reading).length === 247 &&
  senateProfiles.filter((p) => typeof p.senateWins === "number").length === 247 &&
  senateProfiles.filter((p) => p.education).length === 246 &&
  senateProfiles.filter((p) => !p.career).length === 0,
  `(n=${senateProfiles.length}, 略歴=${senateProfiles.filter((p) => p.career).length}, ` +
  `読み=${senateProfiles.filter((p) => p.reading).length}, ` +
  `学歴=${senateProfiles.filter((p) => p.education).length})`);
const byName = Object.fromEntries(senateProfiles.map((p) => [p.name, p]));
check("参院プロフィール代表例（青木愛／補完済みの青島健太）",
  byName["青木愛"]?.senateWins === 3 &&
  byName["青木愛"]?.statusAtElection === "現" &&
  byName["青木愛"]?.education === "千葉大院" &&
  !!byName["青木愛"]?.career &&
  byName["青島健太"]?.senateWins === 1 &&
  !!byName["青島健太"]?.career && byName["青島健太"]?.education === "慶大");

// 首班指名グラフ用 breakdown: 票数合計が衆465・参247と一致
function breakdownTotal(bd) {
  return Object.values(bd || {}).reduce((a, r) => a + r.total, 0);
}
function breakdownPartyTotal(bd) {
  return Object.values(bd || {}).reduce(
    (a, r) => a + Object.values(r.byParty).reduce((x, y) => x + y, 0), 0);
}
check("首班指名 breakdown 合計: 衆465・参246（青山繁晴の参院側を除く）",
  breakdownTotal(pm.house.breakdown1) === 465 &&
  breakdownPartyTotal(pm.house.breakdown1) === 465 &&
  breakdownTotal(pm.senate.breakdown1) === 246 &&
  breakdownPartyTotal(pm.senate.breakdown1) === 246,
  `(衆=${breakdownTotal(pm.house.breakdown1)}, 参=${breakdownTotal(pm.senate.breakdown1)})`);
check("首班指名 breakdown: 高市早苗315票は自民党票のみ",
  pm.house.breakdown1["高市早苗"].total === 315 &&
  pm.house.breakdown1["高市早苗"].byParty.ldp === 315);
check("決選投票 breakdown 合計も衆465・参247",
  breakdownTotal(pm3.house.runoffBreakdown) === 465 &&
  breakdownTotal(pm3.senate.runoffBreakdown) === 247,
  `(衆=${breakdownTotal(pm3.house.runoffBreakdown)}, 参=${breakdownTotal(pm3.senate.runoffBreakdown)})`);


// 建制順: 兼任ポストが担当者ごとに固まらず、建制順の位置に分散する
const sortedPosts = engine.sortCabinetPosts(engine.HISTORICAL_CABINET).map((e) => e.post);
const ranks = sortedPosts.map((post) => engine.cabinetPostRank(post));
check("建制順ソート: ランクが単調非減少",
  ranks.every((r, i) => i === 0 || ranks[i - 1] <= r), sortedPosts.join(" / "));
check("建制順: 総理→総務→法務→外務→財務→文部科学の順（副総理なし）",
  sortedPosts.slice(0, 6).join(",") ===
  "内閣総理大臣,総務大臣,法務大臣,外務大臣,財務大臣,文部科学大臣",
  sortedPosts.slice(0, 6).join(","));
check("建制順: 特命担当大臣は国家公安委員会委員長の後、その他の担当大臣は最後",
  sortedPosts.indexOf("国家公安委員会委員長") <
    sortedPosts.findIndex((post) => post.startsWith("内閣府特命担当大臣")) &&
  sortedPosts.findIndex((post) => post.startsWith("内閣府特命担当大臣")) <
    sortedPosts.findIndex((post) => engine.cabinetPostRank(post) === 50));
// 追加ポストも建制順の位置へ入る
const withAdded = engine.sortCabinetPosts(
  engine.formationDefaultCabinet().concat([
    { post: "内閣府特命担当大臣（防災）", member: "" },
    { post: "国家公安委員会委員長", member: "" },
    { post: "○○担当大臣", member: "" },
  ])).map((e) => e.post);
check("追加ポストの建制順挿入（公安→特命→その他担当）",
  withAdded.indexOf("復興大臣") < withAdded.indexOf("国家公安委員会委員長") &&
  withAdded.indexOf("国家公安委員会委員長") <
    withAdded.indexOf("内閣府特命担当大臣（防災）") &&
  withAdded[withAdded.length - 1] === "○○担当大臣", withAdded.join(" / "));
// 組閣の初期ポストは基本16ポストのみ（デジタル大臣追加）
const formationDefault = engine.formationDefaultCabinet();
check("組閣初期ポストは基本16ポストのみ（公安・特命・その他担当なし）",
  formationDefault.length === 16 &&
  formationDefault.some((e) => e.post === "デジタル大臣") &&
  formationDefault[0].post === "内閣総理大臣" &&
  formationDefault.every((e) => e.post !== "国家公安委員会委員長" &&
    !e.post.startsWith("内閣府特命担当大臣") &&
    engine.cabinetPostRank(e.post) <= 31),
  formationDefault.map((e) => e.post).join(" / "));

console.log(ok ? "\n内閣・首班指名検証: 全項目OK" : "\n内閣・首班指名検証: NGあり");
process.exit(ok ? 0 : 1);
