const modal = document.querySelector('#modal');
const metadataModal = document.querySelector('#metadataModal');
const reportModal = document.querySelector('#reportModal');
const reportDataModal = document.querySelector('#reportDataModal');
const projectModal = document.querySelector('#projectModal');
const guideModal = document.querySelector('#guideModal');
const toast = document.querySelector('#toast');
const board = document.querySelector('#kanban');
const form = document.querySelector('#issueForm');
const metadataForm = document.querySelector('#metadataForm');
const reportForm = document.querySelector('#reportForm');
const reportDataForm = document.querySelector('#reportDataForm');
const projectForm = document.querySelector('#projectForm');
const monthlyReportPage = document.querySelector('#monthlyReportPage');
const workspacePage = document.querySelector('.project-manager > .content:not(.monthly-report-page)');
const state = { issues: [], projects: [], laterSections: [], projectEditingIssues: new Set(), project: 'all', statuses: new Set(), tags: new Set(), tagCatalog: [], creationOptions: {}, query: '', view: 'board', cardView: 'full', draggedKey: null, draggedColumn: null, summaryFilter: 'all', reportCompletionIssues: [], pendingReport: null };
const apiUrl = new URL(window.location.href);
apiUrl.search = '';
apiUrl.hash = '';
apiUrl.searchParams.set('project_manager_api', 'issues');

const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
})[character]);
const bucketLabels = Object.fromEntries(
  [...document.querySelectorAll('[data-column][data-label], [data-bucket][data-label]')]
    .map(element => [element.dataset.bucket || element.dataset.column, element.dataset.label])
);
const complexityLabels = { low: 'Низкая', medium: 'Средняя', high: 'Высокая', maximum: 'Максимальная' };

function truncate(value, length) {
  const characters = Array.from(String(value || ''));
  return characters.length > length ? `${characters.slice(0, length).join('')}…` : characters.join('');
}

function formatIssueDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short' }).format(new Date(value));
}

function isoWeekValue(date = new Date()) {
  const target = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  target.setUTCDate(target.getUTCDate() + 4 - (target.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((target - yearStart) / 86400000) + 1) / 7);
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function weekForBucket(bucket) {
  const date = new Date();
  if (bucket === 'next') date.setDate(date.getDate() + 7);
  return isoWeekValue(date);
}

function weekDateRange(value) {
  const match = /^(\d{4})-W(\d{2})$/.exec(value);
  if (!match) return value;
  const januaryFourth = new Date(Date.UTC(Number(match[1]), 0, 4));
  const monday = new Date(januaryFourth);
  monday.setUTCDate(januaryFourth.getUTCDate() - (januaryFourth.getUTCDay() || 7) + 1 + (Number(match[2]) - 1) * 7);
  const friday = new Date(monday); friday.setUTCDate(monday.getUTCDate() + 4);
  const format = date => new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'UTC' }).format(date);
  return `${format(monday)}–${format(friday)}`;
}

function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
}

function targetColumn(issue) {
  return bucketLabels[issue.metadata?.bucket] && !['year', 'next_year'].includes(issue.metadata.bucket)
    ? issue.metadata.bucket
    : 'backlog';
}

function matchesStatus(issue) {
  return state.statuses.size === 0 || state.statuses.has(issue.status);
}

function renderStatusFilter() {
  const filter = document.querySelector('#statusFilter');
  const statuses = [...new Set(state.issues.map(issue => issue.status).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, 'ru'));
  state.statuses = new Set([...state.statuses].filter(status => statuses.includes(status)));
  filter.querySelector('.status-options').innerHTML = statuses.length
    ? statuses.map(status => `<label><input type="checkbox" value="${escapeHtml(status)}"${state.statuses.has(status) ? ' checked' : ''}><span>${escapeHtml(status)}</span></label>`).join('')
    : '<p>Статусы не найдены</p>';
  filter.querySelector('summary').textContent = state.statuses.size
    ? `Статусы Jira: ${state.statuses.size}`
    : 'Все статусы Jira';
}

function matchesTags(issue) {
  return state.tags.size === 0 || [...state.tags].every(tag => issue.metadata?.tags?.includes(tag));
}

function renderTagFilter() {
  const filter = document.querySelector('#tagFilter');
  state.tags = new Set([...state.tags].filter(tag => state.tagCatalog.includes(tag)));
  filter.querySelector('.tag-filter-options').innerHTML = state.tagCatalog.length
    ? state.tagCatalog.map(tag => `<label><input type="checkbox" value="${escapeHtml(tag)}"${state.tags.has(tag) ? ' checked' : ''}><span>${escapeHtml(tag)}</span></label>`).join('')
    : '<p>Теги ещё не добавлены</p>';
  filter.querySelector('summary').textContent = state.tags.size ? `Теги: ${state.tags.size}` : 'Все теги';
}

function renderTagPicker(selectedTags = []) {
  const selected = new Set(selectedTags);
  metadataForm.querySelector('.tag-picker-options').innerHTML = state.tagCatalog.length
    ? state.tagCatalog.map(tag => `<label><input type="checkbox" value="${escapeHtml(tag)}"${selected.has(tag) ? ' checked' : ''}><span>${escapeHtml(tag)}</span></label>`).join('')
    : '<p>Добавьте первый тег.</p>';
}

function isJiraCompleted(status) {
  return ['выполнено', 'закрыт'].includes(String(status || '').trim().toLowerCase());
}

function canCompleteStatus(status) {
  return !isJiraCompleted(status);
}

function renderLinkedIssues(issue, allowCompletion) {
  const block = metadataForm.querySelector('.linked-issues-block');
  const links = issue.linkedIssues || [];
  block.hidden = links.length === 0;
  block.querySelector('.linked-issues-list').innerHTML = links.map(link => {
    const canCompleteLinked = allowCompletion && canCompleteStatus(link.status);
    return `<div class="linked-issue-row"><div><small>${escapeHtml(link.relationship || 'Связана')}</small><a class="issue-link" href="${escapeHtml(link.url)}" target="_blank" rel="noopener">${escapeHtml(link.key)}</a><span>${escapeHtml(link.summary || 'Без названия')}</span><em>${escapeHtml(link.status || 'Без статуса')}</em></div>${canCompleteLinked ? `<label><input type="checkbox" name="linkedIssueKeys" value="${escapeHtml(link.key)}"> Также выполнить</label>` : ''}</div>`;
  }).join('');
}

function renderIssueProjects(issueKey) {
  const block = metadataForm.querySelector('.issue-project-options');
  const attached = state.projects.filter(project => project.issueKeys.includes(issueKey));
  const available = state.projects.filter(project => !project.issueKeys.includes(issueKey));
  const option = (project, checked = false) => `<label><input type="checkbox" value="${project.id}"${checked ? ' checked' : ''}><span>${escapeHtml(project.name)}</span><em>${project.year}</em></label>`;
  block.innerHTML = state.projects.length
    ? `${attached.map(project => option(project, true)).join('')}${available.length ? `<details><summary>Привязать ещё проект</summary><div>${available.map(project => option(project)).join('')}</div></details>` : ''}`
    : '<p>Проекты ещё не созданы.</p>';
}

function renderCreateFields() {
  const project = form.elements.project.value;
  const options = state.creationOptions[project];
  const fields = form.querySelector('.create-jira-fields');
  const component = form.elements.componentId;
  const version = form.elements.fixVersionId;
  fields.hidden = !options;
  component.required = Boolean(options?.requiredFields?.includes('component'));
  version.required = Boolean(options?.requiredFields?.includes('fixVersion'));
  component.innerHTML = '<option value="">Выберите компонент</option>' + (options?.components || [])
    .map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
  version.innerHTML = '<option value="">Выберите версию</option>' + (options?.versions || [])
    .map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
}

function matchesStatus(issue) {
  return state.statuses.size === 0 || state.statuses.has(issue.status);
}

function renderStatusFilter() {
  const filter = document.querySelector('#statusFilter');
  const statuses = [...new Set(state.issues.map(issue => issue.status).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, 'ru'));
  state.statuses = new Set([...state.statuses].filter(status => statuses.includes(status)));
  filter.querySelector('.status-options').innerHTML = statuses.length
    ? statuses.map(status => `<label><input type="checkbox" value="${escapeHtml(status)}"${state.statuses.has(status) ? ' checked' : ''}><span>${escapeHtml(status)}</span></label>`).join('')
    : '<p>Статусы не найдены</p>';
  filter.querySelector('summary').textContent = state.statuses.size
    ? `Статусы Jira: ${state.statuses.size}`
    : 'Все статусы Jira';
}

function matchesTags(issue) {
  return state.tags.size === 0 || [...state.tags].every(tag => issue.metadata?.tags?.includes(tag));
}

