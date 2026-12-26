from fastapi import APIRouter

from db import NO_HINT, get_db

router = APIRouter(prefix="/api", tags=["stats"])

# 苦手問題の判定に使う最低解答回数
WEAK_MIN_ATTEMPTS = 3


@router.get("/stats")
def get_stats():
    """ダッシュボード用の集計データをまとめて返す。

    正解率・解く時間の平均は、ヒントを使った解答を外して出す (#26、条件は db.NO_HINT)。
    総解答数 (overall.total)・セッションの解答数 (answered_count) は、ヒントありも含める。
    """
    with get_db() as conn:

        # --- 総正答率 ---
        overall = conn.execute(
            f"""SELECT COUNT(*) as total,
                       SUM({NO_HINT}) as scored,
                       SUM(CASE WHEN {NO_HINT} THEN is_correct ELSE 0 END) as correct,
                       ROUND(AVG(CASE WHEN {NO_HINT} THEN time_sec END), 1) as avg_time_sec
                FROM history"""
        ).fetchone()

        # --- ヒントの内訳 ---
        breakdown = conn.execute(
            f"""SELECT SUM(CASE WHEN {NO_HINT} AND is_correct = 1 THEN 1 ELSE 0 END) as no_hint_correct,
                       SUM(CASE WHEN NOT {NO_HINT} AND is_correct = 1 THEN 1 ELSE 0 END) as hint_correct,
                       SUM(CASE WHEN NOT {NO_HINT} AND is_correct = 0 THEN 1 ELSE 0 END) as hint_wrong,
                       SUM(CASE WHEN {NO_HINT} AND is_correct = 0 THEN 1 ELSE 0 END) as no_hint_wrong
                FROM history"""
        ).fetchone()

        # --- 科目別正答率（旧カリ名を新カリ名に統一）---
        subject_rows = conn.execute(
            f"""SELECT COALESCE(sm.subject_new, h.subject) AS subject,
                       COUNT(*) as total,
                       SUM(h.is_correct) as correct,
                       ROUND(AVG(h.time_sec), 1) as avg_time_sec
                FROM history h
                LEFT JOIN subject_mapping sm ON h.subject = sm.subject_old
                WHERE {NO_HINT}
                GROUP BY COALESCE(sm.subject_new, h.subject)
                ORDER BY subject"""
        ).fetchall()

        # --- 日次正答率（直近 30 日）---
        daily_rows = conn.execute(
            f"""SELECT DATE(answered_at) as date,
                       COUNT(*) as total,
                       SUM(is_correct) as correct
                FROM history
                WHERE answered_at >= DATE('now', '-30 days') AND {NO_HINT}
                GROUP BY DATE(answered_at)
                ORDER BY date"""
        ).fetchall()

        # --- 苦手問題 TOP 10（旧カリ名を新カリ名に統一）---
        weak_rows = conn.execute(
            f"""SELECT h.question_id,
                       COALESCE(sm.subject_new, q.subject) AS subject,
                       q.question_text,
                       q.edition,
                       COUNT(*) as total,
                       SUM(h.is_correct) as correct,
                       ROUND(SUM(h.is_correct) * 100.0 / COUNT(*), 1) as accuracy
                FROM history h
                JOIN questions q ON h.question_id = q.id
                LEFT JOIN subject_mapping sm ON q.subject = sm.subject_old
                WHERE {NO_HINT}
                GROUP BY h.question_id
                HAVING total >= {WEAK_MIN_ATTEMPTS} AND accuracy < 100
                ORDER BY accuracy ASC
                LIMIT 10"""
        ).fetchall()

        # --- 直近のセッション履歴（10 件）---
        session_rows = conn.execute(
            f"""SELECT s.id,
                       s.mode,
                       s.started_at,
                       s.ended_at,
                       s.config,
                       COUNT(h.id) as answered_count,
                       SUM(CASE WHEN h.id IS NOT NULL AND {NO_HINT} THEN 1 ELSE 0 END) as scored_count,
                       SUM(CASE WHEN {NO_HINT} THEN h.is_correct ELSE 0 END) as correct_count
                FROM sessions s
                LEFT JOIN history h ON s.id = h.session_id
                GROUP BY s.id
                ORDER BY s.started_at DESC
                LIMIT 10"""
        ).fetchall()

        # --- カリキュラム別正答率 ---
        curriculum_rows = conn.execute(
            f"""SELECT curriculum,
                       COUNT(*) as total,
                       SUM(is_correct) as correct
                FROM history
                WHERE curriculum IS NOT NULL AND {NO_HINT}
                GROUP BY curriculum"""
        ).fetchall()

    total_count = overall["total"] or 0
    scored_count = overall["scored"] or 0
    correct_count = overall["correct"] or 0

    def accuracy(correct, total):
        return round(correct * 100 / total, 1) if total else 0

    return {
        "overall": {
            "total": total_count,  # ヒントありも含めた解答数
            "scored": scored_count,  # 正解率の分母 (ヒントなしの解答数)
            "correct": correct_count,  # ヒントなしの正解数
            "accuracy": accuracy(correct_count, scored_count),
            "avg_time_sec": overall["avg_time_sec"],
        },
        "hint_breakdown": {
            "no_hint_correct": breakdown["no_hint_correct"] or 0,
            "hint_correct": breakdown["hint_correct"] or 0,
            "hint_wrong": breakdown["hint_wrong"] or 0,
            "no_hint_wrong": breakdown["no_hint_wrong"] or 0,
        },
        # 正答率の低い順 (同じなら解いた数の多い順)。グラフはこの順に上から並ぶ
        "by_subject": sorted(
            (
                {
                    "subject": r["subject"],
                    "total": r["total"],
                    "correct": r["correct"],
                    "accuracy": accuracy(r["correct"], r["total"]),
                    "avg_time_sec": r["avg_time_sec"],
                }
                for r in subject_rows
            ),
            key=lambda s: (s["accuracy"], -s["total"]),
        ),
        "daily_trend": [
            {
                "date": r["date"],
                "total": r["total"],
                "correct": r["correct"],
                "accuracy": accuracy(r["correct"], r["total"]),
            }
            for r in daily_rows
        ],
        "weak_questions": [
            {
                "question_id": r["question_id"],
                "subject": r["subject"],
                "edition": r["edition"],
                "question_text": (
                    r["question_text"][:80] + "…"
                    if r["question_text"] and len(r["question_text"]) > 80
                    else r["question_text"]
                ),
                "total": r["total"],
                "correct": r["correct"],
                "accuracy": r["accuracy"],
            }
            for r in weak_rows
        ],
        "recent_sessions": [
            {
                "id": r["id"],
                "mode": r["mode"],
                "started_at": r["started_at"],
                "ended_at": r["ended_at"],
                "answered_count": r["answered_count"] or 0,
                "scored_count": r["scored_count"] or 0,
                "correct_count": r["correct_count"] or 0,
                # ヒントなしの解答が無いセッションは、正答率を出さない (画面では「—」)
                "accuracy": (
                    accuracy(r["correct_count"] or 0, r["scored_count"])
                    if r["scored_count"] else None
                ),
            }
            for r in session_rows
        ],
        "by_curriculum": [
            {
                "curriculum": r["curriculum"],
                "label": "新カリキュラム" if r["curriculum"] == "new" else "旧カリキュラム",
                "total": r["total"],
                "correct": r["correct"],
                "accuracy": accuracy(r["correct"], r["total"]),
            }
            for r in curriculum_rows
        ],
    }
