'use strict';

// The public site and portal use a real Supabase session when configured.
// Training and certificate modules require a separate backend.
const tabs = [
  ['Dashboard', '▦', 'home'],
  ['My courses', '▤', 'courses'],
  ['Add course', '＋', 'addCourse'],
  ['Instructor Toolkit', '▣', 'toolkit'],
  ['Materials', '▥', 'materials'],
  ['My profile and ID', '♙', 'profile'],
  ['My listing', '◎', 'listing'],
  ['Certificate verification', '◇', 'verify'],
  ['PBCS administration', '♜', 'central']
];
const guestCards = [
  {name:'profile', icon:'♙', title:'My profile and ID', detail:'Instructor number and authorisation expiry.'},
  {name:'courses', icon:'▤', title:'My courses', detail:'Your training record.'},
  {name:'addCourse', icon:'＋', title:'Add course', detail:'Record course dates and participant counts.'},
  {name:'materials', icon:'▥', title:'Materials', detail:'SK-03 Training Standard and programme documents.'},
  {name:'listing', icon:'◎', title:'Instructor directory', detail:'Preview an optional listing. Publishing is not available yet.'},
  {name:'centres', icon:'⌂', title:'Training centres', detail:'Information for partner training centres.'}
];
let current = 'home';
const mk = text => String(text ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dateFormat = date => new Date(date + 'T12:00:00').toLocaleDateString('en-GB', {day:'2-digit', month:'2-digit', year:'numeric'});
const getAuthState = () => window.SKAuth ? window.SKAuth.getState() : {mode:'guest', email:'', profile:null};
const isSignedIn = state => state.mode === 'active' || state.mode === 'blocked';
let centralDrawVersion = 0;
let coursesDrawVersion = 0;
let skCourseSaving = false;
let skCourseDraft = {training_date:'',location_name:'',participant_count:'',notes:''};
let skCourseRows = [];
let skCourseEditingId = null;
let skCourseMutationBusy = false;

function nav() {
  const state = getAuthState();
  document.getElementById('nav').innerHTML = tabs.filter(tab => ['home','courses','addCourse','toolkit','materials','profile','listing'].includes(tab[2])).map(tab => {
    const preview = tab[2] === 'toolkit' || tab[2] === 'listing';
    const locked = !isSignedIn(state) && !preview;
    return '<button type="button" class="nav-item ' + (current === tab[2] ? 'active ' : '') +
      (preview ? 'is-preview' : locked ? 'nav-guest' : '') + '" onclick="go(\'' + tab[2] + '\')">' +
      '<span class="nav-icon">' + tab[1] + '</span><span class="nav-label">' + tab[0] + '</span>' +
      (preview ? '<span class="preview-tag">Preview</span>' : '') +
      (locked ? '<span class="nav-lock" aria-label="Sign-in required">🔒</span>' : '') + '</button>';
  }).join('') +
  (isSignedIn(state) && state.isAdmin === true ?
    '<div class="sk-central-nav-label">SYSTEM ADMINISTRATION</div>' +
    '<button type="button" class="nav-item sk-central-link ' + (current === 'central' ? 'active' : '') +
    '" onclick="go(\'central\')"><span class="nav-icon">♜</span><span class="nav-label">PBCS administration</span></button>' : '') +
  '<button type="button" class="nav-verify-link" onclick="go(\'verify\')">◇ Check a certificate</button>';
}

function updatePortalChrome() {
  const state = getAuthState();
  const signed = isSignedIn(state);
  const status = document.getElementById('portal-status');
  const controls = document.getElementById('portal-controls');
  status.className = 'pill' + (state.mode === 'active' ? '' : ' visitor');
  status.textContent = signed && state.isAdmin === true ? 'PBCS administrator' :
    state.mode === 'active' ? 'Instructor · active' :
    state.mode === 'blocked' ? 'Authorisation inactive' : 'Signed out';
  controls.innerHTML = signed ?
    '<button class="ghost-demo" onclick="logoutAccount()">Sign out</button>' :
    '<a class="ghost-demo" href="account.html">Sign in</a>';
}

function head(title, subtitle, action = '') {
  return '<div class="page-head"><div><div class="eyebrow">POLISH BLEED CONTROL SYSTEM</div><h1>' +
    mk(title) + '</h1>' + (subtitle ? '<p>' + mk(subtitle) + '</p>' : '') + '</div>' + action + '</div>';
}

function guestTeaser(item) {
  const action = item.name === 'centres' ? 'openCentresWindow()' : 'go(\'' + item.name + '\')';
  return '<button type="button" class="lock-card" onclick="' + action + '">' +
    '<span class="lock-icon">' + item.icon + '</span><b>' + mk(item.title) + '</b>' +
    '<small>' + mk(item.detail) + '</small></button>';
}

// Both signed-in and signed-out visitors see the same offline demonstration.
function toolkitInvite() {
  return `<button class="toolkit-invite" type="button" onclick="go('toolkit')">
    <span><strong>Instructor Toolkit</strong>
    <small>Preview QR surveys, course statistics and four themes with sample data.</small></span>
    <span class="preview-cta">Explore the demo →</span>
  </button>`;
}

function showPreview() {
  const view = document.getElementById('view');
  if (current === 'toolkit') {
    // Preserve the selected slide on an authorisation refresh.
    if (!view.querySelector('#toolkit-frame')) {
      view.innerHTML = `<iframe id="toolkit-frame" class="toolkit-frame" title="Instructor Toolkit preview with sample data"
        sandbox="allow-scripts" referrerpolicy="no-referrer" src="assets/instructor-toolkit.html?v=preview1"></iframe>`;
    }
    return;
  }
  view.innerHTML = head('Instructor directory', 'Planned feature. The directory is not open yet.') +
    `<section class="card listing-example">
      <div class="eyebrow">Sample listing</div>
      <h2>Bleeding control instructor</h2>
      <p>Kraków, Poland · English and Polish</p>
      <p>Help local schools and workplaces find training in their area.
      Instructors will choose whether to appear in the directory.</p>
      <p><strong>Preview only.</strong> Search, contact and publishing are disabled.</p>
    </section>`;
}

// The sandbox contains only sample data. Accept a bounded height from this frame.
window.addEventListener('message', event => {
  const frame = document.getElementById('toolkit-frame');
  if (!frame || event.source !== frame.contentWindow || event.origin !== 'null') return;
  const height = event.data?.pbcsPreviewHeight;
  if (Number.isInteger(height) && height >= 320 && height <= 4400) frame.style.height = height + 'px';
});

function drawGuest() {
  const v = document.getElementById('view');
  if (current === 'materials') return drawMaterials(getAuthState());
  if (current === 'central') {
    v.innerHTML = head('PBCS administration', 'System administration.') +
      '<section class="card" style="max-width:760px"><h2>Administrator access</h2>' +
      '<p>Only an account with PBCS administrator permissions can access this module.</p>' +
      '<p style="margin-top:18px"><a href="account.html" class="button">Sign in</a></p></section>';
    return;
  }
  if (current === 'verify') {
    v.innerHTML = head('Document verification', 'Public verification will be available when the register is launched.') +
      '<section class="card"><h2>Certificate verification</h2><p>The register is not active yet. Contact the organiser to verify a qualification.</p><p style="margin-top:16px"><button class="button secondary" type="button" onclick="showContact()">Contact</button></p></section>';
    return;
  }
  if (current === 'home') {
    v.innerHTML = head('Instructor portal', 'An individual account, PBCS-I number and authorisation status.',
      '<a class="button" href="account.html">Sign in</a>') +
      toolkitInvite() + '<div class="lock-grid">' + guestCards.map(guestTeaser).join('') + '</div>';
    return;
  }
  const item = guestCards.find(card => card.name === current);
  if (!item) return go('home', false);
  v.innerHTML = head(item.title, item.detail) +
    '<section class="card" style="max-width:750px"><h2>Instructor access</h2>' +
    '<p>The organiser must activate an account before you can use the portal.</p>' +
    '<div class="inline-actions" style="margin-top:20px">' +
    '<a class="button" href="account.html">Sign in</a>' +
    '<button class="button secondary" type="button" onclick="showContact()">Ask for access</button></div></section>';
}


function centralStateLabel(status) {
  switch (status) {
    case 'active': return '<span class="tag green">Active</span>';
    case 'expired': return '<span class="tag gold">Expired</span>';
    case 'pending': return '<span class="tag gold">No date</span>';
    default: return '<span class="tag">Inactive</span>';
  }
}

function centralDate(value) {
  if (!value) return '—';
  try { return new Date(value).toLocaleDateString('en-GB', {day:'2-digit',month:'2-digit',year:'numeric'}); }
  catch (_) { return '—'; }
}

function filterCentralInstructors(search) {
  const body = document.getElementById('sk-central-list');
  if (!body) return;
  const q = String(search || '').trim().toLocaleLowerCase('en-GB');
  body.querySelectorAll('tr').forEach(row => {
    row.hidden = q !== '' && !row.textContent.toLocaleLowerCase('en-GB').includes(q);
  });
}

function renderCentralInstructors(rows) {
  const total = rows.length;
  const active = rows.filter(row => row.status === 'active').length;
  const expired = rows.filter(row => row.status === 'expired').length;
  const other = total - active - expired;
  const stat = (title, count) => '<div class="card sk-master-stat"><p>' + title +
    '</p><strong>' + count + '</strong></div>';
  const stats = '<div class="sk-master-stats">' +
    stat('All instructors', total) + stat('Active authorisations', active) +
    stat('Needs attention', other) + stat('Expired', expired) + '</div>';

  const items = rows.map(row =>
    '<tr><td><b>' + mk(row.instructor_id) + '</b></td>' +
    '<td>' + mk(row.display_name || 'Not provided') + '</td>' +
    '<td>' + mk(row.email || '—') + '</td>' +
    '<td>' + centralStateLabel(row.status) + '</td>' +
    '<td>' + (row.valid_until ? mk(dateFormat(row.valid_until)) : '—') + '</td>' +
    '<td>' + centralDate(row.created_at) + '</td></tr>'
  ).join('');

  return stats +
    '<section class="card sk-central-register">' +
    '<div class="sk-central-heading"><div><h2>Instructor register</h2>' +
    '<p>Live data from the dedicated database. Only PBCS administrators can view the complete register.</p></div>' +
    '<a class="button secondary" href="https://supabase.com/dashboard" target="_blank" rel="noopener noreferrer">Open Supabase dashboard ↗</a></div>' +
    (total ?
      '<div class="sk-central-search"><label for="sk-central-search">Search instructors</label>' +
      '<input type="search" id="sk-central-search" placeholder="Number, name or email" oninput="filterCentralInstructors(this.value)"></div>' +
      '<div class="sk-table-scroll"><table class="table"><thead><tr>' +
      '<th>PBCS-I number</th><th>Full name</th><th>E-mail</th><th>Status</th><th>Valid until</th><th>Registered</th>' +
      '</tr></thead><tbody id="sk-central-list">' + items + '</tbody></table></div>' :
      '<p class="sk-master-empty">No instructors have been registered yet.</p>') +
    '</section>' +
    '<div id="sk-central-course-slot"><section class="card sk-course-register"><p>Loading course register…</p></section></div>' +
    '<div class="sk-central-future"><section class="card"><h2>Centres</h2>' +
    '<p>Centre profiles and licences are planned for a later phase.</p></section>' +
    '<section class="card"><h2>Certificates</h2>' +
    '<p>The central certificate register will be connected to the dedicated course database later.</p></section></div>' +
    '<p class="subtle" style="margin-top:18px">The administrator view displays instructors. Licence changes are made in the dedicated Supabase project.</p>';
}

async function drawCentral(state) {
  const v = document.getElementById('view');
  const version = ++centralDrawVersion;
  v.innerHTML = head('PBCS administration', 'Manage the instructor network.') +
    '<section class="card"><p>Loading instructor register…</p></section>';

  try {
    const instructors = await window.SKAuth.listCentralInstructors();
    if (version !== centralDrawVersion || current !== 'central' || window.SKAuth.getState().isAdmin !== true) return;
    v.innerHTML = head('PBCS administration', 'Manage the instructor network.') +
      renderCentralInstructors(instructors);
    try {
      const courses = await window.SKAuth.listCentralCourses();
      if (version !== centralDrawVersion || current !== 'central' || window.SKAuth.getState().isAdmin !== true) return;
      const slot = document.getElementById('sk-central-course-slot');
      if (slot) slot.innerHTML = renderCentralCourses(courses);
    } catch (_) {
      if (version !== centralDrawVersion || current !== 'central' || window.SKAuth.getState().isAdmin !== true) return;
      const slot = document.getElementById('sk-central-course-slot');
      if (slot) slot.innerHTML = '<section class="card sk-course-register"><h2>Course register</h2>' +
        '<p>The course register has not been activated in the dedicated backend.</p>' +
        '</section>';
    }
  } catch (_) {
    if (version !== centralDrawVersion || current !== 'central') return;
    v.innerHTML = head('PBCS administration', 'System administration.') +
      '<section class="card"><h2>Register unavailable</h2>' +
      '<p>Could not load data. Check the administrator permissions in the dedicated Supabase project.</p>' +
      '<button class="button secondary" type="button" onclick="go(\'central\')" style="margin-top:16px">Try again</button></section>';
  }
}



/* Training register has four form fields and no participant details. */
function skCourseDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? mk(dateFormat(value)) : '—';
}
function renderCentralCourses(rows) {
  const total = rows.length;
  const people = rows.reduce((sum,row) => sum + (Number(row.participant_count) || 0), 0);
  const tableRows = rows.map(row =>
    '<tr><td><b>' + skCourseDate(row.training_date) + '</b></td>' +
    '<td>' + mk(row.location_name) + '</td>' +
    '<td>' + mk(row.display_name || 'Not provided') +
      '<small class="sk-course-instructor-id">' + mk(row.instructor_id || '') + '</small></td>' +
    '<td class="sk-course-count">' + mk(row.participant_count) + '</td>' +
    '<td>' + (row.notes ? mk(row.notes) : '<span class="subtle">—</span>') + '</td></tr>'
  ).join('');
  return '<section class="card sk-course-register">' +
    '<div class="sk-course-register-top"><div><h2>Course register</h2>' +
    '<p>All training sessions reported by PBCS instructors.</p></div>' +
    '<div class="sk-course-totals"><div><strong>' + total + '</strong><span>courses</span></div>' +
    '<div><strong>' + people + '</strong><span>participants</span></div></div></div>' +
    (total
      ? '<div class="sk-table-scroll"><table class="table sk-course-table"><thead><tr>' +
        '<th>Date</th><th>Venue</th><th>Instructor</th><th>People</th><th>Notes</th>' +
        '</tr></thead><tbody>' + tableRows + '</tbody></table></div>'
      : '<p class="sk-master-empty">No courses have been recorded yet.</p>') +
    '</section>';
}
function rememberSKCourseDraft() {
  for (const id of ['training_date','location_name','participant_count','notes']) {
    const input = document.getElementById('sk-course-' + id);
    if (input) skCourseDraft[id] = input.value;
  }
}
function renderSKAddCourse(state) {
  if (state.mode !== 'active') {
    return '<section class="card sk-course-form-card"><h2>Authorisation inactive</h2>' +
      '<p>Recording a course requires active instructor authorisation.</p></section>';
  }
  function formField(id,label,type,extra) {
    return '<label class="sk-course-field" for="sk-course-' + id + '">' +
      '<span>' + label + '</span>' +
      '<input id="sk-course-' + id + '" type="' + type + '" value="' + mk(skCourseDraft[id]) + '" ' +
        extra + ' oninput="rememberSKCourseDraft()"></label>';
  }
  return '<section class="card sk-course-form-card">' +
    '<p class="sk-course-form-intro">Complete three fields and optional notes. The course will be linked to your instructor number.</p>' +
    '<form id="sk-course-form" onsubmit="saveSKCourse(event)">' +
    '<div class="sk-course-form-grid">' +
    formField('training_date','Course date','date','required') +
    formField('location_name','Venue','text','required minlength="2" maxlength="140" placeholder="e.g. Kraków, training centre"') +
    formField('participant_count','Number of participants','number','required min="1" max="1000" step="1" placeholder="e.g. 12" inputmode="numeric"') +
    '</div>' +
    '<label class="sk-course-field sk-course-notes" for="sk-course-notes">' +
    '<span>Notes <small>(optional)</small></span>' +
    '<textarea id="sk-course-notes" rows="3" maxlength="1000" placeholder="e.g. volunteer fire brigade, company training" oninput="rememberSKCourseDraft()">' +
    mk(skCourseDraft.notes) + '</textarea></label>' +
    '<div class="sk-course-form-bottom"><button id="sk-course-save" class="button sk-course-submit" type="submit">Save course</button>' +
    '<p id="sk-course-form-status" role="status" aria-live="polite"></p></div>' +
    '</form></section>';
}
async function saveSKCourse(event) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  if (skCourseSaving) return;
  rememberSKCourseDraft();
  const message = document.getElementById('sk-course-form-status');
  const button = document.getElementById('sk-course-save');
  if (!message || !button) return;
  skCourseSaving = true;
  button.disabled = true;
  button.textContent = 'Saving…';
  message.textContent = '';
  try {
    await window.SKAuth.addInstructorCourse(skCourseDraft);
    skCourseDraft = {training_date:'',location_name:'',participant_count:'',notes:''};
    go('courses');
  } catch (error) {
    message.textContent = error && error.message || 'Could not save the course.';
  } finally {
    skCourseSaving = false;
    const buttonNow = document.getElementById('sk-course-save');
    if (buttonNow) { buttonNow.disabled = false; buttonNow.textContent = 'Save course'; }
  }
}
function renderSKCourseEdit(row) {
  const field = (name, label, type, more) =>
    '<label class="sk-course-field" for="sk-edit-' + name + '"><span>' + label + '</span>' +
    '<input id="sk-edit-' + name + '" type="' + type + '" value="' + mk(row[name] ?? '') + '" ' + more + '></label>';
  return '<form class="sk-course-inline-edit" id="sk-course-edit-form" onsubmit="saveSKCourseEdit(event)">' +
    '<h3>Edit course</h3><div class="sk-course-form-grid">' +
    field('training_date','Course date','date','required') +
    field('location_name','Venue','text','required minlength="2" maxlength="140"') +
    field('participant_count','Number of participants','number','required min="1" max="1000" step="1" inputmode="numeric"') +
    '</div><label class="sk-course-field sk-course-notes" for="sk-edit-notes">' +
    '<span>Notes <small>(optional)</small></span>' +
    '<textarea id="sk-edit-notes" rows="2" maxlength="1000">' + mk(row.notes || '') + '</textarea></label>' +
    '<div class="sk-course-form-bottom">' +
    '<button type="submit" id="sk-course-edit-save" class="button sk-course-submit">Save changes</button>' +
    '<button type="button" class="sk-course-action" onclick="cancelSKCourseEdit()">Cancel</button>' +
    '<p id="sk-course-edit-status" role="status" aria-live="polite"></p>' +
    '</div></form>';
}
function renderMyCourses(rows) {
  const totalPeople = rows.reduce((sum,row) => sum + (Number(row.participant_count) || 0),0);
  const items = rows.map(row =>
    '<div class="sk-my-course-item"><div class="sk-my-course-date">' + skCourseDate(row.training_date) + '</div>' +
    '<div class="sk-my-course-place"><strong>' + mk(row.location_name) + '</strong>' +
      (row.notes ? '<p>' + mk(row.notes) + '</p>' : '') + '</div>' +
    '<div class="sk-my-course-people"><strong>' + mk(row.participant_count) + '</strong> people</div>' +
    '<div class="sk-my-course-actions">' +
    '<button type="button" class="sk-course-action" data-id="' + mk(row.id) +
      '" onclick="beginSKCourseEdit(this.dataset.id)">Edit</button>' +
    '<button type="button" class="sk-course-action sk-course-delete" data-id="' + mk(row.id) +
      '" onclick="deleteSKCourse(this.dataset.id)">Delete</button></div>' +
    (skCourseEditingId === row.id ? renderSKCourseEdit(row) : '') + '</div>'
  ).join('');
  return '<div class="sk-my-course-summary"><span><b>' + rows.length + '</b> courses</span>' +
    '<span><b>' + totalPeople + '</b> participants in total</span></div>' +
    '<section class="card sk-my-course-card">' +
    (rows.length ? '<div class="sk-my-course-list">' + items + '</div>' :
      '<div class="sk-course-empty"><h2>No courses recorded yet</h2>' +
      '<p>Add your first course with its date, venue and participant count.</p>' +
      '<button type="button" class="button" data-tab="addCourse" onclick="go(this.dataset.tab)">Add course</button></div>') +
    '</section>';
}
function rerenderSKCourseList() {
  const content = document.getElementById('sk-my-courses-content');
  if (current === 'courses' && content) content.innerHTML = renderMyCourses(skCourseRows);
}
function beginSKCourseEdit(id) {
  if (skCourseMutationBusy || window.SKAuth.getState().mode !== 'active') return;
  if (!skCourseRows.some(row => row.id === id)) return;
  skCourseEditingId = id;
  rerenderSKCourseList();
  document.getElementById('sk-course-edit-form')?.scrollIntoView({block:'nearest'});
}
function cancelSKCourseEdit() {
  if (skCourseMutationBusy) return;
  skCourseEditingId = null;
  rerenderSKCourseList();
}
async function saveSKCourseEdit(event) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  if (skCourseMutationBusy || !skCourseEditingId || current !== 'courses') return;
  const input = name => document.getElementById('sk-edit-' + name)?.value || '';
  const data = {
    training_date:input('training_date'), location_name:input('location_name'),
    participant_count:input('participant_count'), notes:input('notes')
  };
  const id = skCourseEditingId;
  const button = document.getElementById('sk-course-edit-save');
  const status = document.getElementById('sk-course-edit-status');
  if (!button || !status) return;
  skCourseMutationBusy = true;
  button.disabled = true;
  button.textContent = 'Saving…';
  status.textContent = '';
  try {
    await window.SKAuth.updateInstructorCourse(id,data);
    skCourseEditingId = null;
    if (current === 'courses') drawMyCourses();
  } catch (error) {
    if (current === 'courses' && document.getElementById('sk-course-edit-status'))
      document.getElementById('sk-course-edit-status').textContent =
        error && error.message || 'Could not save changes.';
  } finally {
    skCourseMutationBusy = false;
    const newButton = document.getElementById('sk-course-edit-save');
    if (newButton) { newButton.disabled = false; newButton.textContent = 'Save changes'; }
  }
}
async function deleteSKCourse(id) {
  if (skCourseMutationBusy || window.SKAuth.getState().mode !== 'active') return;
  const row = skCourseRows.find(item => item.id === id);
  if (!row || current !== 'courses') return;
  if (!window.confirm('Delete course: ' + row.location_name + ' (' +
      skCourseDate(row.training_date) + ')?\nThis action cannot be undone.')) return;
  skCourseMutationBusy = true;
  try {
    await window.SKAuth.deleteInstructorCourse(id);
    if (skCourseEditingId === id) skCourseEditingId = null;
    if (current === 'courses') drawMyCourses();
  } catch (error) {
    modal('Could not delete the course',
      '<p>' + mk(error && error.message || 'Try again later.') + '</p>');
  } finally {
    skCourseMutationBusy = false;
  }
}
async function drawMyCourses() {
  const version = ++coursesDrawVersion;
  const view = document.getElementById('view');
  const action = '<button type="button" class="button" data-tab="addCourse" onclick="go(this.dataset.tab)">+ Add course</button>';
  view.innerHTML = head('My courses', 'Your courses recorded in the PBCS portal.', action) +
    '<section class="card"><p>Loading courses…</p></section>';
  try {
    const rows = await window.SKAuth.listMyCourses();
    if (version !== coursesDrawVersion || current !== 'courses' ||
        window.SKAuth.getState().mode !== 'active') return;
    skCourseRows = rows;
    view.innerHTML = head('My courses', 'Your courses recorded in the PBCS portal.', action) +
      '<div id="sk-my-courses-content">' + renderMyCourses(rows) + '</div>';
  } catch (_) {
    if (version !== coursesDrawVersion || current !== 'courses') return;
    skCourseRows = [];
    view.innerHTML = head('My courses', 'Your course register.') +
      '<section class="card sk-course-form-card"><h2>Register not yet available</h2>' +
      '<p>The register needs to be activated in the dedicated backend. Contact the PBCS administrator.</p>' +
      '</section>';
  }
}

