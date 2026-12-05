import { cloneDefaultContent } from './cms-v2-data.js';

const THEME_KEY = 'cyberalfa-cms-theme';
function applyCmsTheme(theme) {
  const selected = theme === 'light' ? 'light' : 'dark';
  document.body.dataset.theme = selected;
  const button = document.getElementById('themeToggle');
  if (button) {
    button.textContent = selected === 'dark' ? '☀ Light mode' : '☾ Dark mode';
    button.setAttribute('aria-label', selected === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  }
}
try { applyCmsTheme(localStorage.getItem(THEME_KEY) || 'dark'); } catch { applyCmsTheme('dark'); }

const firebaseConfig = {
  apiKey: "AIzaSyCQ0P7Ph-gYKyD1RhUcHEtd155UpPLslpk",
  authDomain: "dashboard-dfc4b.firebaseapp.com",
  projectId: "dashboard-dfc4b",
  storageBucket: "dashboard-dfc4b.firebasestorage.app",
  messagingSenderId: "573840272334",
  appId: "1:573840272334:web:021236d32f576778f9d99f",
  measurementId: "G-3NZW8N8J2Z"
};

const $ = selector => document.querySelector(selector);
const $$ = selector => Array.from(document.querySelectorAll(selector));
const loginScreen = $('#loginScreen');
const appScreen = $('#appScreen');
const loginMessage = $('#loginMessage');
const saveStatus = $('#saveStatus');

let auth;
let db;
let currentUser = null;
let content = cloneDefaultContent();
let dirty = false;
let currentPanel = 'overview';
const panelStack = [];
const historyCache = new Map();


// Media Hub is a separate content area inside this same CMS session.
// It uses its own Firestore collections so portfolio/CV publishing stays isolated.
let storage;
let mediaHubItems = [];
let mediaHubSettings = {
  siteTitle: 'CyberAlfa Media Hub',
  siteDescription: 'Research demonstrations, educational lectures, tutorials and technical media.',
  accentColor: '#b7ff43'
};
let mediaHubLoaded = false;
let mediaHubDirty = false;
let mediaHubUploadCount = 0;
const mediaHubUploadTasks = new Map();
let mediaHubPublishedItems = new Map();
let mediaHubDraftBaseline = new Map();
const mediaHubPendingDeletes = new Map();

$('#themeToggle')?.addEventListener('click', () => {
  const next = document.body.dataset.theme === 'light' ? 'dark' : 'light';
  applyCmsTheme(next);
  try { localStorage.setItem(THEME_KEY, next); } catch {}
});

const schemas = {
  qualifications: [
    { key: 'status', label: 'Status label' },
    { key: 'state', label: 'Status type', type: 'select', options: [['ongoing','In progress'],['completed','Completed']] },
    { key: 'title', label: 'Qualification title' },
    { key: 'institution', label: 'Institution' },
    { key: 'description', label: 'Description', type: 'textarea', full: true }
  ],
  skills: [
    { key: 'number', label: 'Card number' },
    { key: 'title', label: 'Skill title' },
    { key: 'description', label: 'Description', type: 'textarea', full: true },
    { key: 'tags', label: 'Tags (separate with dots)' }
  ],
  research: [
    { key: 'code', label: 'Research code' },
    { key: 'title', label: 'Research title' },
    { key: 'description', label: 'Description', type: 'textarea', full: true },
    { key: 'status', label: 'Status label' },
    { key: 'url', label: 'Destination URL (optional)', type: 'url' },
    { key: 'button', label: 'Button label (optional)' }
  ],
  projects: [
    { key: 'number', label: 'Project number' },
    { key: 'category', label: 'Category / label' },
    { key: 'title', label: 'Project title' },
    { key: 'description', label: 'Description', type: 'textarea', full: true },
    { key: 'url', label: 'Project URL', type: 'url' },
    { key: 'button', label: 'Link label' },
    { key: 'featured', label: 'Use large featured card', type: 'checkbox', full: true }
  ],
  cvEducation: [
    { key: 'degree', label: 'Degree / Program' },
    { key: 'institution', label: 'Institution' },
    { key: 'startDate', label: 'Start date' },
    { key: 'endDate', label: 'End date / Present' },
    { key: 'details', label: 'Details', type: 'textarea', full: true }
  ],
  cvExperience: [
    { key: 'role', label: 'Role / Position' },
    { key: 'organization', label: 'Organization / Lab' },
    { key: 'startDate', label: 'Start date' },
    { key: 'endDate', label: 'End date / Present' },
    { key: 'details', label: 'Responsibilities / Research details', type: 'textarea', full: true }
  ],
  cvProjects: [
    { key: 'title', label: 'Project title' },
    { key: 'technologies', label: 'Technologies' },
    { key: 'date', label: 'Date / Year' },
    { key: 'url', label: 'Project URL', type: 'url' },
    { key: 'details', label: 'Project description', type: 'textarea', full: true }
  ],
  cvCertifications: [
    { key: 'title', label: 'Certification / Achievement' },
    { key: 'issuer', label: 'Issuer' },
    { key: 'date', label: 'Issue date / Year' },
    { key: 'credentialUrl', label: 'Credential URL', type: 'url' },
    { key: 'details', label: 'Details', type: 'textarea', full: true }
  ],
  cvSkills: [
    { key: 'name', label: 'Skill' },
    { key: 'level', label: 'Level / Context' },
    { key: 'details', label: 'Description (optional)', type: 'textarea', full: true }
  ],
  navLinks: [
    { key: 'label', label: 'Menu label' },
    { key: 'url', label: 'Destination (https:// or #section)', type: 'text' }
  ]
};

const collectionTitles = {
  qualifications: 'Qualification', skills: 'Skill', research: 'Research item',
  projects: 'Project', navLinks: 'Menu link', cvEducation: 'Education item', cvExperience: 'Experience item', cvProjects: 'CV project', cvCertifications: 'Certification', cvSkills: 'CV skill'
};

function setStatus(message, kind = '') {
  saveStatus.textContent = message;
  saveStatus.className = `status ${kind}`.trim();
}

function deepGet(object, path) {
  return path.split('.').reduce((value, key) => value?.[key], object);
}

function deepSet(object, path, value) {
  const parts = path.split('.');
  let target = object;
  for (const part of parts.slice(0, -1)) {
    if (!target[part] || typeof target[part] !== 'object') target[part] = {};
    target = target[part];
  }
  target[parts.at(-1)] = value;
}

// Merge saved CMS content with the newest schema without discarding saved arrays or legacy values.
function mergeContentWithDefaults(savedContent) {
  const defaults = cloneDefaultContent();
  const merge = (base, source) => {
    if (!source || typeof source !== 'object' || Array.isArray(source)) return source ?? base;
    const result = { ...base };
    Object.entries(source).forEach(([key, value]) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        result[key] = merge(base && typeof base[key] === 'object' && !Array.isArray(base[key]) ? base[key] : {}, value);
      } else {
        result[key] = value;
      }
    });
    return result;
  };

  const saved = savedContent && typeof savedContent === 'object' ? savedContent : {};
  const merged = merge(defaults, saved);
  const savedDesign = saved.design && typeof saved.design === 'object' ? saved.design : {};
  const legacyKeys = ['bg', 'panel', 'line', 'text', 'muted', 'green', 'green2'];

  // Before the dual-profile system, all colors were stored flat under design.*.
  // Preserve those existing choices as the starting Dark Mode palette.
  if (!savedDesign.dark || typeof savedDesign.dark !== 'object') {
    legacyKeys.forEach(key => {
      if (typeof savedDesign[key] === 'string' && /^#[0-9a-f]{6}$/i.test(savedDesign[key])) {
        merged.design.dark[key] = savedDesign[key];
      }
    });
  }
  return merged;
}

function markDirty() {
  dirty = true;
  setStatus('Unsaved changes', 'bad');
  updateCounts();
}

