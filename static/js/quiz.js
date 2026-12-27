/* 参考リンクを Notion ブックマーク風カードで表示 */
function renderBookmarkLinks(links, container) {
  const valid = (links || []).filter(l => l && l.trim());
  if (!valid.length) { container.style.display = 'none'; return; }
  container.style.display = '';

  // スケルトンを即表示
  container.innerHTML = valid.map((_, i) =>
    `<div class="ref-bookmark-skeleton" id="bm-skel-${i}">
      <div class="skel-line skel-icon"></div>
      <div class="skel-line skel-text"></div>
    </div>`
  ).join('');

  valid.forEach((url, i) => {
    const skelId = `bm-skel-${i}`;
    fetch(`/api/link-preview?url=${encodeURIComponent(url)}`)
      .then(r => r.ok ? r.json() : null)
      .then(meta => {
        const skel = document.getElementById(skelId);
        if (!skel) return;
        const title = meta && meta.title ? escapeHtml(meta.title) : escapeHtml(url);
        const desc  = meta && meta.description ? `<div class="ref-bookmark-desc">${escapeHtml(meta.description)}</div>` : '';
        const favicon = meta ? escapeHtml(meta.favicon) : `https://www.google.com/s2/favicons?domain=${encodeURIComponent(url)}&sz=32`;
        const domain  = meta ? escapeHtml(meta.domain) : escapeHtml(new URL(url).hostname);
        const thumb   = (meta && meta.image)
          ? `<div class="ref-bookmark-thumb"><img src="${escapeHtml(meta.image)}" alt="" loading="lazy"></div>`
          : '';
        skel.outerHTML = `
          <a href="${escapeHtml(url)}" target="_blank" rel="noopener" class="ref-bookmark">
            <div class="ref-bookmark-body">
              <div class="ref-bookmark-title">${title}</div>
              ${desc}
              <div class="ref-bookmark-footer">
                <img class="ref-bookmark-favicon" src="${favicon}" alt="">
                <span class="ref-bookmark-domain">${domain}</span>
              </div>
            </div>
            ${thumb}
          </a>`;
      })
      .catch(() => {
        const skel = document.getElementById(skelId);
        if (skel) skel.outerHTML =
          `<a href="${escapeHtml(url)}" target="_blank" rel="noopener" class="ref-bookmark">
            <div class="ref-bookmark-body">
              <div class="ref-bookmark-title">${escapeHtml(url)}</div>
              <div class="ref-bookmark-footer">
                <span class="ref-bookmark-domain">${escapeHtml(url)}</span>
              </div>
            </div>
          </a>`;
      });
  });
}

/* クイズ画面のステート */
const state = {
  sessionId: null,
  questions: [],
  idx: 0,                // いま解いている問題の番号
  view: 0,               // 表示している問題の番号。前の問題に戻っている間は idx より小さい (#27)
  answers: [],           // [{questionId, isCorrect, selected}]。answers[i] は questions[i] の解答
  selected: [],          // 現在の問題で選んだ選択肢番号
  answered: false,
  mode: null,
  config: {},
  questionStartTime: null,  // 問題表示時刻（ms）
  awayFrom: null,        // 解く前に前の問題へ戻った時刻 (ms)。戻っていた時間は解く時間に入れない
  hintUsed: false,       // いま解いている問題で、解く前にヒントを使ったか (#26)
  hintOn: false,         // 表示している問題で、用語の下線を出しているか
  hintTerms: {},         // 問題 ID → その問題に出てくる用語の一覧 (API から 1 回だけ取る)
};

