import json
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from db import NO_HINT, get_db

router = APIRouter(prefix="/api", tags=["sessions"])


class SessionCreate(BaseModel):
    mode: str  # "subject" / "wrong_only" / "random" / "edition" / "rare" / "needs_check" / "unreviewed"
    config: dict = {}


# セッションごとの集計。正答率は、ヒントを使った解答を外して出す (#26)
_SESSION_COLUMNS = f"""s.id, s.mode, s.started_at, s.ended_at, s.config,
       COUNT(h.id) AS answered_count,
       SUM(CASE WHEN h.id IS NOT NULL AND {NO_HINT} THEN 1 ELSE 0 END) AS scored_count,
       SUM(CASE WHEN {NO_HINT} THEN h.is_correct ELSE 0 END) AS correct_count"""


def _session_summary(row) -> dict:
    scored = row["scored_count"] or 0
    correct = row["correct_count"] or 0
    return {
        "id": row["id"],
        "mode": row["mode"],
        "started_at": row["started_at"],
        "ended_at": row["ended_at"],
        "answered_count": row["answered_count"] or 0,
        "scored_count": scored,
        "correct_count": correct,
        # ヒントなしの解答が無いセッションは、正答率を出さない (画面では「—」)
        "accuracy": round(correct * 100 / scored, 1) if scored else None,
    }


def fetch_sessions(conn, limit: int, offset: int = 0) -> list[dict]:
    """セッションを新しい順に返す (ダッシュボードの「直近のセッション」)"""
    rows = conn.execute(
        f"""SELECT {_SESSION_COLUMNS}
            FROM sessions s
            LEFT JOIN history h ON s.id = h.session_id
            GROUP BY s.id
            ORDER BY s.started_at DESC, s.id
            LIMIT ? OFFSET ?""",
        (limit, offset),
    ).fetchall()
    return [_session_summary(r) for r in rows]


@router.get("/sessions")
def list_sessions(
    limit: int = Query(default=10, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
):
    """セッションの一覧を新しい順に返す。total は全部の件数 (続きがあるかを見るため)"""
    with get_db() as conn:
        return {
            "sessions": fetch_sessions(conn, limit, offset),
            "total": conn.execute("SELECT COUNT(*) FROM sessions").fetchone()[0],
        }


@router.get("/sessions/{session_id}")
def get_session(session_id: str):
    """セッションの詳細を返す。items は、解いた問題を解いた順に並べたもの (#14)"""
    with get_db() as conn:
        row = conn.execute(
            f"""SELECT {_SESSION_COLUMNS}
                FROM sessions s
                LEFT JOIN history h ON s.id = h.session_id
                WHERE s.id = ?
                GROUP BY s.id""",
            (session_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="セッションが見つかりません")
        items = conn.execute(
            """SELECT h.question_id, h.is_correct, h.selected_options, h.used_hint,
                      COALESCE(q.edition, h.edition) AS edition,
                      COALESCE(
                          (SELECT subject_new FROM subject_mapping
                           WHERE subject_old = COALESCE(q.subject, h.subject) LIMIT 1),
                          q.subject, h.subject
                      ) AS subject,
                      q.id IS NOT NULL AS question_exists,
                      q.question_type, q.case_text, q.question_text, q.options, q.correct_options, q.explanation
               FROM history h
               LEFT JOIN questions q ON q.id = h.question_id
               WHERE h.session_id = ?
               ORDER BY h.id""",
            (session_id,),
        ).fetchall()

    return {
        **_session_summary(row),
        "timed": bool(json.loads(row["config"] or "{}").get("timed")),
        "items": [
            {
                "question_id": r["question_id"],
                "edition": r["edition"],
                "subject": r["subject"],
                "is_correct": bool(r["is_correct"]),
                "used_hint": r["used_hint"] == 1,
                # 選んだ選択肢を残す前 (#19) の解答は null
                "selected_options": (
                    [int(n) for n in r["selected_options"].split(",") if n]
                    if r["selected_options"] is not None else None
                ),
                # DB から消えた問題は null。画面では、正誤だけを出す
                "question": {
                    "question_type": r["question_type"],
                    "case_text": r["case_text"],
                    "question_text": r["question_text"],
                    "options": json.loads(r["options"] or "[]"),
                    "correct_options": [int(n) for n in json.loads(r["correct_options"] or "[]")],
                    "explanation": r["explanation"],
                } if r["question_exists"] else None,
            }
            for r in items
        ],
    }


@router.post("/sessions", status_code=201)
def create_session(body: SessionCreate):
    """新しい学習セッションを開始する"""
    session_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        conn.execute(
            "INSERT INTO sessions (id, started_at, mode, config) VALUES (?, ?, ?, ?)",
            (session_id, now, body.mode, json.dumps(body.config, ensure_ascii=False)),
        )
        conn.commit()
    return {"id": session_id, "started_at": now}


@router.patch("/sessions/{session_id}")
def end_session(session_id: str):
    """学習セッションを終了する"""
    with get_db() as conn:
        row = conn.execute(
            "SELECT id FROM sessions WHERE id = ?", (session_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Session not found")
        now = datetime.now(timezone.utc).isoformat()
        conn.execute(
            "UPDATE sessions SET ended_at = ? WHERE id = ?",
            (now, session_id),
        )
        conn.commit()
    return {"id": session_id, "ended_at": now}
