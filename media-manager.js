const firebaseConfig = {
  apiKey: "AIzaSyCQ0P7Ph-gYKyD1RhUcHEtd155UpPLslpk",
  authDomain: "dashboard-dfc4b.firebaseapp.com",
  projectId: "dashboard-dfc4b",
  storageBucket: "dashboard-dfc4b.firebasestorage.app",
  messagingSenderId: "573840272334",
  appId: "1:573840272334:web:021236d32f576778f9d99f",
  measurementId: "G-3NZW8N8J2Z"
};

const $ = (selector) => document.querySelector(selector);
const loginScreen = $('#loginScreen');
const appScreen = $('#appScreen');
const loginMessage = $('#loginMessage');
const uploadStatus = $('#uploadStatus');
const pageStatus = $('#pageStatus');
const progressWrap = $('#progressWrap');
const progressBar = $('#progressBar');
const progressLabel = $('#progressLabel');
const uploadButton = $('#uploadButton');
const saveButton = $('#saveDraft');
const publishButton = $('#publish');

let auth;
let db;
let storage;
let currentUser = null;
let mediaItems = [];
let dirty = false;
let uploadInProgress = false;

const sitesRoot = ['sites', 'mediahub'];
const mediaStateDoc = (state) => doc(db, ...sitesRoot, 'state', state);
const draftCollection = () => collection(db, ...sitesRoot, 'drafts');
const publicationCollection = (publicationId) => collection(db, ...sitesRoot, 'publications', publicationId, 'items');

function setStatus(element, message, kind = '') {
  element.textContent = message;
  element.className = `status ${kind}`.trim();
}

function showLogin(message = '') {
  loginScreen.classList.remove('hidden');
  appScreen.classList.add('hidden');
  loginMessage.textContent = message;
}

function showApp() {
  loginScreen.classList.add('hidden');
  appScreen.classList.remove('hidden');
  $('#accountLabel').textContent = `${currentUser?.email || 'Signed in'} · UID: ${currentUser?.uid || ''}`;
}

function markDirty(message = 'Unsaved Media Hub changes') {
  dirty = true;
  setStatus(pageStatus, message, 'bad');
}

function humanBytes(value) {
  if (!Number.isFinite(value) || value < 0) return '';
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) { size /= 1024; index += 1; }
  return `${size.toFixed(size >= 10 ? 0 : 1)} ${units[index]}`;
}

function dateLabel(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'Date unavailable';
}

function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = String(text);
  return element;
}

function cleanFilename(name) {
  return String(name || 'media-file').normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '').slice(-110) || 'media-file';
}

function inferMime(file) {
  if (file.type) return file.type.toLowerCase();
  const ext = String(file.name || '').split('.').pop().toLowerCase();
  const types = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
    mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg', mkv: 'video/x-matroska'
  };
  return types[ext] || '';
}

function validMediaFile(file) {
  const type = inferMime(file);
  return (type.startsWith('image/') && type !== 'image/svg+xml') || type.startsWith('video/');
}

function setProgress(percent, label) {
  progressWrap.classList.add('active');
  progressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  progressLabel.textContent = label;
}

function uploadFile(file, path, progressStart, progressSpan, label) {
  const mime = inferMime(file);
  const storageReference = ref(storage, path);
  const task = uploadBytesResumable(storageReference, file, {
    contentType: mime,
    customMetadata: { uploadedBy: currentUser.uid, mediaPurpose: 'cyberalfa-media-hub' }
  });
  return new Promise((resolve, reject) => {
    task.on('state_changed', snapshot => {
      const local = snapshot.totalBytes ? snapshot.bytesTransferred / snapshot.totalBytes : 0;
      const overall = progressStart + local * progressSpan;
      setProgress(overall, `${label}: ${Math.round(local * 100)}% · ${humanBytes(snapshot.bytesTransferred)} / ${humanBytes(snapshot.totalBytes)}`);
    }, reject, async () => {
      try {
        const downloadURL = await getDownloadURL(task.snapshot.ref);
        resolve({ downloadURL, storagePath: path, contentType: mime });
      } catch (error) { reject(error); }
    });
  });
}