function updateCounts() {
  for (const key of ['qualifications','skills','research','projects']) {
    const target = $(`#count${key[0].toUpperCase()}${key.slice(1)}`);
    if (target) target.textContent = Array.isArray(content[key]) ? content[key].length : 0;
  }
}

function showPanel(name, remember = true) {
  const panel = $(`#${name}Panel`);
  if (!panel) return;
  if (remember && currentPanel !== name) panelStack.push(currentPanel);
  currentPanel = name;
  $$('.panel').forEach(element => element.classList.add('hidden'));
  panel.classList.remove('hidden');
  $$('.navbtn').forEach(button => button.classList.toggle('active', button.dataset.panel === name));
  if (name === 'navigation') renderCollection('navLinks');
  else if (schemas[name]) renderCollection(name);
  if (name === 'cv') ['cvEducation','cvExperience','cvProjects','cvCertifications','cvSkills'].forEach(renderCollection);
  if (name === 'history') loadHistory();
  if (name === 'mediaHub') {
    updateHeaderActions();
    if (!mediaHubLoaded) loadMediaHub().catch(error => showMediaHubError(error));
    else renderMediaHubItems();
  } else {
    updateHeaderActions();
  }
  $('#backButton').disabled = name === 'overview' && panelStack.length === 0;
}

function goBack() {
  const previous = panelStack.pop() || 'overview';
  showPanel(previous, false);
}

function fillBindings() {
  $$('[data-bind]').forEach(element => {
    const value = deepGet(content, element.dataset.bind);
    if (element.type === 'checkbox') element.checked = Boolean(value);
    else element.value = value ?? '';
  });
  updateCounts();
}

function makeField(collection, index, schema) {
  const wrapper = document.createElement('div');
  wrapper.className = `item-field${schema.full ? ' full' : ''}`;
  const label = document.createElement('label');
  label.textContent = schema.label;
  wrapper.appendChild(label);
  let input;
  if (schema.type === 'textarea') {
    input = document.createElement('textarea');
  } else if (schema.type === 'select') {
    input = document.createElement('select');
    for (const [value, labelText] of schema.options) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = labelText;
      input.appendChild(option);
    }
  } else if (schema.type === 'checkbox') {
    input = document.createElement('input');
    input.type = 'checkbox';
    input.style.width = '20px';
    input.style.height = '20px';
  } else {
    input = document.createElement('input');
    input.type = schema.type === 'url' ? 'url' : 'text';
  }
  input.dataset.array = collection;
  input.dataset.index = String(index);
  input.dataset.field = schema.key;
  const value = content[collection][index]?.[schema.key];
  if (input.type === 'checkbox') input.checked = Boolean(value);
  else input.value = value ?? '';
  wrapper.appendChild(input);
  return wrapper;
}

function renderCollection(collection) {
  const editorId = collection === 'navLinks' ? 'navigationEditor' : `${collection}Editor`;
  const container = $(`#${editorId}`);
  if (!container) return;
  container.replaceChildren();
  const entries = Array.isArray(content[collection]) ? content[collection] : [];
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = `There are no ${collectionTitles[collection].toLowerCase()} items yet. Use Add to create one.`;
    container.appendChild(empty);
  }
  entries.forEach((entry, index) => {
    const card = document.createElement('article');
    card.className = 'item-card';
    card.dataset.sortCard = 'true';
    card.dataset.sortCollection = collection;
    card.dataset.sortIndex = String(index);

    const top = document.createElement('div');
    top.className = 'item-top';
    const left = document.createElement('div');
    left.className = 'item-top-left';

    const drag = document.createElement('button');
    drag.type = 'button';
    drag.className = 'drag-handle';
    drag.draggable = true;
    drag.dataset.dragHandle = 'true';
    drag.dataset.sortCollection = collection;
    drag.dataset.sortIndex = String(index);
    drag.title = 'Drag to reorder';
    drag.setAttribute('aria-label', `Drag ${collectionTitles[collection]} ${index + 1} to reorder`);
    drag.textContent = '⠿';

    const heading = document.createElement('strong');
    heading.textContent = `${collectionTitles[collection]} ${index + 1}`;
    left.append(drag, heading);

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    const up = document.createElement('button');
    up.type = 'button';
    up.className = 'btn move-btn';
    up.dataset.moveCollection = collection;
    up.dataset.moveIndex = String(index);
    up.dataset.moveDirection = '-1';
    up.textContent = '↑';
    up.title = 'Move up';
    up.setAttribute('aria-label', `Move ${collectionTitles[collection]} ${index + 1} up`);
    up.disabled = index === 0;

    const down = document.createElement('button');
    down.type = 'button';
    down.className = 'btn move-btn';
    down.dataset.moveCollection = collection;
    down.dataset.moveIndex = String(index);
    down.dataset.moveDirection = '1';
    down.textContent = '↓';
    down.title = 'Move down';
    down.setAttribute('aria-label', `Move ${collectionTitles[collection]} ${index + 1} down`);
    down.disabled = index === entries.length - 1;

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn danger';
    remove.dataset.deleteCollection = collection;
    remove.dataset.deleteIndex = String(index);
    remove.textContent = 'Delete';
    actions.append(up, down, remove);
    top.append(left, actions);

    const fields = document.createElement('div');
    fields.className = 'item-fields';
    schemas[collection].forEach(schema => fields.appendChild(makeField(collection, index, schema)));
    card.append(top, fields);
    container.appendChild(card);
  });
}

function moveCollectionItem(collection, fromIndex, toIndex) {
  const items = content[collection];
  if (!Array.isArray(items) || fromIndex < 0 || toIndex < 0 || fromIndex >= items.length || toIndex >= items.length || fromIndex === toIndex) return;
  const [item] = items.splice(fromIndex, 1);
  items.splice(toIndex, 0, item);
  markDirty();
  renderCollection(collection);
}

function addItem(collection) {
  if (!schemas[collection]) {
    setStatus(`Unable to add ${collectionTitles[collection] || 'item'}: editor schema is unavailable.`, 'bad');
    return;
  }
  if (!Array.isArray(content[collection])) content[collection] = [];
  const blank = {};
  schemas[collection].forEach(schema => {
    blank[schema.key] = schema.type === 'checkbox' ? false : (schema.key === 'state' ? 'ongoing' : '');
  });
  if (collection === 'qualifications') blank.state = 'ongoing';
  if (collection === 'projects') blank.featured = false;
  content[collection].push(blank);
  markDirty();
  renderCollection(collection);
}

function validateContent() {
  const urlFields = [
    ['githubUrl', content.githubUrl], ['linkedinUrl', content.linkedinUrl],
    ['feedbackUrl', content.feedbackUrl], ['toolkitUrl', content.toolkitUrl],
    ['researchToolUrl', content.researchToolUrl], ['cv.website', content.cv?.website], ['cv.github', content.cv?.github], ['cv.linkedin', content.cv?.linkedin], ['media.logoUrl', content.media?.logoUrl],
    ['media.profileUrl', content.media?.profileUrl], ['media.backgroundVideoUrl', content.media?.backgroundVideoUrl]
  ];
  for (const [label, value] of urlFields) {
    if (!value) continue;
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'https:') throw new Error();
    } catch {
      throw new Error(`${label} must be a valid HTTPS URL.`);
    }
  }
  if (content.cv?.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(content.cv.email)) throw new Error('CV contact email address does not look valid.');
  if (content.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(content.contactEmail)) {
    throw new Error('Contact email address does not look valid.');
  }
  const requiredKeys = { cvEducation: 'degree', cvExperience: 'role', cvProjects: 'title', cvCertifications: 'title', cvSkills: 'name' };
  for (const collection of ['qualifications','skills','research','projects','cvEducation','cvExperience','cvProjects','cvCertifications','cvSkills']) {
    for (const [index, item] of (content[collection] || []).entries()) {
      const titleKey = requiredKeys[collection] || 'title';
      if (!String(item[titleKey] || '').trim()) throw new Error(`${collectionTitles[collection]} ${index + 1} needs ${titleKey}.`);
      for (const key of ['url', 'credentialUrl']) {
        if (!item[key]) continue;
        try { if (new URL(item[key]).protocol !== 'https:') throw new Error(); }
        catch { throw new Error(`${collectionTitles[collection]} ${index + 1} URL must use HTTPS.`); }
      }
    }
  }
}