function renderTagFilter() {
  const filter = document.querySelector('#tagFilter');
  state.tags = new Set([...state.tags].filter(tag => state.tagCatalog.includes(tag)));
  filter.querySelector('.tag-filter-options').innerHTML = state.tagCatalog.length
    ? state.tagCatalog.map(tag => `<label><input type="checkbox" value="${escapeHtml(tag)}"${state.tags.has(tag) ? ' checked' : ''}><span>${escapeHtml(tag)}</span></label>`).join('')
    : '<p>Теги ещё не добавлены</p>';
  filter.querySelector('summary').textContent = state.tags.size ? `Теги: ${state.tags.size}` : 'Все теги';
}

function renderTagPicker(selectedTags = []) {
  const selected = new Set(selectedTags);
  metadataForm.querySelector('.tag-picker-options').innerHTML = state.tagCatalog.length
    ? state.tagCatalog.map(tag => `<label><input type="checkbox" value="${escapeHtml(tag)}"${selected.has(tag) ? ' checked' : ''}><span>${escapeHtml(tag)}</span></label>`).join('')
    : '<p>Добавьте первый тег.</p>';
}

function canCompleteStatus(status) {
  return !isJiraCompleted(status);
}

function renderLinkedIssues(issue, allowCompletion) {
  const block = metadataForm.querySelector('.linked-issues-block');
  const links = issue.linkedIssues || [];
  block.hidden = links.length === 0;
  block.querySelector('.linked-issues-list').innerHTML = links.map(link => {
    const canCompleteLinked = allowCompletion && canCompleteStatus(link.status);
    return `<div class="linked-issue-row"><div><small>${escapeHtml(link.relationship || 'Связана')}</small><a class="issue-link" href="${escapeHtml(link.url)}" target="_blank" rel="noopener">${escapeHtml(link.key)}</a><span>${escapeHtml(link.summary || 'Без названия')}</span><em>${escapeHtml(link.status || 'Без статуса')}</em></div>${canCompleteLinked ? `<label><input type="checkbox" name="linkedIssueKeys" value="${escapeHtml(link.key)}"> Также выполнить</label>` : ''}</div>`;
  }).join('');
}

function renderCreateFields() {
  const project = form.elements.project.value;
  const options = state.creationOptions[project];
  const fields = form.querySelector('.create-jira-fields');
  const component = form.elements.componentId;
  const version = form.elements.fixVersionId;
  fields.hidden = !options;
  component.required = Boolean(options?.requiredFields?.includes('component'));
  version.required = Boolean(options?.requiredFields?.includes('fixVersion'));
  component.innerHTML = '<option value="">Выберите компонент</option>' + (options?.components || [])
    .map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
  version.innerHTML = '<option value="">Выберите версию</option>' + (options?.versions || [])
    .map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
}

function issueCard(issue) {
  const project = escapeHtml(issue.project);
  const avatar = issue.assignee?.avatar
    ? `<img src="${escapeHtml(issue.assignee.avatar)}" alt="">`
    : escapeHtml(initials(issue.assignee?.name));
  const jiraDescription = issue.description
    ? `<p class="jira-description-preview" title="${escapeHtml(issue.description)}">${escapeHtml(truncate(issue.description, 100))}</p>`
    : '<p class="jira-description-preview muted">Описание в Jira не добавлено</p>';
  const complexity = complexityLabels[issue.metadata?.complexity] ? issue.metadata.complexity : 'low';
  const plannedWeek = issue.metadata?.plannedWeek;
  const completedWeek = issue.metadata?.completedWeek;
  const tags = issue.metadata?.tags || [];
  const linkedIssues = issue.linkedIssues || [];
  const projects = state.projects.filter(item => item.issueKeys.includes(issue.key));
  return `<article class="task-card" data-project="${project}" tabindex="0" draggable="true" data-key="${escapeHtml(issue.key)}" title="${escapeHtml(issue.description || 'Описание в Jira не добавлено')}">
    <div class="card-top"><a class="key issue-link ${project}-key" href="${escapeHtml(issue.url)}" target="_blank" rel="noopener" aria-label="Открыть ${escapeHtml(issue.key)} в Jira">${escapeHtml(issue.key)}</a><span class="complexity ${complexity}">${complexityLabels[complexity]}</span><span class="status-pill">${escapeHtml(issue.status)}</span></div>
    <h3>${escapeHtml(issue.summary)}</h3><p class="compact-description">${escapeHtml(issue.metadata?.shortDescription || issue.summary)}</p><div class="issue-created">Создано: ${escapeHtml(formatIssueDate(issue.created))}</div>${jiraDescription}${projects.length ? `<div class="card-projects">Проекты: ${projects.map(item => `<span>${escapeHtml(item.name)}</span>`).join('')}</div>` : ''}${linkedIssues.length ? `<div class="card-links">Связано: ${linkedIssues.map(link => `<a class="issue-link" href="${escapeHtml(link.url)}" target="_blank" rel="noopener">${escapeHtml(link.key)}</a>`).join(', ')}</div>` : ''}${tags.length ? `<div class="issue-tags">${tags.map(tag => `<span>${escapeHtml(tag)}</span>`).join('')}</div>` : ''}
    <div class="note-counts"><span>План: ${issue.metadata?.plannedActions?.length || 0}</span><span>Факт: ${issue.metadata?.facts?.length || 0}</span>${plannedWeek ? `<span>Неделя плана: ${escapeHtml(plannedWeek)}</span>` : ''}${completedWeek ? `<span>Выполнено: ${escapeHtml(completedWeek)}</span>` : ''}</div>
    <div class="card-meta"><span class="assignee" title="${escapeHtml(issue.assignee?.name || 'Не назначен')}">${avatar}</span><span>${escapeHtml(issue.type || 'Заявка')}</span><button class="edit-metadata" type="button" aria-label="Редактировать план">✎ План</button></div>
  </article>`;
}

function projectCard(project) {
  const issues = project.issueKeys.map(findIssue).filter(Boolean);
  const issueLink = issue => `<a class="issue-link" href="${escapeHtml(issue.url)}" target="_blank" rel="noopener"><b>${escapeHtml(issue.key)}</b><span>${escapeHtml(issue.summary)}</span><em>${escapeHtml(issue.status)}</em></a>`;
  const visibleIssues = issues.slice(0, 5);
  const remainingIssues = issues.slice(5);
  return `<article class="task-card project-card" tabindex="0" data-project-id="${project.id}">
    <div class="card-top"><span class="key">ПРОЕКТ</span><span class="status-pill">${issues.length} заявок</span></div>
    <h3>${escapeHtml(project.name)}</h3>${project.description ? `<p class="project-description">${escapeHtml(truncate(project.description, 140))}</p>` : ''}
    <div class="project-card-issues">${issues.length ? visibleIssues.map(issueLink).join('') + (remainingIssues.length ? `<details><summary>Ещё ${remainingIssues.length}</summary>${remainingIssues.map(issueLink).join('')}</details>` : '') : '<p>Заявки пока не привязаны</p>'}</div>
    <button class="edit-project" type="button">✎ Проект</button>
  </article>`;
}