document.addEventListener('DOMContentLoaded', async () => {
  // ミュートボタン初期化
  const muteBtn = document.getElementById('btn-mute');
  if (muteBtn) {
    muteBtn.textContent = SoundManager.isMuted() ? '🔇' : '🔊';
    muteBtn.addEventListener('click', () => {
      muteBtn.textContent = SoundManager.toggleMute() ? '🔇' : '🔊';
    });
  }

  // URL パラメータからセットアップ自動起動を確認
  const params = new URLSearchParams(location.search);
  const mode    = params.get('mode');
  const subjects = params.get('subjects');
  const count    = params.get('count');

  const ids = params.get('ids');
  const timed = params.has('timed');  // URL から始めるときは、timed があるときだけ計る (値は見ない)

  if (ids) {
    // ダッシュボードから特定問題を指定
    state.mode = 'ids';
    state.config = { ids: ids.split(','), timed };
    await startSession();
  } else if (mode) {
    // おすすめカード・苦手問題ボタンからの遷移
    state.mode = mode;
    state.config = {
      subjects: subjects ? subjects.split(',') : [],
      count: count ? Number(count) : 20,
      timed,
    };
    await startSession();
  } else {
    await initSetup();
    showScreen('setup');
  }
});

// 回の表示。100 より大きい回は、自分で作った想定問題 (#39、境目は db.py の MOCK_EDITION_BASE と同じ)
function editionLabel(edition) {
  return edition > 100 ? `第 ${edition - 100} 回想定` : `第 ${edition} 回`;
}

/* ── Setup screen ── */
// URL から始めると、設定の画面に戻るときに初めて準備する。2 回目からは何もしない (#20)
let setupReady = false;
async function initSetup() {
  if (setupReady) return;
  setupReady = true;
  const subjects = await API.get('/api/subjects');

  // モードカードのクリック
  document.querySelectorAll('.mode-card').forEach(card => {
    card.addEventListener('click', () => {
      document.querySelectorAll('.mode-card').forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
      state.mode = card.dataset.mode;
      // 時間を計るのは、初めは模擬受験だけ。手で切り替えたあとでも、モードを変えたら初期値に戻す
      document.getElementById('opt-timed').checked = state.mode === 'edition';
      updateSetupOptions();
    });
  });

  // 科目チェックリストを生成
  const grid = document.getElementById('subject-grid');
  grid.innerHTML = subjects.map(s => `
    <div class="check-item">
      <input type="checkbox" id="s_${s}" value="${s}">
      <label for="s_${s}">${s}</label>
    </div>`).join('');

  // 全選択ボタン
  document.getElementById('btn-all-subjects').addEventListener('click', () => {
    grid.querySelectorAll('input').forEach(i => i.checked = true);
  });
  document.getElementById('btn-clear-subjects').addEventListener('click', () => {
    grid.querySelectorAll('input').forEach(i => i.checked = false);
  });

  // エディション選択肢
  const editions = await API.get('/api/editions').catch(() => null);
  if (editions && editions.length) {
    const sel = document.getElementById('edition-select');
    editions.forEach(e => sel.add(new Option(editionLabel(e), e)));
  }

  // スタートボタン
  document.getElementById('btn-start').addEventListener('click', startSession);

  // デフォルト選択
  document.querySelector('.mode-card[data-mode="random"]').click();
}

function updateSetupOptions() {
  const mode = state.mode;
  document.getElementById('opt-subjects').classList.toggle('hidden', !['subject','random','rare'].includes(mode));
  document.getElementById('opt-count').classList.toggle('hidden', !['random','rare'].includes(mode));
  document.getElementById('opt-edition').classList.toggle('hidden', mode !== 'edition');
  document.getElementById('info-wrong').classList.toggle('hidden', mode !== 'wrong_only');
  document.getElementById('info-rare').classList.toggle('hidden', mode !== 'rare');
  document.getElementById('info-needs-check').classList.toggle('hidden', mode !== 'needs_check');
  document.getElementById('info-unreviewed').classList.toggle('hidden', mode !== 'unreviewed');
}