const trainingStandardFile = 'PBCS-03_Training_Standard_EN.pdf';

function drawMaterials(state) {
  const view = document.getElementById('view');
  const mayRead = state.mode === 'active' || state.isAdmin === true;
  let access = '<p>Active instructor authorisation is required to open this document.</p>';
  if (mayRead) {
    access = '<button type="button" class="button" id="open-training-standard">Open training standard (PDF)</button>';
  } else if (state.mode === 'disabled') {
    access = '<p>This document will be available to authorised instructors when English portal accounts open.</p>';
  } else if (!isSignedIn(state)) {
    access = '<a class="button" href="account.html">Sign in to read the standard</a>';
  }
  const publish = state.isAdmin === true ?
    '<details><summary>Publish the training standard</summary>' +
    '<form id="publish-training-standard"><label>Training Standard PDF <input type="file" name="standard" accept=".pdf,application/pdf" required></label> ' +
    '<button class="button secondary" type="submit">Publish PDF</button></form></details>' : '';
  view.innerHTML = head('Instructor materials', '') +
    '<section class="card"><div class="eyebrow">SK-03 / ENGLISH WORKING DRAFT</div>' +
    '<h2>Training Standard</h2><p>Teaching methods, practical exercises and assessment.</p>' +
    '<div class="inline-actions" style="margin-top:16px">' + access + '</div>' + publish +
    '<p id="training-standard-status" role="status"></p></section>' +
    (isSignedIn(state) ? '<section class="card"><h2>Public programme documents</h2>' +
    '<ul><li><a href="docs/read.html?doc=SK-01" target="_blank" rel="noopener noreferrer">SK-01 · Preamble</a></li>' +
    '<li><a href="docs/read.html?doc=SK-02" target="_blank" rel="noopener noreferrer">SK-02 · Basic Course Programme</a></li></ul></section>' : '');
  view.querySelector('#open-training-standard')?.addEventListener('click', openTrainingStandard);
  view.querySelector('#publish-training-standard')?.addEventListener('submit', publishTrainingStandard);
}