function renderItems() {
  const root = $('#mediaItems');
  root.replaceChildren();
  $('#itemCount').textContent = `${mediaItems.length} ${mediaItems.length === 1 ? 'item' : 'items'}`;
  if (!mediaItems.length) {
    root.append(make('div', 'empty', 'No media entries yet. Use the upload form above to add your first lecture or POC.'));
    return;
  }

  mediaItems.forEach((item, index) => {
    const card = make('article', 'media-card');
    const top = make('div', 'media-top');
    const label = make('strong', '', `${index + 1}. ${item.mediaType === 'video' ? 'VIDEO' : 'IMAGE'} · ${item.kind === 'lecture' ? 'LECTURE' : 'POC'}`);
    const visibility = make('span', 'tag', item.visible === false ? 'HIDDEN ON SITE' : 'IN NEXT PUBLISH');
    top.append(label, visibility);

    const preview = make('div', 'media-preview');
    const previewUrl = item.thumbnailURL || (item.mediaType === 'image' ? item.downloadURL : '');
    if (previewUrl) {
      const image = make('img');
      image.src = previewUrl;
      image.alt = item.title || 'Media preview';
      image.loading = 'lazy';
      preview.append(image);
    } else {
      preview.append(make('span', '', item.mediaType === 'video' ? '▶ VIDEO PREVIEW' : 'IMAGE PREVIEW'));
    }

    const fields = make('div', 'card-fields');
    const addField = (labelText, fieldName, value, full = false, type = 'text') => {
      const wrapper = make('div', `field${full ? ' full' : ''}`);
      const labelNode = make('label', '', labelText);
      const control = type === 'textarea' ? make('textarea') : type === 'select' ? make('select') : make('input');
      if (type !== 'textarea' && type !== 'select') control.type = type;
      control.dataset.index = String(index);
      control.dataset.field = fieldName;
      if (type === 'textarea') control.value = value || '';
      else if (type === 'select') {
        [['lecture', 'Video Lecture'], ['poc', 'POC / Research']].forEach(([v, title]) => {
          const option = make('option', '', title); option.value = v; control.append(option);
        });
        control.value = value || 'poc';
      } else control.value = value || '';
      wrapper.append(labelNode, control);
      fields.append(wrapper);
    };
    addField('Title', 'title', item.title, true);
    addField('Category / Topic', 'category', item.category || '');
    addField('Content type', 'kind', item.kind || 'poc', false, 'select');
    addField('Description (optional)', 'description', item.description || '', true, 'textarea');

    const fileInfo = make('div', 'hint', `${item.fileName || 'Uploaded media'} · ${humanBytes(item.fileSize || 0)} · Added ${dateLabel(item.createdAt)}`);
    const checkline = make('label', 'checkline');
    const check = make('input'); check.type = 'checkbox'; check.checked = item.visible !== false;
    check.dataset.index = String(index); check.dataset.field = 'visible';
    checkline.append(check, make('span', '', 'Include in next publication'));

    const actions = make('div', 'card-actions');
    const reorder = make('div', 'reorder');
    const up = make('button', 'btn tiny', '↑ Move up'); up.type = 'button'; up.dataset.move = 'up'; up.dataset.index = String(index); up.disabled = index === 0;
    const down = make('button', 'btn tiny', '↓ Move down'); down.type = 'button'; down.dataset.move = 'down'; down.dataset.index = String(index); down.disabled = index === mediaItems.length - 1;
    reorder.append(up, down);
    const remove = make('button', 'btn danger tiny', 'Delete entry'); remove.type = 'button'; remove.dataset.delete = String(index);
    actions.append(reorder, remove);

    card.append(top, preview, fields, fileInfo, checkline, actions);
    root.append(card);
  });
}

async function loadPublicationItems(publicationId) {
  if (!publicationId) return [];
  const snapshot = await getDocs(query(publicationCollection(publicationId), orderBy('orderIndex', 'asc')));
  return snapshot.docs.map(itemDoc => ({ id: itemDoc.id, ...itemDoc.data() }));
}