/* ── セッション開始 ── */
async function startSession() {
  let config = state.config;

  // セットアップ画面からのスタート
  if (!Object.keys(config).length) {
    const mode = state.mode;
    if (!mode) { alert('モードを選択してください'); return; }

    if (mode === 'subject' || mode === 'random' || mode === 'rare') {
      const checked = [...document.querySelectorAll('#subject-grid input:checked')].map(i => i.value);
      if (mode === 'subject' && !checked.length) { alert('科目を 1 つ以上選択してください'); return; }
      config.subjects = checked;
    }
    if (mode === 'random' || mode === 'rare') {
      config.count = Number(document.getElementById('count-input').value) || 20;
    }
    if (mode === 'edition') {
      config.edition = Number(document.getElementById('edition-select').value);
    }
    config.timed = document.getElementById('opt-timed').checked;
    state.config = config;
  }

  // 問題を取得
  const params = new URLSearchParams({ mode: state.mode });
  if (config.ids?.length)      config.ids.forEach(id => params.append('ids', id));
  if (config.subjects?.length) config.subjects.forEach(s => params.append('subjects', s));
  if (config.count)   params.set('count', config.count);
  if (config.edition) params.set('edition', config.edition);
  if (document.getElementById('filter-case-only')?.checked)     params.set('question_type', '事例');
  if (document.getElementById('filter-multiple-only')?.checked) params.set('multiple_only', 'true');

  showScreen('loading');
  try {
    const questions = await API.get('/api/questions?' + params.toString());
    if (!questions.length) {
      alert('対象の問題が見つかりませんでした。条件を変えてお試しください。');
      await backToSetup();
      return;
    }
    state.questions = questions;
    state.idx = 0;
    state.answers = [];

    // セッション作成
    const sess = await API.post('/api/sessions', { mode: state.mode, config });
    state.sessionId = sess.id;

    showScreen('quiz');
    renderQuestion();
  } catch (e) {
    console.error(e);
    alert('エラーが発生しました: ' + e.message);
    await backToSetup();
  }
}

/* 0 問・エラーのあと、設定の画面に戻す */
async function backToSetup() {
  // 前の設定を空にし、次に始めるときは設定の画面から読み直す (#12)
  state.config = {};
  // URL から始めたときは、設定の画面をまだ準備していない (#20)
  try {
    await initSetup();
  } catch (e) {
    console.error(e);  // 準備に失敗しても、設定の画面は出す
  }
  showScreen('setup');
}

/* ── 問題レンダリング ── */

