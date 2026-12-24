// ナビゲーション7項目・開票（速報／結果）統合・首班指名（選挙→組閣）2段構成・
// 支持率・政策UIの説明短縮の画面スモーク相当検証（静的構造＋遷移ロジック）
// 実行: node tests/navigation.test.mjs
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../css/style.css", import.meta.url), "utf8");

let ok = true;
function check(label, cond) {
  console.log(`${label}: ${cond ? "OK" : "NG"}`);
  if (!cond) ok = false;
}
function section(id) {
  const start = html.indexOf(`id="screen-${id}"`);
  if (start < 0) return "";
  const end = html.indexOf("</section>", start);
  return html.slice(start, end);
}

// 1. ナビは7項目で順序どおり
const tabs = [...html.matchAll(/<button data-screen="([^"]+)"[^>]*>([^<]+)<\/button>/g)]
  .map((m) => [m[1], m[2]]);
check("ナビ7項目: 内閣編成→候補者調整→比例名簿→支持率・政策→開票→首班指名→議員データ",
  JSON.stringify(tabs) === JSON.stringify([
    ["cabinet-pre", "内閣編成"], ["candidates", "候補者調整"],
    ["prlists", "比例名簿"], ["support", "支持率・政策"],
    ["counting", "開票"], ["pm", "首班指名"], ["members", "議員データ"]
  ]));
check("旧タブ（開票速報・開票結果・組閣）は残っていない",
  !html.includes('data-screen="results"') &&
  !html.includes('data-screen="formation"') &&
  !html.includes(">開票速報</button>") && !html.includes(">組閣</button>"));

// 2. セクションも7つで、議員データが末尾
const sections = [...html.matchAll(/<section id="screen-([^"]+)"/g)].map((m) => m[1]);
check("画面セクション7つ・議員データが末尾",
  JSON.stringify(sections) === JSON.stringify([
    "cabinet-pre", "candidates", "prlists", "support",
    "counting", "pm", "members"
  ]));

// 3. 開票: 速報／結果を画面内で切替、既存エンジン表示（マップ・テロップ等）を維持
const counting = section("counting");
check("開票: 速報／結果の切替ボタンがある",
  counting.includes('data-counting-view="live"') &&
  counting.includes('data-counting-view="results"') &&
  counting.includes('id="counting-view-live"') &&
  counting.includes('id="counting-view-results"'));
check("開票: 速報側にマップ・テロップ・議席ボード・比例表示を維持",
  ["counting-map", "ticker-text", "ticker-log", "counting-board",
   "counting-pr", "counting-start", "counting-to-results"]
    .every((id) => counting.includes(`id="${id}"`)));
check("開票: 結果側に議席表・比例ブロック別・選挙区別結果を維持",
  ["seat-board", "block-results", "district-results", "run-election"]
    .every((id) => counting.includes(`id="${id}"`)));
check("開票: 切替は速報状態を保持し、終了後は結果表示へ自動でつながる",
  app.includes("function setCountingView(view)") &&
  app.includes('setCountingView("results")') &&
  /function finishCounting\(\) \{[\s\S]*?setCountingView\("results"\)/.test(app) &&
  app.includes('document.getElementById("counting-to-results")') &&
  !app.includes('data-screen="results"'));

// 4. 首班指名: 首班指名選挙→組閣の2段構成
const pm = section("pm");
check("首班指名: 1段目=首班指名選挙、2段目=組閣の順で同一画面内にある",
  pm.indexOf('id="pm-stage-vote"') >= 0 &&
  pm.indexOf('id="pm-stage-vote"') < pm.indexOf('id="pm-stage-formation"') &&
  pm.indexOf('id="pm-vote"') < pm.indexOf('id="cabinet-posts"') &&
  pm.includes("<h3>首班指名選挙</h3>") && pm.includes("<h3>組閣</h3>"));
check("首班指名: 結果が出てから組閣へ進む流れ（組閣段への引き継ぎ・スクロール）",
  app.includes("renderFormation(r, pm, elected)") &&
  app.includes("go-formation"));
check("首班指名: 組閣へ進むボタンとスクロール先が組閣段を指す",
  app.includes("function scrollToFormation()") &&
  app.includes('getElementById("pm-stage-formation")') &&
  !app.includes('data-screen="formation"'));

// 5. 旧画面名・ディープリンク互換
check("遷移互換: 旧名results→開票/結果、formation→首班指名/組閣のエイリアス",
  app.includes('if (name === "results")') &&
  app.includes('if (name === "formation")') &&
  app.includes("showScreenFromHash") &&
  app.includes('"counting/results"') && app.includes('"pm/formation"'));
check("遷移: 全タブがshowScreen経由で遷移し、画面ごとの初期化が残る",
  app.includes("function showScreen(name, options)") &&
  app.includes("showScreen(btn.dataset.screen)") &&
  ["initCounting()", "renderResults()", "renderPm()", "renderMembers()",
   "renderSliders()", "renderCandidates()", "renderPrLists()",
   "renderPreCabinet()"].every((fn) => app.includes(fn)));

// 6. 支持率・政策: 説明は各項目1行程度、仮定・暫定評価の明記
const support = section("support");
check("支持率・政策: 見出し改名と一文の仮定明記",
  support.includes("<h2>支持率・政策</h2>") &&
  support.includes("初期値は仮定です。自由に変更できます") &&
  support.includes("思想座標（暫定評価）") &&
  support.includes("4軸"));
const supportParas = [...support.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)]
  .map((m) => m[1].replace(/<[^>]+>/g, "").replace(/\s+/g, "").trim())
  .filter(Boolean);
