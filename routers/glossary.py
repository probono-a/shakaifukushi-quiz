import json

from fastapi import APIRouter, HTTPException

from db import get_db

router = APIRouter(prefix="/api", tags=["glossary"])


@router.get("/questions/{question_id}/glossary")
def get_question_glossary(question_id: str):
    """問題文・事例・選択肢の中に、そのまま出てくる用語集の用語を返す (#26)。

    長い用語から順に並べる。画面で下線を付けるときに、長いほうを先に取るため。
    """
    with get_db() as conn:
        q = conn.execute(
            "SELECT question_text, case_text, options FROM questions WHERE id = ?",
            (question_id,),
        ).fetchone()
        if q is None:
            raise HTTPException(status_code=404, detail="問題が見つかりません")
        terms = conn.execute("SELECT term, reading, meaning FROM glossary").fetchall()

    options = json.loads(q["options"] or "[]")
    text = "\n".join([q["question_text"] or "", q["case_text"] or "", *options])
    found = [dict(t) for t in terms if t["term"] in text]
    found.sort(key=lambda t: (-len(t["term"]), t["term"]))
    return found