function getPayload() {
  const snapshot = JSON.parse(JSON.stringify(content));
  snapshot.cv = snapshot.cv || {};
  snapshot.cv.education = snapshot.cvEducation || [];
  snapshot.cv.experience = snapshot.cvExperience || [];
  snapshot.cv.cvProjects = snapshot.cvProjects || [];
  snapshot.cv.certifications = snapshot.cvCertifications || [];
  snapshot.cv.skills = snapshot.cvSkills || [];
  return {
    content: snapshot,
    updatedAt: new Date().toISOString(),
    updatedBy: currentUser.uid,
    schemaVersion: 2
  };
}

async function saveDraft() {
  validateContent();
  const { doc, setDoc, serverTimestamp } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js');
  const payload = getPayload();
  payload.updatedAt = serverTimestamp();
  await setDoc(doc(db, 'sites', 'cyberalfa', 'content', 'draft'), payload);
  dirty = false;
  setStatus('Draft saved successfully', 'good');
}

async function publish() {
  validateContent();
  const { doc, setDoc, serverTimestamp, collection: makeCollection, addDoc } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js');
  const payload = getPayload();
  payload.updatedAt = serverTimestamp();
  await setDoc(doc(db, 'sites', 'cyberalfa', 'content', 'draft'), payload);
  await setDoc(doc(db, 'sites', 'cyberalfa', 'content', 'published'), payload);
  try {
    await addDoc(makeCollection(db, 'sites', 'cyberalfa', 'versions'), {
      content: JSON.parse(JSON.stringify(content)),
      createdAt: serverTimestamp(),
      createdBy: currentUser.uid,
      schemaVersion: 2
    });
  } catch (historyError) {
    console.warn('Published successfully, but the history snapshot could not be saved.', historyError);
  }
  dirty = false;
  setStatus('Published successfully', 'good');
  await loadHistory();
}

function dateLabel(timestamp) {
  if (!timestamp) return 'Date unavailable';
  const date = typeof timestamp.toDate === 'function' ? timestamp.toDate() : new Date(timestamp);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString();
}

async function loadHistory() {
  const container = $('#historyList');
  container.innerHTML = '<div class="empty">Loading version history…</div>';
  try {
    const { collection: makeCollection, getDocs, query, orderBy, limit } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js');
    const ref = makeCollection(db, 'sites', 'cyberalfa', 'versions');
    const snapshot = await getDocs(query(ref, orderBy('createdAt', 'desc'), limit(20)));
    container.replaceChildren();
    historyCache.clear();
    if (snapshot.empty) {
      container.innerHTML = '<div class="empty">No published versions are saved yet. Publish once to create the first restore point.</div>';
      return;
    }
    snapshot.forEach(documentSnapshot => {
      const data = documentSnapshot.data();
      historyCache.set(documentSnapshot.id, data.content);
      const row = document.createElement('div');
      row.className = 'history-row';
      const info = document.createElement('div');
      const heading = document.createElement('strong');
      heading.textContent = `Published version · ${dateLabel(data.createdAt)}`;
      const detail = document.createElement('p');
      detail.textContent = `Saved by: ${String(data.createdBy || 'CMS administrator').slice(0, 12)}…`;
      info.append(heading, detail);
      const restore = document.createElement('button');
      restore.className = 'btn';
      restore.type = 'button';
      restore.textContent = 'Restore to editor';
      restore.dataset.restoreVersion = documentSnapshot.id;
      row.append(info, restore);
      container.appendChild(row);
    });
  } catch (error) {
    container.innerHTML = '<div class="empty">Could not load history. Check Firestore rules and ensure the versions collection is readable by the admin.</div>';
    console.error(error);
  }
}

function openPreview() {
  const wrap = $('#previewWrap');
  const frame = $('#previewFrame');
  const previewOrigin = 'https://cyberalfa.netlify.app';
  wrap.classList.add('open');
  wrap.setAttribute('aria-hidden', 'false');
  frame.onload = () => {
    let attempts = 0;
    const send = () => {
      if (!frame.contentWindow) return;
      frame.contentWindow.postMessage({ type: 'CYBERALFA_CMS_PREVIEW', content: JSON.parse(JSON.stringify(content)) }, previewOrigin);
      attempts += 1;
      if (attempts < 10) window.setTimeout(send, 350);
    };
    send();
  };
  frame.src = `${previewOrigin}/home.html?cmsPreview=1&v=${Date.now()}`;
}


function updateHeaderActions() {
  const isMediaHub = currentPanel === 'mediaHub';
  const saveButton = $('#saveDraftButton');
  const publishButton = $('#publishButton');
  const previewButton = $('#previewButton');
  if (saveButton) saveButton.textContent = isMediaHub ? 'Save Media Draft' : 'Save Draft';
  if (publishButton) publishButton.textContent = isMediaHub ? 'Publish Media Hub' : 'Publish';
  if (previewButton) previewButton.hidden = isMediaHub;
}

function showMediaHubError(error) {
  const message = error?.message || String(error || 'Unknown error');
  const status = $('#mhStatus');
  if (status) { status.textContent = `Could not load: ${message}`; status.className = 'status bad'; }
  const list = $('#mhMediaList');
  if (list) {
    list.replaceChildren();
    const empty = document.createElement('div');
    empty.className = 'mh-empty';
    empty.textContent = `Media Hub could not connect to Firebase. Check the Media Hub Firestore Rules and Storage setup. ${message}`;
    list.appendChild(empty);
  }
  console.error('Media Hub:', error);
}

function mediaHubStatus(message, kind = '') {
  const target = $('#mhStatus');
  if (target) { target.textContent = message; target.className = `status ${kind}`.trim(); }
  setStatus(message, kind);
}

function markMediaHubDirty() {
  mediaHubDirty = true;
  mediaHubStatus('Media Hub has unsaved changes', 'bad');
}

function mediaHubId() {
  try { return crypto.randomUUID(); }
  catch { return `mh_${Date.now()}_${Math.random().toString(36).slice(2)}`; }
}

function mediaHubBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB','MB','GB','TB'];
  let size = bytes / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) { size /= 1024; index += 1; }
  return `${size.toFixed(size >= 100 ? 0 : 1)} ${units[index]}`;
}

