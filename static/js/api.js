/** レスポンスが失敗の場合、body の detail を含んだ Error を投げる */
async function throwIfNotOk(res, path) {
  if (res.ok) return;
  const detail = await res.json().then(d => d.detail).catch(() => null);
  throw new Error(detail || `API ${res.status}: ${path}`);
}

/** 共通 API クライアント */
const API = {
  async get(path) {
    const res = await fetch(path);
    await throwIfNotOk(res, path);
    return res.json();
  },
  async post(path, body) {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    await throwIfNotOk(res, path);
    return res.json();
  },
  async put(path, body) {
    const res = await fetch(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    await throwIfNotOk(res, path);
    return res.json();
  },
  async patch(path, body = {}) {
    const res = await fetch(path, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    await throwIfNotOk(res, path);
    return res.json();
  },
};

/** 正答率に応じた CSS クラスを返す */
function accuracyClass(pct) {
  if (pct >= 80) return 'text-success';
  if (pct >= 60) return 'text-primary';
  if (pct >= 40) return 'text-warning';
  return 'text-danger';
}

/** 正答率に応じた棒グラフの色を返す */
function accuracyColor(pct) {
  if (pct >= 80) return '#34d399';
  if (pct >= 60) return '#818cf8';
  if (pct >= 40) return '#fbbf24';
  return '#f87171';
}

/** セッションモードの日本語ラベル */
const MODE_LABEL = {
  subject:    '科目指定',
  wrong_only: '間違えた問題',
  random:     'ランダム',
  rare:       '未出題・少ない順',
  ids:        '問題指定',
  weak:       '苦手問題',
  edition:    '模擬受験',
  needs_check: '要確認',
  unreviewed: '未確認',
};

// 回の表示。100 より大きい回は、自分で作った想定問題 (#39、境目は db.py の MOCK_EDITION_BASE と同じ)
function editionLabel(edition) {
  return edition > 100 ? `第 ${edition - 100} 回想定` : `第 ${edition} 回`;
}

/** 正答率のバッジ。ヒントなしの解答が無いセッションは null で「—」(#26) */
function accuracyBadge(pct) {
  if (pct === null) return '<span class="text-muted">—</span>';
  return `<span class="badge ${pct >= 60 ? 'bd-success' : pct >= 40 ? 'bd-warning' : 'bd-danger'}">${pct}%</span>`;
}