async function loadMediaItems() {
  setStatus(pageStatus, 'Loading Media Hub entries…');
  const draftState = await getDoc(mediaStateDoc('draft'));
  if (draftState.exists() && draftState.data()?.hasDraft === true) {
    const snapshot = await getDocs(query(draftCollection(), orderBy('orderIndex', 'asc')));
    mediaItems = snapshot.docs.map(itemDoc => ({ id: itemDoc.id, ...itemDoc.data() }));
    setStatus(pageStatus, `Loaded saved draft · ${mediaItems.length} items`, 'good');
  } else {
    const currentState = await getDoc(mediaStateDoc('current'));
    const publicationId = currentState.exists() ? currentState.data()?.publicationId : '';
    mediaItems = await loadPublicationItems(publicationId);
    setStatus(pageStatus, `Loaded published library · ${mediaItems.length} items`, 'good');
  }
  dirty = false;
  renderItems();
}

async function runBatchOperations(operations) {
  const chunkSize = 450;
  for (let start = 0; start < operations.length; start += chunkSize) {
    const batch = writeBatch(db);
    operations.slice(start, start + chunkSize).forEach(operation => {
      if (operation.type === 'set') batch.set(operation.reference, operation.data);
      else batch.delete(operation.reference);
    });
    await batch.commit();
  }
}

async function syncDraft() {
  const existingSnapshot = await getDocs(draftCollection());
  const currentIds = new Set(mediaItems.map(item => item.id));
  const operations = [];
  mediaItems.forEach((item, index) => {
    const { id, ...data } = item;
    operations.push({
      type: 'set',
      reference: doc(db, ...sitesRoot, 'drafts', id),
      data: { ...data, id, orderIndex: index, updatedAt: new Date().toISOString(), updatedBy: currentUser.uid }
    });
  });
  existingSnapshot.docs.forEach(snapshotDoc => {
    if (!currentIds.has(snapshotDoc.id)) operations.push({ type: 'delete', reference: snapshotDoc.ref });
  });
  await runBatchOperations(operations);
  await setDoc(mediaStateDoc('draft'), {
    hasDraft: true,
    itemCount: mediaItems.length,
    updatedAt: serverTimestamp(),
    updatedBy: currentUser.uid
  });
}

function validateMediaItems() {
  mediaItems.forEach((item, index) => {
    if (!String(item.title || '').trim()) throw new Error(`Media entry ${index + 1} needs a title.`);
    if (!String(item.downloadURL || '').startsWith('https://') || !item.storagePath) throw new Error(`Media entry ${index + 1} is missing its uploaded media file.`);
    if (item.kind === 'lecture' && item.mediaType !== 'video') throw new Error(`Media entry ${index + 1}: video lectures must use a video file.`);
    if (!['image', 'video'].includes(item.mediaType)) throw new Error(`Media entry ${index + 1} has an unsupported media type.`);
  });
}

function collectStoragePaths(items) {
  const paths = new Set();
  items.forEach(item => {
    if (item.storagePath) paths.add(item.storagePath);
    if (item.thumbnailPath) paths.add(item.thumbnailPath);
  });
  return paths;
}

async function removeStorageObjectsNotIn(items, retainedPaths) {
  const paths = collectStoragePaths(items);
  let failures = 0;
  for (const path of paths) {
    if (retainedPaths.has(path)) continue;
    try { await deleteObject(ref(storage, path)); }
    catch (error) {
      if (error.code !== 'storage/object-not-found') {
        failures += 1;
        console.warn('Could not remove an unused Media Hub object:', path, error);
      }
    }
  }
  return failures;
}

async function saveDraft() {
  if (uploadInProgress) throw new Error('Wait for the current upload to finish before saving the draft.');
  validateMediaItems();
  const oldDraftSnapshot = await getDocs(draftCollection());
  const currentState = await getDoc(mediaStateDoc('current'));
  const activePublicationId = currentState.exists() ? currentState.data()?.publicationId : '';
  const activePublished = activePublicationId ? await getDocs(publicationCollection(activePublicationId)) : null;
  const retainedPaths = collectStoragePaths(mediaItems);
  activePublished?.docs.forEach(snapshotDoc => {
    const item = snapshotDoc.data();
    if (item.storagePath) retainedPaths.add(item.storagePath);
    if (item.thumbnailPath) retainedPaths.add(item.thumbnailPath);
  });
  await syncDraft();
  const removedDraftItems = oldDraftSnapshot.docs.map(snapshotDoc => snapshotDoc.data());
  const cleanupFailures = await removeStorageObjectsNotIn(removedDraftItems, retainedPaths);
  dirty = false;
  setStatus(pageStatus, `Draft saved · ${mediaItems.length} items${cleanupFailures ? ` · ${cleanupFailures} unused file(s) need manual cleanup` : ''}`, cleanupFailures ? 'bad' : 'good');
}