function visibleIssues() {
  const today = new Date().toISOString().slice(0, 10);
  return state.issues.filter(issue => {
    if (issue.projectOnly) return false;
    const matchesProject = state.project === 'all' || issue.project === state.project;
    const searchFields = [
      issue.key,
      issue.summary,
      issue.description,
      issue.metadata?.shortDescription,
      ...(issue.metadata?.plannedActions || []).map(entry => entry.text),
      ...(issue.metadata?.facts || []).map(entry => entry.text)
    ].map(value => String(value || '').toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ').trim());
    const query = state.query.replaceAll('ё', 'е').replace(/\s+/g, ' ').trim();
    const matchesSummary = state.summaryFilter === 'all'
      || (state.summaryFilter === 'week' && targetColumn(issue) === 'week')
      || (state.summaryFilter === 'waiting' && /уточнение информации|waiting|pending|ожидает/i.test(issue.status || ''))
      || (state.summaryFilter === 'updated' && issue.updated?.slice(0, 10) === today);
    return matchesProject && matchesStatus(issue) && matchesTags(issue) && matchesSummary
      && (!query || searchFields.some(value => value.includes(query)));
  });
}

function render() {
  const issues = visibleIssues();
  document.querySelectorAll('.column').forEach(column => {
    if (['year', 'next_year'].includes(column.dataset.column)) {
      const year = Number(column.dataset.label);
      const projects = state.projects.filter(project => project.year === year);
      column.querySelector('.cards').innerHTML = projects.length
        ? projects.map(projectCard).join('')
        : '<div class="empty-card">На этот год проектов пока нет.</div>';
      column.querySelector('header b').textContent = projects.length;
      return;
    }
    if (column.dataset.column === 'later') {
      let total = 0;
      column.querySelectorAll('.later-section').forEach(section => {
        const sectionIssues = issues.filter(issue => targetColumn(issue) === section.dataset.bucket);
        section.querySelector('.cards').innerHTML = sectionIssues.length
          ? sectionIssues.map(issueCard).join('')
          : '<div class="empty-card">Заявок пока нет.</div>';
        const count = section.querySelector('.later-section-count');
        if (count) count.textContent = sectionIssues.length;
        total += sectionIssues.length;
      });
      column.querySelector('header b').textContent = total;
      return;
    }
    const columnIssues = issues.filter(issue => targetColumn(issue) === column.dataset.column);
    column.querySelector('.cards').innerHTML = columnIssues.length
      ? columnIssues.map(issueCard).join('')
      : '<div class="empty-card">В этой категории пока нет заявок.</div>';
    column.querySelector('header b').textContent = columnIssues.length;
  });
  document.querySelectorAll('.task-card').forEach(card => {
    if (card.classList.contains('project-card')) {
      card.addEventListener('click', event => {
        if (event.target.closest('.issue-link') || event.target.closest('details')) return;
        openProjectModal(state.projects.find(project => project.id === Number(card.dataset.projectId)));
      });
      card.addEventListener('keydown', event => { if (event.key === 'Enter') openProjectModal(state.projects.find(project => project.id === Number(card.dataset.projectId))); });
      return;
    }
    const issue = findIssue(card.dataset.key);
    card.addEventListener('click', event => {
      if (event.target.closest('.issue-link')) return;
      openMetadata(issue);
    });
    card.addEventListener('keydown', event => { if (event.key === 'Enter') openMetadata(issue); });
    card.addEventListener('dragstart', () => { state.draggedKey = card.dataset.key; card.classList.add('dragging'); });
    card.addEventListener('dragend', () => { state.draggedKey = null; card.classList.remove('dragging'); });
  });
  scheduleStickyColumnHeaders();
}

function findIssue(key) {
  return state.issues.find(issue => issue.key === key);
}

function updateSummary(totals = {}) {
  let total = 0;
  document.querySelectorAll('.project-tabs [data-project]:not([data-project="all"])').forEach(tab => {
    const project = tab.dataset.project;
    const count = totals[project] ?? state.issues.filter(i => !i.projectOnly && i.project === project).length;
    tab.querySelector('b').textContent = count;
    total += Number(count);
  });
  document.querySelector('[data-project="all"] b').textContent = total;
  document.querySelector('#activeTotal').textContent = total;
  document.querySelector('#weekTotal').textContent = state.issues.filter(issue => targetColumn(issue) === 'week').length;
  document.querySelector('#waitingTotal').textContent = state.issues.filter(issue => /уточнение информации|waiting|pending|ожидает/i.test(issue.status || '')).length;
  const today = new Date().toISOString().slice(0, 10);
  document.querySelector('#updatedTotal').textContent = state.issues.filter(issue => issue.updated?.slice(0, 10) === today).length;
}

async function readApiResponse(response) {
  const body = await response.text();
  try { return JSON.parse(body); } catch (error) {
    const message = /^\s*(?:<!doctype|<html)/i.test(body)
      ? `API вернул HTML вместо JSON (HTTP ${response.status}). Проверьте журнал PHP/Bitрикс.`
      : `API вернул некорректный ответ (HTTP ${response.status}).`;
    throw new Error(message, { cause: error });
  }
}

function showDiagnostics(diagnostics) {
  const panel = document.querySelector('#jiraDiagnostics');
  if (!diagnostics) { panel.hidden = true; return; }
  const labels = { baseUrl: 'Jira URL', username: 'Логин', password: 'Пароль (маска)', passwordLength: 'Длина пароля', passwordFingerprint: 'SHA-256 (первые 12)', method: 'Метод', url: 'Запрос Jira', httpStatus: 'HTTP статус', contentType: 'Content-Type', curlError: 'cURL', jiraResponse: 'Ответ Jira' };
  panel.querySelector('pre').textContent = Object.entries(diagnostics).map(([key, value]) => `${labels[key] || key}: ${value === '' ? '—' : value}`).join('\n');
  panel.hidden = false;
}

async function loadIssues() {
  document.querySelector('#integrationNotice').hidden = true;
  document.querySelectorAll('.cards').forEach(cards => { cards.innerHTML = '<div class="loading-card"></div><div class="loading-card"></div>'; });
  try {
    const response = await fetch(apiUrl, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    const data = await readApiResponse(response);
    if (!response.ok) { showDiagnostics(data.diagnostics); throw new Error(data.error || `Ошибка Jira (${response.status})`); }
    state.issues = Array.isArray(data.issues) ? data.issues : [];
    state.projects = Array.isArray(data.localProjects) ? data.localProjects : [];
    state.laterSections = Array.isArray(data.laterSections) ? data.laterSections : [];
    renderLaterSectionStructure();
    state.tagCatalog = [...new Set([...(data.tags || []), ...state.issues.flatMap(issue => issue.metadata?.tags || [])])]
      .sort((left, right) => left.localeCompare(right, 'ru'));
    state.creationOptions = data.creationOptions || {};
    renderCreateFields();
    renderStatusFilter(); renderTagFilter(); showDiagnostics(null); updateSummary(data.totals || {}); render();
  } catch (error) {
    document.querySelectorAll('.cards').forEach(cards => { cards.innerHTML = `<div class="error-card"><strong>Не удалось загрузить задачи</strong><br>${escapeHtml(error.message)}</div>`; });
    document.querySelector('#integrationNotice').hidden = false;
  }
}

function showToast(title, detail, error = false) {
  toast.querySelector('strong').textContent = title; toast.querySelector('small').textContent = detail;
  toast.classList.toggle('error', error); toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 4000);
}
function openModal() { renderCreateFields(); modal.hidden = false; form.elements.title.focus(); }
function closeModal() { modal.hidden = true; form.querySelector('.form-error').hidden = true; }

function renderProjectIssues(query = '') {
  const normalisedQuery = query.trim().toLowerCase();
  const option = (issue, checked = false) => `<label><input type="checkbox" value="${escapeHtml(issue.key)}"${checked ? ' checked' : ''}><span><b>${escapeHtml(issue.key)}</b> ${escapeHtml(issue.summary)}</span><em>${escapeHtml(issue.status)}</em></label>`;
  const attached = state.issues.filter(issue => state.projectEditingIssues.has(issue.key));
  const available = state.issues.filter(issue => !state.projectEditingIssues.has(issue.key)
    && (!normalisedQuery || `${issue.key} ${issue.summary}`.toLowerCase().includes(normalisedQuery)));
  projectForm.querySelector('.project-issue-options').innerHTML = `${attached.length ? `<div class="attached-project-issues">${attached.map(issue => option(issue, true)).join('')}</div>` : '<p>Привязанных заявок пока нет.</p>'}${available.length ? `<details${normalisedQuery ? ' open' : ''}><summary>Привязать ещё заявки (${available.length})</summary><div>${available.map(issue => option(issue)).join('')}</div></details>` : ''}`;
}

function openProjectModal(project = null, year = new Date().getFullYear()) {
  projectForm.reset();
  projectForm.elements.projectId.value = project?.id || '';
  projectForm.elements.name.value = project?.name || '';
  projectForm.elements.description.value = project?.description || '';
  projectForm.elements.year.value = String(project?.year || year);
  state.projectEditingIssues = new Set(project?.issueKeys || []);
  document.querySelector('#projectModalTitle').textContent = project ? 'Проект' : 'Новый проект';
  renderProjectIssues();
  projectForm.querySelector('.project-issue-search input').value = '';
  projectModal.hidden = false;
  projectForm.elements.name.focus();
}
function closeProjectModal() { projectModal.hidden = true; projectForm.querySelector('.form-error').hidden = true; }

function formatEntryDate(value) {
  return new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
}
function renderHistory(name, title, entries) {
  const block = metadataForm.querySelector(`[data-history="${name}"]`);
  block.innerHTML = entries?.length
    ? `<strong>${title}</strong><ol>${entries.map(entry => `<li><time>${escapeHtml(entry.week || 'Без недели')} · ${escapeHtml(formatEntryDate(entry.createdAt))}</time><textarea maxlength="10000" data-entry-date="${escapeHtml(entry.createdAt)}" data-entry-week="${escapeHtml(entry.week || '')}">${escapeHtml(entry.text)}</textarea></li>`).join('')}</ol>`
    : `<strong>${title}</strong><p>Записей пока нет.</p>`;
}
function updateCompletedWeekField(bucket) {
  const field = metadataForm.querySelector('.completed-week-field');
  field.hidden = bucket !== 'completed';
  if (bucket === 'completed' && !metadataForm.elements.completedWeek.value) {
    metadataForm.elements.completedWeek.value = isoWeekValue();
  }
}
function openMetadata(issue, bucket = targetColumn(issue)) {
  if (!issue) return;
  metadataForm.reset();
  metadataForm.elements.issueKey.value = issue.key;
  const jiraCompletionSuggested = bucket === 'completed' && !isJiraCompleted(issue.status);
  document.querySelector('#metadataTitle').textContent = jiraCompletionSuggested
    ? 'Выполнение заявки'
    : 'План заявки';
  document.querySelector('#metadataJiraStatus').textContent = issue.status || 'Без статуса';
  document.querySelector('#metadataJiraDetails').innerHTML = `<span>Инициатор: <strong>${escapeHtml(issue.reporter?.name || 'Не указан')}</strong></span><span>Создано: <strong>${escapeHtml(formatIssueDate(issue.created))}</strong></span><span>Обновлено: <strong>${escapeHtml(formatIssueDate(issue.updated))}</strong></span>`;
  const canCompleteInJira = canCompleteStatus(issue.status);
  metadataForm.querySelector('.complete-jira').hidden = !canCompleteInJira;
  metadataForm.querySelector('.complete-comment').hidden = !canCompleteInJira;
  metadataForm.elements.completeComment.placeholder = jiraCompletionSuggested
    ? 'Добавьте итоговый комментарий для выполнения заявки в Jira'
    : 'Укажите результат выполнения заявки';
  metadataForm.elements.completeComment.value = '';
  metadataForm.elements.bucket.value = bucket;
  metadataForm.elements.complexity.value = issue.metadata?.complexity || 'low';
  metadataForm.elements.plannedWeek.value = issue.metadata?.plannedWeek
    || (['week', 'next'].includes(bucket) ? weekForBucket(bucket) : '');
  metadataForm.elements.plannedActionWeek.value = metadataForm.elements.plannedWeek.value || isoWeekValue();
  metadataForm.elements.factWeek.value = issue.metadata?.completedWeek || isoWeekValue();
  metadataForm.elements.completedWeek.value = issue.metadata?.completedWeek || '';
  updateCompletedWeekField(bucket);
  renderLinkedIssues(issue, canCompleteInJira);
  renderIssueProjects(issue.key);
  renderTagPicker(issue.metadata?.tags || []);
  metadataForm.elements.newTag.value = '';
  metadataForm.elements.jiraDescription.value = issue.description || 'Описание в Jira не добавлено';
  metadataForm.elements.shortDescription.value = issue.metadata?.shortDescription || '';
  document.querySelector('#metadataSubtitle').textContent = `${issue.key} · ${issue.summary}`;
  renderHistory('plannedActions', 'Планируемые действия', issue.metadata?.plannedActions);
  renderHistory('facts', 'Факты', issue.metadata?.facts);
  metadataModal.hidden = false;
  metadataForm.elements.shortDescription.focus();
}
function closeMetadata() { metadataModal.hidden = true; metadataForm.querySelector('.form-error').hidden = true; }

async function saveMetadata(values) {
  const response = await fetch(apiUrl, { method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(values) });
  const data = await readApiResponse(response);
  if (!response.ok) throw new Error(data.error || `Ошибка сохранения (${response.status})`);
  const issue = findIssue(values.issueKey);
  if (issue) issue.metadata = data.metadata;
  const reportIssue = state.reportCompletionIssues.find(item => item.key === values.issueKey);
  if (reportIssue) reportIssue.metadata = data.metadata;
  if (Array.isArray(data.localProjects)) state.projects = data.localProjects;
  updateSummary(); render();
}

const jiraDialog = document.querySelector('#jiraDialog');
if (jiraDialog) {
  const addForm = jiraDialog.querySelector('form');
  const errorBox = jiraDialog.querySelector('[role="alert"]');
  const scopeSelect = jiraDialog.querySelector('#jiraScope');
  const currentScope = () => scopeSelect?.value || 'personal';
  scopeSelect?.addEventListener('change', () => {
    jiraDialog.querySelectorAll('[data-scope]').forEach(section => {
      section.hidden = section.dataset.scope !== currentScope();
    });
    errorBox.hidden = true;
    addForm.reset();
  });
  jiraDialog.querySelector('#resetJira')?.addEventListener('click', () => {
    if (window.confirm('Удалить личный список и использовать проекты по умолчанию?')) {
      changeProject('resetJiraProjects');
    }
  });
  async function changeProject(action, key) {
    const controls = jiraDialog.querySelectorAll('button, input, select');
    controls.forEach(control => { control.disabled = true; });
    errorBox.hidden = true;
    try {
      const response = await fetch(apiUrl, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, key, scope: currentScope(), sessid: metadataForm.elements.sessid.value })
      });
      const data = await readApiResponse(response);
      if (!response.ok || !data.ok) throw new Error(data.error || 'Не удалось изменить список проектов.');
      window.location.reload();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
      controls.forEach(control => { control.disabled = false; });
    }
  }
  document.querySelector('#manageJira').addEventListener('click', () => jiraDialog.showModal());
  jiraDialog.querySelector('.modal-close').addEventListener('click', () => jiraDialog.close());
  addForm.addEventListener('submit', event => {
    event.preventDefault();
    changeProject('addJiraProject', addForm.elements.key.value);
  });
  jiraDialog.querySelectorAll('[data-remove]').forEach(button => button.addEventListener('click', () => {
    const key = button.dataset.remove;
    const target = currentScope() === 'default' ? 'из списка по умолчанию' : 'из моего списка';
    if (window.confirm(`Убрать ${key} ${target}?`)) changeProject('removeJiraProject', key);
  }));
}