function mediaHubFileType(file) {
  const mime = String(file?.type || '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  const ext = String(file?.name || '').split('.').pop().toLowerCase();
  const images = ['jpg','jpeg','png','gif','webp','avif','bmp','svg'];
  const videos = ['mp4','m4v','mov','webm','ogv','ogg','mkv','avi','3gp'];
  if (images.includes(ext)) return 'image';
  if (videos.includes(ext)) return 'video';
  return '';
}

function mediaHubContentType(file, type) {
  if (file.type) return file.type;
  const ext = String(file.name || '').split('.').pop().toLowerCase();
  const map = {
    jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', gif:'image/gif', webp:'image/webp', avif:'image/avif', bmp:'image/bmp', svg:'image/svg+xml',
    mp4:'video/mp4', m4v:'video/mp4', mov:'video/quicktime', webm:'video/webm', ogv:'video/ogg', ogg:'video/ogg', mkv:'video/x-matroska', avi:'video/x-msvideo', '3gp':'video/3gpp'
  };
  return map[ext] || (type === 'image' ? 'image/jpeg' : 'video/mp4');
}

function safeMediaUrl(value) {
  try {
    const parsed = new URL(String(value || ''));
    return parsed.protocol === 'https:' ? parsed.href : '';
  } catch { return ''; }
}

function fillMediaHubSettings() {
  const title = $('#mhSiteTitle');
  const description = $('#mhSiteDescription');
  const accent = $('#mhAccentColor');
  if (title) title.value = mediaHubSettings.siteTitle || 'CyberAlfa Media Hub';
  if (description) description.value = mediaHubSettings.siteDescription || '';
  if (accent) accent.value = /^#[0-9a-f]{6}$/i.test(mediaHubSettings.accentColor || '') ? mediaHubSettings.accentColor : '#b7ff43';
}

function sortMediaHubItems() {
  mediaHubItems.sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
  mediaHubItems.forEach((item, index) => { item.sortOrder = index; });
}

function mediaHubSignature(item) {
  const fields = [
    'title', 'description', 'category', 'mediaType', 'type', 'fileName', 'fileSize',
    'contentType', 'storagePath', 'downloadURL', 'thumbnailURL', 'thumbnailStoragePath',
    'featured', 'sortOrder', 'createdBy', 'createdAt'
  ];
  return JSON.stringify(Object.fromEntries(fields.map(field => [field, item?.[field] ?? null])));
}

function resetMediaHubDraftBaseline() {
  mediaHubDraftBaseline = new Map(mediaHubItems.map(item => [item.id, mediaHubSignature(item)]));
}

async function loadMediaHub() {
  mediaHubStatus('Loading Media Hub library…');
  const { collection: makeCollection, getDocs, doc, getDoc } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js');
  const draftStateRef = doc(db, 'sites', 'mediahub', 'content', 'draft');
  const publishedStateRef = doc(db, 'sites', 'mediahub', 'content', 'published');
  const [draftState, publishedState, draftSnapshot, publishedSnapshot] = await Promise.all([
    getDoc(draftStateRef), getDoc(publishedStateRef),
    getDocs(makeCollection(db, 'sites', 'mediahub', 'draftItems')),
    getDocs(makeCollection(db, 'sites', 'mediahub', 'publishedItems'))
  ]);
  const published = new Map();
  publishedSnapshot.forEach(snapshot => published.set(snapshot.id, { id: snapshot.id, ...snapshot.data() }));
  mediaHubPublishedItems = published;
  const hasSavedDraft = draftState.exists() && draftState.data()?.initialized === true;
  if (hasSavedDraft) {
    mediaHubItems = draftSnapshot.docs.map(snapshot => ({ id: snapshot.id, ...snapshot.data() }));
    mediaHubSettings = { ...mediaHubSettings, ...(draftState.data()?.settings || {}) };
  } else {
    mediaHubItems = Array.from(published.values()).map(item => ({ ...item }));
    if (publishedState.exists()) mediaHubSettings = { ...mediaHubSettings, ...(publishedState.data()?.settings || {}) };
  }
  sortMediaHubItems();
  // When there is no saved draft yet, published items must be copied into the
  // draft collection on the first save rather than treated as already stored.
  if (hasSavedDraft) resetMediaHubDraftBaseline();
  else mediaHubDraftBaseline = new Map();
  mediaHubLoaded = true;
  mediaHubDirty = false;
  fillMediaHubSettings();
  renderMediaHubItems();
  mediaHubStatus(`${mediaHubItems.length} item${mediaHubItems.length === 1 ? '' : 's'} loaded · draft library ready`, 'good');
}

function createMediaHubField(labelText, fieldName, value, options = {}) {
  const wrapper = document.createElement('label');
  wrapper.className = `mh-field${options.full ? ' full' : ''}${options.checkbox ? ' checkbox' : ''}`;
  const label = document.createElement('span');
  label.textContent = labelText;
  let input;
  if (options.checkbox) {
    input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Boolean(value);
  } else if (options.textarea) {
    input = document.createElement('textarea');
    input.value = value || '';
  } else {
    input = document.createElement('input');
    input.type = options.type || 'text';
    input.value = value || '';
  }
  input.dataset.mhField = fieldName;
  input.dataset.mhIndex = String(options.index);
  if (options.maxLength) input.maxLength = options.maxLength;
  if (options.placeholder) input.placeholder = options.placeholder;
  if (options.checkbox) wrapper.append(input, label);
  else wrapper.append(label, input);
  return wrapper;
}

function renderMediaHubItems() {
  const list = $('#mhMediaList');
  if (!list) return;
  sortMediaHubItems();
  const search = ($('#mhSearch')?.value || '').trim().toLowerCase();
  const categoryFilter = $('#mhCategoryFilter')?.value || 'all';
  const typeFilter = $('#mhTypeFilter')?.value || 'all';
  const categories = [...new Set(mediaHubItems.map(item => String(item.category || 'Other').trim()).filter(Boolean))].sort((a,b) => a.localeCompare(b));
  const categorySelect = $('#mhCategoryFilter');
  if (categorySelect) {
    const current = categorySelect.value || 'all';
    categorySelect.replaceChildren();
    const all = document.createElement('option'); all.value = 'all'; all.textContent = 'All categories'; categorySelect.appendChild(all);
    categories.forEach(category => { const option = document.createElement('option'); option.value = category; option.textContent = category; categorySelect.appendChild(option); });
    categorySelect.value = categories.includes(current) ? current : 'all';
  }
  const filtered = mediaHubItems.map((item, index) => ({ item, index })).filter(({item}) => {
    const type = item.mediaType || item.type || '';
    const haystack = `${item.title || ''} ${item.description || ''} ${item.category || ''}`.toLowerCase();
    return (!search || haystack.includes(search)) && (categoryFilter === 'all' || item.category === categoryFilter) && (typeFilter === 'all' || type === typeFilter);
  });
  list.replaceChildren();
  if (!filtered.length) {
    const empty = document.createElement('div'); empty.className = 'mh-empty';
    empty.textContent = mediaHubItems.length ? 'No media matches this search or filter.' : 'Your Media Hub library is empty. Upload photos or videos to add the first item.';
    list.appendChild(empty); return;
  }
  filtered.forEach(({item, index}) => {
    const card = document.createElement('article');
    card.className = 'mh-item-card';
    const head = document.createElement('div'); head.className = 'mh-item-head';
    const thumb = document.createElement('div'); thumb.className = 'mh-thumb';
    const type = item.mediaType || item.type || 'video';
    const thumbUrl = safeMediaUrl(item.thumbnailURL);
    const sourceUrl = safeMediaUrl(item.downloadURL);
    if (type === 'image' && sourceUrl) {
      const image = document.createElement('img'); image.src = sourceUrl; image.alt = item.title || 'Media image'; image.loading = 'lazy'; thumb.appendChild(image);
    } else if (thumbUrl) {
      const image = document.createElement('img'); image.src = thumbUrl; image.alt = `${item.title || 'Video'} thumbnail`; image.loading = 'lazy'; thumb.appendChild(image);
    } else {
      const mark = document.createElement('span'); mark.className = 'mh-video-mark'; mark.textContent = type === 'image' ? 'PHOTO' : '▶ VIDEO'; thumb.appendChild(mark);
    }
    const copy = document.createElement('div'); copy.className = 'mh-head-copy';
    const title = document.createElement('strong'); title.textContent = item.title || 'Untitled media';
    const meta = document.createElement('small'); meta.textContent = `${type === 'image' ? 'PHOTO' : 'VIDEO'} · ${item.category || 'Other'} · ${mediaHubBytes(item.fileSize)}`;
    copy.append(title, meta);
    const actions = document.createElement('div'); actions.className = 'mh-item-actions';
    const preview = document.createElement('button'); preview.type = 'button'; preview.className = 'btn'; preview.textContent = 'View'; preview.dataset.mhPreview = String(index); preview.disabled = !sourceUrl;
    const up = document.createElement('button'); up.type = 'button'; up.className = 'btn'; up.textContent = '↑'; up.title = 'Move up'; up.dataset.mhMove = String(index); up.dataset.direction = '-1'; up.disabled = index === 0;
    const down = document.createElement('button'); down.type = 'button'; down.className = 'btn'; down.textContent = '↓'; down.title = 'Move down'; down.dataset.mhMove = String(index); down.dataset.direction = '1'; down.disabled = index === mediaHubItems.length - 1;
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'btn danger'; remove.textContent = 'Delete'; remove.dataset.mhDelete = String(index);
    actions.append(preview, up, down, remove);
    head.append(thumb, copy, actions);
    const fields = document.createElement('div'); fields.className = 'mh-item-fields';
    fields.append(
      createMediaHubField('Title', 'title', item.title, { index, maxLength: 120 }),
      createMediaHubField('Category', 'category', item.category || 'Other', { index, maxLength: 60 }),
      createMediaHubField('Thumbnail / cover image URL (optional)', 'thumbnailURL', item.thumbnailURL, { index, type: 'url', placeholder: 'https://…' }),
      createMediaHubField('Feature on homepage', 'featured', item.featured, { index, checkbox: true }),
      createMediaHubField('Description', 'description', item.description, { index, textarea: true, full: true, maxLength: 1000 })
    );
    if (type === 'video') {
      const thumbnailPicker = document.createElement('label'); thumbnailPicker.className = 'mh-field full';
      const thumbnailLabel = document.createElement('span'); thumbnailLabel.textContent = item.thumbnailURL ? 'Replace thumbnail image (optional)' : 'Upload a thumbnail from your device (optional)';
      const thumbnailInput = document.createElement('input'); thumbnailInput.type = 'file'; thumbnailInput.accept = 'image/*'; thumbnailInput.dataset.mhThumbnail = String(index);
      thumbnailPicker.append(thumbnailLabel, thumbnailInput); fields.appendChild(thumbnailPicker);
    }
    card.append(head, fields);
    list.appendChild(card);
  });
}

function moveMediaHubItem(index, direction) {
  const target = index + direction;
  if (index < 0 || target < 0 || index >= mediaHubItems.length || target >= mediaHubItems.length) return;
  [mediaHubItems[index], mediaHubItems[target]] = [mediaHubItems[target], mediaHubItems[index]];
  sortMediaHubItems(); markMediaHubDirty(); renderMediaHubItems();
}

async function deleteMediaHubItem(index) {
  const item = mediaHubItems[index];
  if (!item) return;
  if (!confirm(`Remove “${item.title || item.fileName || 'this media'}” from the Media Hub draft? The public copy remains until you publish.`)) return;
  mediaHubItems.splice(index, 1);
  sortMediaHubItems(); markMediaHubDirty(); renderMediaHubItems();
  const publishedVersion = mediaHubPublishedItems.get(item.id);
  // Queue only files that are not currently backing the live published copy.
  // Keep the live file/thumbnail intact until the user publishes the deletion.
  if (item.storagePath && item.storagePath !== publishedVersion?.storagePath) {
    mediaHubPendingDeletes.set(`${item.id}:draft-file`, item.storagePath);
  }
  if (item.thumbnailStoragePath && item.thumbnailStoragePath !== publishedVersion?.thumbnailStoragePath) {
    mediaHubPendingDeletes.set(`${item.id}:draft-thumbnail`, item.thumbnailStoragePath);
  }
}

function renderMediaHubUploadRow(file, id) {
  const queue = $('#mhUploadQueue');
  const row = document.createElement('div'); row.className = 'mh-upload-row'; row.dataset.mhUploadRow = id;
  const detail = document.createElement('div');
  const name = document.createElement('div'); name.className = 'mh-upload-name'; name.textContent = file.name;
  const meta = document.createElement('div'); meta.className = 'mh-upload-meta';
  const state = document.createElement('span'); state.dataset.mhUploadState = id; state.textContent = `Preparing · ${mediaHubBytes(file.size)}`;
  const percent = document.createElement('span'); percent.dataset.mhUploadPercent = id; percent.textContent = '0%';
  meta.append(state, percent);
  const track = document.createElement('div'); track.className = 'mh-progress';
  const bar = document.createElement('span'); bar.dataset.mhUploadBar = id; track.appendChild(bar);
  detail.append(name, meta, track);
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'btn'; cancel.textContent = 'Cancel'; cancel.dataset.mhCancelUpload = id;
  row.append(detail, cancel); queue.appendChild(row);
  return row;
}

function updateMediaHubUploadRow(id, message, percentage, done = false) {
  const state = document.querySelector(`[data-mh-upload-state="${CSS.escape(id)}"]`);
  const percent = document.querySelector(`[data-mh-upload-percent="${CSS.escape(id)}"]`);
  const bar = document.querySelector(`[data-mh-upload-bar="${CSS.escape(id)}"]`);
  const cancel = document.querySelector(`[data-mh-cancel-upload="${CSS.escape(id)}"]`);
  if (state) state.textContent = message;
  if (percent) percent.textContent = `${Math.round(percentage)}%`;
  if (bar) bar.style.width = `${Math.max(0, Math.min(100, percentage))}%`;
  if (cancel && done) { cancel.disabled = true; cancel.textContent = 'Done'; }
}

async function uploadMediaFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const { ref, uploadBytesResumable, getDownloadURL } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js');
  const category = $('#mhDefaultCategory')?.value || 'Other';
  const description = $('#mhDefaultDescription')?.value || '';
  mediaHubUploadCount += files.length;
  try {
    for (const file of files) {
      const mediaType = mediaHubFileType(file);
      if (!mediaType) {
        const id = mediaHubId(); renderMediaHubUploadRow(file, id);
        updateMediaHubUploadRow(id, 'Skipped · choose an image or video file', 0, true);
        continue;
      }
      const id = mediaHubId();
      renderMediaHubUploadRow(file, id);
      const safeName = String(file.name || 'media').replace(/[^\w. ()-]/g, '_').slice(-140) || 'media';
      const storagePath = `mediahub/files/${currentUser.uid}/${id}/${safeName}`;
      const contentType = mediaHubContentType(file, mediaType);
      const objectRef = ref(storage, storagePath);
      const task = uploadBytesResumable(objectRef, file, {
        contentType,
        customMetadata: { ownerUid: currentUser.uid, mediaId: id, originalName: String(file.name || 'media').slice(0, 200) }
      });
      mediaHubUploadTasks.set(id, task);
      let downloadURL;
      try {
        downloadURL = await new Promise((resolve, reject) => {
          task.on('state_changed', snapshot => {
            const percent = snapshot.totalBytes ? (snapshot.bytesTransferred / snapshot.totalBytes) * 100 : 0;
            updateMediaHubUploadRow(id, `Uploading · ${mediaHubBytes(snapshot.bytesTransferred)} / ${mediaHubBytes(snapshot.totalBytes)}`, percent);
          }, error => reject(error), async () => {
            try { resolve(await getDownloadURL(task.snapshot.ref)); }
            catch (error) { reject(error); }
          });
        });
      } catch (error) {
        updateMediaHubUploadRow(id, error?.code === 'storage/canceled' ? 'Cancelled' : `Failed · ${error.message || 'upload error'}`, 0, true);
        throw error;
      } finally {
        mediaHubUploadTasks.delete(id);
      }
      mediaHubItems.push({
        id, title: String(file.name || 'Untitled media').replace(/\.[^.]+$/, ''),
        description, category, mediaType, fileName: file.name || 'media', fileSize: Number(file.size) || 0,
        contentType, storagePath, downloadURL, thumbnailURL: '', featured: false,
        sortOrder: mediaHubItems.length, createdBy: currentUser.uid, createdAt: new Date().toISOString()
      });
      sortMediaHubItems();
      mediaHubDirty = true;
      updateMediaHubUploadRow(id, 'Uploaded · saving draft metadata…', 100);
      renderMediaHubItems();
      await saveMediaHubDraft(true);
      updateMediaHubUploadRow(id, 'Saved to draft · not public yet', 100, true);
    }
    mediaHubStatus('Upload queue completed. Media is saved as draft until you publish.', 'good');
  } catch (error) {
    mediaHubStatus(`Upload stopped: ${error.message || error}`, 'bad');
    alert(`Media upload could not complete: ${error.message || error}`);
  } finally {
    mediaHubUploadCount = Math.max(0, mediaHubUploadCount - files.length);
    $('#mhFiles').value = '';
  }
}