async function openTrainingStandard(event) {
  const button = event.currentTarget;
  const status = document.getElementById('training-standard-status');
  button.disabled = true;
  status.textContent = 'Opening the training standard…';
  try {
    const url = await window.SKAuth.getInstructorMaterialUrl(trainingStandardFile);
    if (button.isConnected) window.location.assign(url);
  } catch {
    status.textContent = 'The PDF is unavailable. Try again or contact the programme organiser.';
  } finally {
    button.disabled = false;
  }
}

async function publishTrainingStandard(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const file = form.elements.standard.files[0];
  if (!file) return;
  const button = form.querySelector('button');
  const status = document.getElementById('training-standard-status');
  button.disabled = true;
  status.textContent = 'Publishing the PDF…';
  try {
    if (await file.slice(0, 5).text() !== '%PDF-') {
      status.textContent = 'Choose a PDF file.';
      return;
    }
    await window.SKAuth.uploadInstructorMaterials([new File([file], trainingStandardFile, {type:file.type})]);
    form.reset();
    status.textContent = 'The training standard is available to authorised instructors.';
  } catch (error) {
    status.textContent = error.message || 'The PDF could not be published.';
  } finally {
    button.disabled = false;
  }
}

function drawConnectedPortal() {
  const state = getAuthState();
  const v = document.getElementById('view');
  if (!isSignedIn(state)) {
    drawGuest();
    if (state.mode === 'unavailable') v.insertAdjacentHTML('afterbegin',
      '<div class="notice">Could not verify authorisation. Try again later.</div>');
    return;
  }
  if (current === 'verify') return drawGuest();
  if (current === 'materials') {
    drawMaterials(state);
    return;
  }
  if (current === 'courses') {
    if (state.mode === 'active') drawMyCourses();
    else v.innerHTML = head('My courses', 'Courses you have delivered.') +
      '<section class="card"><p>The register requires active authorisation.</p></section>';
    return;
  }
  if (current === 'addCourse') {
    rememberSKCourseDraft();
    v.innerHTML = head('Add course', 'Add a course to the PBCS register.') + renderSKAddCourse(state);
    return;
  }
  if (current === 'central') {
    if (state.isAdmin !== true) {
      v.innerHTML = head('PBCS administration', 'Restricted access.') +
        '<section class="card"><h2>Access denied</h2><p>This view is for PBCS administrators.</p></section>';
      return;
    }
    drawCentral(state);
    return;
  }
  const profile = state.profile || {};
  const active = state.mode === 'active';
  const id = mk(profile.instructor_id || 'Pending');
  const name = mk(profile.display_name || 'Konto instruktora');
  const expiry = profile.valid_until ? mk(dateFormat(profile.valid_until)) : 'Not set';
  const status = active ? 'Authorisation active' : 'Authorisation inactive';
  if (current === 'home') {
    const homeLink = (tab, symbol, title, detail) =>
      '<button type="button" class="sk-home-link" data-tab="' + tab + '" onclick="go(this.dataset.tab)">' +
      '<span class="sk-home-link-icon" aria-hidden="true">' + symbol + '</span>' +
      '<span class="sk-home-link-copy"><strong>' + title + '</strong><small>' + detail + '</small></span>' +
      '<span class="sk-home-link-arrow" aria-hidden="true">›</span></button>';
    const actions =
      homeLink('profile', '♙', 'My profile and ID', 'Instructor number, authorisation and documents') +
      homeLink('courses', '▤', 'My courses', 'See recorded courses') +
      (state.isAdmin === true ? homeLink('central', '♜', 'PBCS administration', 'All instructor accounts and authorisations') : '');
    v.innerHTML = head('Instructor dashboard', 'Your starting point in the PBCS portal.') +
      '<div class="sk-home-overview">' +
      '<section class="card sk-home-greeting"><div class="eyebrow">YOUR ACCOUNT</div>' +
      '<h2>Welcome, ' + name + '</h2>' +
      '<p>Choose what to do next. Your profile shows your instructor number and account status.</p></section>' +
      '<section class="card sk-home-status"><h2>Authorisation status</h2>' +
      '<p><span class="tag ' + (active ? 'green' : 'gold') + '">' + status + '</span></p>' +
      '<p class="sk-home-validity">Valid until: <strong>' + expiry + '</strong></p></section></div>' +
      toolkitInvite() + '<h2 class="sk-home-heading">Quick access</h2>' +
      '<div class="sk-home-links">' + actions + '</div>';
    return;
  }

  if (current === 'profile') {
    const details =
      '<section class="card sk-id-detail-card"><h2>Profile and authorisation</h2>' +
      '<p><b>Instructor number:</b> ' + id + '</p>' +
      '<p><b>Account email:</b> ' + mk(state.email) + '</p>' +
      '<p><b>Valid until:</b> ' + expiry + '</p>' +
      '<p><span class="tag ' + (active ? 'green' : 'gold') + '">' + status + '</span></p>' +
      '<p class="subtle">Your PBCS-I number stays the same on renewal. The organiser sets your authorisation and expiry date.</p></section>';
    v.innerHTML = head('My profile and ID', 'Your instructor number and authorisation details.') + details;
    return;
  }
  const titles = {courses:'My courses', addCourse:'Add course', materials:'Materials'};
  const labels = {
    courses:'Course and participant records',
    addCourse:'Register a new course',
    materials:'Instructor resource library'
  };
  const title = titles[current] || 'Instructor portal';
  v.innerHTML = head(title, '') + '<section class="card" style="max-width:770px">' +
    '<h2>' + (labels[current] || 'Portal feature') + '</h2>' +
    '<p>This feature will be available after the dedicated register is connected to your account.</p>' +
    '<p style="margin-top:18px"><button class="button secondary" onclick="go(\'profile\')">My profile and ID</button></p></section>';
}

