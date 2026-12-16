import json
from pathlib import Path
from unittest.mock import Mock

import pytest

from evaluate_claims import evaluate, load_cases


def test_holdout_preflight_and_denominator(tmp_path):
    dev = Path(__file__).parent / "fixtures" / "claims-development.json"
    cases = load_cases(dev, False)
    assert len(cases) == 3
    with pytest.raises(ValueError, match="40"):
        load_cases(dev, True)

    # In-memory shape test only. No scored cases or network requests.
    items = [{**cases[0], "id": str(i)} for i in range(40)]
    path = tmp_path / "synthetic.json"
    path.write_text(json.dumps(items), encoding="utf-8")
    with pytest.raises(ValueError, match="distinct"):
        load_cases(path, True)
    for i, item in enumerate(items):
        item["request"] = {**item["request"], "damage_rub": 55000 + i}
    path.write_text(json.dumps(items), encoding="utf-8")
    client = Mock()
    client.post.side_effect = TimeoutError
    results = evaluate(load_cases(path, True), client)
    assert len(results) == 40
    assert all(row["technical_error"] and not row["verdict_correct"] for row in results)
