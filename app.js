(() => {
  const FADE_MS = 150;
  const TAKE_FEEDBACK_MS = 400;
  const ROW_REMOVE_MS = 250;
  const TOAST_DURATION_MS = 3500;
  const RECENT_LIMIT = 12;

  const WEIGHT_MIN = 0.25;
  const WEIGHT_MAX = 3.0;
  const WEIGHT_DEFAULT = 1.0;

  const STORAGE_KEYS = {
    active: 'simpleThings.activeList',
    completed: 'simpleThings.completedList',
    weights: 'simpleThings.categoryWeights'
  };

  const PRAISE_PHRASES = [
    'Хорошее дело сделано',
    'Ещё один живой день',
    'Засчитано',
    'Так и строится жизнь',
    'Отлично. Что дальше?',
    'Маленький шаг, но настоящий'
  ];

  const CROSS_SVG = `
    <svg viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path d="M3 3L11 11M11 3L3 11" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
    </svg>
  `;

  // DOM elements
  const logoLink = document.getElementById('logoLink');
  const allLink = document.getElementById('allLink');
  const listLink = document.getElementById('listLink');
  const mainContainer = document.getElementById('mainContainer');
  const mainView = document.getElementById('mainView');
  const listView = document.getElementById('listView');
  const footer = document.getElementById('footer');

  const contentEl = document.getElementById('ideaContent');
  const metaEl = document.getElementById('ideaMeta');
  const titleEl = document.getElementById('ideaTitle');
  const noteEl = document.getElementById('ideaNote');
  const takeBtn = document.getElementById('takeBtn');
  const nextBtn = document.getElementById('nextBtn');

  const activeListContainer = document.getElementById('activeListContainer');
  const completedSection = document.getElementById('completedSection');
  const completedListContainer = document.getElementById('completedListContainer');

  const toastEl = document.getElementById('toast');
  const toastTextEl = document.getElementById('toastText');
  const toastProgressEl = document.getElementById('toastProgress');

  // State
  let currentIdea = null;
  let currentView = 'main'; // 'main' | 'list'
  let isTransitioning = false;
  let isTaking = false;
  let toastTimer = null;
  let lastPraiseIndex = -1;
  let recentIds = [];

  let activeList = loadList(STORAGE_KEYS.active);
  let completedList = loadList(STORAGE_KEYS.completed);
  let categoryWeights = loadWeights();

  // Storage helpers
  function loadList(key) {
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveLists() {
    try {
      localStorage.setItem(STORAGE_KEYS.active, JSON.stringify(activeList));
      localStorage.setItem(STORAGE_KEYS.completed, JSON.stringify(completedList));
    } catch {
      // Ignore storage quota or private mode errors
    }
  }

  function loadWeights() {
    const defaults = {};
    CATEGORIES.forEach((cat) => {
      defaults[cat] = WEIGHT_DEFAULT;
    });

    try {
      const raw = localStorage.getItem(STORAGE_KEYS.weights);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return defaults;

      CATEGORIES.forEach((cat) => {
        const value = Number(parsed[cat]);
        if (Number.isFinite(value)) {
          defaults[cat] = clampWeight(value);
        }
      });
    } catch {
      return defaults;
    }

    return defaults;
  }

  function saveWeights() {
    try {
      localStorage.setItem(STORAGE_KEYS.weights, JSON.stringify(categoryWeights));
    } catch {
      // Ignore storage errors
    }
  }

  function clampWeight(value) {
    const clamped = Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, value));
    return Math.round(clamped * 100) / 100;
  }

  function adjustCategoryWeight(category, delta) {
    if (!category || !(category in categoryWeights)) return;
    categoryWeights[category] = clampWeight(categoryWeights[category] + delta);
    saveWeights();
  }

  // Adaptive recommendation algorithm
  function getCurrentTimeOfDay() {
    const hour = new Date().getHours();
    if (hour >= 6 && hour <= 11) return 'morning';
    if (hour >= 12 && hour <= 17) return 'day';
    return 'evening'; // 18-23 and 0-5 (night treated as evening)
  }

  function getIdeaScore(idea, timeOfDay) {
    const baseWeight = categoryWeights[idea.category] ?? WEIGHT_DEFAULT;
    const times = Array.isArray(idea.timeOfDay) ? idea.timeOfDay : ['any'];

    let multiplier = 0.4;
    if (times.includes(timeOfDay)) {
      multiplier = 1.4;
    } else if (times.includes('any')) {
      multiplier = 1.0;
    }

    return baseWeight * multiplier;
  }

  function pickWeightedRandom(candidates, timeOfDay) {
    const scores = candidates.map((idea) => getIdeaScore(idea, timeOfDay));
    const totalScore = scores.reduce((sum, score) => sum + score, 0);

    if (totalScore <= 0) {
      return candidates[Math.floor(Math.random() * candidates.length)];
    }

    let threshold = Math.random() * totalScore;
    for (let i = 0; i < candidates.length; i += 1) {
      threshold -= scores[i];
      if (threshold <= 0) {
        return candidates[i];
      }
    }

    return candidates[candidates.length - 1];
  }

  function getNextRecommendedIdea() {
    const excludedIds = new Set([
      ...activeList.map((item) => item.id),
      ...completedList.map((item) => item.id)
    ]);

    const available = IDEAS.filter((idea) => !excludedIds.has(idea.id));

    // Fallback if every single idea is already taken or completed
    const basePool = available.length > 0 ? available : IDEAS;

    let candidates = basePool.filter((idea) => !recentIds.includes(idea.id));

    if (candidates.length === 0) {
      // Clear recent history and start a fresh cycle (avoid immediate repeat if possible)
      recentIds = currentIdea ? [currentIdea.id] : [];
      candidates = basePool.filter((idea) => !recentIds.includes(idea.id));
      if (candidates.length === 0) {
        candidates = basePool;
      }
    }

    const useWeighted = Math.random() < 0.8;
    const chosen = useWeighted
      ? pickWeightedRandom(candidates, getCurrentTimeOfDay())
      : candidates[Math.floor(Math.random() * candidates.length)];

    if (chosen) {
      recentIds.push(chosen.id);
      if (recentIds.length > RECENT_LIMIT) {
        recentIds.shift();
      }
    }

    return chosen;
  }

  // Idea metadata helper (supports legacy saved items)
  function formatIdeaMeta(idea) {
    const cat = idea.category || idea.context || '';
    const dur = idea.time || idea.duration || '';
    return cat && dur ? `${cat} · ${dur}` : cat || dur;
  }

  // Header counter
  function updateListCounter() {
    listLink.textContent = `список (${activeList.length})`;
  }

  // View switching
  function setView(view) {
    currentView = view;

    if (view === 'list') {
      mainView.hidden = true;
      listView.hidden = false;
      footer.hidden = true;
      mainContainer.classList.add('is-list-view');
      listLink.classList.add('is-active');
      renderListView();
    } else {
      listView.hidden = true;
      mainView.hidden = false;
      footer.hidden = false;
      mainContainer.classList.remove('is-list-view');
      listLink.classList.remove('is-active');
    }
  }

  // Main screen logic
  function renderIdea(idea) {
    if (!idea) return;

    metaEl.textContent = formatIdeaMeta(idea);
    titleEl.textContent = idea.title;
    noteEl.textContent = idea.note;
  }

  function showNextIdea({ isSkip = false, onComplete } = {}) {
    if (isTransitioning || IDEAS.length <= 1) {
      if (typeof onComplete === 'function') onComplete();
      return;
    }

    if (isSkip && currentIdea) {
      adjustCategoryWeight(currentIdea.category, -0.15);
    }

    isTransitioning = true;
    contentEl.classList.add('is-fading');

    window.setTimeout(() => {
      currentIdea = getNextRecommendedIdea();
      renderIdea(currentIdea);
      contentEl.classList.remove('is-fading');

      window.setTimeout(() => {
        isTransitioning = false;
        if (typeof onComplete === 'function') onComplete();
      }, FADE_MS);
    }, FADE_MS);
  }

  function handleTakeIdea() {
    if (isTaking || isTransitioning || !currentIdea) return;

    const alreadyExists = activeList.some((item) => item.id === currentIdea.id);
    if (!alreadyExists) {
      activeList.push({
        id: currentIdea.id,
        category: currentIdea.category,
        time: currentIdea.time,
        title: currentIdea.title,
        note: currentIdea.note
      });
      saveLists();
      updateListCounter();
    }

    adjustCategoryWeight(currentIdea.category, 0.4);

    isTaking = true;
    takeBtn.textContent = 'в списке';

    window.setTimeout(() => {
      showNextIdea({
        isSkip: false,
        onComplete: () => {
          takeBtn.textContent = 'беру';
          isTaking = false;
        }
      });
    }, TAKE_FEEDBACK_MS);
  }

  // List screen rendering
  function renderListView() {
    activeListContainer.innerHTML = '';

    if (activeList.length === 0) {
      const emptyEl = document.createElement('p');
      emptyEl.className = 'list-empty';
      emptyEl.textContent = 'пока пусто. выбери что-нибудь на главной';
      activeListContainer.appendChild(emptyEl);
    } else {
      activeList.forEach((idea) => {
        const row = document.createElement('div');
        row.className = 'list-row';
        row.dataset.id = String(idea.id);

        const info = document.createElement('div');
        info.className = 'list-row-info';

        const title = document.createElement('p');
        title.className = 'list-row-title';
        title.textContent = idea.title;

        const meta = document.createElement('p');
        meta.className = 'list-row-meta';
        meta.textContent = formatIdeaMeta(idea);

        info.append(title, meta);

        const controls = document.createElement('div');
        controls.className = 'list-row-controls';

        const doneBtn = document.createElement('button');
        doneBtn.type = 'button';
        doneBtn.className = 'btn-done';
        doneBtn.innerHTML = '<span class="btn-done-label">сделал</span>';
        doneBtn.addEventListener('click', () => handleCompleteItem(idea.id, row));

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'btn-remove';
        removeBtn.setAttribute('aria-label', 'Удалить из списка');
        removeBtn.innerHTML = CROSS_SVG;
        removeBtn.addEventListener('click', () => handleRemoveActiveItem(idea.id, row));

        controls.append(doneBtn, removeBtn);
        row.append(info, controls);
        activeListContainer.appendChild(row);
      });
    }

    renderCompletedSection();
  }

  function renderCompletedSection() {
    completedListContainer.innerHTML = '';

    if (completedList.length === 0) {
      completedSection.hidden = true;
      return;
    }

    completedSection.hidden = false;

    completedList.forEach((idea, index) => {
      const row = document.createElement('div');
      row.className = 'completed-row';

      const title = document.createElement('p');
      title.className = 'completed-row-title';
      title.textContent = idea.title;

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'btn-clear-completed';
      clearBtn.setAttribute('aria-label', 'Убрать из выполненных');
      clearBtn.innerHTML = CROSS_SVG;
      clearBtn.addEventListener('click', () => {
        completedList.splice(index, 1);
        saveLists();
        renderCompletedSection();
      });

      row.append(title, clearBtn);
      completedListContainer.appendChild(row);
    });
  }

  function handleCompleteItem(id, rowEl) {
    if (rowEl.classList.contains('is-removing')) return;

    const itemIndex = activeList.findIndex((item) => item.id === id);
    if (itemIndex === -1) return;

    const targetItem = activeList[itemIndex];
    adjustCategoryWeight(targetItem.category || targetItem.context, 0.6);

    rowEl.classList.add('is-removing');
    showPraiseToast();

    window.setTimeout(() => {
      const idx = activeList.findIndex((item) => item.id === id);
      if (idx === -1) return;

      const [completedItem] = activeList.splice(idx, 1);
      completedList.unshift(completedItem);
      saveLists();
      updateListCounter();

      if (currentView === 'list') {
        renderListView();
      }
    }, ROW_REMOVE_MS);
  }

  function handleRemoveActiveItem(id, rowEl) {
    if (rowEl.classList.contains('is-removing')) return;

    const targetItem = activeList.find((item) => item.id === id);
    if (targetItem) {
      adjustCategoryWeight(targetItem.category || targetItem.context, -0.2);
    }

    rowEl.classList.add('is-removing');

    window.setTimeout(() => {
      activeList = activeList.filter((item) => item.id !== id);
      saveLists();
      updateListCounter();

      if (currentView === 'list') {
        renderListView();
      }
    }, ROW_REMOVE_MS);
  }

  // Toast logic
  function getRandomPraise() {
    if (PRAISE_PHRASES.length === 1) return PRAISE_PHRASES[0];

    let index;
    do {
      index = Math.floor(Math.random() * PRAISE_PHRASES.length);
    } while (index === lastPraiseIndex);

    lastPraiseIndex = index;
    return PRAISE_PHRASES[index];
  }

  function showPraiseToast() {
    if (toastTimer) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }

    toastTextEl.textContent = getRandomPraise();

    toastProgressEl.classList.remove('is-running');
    void toastProgressEl.offsetWidth;

    toastEl.classList.add('is-visible');
    toastEl.setAttribute('aria-hidden', 'false');
    toastProgressEl.classList.add('is-running');

    toastTimer = window.setTimeout(() => {
      toastEl.classList.remove('is-visible');
      toastEl.setAttribute('aria-hidden', 'true');
      toastTimer = null;
    }, TOAST_DURATION_MS);
  }

  // Event listeners
  takeBtn.addEventListener('click', handleTakeIdea);
  nextBtn.addEventListener('click', () => {
    if (!isTaking) showNextIdea({ isSkip: true });
  });

  logoLink.addEventListener('click', (event) => {
    event.preventDefault();
    setView('main');
  });

  listLink.addEventListener('click', (event) => {
    event.preventDefault();
    setView('list');
  });

  allLink.addEventListener('click', (event) => {
    event.preventDefault();
  });

  document.addEventListener('keydown', (event) => {
    if (currentView !== 'main') return;
    if (event.code !== 'Space' || event.repeat) return;

    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || event.target?.isContentEditable) {
      return;
    }

    event.preventDefault();
    if (!isTaking) showNextIdea({ isSkip: true });
  });

  // Init
  updateListCounter();
  currentIdea = getNextRecommendedIdea();
  renderIdea(currentIdea);
})();