function draw() {
  if (current === 'toolkit' || current === 'listing') return showPreview();
  if (window.SKAuth && window.SKAuth.isConfigured()) drawConnectedPortal();
  else drawGuest();
}

function go(name, updateAddress = true) {
  if (!tabs.some(tab => tab[2] === name)) name = 'home';
  current = name;
  nav();
  updatePortalChrome();
  document.getElementById('crumb').textContent = tabs.find(tab => tab[2] === name)?.[0] || 'Instructor dashboard';
  draw();
  window.scrollTo(0, 0);
  if (name === 'toolkit' || name === 'listing') {
    const preview = document.getElementById('view');
    preview.tabIndex = -1;
    preview.focus({preventScroll:true});
    if (getComputedStyle(document.querySelector('.shell')).display === 'block') {
      preview.scrollIntoView({block:'start',behavior:'instant'});
    }
  }
  // Re-verify the profile on navigation; the access event redraws it with fresh server data.
  if (name === 'profile' && window.SKAuth?.isConfigured()) {
    window.SKAuth.refresh().catch(() => {});
  }
  if (updateAddress && !document.body.classList.contains('guest-mode')) {
    const route = '#panel/' + name;
    if (location.hash !== route) location.hash = route;
  }
}

function modal(title, content) {
  document.getElementById('modalContent').innerHTML = '<div class="modal-head"><h2>' + mk(title) +
    '</h2><button class="close" aria-label="Close" onclick="closeModal()">✕</button></div>' + content;
  document.getElementById('modal').classList.add('show');
}
function closeModal() { document.getElementById('modal').classList.remove('show'); }
function authPrompt() {
  modal('Instructor access',
    '<p>The organiser grants access after confirming your qualifications.</p>' +
    '<div class="access-choices"><div class="access-choice"><h3>Already have an account?</h3>' +
    '<p>Sign in using your email address and password.</p>' +
    '<a class="button" href="account.html">Sign in</a></div>' +
    '<div class="access-choice"><h3>Need access?</h3>' +
    '<p>Contact the programme organiser.</p>' +
    '<button class="button secondary" type="button" onclick="showContact()">Show contact details</button></div></div>');
}
async function logoutAccount() {
  try { await window.SKAuth.signOut(); }
  catch (error) { modal('Sign-out', '<p>' + mk(error.message) + '</p>'); return; }
  skCourseRows = [];
  skCourseEditingId = null;
  go('home');
}
function openCentresWindow() { window.open('./#centres', '_blank', 'noopener'); }

