/* ==========================================================================
   UniOS — Motor Principal de la Aplicación (Adaptado a Node.js + Express)
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_KEY = 'unios_express_cache_v1';

  const KANBAN_COLS = [
    { id: 'por_hacer', label: 'Por hacer', color: 'var(--text-muted)' },
    { id: 'en_progreso', label: 'En progreso', color: 'var(--blue)' },
    { id: 'en_revision', label: 'En revisión', color: 'var(--amber)' },
    { id: 'entregado', label: 'Entregado', color: 'var(--green)' },
    { id: 'no_entregado', label: 'No Entregado', color: 'var(--red)' }
  ];

  const SUBJECT_COLORS = [
    '#6366f1', '#3b82f6', '#10b981', '#f59e0b',
    '#ef4444', '#ec4899', '#8b5cf6', '#14b8a6'
  ];

  const TEXT_EXTS = new Set([
    '.md', '.markdown', '.txt', '.c', '.h', '.cpp', '.hpp', '.py', '.java',
    '.js', '.ts', '.jsx', '.tsx', '.html', '.css', '.sql', '.json', '.xml',
    '.yaml', '.yml', '.sh', '.bat', '.csv', '.log'
  ]);

  let state = null;

  const ui = {
    calendarYear: new Date().getFullYear(),
    calendarMonth: new Date().getMonth(),
    taskSearch: '',
    taskSubjectFilter: 'all',
    globalTaskMode: 'kanban',
    listSortBy: 'smart',
    driveSource: 'internal', // 'browser_fs' | 'internal'
    browserDirHandles: new Map(),
    browserTrees: new Map(),
    expandedFolders: new Set(),
    activeFolderPath: '',
    activeNoteId: null,
    activeDiskFile: null,
    editorMode: 'split',
    whatIfGrades: {},
    dragTaskId: null
  };

  const pomo = {
    focusMinutes: 25,
    breakMinutes: 5,
    phase: 'focus',
    secondsLeft: 25 * 60,
    running: false,
    intervalId: null,
    subjectId: ''
  };

  // ========================================================================
  // Utilidades generales
  // ========================================================================
  function uid(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function todayIso(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatDateShort(iso) {
    if (!iso) return 'Sin fecha';
    const parts = iso.split('-');
    if (parts.length !== 3) return iso;
    const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const mIdx = parseInt(parts[1], 10) - 1;
    return `${parseInt(parts[2], 10)} ${months[mIdx] || parts[1]}`;
  }

  function daysUntil(iso) {
    if (!iso) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return null;
    const target = new Date(y, m - 1, d);
    return Math.round((target - today) / (1000 * 60 * 60 * 24));
  }

  function syncOverdueTasks() {
    if (!state || !Array.isArray(state.tareas)) return false;
    let changed = false;
    for (const t of state.tareas) {
      const d = daysUntil(t.fecha_limite);
      const hasGrade = t.calificacion !== null && t.calificacion !== '' && !Number.isNaN(Number(t.calificacion));
      if (!hasGrade && t.estado_kanban !== 'entregado' && d !== null && d < 0 && t.estado_kanban !== 'no_entregado') {
        t.estado_kanban = 'no_entregado';
        changed = true;
      }
    }
    return changed;
  }

  function round2(n) {
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }

  function toast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s';
      setTimeout(() => el.remove(), 220);
    }, 3000);
  }

  function playChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + i * 0.14 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.14 + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.14);
        osc.stop(ctx.currentTime + i * 0.14 + 0.5);
      });
    } catch {
      // Audio no disponible
    }
  }

  // ========================================================================
  // Sincronización de Estado con Express (/api/state) + Caché Local
  // ========================================================================
  function createEmptyData() {
    return {
      settings: {
        theme: state?.settings?.theme || 'dark',
        activeView: 'dashboard',
        activeSubjectId: null,
        activeSubjectTab: 'drive',
        canvasConfig: state?.settings?.canvasConfig || {
          canvasUrl: 'https://universidadeuropea.instructure.com',
          token: ''
        }
      },
      asignaturas: [],
      bloques_evaluacion: [],
      tareas: [],
      sesiones_asistencia: [],
      apuntes: [],
      sesiones_pomodoro: []
    };
  }

  function normalizeState(raw) {
    const base = createEmptyData();
    if (!raw || typeof raw !== 'object') return base;
    return {
      settings: { ...base.settings, ...(raw.settings || {}) },
      asignaturas: Array.isArray(raw.asignaturas) ? raw.asignaturas : [],
      bloques_evaluacion: Array.isArray(raw.bloques_evaluacion) ? raw.bloques_evaluacion : [],
      tareas: Array.isArray(raw.tareas) ? raw.tareas : [],
      sesiones_asistencia: Array.isArray(raw.sesiones_asistencia) ? raw.sesiones_asistencia : [],
      apuntes: Array.isArray(raw.apuntes) ? raw.apuntes : [],
      sesiones_pomodoro: Array.isArray(raw.sesiones_pomodoro) ? raw.sesiones_pomodoro : []
    };
  }

  async function loadState() {
    let loaded = null;
    try {
      const cached = localStorage.getItem(STORAGE_KEY);
      if (cached) {
        loaded = JSON.parse(cached);
        // Sincronizar con el servidor Express
        await fetch('/api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(loaded)
        });
      }
    } catch {
      loaded = null;
    }

    if (!loaded) {
      const res = await fetch('/api/state');
      loaded = await res.json();
    }

    state = normalizeState(loaded);
    syncOverdueTasks();
    saveState();
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore
    }
    fetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state)
    }).catch(() => { });
  }

  // ========================================================================
  // Cálculos Académicos: Notas, Asistencia y Prioridad Inteligente
  // ========================================================================
  function getSubject(id) {
    return state.asignaturas.find(a => a.id === id) || null;
  }

  function computeSubjectGrades(subjectId, whatIfMap = null) {
    const subject = getSubject(subjectId);
    const blocks = state.bloques_evaluacion.filter(b => b.asignatura_id === subjectId);
    const tasks = state.tareas.filter(t => t.asignatura_id === subjectId);

    let totalWeight = 0;
    let completedWeight = 0;
    let accumulatedPoints = 0;
    const blockingFailures = [];

    const blockDetails = blocks.map(b => {
      const weight = Number(b.peso_pct) || 0;
      totalWeight += weight;

      const linkedTasks = tasks.filter(t => t.bloque_id === b.id);
      const gradedTasks = linkedTasks.filter(t => t.calificacion !== null && t.calificacion !== '' && !Number.isNaN(Number(t.calificacion)));

      let avg = null;
      let isSimulated = false;
      if (gradedTasks.length > 0) {
        const sum = gradedTasks.reduce((acc, t) => acc + Number(t.calificacion), 0);
        avg = sum / gradedTasks.length;
      } else if (whatIfMap && whatIfMap[b.id] !== undefined && whatIfMap[b.id] !== '') {
        const simVal = Number(whatIfMap[b.id]);
        if (!Number.isNaN(simVal)) {
          avg = Math.max(0, Math.min(10, simVal));
          isSimulated = true;
        }
      }

      const minReq = b.nota_minima_bloque !== null && b.nota_minima_bloque !== '' ? Number(b.nota_minima_bloque) : null;
      const failsMin = avg !== null && minReq !== null && avg < minReq;

      if (avg !== null) {
        completedWeight += weight;
        accumulatedPoints += avg * (weight / 100);
        if (failsMin) {
          blockingFailures.push({ blockName: b.nombre, avg, minReq });
        }
      }

      return {
        block: b,
        weight,
        minReq,
        linkedTasks,
        gradedTasks,
        avg,
        isSimulated,
        failsMin,
        contribution: avg !== null ? avg * (weight / 100) : 0
      };
    });

    const target = subject ? Number(subject.nota_objetivo || 5.0) : 5.0;
    const currentAvg = completedWeight > 0 ? accumulatedPoints / (completedWeight / 100) : null;
    const remainingWeight = Math.max(0, round2(totalWeight - completedWeight));

    function calcNeeded(goal) {
      if (totalWeight <= 0) return { status: 'no_blocks', text: 'Sin bloques' };
      if (remainingWeight <= 0) {
        const passedGoal = accumulatedPoints >= goal && blockingFailures.length === 0;
        return {
          status: passedGoal ? 'achieved' : 'missed',
          needed: null,
          text: passedGoal
            ? `Conseguido (${round2(accumulatedPoints).toFixed(2)})`
            : blockingFailures.length > 0
              ? `Bloqueado (< mínimo)`
              : `Final: ${round2(accumulatedPoints).toFixed(2)}`
        };
      }
      const needed = (goal - accumulatedPoints) / (remainingWeight / 100);
      if (needed <= 0) {
        return { status: 'secured', needed: 0, text: '0.00 (Asegurado)' };
      }
      if (needed > 10) {
        return { status: 'impossible', needed: round2(needed), text: `${round2(needed).toFixed(2)} (> 10)` };
      }
      return { status: 'possible', needed: round2(needed), text: `${round2(needed).toFixed(2)} / 10` };
    }

    return {
      totalWeight: round2(totalWeight),
      completedWeight: round2(completedWeight),
      remainingWeight,
      accumulatedPoints: round2(accumulatedPoints),
      currentAvg: currentAvg !== null ? round2(currentAvg) : null,
      blockingFailures,
      neededForPass: calcNeeded(5.0),
      neededForTarget: calcNeeded(target),
      target,
      blockDetails
    };
  }

  function computeSubjectAttendance(subjectId) {
    const subject = getSubject(subjectId);
    const minPct = subject ? Number(subject.min_asistencia_pct || 80) : 80;
    const plannedTotal = subject && subject.total_clases_curso ? Number(subject.total_clases_curso) : null;

    const sessions = state.sesiones_asistencia
      .filter(s => s.asignatura_id === subjectId)
      .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));

    const total = sessions.length;
    const attended = sessions.filter(s => Boolean(s.asistio)).length;
    const missed = total - attended;
    const pct = total > 0 ? round2((attended / total) * 100) : 100;

    let status = 'green';
    if (total > 0) {
      if (pct < minPct) status = 'red';
      else if (pct < minPct + 5) status = 'amber';
    }

    let advice = '';
    let canMissMore = null;

    if (plannedTotal && plannedTotal > 0) {
      const maxAbsences = Math.floor(plannedTotal * (1 - minPct / 100));
      canMissMore = maxAbsences - missed;
      if (canMissMore > 0) {
        advice = `Puedes faltar a ${canMissMore} clase${canMissMore === 1 ? '' : 's'} más de las ${plannedTotal} previstas.`;
      } else if (canMissMore === 0) {
        advice = `Límite exacto alcanzado (${missed}/${maxAbsences} faltas). No faltes más.`;
      } else {
        advice = `Has superado el máximo de faltas (${missed}/${maxAbsences}). Riesgo de perder evaluación continua.`;
      }
    } else if (total === 0) {
      advice = 'Registra tu primera sesión en 1 clic para calcular tu margen de faltas.';
    } else if (pct >= minPct && minPct > 0) {
      canMissMore = Math.floor((100 * attended - minPct * total) / minPct);
      advice = canMissMore > 0
        ? `Puedes faltar a ${canMissMore} clase${canMissMore === 1 ? '' : 's'} seguida${canMissMore === 1 ? '' : 's'} sin bajar del ${minPct}%.`
        : `Margen 0: si faltas a la próxima clase bajarás del ${minPct}%.`;
    } else {
      const needAttend = minPct < 100
        ? Math.ceil((minPct * total - 100 * attended) / (100 - minPct))
        : Infinity;
      advice = Number.isFinite(needAttend)
        ? `Por debajo del ${minPct}%: necesitas asistir a ${needAttend} clase${needAttend === 1 ? '' : 's'} seguidas para recuperarlo.`
        : `Por debajo del mínimo (${minPct}%).`;
    }

    return { sessions, total, attended, missed, pct, minPct, plannedTotal, status, canMissMore, advice };
  }

  function computeTaskPriorityScore(task) {
    if (task.estado_kanban === 'entregado') return -9999;
    let score = 0;
    const d = daysUntil(task.fecha_limite);
    if (d !== null) {
      if (d < 0) score += 200 + Math.abs(d) * 5;
      else if (d === 0) score += 160;
      else score += Math.max(0, 120 - d * 5);
    } else {
      score += 10;
    }

    if (task.bloque_id) {
      const blk = state.bloques_evaluacion.find(b => b.id === task.bloque_id);
      if (blk) score += Number(blk.peso_pct || 0) * 1.4;
    }

    if (task.prioridad === 'alta') score += 35;
    else if (task.prioridad === 'media') score += 15;

    return Math.round(score);
  }

  function getDueBadge(task) {
    if (!task.fecha_limite) return `<span class="badge badge-neutral">Sin fecha</span>`;
    if (task.estado_kanban === 'entregado') {
      return `<span class="badge badge-green">✓ ${formatDateShort(task.fecha_limite)}</span>`;
    }
    const d = daysUntil(task.fecha_limite);
    if (d < 0) return `<span class="badge badge-red">Vencida (${Math.abs(d)}d)</span>`;
    if (d === 0) return `<span class="badge badge-red">Hoy</span>`;
    if (d <= 3) return `<span class="badge badge-amber">En ${d}d (${formatDateShort(task.fecha_limite)})</span>`;
    return `<span class="badge badge-neutral">${formatDateShort(task.fecha_limite)}</span>`;
  }

  // ========================================================================
  // Renderizador Markdown Seguro con Bloques de Código y Tablas
  // ========================================================================
  function renderMarkdown(md) {
    if (!md) return '<div class="empty-state"><p>Nota vacía. Empieza a escribir Markdown a la izquierda.</p></div>';

    const codeBlocks = [];
    let src = String(md).replace(/\r\n/g, '\n');

    src = src.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
      const idx = codeBlocks.length;
      const langTag = lang ? `<span class="code-lang-tag">${escapeHtml(lang)}</span>` : '';
      codeBlocks.push(`<pre>${langTag}<code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`);
      return `@@CODEBLOCK_${idx}@@`;
    });

    const lines = src.split('\n');
    const out = [];
    let i = 0;

    function formatInline(text) {
      let s = escapeHtml(text);
      s = s.replace(/`([^`]+)`/g, (_m, c) => `<code>${c}</code>`);
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
      s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
      return s;
    }

    while (i < lines.length) {
      const line = lines[i];

      if (/^@@CODEBLOCK_(\d+)@@$/.test(line.trim())) {
        const idx = Number(line.trim().match(/^@@CODEBLOCK_(\d+)@@$/)[1]);
        out.push(codeBlocks[idx]);
        i++;
        continue;
      }

      if (!line.trim()) {
        i++;
        continue;
      }

      if (/^---+$/.test(line.trim()) || /^\*\*\*+$/.test(line.trim())) {
        out.push('<hr />');
        i++;
        continue;
      }

      const hMatch = line.match(/^(#{1,3})\s+(.*)$/);
      if (hMatch) {
        const level = hMatch[1].length;
        out.push(`<h${level}>${formatInline(hMatch[2])}</h${level}>`);
        i++;
        continue;
      }

      if (line.startsWith('>')) {
        const quoteLines = [];
        while (i < lines.length && lines[i].startsWith('>')) {
          quoteLines.push(formatInline(lines[i].replace(/^>\s?/, '')));
          i++;
        }
        out.push(`<blockquote>${quoteLines.join('<br />')}</blockquote>`);
        continue;
      }

      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*[-:]+[-|\s:]*$/.test(lines[i + 1])) {
        const splitRow = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
        const headers = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
          rows.push(splitRow(lines[i]));
          i++;
        }
        let html = '<table><thead><tr>';
        headers.forEach(h => { html += `<th>${formatInline(h)}</th>`; });
        html += '</tr></thead><tbody>';
        rows.forEach(r => {
          html += '<tr>';
          headers.forEach((_, idx) => { html += `<td>${formatInline(r[idx] || '')}</td>`; });
          html += '</tr>';
        });
        html += '</tbody></table>';
        out.push(html);
        continue;
      }

      if (/^\s*[-*]\s+/.test(line)) {
        out.push('<ul>');
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          let item = lines[i].replace(/^\s*[-*]\s+/, '');
          if (/^\[x\]\s+/i.test(item)) {
            item = `☑ ${formatInline(item.replace(/^\[x\]\s+/i, ''))}`;
          } else if (/^\[\s\]\s+/.test(item)) {
            item = `☐ ${formatInline(item.replace(/^\[\s\]\s+/, ''))}`;
          } else {
            item = formatInline(item);
          }
          out.push(`<li>${item}</li>`);
          i++;
        }
        out.push('</ul>');
        continue;
      }

      if (/^\s*\d+\.\s+/.test(line)) {
        out.push('<ol>');
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const item = lines[i].replace(/^\s*\d+\.\s+/, '');
          out.push(`<li>${formatInline(item)}</li>`);
          i++;
        }
        out.push('</ol>');
        continue;
      }

      const para = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^(#{1,3})\s+/.test(lines[i]) &&
        !lines[i].startsWith('>') &&
        !/^\s*[-*]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !/^@@CODEBLOCK_(\d+)@@$/.test(lines[i].trim())
      ) {
        para.push(formatInline(lines[i]));
        i++;
      }
      out.push(`<p>${para.join(' ')}</p>`);
    }

    return out.join('\n');
  }

  // ========================================================================
  // Navegación y Renderizado Global
  // ========================================================================
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.settings.theme || 'dark');
    const btn = document.getElementById('btnToggleTheme');
    if (btn) btn.textContent = state.settings.theme === 'light' ? 'Oscuro' : 'Claro';
  }

  function navigate(view, subjectId = null, subjectTab = null) {
    state.settings.activeView = view;
    if (view === 'subject') {
      state.settings.activeSubjectId = subjectId;
      if (subjectTab) state.settings.activeSubjectTab = subjectTab;
      ui.activeDiskFile = null;
      ui.activeNoteId = null;
      ui.activeFolderPath = '';
      ui.expandedFolders.clear();
      ui.whatIfGrades = {};
    } else {
      state.settings.activeSubjectId = null;
    }
    saveState();
    renderAll();
  }

  function renderSidebar() {
    const pendingCount = state.tareas.filter(t => t.estado_kanban !== 'entregado').length;
    document.getElementById('countPendingTasks').textContent = pendingCount;

    document.querySelectorAll('.sidebar .nav-item[data-view]').forEach(btn => {
      const isMatch = btn.dataset.view === state.settings.activeView;
      btn.classList.toggle('active', isMatch);
    });

    const container = document.getElementById('sidebarSubjects');
    if (state.asignaturas.length === 0) {
      container.innerHTML = `<div style="padding:10px;font-size:12px;color:var(--text-muted);">Sin asignaturas aún. Pulsa + para crear una.</div>`;
      return;
    }

    container.innerHTML = state.asignaturas.map(asig => {
      const isActive = state.settings.activeView === 'subject' && state.settings.activeSubjectId === asig.id;
      const pending = state.tareas.filter(t => t.asignatura_id === asig.id && t.estado_kanban !== 'entregado').length;
      return `
        <button class="nav-item ${isActive ? 'active' : ''}" data-subject-id="${escapeHtml(asig.id)}">
          <span class="subject-dot" style="background:${escapeHtml(asig.color_hex)}"></span>
          <span class="nav-label" title="${escapeHtml(asig.nombre)}">${escapeHtml(asig.nombre)}</span>
          ${pending > 0 ? `<span class="nav-count">${pending}</span>` : ''}
        </button>
      `;
    }).join('');

    container.querySelectorAll('[data-subject-id]').forEach(btn => {
      btn.addEventListener('click', () => navigate('subject', btn.dataset.subjectId));
    });
  }

  async function renderAll() {
    applyTheme();
    renderSidebar();
    updatePomoUi();

    const view = state.settings.activeView;
    const subjectHeaderMount = document.getElementById('subjectHeaderMount');
    const topbarTitle = document.getElementById('topbarTitle');
    const topbarSubtitle = document.getElementById('topbarSubtitle');
    const topbarActions = document.getElementById('topbarActions');
    const mainContent = document.getElementById('mainContent');

    subjectHeaderMount.innerHTML = '';

    if (view === 'dashboard') {
      topbarTitle.textContent = 'Dashboard General';
      topbarSubtitle.textContent = 'Resumen académico, entregas próximas y alertas en tiempo real';
      topbarActions.innerHTML = `
        <button class="btn btn-sm" id="btnTopNewSubject">+ Asignatura</button>
        <button class="btn btn-primary btn-sm" id="btnTopNewTask">+ Nueva Entrega</button>
      `;
      document.getElementById('btnTopNewSubject').onclick = () => openSubjectModal();
      document.getElementById('btnTopNewTask').onclick = () => openTaskModal();
      renderDashboard(mainContent);
    } else if (view === 'kanban') {
      topbarTitle.textContent = 'Motor de Tareas y Entregas';
      topbarSubtitle.textContent = 'Fuente única sincronizada entre Kanban, Lista priorizada y Calendario';
      topbarActions.innerHTML = `
        <button class="btn btn-primary btn-sm" id="btnTopNewTask">+ Nueva Entrega</button>
      `;
      document.getElementById('btnTopNewTask').onclick = () => openTaskModal();
      renderTasksWorkspace(mainContent, null, ui.globalTaskMode);
    } else if (view === 'calendar') {
      topbarTitle.textContent = 'Calendario Académico';
      topbarSubtitle.textContent = 'Haz clic en cualquier día para crear una entrega o sincroniza tus tareas desde Canvas UE';
      topbarActions.innerHTML = `
        <button class="btn btn-sm" id="btnSyncCanvas">🔄 Sincronizar Canvas UE</button>
        <button class="btn btn-primary btn-sm" id="btnTopNewTask">+ Nueva Entrega</button>
      `;
      document.getElementById('btnSyncCanvas').onclick = () => openCanvasSyncModal();
      document.getElementById('btnTopNewTask').onclick = () => openTaskModal();
      renderCalendar(mainContent, null);
    } else if (view === 'grades') {
      topbarTitle.textContent = 'Resumen de Notas Ponderadas';
      topbarSubtitle.textContent = 'Media acumulada y nota necesaria en lo restante por asignatura';
      topbarActions.innerHTML = `
        <button class="btn btn-sm" id="btnTopNewSubject">+ Asignatura</button>
      `;
      document.getElementById('btnTopNewSubject').onclick = () => openSubjectModal();
      renderGlobalGrades(mainContent);
    } else if (view === 'pomodoro') {
      topbarTitle.textContent = 'Temporizador Pomodoro';
      topbarSubtitle.textContent = 'Registra sesiones de concentración vinculadas a tus asignaturas';
      topbarActions.innerHTML = '';
      renderPomodoroView(mainContent);
    } else if (view === 'subject') {
      const subject = getSubject(state.settings.activeSubjectId);
      if (!subject) {
        navigate('dashboard');
        return;
      }
      topbarTitle.innerHTML = `<span style="display:inline-flex;align-items:center;gap:9px;"><span class="subject-dot" style="background:${escapeHtml(subject.color_hex)};width:12px;height:12px;"></span>${escapeHtml(subject.nombre)}</span>`;
      topbarSubtitle.textContent = [subject.codigo, subject.profesor, subject.creditos ? `${subject.creditos} ECTS` : ''].filter(Boolean).join(' · ') || 'Espacio de asignatura';
      topbarActions.innerHTML = `
        <button class="btn btn-sm" id="btnEditSubject">Configurar</button>
        <button class="btn btn-primary btn-sm" id="btnTopNewTask">+ Entrega</button>
      `;
      document.getElementById('btnEditSubject').onclick = () => openSubjectModal(subject.id);
      document.getElementById('btnTopNewTask').onclick = () => openTaskModal({ asignatura_id: subject.id });
      await renderSubjectView(subject, subjectHeaderMount, mainContent);
    }
  }

  // ========================================================================
  // Vista 1: Dashboard General
  // ========================================================================
  function renderDashboard(container) {
    const subjects = state.asignaturas;

    let weightedSum = 0;
    let weightedCredits = 0;
    const alerts = [];

    subjects.forEach(s => {
      const g = computeSubjectGrades(s.id);
      if (g.currentAvg !== null) {
        const cr = Number(s.creditos || 6);
        weightedSum += g.currentAvg * cr;
        weightedCredits += cr;
      }
      if (g.blockingFailures.length > 0) {
        alerts.push({
          level: 'red',
          text: `<strong>${escapeHtml(s.nombre)}:</strong> nota por debajo del mínimo obligatorio en ${escapeHtml(g.blockingFailures[0].blockName)} (${g.blockingFailures[0].avg.toFixed(2)} &lt; ${g.blockingFailures[0].minReq}).`
        });
      }
      if (g.totalWeight > 0 && Math.abs(g.totalWeight - 100) > 0.01) {
        alerts.push({
          level: 'amber',
          text: `<strong>${escapeHtml(s.nombre)}:</strong> los bloques de evaluación suman ${g.totalWeight}% (deberían sumar 100%).`
        });
      }
      const att = computeSubjectAttendance(s.id);
      if (att.total > 0 && att.status === 'red') {
        alerts.push({
          level: 'red',
          text: `<strong>Asistencia baja en ${escapeHtml(s.nombre)}:</strong> ${att.pct}% (mínimo exigido ${att.minPct}%).`
        });
      }
    });

    const overdueTasks = state.tareas.filter(t => t.estado_kanban !== 'entregado' && daysUntil(t.fecha_limite) !== null && daysUntil(t.fecha_limite) < 0);
    if (overdueTasks.length > 0) {
      alerts.push({
        level: 'red',
        text: `Tienes <strong>${overdueTasks.length}</strong> entrega${overdueTasks.length === 1 ? '' : 's'} con fecha límite vencida.`
      });
    }

    const globalAvg = weightedCredits > 0 ? round2(weightedSum / weightedCredits) : null;
    const upcoming7 = state.tareas
      .filter(t => {
        if (t.estado_kanban === 'entregado') return false;
        const d = daysUntil(t.fecha_limite);
        return d !== null && d <= 7;
      })
      .sort((a, b) => (a.fecha_limite || '').localeCompare(b.fecha_limite || ''));

    const totalPomoMin = state.sesiones_pomodoro.reduce((acc, s) => acc + Number(s.minutos || 0), 0);
    const attSubjects = subjects.map(s => computeSubjectAttendance(s.id)).filter(a => a.total > 0);
    const avgAtt = attSubjects.length > 0 ? round2(attSubjects.reduce((a, b) => a + b.pct, 0) / attSubjects.length) : null;

    container.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Nota media actual</div>
          <div class="kpi-value" style="color:${globalAvg !== null && globalAvg >= 5 ? 'var(--green)' : 'var(--text-primary)'}">
            ${globalAvg !== null ? globalAvg.toFixed(2) : '—'}
          </div>
          <div class="kpi-sub">${subjects.length} asignatura${subjects.length === 1 ? '' : 's'} activa${subjects.length === 1 ? '' : 's'}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Entregas (próx. 7 días / vencidas)</div>
          <div class="kpi-value" style="color:${upcoming7.length > 0 ? 'var(--amber)' : 'var(--green)'}">${upcoming7.length}</div>
          <div class="kpi-sub">${state.tareas.filter(t => t.estado_kanban !== 'entregado').length} pendientes en total</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Asistencia media</div>
          <div class="kpi-value" style="color:${avgAtt !== null && avgAtt < 80 ? 'var(--red)' : 'var(--green)'}">
            ${avgAtt !== null ? `${avgAtt}%` : '—'}
          </div>
          <div class="kpi-sub">${alerts.filter(a => a.level === 'red').length} alerta${alerts.filter(a => a.level === 'red').length === 1 ? '' : 's'} crítica${alerts.filter(a => a.level === 'red').length === 1 ? '' : 's'}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Tiempo de estudio (Pomodoro)</div>
          <div class="kpi-value" style="color:var(--accent)">${Math.floor(totalPomoMin / 60)}h ${totalPomoMin % 60}m</div>
          <div class="kpi-sub">${state.sesiones_pomodoro.length} sesiones registradas</div>
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:20px;">
        <div class="card">
          <div class="card-header">
            <div class="card-title">Próximas entregas prioritarias</div>
            <button class="btn btn-ghost btn-sm" id="dashGoKanban">Ver Kanban →</button>
          </div>
          ${upcoming7.length === 0 ? `
            <div class="empty-state">
              <p>No tienes entregas pendientes para los próximos 7 días.</p>
            </div>
          ` : upcoming7.slice(0, 6).map(t => {
      const sub = getSubject(t.asignatura_id);
      const blk = t.bloque_id ? state.bloques_evaluacion.find(b => b.id === t.bloque_id) : null;
      return `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);">
                <div style="min-width:0;">
                  <div style="font-weight:600;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(t.titulo)}</div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
                    ${sub ? `<span class="badge badge-neutral"><span class="subject-dot" style="background:${escapeHtml(sub.color_hex)}"></span>${escapeHtml(sub.nombre)}</span>` : ''}
                    ${blk ? `<span class="badge badge-blue">${escapeHtml(blk.nombre)} (${blk.peso_pct}%)</span>` : ''}
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                  ${getDueBadge(t)}
                  <button class="btn btn-xs btn-success" data-complete-task="${escapeHtml(t.id)}" title="Marcar como entregada">✓</button>
                </div>
              </div>
            `;
    }).join('')}
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title">Alertas académicas</div>
          </div>
          ${alerts.length === 0 ? `
            <div class="alert-box alert-green">
              <span>✓ Todo al día: no tienes alertas de asistencia, bloqueos ni entregas vencidas.</span>
            </div>
          ` : alerts.map(a => `<div class="alert-box alert-${a.level}"><span>${a.text}</span></div>`).join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title">Tus Asignaturas</div>
          <button class="btn btn-sm" id="dashAddSubj">+ Añadir asignatura</button>
        </div>
        ${subjects.length === 0 ? `
          <div class="empty-state">
            <p>Aún no has creado ninguna asignatura. Crea la primera para empezar.</p>
            <button class="btn btn-primary" id="dashEmptyAdd">+ Crear asignatura</button>
          </div>
        ` : `
          <div class="grid-3">
            ${subjects.map(s => {
      const g = computeSubjectGrades(s.id);
      const att = computeSubjectAttendance(s.id);
      const pending = state.tareas.filter(t => t.asignatura_id === s.id && t.estado_kanban !== 'entregado').length;
      return `
                <div class="card" style="padding:15px;border-top:3px solid ${escapeHtml(s.color_hex)};cursor:pointer;" data-open-subject="${escapeHtml(s.id)}">
                  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:10px;">
                    <div>
                      <div style="font-weight:700;font-size:14.5px;">${escapeHtml(s.nombre)}</div>
                      <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(s.codigo || 'Sin código')} · ${pending} pendiente${pending === 1 ? '' : 's'}</div>
                    </div>
                    <span class="badge badge-${att.status}">${att.total > 0 ? `${att.pct}% asist.` : 'Sin reg.'}</span>
                  </div>
                  <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:6px;">
                    <span style="color:var(--text-secondary);">Nota media actual:</span>
                    <strong>${g.currentAvg !== null ? g.currentAvg.toFixed(2) : '—'}</strong>
                  </div>
                  <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:10px;">
                    <span style="color:var(--text-secondary);">Para aprobar (5.0):</span>
                    <strong style="color:${g.neededForPass.status === 'impossible' ? 'var(--red)' : 'var(--accent)'}">${escapeHtml(g.neededForPass.text)}</strong>
                  </div>
                  <div class="progress-track">
                    <div class="progress-fill" style="width:${Math.min(100, g.completedWeight)}%;background:${escapeHtml(s.color_hex)};"></div>
                  </div>
                  <div style="font-size:11px;color:var(--text-muted);margin-top:5px;">Evaluado: ${g.completedWeight}% de ${g.totalWeight}%</div>
                </div>
              `;
    }).join('')}
          </div>
        `}
      </div>
    `;

    const goKanban = document.getElementById('dashGoKanban');
    if (goKanban) goKanban.onclick = () => navigate('kanban');
    const addSubj = document.getElementById('dashAddSubj');
    if (addSubj) addSubj.onclick = () => openSubjectModal();
    const emptyAdd = document.getElementById('dashEmptyAdd');
    if (emptyAdd) emptyAdd.onclick = () => openSubjectModal();

    container.querySelectorAll('[data-open-subject]').forEach(card => {
      card.addEventListener('click', () => navigate('subject', card.dataset.openSubject));
    });
    container.querySelectorAll('[data-complete-task]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const t = state.tareas.find(x => x.id === btn.dataset.completeTask);
        if (t) {
          t.estado_kanban = 'entregado';
          saveState();
          toast('Entrega marcada como completada', 'success');
          renderAll();
        }
      });
    });
  }

  // ========================================================================
  // Vista 2: Motor Unificado de Tareas (Kanban + Lista Priorizada)
  // ========================================================================
  function renderTasksWorkspace(container, subjectId = null, mode = 'kanban') {
    let tasks = state.tareas.slice();
    if (subjectId) {
      tasks = tasks.filter(t => t.asignatura_id === subjectId);
    } else if (ui.taskSubjectFilter !== 'all') {
      tasks = tasks.filter(t => t.asignatura_id === ui.taskSubjectFilter);
    }

    if (ui.taskSearch.trim()) {
      const q = ui.taskSearch.trim().toLowerCase();
      tasks = tasks.filter(t =>
        t.titulo.toLowerCase().includes(q) ||
        (t.descripcion || '').toLowerCase().includes(q)
      );
    }

    const filterBarHtml = `
      <div class="filter-bar">
        <div class="filter-group">
          <input type="text" class="input" id="taskSearchInput" placeholder="Buscar entrega o examen..." value="${escapeHtml(ui.taskSearch)}" style="width:230px;" />
          ${!subjectId ? `
            <select class="select" id="taskSubjectFilterSelect" style="width:210px;">
              <option value="all">Todas las asignaturas</option>
              ${state.asignaturas.map(a => `<option value="${escapeHtml(a.id)}" ${ui.taskSubjectFilter === a.id ? 'selected' : ''}>${escapeHtml(a.nombre)}</option>`).join('')}
            </select>
          ` : ''}
          ${mode === 'list' ? `
            <select class="select" id="taskSortSelect" style="width:210px;">
              <option value="smart" ${ui.listSortBy === 'smart' ? 'selected' : ''}>Orden: Prioridad inteligente</option>
              <option value="date" ${ui.listSortBy === 'date' ? 'selected' : ''}>Orden: Fecha límite</option>
              <option value="weight" ${ui.listSortBy === 'weight' ? 'selected' : ''}>Orden: Impacto en nota (%)</option>
            </select>
          ` : ''}
        </div>
        ${!subjectId ? `
          <div class="filter-group">
            <button class="btn btn-sm ${mode === 'kanban' ? 'btn-primary' : ''}" id="btnSwitchKanban">Tablero Kanban</button>
            <button class="btn btn-sm ${mode === 'list' ? 'btn-primary' : ''}" id="btnSwitchList">Lista priorizada</button>
          </div>
        ` : ''}
      </div>
    `;

if (mode === 'kanban') {
      const visibleCols = KANBAN_COLS.filter(col =>
        col.id !== 'no_entregado' || tasks.some(t => t.estado_kanban === 'no_entregado')
      );

      const colsHtml = visibleCols.map((col, colIdx) => {
        const colTasks = tasks.filter(t => t.estado_kanban === col.id);
        return `
          <div class="kanban-col" data-kanban-col="${col.id}">
            <div class="kanban-col-header">
              <div class="kanban-col-title">
                <span style="width:9px;height:9px;border-radius:99px;background:${col.color};display:inline-block;"></span>
                ${col.label}
              </div>
              <span class="nav-count">${colTasks.length}</span>
            </div>
            <div class="kanban-cards">
              ${colTasks.length === 0 ? `<div style="font-size:12px;color:var(--text-muted);text-align:center;padding:24px 8px;">Arrastra aquí una tarjeta</div>` : ''}
              ${colTasks.map(t => {
                const sub = getSubject(t.asignatura_id);
                const blk = t.bloque_id ? state.bloques_evaluacion.find(b => b.id === t.bloque_id) : null;
                return `
                  <div class="kanban-card" draggable="true" data-task-id="${escapeHtml(t.id)}">
                    <div class="kanban-card-top">
                      <div class="kanban-card-title">${escapeHtml(t.titulo)}</div>
                      <button class="btn-icon-tiny" data-edit-task="${escapeHtml(t.id)}" title="Editar">✎</button>
                    </div>
                    ${t.descripcion ? `<div class="kanban-card-desc">${escapeHtml(t.descripcion)}</div>` : ''}
                    <div class="kanban-card-meta">
                      ${!subjectId && sub ? `<span class="badge badge-neutral"><span class="subject-dot" style="background:${escapeHtml(sub.color_hex)}"></span>${escapeHtml(sub.codigo || sub.nombre)}</span>` : ''}
                      ${getDueBadge(t)}
                      ${blk ? `<span class="badge badge-blue">${escapeHtml(blk.nombre)} · ${blk.peso_pct}%</span>` : ''}
                      ${t.calificacion !== null && t.calificacion !== '' ? `<span class="badge badge-green">Nota: ${Number(t.calificacion).toFixed(2)}</span>` : ''}
                    </div>
                    <div class="kanban-quick-move">
                      ${colIdx > 0 ? `<button class="btn btn-xs btn-ghost" data-move-task="${escapeHtml(t.id)}" data-move-to="${visibleCols[colIdx - 1].id}" title="Mover a ${visibleCols[colIdx - 1].label}">◀</button>` : ''}
                      <span style="flex:1;font-size:11px;color:var(--text-muted);align-self:center;">Prioridad ${t.prioridad}</span>
                      ${colIdx < visibleCols.length - 1 ? `<button class="btn btn-xs btn-ghost" data-move-task="${escapeHtml(t.id)}" data-move-to="${visibleCols[colIdx + 1].id}" title="Mover a ${visibleCols[colIdx + 1].label}">▶</button>` : ''}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
      }).join('');

      container.innerHTML = `${filterBarHtml}<div class="kanban-board">${colsHtml}</div>`;
    } else {
      const sorted = tasks.slice().sort((a, b) => {
        if (ui.listSortBy === 'date') {
          return (a.fecha_limite || '9999-12-31').localeCompare(b.fecha_limite || '9999-12-31');
        }
        if (ui.listSortBy === 'weight') {
          const wa = state.bloques_evaluacion.find(x => x.id === a.bloque_id)?.peso_pct || 0;
          const wb = state.bloques_evaluacion.find(x => x.id === b.bloque_id)?.peso_pct || 0;
          return wb - wa;
        }
        return computeTaskPriorityScore(b) - computeTaskPriorityScore(a);
      });

      container.innerHTML = `
        ${filterBarHtml}
        <div class="card" style="padding:0;overflow:hidden;">
          ${sorted.length === 0 ? `
            <div class="empty-state">
              <p>No hay entregas que coincidan con el filtro.</p>
              <button class="btn btn-primary btn-sm" id="listNewTask">+ Añadir entrega</button>
            </div>
          ` : `
            <table class="data-table">
              <thead>
                <tr>
                  <th>Entrega / Examen</th>
                  ${!subjectId ? '<th>Asignatura</th>' : ''}
                  <th>Bloque</th>
                  <th>Fecha límite</th>
                  <th>Estado</th>
                  <th>Nota</th>
                  <th style="text-align:right;">Acciones</th>
                </tr>
              </thead>
              <tbody>
                ${sorted.map(t => {
        const sub = getSubject(t.asignatura_id);
        const blk = t.bloque_id ? state.bloques_evaluacion.find(b => b.id === t.bloque_id) : null;
        return `
                    <tr>
                      <td>
                        <div style="font-weight:600;">${escapeHtml(t.titulo)}</div>
                        ${t.descripcion ? `<div style="font-size:12px;color:var(--text-muted);">${escapeHtml(t.descripcion)}</div>` : ''}
                      </td>
                      ${!subjectId ? `<td>${sub ? `<span class="badge badge-neutral"><span class="subject-dot" style="background:${escapeHtml(sub.color_hex)}"></span>${escapeHtml(sub.nombre)}</span>` : '—'}</td>` : ''}
                      <td>${blk ? `<span class="badge badge-blue">${escapeHtml(blk.nombre)} (${blk.peso_pct}%)</span>` : '<span style="color:var(--text-muted);">—</span>'}</td>
                      <td>${getDueBadge(t)}</td>
                      <td>
                        <select class="select" style="padding:4px 8px;font-size:12px;width:130px;" data-status-task="${escapeHtml(t.id)}">
                          ${KANBAN_COLS.map(c => `<option value="${c.id}" ${t.estado_kanban === c.id ? 'selected' : ''}>${c.label}</option>`).join('')}
                        </select>
                      </td>
                      <td>
                        <input type="number" step="0.1" min="0" max="10" class="input" style="width:76px;padding:4px 7px;font-size:12.5px;" placeholder="—" value="${t.calificacion !== null && t.calificacion !== '' ? t.calificacion : ''}" data-grade-task="${escapeHtml(t.id)}" />
                      </td>
                      <td style="text-align:right;white-space:nowrap;">
                        <button class="btn btn-xs" data-edit-task="${escapeHtml(t.id)}">Editar</button>
                        <button class="btn btn-xs btn-danger" data-del-task="${escapeHtml(t.id)}">✕</button>
                      </td>
                    </tr>
                  `;
      }).join('')}
              </tbody>
            </table>
          `}
        </div>
      `;
    }

    const searchEl = document.getElementById('taskSearchInput');
    if (searchEl) {
      searchEl.oninput = (e) => {
        ui.taskSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderTasksWorkspace(container, subjectId, mode);
        const nextEl = document.getElementById('taskSearchInput');
        if (nextEl) { nextEl.focus(); nextEl.setSelectionRange(pos, pos); }
      };
    }

    const subjFilterEl = document.getElementById('taskSubjectFilterSelect');
    if (subjFilterEl) {
      subjFilterEl.onchange = (e) => {
        ui.taskSubjectFilter = e.target.value;
        renderTasksWorkspace(container, subjectId, mode);
      };
    }

    const sortEl = document.getElementById('taskSortSelect');
    if (sortEl) {
      sortEl.onchange = (e) => {
        ui.listSortBy = e.target.value;
        renderTasksWorkspace(container, subjectId, mode);
      };
    }

    const btnSwK = document.getElementById('btnSwitchKanban');
    const btnSwL = document.getElementById('btnSwitchList');
    if (btnSwK) btnSwK.onclick = () => { ui.globalTaskMode = 'kanban'; renderTasksWorkspace(container, subjectId, 'kanban'); };
    if (btnSwL) btnSwL.onclick = () => { ui.globalTaskMode = 'list'; renderTasksWorkspace(container, subjectId, 'list'); };

    const listNewTask = document.getElementById('listNewTask');
    if (listNewTask) listNewTask.onclick = () => openTaskModal(subjectId ? { asignatura_id: subjectId } : {});

    container.querySelectorAll('[data-edit-task]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openTaskModal({ taskId: btn.dataset.editTask });
      });
    });

    container.querySelectorAll('[data-del-task]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.tareas = state.tareas.filter(t => t.id !== btn.dataset.delTask);
        saveState();
        toast('Entrega eliminada');
        renderAll();
      });
    });

    container.querySelectorAll('[data-status-task]').forEach(sel => {
      sel.addEventListener('change', () => {
        const t = state.tareas.find(x => x.id === sel.dataset.statusTask);
        if (t) {
          t.estado_kanban = sel.value;
          saveState();
          renderSidebar();
          toast('Estado actualizado');
        }
      });
    });

    container.querySelectorAll('[data-grade-task]').forEach(inp => {
      inp.addEventListener('change', () => {
        const t = state.tareas.find(x => x.id === inp.dataset.gradeTask);
        if (t) {
          const val = inp.value.trim();
          t.calificacion = val === '' ? null : Math.max(0, Math.min(10, Number(val)));
          if (t.calificacion !== null) t.estado_kanban = 'entregado';
          saveState();
          toast('Calificación guardada', 'success');
          renderAll();
        }
      });
    });

    container.querySelectorAll('[data-move-task]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const t = state.tareas.find(x => x.id === btn.dataset.moveTask);
        if (t) {
          t.estado_kanban = btn.dataset.moveTo;
          saveState();
          renderAll();
        }
      });
    });

    container.querySelectorAll('.kanban-card[draggable="true"]').forEach(card => {
      card.addEventListener('dragstart', (e) => {
        ui.dragTaskId = card.dataset.taskId;
        card.classList.add('dragging');
        if (e.dataTransfer) e.dataTransfer.setData('text/plain', card.dataset.taskId);
      });
      card.addEventListener('dragend', () => {
        ui.dragTaskId = null;
        card.classList.remove('dragging');
      });
    });

    container.querySelectorAll('.kanban-col').forEach(col => {
      col.addEventListener('dragover', (e) => {
        e.preventDefault();
        col.classList.add('drag-over');
      });
      col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
      col.addEventListener('drop', (e) => {
        e.preventDefault();
        col.classList.remove('drag-over');
        const id = ui.dragTaskId || (e.dataTransfer ? e.dataTransfer.getData('text/plain') : '');
        const t = state.tareas.find(x => x.id === id);
        if (t && t.estado_kanban !== col.dataset.kanbanCol) {
          t.estado_kanban = col.dataset.kanbanCol;
          saveState();
          renderAll();
        }
      });
    });
  }

  // ========================================================================
  // Vista 3: Calendario Mensual
  // ========================================================================
  function renderCalendar(container, subjectId = null) {
    const year = ui.calendarYear;
    const month = ui.calendarMonth;
    const monthNames = [
      'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
      'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
    ];
    const weekdays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

    const firstDay = new Date(year, month, 1);
    const startOffset = (firstDay.getDay() + 6) % 7;
    const gridStart = new Date(year, month, 1 - startOffset);
    const todayStr = todayIso();

    const tasks = state.tareas.filter(t => {
      if (!t.fecha_limite) return false;
      if (subjectId && t.asignatura_id !== subjectId) return false;
      return true;
    });

    const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const isOther = d.getMonth() !== month;
      const isToday = iso === todayStr;
      const dayTasks = tasks.filter(t => t.fecha_limite === iso);

      cells.push(`
        <div class="calendar-cell ${isOther ? 'other-month' : ''} ${isToday ? 'today' : ''}" data-cal-date="${iso}">
          <div class="calendar-day-num">
            <span>${d.getDate()}</span>
            <span style="font-size:10px;opacity:0.6;">+</span>
          </div>
          ${dayTasks.map(t => {
        const sub = getSubject(t.asignatura_id);
        const color = t.estado_kanban === 'no_entregado'
          ? 'var(--red)'
          : (sub ? sub.color_hex : 'var(--accent)');
        const sourcePrefix = t.source === 'canvas' ? '<span class="canvas-tag">C</span> ' : '';
        return `<div class="calendar-pill ${t.estado_kanban === 'entregado' ? 'done' : ''}" style="background:${escapeHtml(color)};" data-cal-task="${escapeHtml(t.id)}" title="${escapeHtml(t.titulo)}">${sourcePrefix}${escapeHtml(t.titulo)}</div>`;
      }).join('')}
        </div>
      `);
    }

    container.innerHTML = `
      <div class="calendar-controls">
        <div style="display:flex;align-items:center;gap:8px;">
          <button class="btn btn-sm" id="calPrev">◀</button>
          <button class="btn btn-sm" id="calToday">Hoy</button>
          <button class="btn btn-sm" id="calNext">▶</button>
          <h2 style="font-size:18px;font-weight:700;margin-left:8px;">${monthNames[month]} ${year}</h2>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${state.asignaturas.map(a => `<span class="badge badge-neutral"><span class="subject-dot" style="background:${escapeHtml(a.color_hex)}"></span>${escapeHtml(a.codigo || a.nombre)}</span>`).join('')}
        </div>
      </div>
      <div class="calendar-grid">
        ${weekdays.map(w => `<div class="calendar-weekday">${w}</div>`).join('')}
        ${cells.join('')}
      </div>
    `;

    document.getElementById('calPrev').onclick = () => {
      ui.calendarMonth -= 1;
      if (ui.calendarMonth < 0) { ui.calendarMonth = 11; ui.calendarYear -= 1; }
      renderCalendar(container, subjectId);
    };
    document.getElementById('calNext').onclick = () => {
      ui.calendarMonth += 1;
      if (ui.calendarMonth > 11) { ui.calendarMonth = 0; ui.calendarYear += 1; }
      renderCalendar(container, subjectId);
    };
    document.getElementById('calToday').onclick = () => {
      const now = new Date();
      ui.calendarYear = now.getFullYear();
      ui.calendarMonth = now.getMonth();
      renderCalendar(container, subjectId);
    };

    container.querySelectorAll('[data-cal-date]').forEach(cell => {
      cell.addEventListener('click', () => {
        openTaskModal({
          fecha_limite: cell.dataset.calDate,
          asignatura_id: subjectId || (state.asignaturas[0]?.id || '')
        });
      });
    });

    container.querySelectorAll('[data-cal-task]').forEach(pill => {
      pill.addEventListener('click', (e) => {
        e.stopPropagation();
        openTaskModal({ taskId: pill.dataset.calTask });
      });
    });
  }

  // ========================================================================
  // Vista 4: Resumen Global de Notas
  // ========================================================================
  function renderGlobalGrades(container) {
    if (state.asignaturas.length === 0) {
      container.innerHTML = `<div class="card"><div class="empty-state"><p>Crea primero una asignatura para calcular notas ponderadas.</p></div></div>`;
      return;
    }

    container.innerHTML = `
      <div class="card" style="padding:0;overflow:hidden;">
        <table class="data-table">
          <thead>
            <tr>
              <th>Asignatura</th>
              <th>Evaluado</th>
              <th>Puntos acumulados</th>
              <th>Media actual</th>
              <th>Necesario para 5.0</th>
              <th>Para objetivo</th>
              <th>Estado</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${state.asignaturas.map(s => {
      const g = computeSubjectGrades(s.id);
      const statusBadge = g.blockingFailures.length > 0
        ? `<span class="badge badge-red">Bloqueada (&lt; mín)</span>`
        : g.totalWeight !== 100
          ? `<span class="badge badge-amber">Pesos: ${g.totalWeight}%</span>`
          : `<span class="badge badge-green">OK</span>`;

      return `
                <tr>
                  <td>
                    <div style="display:flex;align-items:center;gap:8px;font-weight:600;">
                      <span class="subject-dot" style="background:${escapeHtml(s.color_hex)}"></span>
                      ${escapeHtml(s.nombre)}
                    </div>
                  </td>
                  <td>
                    <div style="width:110px;">
                      <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, g.completedWeight)}%;background:${escapeHtml(s.color_hex)}"></div></div>
                      <span style="font-size:11px;color:var(--text-muted);">${g.completedWeight}% / ${g.totalWeight}%</span>
                    </div>
                  </td>
                  <td><strong>${g.accumulatedPoints.toFixed(2)}</strong> / 10</td>
                  <td><strong>${g.currentAvg !== null ? g.currentAvg.toFixed(2) : '—'}</strong></td>
                  <td><strong style="color:${g.neededForPass.status === 'impossible' ? 'var(--red)' : 'var(--accent)'}">${escapeHtml(g.neededForPass.text)}</strong></td>
                  <td>${escapeHtml(g.neededForTarget.text)} <span style="font-size:11px;color:var(--text-muted);">(${g.target})</span></td>
                  <td>${statusBadge}</td>
                  <td style="text-align:right;">
                    <button class="btn btn-xs" data-open-grades="${escapeHtml(s.id)}">Abrir</button>
                  </td>
                </tr>
              `;
    }).join('')}
          </tbody>
        </table>
      </div>
    `;

    container.querySelectorAll('[data-open-grades]').forEach(btn => {
      btn.addEventListener('click', () => navigate('subject', btn.dataset.openGrades, 'grades'));
    });
  }

  // ========================================================================
  // Vista 5: Temporizador Pomodoro
  // ========================================================================
  function formatMmSs(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function updatePomoUi() {
    const pill = document.getElementById('sidebarPomoPill');
    const pillLabel = document.getElementById('sidebarPomoLabel');
    const pillTime = document.getElementById('sidebarPomoTime');
    if (pill) {
      pill.style.display = pomo.running ? 'flex' : 'none';
      pillLabel.textContent = pomo.phase === 'focus' ? 'Estudiando' : 'Descanso';
      pillTime.textContent = formatMmSs(pomo.secondsLeft);
    }

    const clock = document.getElementById('pomoClockDisplay');
    if (clock) clock.textContent = formatMmSs(pomo.secondsLeft);
    const phaseBadge = document.getElementById('pomoPhaseBadge');
    if (phaseBadge) {
      phaseBadge.textContent = pomo.phase === 'focus' ? 'Sesión de Concentración' : 'Descanso';
      phaseBadge.className = `badge ${pomo.phase === 'focus' ? 'badge-accent' : 'badge-green'}`;
    }
  }

  function completePomoSession(minutesOverride = null) {
    const mins = minutesOverride ?? pomo.focusMinutes;
    if (pomo.phase === 'focus' && mins > 0) {
      state.sesiones_pomodoro.unshift({
        id: uid('pom'),
        asignatura_id: pomo.subjectId || null,
        minutos: mins,
        fecha: todayIso(),
        nota: `Sesión ${mins} min`
      });
      saveState();
      toast(`¡Sesión de ${mins} min registrada!`, 'success');
    }
    playChime();
    pomo.running = false;
    clearInterval(pomo.intervalId);
    pomo.intervalId = null;
    pomo.phase = pomo.phase === 'focus' ? 'break' : 'focus';
    pomo.secondsLeft = (pomo.phase === 'focus' ? pomo.focusMinutes : pomo.breakMinutes) * 60;
    renderAll();
  }

  function togglePomoRunning() {
    if (pomo.running) {
      pomo.running = false;
      clearInterval(pomo.intervalId);
      pomo.intervalId = null;
      renderAll();
    } else {
      pomo.running = true;
      pomo.intervalId = setInterval(() => {
        if (pomo.secondsLeft > 0) {
          pomo.secondsLeft -= 1;
          updatePomoUi();
        } else {
          completePomoSession();
        }
      }, 1000);
      renderAll();
    }
  }

  function renderPomodoroView(container) {
    if (!pomo.subjectId && state.asignaturas.length > 0) {
      pomo.subjectId = state.asignaturas[0].id;
    }

    const totalMinutes = state.sesiones_pomodoro.reduce((acc, s) => acc + Number(s.minutos || 0), 0);

    container.innerHTML = `
      <div class="grid-2">
        <div class="card" style="text-align:center;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <span class="badge ${pomo.phase === 'focus' ? 'badge-accent' : 'badge-green'}" id="pomoPhaseBadge">
              ${pomo.phase === 'focus' ? 'Sesión de Concentración' : 'Descanso'}
            </span>
            <div style="display:flex;gap:6px;">
              <button class="btn btn-xs ${pomo.focusMinutes === 25 ? 'btn-primary' : ''}" data-pomo-preset="25-5">25/5</button>
              <button class="btn btn-xs ${pomo.focusMinutes === 50 ? 'btn-primary' : ''}" data-pomo-preset="50-10">50/10</button>
              <button class="btn btn-xs ${pomo.focusMinutes === 15 ? 'btn-primary' : ''}" data-pomo-preset="15-3">15/3</button>
            </div>
          </div>

          <div class="pomo-clock" id="pomoClockDisplay">${formatMmSs(pomo.secondsLeft)}</div>

          <div class="form-group" style="max-width:340px;margin:0 auto 16px;text-align:left;">
            <label class="form-label">Asignatura vinculada</label>
            <select class="select" id="pomoSubjectSelect">
              <option value="">Estudio general</option>
              ${state.asignaturas.map(a => `<option value="${escapeHtml(a.id)}" ${pomo.subjectId === a.id ? 'selected' : ''}>${escapeHtml(a.nombre)}</option>`).join('')}
            </select>
          </div>

          <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">
            <button class="btn ${pomo.running ? 'btn-danger' : 'btn-primary'}" id="pomoStartBtn">${pomo.running ? 'Pausar' : 'Iniciar'}</button>
            <button class="btn" id="pomoResetBtn">Reiniciar</button>
            <button class="btn btn-success" id="pomoFinishBtn">Registrar ahora</button>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title">Historial de estudio (${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m)</div>
          </div>
          ${state.sesiones_pomodoro.length === 0 ? `
            <div class="empty-state"><p>Completa un Pomodoro o pulsa "Registrar ahora" para guardar tu progreso.</p></div>
          ` : `
            <table class="data-table">
              <thead>
                <tr><th>Fecha</th><th>Asignatura</th><th>Duración</th><th></th></tr>
              </thead>
              <tbody>
                ${state.sesiones_pomodoro.slice(0, 12).map(s => {
      const sub = s.asignatura_id ? getSubject(s.asignatura_id) : null;
      return `
                    <tr>
                      <td>${formatDateShort(s.fecha)}</td>
                      <td>${sub ? `<span class="badge badge-neutral"><span class="subject-dot" style="background:${escapeHtml(sub.color_hex)}"></span>${escapeHtml(sub.nombre)}</span>` : 'Estudio general'}</td>
                      <td><strong>${s.minutos} min</strong></td>
                      <td style="text-align:right;"><button class="btn btn-xs btn-ghost" data-del-pomo="${escapeHtml(s.id)}">✕</button></td>
                    </tr>
                  `;
    }).join('')}
              </tbody>
            </table>
          `}
        </div>
      </div>
    `;

    container.querySelectorAll('[data-pomo-preset]').forEach(btn => {
      btn.onclick = () => {
        const [f, b] = btn.dataset.pomoPreset.split('-').map(Number);
        pomo.running = false;
        clearInterval(pomo.intervalId);
        pomo.intervalId = null;
        pomo.focusMinutes = f;
        pomo.breakMinutes = b;
        pomo.phase = 'focus';
        pomo.secondsLeft = f * 60;
        renderPomodoroView(container);
        updatePomoUi();
      };
    });

    document.getElementById('pomoSubjectSelect').onchange = (e) => {
      pomo.subjectId = e.target.value;
    };
    document.getElementById('pomoStartBtn').onclick = togglePomoRunning;
    document.getElementById('pomoResetBtn').onclick = () => {
      pomo.running = false;
      clearInterval(pomo.intervalId);
      pomo.intervalId = null;
      pomo.secondsLeft = (pomo.phase === 'focus' ? pomo.focusMinutes : pomo.breakMinutes) * 60;
      renderPomodoroView(container);
      updatePomoUi();
    };
    document.getElementById('pomoFinishBtn').onclick = () => {
      const elapsedMin = Math.max(1, Math.round((pomo.focusMinutes * 60 - pomo.secondsLeft) / 60) || pomo.focusMinutes);
      pomo.phase = 'focus';
      completePomoSession(elapsedMin);
    };
    container.querySelectorAll('[data-del-pomo]').forEach(btn => {
      btn.onclick = () => {
        state.sesiones_pomodoro = state.sesiones_pomodoro.filter(x => x.id !== btn.dataset.delPomo);
        saveState();
        renderPomodoroView(container);
      };
    });
  }

  // ========================================================================
  // Vista 6: Espacio de Asignatura (Cabecera + 6 Pestañas)
  // ========================================================================
  async function renderSubjectView(subject, headerMount, contentMount) {
    const g = computeSubjectGrades(subject.id);
    const att = computeSubjectAttendance(subject.id);
    const tab = state.settings.activeSubjectTab || 'drive';

    const tabs = [
      { id: 'drive', label: 'Drive y Apuntes' },
      { id: 'kanban', label: 'Kanban' },
      { id: 'list', label: 'Lista Priorizada' },
      { id: 'calendar', label: 'Calendario' },
      { id: 'grades', label: 'Notas y Bloques' },
      { id: 'attendance', label: 'Asistencia' }
    ];

    headerMount.innerHTML = `
      <div class="subject-header-bar">
        <div class="subject-kpis-inline">
          <div class="stat-chip">
            <span>Nota media:</span>
            <strong>${g.currentAvg !== null ? g.currentAvg.toFixed(2) : '—'}</strong>
            <span style="color:var(--text-muted);">(${g.accumulatedPoints.toFixed(2)} pts / ${g.completedWeight}%)</span>
          </div>
          <div class="stat-chip">
            <span>Para aprobar (5.0):</span>
            <strong style="color:${g.neededForPass.status === 'impossible' ? 'var(--red)' : 'var(--accent)'}">${escapeHtml(g.neededForPass.text)}</strong>
          </div>
          <div class="stat-chip">
            <span>Asistencia:</span>
            <span class="badge badge-${att.status}">${att.total > 0 ? `${att.pct}% (${att.attended}/${att.total})` : 'Sin sesiones'}</span>
          </div>
        </div>
        <div class="tabs-bar">
          ${tabs.map(t => `<button class="tab-btn ${tab === t.id ? 'active' : ''}" data-sub-tab="${t.id}">${t.label}</button>`).join('')}
        </div>
      </div>
    `;

    headerMount.querySelectorAll('[data-sub-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.settings.activeSubjectTab = btn.dataset.subTab;
        saveState();
        renderSubjectView(subject, headerMount, contentMount);
      });
    });

    if (tab === 'drive') {
      await renderSubjectDrive(subject, contentMount);
    } else if (tab === 'kanban') {
      renderTasksWorkspace(contentMount, subject.id, 'kanban');
    } else if (tab === 'list') {
      renderTasksWorkspace(contentMount, subject.id, 'list');
    } else if (tab === 'calendar') {
      renderCalendar(contentMount, subject.id);
    } else if (tab === 'grades') {
      renderSubjectGrades(subject, contentMount);
    } else if (tab === 'attendance') {
      renderSubjectAttendance(subject, contentMount);
    }
  }

  // ========================================================================
  // Pestaña: Drive Local (File System Access API) + Editor Markdown
  // ========================================================================
  async function readBrowserDirTree(dirHandle, relPrefix = '', depth = 0) {
    if (depth > 5) return [];
    const nodes = [];
    for await (const [name, handle] of dirHandle.entries()) {
      if (name === 'node_modules' || name === '.git' || name === '.DS_Store') continue;
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;
      if (handle.kind === 'directory') {
        const children = await readBrowserDirTree(handle, relPath, depth + 1);
        nodes.push({ type: 'folder', name, relPath, path: relPath, handle, children });
      } else {
        const dotIdx = name.lastIndexOf('.');
        const ext = dotIdx >= 0 ? name.slice(dotIdx).toLowerCase() : '';
        nodes.push({ type: 'file', name, ext, relPath, path: relPath, handle });
      }
    }
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
    });
    return nodes;
  }

  async function refreshDriveTree(subject) {
    if (ui.browserDirHandles.has(subject.id)) {
      ui.driveSource = 'browser_fs';
      const dirHandle = ui.browserDirHandles.get(subject.id);
      const tree = await readBrowserDirTree(dirHandle);
      ui.browserTrees.set(subject.id, tree);
    } else {
      ui.driveSource = 'internal';
    }
  }

  function renderDiskTreeNodes(nodes, depth = 0) {
    return nodes.map(node => {
      const pad = 8 + depth * 14;
      if (node.type === 'folder') {
        const isOpen = ui.expandedFolders.has(node.relPath);
        const isSelectedFolder = ui.activeFolderPath === node.path;
        return `
          <div class="tree-row ${isSelectedFolder ? 'active' : ''}" style="padding-left:${pad}px;" data-disk-folder="${escapeHtml(node.path)}" data-rel="${escapeHtml(node.relPath)}">
            <span>${isOpen ? '▾' : '▸'}</span>
            <span>📁</span>
            <span class="tree-name">${escapeHtml(node.name)}</span>
          </div>
          ${isOpen ? renderDiskTreeNodes(node.children || [], depth + 1) : ''}
        `;
      }
      const isActive = ui.activeDiskFile && ui.activeDiskFile.path === node.path;
      const icon = node.ext === '.md' ? '📝' : node.ext === '.pdf' ? '📕' : '📄';
      return `
        <div class="tree-row ${isActive ? 'active' : ''}" style="padding-left:${pad + 14}px;" data-disk-file="${escapeHtml(node.path)}" data-rel="${escapeHtml(node.relPath)}" data-ext="${escapeHtml(node.ext)}">
          <span>${icon}</span>
          <span class="tree-name">${escapeHtml(node.name)}</span>
          <span class="tree-ext">${escapeHtml(node.ext.replace('.', ''))}</span>
        </div>
      `;
    }).join('');
  }

  async function renderSubjectDrive(subject, container) {
    await refreshDriveTree(subject);

    const internalNotes = state.apuntes.filter(n => n.asignatura_id === subject.id);
    if (ui.driveSource === 'internal' && !ui.activeNoteId && internalNotes.length > 0) {
      ui.activeNoteId = internalNotes[0].id;
    }

    const canBrowserPick = typeof window.showDirectoryPicker === 'function';
    const usingDisk = ui.driveSource === 'browser_fs';

    let treeHtml = '';
    if (usingDisk) {
      const tree = ui.browserTrees.get(subject.id) || [];
      treeHtml = tree.length === 0
        ? `<div class="empty-state"><p>Carpeta vacía. Crea un apunte .md o subcarpeta.</p></div>`
        : renderDiskTreeNodes(tree);
    } else {
      const folders = {};
      internalNotes.forEach(n => {
        const f = n.carpeta || 'General';
        if (!folders[f]) folders[f] = [];
        folders[f].push(n);
      });
      treeHtml = Object.keys(folders).length === 0
        ? `<div class="empty-state"><p>Sin apuntes aún. Crea tu primer apunte Markdown.</p></div>`
        : Object.keys(folders).sort().map(fName => `
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-muted);padding:8px 8px 4px;">📁 ${escapeHtml(fName)}</div>
            ${folders[fName].map(n => `
              <div class="tree-row ${ui.activeNoteId === n.id ? 'active' : ''}" data-internal-note="${escapeHtml(n.id)}" style="padding-left:18px;">
                <span>📝</span>
                <span class="tree-name">${escapeHtml(n.titulo)}</span>
                <span class="tree-ext">md</span>
              </div>
            `).join('')}
          `).join('');
    }

    let currentTitle = 'Selecciona o crea un apunte';
    let currentContent = '';
    let hasActiveDoc = false;
    let isMarkdown = true;

    if (usingDisk && ui.activeDiskFile) {
      hasActiveDoc = true;
      currentTitle = ui.activeDiskFile.name;
      currentContent = ui.activeDiskFile.content || '';
      isMarkdown = ui.activeDiskFile.ext === '.md' || ui.activeDiskFile.ext === '.markdown';
    } else if (!usingDisk && ui.activeNoteId) {
      const note = internalNotes.find(n => n.id === ui.activeNoteId);
      if (note) {
        hasActiveDoc = true;
        currentTitle = note.titulo;
        currentContent = note.contenido_md || '';
        isMarkdown = true;
      }
    }

    const modeClass = isMarkdown
      ? (ui.editorMode === 'edit' ? 'mode-edit' : ui.editorMode === 'preview' ? 'mode-preview' : '')
      : 'mode-edit';

    container.innerHTML = `
      <div class="drive-layout">
        <div class="file-tree-panel">
          <div class="file-tree-toolbar">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <strong style="font-size:12.5px;">${usingDisk ? 'Carpeta Real del PC' : 'Apuntes Internos'}</strong>
              <div style="display:flex;gap:4px;">
                ${canBrowserPick ? `<button class="btn btn-xs" id="btnPickBrowserDir">${usingDisk ? 'Cambiar' : 'Abrir PC'}</button>` : ''}
              </div>
            </div>
            ${usingDisk ? `<button class="btn btn-xs btn-ghost" id="btnUseInternalNotes" style="justify-content:flex-start;">← Volver a apuntes internos</button>` : ''}
            <div style="display:flex;gap:6px;">
              <button class="btn btn-xs btn-primary" id="btnNewMdNote" style="flex:1;">+ Apunte .md</button>
              <button class="btn btn-xs" id="btnNewSubfolder" style="flex:1;">+ Carpeta</button>
            </div>
          </div>
          <div class="file-tree-list" id="driveTreeList">${treeHtml}</div>
        </div>

        <div class="editor-panel">
          ${!hasActiveDoc ? `
            <div class="empty-state" style="margin:auto;">
              <p>Selecciona un archivo Markdown o código del árbol izquierdo, o crea un nuevo apunte.</p>
              <button class="btn btn-primary btn-sm" id="btnEmptyCreateNote">+ Nuevo apunte .md</button>
            </div>
          ` : `
            <div class="editor-toolbar">
              <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                <strong style="font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(currentTitle)}</strong>
                <span id="editorDirtyBadge" class="badge badge-amber" style="display:${ui.activeDiskFile?.dirty ? 'inline-flex' : 'none'};">Sin guardar</span>
              </div>
              <div class="md-format-btns">
                ${isMarkdown ? `
                  <button type="button" data-md-ins="# ">H1</button>
                  <button type="button" data-md-ins="## ">H2</button>
                  <button type="button" data-md-wrap="**">B</button>
                  <button type="button" data-md-wrap="*">I</button>
                  <button type="button" data-md-wrap="\`">code</button>
                  <button type="button" data-md-ins="\n\`\`\`cpp\n\n\`\`\`\n">Bloque</button>
                  <button type="button" data-md-ins="- [ ] ">Check</button>
                  <button type="button" data-md-ins="> ">Cita</button>
                ` : ''}
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                ${isMarkdown ? `
                  <button class="btn btn-xs ${ui.editorMode === 'edit' ? 'btn-primary' : ''}" data-ed-mode="edit">Editar</button>
                  <button class="btn btn-xs ${ui.editorMode === 'split' ? 'btn-primary' : ''}" data-ed-mode="split">Dividido</button>
                  <button class="btn btn-xs ${ui.editorMode === 'preview' ? 'btn-primary' : ''}" data-ed-mode="preview">Vista</button>
                ` : ''}
                ${usingDisk ? `<button class="btn btn-xs btn-success" id="btnSaveDiskFile">Guardar</button>` : `<button class="btn btn-xs btn-danger" id="btnDeleteInternalNote">Eliminar</button>`}
              </div>
            </div>
            <div class="editor-split ${modeClass}">
              <textarea class="md-textarea" id="mdTextarea" spellcheck="false">${escapeHtml(currentContent)}</textarea>
              <div class="md-preview" id="mdPreview">${isMarkdown ? renderMarkdown(currentContent) : ''}</div>
            </div>
          `}
        </div>
      </div>
    `;

    const btnPickBrowserDir = document.getElementById('btnPickBrowserDir');
    if (btnPickBrowserDir) {
      btnPickBrowserDir.onclick = async () => {
        try {
          const dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
          ui.browserDirHandles.set(subject.id, dirHandle);
          ui.activeDiskFile = null;
          ui.activeFolderPath = '';
          toast(`Carpeta "${dirHandle.name}" abierta`, 'success');
          renderSubjectDrive(subject, container);
        } catch (err) {
          if (err.name !== 'AbortError') toast('No se pudo abrir la carpeta: ' + err.message, 'error');
        }
      };
    }

    const btnUseInternal = document.getElementById('btnUseInternalNotes');
    if (btnUseInternal) {
      btnUseInternal.onclick = () => {
        ui.browserDirHandles.delete(subject.id);
        ui.activeDiskFile = null;
        renderSubjectDrive(subject, container);
      };
    }

    const handleCreateNote = () => openPromptModal({
      title: 'Nuevo apunte Markdown',
      label: 'Nombre del archivo (ej. Tema4_Arboles.md)',
      placeholder: 'Apunte.md',
      extraLabel: !usingDisk ? 'Carpeta virtual' : null,
      extraPlaceholder: 'General',
      onConfirm: async (fileName, folderVal) => {
        if (usingDisk) {
          let clean = fileName.trim();
          if (!clean.includes('.')) clean += '.md';
          const targetDir = await resolveBrowserFolderHandle(ui.browserDirHandles.get(subject.id), ui.activeFolderPath);
          const fileHandle = await targetDir.getFileHandle(clean, { create: true });
          const initTxt = `# ${clean.replace(/\.md$/i, '')}\n\n`;
          const writable = await fileHandle.createWritable();
          await writable.write(initTxt);
          await writable.close();
          const relPath = ui.activeFolderPath ? `${ui.activeFolderPath}/${clean}` : clean;
          ui.activeDiskFile = { mode: 'browser_fs', path: relPath, name: clean, ext: '.md', handle: fileHandle, content: initTxt, dirty: false };
          toast('Archivo creado en tu carpeta del PC', 'success');
          renderSubjectDrive(subject, container);
        } else {
          let clean = fileName.trim();
          if (!clean.endsWith('.md')) clean += '.md';
          const newNote = {
            id: uid('ap'),
            asignatura_id: subject.id,
            carpeta: (folderVal || 'General').trim(),
            titulo: clean,
            contenido_md: `# ${clean.replace(/\.md$/i, '')}\n\nEscribe aquí tus apuntes...\n`,
            updated_at: new Date().toISOString()
          };
          state.apuntes.push(newNote);
          ui.activeNoteId = newNote.id;
          saveState();
          toast('Apunte creado', 'success');
          renderSubjectDrive(subject, container);
        }
      }
    });

    document.getElementById('btnNewMdNote').onclick = handleCreateNote;
    const emptyBtn = document.getElementById('btnEmptyCreateNote');
    if (emptyBtn) emptyBtn.onclick = handleCreateNote;

    document.getElementById('btnNewSubfolder').onclick = () => openPromptModal({
      title: 'Nueva subcarpeta',
      label: 'Nombre de la carpeta',
      placeholder: 'Tema 1',
      onConfirm: async (folderName) => {
        if (usingDisk) {
          const targetDir = await resolveBrowserFolderHandle(ui.browserDirHandles.get(subject.id), ui.activeFolderPath);
          await targetDir.getDirectoryHandle(folderName.trim(), { create: true });
          toast('Carpeta creada en tu PC', 'success');
          renderSubjectDrive(subject, container);
        } else {
          const newNote = {
            id: uid('ap'),
            asignatura_id: subject.id,
            carpeta: folderName.trim(),
            titulo: 'Indice.md',
            contenido_md: `# ${folderName.trim()}\n\nÍndice de la carpeta.\n`,
            updated_at: new Date().toISOString()
          };
          state.apuntes.push(newNote);
          ui.activeNoteId = newNote.id;
          saveState();
          toast('Carpeta creada con Indice.md', 'success');
          renderSubjectDrive(subject, container);
        }
      }
    });

    container.querySelectorAll('[data-disk-folder]').forEach(row => {
      row.onclick = () => {
        const rel = row.dataset.rel;
        if (ui.expandedFolders.has(rel)) ui.expandedFolders.delete(rel);
        else ui.expandedFolders.add(rel);
        ui.activeFolderPath = row.dataset.diskFolder;
        renderSubjectDrive(subject, container);
      };
    });

    container.querySelectorAll('[data-disk-file]').forEach(row => {
      row.onclick = async () => {
        const fPath = row.dataset.diskFile;
        const ext = row.dataset.ext;
        const name = row.querySelector('.tree-name').textContent;
        const handle = findHandleInTree(ui.browserTrees.get(subject.id) || [], fPath);
        if (!handle) return;

        if (!TEXT_EXTS.has(ext)) {
          const file = await handle.getFile();
          const url = URL.createObjectURL(file);
          window.open(url, '_blank');
          return;
        }

        const file = await handle.getFile();
        const content = await file.text();
        ui.activeDiskFile = { mode: 'browser_fs', path: fPath, name, ext, handle, content, dirty: false };
        renderSubjectDrive(subject, container);
      };
    });

    container.querySelectorAll('[data-internal-note]').forEach(row => {
      row.onclick = () => {
        ui.activeNoteId = row.dataset.internalNote;
        renderSubjectDrive(subject, container);
      };
    });

    const textarea = document.getElementById('mdTextarea');
    const preview = document.getElementById('mdPreview');
    if (textarea) {
      textarea.addEventListener('input', () => {
        const val = textarea.value;
        if (usingDisk && ui.activeDiskFile) {
          ui.activeDiskFile.content = val;
          ui.activeDiskFile.dirty = true;
          const badge = document.getElementById('editorDirtyBadge');
          if (badge) badge.style.display = 'inline-flex';
        } else if (ui.activeNoteId) {
          const note = state.apuntes.find(n => n.id === ui.activeNoteId);
          if (note) {
            note.contenido_md = val;
            note.updated_at = new Date().toISOString();
            saveState();
          }
        }
        if (preview && isMarkdown) {
          preview.innerHTML = renderMarkdown(val);
        }
      });

      textarea.addEventListener('keydown', async (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          await saveActiveDiskFile();
        }
      });
    }

    container.querySelectorAll('[data-md-ins]').forEach(btn => {
      btn.onclick = () => {
        if (!textarea) return;
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        textarea.setRangeText(btn.dataset.mdIns, start, end, 'end');
        textarea.dispatchEvent(new Event('input'));
        textarea.focus();
      };
    });

    container.querySelectorAll('[data-md-wrap]').forEach(btn => {
      btn.onclick = () => {
        if (!textarea) return;
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const sel = textarea.value.slice(start, end) || 'texto';
        const w = btn.dataset.mdWrap;
        textarea.setRangeText(`${w}${sel}${w}`, start, end, 'select');
        textarea.dispatchEvent(new Event('input'));
        textarea.focus();
      };
    });

    container.querySelectorAll('[data-ed-mode]').forEach(btn => {
      btn.onclick = () => {
        ui.editorMode = btn.dataset.edMode;
        renderSubjectDrive(subject, container);
      };
    });

    const btnSaveDisk = document.getElementById('btnSaveDiskFile');
    if (btnSaveDisk) btnSaveDisk.onclick = () => saveActiveDiskFile();

    const btnDelNote = document.getElementById('btnDeleteInternalNote');
    if (btnDelNote && ui.activeNoteId) {
      btnDelNote.onclick = () => {
        state.apuntes = state.apuntes.filter(n => n.id !== ui.activeNoteId);
        ui.activeNoteId = null;
        saveState();
        toast('Apunte eliminado');
        renderSubjectDrive(subject, container);
      };
    }
  }

  async function resolveBrowserFolderHandle(rootHandle, relPath) {
    if (!relPath) return rootHandle;
    let curr = rootHandle;
    for (const part of relPath.split('/').filter(Boolean)) {
      curr = await curr.getDirectoryHandle(part, { create: false });
    }
    return curr;
  }

  function findHandleInTree(nodes, targetRelPath) {
    for (const n of nodes) {
      if (n.type === 'file' && n.path === targetRelPath) return n.handle;
      if (n.type === 'folder' && n.children) {
        const found = findHandleInTree(n.children, targetRelPath);
        if (found) return found;
      }
    }
    return null;
  }

  async function saveActiveDiskFile() {
    if (!ui.activeDiskFile) {
      saveState();
      toast('Apunte guardado', 'success');
      return;
    }
    if (ui.activeDiskFile.handle) {
      const writable = await ui.activeDiskFile.handle.createWritable();
      await writable.write(ui.activeDiskFile.content);
      await writable.close();
      ui.activeDiskFile.dirty = false;
      const badge = document.getElementById('editorDirtyBadge');
      if (badge) badge.style.display = 'none';
      toast('Archivo guardado en tu carpeta local', 'success');
    }
  }

  // ========================================================================
  // Pestaña: Calculadora de Notas Ponderadas + Simulador What-If
  // ========================================================================
  function renderSubjectGrades(subject, container) {
    const real = computeSubjectGrades(subject.id, null);
    const hasWhatIf = Object.values(ui.whatIfGrades).some(v => v !== '' && v !== undefined);
    const sim = hasWhatIf ? computeSubjectGrades(subject.id, ui.whatIfGrades) : real;

    container.innerHTML = `
      <div class="kpi-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));">
        <div class="kpi-card">
          <div class="kpi-label">Nota acumulada (${hasWhatIf ? 'Simulación' : 'Real'})</div>
          <div class="kpi-value" style="color:${sim.accumulatedPoints >= 5 ? 'var(--green)' : 'var(--text-primary)'}">
            ${sim.accumulatedPoints.toFixed(2)} <span style="font-size:14px;color:var(--text-muted);font-weight:500;">/ 10</span>
          </div>
          <div class="kpi-sub">Media sobre lo evaluado (${sim.completedWeight}%): <strong>${sim.currentAvg !== null ? sim.currentAvg.toFixed(2) : '—'}</strong></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">¿Qué necesito para aprobar (5.0)?</div>
          <div class="kpi-value" style="font-size:21px;color:${sim.neededForPass.status === 'impossible' ? 'var(--red)' : 'var(--accent)'}">
            ${escapeHtml(sim.neededForPass.text)}
          </div>
          <div class="kpi-sub">Queda un <strong>${sim.remainingWeight}%</strong> por evaluar</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Para mi nota objetivo (${sim.target.toFixed(1)})</div>
          <div class="kpi-value" style="font-size:21px;color:${sim.neededForTarget.status === 'impossible' ? 'var(--red)' : 'var(--amber)'}">
            ${escapeHtml(sim.neededForTarget.text)}
          </div>
          <div class="kpi-sub">Pesos configurados: <strong>${sim.totalWeight}%</strong> ${sim.totalWeight !== 100 ? '⚠ Debe sumar 100%' : '✓'}</div>
        </div>
      </div>

      ${sim.blockingFailures.map(f => `
        <div class="alert-box alert-red">
          <span>⚠ <strong>Bloqueo activo en ${escapeHtml(f.blockName)}:</strong> la nota (${f.avg.toFixed(2)}) no alcanza el mínimo obligatorio (${f.minReq.toFixed(2)}) para hacer media.</span>
        </div>
      `).join('')}

      <div class="card">
        <div class="card-header">
          <div class="card-title">Bloques de Evaluación y Simulador "¿Qué pasa si...?"</div>
          <div style="display:flex;gap:8px;">
            ${hasWhatIf ? `<button class="btn btn-sm btn-ghost" id="btnResetWhatIf">Limpiar simulación</button>` : ''}
            <button class="btn btn-primary btn-sm" id="btnAddBlock">+ Añadir bloque</button>
          </div>
        </div>
        ${real.blockDetails.length === 0 ? `
          <div class="empty-state">
            <p>Configura los bloques de evaluación (ej. Prácticas 40%, Examen Final 60%).</p>
          </div>
        ` : `
          <table class="data-table">
            <thead>
              <tr>
                <th>Bloque</th>
                <th>Peso</th>
                <th>Mínimo bloqueo</th>
                <th>Entregas calificadas</th>
                <th>Nota real</th>
                <th>Simular nota (What-If)</th>
                <th style="text-align:right;">Acciones</th>
              </tr>
            </thead>
            <tbody>
              ${real.blockDetails.map(d => {
      const simVal = ui.whatIfGrades[d.block.id] ?? '';
      return `
                  <tr>
                    <td><strong>${escapeHtml(d.block.nombre)}</strong></td>
                    <td><span class="badge badge-blue">${d.weight}%</span></td>
                    <td>${d.minReq !== null ? `<span class="badge badge-amber">≥ ${d.minReq.toFixed(1)}</span>` : '<span style="color:var(--text-muted);">Sin mínimo</span>'}</td>
                    <td>
                      ${d.gradedTasks.length > 0
          ? d.gradedTasks.map(t => `<div style="font-size:12px;">${escapeHtml(t.titulo)}: <strong>${Number(t.calificacion).toFixed(2)}</strong></div>`).join('')
          : `<span style="font-size:12px;color:var(--text-muted);">${d.linkedTasks.length} sin calificar</span>`
        }
                    </td>
                    <td>
                      <strong style="color:${d.failsMin ? 'var(--red)' : d.avg !== null ? 'var(--green)' : 'var(--text-muted)'}">
                        ${d.avg !== null ? d.avg.toFixed(2) : 'Pendiente'}
                      </strong>
                    </td>
                    <td>
                      ${d.avg === null
          ? `<input type="number" step="0.1" min="0" max="10" class="input" style="width:92px;padding:4px 8px;" placeholder="0 - 10" value="${escapeHtml(simVal)}" data-whatif="${escapeHtml(d.block.id)}" />`
          : `<span style="font-size:12px;color:var(--text-muted);">Ya evaluado</span>`
        }
                    </td>
                    <td style="text-align:right;white-space:nowrap;">
                      <button class="btn btn-xs" data-edit-block="${escapeHtml(d.block.id)}">Editar</button>
                      <button class="btn btn-xs btn-danger" data-del-block="${escapeHtml(d.block.id)}">✕</button>
                    </td>
                  </tr>
                `;
    }).join('')}
            </tbody>
          </table>
        `}
      </div>
    `;

    document.getElementById('btnAddBlock').onclick = () => openBlockModal(subject.id);
    const btnResetSim = document.getElementById('btnResetWhatIf');
    if (btnResetSim) {
      btnResetSim.onclick = () => {
        ui.whatIfGrades = {};
        renderSubjectGrades(subject, container);
      };
    }

    container.querySelectorAll('[data-whatif]').forEach(inp => {
      inp.addEventListener('input', () => {
        ui.whatIfGrades[inp.dataset.whatif] = inp.value;
        const id = inp.dataset.whatif;
        const pos = inp.selectionStart;
        renderSubjectGrades(subject, container);
        const nextInp = container.querySelector(`[data-whatif="${id}"]`);
        if (nextInp) {
          nextInp.focus();
          try { nextInp.setSelectionRange(pos, pos); } catch { }
        }
      });
    });

    container.querySelectorAll('[data-edit-block]').forEach(btn => {
      btn.onclick = () => openBlockModal(subject.id, btn.dataset.editBlock);
    });
    container.querySelectorAll('[data-del-block]').forEach(btn => {
      btn.onclick = () => {
        state.bloques_evaluacion = state.bloques_evaluacion.filter(b => b.id !== btn.dataset.delBlock);
        state.tareas.forEach(t => { if (t.bloque_id === btn.dataset.delBlock) t.bloque_id = null; });
        saveState();
        toast('Bloque eliminado');
        renderSubjectView(subject, document.getElementById('subjectHeaderMount'), container);
      };
    });
  }

  // ========================================================================
  // Pestaña: Control de Asistencia
  // ========================================================================
  function renderSubjectAttendance(subject, container) {
    const att = computeSubjectAttendance(subject.id);
    const barColor = att.status === 'green' ? 'var(--green)' : att.status === 'amber' ? 'var(--amber)' : 'var(--red)';

    container.innerHTML = `
      <div class="card" style="margin-bottom:16px;">
        <div class="card-header">
          <div>
            <div class="card-title">Control de Asistencia · Mínimo exigido: ${att.minPct}%</div>
            <div style="font-size:13px;color:var(--text-secondary);margin-top:4px;">${escapeHtml(att.advice)}</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-success btn-sm" id="btnAttTheory">+ Asistí (Teoría)</button>
            <button class="btn btn-success btn-sm" id="btnAttLab">+ Asistí (Práctica)</button>
            <button class="btn btn-danger btn-sm" id="btnAttMiss">+ Registrar Falta</button>
          </div>
        </div>

        <div style="display:flex;align-items:center;gap:14px;margin-top:8px;">
          <div class="progress-track" style="height:14px;flex:1;">
            <div class="progress-fill" style="width:${att.pct}%;background:${barColor};"></div>
          </div>
          <strong style="font-size:18px;color:${barColor};min-width:65px;text-align:right;">${att.total > 0 ? `${att.pct}%` : '—'}</strong>
        </div>
        <div style="display:flex;gap:18px;margin-top:10px;font-size:12.5px;color:var(--text-muted);">
          <span>Asistidas: <strong style="color:var(--text-primary);">${att.attended}</strong></span>
          <span>Faltas: <strong style="color:var(--text-primary);">${att.missed}</strong></span>
          <span>Registradas: <strong style="color:var(--text-primary);">${att.total}</strong>${att.plannedTotal ? ` / ${att.plannedTotal} previstas` : ''}</span>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title">Historial de sesiones</div>
        </div>
        ${att.sessions.length === 0 ? `
          <div class="empty-state"><p>No hay sesiones registradas en esta asignatura.</p></div>
        ` : `
          <table class="data-table">
            <thead>
              <tr><th>Fecha</th><th>Tipo</th><th>Estado</th><th>Notas</th><th style="text-align:right;">Acciones</th></tr>
            </thead>
            <tbody>
              ${att.sessions.map(s => `
                <tr>
                  <td>${formatDateShort(s.fecha)}</td>
                  <td><span class="badge badge-neutral">${s.tipo === 'practica' ? 'Práctica' : 'Teoría'}</span></td>
                  <td>
                    <span class="badge ${s.asistio ? 'badge-green' : 'badge-red'}">${s.asistio ? '✓ Asistió' : '✕ Falta'}</span>
                  </td>
                  <td style="color:var(--text-secondary);font-size:12.5px;">${escapeHtml(s.nota || '—')}</td>
                  <td style="text-align:right;white-space:nowrap;">
                    <button class="btn btn-xs" data-toggle-att="${escapeHtml(s.id)}">Cambiar</button>
                    <button class="btn btn-xs btn-danger" data-del-att="${escapeHtml(s.id)}">✕</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `}
      </div>
    `;

    function logSession(tipo, asistio) {
      state.sesiones_asistencia.push({
        id: uid('as'),
        asignatura_id: subject.id,
        fecha: todayIso(),
        tipo,
        asistio,
        nota: ''
      });
      saveState();
      toast(asistio ? 'Asistencia registrada' : 'Falta registrada', asistio ? 'success' : 'info');
      renderSubjectView(subject, document.getElementById('subjectHeaderMount'), container);
    }

    document.getElementById('btnAttTheory').onclick = () => logSession('teoria', true);
    document.getElementById('btnAttLab').onclick = () => logSession('practica', true);
    document.getElementById('btnAttMiss').onclick = () => logSession('teoria', false);

    container.querySelectorAll('[data-toggle-att]').forEach(btn => {
      btn.onclick = () => {
        const s = state.sesiones_asistencia.find(x => x.id === btn.dataset.toggleAtt);
        if (s) {
          s.asistio = !s.asistio;
          saveState();
          renderSubjectView(subject, document.getElementById('subjectHeaderMount'), container);
        }
      };
    });

    container.querySelectorAll('[data-del-att]').forEach(btn => {
      btn.onclick = () => {
        state.sesiones_asistencia = state.sesiones_asistencia.filter(x => x.id !== btn.dataset.delAtt);
        saveState();
        renderSubjectView(subject, document.getElementById('subjectHeaderMount'), container);
      };
    });
  }

  // ========================================================================
  // Sistema de Modales (Asignatura, Entrega, Bloque, Prompt, Backup)
  // ========================================================================
  function openModal({ title, bodyHtml, footerHtml, onMount }) {
    const backdrop = document.getElementById('modalBackdrop');
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = bodyHtml;
    document.getElementById('modalFooter').innerHTML = footerHtml;
    backdrop.classList.add('open');
    if (onMount) onMount();
  }

  function closeModal() {
    document.getElementById('modalBackdrop').classList.remove('open');
  }

  function openPromptModal({ title, label, placeholder, extraLabel, extraPlaceholder, onConfirm }) {
    openModal({
      title,
      bodyHtml: `
        <div class="form-group">
          <label class="form-label">${escapeHtml(label)}</label>
          <input class="input" id="promptMainInput" placeholder="${escapeHtml(placeholder || '')}" />
        </div>
        ${extraLabel ? `
          <div class="form-group">
            <label class="form-label">${escapeHtml(extraLabel)}</label>
            <input class="input" id="promptExtraInput" value="${escapeHtml(extraPlaceholder || '')}" />
          </div>
        ` : ''}
      `,
      footerHtml: `
        <button class="btn" id="promptCancel">Cancelar</button>
        <button class="btn btn-primary" id="promptOk">Aceptar</button>
      `,
      onMount: () => {
        const inp = document.getElementById('promptMainInput');
        inp.focus();
        document.getElementById('promptCancel').onclick = closeModal;
        const submit = async () => {
          const val = inp.value.trim();
          if (!val) { toast('Introduce un valor válido', 'error'); return; }
          const extra = document.getElementById('promptExtraInput')?.value || '';
          closeModal();
          await onConfirm(val, extra);
        };
        document.getElementById('promptOk').onclick = submit;
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
      }
    });
  }

  function openSubjectModal(subjectId = null) {
    const existing = subjectId ? getSubject(subjectId) : null;
    let selectedColor = existing ? existing.color_hex : SUBJECT_COLORS[state.asignaturas.length % SUBJECT_COLORS.length];

    openModal({
      title: existing ? 'Configurar Asignatura' : 'Nueva Asignatura',
      bodyHtml: `
        <div class="form-group">
          <label class="form-label">Nombre de la asignatura</label>
          <input class="input" id="subNombre" placeholder="Ej. Inteligencia Artificial" value="${escapeHtml(existing?.nombre || '')}" />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Código</label>
            <input class="input" id="subCodigo" placeholder="Ej. IA-301" value="${escapeHtml(existing?.codigo || '')}" />
          </div>
          <div class="form-group">
            <label class="form-label">Créditos (ECTS)</label>
            <input class="input" type="number" step="0.5" min="1" max="30" id="subCreditos" value="${existing?.creditos ?? 6}" />
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Profesor/a</label>
          <input class="input" id="subProfesor" placeholder="Opcional" value="${escapeHtml(existing?.profesor || '')}" />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Asistencia mínima (%)</label>
            <input class="input" type="number" min="0" max="100" id="subMinAtt" value="${existing?.min_asistencia_pct ?? 80}" />
          </div>
          <div class="form-group">
            <label class="form-label">Total clases previstas (opcional)</label>
            <input class="input" type="number" min="1" max="200" id="subTotalClases" placeholder="Ej. 28" value="${existing?.total_clases_curso ?? ''}" />
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Nota objetivo (0–10)</label>
            <input class="input" type="number" step="0.1" min="5" max="10" id="subObjetivo" value="${existing?.nota_objetivo ?? 5.0}" />
          </div>
          <div class="form-group">
            <label class="form-label">Color identificativo</label>
            <div style="display:flex;gap:7px;flex-wrap:wrap;padding-top:4px;" id="colorSwatches">
              ${SUBJECT_COLORS.map(c => `
                <button type="button" data-swatch="${c}" style="width:24px;height:24px;border-radius:6px;background:${c};border:2px solid ${c === selectedColor ? '#fff' : 'transparent'};cursor:pointer;"></button>
              `).join('')}
            </div>
          </div>
        </div>
      `,
      footerHtml: `
        ${existing ? `<button class="btn btn-danger" id="btnDeleteSubj" style="margin-right:auto;">Eliminar</button>` : ''}
        <button class="btn" id="btnCancelSubj">Cancelar</button>
        <button class="btn btn-primary" id="btnSaveSubj">${existing ? 'Guardar cambios' : 'Crear asignatura'}</button>
      `,
      onMount: () => {
        document.querySelectorAll('[data-swatch]').forEach(sw => {
          sw.onclick = () => {
            selectedColor = sw.dataset.swatch;
            document.querySelectorAll('[data-swatch]').forEach(x => {
              x.style.borderColor = x.dataset.swatch === selectedColor ? '#fff' : 'transparent';
            });
          };
        });

        document.getElementById('btnCancelSubj').onclick = closeModal;

        const delBtn = document.getElementById('btnDeleteSubj');
        if (delBtn && existing) {
          delBtn.onclick = () => {
            state.asignaturas = state.asignaturas.filter(a => a.id !== existing.id);
            state.bloques_evaluacion = state.bloques_evaluacion.filter(b => b.asignatura_id !== existing.id);
            state.tareas = state.tareas.filter(t => t.asignatura_id !== existing.id);
            state.sesiones_asistencia = state.sesiones_asistencia.filter(s => s.asignatura_id !== existing.id);
            state.apuntes = state.apuntes.filter(n => n.asignatura_id !== existing.id);
            state.sesiones_pomodoro.forEach(p => { if (p.asignatura_id === existing.id) p.asignatura_id = null; });
            saveState();
            closeModal();
            toast('Asignatura eliminada');
            navigate('dashboard');
          };
        }

        document.getElementById('btnSaveSubj').onclick = () => {
          const nombre = document.getElementById('subNombre').value.trim();
          if (!nombre) { toast('El nombre es obligatorio', 'error'); return; }
          const totalClasesVal = document.getElementById('subTotalClases').value.trim();
          const payload = {
            id: existing ? existing.id : uid('asig'),
            nombre,
            codigo: document.getElementById('subCodigo').value.trim(),
            profesor: document.getElementById('subProfesor').value.trim(),
            creditos: Number(document.getElementById('subCreditos').value) || 6,
            color_hex: selectedColor,
            ruta_carpeta: '',
            min_asistencia_pct: Math.max(0, Math.min(100, Number(document.getElementById('subMinAtt').value) || 80)),
            total_clases_curso: totalClasesVal ? Math.max(1, Number(totalClasesVal)) : null,
            nota_objetivo: Math.max(5, Math.min(10, Number(document.getElementById('subObjetivo').value) || 5))
          };

          if (existing) {
            const idx = state.asignaturas.findIndex(a => a.id === existing.id);
            state.asignaturas[idx] = payload;
            toast('Asignatura actualizada', 'success');
          } else {
            state.asignaturas.push(payload);
            state.bloques_evaluacion.push(
              { id: uid('blq'), asignatura_id: payload.id, nombre: 'Prácticas', peso_pct: 40, nota_minima_bloque: 4.0 },
              { id: uid('blq'), asignatura_id: payload.id, nombre: 'Examen Final', peso_pct: 60, nota_minima_bloque: 4.0 }
            );
            toast('Asignatura creada con bloques base (40% / 60%)', 'success');
          }
          saveState();
          closeModal();
          renderAll();
        };
      }
    });
  }

  function openTaskModal(opts = {}) {
    if (state.asignaturas.length === 0) {
      toast('Crea primero una asignatura para añadir entregas', 'error');
      openSubjectModal();
      return;
    }

    const existing = opts.taskId ? state.tareas.find(t => t.id === opts.taskId) : null;
    const defaultSubId = existing ? existing.asignatura_id : (opts.asignatura_id || state.asignaturas[0].id);

    function buildBlockOptions(subId, selectedBlockId) {
      const blocks = state.bloques_evaluacion.filter(b => b.asignatura_id === subId);
      return `<option value="">Sin bloque de evaluación</option>` +
        blocks.map(b => `<option value="${escapeHtml(b.id)}" ${selectedBlockId === b.id ? 'selected' : ''}>${escapeHtml(b.nombre)} (${b.peso_pct}%)</option>`).join('');
    }

    openModal({
      title: existing ? 'Editar Entrega / Examen' : 'Nueva Entrega / Examen',
      bodyHtml: `
        <div class="form-group">
          <label class="form-label">Título</label>
          <input class="input" id="taskTitulo" placeholder="Ej. Práctica 3: Tablas Hash" value="${escapeHtml(existing?.titulo || '')}" />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Asignatura</label>
            <select class="select" id="taskSubj">
              ${state.asignaturas.map(a => `<option value="${escapeHtml(a.id)}" ${a.id === defaultSubId ? 'selected' : ''}>${escapeHtml(a.nombre)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Bloque de evaluación</label>
            <select class="select" id="taskBlock">${buildBlockOptions(defaultSubId, existing?.bloque_id || '')}</select>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Estado Kanban</label>
            <select class="select" id="taskEstado">
              ${KANBAN_COLS.map(c => `<option value="${c.id}" ${(existing?.estado_kanban || 'por_hacer') === c.id ? 'selected' : ''}>${c.label}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Prioridad</label>
            <select class="select" id="taskPrio">
              <option value="alta" ${existing?.prioridad === 'alta' ? 'selected' : ''}>Alta</option>
              <option value="media" ${(existing?.prioridad || 'media') === 'media' ? 'selected' : ''}>Media</option>
              <option value="baja" ${existing?.prioridad === 'baja' ? 'selected' : ''}>Baja</option>
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Fecha límite</label>
            <input class="input" type="date" id="taskFecha" value="${escapeHtml(existing?.fecha_limite || opts.fecha_limite || todayIso(3))}" />
          </div>
          <div class="form-group">
            <label class="form-label">Calificación (0–10, opcional)</label>
            <input class="input" type="number" step="0.1" min="0" max="10" id="taskNota" placeholder="Pendiente" value="${existing?.calificacion !== null && existing?.calificacion !== undefined ? existing.calificacion : ''}" />
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Descripción / Notas</label>
          <textarea class="textarea" rows="3" id="taskDesc" placeholder="Requisitos, comandos, enlace al enunciado...">${escapeHtml(existing?.descripcion || '')}</textarea>
        </div>
      `,
      footerHtml: `
        ${existing ? `<button class="btn btn-danger" id="btnDeleteTaskModal" style="margin-right:auto;">Eliminar</button>` : ''}
        <button class="btn" id="btnCancelTaskModal">Cancelar</button>
        <button class="btn btn-primary" id="btnSaveTaskModal">${existing ? 'Guardar cambios' : 'Crear entrega'}</button>
      `,
      onMount: () => {
        const subjSel = document.getElementById('taskSubj');
        const blockSel = document.getElementById('taskBlock');
        subjSel.onchange = () => {
          blockSel.innerHTML = buildBlockOptions(subjSel.value, '');
        };

        document.getElementById('btnCancelTaskModal').onclick = closeModal;
        const delBtn = document.getElementById('btnDeleteTaskModal');
        if (delBtn && existing) {
          delBtn.onclick = () => {
            state.tareas = state.tareas.filter(t => t.id !== existing.id);
            saveState();
            closeModal();
            toast('Entrega eliminada');
            renderAll();
          };
        }

        document.getElementById('btnSaveTaskModal').onclick = () => {
          const titulo = document.getElementById('taskTitulo').value.trim();
          if (!titulo) { toast('Introduce un título para la entrega', 'error'); return; }
          const fechaLimite = document.getElementById('taskFecha').value || null;
          const notaRaw = document.getElementById('taskNota').value.trim();
          const calificacion = notaRaw === '' ? null : Math.max(0, Math.min(10, Number(notaRaw)));
          let estado = document.getElementById('taskEstado').value;
          if (calificacion !== null && !existing) {
            estado = 'entregado';
          } else if (calificacion === null && fechaLimite && daysUntil(fechaLimite) < 0 && !existing && estado === 'por_hacer') {
            estado = 'no_entregado';
          } else if (existing && existing.estado_kanban === 'no_entregado' && fechaLimite && daysUntil(fechaLimite) >= 0 && estado === 'no_entregado') {
            estado = 'por_hacer';
          }

          const payload = {
            id: existing ? existing.id : uid('tar'),
            canvas_id: existing?.canvas_id || null,
            source: existing?.source || 'manual',
            asignatura_id: subjSel.value,
            bloque_id: blockSel.value || null,
            titulo,
            descripcion: document.getElementById('taskDesc').value.trim(),
            estado_kanban: estado,
            prioridad: document.getElementById('taskPrio').value,
            fecha_limite: fechaLimite,
            calificacion
          };

          if (existing) {
            const idx = state.tareas.findIndex(t => t.id === existing.id);
            state.tareas[idx] = payload;
            toast('Entrega actualizada', 'success');
          } else {
            state.tareas.push(payload);
            toast('Entrega creada', 'success');
          }
          saveState();
          closeModal();
          renderAll();
        };
      }
    });
  }

  function openBlockModal(subjectId, blockId = null) {
    const existing = blockId ? state.bloques_evaluacion.find(b => b.id === blockId) : null;
    openModal({
      title: existing ? 'Editar Bloque de Evaluación' : 'Nuevo Bloque de Evaluación',
      bodyHtml: `
        <div class="form-group">
          <label class="form-label">Nombre del bloque</label>
          <input class="input" id="blkNombre" placeholder="Ej. Prácticas, Parcial, Examen Final" value="${escapeHtml(existing?.nombre || '')}" />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Peso sobre la nota final (%)</label>
            <input class="input" type="number" step="1" min="0" max="100" id="blkPeso" value="${existing?.peso_pct ?? 20}" />
          </div>
          <div class="form-group">
            <label class="form-label">Nota mínima obligatoria (opcional)</label>
            <input class="input" type="number" step="0.1" min="0" max="10" id="blkMin" placeholder="Ej. 4.0" value="${existing?.nota_minima_bloque ?? ''}" />
          </div>
        </div>
      `,
      footerHtml: `
        <button class="btn" id="blkCancel">Cancelar</button>
        <button class="btn btn-primary" id="blkSave">Guardar</button>
      `,
      onMount: () => {
        document.getElementById('blkCancel').onclick = closeModal;
        document.getElementById('blkSave').onclick = () => {
          const nombre = document.getElementById('blkNombre').value.trim();
          const peso = Number(document.getElementById('blkPeso').value);
          const minRaw = document.getElementById('blkMin').value.trim();
          if (!nombre || Number.isNaN(peso) || peso < 0 || peso > 100) {
            toast('Revisa el nombre y el peso (0–100%)', 'error');
            return;
          }
          const payload = {
            id: existing ? existing.id : uid('blq'),
            asignatura_id: subjectId,
            nombre,
            peso_pct: peso,
            nota_minima_bloque: minRaw === '' ? null : Math.max(0, Math.min(10, Number(minRaw)))
          };
          if (existing) {
            const idx = state.bloques_evaluacion.findIndex(b => b.id === existing.id);
            state.bloques_evaluacion[idx] = payload;
          } else {
            state.bloques_evaluacion.push(payload);
          }
          saveState();
          closeModal();
          toast('Bloque guardado', 'success');
          renderAll();
        };
      }
    });
  }

  function openBackupModal() {
    openModal({
      title: 'Copias de Seguridad y Datos',
      bodyHtml: `
        <p style="font-size:13.5px;color:var(--text-secondary);margin-bottom:14px;">
          Todos tus datos se sincronizan con Express y se respaldan localmente en el navegador.
        </p>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <button class="btn btn-primary" id="bkExport">Descargar copia de seguridad (.json)</button>
          <button class="btn" id="bkImport">Importar copia de seguridad (.json)</button>
          <hr style="border:none;border-top:1px solid var(--border);margin:6px 0;" />
          <button class="btn" id="bkDemo">Restaurar datos de ejemplo (Ingeniería Informática)</button>
          <button class="btn btn-danger" id="bkClear">Vaciar todo y empezar desde cero</button>
        </div>
      `,
      footerHtml: `<button class="btn" id="bkClose">Cerrar</button>`,
      onMount: () => {
        document.getElementById('bkClose').onclick = closeModal;
        document.getElementById('bkExport').onclick = exportJsonBackup;
        document.getElementById('bkImport').onclick = () => {
          closeModal();
          document.getElementById('importFileInput').click();
        };
        document.getElementById('bkDemo').onclick = async () => {
          const res = await fetch('/api/state/reset-demo', { method: 'POST' });
          state = normalizeState(await res.json());
          saveState();
          closeModal();
          toast('Datos de ejemplo restaurados', 'success');
          renderAll();
        };
        document.getElementById('bkClear').onclick = () => {
          state = createEmptyData();
          saveState();
          closeModal();
          toast('Espacio vaciado. ¡Listo para tus asignaturas!');
          renderAll();
        };
      }
    });
  }

  function exportJsonBackup() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `UniOS_backup_${todayIso()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Copia de seguridad descargada', 'success');
  }

  // ========================================================================
  // Sincronización con API REST de Canvas LMS
  // ========================================================================
  function openCanvasSyncModal() {
    const cfg = state.settings.canvasConfig || {
      canvasUrl: 'https://universidadeuropea.instructure.com',
      token: ''
    };

    openModal({
      title: 'Sincronizar Calendario con Canvas UE',
      bodyHtml: `
        <p style="font-size:13px;color:var(--text-secondary);margin-bottom:14px;">
          Conecta tu cuenta de Canvas mediante la API REST para importar automáticamente las entregas y exámenes publicados por tus profesores. Tus tareas manuales actuales se conservarán intactas.
        </p>

        <div class="form-group">
          <label class="form-label">Dominio de Canvas de tu campus</label>
          <input class="input" id="canvasUrlInput" value="${escapeHtml(cfg.canvasUrl)}" placeholder="https://universidadeuropea.instructure.com" />
        </div>

        <div class="form-group">
          <label class="form-label">Token de acceso personal de Canvas</label>
          <input class="input" type="password" id="canvasTokenInput" value="${escapeHtml(cfg.token)}" placeholder="Pega aquí tu token (ej. 7~xxxxxxxxxxxxxxxx)" />
          <div style="font-size:11.5px;color:var(--text-muted);margin-top:6px;line-height:1.45;">
            <strong>Cómo obtenerlo:</strong> entra en Canvas con tu cuenta <code>@live.uem.es</code> → <em>Cuenta</em> (arriba a la izquierda) → <em>Configuraciones</em> → baja hasta <em>Integraciones aprobadas</em> y pulsa <strong>+ Nuevo token de acceso</strong>.
          </div>
        </div>
      `,
      footerHtml: `
        <button class="btn" id="btnCanvasCancel">Cancelar</button>
        <button class="btn btn-primary" id="btnCanvasRun">Sincronizar ahora</button>
      `,
      onMount: () => {
        document.getElementById('btnCanvasCancel').onclick = closeModal;
        document.getElementById('btnCanvasRun').onclick = async () => {
          const btn = document.getElementById('btnCanvasRun');
          const canvasUrl = document.getElementById('canvasUrlInput').value.trim();
          const token = document.getElementById('canvasTokenInput').value.trim();

          if (!token) {
            toast('Introduce tu token de acceso de Canvas', 'error');
            return;
          }

          btn.disabled = true;
          btn.textContent = 'Conectando con Canvas...';

          try {
            const resp = await fetch('/api/canvas/sync', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ canvasUrl, token })
            });
            const data = await resp.json();

            if (!resp.ok || !data.ok) {
              toast(data.error || 'No se pudo sincronizar con Canvas', 'error');
              btn.disabled = false;
              btn.textContent = 'Sincronizar ahora';
              return;
            }

            state.settings.canvasConfig = { canvasUrl, token };

            let added = 0;
            let updated = 0;

            function ensureSubject(courseName, courseCode) {
              let subj = state.asignaturas.find(a =>
                a.nombre.toLowerCase() === courseName.toLowerCase() ||
                (courseCode && a.codigo && a.codigo.toLowerCase() === courseCode.toLowerCase())
              );

              if (!subj) {
                subj = {
                  id: uid('asig'),
                  nombre: courseName,
                  codigo: courseCode || 'CANVAS',
                  profesor: '',
                  creditos: 6,
                  color_hex: SUBJECT_COLORS[state.asignaturas.length % SUBJECT_COLORS.length],
                  ruta_carpeta: '',
                  min_asistencia_pct: 80,
                  total_clases_curso: null,
                  nota_objetivo: 5.0
                };
                state.asignaturas.push(subj);
              }
              return subj;
            }

            // 1. Sincronizar bloques de evaluación reales desde Canvas (assignment_groups)
            const canvasGroups = Array.isArray(data.groups) ? data.groups : [];
            const groupsBySubj = new Map();

            for (const grp of canvasGroups) {
              const subj = ensureSubject(grp.curso_nombre, grp.curso_codigo);
              if (!groupsBySubj.has(subj.id)) groupsBySubj.set(subj.id, []);
              groupsBySubj.get(subj.id).push(grp);
            }

            for (const [subjId, grps] of groupsBySubj.entries()) {
              const sumWeights = grps.reduce((acc, g) => acc + (Number(g.peso_pct) || 0), 0);
              const fallbackWeight = grps.length > 0 ? Math.round((100 / grps.length) * 100) / 100 : 100;

              for (const g of grps) {
                const pesoFinal = sumWeights > 0 ? Number(g.peso_pct) : fallbackWeight;
                const existingBlk = state.bloques_evaluacion.find(
                  b => b.asignatura_id === subjId && b.canvas_group_id === g.canvas_group_id
                );

                if (existingBlk) {
                  existingBlk.nombre = g.nombre;
                  existingBlk.peso_pct = pesoFinal;
                } else {
                  state.bloques_evaluacion.push({
                    id: uid('blq'),
                    canvas_group_id: g.canvas_group_id,
                    asignatura_id: subjId,
                    nombre: g.nombre,
                    peso_pct: pesoFinal,
                    nota_minima_bloque: null
                  });
                }
              }
            }

            // 2. Sincronizar tareas y calificaciones vinculándolas a su bloque
            for (const item of data.tasks) {
              const subj = ensureSubject(item.curso_nombre, item.curso_codigo);
              const matchedBlock = item.canvas_group_id
                ? state.bloques_evaluacion.find(
                  b => b.asignatura_id === subj.id && b.canvas_group_id === item.canvas_group_id
                )
                : state.bloques_evaluacion.find(b => b.asignatura_id === subj.id);

              const bloqueId = matchedBlock ? matchedBlock.id : null;
              const existing = state.tareas.find(t => t.canvas_id === item.canvas_id);

              const isOverdue = Boolean(item.fecha_limite && daysUntil(item.fecha_limite) < 0);

              if (existing) {
                existing.titulo = item.titulo;
                existing.fecha_limite = item.fecha_limite;
                if (!existing.bloque_id && bloqueId) existing.bloque_id = bloqueId;
                if (item.descripcion) existing.descripcion = item.descripcion;
                if (item.calificacion !== null) {
                  existing.calificacion = item.calificacion;
                  existing.estado_kanban = 'entregado';
                } else if (item.entregado && existing.estado_kanban !== 'entregado') {
                  existing.estado_kanban = 'entregado';
                } else if (!item.entregado && isOverdue && existing.estado_kanban !== 'entregado') {
                  existing.estado_kanban = 'no_entregado';
                } else if (existing.estado_kanban === 'no_entregado' && !isOverdue) {
                  existing.estado_kanban = 'por_hacer';
                }
                updated++;
              } else {
                state.tareas.push({
                  id: uid('tar'),
                  canvas_id: item.canvas_id,
                  source: 'canvas',
                  asignatura_id: subj.id,
                  bloque_id: bloqueId,
                  titulo: item.titulo,
                  descripcion: item.descripcion || '',
                  estado_kanban: item.entregado || item.calificacion !== null
                    ? 'entregado'
                    : (isOverdue ? 'no_entregado' : 'por_hacer'),
                  prioridad: 'alta',
                  fecha_limite: item.fecha_limite,
                  calificacion: item.calificacion
                });
                added++;
              }
            }

            saveState();
            closeModal();
            toast(`Canvas sincronizado: ${added} tareas nuevas, ${updated} actualizadas`, 'success');
            renderAll();
          } catch (err) {
            toast('Error de red al conectar con el servidor', 'error');
            btn.disabled = false;
            btn.textContent = 'Sincronizar ahora';
          }
        };
      }
    });
  }

  // ========================================================================
  // Inicialización y Listeners globales
  // ========================================================================
  function bindGlobalEvents() {
    document.querySelectorAll('.sidebar .nav-item[data-view]').forEach(btn => {
      btn.addEventListener('click', () => navigate(btn.dataset.view));
    });

    document.getElementById('btnAddSubjectSidebar').onclick = () => openSubjectModal();
    document.getElementById('sidebarPomoPill').onclick = () => navigate('pomodoro');

    document.getElementById('btnToggleTheme').onclick = () => {
      state.settings.theme = state.settings.theme === 'light' ? 'dark' : 'light';
      saveState();
      applyTheme();
    };

    document.getElementById('btnExportJson').onclick = exportJsonBackup;
    document.getElementById('btnImportJson').onclick = openBackupModal;

    document.getElementById('modalCloseBtn').onclick = closeModal;
    document.getElementById('modalBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modalBackdrop') closeModal();
    });

    document.getElementById('importFileInput').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          state = normalizeState(parsed);
          syncOverdueTasks();
          saveState();
          toast('Copia de seguridad importada', 'success');
          renderAll();
        } catch {
          toast('El archivo JSON no es válido', 'error');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });
  }

  async function init() {
    await loadState();
    bindGlobalEvents();
    await renderAll();
  }

  init();
})();