check("支持率・政策: 説明文は各項目1行程度（最長でも60字）",
  supportParas.length >= 4 && supportParas.every((t) => t.length <= 60));
console.log("  支持率・政策の説明文:", supportParas.join(" / "));
check("支持率・政策: スライダー構造（支持率・固定票・思想座標）を維持",
  ["sliders", "fixed-vote-sliders", "ideology-sliders", "transfer-example",
   "reset-support"].every((id) => support.includes(`id="${id}"`)));

// 7. 設定保存: version 11・思想座標4軸と票の配分を含み、旧形式は移行する
check("設定保存: version 11で思想座標4軸と票の配分を保存し、旧形式は正規化で移行する",
  app.includes("version: 11") &&
  app.includes("ideologyCoords: state.ideologyCoords") &&
  app.includes("engine.normalizeIdeologyCoords(c.ideologyCoords, c.version)") &&
  app.includes("voteDistributions: state.voteDistributions") &&
  app.includes("engine.normalizeVoteDistributionSettings(c)") &&
  !app.includes("voteTransfers: state.voteTransfers"));

// 7b. 候補者調整: 票の配分は自動配分＋配分先ごとのスライダー（譲る相手選択は廃止）
const candidates = section("candidates");
check("候補者調整: 説明が自動配分方式で、譲る相手選択の文言が残っていない",
  candidates.includes("票の配分") &&
  candidates.includes("残り候補全員へ思想座標の近さで自動配分") &&
  candidates.includes("合計80%まで、残りは棄権・白票") &&
  candidates.includes("手動は合計100%まで") &&
  !candidates.includes("票を譲る相手") &&
  !app.includes("data-transfer-to"));
check("候補者調整: 配分内訳・棄権分・配分先ごとのスライダー・自動配分に戻すボタンがある",
  app.includes("function distributionRowHtml") &&
  app.includes("data-distribution-from") &&
  app.includes("data-distribution-summary") &&
  app.includes("棄権・白票") &&
  app.includes("自動配分に戻す") &&
  app.includes("自動配分は合計80%まで、残りは棄権・白票です") &&
  app.includes("手動では合計100%まで"));

// 8. スタイル: 切替タブ・2段構成（強調はヘッダー紺）
check("スタイル: 速報／結果切替と2段構成の区切りがある",
  css.includes(".subview-tabs") && css.includes(".pm-stage") &&
  css.includes("#1a5276"));

// 9. 2026年版の表示・設定キー
check("2026年版: タイトルと史実議席の注記がある",
  html.includes("<title>2026衆議院議員選挙シミュレーター</title>") &&
  html.includes("自民315・中道49・維新36") &&
  html.includes("第1次高市内閣") &&
  html.includes("衆465人・参247人"));
check("2026年版: 設定保存キーは rep2026-settings-v2",
  app.includes('var SETTINGS_KEY = "rep2026-settings-v2"'));

console.log(ok ? "\nナビゲーション検証: 全項目OK" : "\nナビゲーション検証: NGあり");
process.exit(ok ? 0 : 1);
