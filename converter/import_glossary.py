"""用語集 (Markdown の表) を DB の glossary テーブルに入れる (#26)。

使い方:
    .venv\\Scripts\\python.exe converter/import_glossary.py <用語集の Markdown のパス>

- 用語集の正本はリポジトリの外にあるので、パスは引数で受け取る
- Markdown の中の表のうち、1 列目の見出しが「用語」の表を読む (列は 用語・読み・意味。4 列目以降は使わない)
- 1 文字の用語は入れない (問題文の関係ない言葉に下線が出るだけになるため)
- 入れるたびに、glossary の中身をまるごと入れ替える (1 つのトランザクションで)
"""

import os
import sqlite3
import sys

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, PROJECT_ROOT)

from db import open_initialized_db  # noqa: E402

MIN_TERM_LENGTH = 2


def _cells(line: str) -> list[str]:
    """「| a | b |」の行を、セルの文字列の一覧にする"""
    return [c.strip() for c in line.strip().strip("|").split("|")]


def parse_glossary(text: str) -> tuple[list[tuple[str, str, str]], list[str]]:
    """Markdown から (用語, 読み, 意味) の一覧と、飛ばした用語の一覧を返す"""
    entries: list[tuple[str, str, str]] = []
    skipped: list[str] = []
    in_table = False
    for line in text.splitlines():
        if not line.lstrip().startswith("|"):
            in_table = False
            continue
        cells = _cells(line)
        if not in_table:
            in_table = cells[0] == "用語"  # 見出しの行。用語集の表だけを読む
            continue
        if all(set(c) <= set("-: ") for c in cells):
            continue  # 見出しの下の区切りの行
        if len(cells) < 3 or not cells[0]:
            continue
        term, reading, meaning = cells[0], cells[1], cells[2]
        if len(term) < MIN_TERM_LENGTH:
            skipped.append(term)
            continue
        entries.append((term, reading, meaning))
    return entries, skipped


def import_glossary(conn: sqlite3.Connection, text: str) -> tuple[int, list[str]]:
    """glossary の中身を、text の用語集でまるごと入れ替える。入れた数と飛ばした用語を返す"""
    entries, skipped = parse_glossary(text)
    conn.execute("BEGIN")
    try:
        conn.execute("DELETE FROM glossary")
        # 同じ用語が 2 行あれば、あとの行を使う
        conn.executemany(
            "INSERT OR REPLACE INTO glossary (term, reading, meaning) VALUES (?, ?, ?)", entries)
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    count = conn.execute("SELECT COUNT(*) FROM glossary").fetchone()[0]
    return count, skipped


def main() -> int:
    if len(sys.argv) != 2:
        print("使い方: python converter/import_glossary.py <用語集の Markdown のパス>")
        return 2
    with open(sys.argv[1], encoding="utf-8") as f:
        text = f.read()
    conn = open_initialized_db()
    try:
        count, skipped = import_glossary(conn, text)
    finally:
        conn.close()
    print(f"用語集を入れました: {count} 語")
    if skipped:
        print(f"{MIN_TERM_LENGTH} 文字より短いので入れなかった用語: {'・'.join(skipped)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