// 問題文を、本体と注釈に分ける。
// 注釈は、行の頭が「(注」(半角・全角の括弧) の最初の行から終わりまで。無ければ note は空。
function splitNote(text) {
  const m = /^[ \t　]*[(（][ \t　]*注/m.exec(text || '');
  if (!m) return { body: text || '', note: '' };
  return {
    body: text.slice(0, m.index).replace(/\s+$/, ''),
    note: text.slice(m.index).trim(),
  };
}

// state.idx の問題を解き始める
function renderQuestion() {
  SoundManager.play('start');
  state.questionStartTime = Date.now();
  state.awayFrom = null;
  state.selected = [];
  state.answered = false;
  state.hintUsed = false;
  state.view = state.idx;
  renderView();
}

// state.view の問題を描く。解いた問題は解いたあとの画面 (見るだけ)、まだなら解く前の画面で描く。
// 効果音・時間・履歴には触れない (前の問題に戻る・帰ってくるときにも呼ぶため)。
// byNav は、前・次のボタンで移ってきたとき true。回答の確定した問題なら「見返し中」と出す
// (解いた直後の画面・解く前の問題には出さない)
function renderView(byNav = false) {
  window.scrollTo({ top: 0, behavior: 'smooth' });
  const q = state.questions[state.view];
  const total = state.questions.length;

  // プログレス (バーは解いている問題の位置のまま)
  const pct = (state.idx / total) * 100;
  document.getElementById('progress-fill').style.width = pct + '%';
  const reviewing = byNav && !!state.answers[state.view];
  document.getElementById('progress-text').textContent =
    `${state.view + 1} / ${total}` + (reviewing ? ' (見返し中)' : '');

  // メタ情報
  document.getElementById('q-meta').innerHTML = [
    '<span id="q-review-badge"></span>',
    '<span id="q-check-badge"></span>',
    `<span class="badge bd-muted">${editionLabel(q.edition)}</span>`,
    `<span class="badge bd-primary">${q.subject_display || q.subject}</span>`,
    q.curriculum === 'new' ? '<span class="badge bd-teal">新カリキュラム</span>' : '<span class="badge bd-muted">旧カリキュラム</span>',
    q.question_type === '事例' ? '<span class="badge bd-warning">事例問題</span>' : '',
    q.is_multiple ? '<span class="badge bd-primary">2 つ選択</span>' : '',
    `<span class="badge bd-muted" style="font-family:monospace">${q.id}</span>`,
  ].filter(Boolean).join('');

  // 事例文
  const caseEl = document.getElementById('case-text');
  caseEl.classList.toggle('hidden', !q.case_text);

  // 問題文 (終わりの注釈は分けて、小さく出す)
  const { note } = splitNote(q.question_text);
  const noteEl = document.getElementById('q-note');
  noteEl.textContent = note;
  noteEl.classList.toggle('hidden', !note);
  document.getElementById('q-hint').textContent =
    q.is_multiple ? '2 つ選んでください（選んだ瞬間に判定）' : '1 つ選んでください';

  // 選択肢 (文は renderTermTexts() で入れる)
  const optWrap = document.getElementById('options');
  optWrap.innerHTML = q.options.map((_, i) => `
    <div class="option" data-idx="${i + 1}" onclick="selectOption(this, ${i + 1})">
      <div class="opt-num">${i + 1}</div>
      <div class="opt-text"></div>
    </div>`).join('');

  // ヒント (用語の下線) は、問題を移るたびに消す
  state.hintOn = false;
  renderTermTexts(q);
  document.getElementById('hint-msg').classList.add('hidden');

  renderReviewBadge(q);
  renderCheckBadge(q);

  const ans = state.answers[state.view];
  if (ans) {
    renderFeedback(q, ans.selected, ans.isCorrect);
  } else {
    // 解く前。前の問題から帰ってきたときは、選びかけの選択肢 (2 つ選ぶ問題) を戻す
    document.getElementById('feedback').classList.add('hidden');
    state.selected.forEach(n =>
      optWrap.querySelector(`.option[data-idx="${n}"]`)?.classList.add('selected'));
  }
  updateNavButtons();
}

/* ── 前の問題・次の問題のボタン ── */
function updateNavButtons() {
  document.getElementById('btn-prev').classList.toggle('hidden', state.view === 0);
  const next = document.getElementById('btn-next');
  next.classList.toggle('hidden', !state.answers[state.view]);
  next.textContent = state.view < state.idx || state.idx + 1 < state.questions.length
    ? '次の問題 →' : '結果を見る';
}

/* ── ヒント (用語集の下線とポップアップ、#26) ── */

// 文をエスケープし、用語に下線の <span> を付けた HTML を返す。
// terms は長い順に並んでいる。前から 1 文字ずつ見て、長い用語から先に取るので、
// 「愛着行動」の中の「愛着」には別の下線が付かない
function markTerms(text, terms) {
  let html = '';
  let i = 0;
  while (i < text.length) {
    const t = terms.find(t => text.startsWith(t.term, i));
    if (t) {
      html += `<span class="term" data-term="${escapeHtml(t.term)}">${escapeHtml(t.term)}</span>`;
      i += t.term.length;
    } else {
      html += escapeHtml(text[i]);
      i++;
    }
  }
  return html;
}

// 問題文・事例・選択肢の文を入れる。下線を出しているときだけ、用語に下線を付ける。
// 選択肢の正誤の色などを消さないよう、文の要素の中身だけを入れ替える
function renderTermTexts(q) {
  const terms = state.hintOn ? (state.hintTerms[q.id] || []) : [];
  const put = (el, text) => {
    if (terms.length) el.innerHTML = markTerms(text, terms);
    else el.textContent = text;
  };
  put(document.getElementById('q-text'), splitNote(q.question_text).body);
  if (q.case_text) put(document.getElementById('case-text'), q.case_text);
  document.querySelectorAll('#options .opt-text').forEach((el, i) => put(el, q.options[i]));
  document.getElementById('btn-hint').classList.toggle('active', state.hintOn);
  document.getElementById('term-pop').classList.add('hidden');  // 下線を描き直すと mouseout が来ないため
}

async function toggleHint() {
  const q = state.questions[state.view];
  const msg = document.getElementById('hint-msg');
  if (!state.hintOn && !state.hintTerms[q.id]) {
    try {
      state.hintTerms[q.id] = await API.get(`/api/questions/${encodeURIComponent(q.id)}/glossary`);
    } catch (e) {
      console.error(e);
      alert('用語集を読めませんでした: ' + e.message);
      return;
    }
    if (state.questions[state.view] !== q) return;  // 待っている間に問題を移った
  }
  state.hintOn = !state.hintOn;
  const empty = state.hintOn && !state.hintTerms[q.id].length;
  // 解く前に下線を出したら「ヒントあり」。用語が無く、何も見ていないときは数えない。
  // 解いたあと・戻った問題では記録を変えない
  if (state.hintOn && !empty && state.view === state.idx && !state.answered) state.hintUsed = true;
  msg.textContent = empty ? 'この問題に用語集の用語はありません' : '';
  msg.classList.toggle('hidden', !empty);
  renderTermTexts(q);
}

// 下線の用語にマウスを乗せると、読みと意味を出す。ポップアップは 1 つを使い回す
function showTermPopup(span) {
  const q = state.questions[state.view];
  const t = (state.hintTerms[q.id] || []).find(t => t.term === span.dataset.term);
  if (!t) return;
  const pop = document.getElementById('term-pop');
  pop.innerHTML = `<div class="term-pop-head">${escapeHtml(t.term)}`
    + (t.reading ? ` <span class="term-pop-reading">${escapeHtml(t.reading)}</span>` : '')
    + `</div><div>${escapeHtml(t.meaning || '')}</div>`;
  pop.classList.remove('hidden');
  const r = span.getBoundingClientRect();
  const w = pop.offsetWidth;
  const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
  // 下に出す。はみ出すときは上に出す
  const below = r.bottom + 6;
  const top = below + pop.offsetHeight > window.innerHeight - 8 ? r.top - pop.offsetHeight - 6 : below;
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
}

document.addEventListener('mouseover', e => {
  const span = e.target.closest?.('.term');
  if (span) showTermPopup(span);
});
document.addEventListener('mouseout', e => {
  if (e.target.closest?.('.term')) document.getElementById('term-pop')?.classList.add('hidden');
});

/* ── 選択肢クリック ── */
function selectOption(el, num) {
  if (state.answered || state.view !== state.idx) return;  // 戻った問題は見るだけ
  const q = state.questions[state.idx];

  if (q.is_multiple) {
    // 2 択モード
    if (state.selected.includes(num)) {
      state.selected = state.selected.filter(n => n !== num);
      el.classList.remove('selected');
    } else if (state.selected.length < 2) {
      state.selected.push(num);
      el.classList.add('selected');
    }
    if (state.selected.length === 2) judgeAnswer();
  } else {
    // 1 択モード
    document.querySelectorAll('.option').forEach(o => o.classList.remove('selected'));
    el.classList.add('selected');
    state.selected = [num];
    judgeAnswer();
  }
}

/* ── 判定 ── */
function judgeAnswer() {
  state.answered = true;
  const q = state.questions[state.idx];
  const correct = q.correct_options.map(Number).sort().join(',');
  const selected = [...state.selected].sort().join(',');
  const isCorrect = correct === selected;

  // 効果音
  SoundManager.play(isCorrect ? 'correct' : 'wrong');

  // 履歴を記録。計らないセッションでは time_sec を null にし、ダッシュボードの平均から外す
  const time_sec = state.config.timed && state.questionStartTime
    ? Math.round((Date.now() - state.questionStartTime) / 100) / 10  // 0.1秒単位
    : null;
  API.post('/api/history', {
    session_id: state.sessionId,
    question_id: q.id,
    is_correct: isCorrect,
    subject: q.subject,
    curriculum: q.curriculum,
    edition: q.edition,
    time_sec,
    selected_options: state.selected,
    used_hint: state.hintUsed,
  }).catch(console.error);

  state.answers.push({ questionId: q.id, isCorrect, selected: [...state.selected], usedHint: state.hintUsed });

  renderFeedback(q, state.selected, isCorrect);
  updateNavButtons();
}

/* 解いたあとの画面 (選択肢の正誤の色・解説など) を描く。記録はしない */
function renderFeedback(q, selected, isCorrect) {
  // 選択肢に正誤クラスを付与
  document.querySelectorAll('.option').forEach(o => {
    const idx = Number(o.dataset.idx);
    o.classList.add('disabled');
    if (q.correct_options.map(Number).includes(idx)) {
      o.classList.add(selected.includes(idx) ? 'correct' : 'reveal-correct');
    } else if (selected.includes(idx) && !isCorrect) {
      o.classList.add('wrong');
    }
  });

  // フィードバック
  const fb = document.getElementById('feedback');
  fb.className = 'feedback-box ' + (isCorrect ? 'correct-fb' : 'wrong-fb');
  fb.classList.remove('hidden');
  const title = document.getElementById('fb-title');
  title.textContent = isCorrect ? '✓ 正解！' : '✗ 不正解';
  document.getElementById('fb-answer').textContent =
    `正解: ${q.correct_options.join('・')}`;

  // キーワード (Google リンク)
  const validKws = (q.keywords || []).filter(k => k && k.trim());
  document.getElementById('fb-keywords').innerHTML = validKws
    .map(k => `<a href="https://www.google.com/search?q=${encodeURIComponent(k)}" target="_blank" rel="noopener" class="kw-link">${escapeHtml(k)}</a>`)
    .join('');

  // 解説
  const explEl = document.getElementById('fb-explanation');
  if (q.explanation) {
    explEl.innerHTML = renderMarkdown(q.explanation);
    explEl.style.display = '';
  } else {
    explEl.style.display = 'none';
  }

  // 参考リンク
  renderBookmarkLinks(q.reference_links, document.getElementById('fb-links'));

  renderCheckNote(q);
  renderFeedbackActions(q);
}

/* ── 確認状態 (未確認バッジ・確認済みにするボタン) ── */
function renderReviewBadge(q) {
  const el = document.getElementById('q-review-badge');
  if (el) el.innerHTML = q.is_reviewed ? '' : '<span class="badge bd-warning">未確認</span>';
}

/* ── 要確認 (バッジは解く前から、理由は解いたあとだけ出す) ── */
function renderCheckBadge(q) {
  const el = document.getElementById('q-check-badge');
  if (el) el.innerHTML = q.needs_check ? '<span class="badge bd-warning">⚠️ 要確認</span>' : '';
}

/* 理由には答えに触れる内容が入りうるので、解いたあとにだけ出す。
   HTML として解釈させないよう textContent で入れる */
function renderCheckNote(q) {
  const el = document.getElementById('fb-check-note');
  el.classList.toggle('hidden', !q.needs_check);
  el.textContent = q.needs_check ? (q.check_note ? `⚠️ 要確認: ${q.check_note}` : '⚠️ 要確認') : '';
}

async function toggleCheck(q, btn) {
  const body = { needs_check: !q.needs_check };
  if (body.needs_check) {
    // prompt() は 1 行なので、複数行の理由を初期値にすると改行が落ちる。前の理由は初期値に入れない
    const msg = q.check_note
      ? `要確認の理由を入力してください。\n空のまま OK なら、前の理由を使います:\n${q.check_note}`
      : '要確認の理由を入力してください (空のままでも付けられます)';
    const input = prompt(msg, '');
    if (input === null) return;  // キャンセル
    if (input.trim() || !q.check_note) body.check_note = input;  // 空なら省略して前の理由を保つ
  }
  btn.disabled = true;
  try {
    const res = await API.patch(`/api/questions/${encodeURIComponent(q.id)}/check`, body);
    updateQuestionReviewStatus(q.id, q.is_reviewed, { needs_check: res.needs_check, check_note: res.check_note });
  } catch (e) {
    console.error(e);
    btn.disabled = false;
    alert('要確認の印を変えられませんでした: ' + e.message);
  }
}

/* 解説欄の「編集」「確認済みにする」「要確認」ボタン。
   編集は editor.html を別タブで開く（クイズの進行状態を保つため画面遷移しない） */
function renderFeedbackActions(q) {
  const wrap = document.getElementById('fb-actions');
  wrap.innerHTML =
    (q.is_reviewed ? '' : '<button class="btn btn-primary btn-sm" id="btn-review-q">✓ 確認済みにする</button>') +
    `<button class="btn btn-secondary btn-sm" id="btn-check-q">${q.needs_check ? '要確認を外す' : '⚠️ 要確認にする'}</button>` +
    '<button class="btn btn-secondary btn-sm" id="btn-edit-q">✏️ 編集</button>';
  const checkBtn = document.getElementById('btn-check-q');
  checkBtn.addEventListener('click', () => toggleCheck(q, checkBtn));
  document.getElementById('btn-edit-q').addEventListener('click', () =>
    window.open(`/editor.html?id=${encodeURIComponent(q.id)}`, '_blank'));
  const reviewBtn = document.getElementById('btn-review-q');
  if (reviewBtn) reviewBtn.addEventListener('click', async () => {
    reviewBtn.disabled = true;
    try {
      await API.patch(`/api/questions/${encodeURIComponent(q.id)}/review`, { is_reviewed: true });
      updateQuestionReviewStatus(q.id, true);
    } catch (e) {
      console.error(e);
      reviewBtn.disabled = false;
      alert('確認済みにできませんでした: ' + e.message);
    }
  });
}

/* 手元の問題データの確認状態 (と、渡されれば要確認の印・理由) を書き換え、
   表示中の問題ならバッジ・理由・ボタンだけ描き直す。
   renderQuestion() は呼ばない（解答の状態が戻り、解答履歴が二重に記録されるため）。
   エディタ (別タブ) が保存後に window.opener 経由でも呼ぶ。
   古いタブでも動くよう、関数名は変えずに引数を足している */
function updateQuestionReviewStatus(id, isReviewed, check) {
  const target = state.questions.find(x => x.id === id);
  if (!target) return;
  target.is_reviewed = isReviewed ? 1 : 0;
  if (check) {
    target.needs_check = check.needs_check ? 1 : 0;
    target.check_note = check.check_note ?? null;
  }
  if (state.questions[state.view] !== target) return;  // 前の問題に戻っている間は、その問題 (#27)
  renderReviewBadge(target);
  renderCheckBadge(target);
  if (state.answers[state.view]) {
    renderCheckNote(target);
    renderFeedbackActions(target);
  }
}

/* ── 次へ ── */
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('btn-prev')?.addEventListener('click', () => {
    if (state.view === 0) return;
    // 解く前に戻るときは、計るのを止める
    if (state.view === state.idx && !state.answered) state.awayFrom = Date.now();
    state.view--;
    renderView(true);
  });
  document.getElementById('btn-next')?.addEventListener('click', async () => {
    if (state.view < state.idx) {
      // 見返し中は 1 問ずつ進む。解く前の問題に帰ってきたら、続きから計る
      state.view++;
      if (state.view === state.idx && state.awayFrom !== null) {
        if (state.questionStartTime) state.questionStartTime += Date.now() - state.awayFrom;
        state.awayFrom = null;
      }
      renderView(true);
      return;
    }
    state.idx++;
    if (state.idx < state.questions.length) {
      renderQuestion();
    } else {
      await finishSession();
    }
  });
});

