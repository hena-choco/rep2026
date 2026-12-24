#!/usr/bin/env python3
"""data/*.json（8ファイル）を js/data.js (window.SIM_DATA) に埋め込む生成スクリプト。
file:// でも fetch なしで動くよう、データをJSとして同梱する。
使い方: python3 scripts/build_data.py
"""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "js" / "data.js"


def load(name):
    return json.loads((DATA / name).read_text())


def main():
    constituencies = load("constituencies2026.json")
    pr_lists = load("proportionalLists2026.json")
    blocks = load("blocks2026.json")
    profiles = load("candidateProfiles2026.json")
    support = load("partySupport2026.json")
    house = load("houseMembersPreDissolution2026.json")
    senate = load("senateMembers2026.json")
    senate_profiles = load("senateProfiles2026.json")

    slim_profiles = {}
    for cid, p in profiles.items():
        slim_profiles[cid] = {
            k: p.get(k)
            for k in (
                "name", "reading", "age", "party", "partyName", "status",
                "districtName", "dual", "career", "localExperience",
                "education", "recommendation", "houseWins", "policy",
            )
        }

    rec = support["recommendedBaseline"]
    payload = {
        "constituencies": constituencies,
        "proportionalLists": pr_lists,
        "blocks": [
            {"id": b["id"], "name": b["name"], "seats": b["seats"],
             "baseShares": b["baseShares"]}
            for b in blocks
        ],
        "profiles": slim_profiles,
        "support": {
            "reference": rec["sliderReferenceSupport"]["values"],
            "referenceNote": rec["sliderReferenceSupport"]["description"],
            "noParty": rec["sliderReferenceSupport"]["noParty"],
            "calibratedPrShare": rec["values"],
            "calibrationFactor": rec["calibrationFactorFromSupport"],
            "indSmdShare": rec.get("indSmdShare"),
        },
        # 議員データは参照表示・閣僚候補プール用に主要項目を保持
        "houseMembers": [
            {"name": m["name"], "party": m["party"], "caucus": m.get("caucus"),
             "electionType": m.get("electionType"),
             "constituency": m.get("constituency"),
             "proportionalBlock": m.get("proportionalBlock"),
             "ranIn2026": m.get("ranIn2026"),
             "candidateId2026": m.get("candidateId2026"),
             "note": m.get("note")}
            for m in house
        ],
        # ageAtElection は全員「参院選時点の年齢」に統一済み
        # （2026年時点への換算は画面側で ageAtElection + (2026 - electionYear)）。
        "senateProfiles": {
            sid: {k: pr.get(k) for k in (
                "name", "reading", "ageAtElection", "electionYear",
                "partyShortAtElection", "recommendation", "constituencyText",
                "statusAtElection", "senateWins", "career", "education",
                "birthplace", "localExperience", "policy", "source", "note")}
            for sid, pr in senate_profiles.items()
        },
        # 参院から衆院へ転じた議員の対応表（参院ID -> 衆院候補者ID）。
        # 2026年は青山繁晴（senate-004 -> hyogo-8-1）のみ。首班指名・
        # 組閣のプールと参院集計では、衆院に立候補している間は参院側
        # レコードを除くために使う（候補者調整で不出馬にすると戻る）。
        "senateCandidateLinks": {
            m["id"]: m["candidateId2026"]
            for m in senate if m.get("candidateId2026")
        },
        "senateMembers": [
            {"id": m.get("id"), "name": m["name"], "party": m["party"],
             "partyCode": m.get("partyCode"), "group": m.get("group"),
             "constituency": m.get("constituency"),
             "prefecture": m.get("prefecture"),
             "constituencyType": m.get("constituencyType"),
             "termEndYear": m.get("termEndYear"),
             "candidateId2026": m.get("candidateId2026"),
             "note": m.get("note")}
            for m in senate
        ],
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        "/* 自動生成: scripts/build_data.py （元データは data/*.json） */\n"
        "window.SIM_DATA = " + json.dumps(payload, ensure_ascii=False) + ";\n"
    )
    print(f"wrote {OUT} ({OUT.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
