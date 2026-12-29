(function () {
  "use strict";

  const STORAGE_KEY = "xigai_2026_study_state_v3";
  const LETTERS = ["A", "B", "C", "D"];
  const TYPE_LABELS = { single: "单选题" };

  const QUESTIONS = window.OBJECTIVE_QUESTIONS || [];
  const ESSAYS = window.SUBJECTIVE_QUESTIONS || [];
  const NOTES = window.STUDY_NOTES || [];
  const ERRATA = window.PDF_ERRATA || [];

  // 本地持久化状态
  const defaultState = {
    answers: {},         // { [qid]: { selected: number[], isCorrect: boolean, wrongCount: number } }
    essayPointDone: {},  // { [eid]: { selected: number[], score: number, max: number } }
    essayWriteDone: {},  // { [eid]: { text: string, score: number, max: number } }
    masteredNotes: {}    // { [nid]: true }
  };

  let state = loadState();

  // 运行时 UI 状态
  let activeView = "quiz";
  let currentFilter = "all";
  let currentTopic = "all";
  let filteredList = [];
  let currentIdx = 0;
  let draftSelected = [];

  // 模拟考状态
  let isMockMode = false;
  let mockQuestions = [];
  let mockDrafts = {};
  let mockSubmitted = false;

  // 材料题状态
  let activeEssayId = ESSAYS.length ? ESSAYS[0].id : null;
  let essayMode = "write"; // "write" | "self"

  // 速背状态
  let isClozeMasked = false;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return cloneDefault();
      const parsed = JSON.parse(raw);
      return {
        answers: parsed.answers || {},
        essayPointDone: parsed.essayPointDone || {},
        essayWriteDone: parsed.essayWriteDone || {},
        masteredNotes: parsed.masteredNotes || {}
      };
    } catch (_) {
      return cloneDefault();
    }
  }

  function cloneDefault() {
    return JSON.parse(JSON.stringify(defaultState));
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      // 隐私模式静默忽略
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function sameSet(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    const sa = [...a].sort((x, y) => x - y);
    const sb = [...b].sort((x, y) => x - y);
    return sa.every((v, i) => v === sb[i]);
  }

  function formatLetters(indices) {
    if (!indices || !indices.length) return "未作答";
    return [...indices].sort((a, b) => a - b).map(i => LETTERS[i] || "?").join("");
  }

  // ==================== 顶层导航 ====================
  function switchView(view) {
    activeView = view;
    document.querySelectorAll(".panel").forEach(p => {
      p.classList.toggle("active", p.id === "panel-" + view);
    });
    document.querySelectorAll("[data-view]").forEach(btn => {
      btn.setAttribute("aria-selected", btn.dataset.view === view ? "true" : "false");
    });

    if (view === "report") renderReport();
    if (view === "notes") renderNotes();
    if (view === "essay") renderEssayWorkspace();
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    window.scrollTo(0, 0);
  }

  function updateTopbarStat() {
    const answered = Object.keys(state.answers).length;
    const correct = Object.values(state.answers).filter(a => a.isCorrect).length;
    const wrongCount = answered - correct;
    const statEl = document.getElementById("topbarStat");
    if (statEl) {
      statEl.innerHTML = `已答 <strong>${answered}</strong> / ${QUESTIONS.length} · 对 <strong>${correct}</strong>`;
    }
    const segWrong = document.getElementById("segWrongBtn");
    if (segWrong) {
      segWrong.textContent = `错题 (${wrongCount})`;
    }
    const segUnanswered = document.getElementById("segUnansweredBtn");
    if (segUnanswered) {
      segUnanswered.textContent = `未做 (${QUESTIONS.length - answered})`;
    }
  }

  // ==================== 客观题刷题模块 ====================
  function populateTopicFilter() {
    const select = document.getElementById("topicFilter");
    const topics = [...new Set(QUESTIONS.map(q => q.topic))];
    topics.forEach(t => {
      const opt = document.createElement("option");
      opt.value = t;
      const count = QUESTIONS.filter(q => q.topic === t).length;
      opt.textContent = `${t} (${count})`;
      select.appendChild(opt);
    });
  }

  function rebuildFilteredList(keepCurrentId) {
    if (isMockMode) {
      filteredList = mockQuestions;
      return;
    }
    const prevId = keepCurrentId && filteredList[currentIdx] ? filteredList[currentIdx].id : null;
    filteredList = QUESTIONS.filter(q => {
      if (currentFilter === "unanswered") {
        if (state.answers[q.id]) return false;
      }
      if (currentFilter === "wrong") {
        const rec = state.answers[q.id];
        if (!rec || rec.isCorrect) return false;
      }
      if (currentTopic !== "all" && q.topic !== currentTopic) return false;
      return true;
    });

    if (prevId) {
      const found = filteredList.findIndex(q => q.id === prevId);
      currentIdx = found >= 0 ? found : 0;
    } else {
      currentIdx = 0;
    }
  }

  function getCurrentRecord(q) {
    if (isMockMode) {
      if (!mockSubmitted) return null;
      const sel = mockDrafts[q.id] || [];
      return { selected: sel, isCorrect: sameSet(sel, q.answer) };
    }
    return state.answers[q.id] || null;
  }

  function renderQuiz() {
    updateTopbarStat();
    const card = document.getElementById("quizCard");
    const grid = document.getElementById("qGrid");
    const railRatio = document.getElementById("railRatio");

    if (!filteredList.length) {
      document.getElementById("quizProgressFill").style.width = "0%";
      document.getElementById("qMetaLine").textContent = "当前筛选下暂无题目";
      document.getElementById("qStem").textContent =
        currentFilter === "wrong"
          ? "目前没有错题记录，可以切回全部单选继续刷题，或开启 25 题单选模拟考。"
          : currentFilter === "unanswered"
            ? "这一分段下的题目已经全部做完！可以切换其他分段或去“错题分析”复盘。"
            : "当前筛选条件下没有题目，请切换筛选条件。";
      document.getElementById("qOptions").innerHTML = "";
      document.getElementById("qDiagnosis").hidden = true;
      document.getElementById("btnPrevQ").disabled = true;
      document.getElementById("btnNextQ").disabled = true;
      document.getElementById("btnRedoCurrent").hidden = true;
      grid.innerHTML = "";
      railRatio.textContent = "0 / 0";
      return;
    }

    if (currentIdx >= filteredList.length) currentIdx = filteredList.length - 1;
    if (currentIdx < 0) currentIdx = 0;

    const q = filteredList[currentIdx];
    const rec = getCurrentRecord(q);

    // 恢复草稿选择
    if (isMockMode && !mockSubmitted) {
      draftSelected = [...(mockDrafts[q.id] || [])];
    } else if (rec) {
      draftSelected = [...rec.selected];
    }

    // 进度条
    const pct = ((currentIdx + 1) / filteredList.length) * 100;
    document.getElementById("quizProgressFill").style.width = pct.toFixed(1) + "%";

    // 元信息纯排版
    const metaEl = document.getElementById("qMetaLine");
    metaEl.innerHTML = `
      <span class="q-meta-main">第 <strong>${currentIdx + 1}</strong> / ${filteredList.length} 题 · ${TYPE_LABELS[q.type]} · ${escapeHtml(q.source)}</span>
      <span>${escapeHtml(q.topic)} · 资料${escapeHtml(q.pdfPage)}</span>
    `;

    // 题干
    document.getElementById("qStem").textContent = q.stem;

    // 渲染选项
    const optContainer = document.getElementById("qOptions");
    optContainer.innerHTML = "";
    const locked = Boolean(rec);

    q.options.forEach((optText, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-row" + (q.type === "multi" ? " is-multi" : "");
      btn.disabled = locked;

      const isSelected = draftSelected.includes(idx);
      const isAnswer = q.answer.includes(idx);
      let flagHtml = "";

      if (locked) {
        if (isSelected && isAnswer) {
          btn.classList.add("correct");
          flagHtml = `<span class="option-flag ok">选对</span>`;
        } else if (isSelected && !isAnswer) {
          btn.classList.add("wrong");
          flagHtml = `<span class="option-flag err">你的错选</span>`;
        } else if (!isSelected && isAnswer) {
          btn.classList.add("correct");
          flagHtml = `<span class="option-flag ok">正确答案</span>`;
        }
      } else if (isSelected) {
        btn.classList.add("selected");
      }

      const cleanText = optText.replace(/^[A-F]\.\s*/, "");
      btn.innerHTML = `
        <span class="option-indicator">${LETTERS[idx]}</span>
        <span class="option-text">${escapeHtml(cleanText)}</span>
        ${flagHtml}
      `;

      btn.addEventListener("click", () => handleOptionClick(q, idx));
      optContainer.appendChild(btn);
    });

    // 判题诊断区
    const diagEl = document.getElementById("qDiagnosis");
    if (locked) {
      renderObjectiveDiagnosis(diagEl, q, rec);
      diagEl.hidden = false;
    } else {
      diagEl.hidden = true;
      diagEl.innerHTML = "";
    }

    // 翻页与重做
    document.getElementById("btnPrevQ").disabled = currentIdx === 0;
    document.getElementById("btnNextQ").disabled = currentIdx === filteredList.length - 1;
    document.getElementById("btnRedoCurrent").hidden = isMockMode || !locked;

    // 模拟考进度更新
    if (isMockMode) {
      const mockDone = mockQuestions.filter(mq => (mockDrafts[mq.id] || []).length > 0).length;
      document.getElementById("examBannerProgress").textContent =
        mockSubmitted ? `模拟卷已交卷，可逐题核查错因` : `已做 ${mockDone} / ${mockQuestions.length}`;
      document.getElementById("btnFinishExam").hidden = mockSubmitted;
    }

    // 侧边题号网格
    renderQuestionGrid();
    card.dataset.qid = q.id;
  }

  function handleOptionClick(q, idx) {
    if (isMockMode && !mockSubmitted) {
      const prev = [...(mockDrafts[q.id] || [])];
      if (q.type === "multi") {
        const pos = prev.indexOf(idx);
        if (pos >= 0) prev.splice(pos, 1);
        else prev.push(idx);
        mockDrafts[q.id] = prev;
      } else {
        mockDrafts[q.id] = [idx];
      }
      renderQuiz();
      return;
    }

    if (q.type === "multi") {
      const pos = draftSelected.indexOf(idx);
      if (pos >= 0) draftSelected.splice(pos, 1);
      else draftSelected.push(idx);
      renderQuiz();
    } else {
      draftSelected = [idx];
      submitObjectiveAnswer(q);
    }
  }

  function submitObjectiveAnswer(q) {
    if (!draftSelected.length) return;
    const isCorrect = sameSet(draftSelected, q.answer);
    const prev = state.answers[q.id];
    const wrongCount = (prev ? prev.wrongCount : 0) + (isCorrect ? 0 : 1);
    state.answers[q.id] = {
      selected: [...draftSelected].sort((a, b) => a - b),
      isCorrect,
      wrongCount
    };
    saveState();
    renderQuiz();
  }

  function renderObjectiveDiagnosis(el, q, rec) {
    const userLetters = formatLetters(rec.selected);
    const ansLetters = formatLetters(q.answer);
    const missed = q.answer.filter(i => !rec.selected.includes(i));
    const extraWrong = rec.selected.filter(i => !q.answer.includes(i));

    let verdict = "";
    let boxClass = "diagnosis-box ";
    let detailReason = "";

    if (rec.isCorrect) {
      verdict = "回答正确";
      boxClass += "is-ok";
    } else if (!rec.selected.length) {
      verdict = "本题未作答";
      boxClass += "is-err";
      detailReason = `你跳过了这道题，正确答案是 ${ansLetters}。`;
    } else if (q.type === "multi" && extraWrong.length === 0 && missed.length > 0) {
      verdict = "多选漏选（考试计 0 分）";
      boxClass += "is-warn";
      detailReason = `你选的 ${userLetters} 本身没错，但漏选了 ${formatLetters(missed)}。高校政治多选题少选、漏选通常不得分，一定要把要点背完整。`;
    } else if (q.type === "multi" && extraWrong.length > 0 && missed.length > 0) {
      verdict = "多选错选且漏选";
      boxClass += "is-err";
      detailReason = `你错选了干扰项 ${formatLetters(extraWrong)}，同时漏选了正确项 ${formatLetters(missed)}。`;
    } else if (q.type === "multi" && extraWrong.length > 0) {
      verdict = "多选多选了干扰项";
      boxClass += "is-err";
      detailReason = `正确答案包含在你选的里面，但多选了错误干扰项 ${formatLetters(extraWrong)}。`;
    } else {
      verdict = "回答错误";
      boxClass += "is-err";
      detailReason = `你选了 ${userLetters}，但正确答案是 ${ansLetters}。`;
    }

    el.className = boxClass;
    el.innerHTML = `
      <div class="diagnosis-head">
        <span class="diagnosis-verdict">${verdict}</span>
        <span class="diagnosis-compare tabular">你的选择：${userLetters} · 正确答案：${ansLetters}</span>
      </div>
      ${detailReason ? `<p class="diagnosis-item"><span class="diagnosis-label">错因判定：</span>${escapeHtml(detailReason)}</p>` : ""}
      <p class="diagnosis-item"><span class="diagnosis-label">核心解析：</span>${escapeHtml(q.analysis)}</p>
      <p class="diagnosis-item"><span class="diagnosis-label">考场避坑：</span>${escapeHtml(q.trapNote)}</p>
      <div class="diagnosis-quote">资料原话（${escapeHtml(q.pdfPage)}）：${escapeHtml(q.originalText)}</div>
    `;
  }

  function renderQuestionGrid() {
    const grid = document.getElementById("qGrid");
    const railRatio = document.getElementById("railRatio");
    grid.innerHTML = "";

    let doneCount = 0;
    filteredList.forEach((q, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "q-dot";
      btn.textContent = String(i + 1);
      if (i === currentIdx) btn.classList.add("current");

      if (isMockMode) {
        if (mockSubmitted) {
          const ok = sameSet(mockDrafts[q.id] || [], q.answer);
          btn.classList.add(ok ? "ok" : "err");
          doneCount++;
        } else if ((mockDrafts[q.id] || []).length > 0) {
          btn.style.background = "var(--surface-subtle)";
          btn.style.borderColor = "var(--ink-muted)";
          doneCount++;
        }
      } else {
        const rec = state.answers[q.id];
        if (rec) {
          btn.classList.add(rec.isCorrect ? "ok" : "err");
          doneCount++;
        }
      }

      btn.addEventListener("click", () => {
        currentIdx = i;
        draftSelected = [];
        renderQuiz();
      });
      grid.appendChild(btn);
    });

    railRatio.textContent = `${doneCount} / ${filteredList.length}`;
  }

  // ==================== 模拟期末考（纯识记选择题：单选 20 + 多选 10 = 30 题） ====================
  function shuffle(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function startMockExam() {
    mockQuestions = shuffle(QUESTIONS).slice(0, 25);
    mockDrafts = {};
    mockSubmitted = false;
    isMockMode = true;
    filteredList = mockQuestions;
    currentIdx = 0;
    draftSelected = [];

    document.getElementById("examBanner").hidden = false;
    document.getElementById("quizFilterBar").hidden = true;
    document.getElementById("mockSummaryBox").hidden = true;
    document.getElementById("btnMockExam").hidden = true;
    renderQuiz();
  }

  function finishMockExam() {
    mockSubmitted = true;
    let totalRight = 0;

    mockQuestions.forEach(q => {
      const sel = mockDrafts[q.id] || [];
      const isCorrect = sameSet(sel, q.answer);
      if (isCorrect) totalRight++;
      const prev = state.answers[q.id];
      state.answers[q.id] = {
        selected: [...sel].sort((a, b) => a - b),
        isCorrect,
        wrongCount: (prev ? prev.wrongCount : 0) + (isCorrect ? 0 : 1)
      };
    });
    saveState();

    const totalScore = totalRight * 4;
    const summaryEl = document.getElementById("mockSummaryBox");
    summaryEl.hidden = false;
    summaryEl.innerHTML = `
      <div class="diagnosis-head">
        <span class="diagnosis-verdict" style="color: ${totalScore >= 80 ? "var(--ok)" : totalScore >= 60 ? "var(--warn)" : "var(--accent)"}">
          识记单选模拟成绩：${totalScore} / 100 分（答对 ${totalRight} / 25 题）
        </span>
        <span class="diagnosis-compare tabular">每题 4 分 · 错题 ${25 - totalRight} 道</span>
      </div>
      <p class="diagnosis-item">所有做错或未答的题目已自动归入错题本。现在可直接在下方逐题点击题号核对解析，或切到“错题分析”查看薄弱分段。</p>
    `;
    renderQuiz();
  }

  function exitMockExam() {
    isMockMode = false;
    mockSubmitted = false;
    document.getElementById("examBanner").hidden = true;
    document.getElementById("quizFilterBar").hidden = false;
    document.getElementById("mockSummaryBox").hidden = true;
    document.getElementById("btnMockExam").hidden = false;
    rebuildFilteredList(false);
    draftSelected = [];
    renderQuiz();
  }

  // ==================== 材料分析与论述题实战模块 ====================
  function renderEssayList() {
    const listEl = document.getElementById("essayList");
    listEl.innerHTML = "";
    ESSAYS.forEach(item => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "essay-list-item" + (item.id === activeEssayId ? " active" : "");
      const pDone = state.essayPointDone[item.id];
      const wDone = state.essayWriteDone[item.id];
      let statusStr = "";
      if (wDone) statusStr = ` · 判分 ${wDone.score}/${wDone.max}分`;
      else if (pDone) statusStr = ` · 自评 ${pDone.score}/${pDone.max}分`;
      btn.innerHTML = `
        <span class="essay-item-meta">${escapeHtml(item.tag)}${statusStr}</span>
        <span class="essay-item-title">${escapeHtml(item.title)}</span>
      `;
      btn.addEventListener("click", () => {
        activeEssayId = item.id;
        renderEssayWorkspace();
      });
      listEl.appendChild(btn);
    });
  }

  function renderEssayWorkspace() {
    renderEssayList();
    const item = ESSAYS.find(e => e.id === activeEssayId) || ESSAYS[0];
    if (!item) return;

    document.getElementById("essayMeta").innerHTML = `
      <span class="q-meta-main"><strong>${escapeHtml(item.tag)}</strong> · 满分 ${item.maxScore} 分</span>
      <span>资料${escapeHtml(item.pdfPage)}</span>
    `;
    document.getElementById("essayTitle").textContent = item.title;
    document.getElementById("essayMaterial").textContent = item.material;
    document.getElementById("essayQuestion").textContent = "设问：" + item.question;
    document.getElementById("essayTip").textContent = "答题思路：" + item.answerTip;

    // 切换显示区域
    document.getElementById("modeWriteGrade").setAttribute("aria-pressed", essayMode === "write" ? "true" : "false");
    document.getElementById("modeSelfCheck").setAttribute("aria-pressed", essayMode === "self" ? "true" : "false");
    document.getElementById("essayWriteArea").hidden = essayMode !== "write";
    document.getElementById("essaySelfArea").hidden = essayMode !== "self";

    // 满分范文收起状态重置
    const modelBox = document.getElementById("essayModelBox");
    modelBox.textContent = item.modelAnswer;
    modelBox.hidden = true;
    document.getElementById("btnToggleModel").textContent = "展开考场满分示范答案";

    // 模式 A（默认）：恢复之前写过的内容与判分结果
    const savedWrite = state.essayWriteDone[item.id];
    const textarea = document.getElementById("essayInput");
    const writeDiag = document.getElementById("essayWriteDiagnosis");
    textarea.value = savedWrite ? savedWrite.text : "";
    if (savedWrite && savedWrite.text.trim()) {
      gradeEssayText(item, savedWrite.text, false);
    } else {
      writeDiag.hidden = true;
      writeDiag.innerHTML = "";
    }

    // 模式 B：渲染手机免打字逐条自评
    renderEssaySelfCheck(item);
  }

  function renderEssaySelfCheck(item) {
    const listEl = document.getElementById("essaySelfList");
    const diagEl = document.getElementById("essaySelfDiagnosis");
    const saved = (state.essayPointDone[item.id] && state.essayPointDone[item.id].marks) || {};
    listEl.innerHTML = "";

    const ul = document.createElement("ul");
    ul.className = "rubric-list";
    ul.style.marginTop = "0";

    item.rubric.forEach(r => {
      const mark = saved[r.id]; // "hit" | "miss" | undefined
      const li = document.createElement("li");
      li.className = "rubric-row";
      li.innerHTML = `
        <div class="rubric-top">
          <span class="rubric-name">${escapeHtml(r.name)}（${r.weight} 分）</span>
          <div class="quiz-nav-group">
            <button type="button" class="seg-btn" data-self-hit="${r.id}" aria-pressed="${mark === "hit" ? "true" : "false"}" style="border:1px solid var(--border-strong)">答出来了</button>
            <button type="button" class="seg-btn" data-self-miss="${r.id}" aria-pressed="${mark === "miss" ? "true" : "false"}" style="border:1px solid var(--border-strong)">答漏了</button>
          </div>
        </div>
        <p class="rubric-detail"><strong>标准采分原话：</strong>${escapeHtml(r.standard)}</p>
      `;

      li.querySelector(`[data-self-hit="${r.id}"]`).addEventListener("click", () => {
        saveSelfMark(item, r.id, "hit");
      });
      li.querySelector(`[data-self-miss="${r.id}"]`).addEventListener("click", () => {
        saveSelfMark(item, r.id, "miss");
      });
      ul.appendChild(li);
    });
    listEl.appendChild(ul);

    const markedCount = Object.keys(saved).length;
    if (!markedCount) {
      diagEl.hidden = true;
      diagEl.innerHTML = "";
      return;
    }

    let score = 0;
    const missedNames = [];
    item.rubric.forEach(r => {
      if (saved[r.id] === "hit") score += r.weight;
      if (saved[r.id] === "miss") missedNames.push(r.name);
    });
    const ratio = score / item.maxScore;
    diagEl.className = "diagnosis-box " + (ratio >= 0.8 ? "is-ok" : ratio >= 0.5 ? "is-warn" : "is-err");
    diagEl.hidden = false;
    diagEl.innerHTML = `
      <div class="diagnosis-head">
        <span class="diagnosis-verdict tabular">自评估分：${score} / ${item.maxScore} 分</span>
        <span class="diagnosis-compare tabular">已核对 ${markedCount} / ${item.rubric.length} 条采分点</span>
      </div>
      <p class="diagnosis-item">${missedNames.length ? "当前漏背要点：" + escapeHtml(missedNames.join("、")) + "，建议马上重点复背上面对应的标准原话。" : "已核对要点全部答出，考场按这个结构分点写稳拿高分。"}</p>
    `;
  }

  function saveSelfMark(item, rid, val) {
    const prev = (state.essayPointDone[item.id] && state.essayPointDone[item.id].marks) || {};
    const marks = { ...prev, [rid]: val };
    let score = 0;
    item.rubric.forEach(r => {
      if (marks[r.id] === "hit") score += r.weight;
    });
    state.essayPointDone[item.id] = { marks, score, max: item.maxScore };
    saveState();
    renderEssayList();
    renderEssaySelfCheck(item);
  }

  function gradeEssayText(item, rawText, shouldSave) {
    const diagEl = document.getElementById("essayWriteDiagnosis");
    const clean = (rawText || "").replace(/\s+/g, "").toLowerCase();
    if (!clean) {
      diagEl.className = "diagnosis-box is-err";
      diagEl.hidden = false;
      diagEl.innerHTML = `<div class="diagnosis-verdict">请先输入你的答题要点，再点击智能判分。</div>`;
      return;
    }

    let totalScore = 0;
    let fullHits = 0;
    const rows = item.rubric.map(r => {
      const matched = r.keywords.filter(kw => clean.includes(kw.replace(/\s+/g, "").toLowerCase()));
      let earned = 0;
      let statusCls = "miss";
      let statusLabel = "漏答（0 分）";

      if (matched.length >= r.minHit) {
        earned = r.weight;
        fullHits++;
        statusCls = "hit";
        statusLabel = `已命中核心要点（+${earned} / ${r.weight} 分）`;
      } else if (matched.length > 0) {
        earned = Math.max(1, Math.round(r.weight * 0.5));
        statusCls = "partial";
        statusLabel = `表述偏简，缺关键术语（+${earned} / ${r.weight} 分）`;
      }

      totalScore += earned;
      const missingSamples = r.keywords.filter(kw => !matched.includes(kw)).slice(0, 4);

      return `
        <li class="rubric-row">
          <div class="rubric-top">
            <span class="rubric-name">${escapeHtml(r.name)}</span>
            <span class="rubric-status ${statusCls} tabular">${statusLabel}</span>
          </div>
          <p class="rubric-detail"><strong>命中词：</strong>${matched.length ? escapeHtml(matched.join("、")) : "无"}${statusCls !== "hit" ? ` ｜ <strong>建议补充：</strong>${escapeHtml(missingSamples.join("、"))}` : ""}</p>
          <p class="rubric-detail"><strong>标准踩分原话：</strong>${escapeHtml(r.standard)}</p>
        </li>
      `;
    });

    if (shouldSave) {
      state.essayWriteDone[item.id] = { text: rawText, score: totalScore, max: item.maxScore };
      saveState();
      renderEssayList();
    }

    const ratio = totalScore / item.maxScore;
    const boxCls = ratio >= 0.8 ? "is-ok" : ratio >= 0.5 ? "is-warn" : "is-err";
    const comment = ratio >= 0.85
      ? "核心政治术语准确、要点齐全，考场上稳拿高分。"
      : ratio >= 0.55
        ? "方向基本正确，但还有几条核心踩分点漏写或术语不够完整，按下方红/黄标重点补背。"
        : "关键术语覆盖较少，容易被阅卷老师按漏点扣分。建议先点开下方“考场满分示范答案”顺一遍逻辑，再重默一次。";

    diagEl.className = "diagnosis-box " + boxCls;
    diagEl.hidden = false;
    diagEl.innerHTML = `
      <div class="diagnosis-head">
        <span class="diagnosis-verdict tabular">智能估分：${totalScore} / ${item.maxScore} 分</span>
        <span class="diagnosis-compare tabular">完整命中 ${fullHits} / ${item.rubric.length} 个采分模块</span>
      </div>
      <p class="diagnosis-item">${comment}</p>
      <ul class="rubric-list">${rows.join("")}</ul>
    `;
  }

  // ==================== 考点速背与挖空模块 ====================
  function renderErrata() {
    const tbody = document.getElementById("errataBody");
    tbody.innerHTML = ERRATA.map(row => `
      <tr>
        <td class="tabular">${escapeHtml(row.page)}</td>
        <td><span class="text-err">${escapeHtml(row.wrong)}</span></td>
        <td><span class="text-ok">${escapeHtml(row.correct)}</span></td>
        <td>${escapeHtml(row.context)}</td>
      </tr>
    `).join("");
  }

  function renderNotes() {
    const container = document.getElementById("notesContainer");
    const keyword = (document.getElementById("noteSearch").value || "").trim().toLowerCase();
    let totalItems = 0;
    let masteredCount = 0;

    NOTES.forEach(sec => {
      sec.items.forEach(it => {
        totalItems++;
        if (state.masteredNotes[it.id]) masteredCount++;
      });
    });

    document.getElementById("noteMasteryStat").innerHTML =
      `已标掌握 <strong>${masteredCount}</strong> / ${totalItems}`;

    container.innerHTML = "";
    NOTES.forEach(sec => {
      const matched = sec.items.filter(it => {
        if (!keyword) return true;
        return (it.title + it.text + it.page).toLowerCase().includes(keyword);
      });
      if (!matched.length) return;

      const secEl = document.createElement("div");
      secEl.className = "notes-section";
      secEl.innerHTML = `<h2 class="notes-section-title">${escapeHtml(sec.section)}</h2>`;

      const listEl = document.createElement("div");
      listEl.className = "notes-list";

      matched.forEach(it => {
        const isMastered = Boolean(state.masteredNotes[it.id]);
        const row = document.createElement("div");
        row.className = "note-row" + (isMastered ? " mastered" : "");

        const formattedBody = escapeHtml(it.text).replace(/\[\[(.+?)\]\]/g, (_, word) => {
          return `<span class="cloze${isClozeMasked ? " hidden" : ""}" tabindex="0" role="button" title="点击显示或隐藏">${word}</span>`;
        });

        row.innerHTML = `
          <div class="note-head">
            <div>
              <span class="note-title">${escapeHtml(it.title)}</span>
              <span class="note-page tabular">${escapeHtml(it.page)}</span>
            </div>
            <button type="button" class="link-action" data-master-id="${it.id}">
              ${isMastered ? "已背熟（取消）" : "标记已背熟"}
            </button>
          </div>
          <p class="note-body">${formattedBody}</p>
        `;

        row.querySelectorAll(".cloze").forEach(span => {
          const toggle = () => span.classList.toggle("hidden");
          span.addEventListener("click", toggle);
          span.addEventListener("keydown", e => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              toggle();
            }
          });
        });

        row.querySelector("[data-master-id]").addEventListener("click", () => {
          if (state.masteredNotes[it.id]) delete state.masteredNotes[it.id];
          else state.masteredNotes[it.id] = true;
          saveState();
          renderNotes();
        });

        listEl.appendChild(row);
      });

      secEl.appendChild(listEl);
      container.appendChild(secEl);
    });

    if (!container.children.length) {
      container.innerHTML = `<div class="sheet empty-state">没有找到包含“${escapeHtml(keyword)}”的考点，请换个关键词试试。</div>`;
    }
  }

  // ==================== 错题分析面板 ====================
  function renderReport() {
    const answeredIds = Object.keys(state.answers);
    const totalAnswered = answeredIds.length;
    const totalCorrect = answeredIds.filter(id => state.answers[id].isCorrect).length;
    const wrongQuestions = QUESTIONS.filter(q => state.answers[q.id] && !state.answers[q.id].isCorrect);
    const accuracy = totalAnswered ? Math.round((totalCorrect / totalAnswered) * 100) : 0;
    const essayTouched = new Set([
      ...Object.keys(state.essayPointDone),
      ...Object.keys(state.essayWriteDone)
    ]).size;

    document.getElementById("reportStatsStrip").innerHTML = `
      <div class="stat-cell">
        <div class="stat-label">选择题进度</div>
        <div class="stat-value">${totalAnswered} / ${QUESTIONS.length}</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">当前正确率</div>
        <div class="stat-value" style="color:${accuracy >= 80 ? "var(--ok)" : accuracy >= 60 ? "var(--warn)" : "var(--accent)"}">${accuracy}%</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">待攻克错题</div>
        <div class="stat-value" style="color:${wrongQuestions.length ? "var(--accent)" : "var(--ok)"}">${wrongQuestions.length}</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">已练材料/论述题</div>
        <div class="stat-value">${essayTouched} / ${ESSAYS.length}</div>
      </div>
    `;

    // 专题掌握度柱状诊断
    const topics = [...new Set(QUESTIONS.map(q => q.topic))];
    const topicStats = topics.map(t => {
      const qs = QUESTIONS.filter(q => q.topic === t);
      const done = qs.filter(q => state.answers[q.id]);
      const ok = done.filter(q => state.answers[q.id].isCorrect);
      const rate = done.length ? Math.round((ok.length / done.length) * 100) : -1;
      return { topic: t, total: qs.length, done: done.length, ok: ok.length, rate };
    }).sort((a, b) => {
      const ra = a.rate < 0 ? 101 : a.rate;
      const rb = b.rate < 0 ? 101 : b.rate;
      return ra - rb;
    });

    const barsEl = document.getElementById("topicBarsContainer");
    barsEl.innerHTML = "";
    topicStats.forEach(ts => {
      const row = document.createElement("div");
      row.className = "topic-bar-row";
      const fillPct = ts.rate < 0 ? 0 : ts.rate;
      const fillClass = ts.rate < 0 ? "" : ts.rate < 65 ? "weak" : ts.rate < 85 ? "mid" : "";
      const summaryText = ts.rate < 0
        ? `尚未开始（共 ${ts.total} 题）`
        : `正确率 ${ts.rate}%（对 ${ts.ok} / 已做 ${ts.done}，共 ${ts.total} 题）`;

      row.innerHTML = `
        <div class="topic-bar-head">
          <span class="topic-bar-name">${escapeHtml(ts.topic)}</span>
          <span class="tabular" style="color:var(--ink-muted)">
            ${summaryText} ·
            <button type="button" class="link-action" data-jump-topic="${escapeHtml(ts.topic)}">专刷此题组</button>
          </span>
        </div>
        <div class="topic-bar-track">
          <div class="topic-bar-fill ${fillClass}" style="width:${fillPct}%"></div>
        </div>
      `;
      row.querySelector("[data-jump-topic]").addEventListener("click", () => {
        if (isMockMode) exitMockExam();
        currentFilter = "all";
        currentTopic = ts.topic;
        document.getElementById("topicFilter").value = ts.topic;
        document.querySelectorAll("#quizFilterBar .seg-btn").forEach(b => {
          b.setAttribute("aria-pressed", b.dataset.filter === "all" ? "true" : "false");
        });
        rebuildFilteredList(false);
        draftSelected = [];
        switchView("quiz");
        renderQuiz();
      });
      barsEl.appendChild(row);
    });

    // 错题列表
    const wrongTitle = document.getElementById("wrongListTitle");
    wrongTitle.textContent = `我的错题本（${wrongQuestions.length} 题）`;
    const wrongBtn = document.getElementById("btnPracticeWrongs");
    wrongBtn.disabled = wrongQuestions.length === 0;

    const listEl = document.getElementById("wrongListContainer");
    if (!wrongQuestions.length) {
      listEl.innerHTML = `<div class="empty-state">目前没有错题记录。开始刷选择题或完成一次模拟考后，做错的题会自动汇总到这里。</div>`;
      return;
    }

    listEl.innerHTML = "";
    wrongQuestions.forEach(q => {
      const rec = state.answers[q.id];
      const div = document.createElement("div");
      div.className = "wrong-item";
      div.innerHTML = `
        <div class="q-meta-line tabular" style="margin-bottom:6px;">
          <span class="q-meta-main">${TYPE_LABELS[q.type]} · ${escapeHtml(q.topic)} · 资料${escapeHtml(q.pdfPage)}</span>
          <span style="color:var(--accent);font-weight:600;">你选 ${formatLetters(rec.selected)} · 正解 ${formatLetters(q.answer)}（累计错 ${rec.wrongCount} 次）</span>
        </div>
        <div style="font-weight:600;margin-bottom:6px;">${escapeHtml(q.stem)}</div>
        <div style="font-size:var(--text-sm);color:var(--ink-secondary);margin-bottom:8px;">
          <strong>避坑解析：</strong>${escapeHtml(q.trapNote)}
        </div>
        <button type="button" class="link-action" data-redo-qid="${q.id}">跳回重做此题</button>
      `;
      div.querySelector("[data-redo-qid]").addEventListener("click", () => {
        if (isMockMode) exitMockExam();
        delete state.answers[q.id];
        saveState();
        currentFilter = "all";
        currentTopic = "all";
        document.getElementById("topicFilter").value = "all";
        document.querySelectorAll("#quizFilterBar .seg-btn").forEach(b => {
          b.setAttribute("aria-pressed", b.dataset.filter === "all" ? "true" : "false");
        });
        rebuildFilteredList(false);
        const idx = filteredList.findIndex(item => item.id === q.id);
        currentIdx = idx >= 0 ? idx : 0;
        draftSelected = [];
        switchView("quiz");
        renderQuiz();
      });
      listEl.appendChild(div);
    });
  }

  // ==================== 事件绑定与初始化 ====================
  function bindEvents() {
    document.querySelectorAll("[data-view]").forEach(btn => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    document.querySelectorAll("#quizFilterBar .seg-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        currentFilter = btn.dataset.filter;
        document.querySelectorAll("#quizFilterBar .seg-btn").forEach(b => {
          b.setAttribute("aria-pressed", b === btn ? "true" : "false");
        });
        rebuildFilteredList(false);
        draftSelected = [];
        renderQuiz();
      });
    });

    document.getElementById("topicFilter").addEventListener("change", e => {
      currentTopic = e.target.value;
      rebuildFilteredList(false);
      draftSelected = [];
      renderQuiz();
    });

    document.getElementById("btnPrevQ").addEventListener("click", () => {
      if (currentIdx > 0) {
        currentIdx--;
        draftSelected = [];
        renderQuiz();
      }
    });

    document.getElementById("btnNextQ").addEventListener("click", () => {
      if (currentIdx < filteredList.length - 1) {
        currentIdx++;
        draftSelected = [];
        renderQuiz();
      }
    });

    document.getElementById("btnRedoCurrent").addEventListener("click", () => {
      const q = filteredList[currentIdx];
      if (!q) return;
      delete state.answers[q.id];
      saveState();
      draftSelected = [];
      renderQuiz();
    });

    document.getElementById("btnToggleRail").addEventListener("click", () => {
      document.getElementById("quizSideRail").classList.toggle("open");
    });

    // 模拟考按钮
    document.getElementById("btnMockExam").addEventListener("click", startMockExam);
    document.getElementById("btnFinishExam").addEventListener("click", finishMockExam);
    document.getElementById("btnExitExam").addEventListener("click", exitMockExam);

    // 材料题模式与操作
    document.getElementById("modeWriteGrade").addEventListener("click", () => {
      essayMode = "write";
      renderEssayWorkspace();
    });

    document.getElementById("modeSelfCheck").addEventListener("click", () => {
      essayMode = "self";
      renderEssayWorkspace();
    });

    document.getElementById("btnGradeEssay").addEventListener("click", () => {
      const item = ESSAYS.find(e => e.id === activeEssayId);
      const val = document.getElementById("essayInput").value;
      if (item) gradeEssayText(item, val, true);
    });

    document.getElementById("btnClearEssay").addEventListener("click", () => {
      document.getElementById("essayInput").value = "";
      const item = ESSAYS.find(e => e.id === activeEssayId);
      if (item && state.essayWriteDone[item.id]) {
        delete state.essayWriteDone[item.id];
        saveState();
        renderEssayList();
      }
      const diag = document.getElementById("essayWriteDiagnosis");
      diag.hidden = true;
      diag.innerHTML = "";
    });

    document.getElementById("btnToggleModel").addEventListener("click", () => {
      const box = document.getElementById("essayModelBox");
      box.hidden = !box.hidden;
      document.getElementById("btnToggleModel").textContent =
        box.hidden ? "展开考场满分示范答案" : "收起考场满分示范答案";
    });

    // 速背控制
    document.getElementById("btnMaskAll").addEventListener("click", () => {
      isClozeMasked = true;
      renderNotes();
    });

    document.getElementById("btnRevealAll").addEventListener("click", () => {
      isClozeMasked = false;
      renderNotes();
    });

    document.getElementById("noteSearch").addEventListener("input", renderNotes);

    // 错题页快捷操作
    document.getElementById("btnPracticeWrongs").addEventListener("click", () => {
      if (isMockMode) exitMockExam();
      currentFilter = "wrong";
      currentTopic = "all";
      document.getElementById("topicFilter").value = "all";
      document.querySelectorAll("#quizFilterBar .seg-btn").forEach(b => {
        b.setAttribute("aria-pressed", b.dataset.filter === "wrong" ? "true" : "false");
      });
      rebuildFilteredList(false);
      draftSelected = [];
      switchView("quiz");
      renderQuiz();
    });

    document.getElementById("btnResetAll").addEventListener("click", () => {
      if (!window.confirm("确定要清空所有刷题记录、错题本和背诵进度吗？")) return;
      state = cloneDefault();
      saveState();
      draftSelected = [];
      rebuildFilteredList(false);
      renderReport();
      updateTopbarStat();
    });

    // 键盘快捷键（仅在选择题视图且非输入焦点时生效）
    document.addEventListener("keydown", e => {
      if (activeView !== "quiz") return;
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const q = filteredList[currentIdx];
      if (!q) return;

      if (e.key === "ArrowLeft" && currentIdx > 0) {
        currentIdx--;
        draftSelected = [];
        renderQuiz();
      } else if (e.key === "ArrowRight" && currentIdx < filteredList.length - 1) {
        currentIdx++;
        draftSelected = [];
        renderQuiz();
      } else if (/^[1-4]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx < q.options.length && !getCurrentRecord(q)) {
          handleOptionClick(q, idx);
        }
      } else if (e.key === "Enter" && q.type === "multi" && !isMockMode && !getCurrentRecord(q) && draftSelected.length) {
        submitObjectiveAnswer(q);
      }
    });
  }

  // 启动初始化
  populateTopicFilter();
  renderErrata();
  rebuildFilteredList(false);
  bindEvents();
  renderQuiz();
})();
