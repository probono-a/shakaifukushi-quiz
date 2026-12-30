"""ヒントを使った解答の数え方 (#26)"""
from db import get_db


def answer(client, qid="35_1", correct=True, hint=None, session="s1", time_sec=10, subject="現代社会と福祉"):
    body = {
        "session_id": session, "question_id": qid, "is_correct": correct,
        "subject": subject, "curriculum": "old", "edition": 35, "time_sec": time_sec,
    }
    if hint is not None:
        body["used_hint"] = hint
    r = client.post("/api/history", json=body)
    assert r.status_code == 201, r.text


def set_last_used_hint_null():
    """used_hint の列を足す前の履歴を作る"""
    with get_db() as conn:
        conn.execute("UPDATE history SET used_hint = NULL WHERE id = (SELECT MAX(id) FROM history)")
        conn.commit()


def test_hint_answers_are_left_out_of_accuracy_and_time(client):
    answer(client, correct=True, time_sec=10)
    answer(client, correct=False, time_sec=20)
    answer(client, correct=True, hint=True, time_sec=100)
    answer(client, correct=False, hint=True, time_sec=100)
    o = client.get("/api/stats").json()["overall"]
    assert o["total"] == 4
    assert o["scored"] == 2
    assert o["correct"] == 1
    assert o["accuracy"] == 50.0
    assert o["avg_time_sec"] == 15.0


def test_null_used_hint_counts_as_no_hint(client):
    answer(client, correct=True)
    set_last_used_hint_null()
    stats = client.get("/api/stats").json()
    assert stats["overall"]["accuracy"] == 100.0
    assert stats["hint_breakdown"]["no_hint_correct"] == 1


def test_hint_breakdown(client):
    answer(client, correct=True)
    answer(client, correct=True, hint=True)
    answer(client, correct=True, hint=True)
    answer(client, correct=False, hint=True)
    answer(client, correct=False)
    answer(client, correct=False)
    answer(client, correct=False)
    assert client.get("/api/stats").json()["hint_breakdown"] == {
        "no_hint_correct": 1, "hint_correct": 2, "hint_wrong": 1, "no_hint_wrong": 3,
    }


def test_session_accuracy_leaves_out_hint_answers(client):
    for _ in range(2):
        client.post("/api/sessions", json={"mode": "random", "config": {}})
    sessions = [s["id"] for s in client.get("/api/stats").json()["recent_sessions"]]
    a, b = sessions
    answer(client, correct=True, session=a)
    answer(client, correct=False, hint=True, session=a)
    answer(client, correct=True, hint=True, session=b)
    by_id = {s["id"]: s for s in client.get("/api/stats").json()["recent_sessions"]}
    assert by_id[a]["answered_count"] == 2
    assert by_id[a]["accuracy"] == 100.0
    assert by_id[b]["answered_count"] == 1
    assert by_id[b]["accuracy"] is None  # ヒントなしの解答が無い


def test_by_subject_leaves_out_hint_answers(client):
    answer(client, correct=True)
    answer(client, correct=False, hint=True)
    subj = client.get("/api/stats").json()["by_subject"]
    assert [(s["total"], s["correct"], s["accuracy"]) for s in subj] == [(1, 1, 100.0)]


def test_by_subject_is_sorted_by_accuracy(client):
    """正答率の低い順、同じなら解いた数の多い順"""
    answer(client, correct=True, subject="医学概論")
    answer(client, correct=False, subject="社会保障")
    for subject in ["刑事司法と福祉"] * 1 + ["高齢者福祉"] * 2:
        answer(client, correct=True, subject=subject)
        answer(client, correct=False, subject=subject)
    subj = client.get("/api/stats").json()["by_subject"]
    assert [(s["subject"], s["accuracy"], s["total"]) for s in subj] == [
        ("社会保障", 0.0, 1), ("高齢者福祉", 50.0, 4), ("刑事司法と福祉", 50.0, 2), ("医学概論", 100.0, 1),
    ]


def test_weak_questions_show_new_subject_name(client):
    """苦手問題 TOP 10 の科目は、旧カリ名を新カリ名に統一して出す"""
    with get_db() as conn:
        conn.execute(
            """INSERT INTO questions (id, edition, subject, question_number, question_text, options, correct_options, curriculum)
               VALUES ('35_1', 35, '現代社会と福祉', 1, '問題文', '["a", "b"]', '[1]', 'old')"""
        )
        conn.commit()
    for _ in range(3):
        answer(client, correct=False)
    weak = client.get("/api/stats").json()["weak_questions"]
    assert [(w["question_id"], w["subject"], w["total"]) for w in weak] == [("35_1", "社会福祉の原理と政策", 3)]


def test_daily_is_split_by_japan_time(client):
    """answered_at は UTC。日本時間の 0 時で日を区切る"""
    with get_db() as conn:
        day = conn.execute("SELECT DATE('now', '-3 days')").fetchone()[0]
        next_day = conn.execute("SELECT DATE('now', '-2 days')").fetchone()[0]
    for utc_time in ["14:59:59", "15:00:00", "23:30:00"]:  # 日本時間の 23:59・翌日の 0:00・翌日の 8:30
        answer(client)
        with get_db() as conn:
            conn.execute("UPDATE history SET answered_at = ? WHERE id = (SELECT MAX(id) FROM history)",
                         (f"{day}T{utc_time}+00:00",))
            conn.commit()
    daily = client.get("/api/stats").json()["daily_trend"]
    assert [(d["date"], d["total"]) for d in daily] == [(day, 1), (next_day, 2)]