if (!form.elements.project.options.length) {
  document.querySelectorAll('#createBtn, .add-card').forEach(button => { button.disabled = true; });
}
document.querySelector('#createBtn').addEventListener('click', openModal);
document.querySelectorAll('.add-card').forEach(button => button.addEventListener('click', openModal));
document.querySelectorAll('.add-project').forEach(button => button.addEventListener('click', () => {
  openProjectModal(null, Number(button.closest('.column').dataset.label));
}));
modal.querySelector('.modal-close').addEventListener('click', closeModal);
modal.querySelector('.cancel').addEventListener('click', closeModal);
modal.addEventListener('click', event => { if (event.target === modal) closeModal(); });
form.elements.project.addEventListener('change', renderCreateFields);
metadataModal.querySelector('.modal-close').addEventListener('click', closeMetadata);
metadataModal.querySelector('.cancel').addEventListener('click', closeMetadata);
metadataModal.addEventListener('click', event => { if (event.target === metadataModal) closeMetadata(); });
projectModal.querySelector('.modal-close').addEventListener('click', closeProjectModal);
projectModal.querySelector('.cancel').addEventListener('click', closeProjectModal);
projectModal.addEventListener('click', event => { if (event.target === projectModal) closeProjectModal(); });
projectForm.querySelector('.project-issue-search input').addEventListener('input', event => renderProjectIssues(event.target.value));
projectForm.querySelector('.project-issue-options').addEventListener('change', event => {
  if (!event.target.matches('input[type="checkbox"]')) return;
  if (event.target.checked) state.projectEditingIssues.add(event.target.value);
  else state.projectEditingIssues.delete(event.target.value);
  renderProjectIssues(projectForm.querySelector('.project-issue-search input').value);
});
function closeReport() { reportModal.hidden = true; }
function closeGuide() { guideModal.hidden = true; }
document.querySelector('#helpBtn').addEventListener('click', () => { guideModal.hidden = false; guideModal.querySelector('.modal-close').focus(); });
guideModal.querySelector('.modal-close').addEventListener('click', closeGuide);
guideModal.addEventListener('click', event => { if (event.target === guideModal) closeGuide(); });
reportModal.querySelector('.modal-close').addEventListener('click', closeReport);
reportModal.querySelector('.cancel').addEventListener('click', closeReport);
reportModal.addEventListener('click', event => { if (event.target === reportModal) closeReport(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape') { closeModal(); closeMetadata(); closeProjectModal(); closeReport(); closeGuide(); reportDataModal.hidden = true; } });
metadataForm.elements.bucket.addEventListener('change', event => {
  if (['week', 'next'].includes(event.target.value)) {
    metadataForm.elements.plannedWeek.value = weekForBucket(event.target.value);
  }
  updateCompletedWeekField(event.target.value);
});
metadataForm.querySelector('.add-tag button').addEventListener('click', () => {
  const input = metadataForm.elements.newTag;
  const tag = input.value.trim();
  if (!tag) return;
  let canonicalTag = state.tagCatalog.find(item => item.toLowerCase() === tag.toLowerCase());
  if (!canonicalTag) {
    state.tagCatalog.push(tag);
    state.tagCatalog.sort((left, right) => left.localeCompare(right, 'ru'));
    canonicalTag = tag;
  }
  renderTagPicker([...metadataForm.querySelectorAll('.tag-picker-options input:checked')].map(field => field.value).concat(canonicalTag));
  input.value = '';
});
metadataForm.querySelector('.complete-jira').addEventListener('click', async event => {
  const issue = findIssue(metadataForm.elements.issueKey.value);
  const comment = metadataForm.elements.completeComment.value.trim();
  const linkedIssueKeys = [...metadataForm.querySelectorAll('[name="linkedIssueKeys"]:checked')]
    .map(field => field.value);
  const errorBox = metadataForm.querySelector('.form-error');
  if (!comment) {
    errorBox.textContent = 'Укажите комментарий для выполнения заявки в Jira.';
    errorBox.hidden = false;
    metadataForm.elements.completeComment.focus();
    return;
  }
  const linkedPrompt = linkedIssueKeys.length ? ` и связанные заявки ${linkedIssueKeys.join(', ')}` : '';
  if (!issue || !window.confirm(`Перевести ${issue.key}${linkedPrompt} в выполненный статус Jira?`)) return;
  const button = event.currentTarget;
  button.disabled = true; button.textContent = 'Выполняем…'; errorBox.hidden = true;
  try {
    const response = await fetch(apiUrl, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ action: 'complete', issueKey: issue.key, linkedIssueKeys, comment, sessid: metadataForm.elements.sessid.value })
    });
    const data = await readApiResponse(response);
    if (!response.ok) throw new Error(data.error || `Ошибка Jira (${response.status})`);
    const linkedErrors = (data.linkedIssues || []).filter(item => item.error);
    closeMetadata(); await loadIssues();
    showToast(
      linkedErrors.length ? 'Основная заявка выполнена' : 'Заявка выполнена',
      linkedErrors.length ? `Не выполнены: ${linkedErrors.map(item => item.key).join(', ')}` : `${issue.key} · ${data.issue.status}`,
      linkedErrors.length > 0
    );
  } catch (error) {
    errorBox.textContent = error.message; errorBox.hidden = false;
  } finally {
    button.disabled = false; button.textContent = 'Выполнить в Jira';
  }
});

