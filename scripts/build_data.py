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
        "senateProfiles": {
            sid: {k: pr.get(k) for k in (
                "name", "reading", "ageAtElection", "electionYear",
                "partyShortAtElection", "recommendation", "constituencyText",
                "statusAtElection", "senateWins", "career", "education",
                "birthplace", "localExperience", "policy", "source", "note")}
            for sid, pr in senate_profiles.items()
        },
        "senateMembers": [
            {"id": m.get("id"), "name": m["name"], "party": m["party"],
             "partyCode": m.get("partyCode"), "group": m.get("group"),
             "constituency": m.get("constituency"),
             "prefecture": m.get("prefecture"),
             "constituencyType": m.get("constituencyType"),
             "termEndYear": m.get("termEndYear"), "note": m.get("note")}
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
