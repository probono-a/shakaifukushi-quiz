/* セッションの詳細の画面 (#14)。/session.html?id=<セッション ID> で開く */
document.addEventListener('DOMContentLoaded', async () => {
  const id = new URLSearchParams(location.search).get('id');
  try {
    if (!id) throw new Error('セッションの ID がありません');
    renderSession(await API.get(`/api/sessions/${encodeURIComponent(id)}`));
    document.getElementById('sess-main').classList.remove('hidden');
  } catch (e) {
    console.error(e);
    const el = document.getElementById('sess-error');
    el.textContent = 'セッションを開けませんでした: ' + e.message;
    el.classList.remove('hidden');
  }
  document.getElementById('sess-loading').classList.add('hidden');
});

function renderSession(s) {
  const dt = s.started_at ? new Date(s.started_at).toLocaleString('ja-JP',
    { year:'numeric', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' }) : '—';
  document.getElementById('sess-meta').innerHTML = `
    <span>${dt}</span>
    <span class="badge bd-primary">${MODE_LABEL[s.mode] || escapeHtml(s.mode)}</span>
    <span>${s.answered_count} 問</span>
    ${accuracyBadge(s.accuracy)}`;

  // DB から消えた問題は、解き直せない
  const solvable = s.items.filter(i => i.question);
  setRetry('btn-wrong', '間違えた問題だけ解く', solvable.filter(i => !i.is_correct), s.timed);
  setRetry('btn-all', '同じ問題をもう一度解く', solvable, s.timed);

  document.getElementById('sess-items').innerHTML = s.items.length
    ? s.items.map(itemHtml).join('')
    : '<div class="empty">解いた問題はありません</div>';
}

function setRetry(elId, label, items, timed) {
  const el = document.getElementById(elId);
  const ids = [...new Set(items.map(i => i.question_id))];
  el.classList.toggle('hidden', !ids.length);
  el.textContent = `${label} (${ids.length} 問)`;
  el.href = `/quiz.html?ids=${ids.map(encodeURIComponent).join(',')}${timed ? '&timed=1' : ''}`;
}

// 閉じている間は、答えに触れるもの (選んだ選択肢・正答・解説) を出さない。解き直す前に目に入らないようにするため
function itemHtml(item) {
  const q = item.question;
  return `<details class="sess-item">
    <summary>
      <span class="sess-mark ${item.is_correct ? 'text-success' : 'text-danger'}">${item.is_correct ? '○' : '✗'}</span>
      <span class="badge bd-muted">${editionLabel(item.edition)}</span>
      <span class="badge bd-primary">${escapeHtml(item.subject || '')}</span>
      ${q?.question_type === '事例' ? '<span class="badge bd-warning">事例問題</span>' : ''}
      ${item.used_hint ? '<span class="badge bd-warning">💡 ヒントあり</span>' : ''}
      <span class="badge bd-muted" style="font-family:monospace">${escapeHtml(item.question_id)}</span>
      <span class="sess-head">${escapeHtml(q ? q.question_text || '' : '')}</span>
    </summary>
    <div class="sess-body">${q ? questionHtml(q, item) : 'この問題は、もう登録されていません。'}</div>
  </details>`;
}

function questionHtml(q, item) {
  const selected = item.selected_options;
  const options = q.options.map((text, i) => {
    const n = i + 1;
    const picked = !!selected?.includes(n);
    const cls = q.correct_options.includes(n) ? (picked ? 'correct' : 'reveal-correct') : picked ? 'wrong' : '';
    return `<div class="option disabled ${cls}">
      <div class="opt-num">${n}</div><div class="opt-text">${escapeHtml(text)}</div>
    </div>`;
  }).join('');
  return `
    ${q.case_text ? `<div class="case-box">${escapeHtml(q.case_text)}</div>` : ''}
    <div class="q-text">${escapeHtml(q.question_text || '')}</div>
    <div class="options">${options}</div>
    <p class="sess-note">選んだ選択肢: ${selected ? selected.join('・') || 'なし' : '記録なし'} ／ 正解: ${q.correct_options.join('・')}</p>
    ${q.explanation ? `<div class="fb-explanation">${renderMarkdown(q.explanation)}</div>` : ''}`;
}