function bindIssueDropZone(dropZone) {
  dropZone.addEventListener('dragover', event => {
    if (!state.draggedKey) return;
    event.preventDefault();
    dropZone.classList.add('drag-over');
  });
  dropZone.addEventListener('dragleave', event => { if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('drag-over'); });
  dropZone.addEventListener('drop', async event => {
    if (!state.draggedKey) return;
    event.preventDefault(); event.stopPropagation(); dropZone.classList.remove('drag-over');
    const issue = findIssue(state.draggedKey);
    const bucket = dropZone.dataset.bucket || dropZone.dataset.column;
    if (!issue || targetColumn(issue) === bucket) return;
    if (bucket === 'completed' && !isJiraCompleted(issue.status)) {
      openMetadata(issue, bucket);
      metadataForm.elements.completeComment.focus();
      return;
    }
    if (targetColumn(issue) === 'backlog' && bucket !== 'backlog') { openMetadata(issue, bucket); return; }
    try {
      const values = { issueKey: issue.key, bucket, sessid: metadataForm.elements.sessid.value };
      if (['week', 'next'].includes(bucket)) values.plannedWeek = weekForBucket(bucket);
      await saveMetadata(values);
      showToast('Категория изменена', `${issue.key} → ${bucketLabels[bucket]}`);
    } catch (error) { showToast('Не удалось переместить', error.message, true); }
  });
}

document.querySelectorAll('#kanban .column:not(.later-column)').forEach(bindIssueDropZone);

const collapsedLaterSectionsKey = 'project-manager.collapsed-later-sections.v2';

function collapsedLaterSections() {
  try {
    const stored = JSON.parse(localStorage.getItem(collapsedLaterSectionsKey) || '[]');
    return Array.isArray(stored) ? stored : [];
  } catch (error) {
    return [];
  }
}

function saveCollapsedLaterSections() {
  try {
    const buckets = [...document.querySelectorAll('.later-section.collapsed')].map(section => section.dataset.bucket);
    localStorage.setItem(collapsedLaterSectionsKey, JSON.stringify(buckets));
  } catch (error) {
    // Collapsing remains available when browser storage is disabled.
  }
}

function setLaterSectionCollapsed(section, collapsed) {
  section.classList.toggle('collapsed', collapsed);
  const toggle = section.querySelector('.later-section-toggle');
  if (!toggle) return;
  toggle.setAttribute('aria-expanded', String(!collapsed));
  toggle.setAttribute('aria-label', `${collapsed ? 'Развернуть' : 'Свернуть'} раздел «${section.dataset.label}»`);
}

function bindLaterSection(section) {
  bindIssueDropZone(section);
  const toggle = section.querySelector('.later-section-toggle');
  if (toggle) {
    setLaterSectionCollapsed(section, collapsedLaterSections().includes(section.dataset.bucket));
    toggle.addEventListener('click', () => {
      setLaterSectionCollapsed(section, !section.classList.contains('collapsed'));
      saveCollapsedLaterSections();
    });
  }
  const remove = section.querySelector('.delete-later-section');
  if (remove) remove.addEventListener('click', async () => {
    if (!confirm(`Удалить раздел «${section.dataset.label}»? Заявки останутся в колонке «Позже».`)) return;
    try {
      const response = await fetch(apiUrl, {
        method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ action: 'deleteLaterSection', sectionId: remove.dataset.sectionId, sessid: metadataForm.elements.sessid.value })
      });
      const data = await readApiResponse(response);
      if (!response.ok) throw new Error(data.error || `Ошибка API (${response.status})`);
      state.laterSections = data.laterSections || [];
      await loadIssues();
      showToast('Раздел удалён', 'Заявки перемещены в «Позже»');
    } catch (error) { showToast('Не удалось удалить раздел', error.message, true); }
  });
}

function renderLaterSectionStructure() {
  const container = board.querySelector('.later-sections');
  const sectionMarkup = state.laterSections.map(section => `<section class="later-section drop-zone" data-bucket="${escapeHtml(section.bucket)}" data-label="${escapeHtml(section.name)}"><div class="later-section-header"><button class="later-section-toggle" type="button" aria-expanded="true"><span>${escapeHtml(section.name)}</span><b class="later-section-count">0</b><i aria-hidden="true">⌄</i></button><button class="delete-later-section" type="button" data-section-id="${section.id}" aria-label="Удалить раздел «${escapeHtml(section.name)}»">×</button></div><div class="cards"></div></section>`).join('');
  const defaultHeading = state.laterSections.length
    ? '<button class="later-section-toggle" type="button" aria-expanded="true"><span>Без раздела</span><b class="later-section-count">0</b><i aria-hidden="true">⌄</i></button>'
    : '';
  container.innerHTML = `${sectionMarkup}<section class="later-section later-default drop-zone" data-bucket="deferred" data-label="${state.laterSections.length ? 'Без раздела' : 'Позже'}">${defaultHeading}<div class="cards"></div></section>`;
  state.laterSections.forEach(section => { bucketLabels[section.bucket] = section.name; });
  bucketLabels.deferred = state.laterSections.length ? 'Без раздела' : 'Позже';
  const select = metadataForm.elements.bucket;
  select.querySelectorAll('option[data-user-section]').forEach(option => option.remove());
  state.laterSections.forEach(section => {
    const option = document.createElement('option');
    option.value = section.bucket; option.textContent = `Позже → ${section.name}`; option.dataset.userSection = 'true';
    select.append(option);
  });
  container.querySelectorAll('.later-section').forEach(bindLaterSection);
}

const columnOrderKey = 'project-manager.issue-column-order.v2';

function issueColumns() {
  return [...board.querySelectorAll(':scope > .column')];
}

function saveColumnOrder() {
  try {
    localStorage.setItem(columnOrderKey, JSON.stringify(issueColumns().map(column => column.dataset.column)));
  } catch (error) {
    // Reordering remains available when browser storage is disabled.
  }
}

function restoreColumnOrder() {
  try {
    const order = JSON.parse(localStorage.getItem(columnOrderKey) || '[]');
    if (!Array.isArray(order)) return;
    const columns = new Map(issueColumns().map(column => [column.dataset.column, column]));
    order.forEach(key => { if (columns.has(key)) board.append(columns.get(key)); });
    columns.forEach(column => { if (!order.includes(column.dataset.column)) board.append(column); });
  } catch (error) {
    localStorage.removeItem(columnOrderKey);
  }
}

function moveColumn(column, direction) {
  const sibling = direction === 'left' ? column.previousElementSibling : column.nextElementSibling;
  if (!sibling) return;
  if (direction === 'left') board.insertBefore(column, sibling);
  else board.insertBefore(sibling, column);
  saveColumnOrder();
  column.querySelector('header').focus({ preventScroll: true });
}

