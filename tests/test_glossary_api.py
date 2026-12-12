from db import get_db


def create_question(client, **kw):
    body = {
        "edition": 35, "question_number": 1, "subject": "現代社会と福祉", "question_type": "general",
        "question_text": "愛着行動について", "options": ["家族療法", "b"], "correct_options": [1],
        "explanation": "解説", "keywords": [], "reference_links": [], "curriculum": "old",
    }
    body.update(kw)
    r = client.post("/api/questions", json=body)
    assert r.status_code == 200, r.text
    return r.json()["id"]


def add_terms(*terms):
    with get_db() as conn:
        conn.executemany("INSERT INTO glossary (term, reading, meaning) VALUES (?, '', ?)",
                         [(t, f"{t}の意味") for t in terms])
        conn.commit()


def test_returns_terms_in_text_case_and_options_longest_first(client):
    qid = create_question(client, case_text="事例の葛藤")
    add_terms("愛着", "愛着行動", "家族療法", "葛藤", "出てこない用語")
    terms = client.get(f"/api/questions/{qid}/glossary").json()
    assert [t["term"] for t in terms] == ["家族療法", "愛着行動", "愛着", "葛藤"]
    assert terms[0]["meaning"] == "家族療法の意味"


def test_empty_glossary_returns_empty_list(client):
    qid = create_question(client)
    assert client.get(f"/api/questions/{qid}/glossary").json() == []


def test_unknown_question_is_404(client):
    assert client.get("/api/questions/99_99/glossary").status_code == 404