/* ── セッション終了 ── */
async function finishSession() {
  if (state.sessionId) {
    await API.patch(`/api/sessions/${state.sessionId}`).catch(console.error);
  }
  const animateScore = renderResult();
  showScreen('result');
  SoundManager.play('results');
  animateScore(700);  // ドラムロールが盛り上がる頃にカウントアップ開始
}

/* ── 結果画面 ── */
// 正解率は、ヒントありの解答を外して出す (#26)
function renderResult() {
  const scored  = state.answers.filter(a => !a.usedHint);
  const hinted  = state.answers.length - scored.length;
  const hintedCorrect = state.answers.filter(a => a.usedHint && a.isCorrect).length;
  const total   = scored.length;
  const correct = scored.filter(a => a.isCorrect).length;
  const pct     = total ? Math.round(correct * 100 / total) : 0;

  // スコアは 0 から始める
  const scoreEl = document.getElementById('res-score');
  scoreEl.textContent = '0%';
  scoreEl.className = 'result-num';
  document.getElementById('res-label').textContent = `${correct} / ${total} 問正解`
    + (hinted ? ` (ヒントを使った ${hinted} 問は除く: ${hintedCorrect} / ${hinted} 問正解)` : '');

  // 科目別集計（テーブルは非表示で準備）
  const bySubj = {};
  state.answers.forEach((a, i) => {
    if (a.usedHint) return;
    const q = state.questions[i];
    const subj = q.subject_display || q.subject;
    if (!bySubj[subj]) bySubj[subj] = { total: 0, correct: 0 };
    bySubj[subj].total++;
    if (a.isCorrect) bySubj[subj].correct++;
  });
  const rows = Object.entries(bySubj).map(([s, v]) => {
    const p = Math.round(v.correct * 100 / v.total);
    return `<tr>
      <td>${s}</td>
      <td>${v.correct}/${v.total}</td>
      <td><div class="acc-bar">
        <div class="acc-track"><div class="acc-fill" style="width:${p}%;background:${accuracyColor(p)}"></div></div>
        <span class="acc-val ${accuracyClass(p)}">${p}%</span>
      </div></td>
    </tr>`;
  }).join('');
  document.getElementById('res-subject-tbody').innerHTML = rows ||
    '<tr><td colspan="3" class="text-muted">データなし</td></tr>';
  document.getElementById('res-subject-section').style.opacity = '0';

  // ボタン
  // 設定の画面を作り直すと、前の設定が残ったり処理が重なったりするので、ページごと開き直す
  document.getElementById('btn-retry').onclick = () => location.href = '/quiz.html';
  document.getElementById('btn-dashboard').onclick = () => location.href = '/';

  // カウントアップアニメーション（呼び出し側でタイミングを制御）
  return function animateScore(delay = 600) {
    setTimeout(() => {
      const duration = 1800;
      let startTime = null;
      function step(ts) {
        if (!startTime) startTime = ts;
        const t = Math.min((ts - startTime) / duration, 1);
        const eased = 1 - Math.pow(1 - t, 3);   // ease-out cubic
        scoreEl.textContent = `${Math.round(pct * eased)}%`;
        if (t < 1) {
          requestAnimationFrame(step);
        } else {
          scoreEl.textContent = `${pct}%`;
          scoreEl.className = 'result-num ' + accuracyClass(pct) + ' score-pop';
          setTimeout(() => {
            document.getElementById('res-subject-section').style.opacity = '1';
          }, 400);
        }
      }
      requestAnimationFrame(step);
    }, delay);
  };
}

/* ── 画面切り替え ── */
function showScreen(name) {
  ['setup','loading','quiz','result'].forEach(s => {
    document.getElementById(`screen-${s}`).classList.toggle('hidden', s !== name);
  });
}

