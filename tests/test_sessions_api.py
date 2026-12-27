"""セッションの一覧と詳細 (#14)"""
import json

from db import get_db


def add_question(qid="35_1", subject="現代社会と福祉", correct=("2",)):
    with get_db() as conn:
        conn.execute(
            """INSERT INTO questions (id, edition, subject, question_number, question_type, case_text, question_text,
                                      is_multiple, options, correct_options, explanation, curriculum)
               VALUES (?, 35, ?, 1, '事例', '事例文', '問題文', 0, ?, ?, '解説', 'old')""",
            (qid, subject, json.dumps(["ア", "イ", "ウ"]), json.dumps(list(correct))),
        )
        conn.commit()


def start(client, config=None):
    return client.post("/api/sessions", json={"mode": "random", "config": config or {}}).json()["id"]


def answer(client, session, qid="35_1", correct=True, **extra):
    r = client.post("/api/history", json={
        "session_id": session, "question_id": qid, "is_correct": correct,
        "subject": "現代社会と福祉", "curriculum": "old", "edition": 35, **extra,
    })
    assert r.status_code == 201, r.text


def test_detail_returns_answers_in_order_with_question(client):
    for qid in ("35_1", "35_2"):
        add_question(qid)
    sid, other = start(client), start(client)
    answer(client, sid, "35_2", correct=False, selected_options=[3])
    answer(client, sid, "35_1", correct=True, selected_options=[2], used_hint=True)
    answer(client, other, "35_1")

    d = client.get(f"/api/sessions/{sid}").json()
    assert [i["question_id"] for i in d["items"]] == ["35_2", "35_1"]
    first, second = d["items"]
    assert (first["is_correct"], first["selected_options"], first["used_hint"]) == (False, [3], False)
    assert (second["is_correct"], second["selected_options"], second["used_hint"]) == (True, [2], True)
    assert first["question"] == {
        "question_type": "事例", "case_text": "事例文", "question_text": "問題文",
        "options": ["ア", "イ", "ウ"], "correct_options": [2], "explanation": "解説",
    }
    assert (d["answered_count"], d["scored_count"], d["accuracy"]) == (2, 1, 0.0)


def test_detail_old_answer_has_no_selected_options(client):
    add_question()
    sid = start(client)
    answer(client, sid)
    assert client.get(f"/api/sessions/{sid}").json()["items"][0]["selected_options"] is None


def test_detail_uses_new_subject_name(client):
    add_question()
    sid = start(client)
    answer(client, sid)
    assert client.get(f"/api/sessions/{sid}").json()["items"][0]["subject"] == "社会福祉の原理と政策"


def test_detail_with_deleted_question(client):
    sid = start(client)
    answer(client, sid, "35_99", correct=False)
    item = client.get(f"/api/sessions/{sid}").json()["items"][0]
    assert item["question"] is None
    assert item["subject"] == "社会福祉の原理と政策"
    assert item["edition"] == 35


def test_detail_timed_comes_from_config(client):
    assert client.get(f"/api/sessions/{start(client, {'timed': True})}").json()["timed"] is True
    assert client.get(f"/api/sessions/{start(client)}").json()["timed"] is False


def test_detail_without_answers(client):
    d = client.get(f"/api/sessions/{start(client)}").json()
    assert d["items"] == []
    assert d["accuracy"] is None


def test_detail_unknown_id_is_404(client):
    assert client.get("/api/sessions/nothing").status_code == 404


def test_list_pages_newest_first_and_matches_dashboard(client):
    ids = [start(client) for _ in range(12)]
    # 同じ時刻にならないよう、作った順に時刻を付け直す
    with get_db() as conn:
        for i, sid in enumerate(ids):
            conn.execute("UPDATE sessions SET started_at = ? WHERE id = ?", (f"2026-01-{i + 1:02}T00:00:00+00:00", sid))
        conn.commit()
    answer(client, ids[-1], correct=False)
    newest = ids[::-1]
    first = client.get("/api/sessions").json()
    rest = client.get("/api/sessions?limit=10&offset=10").json()
    assert first["total"] == 12
    assert [s["id"] for s in first["sessions"]] == newest[:10]
    assert [s["id"] for s in rest["sessions"]] == newest[10:]
    assert client.get("/api/stats").json()["recent_sessions"] == first["sessions"]


def test_list_rejects_bad_paging(client):
    assert client.get("/api/sessions?limit=0").status_code == 422
    assert client.get("/api/sessions?offset=-1").status_code == 422