async function uploadMediaHubThumbnail(index, file) {
  const item = mediaHubItems[index];
  if (!item || !file) return;
  if (mediaHubFileType(file) !== 'image') {
    alert('Please choose an image file for the video thumbnail.');
    return;
  }
  const { ref, uploadBytesResumable, getDownloadURL } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js');
  const id = mediaHubId();
  const safeName = String(file.name || 'thumbnail').replace(/[^\w. ()-]/g, '_').slice(-110) || 'thumbnail';
  const storagePath = `mediahub/files/${currentUser.uid}/${item.id}/thumbnail-${id}-${safeName}`;
  const task = uploadBytesResumable(ref(storage, storagePath), file, {
    contentType: mediaHubContentType(file, 'image'),
    customMetadata: { ownerUid: currentUser.uid, mediaId: item.id, purpose: 'thumbnail' }
  });
  mediaHubUploadCount += 1;
  try {
    const url = await new Promise((resolve, reject) => task.on('state_changed', snapshot => {
      const percent = snapshot.totalBytes ? (snapshot.bytesTransferred / snapshot.totalBytes) * 100 : 0;
      mediaHubStatus(`Uploading thumbnail · ${Math.round(percent)}%`);
    }, reject, async () => {
      try { resolve(await getDownloadURL(task.snapshot.ref)); }
      catch (error) { reject(error); }
    }));
    const previouslyPublished = mediaHubPublishedItems.get(item.id);
    if (item.thumbnailStoragePath && item.thumbnailStoragePath !== previouslyPublished?.thumbnailStoragePath) {
      mediaHubPendingDeletes.set(`${item.id}:old-thumbnail:${mediaHubId()}`, item.thumbnailStoragePath);
    }
    item.thumbnailStoragePath = storagePath;
    item.thumbnailURL = url;
    markMediaHubDirty();
    await saveMediaHubDraft(true);
    renderMediaHubItems();
    mediaHubStatus('Video thumbnail uploaded and saved to draft.', 'good');
  } catch (error) {
    mediaHubStatus(`Thumbnail upload failed: ${error.message || error}`, 'bad');
    alert(`Thumbnail upload failed: ${error.message || error}`);
  } finally {
    mediaHubUploadCount = Math.max(0, mediaHubUploadCount - 1);
  }
}