function setPublicMenu(open) {
  document.getElementById('mainPublicNav')?.classList.toggle('open', open);
  document.querySelector('.mobile-menu-btn')?.setAttribute('aria-expanded', String(open));
}
function togglePublicMenu() {
  setPublicMenu(!document.getElementById('mainPublicNav')?.classList.contains('open'));
}
function showContact(dialogId = 'sk-contact-dialog') {
  closeModal();
  setPublicMenu(false);
  const dialog = document.getElementById(dialogId);
  if (!dialog || dialog.open) return;
  dialog.querySelector('[role="status"]').textContent = '';
  dialog.showModal();
}
async function copyContactEmail(source = document.getElementById('sk-contact-email')) {
  const contact = source.closest('.sk-contact-item');
  const email = contact.querySelector('.sk-email-address, #sk-contact-email').textContent.trim();
  const status = contact.querySelector('[role="status"]');
  try {
    await navigator.clipboard.writeText(email);
    status.textContent = 'Email address copied.';
  } catch (_) {
    status.textContent = 'Select and copy the email address manually.';
  }
}
function scrollPublic(id) {
  setPublicMenu(false);
  document.getElementById(id)?.scrollIntoView({
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
  });
}
function setPortalMode(panel) {
  document.getElementById('visitor').style.removeProperty('display');
  document.querySelector('.shell').style.removeProperty('display');
  document.body.classList.toggle('guest-mode', !panel);
  setPublicMenu(false);
}
function showPanel(tab = 'home', updateAddress = true) {
  closeModal();
  setPortalMode(true);
  go(tab, false);
  if (updateAddress) {
    const target = '#panel/' + tab;
    if (location.hash !== target) location.hash = target;
  }
}
function demoEntry() {
  setPublicMenu(false);
  const dialog = document.getElementById('sk-instructor-entry-dialog');
  if (dialog && !dialog.open) dialog.showModal();
}
function backPublic() {
  closeModal();
  setPortalMode(false);
  if (location.hash !== '#start') location.hash = '#start';
  window.scrollTo({top:0, behavior:'instant'});
}
function syncRouteFromAddress() {
  let hash;
  try { hash = decodeURIComponent(location.hash.slice(1)); } catch (_) { hash = 'start'; }
  if (hash === 'panel' || hash.startsWith('panel/')) {
    const requested = hash.split('/')[1] || 'home';
    const tab = tabs.some(entry => entry[2] === requested) ? requested : 'home';
    if (document.body.classList.contains('guest-mode') || current !== tab) showPanel(tab, false);
  } else if (!document.body.classList.contains('guest-mode')) {
    closeModal();
    setPortalMode(false);
  }
}
document.getElementById('modal').addEventListener('click', event => {
  if (event.target.id === 'modal') closeModal();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') { closeModal(); setPublicMenu(false); }
});
document.getElementById('mainPublicNav')?.addEventListener('click', event => {
  if (event.target.closest('a[href^="#"]')) setPublicMenu(false);
});
window.addEventListener('hashchange', syncRouteFromAddress);
window.addEventListener('sk:access', () => {
  if (!document.body.classList.contains('guest-mode')) {
    if (!isSignedIn(getAuthState())) closeModal();
    nav(); updatePortalChrome(); draw();
  }
});
function mountSessionNotice() {
  const notice = document.createElement('aside');
  notice.className = 'sk-session-notice';
  notice.setAttribute('role', 'status');
  notice.setAttribute('aria-live', 'polite');
  notice.hidden = true;
  notice.innerHTML = '<strong></strong><p></p><div class="sk-session-actions">' +
    '<button type="button" class="sk-session-keep">Stay signed in</button>' +
    '<button type="button" class="sk-session-logout">Sign out now</button></div>';
  document.body.appendChild(notice);
  const title = notice.querySelector('strong');
  const message = notice.querySelector('p');
  const keep = notice.querySelector('.sk-session-keep');
  function update() {
    const timing = window.SKAuth?.getSessionTiming();
    notice.hidden = !timing?.warning || document.body.classList.contains('guest-mode');
    if (notice.hidden) return;
    if (timing.reason === 'maximum') {
      title.textContent = 'Session ends after 24 hours';
      message.textContent = 'Save your changes. You will need to sign in again within five minutes.';
      keep.hidden = true;
    } else {
      title.textContent = 'You will be signed out soon';
      message.textContent = 'Your session will expire in five minutes due to inactivity.';
      keep.hidden = false;
    }
  }
  keep.addEventListener('click', () => { window.SKAuth.extendSession(); update(); });
  notice.querySelector('.sk-session-logout').addEventListener('click', logoutAccount);
  window.addEventListener('sk:session-timing', update);
  window.addEventListener('sk:access', update);
  update();
}
mountSessionNotice();
if (window.SKAuth?.isConfigured()) window.SKAuth.init().catch(() => {});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && window.SKAuth?.isConfigured()) window.SKAuth.refresh();
});
go('home', false);
syncRouteFromAddress();