async function publishMedia() {
  if (uploadInProgress) throw new Error('Wait for the current upload to finish before publishing.');
  validateMediaItems();
  const visibleItems = mediaItems.filter(item => item.visible !== false);
  if (!visibleItems.length && mediaItems.length && !confirm('No entries are marked for publication. Publish an empty Media Hub page?')) return;
  if (!mediaItems.length && !confirm('Publish an empty Media Hub library?')) return;

  const oldDraftSnapshot = await getDocs(draftCollection());
  const oldState = await getDoc(mediaStateDoc('current'));
  const oldPublicationId = oldState.exists() ? oldState.data()?.publicationId : '';
  const oldPublishedItems = oldPublicationId ? await getDocs(publicationCollection(oldPublicationId)) : null;

  await syncDraft();
  const publicationId = `pub_${Date.now().toString(36)}_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const operations = visibleItems.map((item, index) => {
    const { id, ...data } = item;
    return {
      type: 'set',
      reference: doc(db, ...sitesRoot, 'publications', publicationId, 'items', id),
      data: { ...data, id, orderIndex: index, publishedAt: new Date().toISOString() }
    };
  });
  await runBatchOperations(operations);
  await setDoc(mediaStateDoc('current'), {
    publicationId,
    itemCount: visibleItems.length,
    publishedAt: serverTimestamp(),
    publishedBy: currentUser.uid
  });

  // Remove abandoned/unlisted files only after the new publication pointer is live.
  // Files still present in the manager draft are retained even when hidden from the public site.
  const retainedPaths = new Set();
  mediaItems.forEach(item => {
    if (item.storagePath) retainedPaths.add(item.storagePath);
    if (item.thumbnailPath) retainedPaths.add(item.thumbnailPath);
  });
  const obsoletePaths = new Set();
  oldDraftSnapshot.docs.forEach(snapshotDoc => {
    const item = snapshotDoc.data();
    if (item.storagePath) obsoletePaths.add(item.storagePath);
    if (item.thumbnailPath) obsoletePaths.add(item.thumbnailPath);
  });
  oldPublishedItems?.docs.forEach(snapshotDoc => {
    const item = snapshotDoc.data();
    if (item.storagePath) obsoletePaths.add(item.storagePath);
    if (item.thumbnailPath) obsoletePaths.add(item.thumbnailPath);
  });
  let cleanupFailures = 0;
  for (const path of obsoletePaths) {
    if (retainedPaths.has(path)) continue;
    try { await deleteObject(ref(storage, path)); }
    catch (error) {
      if (error.code !== 'storage/object-not-found') {
        cleanupFailures += 1;
        console.warn('Could not clean up an old Media Hub file:', path, error);
      }
    }
  }

  dirty = false;
  const cleanupNote = cleanupFailures ? ` · ${cleanupFailures} old file(s) need manual cleanup` : '';
  setStatus(pageStatus, `Published successfully · ${visibleItems.length} public items${cleanupNote}`, cleanupFailures ? 'bad' : 'good');
}

async function handleUpload(event) {
  event.preventDefault();
  if (uploadInProgress) return;
  const file = $('#mediaFile').files?.[0];
  const thumbnail = $('#thumbnailFile').files?.[0] || null;
  const title = $('#mediaTitle').value.trim();
  const kind = $('#mediaKind').value;
  const category = $('#mediaCategory').value.trim();
  const description = $('#mediaDescription').value.trim();
  if (!file) { setStatus(uploadStatus, 'Choose an image or video first.', 'bad'); return; }
  if (!title) { setStatus(uploadStatus, 'A title is required for each entry.', 'bad'); $('#mediaTitle').focus(); return; }
  if (!validMediaFile(file)) { setStatus(uploadStatus, 'Only image and video files are accepted.', 'bad'); return; }
  const mediaType = inferMime(file).startsWith('video/') ? 'video' : 'image';
  if (kind === 'lecture' && mediaType !== 'video') { setStatus(uploadStatus, 'Video Lecture entries must use a video file. Select POC / Research for image entries.', 'bad'); return; }
  if (thumbnail && (!inferMime(thumbnail).startsWith('image/') || inferMime(thumbnail) === 'image/svg+xml')) { setStatus(uploadStatus, 'The custom thumbnail must be an image.', 'bad'); return; }

  uploadInProgress = true;
  uploadButton.disabled = true;
  saveButton.disabled = true;
  publishButton.disabled = true;
  $('#uploadForm').querySelectorAll('input,select,textarea').forEach(element => element.disabled = true);
  progressWrap.classList.add('active');
  setProgress(0, `Preparing ${file.name} · ${humanBytes(file.size)}`);
  setStatus(uploadStatus, 'Uploading media… Keep this tab open until the upload completes.');

  const itemId = crypto.randomUUID();
  const basePath = `mediahub/${currentUser.uid}/${itemId}`;
  let uploadedMediaPath = '';
  try {
    const mediaPath = `${basePath}/media-${cleanFilename(file.name)}`;
    uploadedMediaPath = mediaPath;
    const uploadedMedia = await uploadFile(file, mediaPath, 0, thumbnail ? 88 : 100, 'Media upload');
    let uploadedThumbnail = null;
    if (thumbnail) {
      const thumbnailPath = `${basePath}/thumbnail-${cleanFilename(thumbnail.name)}`;
      uploadedThumbnail = await uploadFile(thumbnail, thumbnailPath, 88, 12, 'Thumbnail upload');
    }
    const item = {
      id: itemId,
      title,
      description,
      category: category || (kind === 'lecture' ? 'General Learning' : 'General Research'),
      kind,
      mediaType,
      fileName: file.name,
      fileSize: file.size,
      contentType: uploadedMedia.contentType,
      storagePath: uploadedMedia.storagePath,
      downloadURL: uploadedMedia.downloadURL,
      thumbnailPath: uploadedThumbnail?.storagePath || '',
      thumbnailURL: uploadedThumbnail?.downloadURL || (mediaType === 'image' ? uploadedMedia.downloadURL : ''),
      createdAt: new Date().toISOString(),
      visible: $('#mediaVisible').checked,
      orderIndex: mediaItems.length
    };
    mediaItems.push(item);
    dirty = true;
    renderItems();
    $('#uploadForm').reset();
    $('#mediaKind').value = kind;
    $('#mediaVisible').checked = true;
    progressBar.style.width = '100%';
    setProgress(100, 'Upload complete');
    setStatus(uploadStatus, 'Upload complete. Save Draft to keep it private, then Publish when ready.', 'good');
    setStatus(pageStatus, 'New media item added to the draft editor.', 'good');
  } catch (error) {
    if (uploadedMediaPath) {
      try { await deleteObject(ref(storage, uploadedMediaPath)); } catch (_) {}
    }
    console.error(error);
    setStatus(uploadStatus, `Upload failed: ${error.message || 'Unknown error'}`, 'bad');
  } finally {
    uploadInProgress = false;
    uploadButton.disabled = false;
    saveButton.disabled = false;
    publishButton.disabled = false;
    $('#uploadForm').querySelectorAll('input,select,textarea').forEach(element => element.disabled = false);
  }
}

async function init() {
  const [{ initializeApp, getApps }, authModule, firestoreModule, storageModule] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js'),
    import('https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js')
  ]);
  const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
  const { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut } = authModule;
  ({ doc, getDoc, getDocs, collection, query, orderBy, setDoc, writeBatch, serverTimestamp } = firestoreModule);
  ({ getStorage, ref, uploadBytesResumable, getDownloadURL, deleteObject } = storageModule);
  auth = getAuth(app);
  db = firestoreModule.getFirestore(app);
  storage = getStorage(app);

  $('#loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    loginMessage.textContent = 'Signing in…';
    try {
      await signInWithEmailAndPassword(auth, $('#loginEmail').value.trim(), $('#loginPassword').value);
      $('#loginPassword').value = '';
      loginMessage.textContent = '';
    } catch (error) {
      loginMessage.textContent = error.code === 'auth/invalid-credential' ? 'Email or password is incorrect.' : `Sign-in failed: ${error.message}`;
    }
  });

  onAuthStateChanged(auth, async user => {
    currentUser = user;
    if (!user) { showLogin(); return; }
    showApp();
    try { await loadMediaItems(); }
    catch (error) {
      console.error(error);
      setStatus(pageStatus, `Could not load Media Hub data: ${error.message}`, 'bad');
      $('#mediaItems').replaceChildren(make('div', 'empty', 'Check Firestore rules and confirm the Media Hub rules have been added.'));
    }
  });

  $('#logout').addEventListener('click', async () => {
    if (dirty && !confirm('You have unsaved Media Hub changes. Log out anyway?')) return;
    await signOut(auth);
  });
  $('#uploadForm').addEventListener('submit', handleUpload);
  saveButton.addEventListener('click', async () => {
    try { await saveDraft(); }
    catch (error) { console.error(error); setStatus(pageStatus, error.message, 'bad'); alert(error.message); }
  });
  publishButton.addEventListener('click', async () => {
    if (!confirm('Publish the selected Media Hub entries for public viewing?')) return;
    publishButton.disabled = true;
    saveButton.disabled = true;
    try { await publishMedia(); }
    catch (error) { console.error(error); setStatus(pageStatus, `Publish failed: ${error.message}`, 'bad'); alert(error.message); }
    finally { publishButton.disabled = false; saveButton.disabled = false; }
  });

  $('#mediaItems').addEventListener('input', event => {
    const field = event.target.closest('[data-index][data-field]');
    if (!field) return;
    const index = Number(field.dataset.index);
    const key = field.dataset.field;
    if (!mediaItems[index]) return;
    mediaItems[index][key] = field.value;
    markDirty();
  });
  $('#mediaItems').addEventListener('change', event => {
    const field = event.target.closest('[data-index][data-field]');
    if (!field) return;
    const index = Number(field.dataset.index);
    const key = field.dataset.field;
    if (!mediaItems[index]) return;
    mediaItems[index][key] = field.type === 'checkbox' ? field.checked : field.value;
    if (key === 'kind' && mediaItems[index].kind === 'lecture' && mediaItems[index].mediaType !== 'video') {
      mediaItems[index].kind = 'poc';
      field.value = 'poc';
      setStatus(pageStatus, 'Image entries must remain under POC / Research.', 'bad');
    }
    markDirty();
    if (key === 'visible') renderItems();
  });
  $('#mediaItems').addEventListener('click', event => {
    const move = event.target.closest('[data-move]');
    if (move) {
      const index = Number(move.dataset.index);
      const target = move.dataset.move === 'up' ? index - 1 : index + 1;
      if (target < 0 || target >= mediaItems.length) return;
      [mediaItems[index], mediaItems[target]] = [mediaItems[target], mediaItems[index]];
      mediaItems.forEach((item, orderIndex) => item.orderIndex = orderIndex);
      renderItems(); markDirty('Media order changed. Save Draft to keep the new order.');
      return;
    }
    const remove = event.target.closest('[data-delete]');
    if (remove) {
      const index = Number(remove.dataset.delete);
      if (!mediaItems[index]) return;
      if (!confirm(`Remove “${mediaItems[index].title}” from the Media Hub draft? It disappears from the live site after you publish.`)) return;
      mediaItems.splice(index, 1);
      mediaItems.forEach((item, orderIndex) => item.orderIndex = orderIndex);
      renderItems(); markDirty('Entry removed from draft. Publish to remove it from the public Media Hub.');
    }
  });

  window.addEventListener('beforeunload', event => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = '';
  });
}

// Firebase modules are assigned during init so helpers above can share one authenticated app.
let doc, getDoc, getDocs, collection, query, orderBy, setDoc, writeBatch, serverTimestamp;
let ref, uploadBytesResumable, getDownloadURL, deleteObject;

init().catch(error => {
  console.error(error);
  showLogin(`Media Hub Manager could not initialize: ${error.message}`);
});
