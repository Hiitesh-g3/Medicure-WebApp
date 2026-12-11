import pytest

from rag.memory import parse_lab_values, parse_llm_candidates

REPORT = """Patient: Jane Roe   Age: 42   Phone 5551234567
Date: 10/01/2026
Hemoglobin 13.5 g/dL (Ref 12.0 - 16.0)
WBC Count 7,200 /uL Reference Range: 4000 - 11000
Total Cholesterol: 190 mg/dL
Platelet Count   250000   /uL   150000 - 450000
Fasting Glucose 98 mg/dL
Page 2 of 3
"""


def by_name(items):
    return {i["name"]: i for i in items}


def test_lab_values_are_read_with_unit_range_and_evidence():
    labs = by_name(parse_lab_values(REPORT, page=1))
    assert labs["Hemoglobin"]["value"] == "13.5" and labs["Hemoglobin"]["unit"] == "g/dL"
    assert labs["Hemoglobin"]["referenceRange"] == "12.0 - 16.0"
    assert labs["Hemoglobin"]["evidence"] == "Hemoglobin 13.5 g/dL (Ref 12.0 - 16.0)"
    assert labs["WBC Count"]["value"] == "7200"
    assert labs["Total Cholesterol"]["referenceRange"] is None  # never invented
    assert labs["Platelet Count"]["referenceRange"] == "150000 - 450000"
    assert all(i["page"] == 1 and i["verified"] for i in labs.values())


def test_non_lab_lines_are_not_parsed():
    names = {i["name"] for i in parse_lab_values(REPORT, 1)}
    assert not any(n.lower().startswith(("patient", "date", "page", "phone")) for n in names)


def test_every_value_appears_in_its_evidence_line():
    for item in parse_lab_values(REPORT, 1):
        assert item["value"].replace(",", "") in item["evidence"].replace(",", "")
        assert item["name"].split()[0] in item["evidence"]


SOURCE = "Patient reports allergy to penicillin. History of hypertension since 2019."


def test_llm_items_require_verbatim_evidence():
    raw = """Sure! [
      {"type":"allergy","name":"Penicillin","value":null,"evidence":"allergy to penicillin"},
      {"type":"condition","name":"Diabetes","value":null,"evidence":"has type 2 diabetes"},
      {"type":"lab_value","name":"HbA1c","value":"6","evidence":"allergy to penicillin"},
      {"type":"bogus","name":"x","evidence":"allergy to penicillin"}
    ]"""
    out = parse_llm_candidates(raw, SOURCE)
    assert [(i["type"], i["name"]) for i in out] == [("allergy", "Penicillin")]
    assert out[0]["confidence"] < 0.9


@pytest.mark.parametrize("raw", ["", "no json here", "[not valid json]", '{"a": 1}'])
def test_garbage_model_output_yields_nothing(raw):
    assert parse_llm_candidates(raw, SOURCE) == []