async function runMediaHubBatch(operations) {
  if (!operations.length) return;
  const { writeBatch } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js');
  const chunkSize = 400;
  for (let offset = 0; offset < operations.length; offset += chunkSize) {
    const batch = writeBatch(db);
    operations.slice(offset, offset + chunkSize).forEach(operation => {
      if (operation.type === 'delete') batch.delete(operation.ref);
      else batch.set(operation.ref, operation.data);
    });
    await batch.commit();
  }
}

function validateMediaHub() {
  if (!String(mediaHubSettings.siteTitle || '').trim()) throw new Error('Media Hub website title is required.');
  const accent = String(mediaHubSettings.accentColor || '');
  if (!/^#[0-9a-f]{6}$/i.test(accent)) throw new Error('Choose a valid six-digit accent color.');
  const ids = new Set();
  mediaHubItems.forEach((item, index) => {
    if (!String(item.title || '').trim()) throw new Error(`Media item ${index + 1} needs a title.`);
    if (!safeMediaUrl(item.downloadURL)) throw new Error(`Media item ${index + 1} has no valid uploaded file URL.`);
    if (!item.storagePath) throw new Error(`Media item ${index + 1} is missing its Storage path.`);
    if (ids.has(item.id)) throw new Error('Duplicate media item ID detected. Refresh the Media Hub library.');
    ids.add(item.id);
    if (item.thumbnailURL && !safeMediaUrl(item.thumbnailURL)) throw new Error(`Thumbnail URL on item ${index + 1} must use HTTPS.`);
  });
}

async function saveMediaHubDraft(silent = false) {
  validateMediaHub();
  const { doc, setDoc, serverTimestamp } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js');
  const currentIds = new Set(mediaHubItems.map(item => item.id));
  const operations = [];
  mediaHubItems.forEach((item, index) => {
    const normalizedItem = { ...item, sortOrder: index };
    if (mediaHubDraftBaseline.get(item.id) === mediaHubSignature(normalizedItem)) return;
    const itemRef = doc(db, 'sites', 'mediahub', 'draftItems', item.id);
    const payload = { ...normalizedItem, updatedAt: serverTimestamp(), updatedBy: currentUser.uid };
    operations.push({ type: 'set', ref: itemRef, data: payload });
  });
  mediaHubDraftBaseline.forEach((_signature, id) => {
    if (!currentIds.has(id)) operations.push({ type: 'delete', ref: doc(db, 'sites', 'mediahub', 'draftItems', id) });
  });
  await runMediaHubBatch(operations);
  await setDoc(doc(db, 'sites', 'mediahub', 'content', 'draft'), {
    initialized: true, settings: { ...mediaHubSettings }, itemCount: mediaHubItems.length,
    updatedAt: serverTimestamp(), updatedBy: currentUser.uid
  }, { merge: true });
  resetMediaHubDraftBaseline();
  if (mediaHubPendingDeletes.size) {
    const { ref, deleteObject } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js');
    const pending = Array.from(mediaHubPendingDeletes.entries());
    for (const [id, storagePath] of pending) {
      try { await deleteObject(ref(storage, storagePath)); mediaHubPendingDeletes.delete(id); }
      catch (error) { console.warn('Unused draft Storage object cleanup failed:', error); }
    }
  }
  mediaHubDirty = false;
  if (!silent) mediaHubStatus(`Draft saved · ${mediaHubItems.length} media item${mediaHubItems.length === 1 ? '' : 's'}`, 'good');
}

async function publishMediaHub() {
  validateMediaHub();
  await saveMediaHubDraft(true);
  const { collection: makeCollection, getDocs, doc, setDoc, serverTimestamp } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js');
  const [draftSnapshot, oldPublishedSnapshot] = await Promise.all([
    getDocs(makeCollection(db, 'sites', 'mediahub', 'draftItems')),
    getDocs(makeCollection(db, 'sites', 'mediahub', 'publishedItems'))
  ]);
  const newIds = new Set(draftSnapshot.docs.map(snapshot => snapshot.id));
  const newById = new Map(draftSnapshot.docs.map(snapshot => [snapshot.id, snapshot.data()]));
  const operations = [];
  draftSnapshot.forEach(snapshot => {
    const item = snapshot.data();
    const currentlyPublished = mediaHubPublishedItems.get(snapshot.id);
    if (currentlyPublished && mediaHubSignature(currentlyPublished) === mediaHubSignature(item)) return;
    operations.push({
      type: 'set',
      ref: doc(db, 'sites', 'mediahub', 'publishedItems', snapshot.id),
      data: { ...item, publishedAt: serverTimestamp(), publishedBy: currentUser.uid }
    });
  });
  const storagePathsToDelete = new Set();
  oldPublishedSnapshot.forEach(snapshot => {
    const oldItem = snapshot.data();
    const newItem = newById.get(snapshot.id);
    if (!newIds.has(snapshot.id)) {
      if (oldItem.storagePath) storagePathsToDelete.add(oldItem.storagePath);
      if (oldItem.thumbnailStoragePath) storagePathsToDelete.add(oldItem.thumbnailStoragePath);
      operations.push({ type: 'delete', ref: snapshot.ref });
    } else {
      if (oldItem.storagePath && oldItem.storagePath !== newItem.storagePath) storagePathsToDelete.add(oldItem.storagePath);
      if (oldItem.thumbnailStoragePath && oldItem.thumbnailStoragePath !== newItem.thumbnailStoragePath) storagePathsToDelete.add(oldItem.thumbnailStoragePath);
    }
  });
  await runMediaHubBatch(operations);
  await setDoc(doc(db, 'sites', 'mediahub', 'content', 'published'), {
    settings: { ...mediaHubSettings }, itemCount: draftSnapshot.size,
    updatedAt: serverTimestamp(), updatedBy: currentUser.uid
  }, { merge: true });

  // Remove Storage objects only after their public Firestore records have been removed.
  const { ref, deleteObject } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js');
  let cleanupFailures = 0;
  for (const storagePath of storagePathsToDelete) {
    try { await deleteObject(ref(storage, storagePath)); }
    catch (error) { cleanupFailures += 1; console.warn('Old Media Hub file cleanup failed:', error); }
  }
  mediaHubPublishedItems = new Map(draftSnapshot.docs.map(snapshot => [snapshot.id, { id: snapshot.id, ...snapshot.data() }]));
  mediaHubItems = draftSnapshot.docs.map(snapshot => ({ id: snapshot.id, ...snapshot.data() }));
  sortMediaHubItems(); resetMediaHubDraftBaseline(); mediaHubDirty = false;
  renderMediaHubItems();
  mediaHubStatus(cleanupFailures ? `Published successfully; ${cleanupFailures} old file(s) need Storage cleanup.` : `Media Hub published · ${mediaHubItems.length} item${mediaHubItems.length === 1 ? '' : 's'}`, cleanupFailures ? 'bad' : 'good');
}

function openMediaHubPreview(index) {
  const item = mediaHubItems[index];
  if (!item) return;
  const url = safeMediaUrl(item.downloadURL);
  if (!url) return;
  const dialog = $('#mhPreviewDialog');
  const contentArea = $('#mhPreviewContent');
  contentArea.replaceChildren();
  $('#mhPreviewTitle').textContent = item.title || 'Media preview';
  $('#mhPreviewCaption').textContent = item.description || '';
  const type = item.mediaType || item.type;
  if (type === 'image') {
    const image = document.createElement('img'); image.src = url; image.alt = item.title || 'Media image'; contentArea.appendChild(image);
  } else {
    const video = document.createElement('video'); video.src = url; video.controls = true; video.playsInline = true; video.preload = 'metadata';
    const poster = safeMediaUrl(item.thumbnailURL); if (poster) video.poster = poster;
    contentArea.appendChild(video);
  }
  if (typeof dialog.showModal === 'function') dialog.showModal();
}

function connectMediaHubEvents() {
  $('#mhSiteTitle')?.addEventListener('input', event => { mediaHubSettings.siteTitle = event.target.value; markMediaHubDirty(); });
  $('#mhSiteDescription')?.addEventListener('input', event => { mediaHubSettings.siteDescription = event.target.value; markMediaHubDirty(); });
  $('#mhAccentColor')?.addEventListener('input', event => { mediaHubSettings.accentColor = event.target.value; markMediaHubDirty(); });
  $('#mhSearch')?.addEventListener('input', renderMediaHubItems);
  $('#mhCategoryFilter')?.addEventListener('change', renderMediaHubItems);
  $('#mhTypeFilter')?.addEventListener('change', renderMediaHubItems);
  $('#mhPickFiles')?.addEventListener('click', () => $('#mhFiles')?.click());
  $('#mhFiles')?.addEventListener('change', event => uploadMediaFiles(event.target.files));
  const dropZone = $('#mhDropZone');
  if (dropZone) {
    ['dragenter','dragover'].forEach(type => dropZone.addEventListener(type, event => { event.preventDefault(); dropZone.classList.add('is-over'); }));
    ['dragleave','drop'].forEach(type => dropZone.addEventListener(type, event => { event.preventDefault(); dropZone.classList.remove('is-over'); }));
    dropZone.addEventListener('drop', event => uploadMediaFiles(event.dataTransfer?.files));
  }
  $('#mhRefreshButton')?.addEventListener('click', async () => {
    if (mediaHubDirty && !confirm('Discard unsaved Media Hub edits and reload the saved draft?')) return;
    mediaHubLoaded = false;
    try { await loadMediaHub(); } catch (error) { showMediaHubError(error); }
  });
  $('#mhClosePreview')?.addEventListener('click', () => {
    const dialog = $('#mhPreviewDialog');
    dialog.querySelectorAll('video').forEach(video => { video.pause(); video.removeAttribute('src'); video.load(); });
    dialog.close();
  });
  document.addEventListener('input', event => {
    const field = event.target.closest('[data-mh-field]');
    if (!field) return;
    const index = Number(field.dataset.mhIndex);
    const name = field.dataset.mhField;
    if (!mediaHubItems[index]) return;
    mediaHubItems[index][name] = field.type === 'checkbox' ? field.checked : field.value;
    if (name === 'thumbnailURL') mediaHubItems[index].thumbnailStoragePath = '';
    markMediaHubDirty();
    if (name === 'title' || name === 'category') {
      const cardTitle = field.closest('.mh-item-card')?.querySelector('.mh-head-copy strong');
      const cardMeta = field.closest('.mh-item-card')?.querySelector('.mh-head-copy small');
      if (cardTitle && name === 'title') cardTitle.textContent = field.value || 'Untitled media';
      if (cardMeta && name === 'category') {
        const item = mediaHubItems[index];
        cardMeta.textContent = `${item.mediaType === 'image' ? 'PHOTO' : 'VIDEO'} · ${field.value || 'Other'} · ${mediaHubBytes(item.fileSize)}`;
      }
    }
  });
  document.addEventListener('change', event => {
    const thumbnailPicker = event.target.closest('[data-mh-thumbnail]');
    if (thumbnailPicker) {
      const index = Number(thumbnailPicker.dataset.mhThumbnail);
      const file = thumbnailPicker.files?.[0];
      thumbnailPicker.value = '';
      if (file) uploadMediaHubThumbnail(index, file);
      return;
    }
    const field = event.target.closest('[data-mh-field]');
    if (field && field.type === 'checkbox') {
      const index = Number(field.dataset.mhIndex);
      if (mediaHubItems[index]) mediaHubItems[index][field.dataset.mhField] = field.checked;
      markMediaHubDirty();
    }
  });
  document.addEventListener('click', async event => {
    const preview = event.target.closest('[data-mh-preview]');
    if (preview) { openMediaHubPreview(Number(preview.dataset.mhPreview)); return; }
    const move = event.target.closest('[data-mh-move]');
    if (move) { moveMediaHubItem(Number(move.dataset.mhMove), Number(move.dataset.direction)); return; }
    const remove = event.target.closest('[data-mh-delete]');
    if (remove) { await deleteMediaHubItem(Number(remove.dataset.mhDelete)); return; }
    const cancel = event.target.closest('[data-mh-cancel-upload]');
    if (cancel) {
      const task = mediaHubUploadTasks.get(cancel.dataset.mhCancelUpload);
      if (task) task.cancel();
    }
  });
}

function showLogin(message = '') {
  loginScreen.classList.remove('hidden');
  appScreen.classList.add('hidden');
  loginMessage.textContent = message;
}

function showApp() {
  loginScreen.classList.add('hidden');
  appScreen.classList.remove('hidden');
  fillBindings();
  showPanel('overview', false);
  dirty = false;
  setStatus('Connected · ready to edit', 'good');
}

async function loadContent() {
  const { doc, getDoc } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js');
  const draftSnapshot = await getDoc(doc(db, 'sites', 'cyberalfa', 'content', 'draft'));
  if (draftSnapshot.exists() && draftSnapshot.data().content) {
    content = mergeContentWithDefaults(draftSnapshot.data().content);
    return 'Draft loaded';
  }
  const publishedSnapshot = await getDoc(doc(db, 'sites', 'cyberalfa', 'content', 'published'));
  if (publishedSnapshot.exists() && publishedSnapshot.data().content) {
    content = mergeContentWithDefaults(publishedSnapshot.data().content);
    return 'Published content loaded';
  }
  content = cloneDefaultContent();
  return 'Starter content loaded from your existing website';
}

function connectBindings() {
  document.addEventListener('input', event => {
    const element = event.target;
    if (element.matches('[data-bind]')) {
      const value = element.type === 'checkbox' ? element.checked : element.value;
      deepSet(content, element.dataset.bind, value);
      markDirty();
    } else if (element.matches('[data-array][data-index][data-field]')) {
      const arrayName = element.dataset.array;
      const index = Number(element.dataset.index);
      const field = element.dataset.field;
      if (content[arrayName]?.[index]) {
        content[arrayName][index][field] = element.type === 'checkbox' ? element.checked : element.value;
        markDirty();
      }
    }
  });
  document.addEventListener('change', event => {
    const element = event.target;
    if (element.matches('[data-array][data-index][data-field]') && element.type === 'checkbox') {
      const arrayName = element.dataset.array;
      const index = Number(element.dataset.index);
      const field = element.dataset.field;
      if (content[arrayName]?.[index]) content[arrayName][index][field] = element.checked;
      markDirty();
    }
  });
}

async function init() {
  const [{ initializeApp, getApps }, authModule] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js')
  ]);
  const { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut } = authModule;
  const [{ getFirestore }, { getStorage }] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js'),
    import('https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js')
  ]);
  const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
  storage = getStorage(app);

  $('#loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    loginMessage.textContent = 'Signing in…';
    try {
      await signInWithEmailAndPassword(auth, $('#loginEmail').value.trim(), $('#loginPassword').value);
      $('#loginPassword').value = '';
      loginMessage.textContent = '';
    } catch (error) {
      loginMessage.textContent = error.code === 'auth/invalid-credential'
        ? 'Email or password is incorrect.'
        : `Sign-in failed: ${error.message}`;
    }
  });

  onAuthStateChanged(auth, async user => {
    currentUser = user;
    if (!user) { showLogin(); return; }
    try {
      const message = await loadContent();
      showApp();
      setStatus(message, 'good');
    } catch (error) {
      showLogin(`Signed in, but Firestore could not be read. Check the CMS security rules. ${error.message}`);
      console.error(error);
    }
  });

  $('#logoutButton').addEventListener('click', async () => {
    if ((dirty || mediaHubDirty || mediaHubUploadCount > 0) && !confirm('You have unsaved changes or uploads in progress. Log out anyway?')) return;
    await signOut(auth);
  });
  $('#backButton').addEventListener('click', goBack);
  $('#previewButton').addEventListener('click', openPreview);
  $('#closePreviewButton').addEventListener('click', () => {
    $('#previewWrap').classList.remove('open');
    $('#previewWrap').setAttribute('aria-hidden', 'true');
    $('#previewFrame').src = 'about:blank';
  });
  $('#saveDraftButton').addEventListener('click', async () => {
    try {
      if (currentPanel === 'mediaHub') await saveMediaHubDraft();
      else await saveDraft();
    } catch (error) { setStatus(error.message, 'bad'); alert(error.message); }
  });
  $('#publishButton').addEventListener('click', async () => {
    const isMediaHub = currentPanel === 'mediaHub';
    const prompt = isMediaHub
      ? 'Publish the current Media Hub library to the public Media Hub website?'
      : 'Publish these changes to the public CyberAlfa website?';
    if (!confirm(prompt)) return;
    try {
      if (isMediaHub) await publishMediaHub();
      else await publish();
      alert(isMediaHub ? 'Media Hub has been published.' : 'Your CyberAlfa content has been published.');
    } catch (error) { setStatus(error.message, 'bad'); alert(error.message); }
  });
  $('#refreshHistoryButton').addEventListener('click', loadHistory);

  $$('.navbtn').forEach(button => button.addEventListener('click', () => showPanel(button.dataset.panel)));
  $$('[data-add]').forEach(button => button.addEventListener('click', () => addItem(button.dataset.add)));

  document.addEventListener('click', event => {
    const moveButton = event.target.closest('[data-move-collection]');
    if (moveButton) {
      const collection = moveButton.dataset.moveCollection;
      const index = Number(moveButton.dataset.moveIndex);
      const direction = Number(moveButton.dataset.moveDirection);
      moveCollectionItem(collection, index, index + direction);
      return;
    }
    const deleteButton = event.target.closest('[data-delete-collection]');
    if (deleteButton) {
      const collection = deleteButton.dataset.deleteCollection;
      const index = Number(deleteButton.dataset.deleteIndex);
      const label = collectionTitles[collection].toLowerCase();
      if (!confirm(`Delete this ${label} from your CMS draft? This does not change the live site until you publish.`)) return;
      content[collection].splice(index, 1);
      markDirty();
      renderCollection(collection);
      return;
    }
    const restoreButton = event.target.closest('[data-restore-version]');
    if (restoreButton) {
      const snapshot = historyCache.get(restoreButton.dataset.restoreVersion);
      if (!snapshot || !confirm('Load this version into the editor? Your current unsaved editor content will be replaced.')) return;
      content = mergeContentWithDefaults(JSON.parse(JSON.stringify(snapshot)));
      dirty = true;
      fillBindings();
      Object.keys(schemas).forEach(renderCollection);
      setStatus('Historical version loaded into editor — save or publish it to keep changes.', 'bad');
      showPanel('overview');
    }
  });

  let draggedItem = null;
  document.addEventListener('dragstart', event => {
    const handle = event.target.closest('[data-drag-handle]');
    if (!handle) return;
    const card = handle.closest('[data-sort-card]');
    if (!card) return;
    draggedItem = { collection: card.dataset.sortCollection, index: Number(card.dataset.sortIndex) };
    card.classList.add('is-dragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', `${draggedItem.collection}:${draggedItem.index}`);
    }
  });
  document.addEventListener('dragover', event => {
    const target = event.target.closest('[data-sort-card]');
    if (!target || !draggedItem || target.dataset.sortCollection !== draggedItem.collection) return;
    event.preventDefault();
    target.classList.add('drop-target');
  });
  document.addEventListener('dragleave', event => {
    const target = event.target.closest('[data-sort-card]');
    if (target) target.classList.remove('drop-target');
  });
  document.addEventListener('drop', event => {
    const target = event.target.closest('[data-sort-card]');
    if (!target || !draggedItem || target.dataset.sortCollection !== draggedItem.collection) return;
    event.preventDefault();
    const from = draggedItem.index;
    const to = Number(target.dataset.sortIndex);
    document.querySelectorAll('.drop-target,.is-dragging').forEach(node => node.classList.remove('drop-target','is-dragging'));
    moveCollectionItem(draggedItem.collection, from, to);
    draggedItem = null;
  });
  document.addEventListener('dragend', () => {
    document.querySelectorAll('.drop-target,.is-dragging').forEach(node => node.classList.remove('drop-target','is-dragging'));
    draggedItem = null;
  });

  window.addEventListener('beforeunload', event => {
    if (!dirty && !mediaHubDirty && mediaHubUploadCount === 0) return;
    event.preventDefault();
    event.returnValue = '';
  });

  connectBindings();
  connectMediaHubEvents();
}

init().catch(error => {
  console.error(error);
  showLogin(`CMS could not initialize: ${error.message}`);
});