restoreColumnOrder();
issueColumns().forEach(column => {
  const header = column.querySelector(':scope > header');
  header.tabIndex = 0;
  header.addEventListener('dragstart', event => {
    if (event.target.closest('button')) { event.preventDefault(); return; }
    state.draggedColumn = column.dataset.column;
    column.classList.add('column-dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/x-kanban-column', state.draggedColumn);
  });
  header.addEventListener('dragend', () => {
    state.draggedColumn = null;
    column.classList.remove('column-dragging');
    issueColumns().forEach(item => item.classList.remove('column-order-target'));
  });
  column.addEventListener('dragover', event => {
    if (!state.draggedColumn || state.draggedColumn === column.dataset.column) return;
    event.preventDefault();
    column.classList.add('column-order-target');
  });
  column.addEventListener('dragleave', event => {
    if (!column.contains(event.relatedTarget)) column.classList.remove('column-order-target');
  });
  column.addEventListener('drop', event => {
    if (!state.draggedColumn || state.draggedColumn === column.dataset.column) return;
    event.preventDefault();
    const dragged = board.querySelector(`[data-column="${state.draggedColumn}"]`);
    const box = column.getBoundingClientRect();
    board.insertBefore(dragged, event.clientX < box.left + box.width / 2 ? column : column.nextElementSibling);
    column.classList.remove('column-order-target');
    saveColumnOrder();
  });
  column.querySelectorAll('.move-column').forEach(button => {
    button.addEventListener('click', () => moveColumn(column, button.dataset.direction));
  });
});

document.querySelector('.add-later-section').addEventListener('click', async () => {
  const name = prompt('Название нового раздела в колонке «Позже»:')?.trim();
  if (!name) return;
  try {
    const response = await fetch(apiUrl, {
      method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ action: 'saveLaterSection', name, sessid: metadataForm.elements.sessid.value })
    });
    const data = await readApiResponse(response);
    if (!response.ok) throw new Error(data.error || `Ошибка API (${response.status})`);
    state.laterSections = data.laterSections || [];
    renderLaterSectionStructure(); render();
    showToast('Раздел добавлен', data.section.name);
  } catch (error) { showToast('Не удалось добавить раздел', error.message, true); }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = form.querySelector('[type="submit"]'); const errorBox = form.querySelector('.form-error');
  submit.disabled = true; submit.textContent = 'Создаём…'; errorBox.hidden = true;
  try {
    const response = await fetch(apiUrl, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    const data = await readApiResponse(response);
    if (!response.ok) { showDiagnostics(data.diagnostics); throw new Error(data.error || `Ошибка Jira (${response.status})`); }
    closeModal(); form.reset(); showToast(`Заявка ${data.issue.key} создана`, 'Добавлена в бэклог'); await loadIssues();
  } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; }
  finally { submit.disabled = false; submit.textContent = 'Создать заявку'; }
});

projectForm.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = projectForm.querySelector('[type="submit"]');
  const errorBox = projectForm.querySelector('.form-error');
  submit.disabled = true; submit.textContent = 'Сохраняем…'; errorBox.hidden = true;
  try {
    const values = Object.fromEntries(new FormData(projectForm));
    values.issueKeys = [...state.projectEditingIssues];
    const response = await fetch(apiUrl, { method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(values) });
    const data = await readApiResponse(response);
    if (!response.ok) throw new Error(data.error || `Ошибка сохранения (${response.status})`);
    const index = state.projects.findIndex(project => project.id === data.project.id);
    if (index >= 0) state.projects[index] = data.project; else state.projects.push(data.project);
    closeProjectModal(); render(); showToast('Проект сохранён', data.project.name);
  } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; }
  finally { submit.disabled = false; submit.textContent = 'Сохранить проект'; }
});

metadataForm.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = metadataForm.querySelector('[type="submit"]'); const errorBox = metadataForm.querySelector('.form-error');
  submit.disabled = true; submit.textContent = 'Сохраняем…'; errorBox.hidden = true;
  try {
    const values = Object.fromEntries(new FormData(metadataForm));
    values.tags = [...metadataForm.querySelectorAll('.tag-picker-options input:checked')].map(field => field.value);
    values.projectIds = [...metadataForm.querySelectorAll('.issue-project-options input:checked')].map(field => Number(field.value));
    ['plannedActions', 'facts'].forEach(name => {
      values[name] = [...metadataForm.querySelectorAll(`[data-history="${name}"] textarea`)].map(field => ({
        text: field.value,
        createdAt: field.dataset.entryDate,
        week: field.dataset.entryWeek
      }));
    });
    await saveMetadata(values); renderTagFilter(); closeMetadata(); showToast('План сохранён', `${values.issueKey} · ${bucketLabels[values.bucket]}`);
  } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; }
  finally { submit.disabled = false; submit.textContent = 'Сохранить'; }
});

