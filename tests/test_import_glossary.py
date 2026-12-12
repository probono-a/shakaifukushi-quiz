import importlib.util
import os
import sqlite3

import pytest

from db import PROJECT_ROOT, open_initialized_db

_spec = importlib.util.spec_from_file_location(
    "import_glossary", os.path.join(PROJECT_ROOT, "converter", "import_glossary.py"))
ig = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ig)

GLOSSARY = """# 用語集

説明の文。

| 列 | 値 |
| --- | --- |
| 別の表 | 読まない |

**用語集**

| 用語 | 読み | 意味 | 出典 |
| --- | --- | --- | --- |
| 愛着 | あいちゃく | アタッチメントのこと。 | |
| 愛着行動 | あいちゃくこうどう | 接近行動など。 | 本 |
| 橋 | きょう | 脳幹の一部。 | |
"""


@pytest.fixture
def conn():
    c = open_initialized_db()
    c.row_factory = sqlite3.Row
    yield c
    c.close()


def saved(conn):
    return [tuple(r) for r in conn.execute("SELECT term, reading, meaning FROM glossary ORDER BY term")]


def test_reads_only_the_glossary_table(conn):
    count, skipped = ig.import_glossary(conn, GLOSSARY)
    assert count == 2
    assert saved(conn) == [
        ("愛着", "あいちゃく", "アタッチメントのこと。"),
        ("愛着行動", "あいちゃくこうどう", "接近行動など。"),
    ]


def test_skips_one_character_terms(conn):
    _, skipped = ig.import_glossary(conn, GLOSSARY)
    assert skipped == ["橋"]


def test_reimport_replaces_everything(conn):
    ig.import_glossary(conn, GLOSSARY)
    count, _ = ig.import_glossary(conn, "| 用語 | 読み | 意味 |\n| --- | --- | --- |\n| 葛藤 | かっとう | 迷うこと。 |\n")
    assert count == 1
    assert saved(conn) == [("葛藤", "かっとう", "迷うこと。")]