document.querySelectorAll('.project-tabs button').forEach(tab => tab.addEventListener('click', () => {
  document.querySelectorAll('.project-tabs button').forEach(item => item.classList.remove('active'));
  tab.classList.add('active'); state.project = tab.dataset.project; render();
}));
function selectSummaryFilter(card) {
  state.summaryFilter = card.dataset.summaryFilter;
  document.querySelectorAll('.summary-card').forEach(item => item.classList.toggle('active', item === card));
  render();
}
document.querySelectorAll('.summary-card').forEach(card => {
  card.addEventListener('click', () => selectSummaryFilter(card));
  card.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); selectSummaryFilter(card);
    }
  });
});
document.querySelectorAll('.entity-tabs button').forEach(tab => tab.addEventListener('click', () => {
  document.querySelectorAll('.entity-tabs button').forEach(item => {
    const selected = item === tab;
    item.classList.toggle('active', selected);
    item.setAttribute('aria-selected', String(selected));
  });
  document.querySelector('#issuesPanel').hidden = tab.dataset.section !== 'issues';
  document.querySelector('#projectsPanel').hidden = tab.dataset.section !== 'projects';
  document.querySelector('.toolbar').hidden = tab.dataset.section !== 'issues';
  document.querySelector('.board-hint').hidden = tab.dataset.section !== 'issues';
}));
document.querySelector('#searchInput').addEventListener('input', event => { state.query = event.target.value.trim().toLowerCase(); render(); });
document.querySelector('#statusFilter').addEventListener('change', event => {
  if (!event.target.matches('input[type="checkbox"]')) return;
  if (event.target.checked) state.statuses.add(event.target.value); else state.statuses.delete(event.target.value);
  renderStatusFilter(); render();
});
document.querySelector('#statusFilter .clear-statuses').addEventListener('click', () => {
  state.statuses.clear(); renderStatusFilter(); render();
});
document.querySelector('#tagFilter').addEventListener('change', event => {
  if (!event.target.matches('input[type="checkbox"]')) return;
  if (event.target.checked) state.tags.add(event.target.value); else state.tags.delete(event.target.value);
  renderTagFilter(); render();
});
document.querySelector('#tagFilter .clear-tags').addEventListener('click', () => {
  state.tags.clear(); renderTagFilter(); render();
});
document.querySelector('#refreshBtn').addEventListener('click', loadIssues);
document.querySelectorAll('.view-switch button').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('.view-switch button').forEach(item => item.classList.remove('active'));
  button.classList.add('active'); state.view = button.dataset.view; board.classList.toggle('list-view', state.view === 'list');
}));
const cardViewStorageKey = 'project-manager.card-view.v1';
try {
  state.cardView = localStorage.getItem(cardViewStorageKey) === 'compact' ? 'compact' : 'full';
} catch (error) {
  state.cardView = 'full';
}
function applyCardView() {
  board.classList.toggle('compact-cards', state.cardView === 'compact');
  document.querySelectorAll('.card-view-switch button').forEach(button => {
    const active = button.dataset.cardView === state.cardView;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}
document.querySelectorAll('.card-view-switch button').forEach(button => button.addEventListener('click', () => {
  state.cardView = button.dataset.cardView;
  try { localStorage.setItem(cardViewStorageKey, state.cardView); } catch (error) { /* The view still works without storage. */ }
  applyCardView();
}));
applyCardView();
function defaultReportWeeks(date = new Date()) {
  const completed = new Date(date);
  if (date.getDay() >= 1 && date.getDay() <= 4) completed.setDate(completed.getDate() - 7);
  const planned = new Date(completed);
  planned.setDate(planned.getDate() + 7);
  return { completedWeek: isoWeekValue(completed), plannedWeek: isoWeekValue(planned) };
}

document.querySelector('#reportBtn').addEventListener('click', () => {
  const current = new Date();
  const { completedWeek, plannedWeek } = defaultReportWeeks(current);
  reportForm.elements.completedWeek.value = completedWeek;
  reportForm.elements.plannedWeek.value = plannedWeek;
  reportForm.elements.reportMonth.value = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}`;
  reportForm.elements.reportType.value = 'weekly';
  updateReportType();
  reportModal.hidden = false;
  reportForm.elements.completedWeek.focus();
});
function updateReportType() {
  const monthly = reportForm.elements.reportType.value === 'monthly';
  reportForm.querySelector('.weekly-report-fields').hidden = monthly;
  reportForm.querySelector('.monthly-report-fields').hidden = !monthly;
  reportForm.elements.completedWeek.required = !monthly;
  reportForm.elements.plannedWeek.required = !monthly;
  reportForm.elements.reportMonth.required = monthly;
  reportForm.querySelector('[type="submit"]').textContent = monthly ? 'Открыть отчёт' : 'Скачать Excel';
  reportModal.querySelector('.report-help').textContent = monthly
    ? 'Ежемесячный отчёт откроется на отдельной странице.'
    : `Итоги за ${weekDateRange(reportForm.elements.completedWeek.value)}. План на ${weekDateRange(reportForm.elements.plannedWeek.value)}.`;
}
for (const name of ['reportType', 'completedWeek', 'plannedWeek']) {
  reportForm.elements[name].addEventListener('change', updateReportType);
}

function openMonthlyReportPage() {
  document.querySelector('#monthlyReportMonth').value = reportForm.elements.reportMonth.value;
  closeReport();
  workspacePage.hidden = true;
  monthlyReportPage.hidden = false;
  document.querySelector('#monthlyReportMonth').focus();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function closeMonthlyReportPage() {
  monthlyReportPage.hidden = true;
  workspacePage.hidden = false;
  document.querySelector('#reportBtn').focus();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function renderMonthlyReport(month) {
  const submit = document.querySelector('#monthlyReportBuild');
  const copy = document.querySelector('#monthlyReportCopy');
  const errorBox = monthlyReportPage.querySelector('.monthly-report-error');
  const result = monthlyReportPage.querySelector('.monthly-report-page-result');
  submit.disabled = true; errorBox.hidden = true;
  try {
    const url = new URL(apiUrl);
    url.searchParams.set('report_month', month);
    const response = await fetch(url);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || `Ошибка загрузки (${response.status})`);
    const issues = (payload.issues || []).filter(issue =>
      requiresReportDetails(issue) && (state.project === 'all' || issue.project === state.project)
    );
    const projects = payload.localProjects || state.projects;
    const rows = issues.map(issue => {
      const projectNames = projects.filter(project => project.issueKeys.includes(issue.key)).map(project => project.name);
      const project = projectNames.join(', ');
      const description = issue.metadata?.shortDescription || issue.summary || 'Без описания';
      const fact = (issue.metadata?.facts || []).map(entry => entry.text).filter(Boolean).join('\n') || 'Факт не заполнен';
      const tooltip = `Описание из Jira:\n${issue.description || 'Не заполнено'}\n\nФакт:\n${fact}`;
      return { issue, project, description, tooltip };
    });
    result.innerHTML = rows.length ? rows.map(row => `<div class="monthly-report-line"><a class="monthly-report-key" href="${escapeHtml(row.issue.url)}" target="_blank" rel="noopener" title="${escapeHtml(row.tooltip)}">${escapeHtml(row.issue.key)}<span class="report-tooltip" role="tooltip">${escapeHtml(row.tooltip)}</span></a><span>${escapeHtml(row.description)}</span><span>${row.project ? `(${escapeHtml(row.project)})` : ''}</span></div>`).join('') : '<div class="monthly-report-empty">За выбранный месяц подходящих заявок нет.</div>';
    monthlyReportPage.dataset.copyText = rows.map(row => `${row.issue.key} ${row.description}${row.project ? ` (${row.project})` : ''}`).join('\n');
    copy.disabled = rows.length === 0;
    showToast('Месячный отчёт сформирован', `Заявок: ${issues.length}`);
  } catch (error) {
    errorBox.textContent = error.message; errorBox.hidden = false; copy.disabled = true;
  } finally { submit.disabled = false; }
}

document.querySelector('#monthlyReportBack').addEventListener('click', closeMonthlyReportPage);
document.querySelector('#monthlyReportBuild').addEventListener('click', () => {
  const month = document.querySelector('#monthlyReportMonth');
  if (month.reportValidity()) renderMonthlyReport(month.value);
});
document.querySelector('#monthlyReportCopy').addEventListener('click', async () => {
  const text = monthlyReportPage.dataset.copyText || '';
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch (error) {
    const textarea = document.createElement('textarea');
    textarea.value = text; textarea.style.position = 'fixed'; textarea.style.opacity = '0';
    document.body.append(textarea); textarea.select(); document.execCommand('copy'); textarea.remove();
  }
  showToast('Отчёт скопирован', 'Весь список помещён в буфер обмена');
});
function isReportIssueCompleted(issue) {
  return targetColumn(issue) === 'completed' || isJiraCompleted(issue.status);
}

function weeklyReportScope() {
  const boardIssues = state.issues.filter(issue => !issue.projectOnly);
  const boardKeys = new Set(boardIssues.map(issue => issue.key));
  const historicalCompletions = state.reportCompletionIssues.filter(issue =>
    !boardKeys.has(issue.key) && isReportIssueCompleted(issue)
  );
  return [...boardIssues, ...historicalCompletions].filter(issue =>
    (state.project === 'all' || issue.project === state.project) && matchesStatus(issue) && matchesTags(issue)
  );
}

function reportIssues(completedWeek, plannedWeek) {
  const scopedIssues = weeklyReportScope();
  return {
    completed: scopedIssues.filter(issue => isReportIssueCompleted(issue)
      ? issue.metadata?.completedWeek === completedWeek
      : entriesForWeek(issue.metadata?.facts, completedWeek).length > 0),
    planned: scopedIssues.filter(issue => !isReportIssueCompleted(issue)
      && entriesForWeek(issue.metadata?.plannedActions, plannedWeek).length > 0)
  };
}

function missingReportData(completedWeek, plannedWeek) {
  return weeklyReportScope().flatMap(issue => {
    const column = targetColumn(issue);
    const done = isReportIssueCompleted(issue);
    const completedInWeek = done && issue.metadata?.completedWeek === completedWeek;
    const hasFact = entriesForWeek(issue.metadata?.facts, completedWeek).length > 0;
    const fact = !hasFact && ((!done && column === 'week') || (completedInWeek && requiresReportDetails(issue)));
    const plan = !done && column === 'next' && !entriesForWeek(issue.metadata?.plannedActions, plannedWeek).length;
    const description = requiresReportDetails(issue) && (completedInWeek || (!done && hasFact))
      && !issue.metadata?.shortDescription?.trim();
    return fact || plan || description ? [{ issue, fact, plan, description }] : [];
  });
}

function entriesForWeek(entries, week) {
  return (entries || []).filter(entry => entry.week === week && entry.text?.trim());
}

function requiresReportDetails(issue) {
  return ['medium', 'high', 'maximum'].includes(issue.metadata?.complexity);
}

async function downloadReport(completedWeek, plannedWeek) {
  const { completed, planned } = reportIssues(completedWeek, plannedWeek);
  const systemName = issue => issue.project === 'ods'
    ? (issue.components || []).join(', ')
    : (issue.requestType || '');
  const issueRow = (issue, planWeek, factWeek) => ({
    task: issue.key,
    created: issue.created?.slice(0, 10) || '',
    system: systemName(issue),
    description: issue.metadata?.shortDescription || '',
    jiraDescription: issue.description || '',
    actions: entriesForWeek(issue.metadata?.plannedActions, planWeek).map(entry => entry.text).join('\n'),
    result: entriesForWeek(issue.metadata?.facts, factWeek).map(entry => entry.text).join('\n')
  });
  const completedRows = () => {
    const groupAsSupport = issue => isReportIssueCompleted(issue) && !requiresReportDetails(issue)
      && !entriesForWeek(issue.metadata?.facts, completedWeek).length
      && !entriesForWeek(issue.metadata?.plannedActions, completedWeek).length;
    const detailed = completed.filter(issue => !groupAsSupport(issue))
      .map(issue => issueRow(issue, completedWeek, completedWeek));
    const supportIssues = completed.filter(groupAsSupport);
    if (!supportIssues.length) return detailed;
    const projects = [...new Set(supportIssues.flatMap(issue => {
      const attached = state.projects.filter(project => project.issueKeys.includes(issue.key)).map(project => project.name);
      return attached.length ? attached : [issue.project.toUpperCase()];
    }))];
    detailed.push({
      task: supportIssues.map(issue => issue.key).join(', '),
      created: '',
      system: [...new Set(supportIssues.map(systemName).filter(Boolean))].join(', '),
      description: `Техподдержка по проектам ${projects.join(', ') || '—'}`,
      jiraDescription: supportIssues.map(issue => `${issue.key}: ${issue.description || '—'}`).join('\n\n'),
      actions: 'Техподдержка',
      result: `Выполнено: ${supportIssues.length}`
    });
    return detailed;
  };
  const includedKeys = new Set([...completed, ...planned].map(issue => issue.key));
  const other = weeklyReportScope().filter(issue =>
    !includedKeys.has(issue.key)
      && issue.metadata?.complexity !== 'low'
      && !isReportIssueCompleted(issue)
  ).map(issue => {
    const projectNames = state.projects
      .filter(project => project.issueKeys.includes(issue.key))
      .map(project => `${project.name} (${project.year})`);
    const shortDescription = issue.metadata?.shortDescription || '';
    return {
      task: issue.key,
      created: issue.created?.slice(0, 10) || '',
      status: [...(issue.metadata?.facts || [])].at(-1)?.text || '',
      description: [shortDescription, projectNames.length ? `Проекты: ${projectNames.join(', ')}` : ''].filter(Boolean).join('\n'),
      jiraDescription: issue.description || ''
    };
  });
  const submit = reportDataModal.hidden
    ? reportForm.querySelector('[type="submit"]')
    : reportDataForm.querySelector('[type="submit"]');
  const errorBox = submit.form.querySelector('.form-error');
  submit.disabled = true;
  errorBox.hidden = true;
  try {
    const reportUrl = new URL(apiUrl);
    reportUrl.searchParams.set('project_manager_api', 'report');
    const response = await fetch(reportUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessid: reportForm.elements.sessid.value,
        completedRange: weekDateRange(completedWeek), plannedRange: weekDateRange(plannedWeek),
        completed: completedRows(),
        planned: planned.map(issue => issueRow(issue, plannedWeek, plannedWeek)), other
      })
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || `Ошибка выгрузки (${response.status})`);
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await response.blob());
    link.download = `jira-report-${completedWeek}-${plannedWeek}.xlsx`;
    link.click(); URL.revokeObjectURL(link.href);
    closeReport(); reportDataModal.hidden = true;
    showToast('Excel-отчёт сформирован', `Итоги: ${completed.length}, план: ${planned.length}`);
  } catch (error) {
    errorBox.textContent = error.message; errorBox.hidden = false;
  } finally {
    submit.disabled = false;
  }
}

function openReportDataCheck(completedWeek, plannedWeek) {
  const missing = missingReportData(completedWeek, plannedWeek);
  if (!missing.length) return downloadReport(completedWeek, plannedWeek);
  reportDataForm.querySelector('.skip').hidden = missing.some(row => row.plan);
  reportDataForm.querySelector('.form-error').hidden = true;
  reportDataModal.querySelector('.report-data-help').textContent = missing.some(row => row.plan)
    ? `Заполните план на ${weekDateRange(plannedWeek)}. При необходимости добавьте факт за ${weekDateRange(completedWeek)}.`
    : `Дополните данные за ${weekDateRange(completedWeek)} или скачайте отчёт с имеющимися данными.`;
  state.pendingReport = { completedWeek, plannedWeek };
  reportDataForm.querySelector('.report-data-table').innerHTML = `<div class="report-data-row report-data-head">
      <strong>Задача</strong><strong>Дата</strong><strong>Название</strong><strong>Краткое описание</strong>
      <strong>Планируемые действия</strong><strong>Итог</strong>
    </div>` + missing.map(row => {
    const description = row.issue.metadata?.shortDescription || '';
    const jiraDescription = row.issue.description || 'Описание в Jira не заполнено';
    const existingPlan = entriesForWeek(row.issue.metadata?.plannedActions, plannedWeek).map(entry => entry.text).join('\n');
    const existingFact = entriesForWeek(row.issue.metadata?.facts, completedWeek).map(entry => entry.text).join('\n');
    return `
    <div class="report-data-row" data-key="${escapeHtml(row.issue.key)}">
      <strong class="report-issue-tooltip" tabindex="0">${escapeHtml(row.issue.key)}<span role="tooltip"><b>${escapeHtml(row.issue.summary || 'Без названия')}</b><small>${escapeHtml(jiraDescription)}</small></span></strong>
      <span>${escapeHtml(formatIssueDate(row.issue.created))}</span>
      <span title="${escapeHtml(row.issue.summary)}">${escapeHtml(truncate(row.issue.summary, 55))}</span>
      ${row.description ? `<label><span class="sr-only">Краткое описание</span><textarea aria-label="Краткое описание" class="quick-description" maxlength="5000"></textarea></label>` : `<span class="report-description" title="${escapeHtml(description)}">${escapeHtml(truncate(description, 85))}</span>`}
      ${row.plan ? `<label><span class="sr-only">План (${escapeHtml(plannedWeek)})</span><textarea aria-label="План ${escapeHtml(plannedWeek)}" class="quick-plan" required maxlength="10000"></textarea></label>` : `<span>${escapeHtml(existingPlan || '—')}</span>`}
      ${row.fact ? `<label><span class="sr-only">Факт (${escapeHtml(completedWeek)})</span><textarea aria-label="Факт ${escapeHtml(completedWeek)}" class="quick-fact" maxlength="10000"></textarea></label>` : `<span>${escapeHtml(existingFact || '—')}</span>`}
    </div>`;
  }).join('');
  reportModal.hidden = true; reportDataModal.hidden = false;
}

reportForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (reportForm.elements.reportType.value === 'monthly') {
    openMonthlyReportPage();
    return;
  }
  const completedWeek = reportForm.elements.completedWeek.value;
  const plannedWeek = reportForm.elements.plannedWeek.value;
  const submit = reportForm.querySelector('[type="submit"]');
  const errorBox = reportForm.querySelector('.form-error');
  submit.disabled = true;
  errorBox.hidden = true;
  try {
    const url = new URL(apiUrl);
    url.searchParams.set('report_week', completedWeek);
    const response = await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    const data = await readApiResponse(response);
    if (!response.ok) throw new Error(data.error || `Ошибка загрузки задач (${response.status})`);
    if (reportModal.hidden) return;
    state.reportCompletionIssues = data.issues;
    await openReportDataCheck(completedWeek, plannedWeek);
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    submit.disabled = false;
  }
});
reportDataModal.querySelector('.modal-close').addEventListener('click', () => { reportDataModal.hidden = true; });
reportDataModal.addEventListener('click', event => { if (event.target === reportDataModal) reportDataModal.hidden = true; });
reportDataForm.querySelector('.skip').addEventListener('click', () => {
  if (state.pendingReport && !reportDataForm.querySelector('[type="submit"]').disabled) downloadReport(state.pendingReport.completedWeek, state.pendingReport.plannedWeek);
});
reportDataForm.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = reportDataForm.querySelector('[type="submit"]');
  const errorBox = reportDataForm.querySelector('.form-error');
  submit.disabled = true; errorBox.hidden = true;
  try {
    const { completedWeek, plannedWeek } = state.pendingReport;
    const issues = new Map(weeklyReportScope().map(issue => [issue.key, issue]));
    const rows = [...reportDataForm.querySelectorAll('.report-data-row[data-key]')];
    const blankPlan = rows.map(row => row.querySelector('.quick-plan:required'))
      .find(input => input && !input.value.trim());
    if (blankPlan) {
      blankPlan.focus();
      throw new Error('Заполните планируемые действия для каждой задачи, отмеченной в форме.');
    }
    for (const row of rows) {
      const issue = issues.get(row.dataset.key);
      if (!issue) throw new Error(`Задача ${row.dataset.key} больше недоступна. Сформируйте отчёт заново.`);
      const plan = row.querySelector('.quick-plan:not([readonly])')?.value.trim() || '';
      const fact = row.querySelector('.quick-fact:not([readonly])')?.value.trim() || '';
      const shortDescription = row.querySelector('.quick-description:not([readonly])')?.value.trim() || '';
      if (!plan && !fact && !shortDescription) continue;
      await saveMetadata({
        issueKey: issue.key, bucket: targetColumn(issue), sessid: metadataForm.elements.sessid.value,
        ...(shortDescription ? { shortDescription } : {}),
        plannedAction: plan, plannedActionWeek: plannedWeek,
        fact, factWeek: completedWeek
      });
      row.querySelectorAll('textarea').forEach(input => {
        input.required = false;
        input.readOnly = true;
      });
    }
    await downloadReport(completedWeek, plannedWeek);
  } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; }
  finally { submit.disabled = false; }
});

function updateStickyColumnHeaders() {
  const stickyTop = document.querySelector('.entity-tabs').offsetHeight + 6;
  document.querySelectorAll('.board-panel:not([hidden]) .column').forEach(column => {
    const header = column.firstElementChild;
    const columnRect = column.getBoundingClientRect();
    const maximumOffset = Math.max(0, column.offsetHeight - header.offsetHeight);
    const offset = Math.min(maximumOffset, Math.max(0, stickyTop - columnRect.top));
    header.style.setProperty('--sticky-offset', `${offset}px`);
  });
}

let stickyFrame = null;
function scheduleStickyColumnHeaders() {
  if (stickyFrame !== null) return;
  stickyFrame = requestAnimationFrame(() => {
    stickyFrame = null;
    updateStickyColumnHeaders();
  });
}

window.addEventListener('scroll', scheduleStickyColumnHeaders, { passive: true });
window.addEventListener('resize', scheduleStickyColumnHeaders, { passive: true });
document.querySelectorAll('.entity-tabs button').forEach(tab => tab.addEventListener('click', () => {
  requestAnimationFrame(updateStickyColumnHeaders);
}));

loadIssues();
