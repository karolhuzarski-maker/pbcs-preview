/* Invite-only access. The server and RLS enforce permissions, not this UI. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.SKAuth = factory(root, root.SK_PORTAL_CONFIG || {});
})(typeof window !== 'undefined' ? window : globalThis, function createPortalAuth(env, config) {
  'use strict';
  const sdkUrl = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/dist/umd/supabase.js';
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(config.supabaseUrl || '') &&
    /^sb_publishable_[A-Za-z0-9_-]+$/.test(config.publishableKey || '');
  const timingKey = 'pbcs-instructor-session-timing-v1';
  const idleMs = 60 * 60 * 1000;
  const maximumMs = 24 * 60 * 60 * 1000;
  const warningMs = 5 * 60 * 1000;
  let client, initialization, revision = 0;
  let activeUserId = null, timingMemory = null, timingTimer = null, expiring = false;
  let state = { mode: configured ? 'guest' : 'disabled', email: '', profile: null, isAdmin: false };
  const snapshot = () => ({ mode: state.mode, email: state.email, profile: state.profile && { ...state.profile }, isAdmin: state.isAdmin === true });
  const now = () => (env.Date || Date).now();
  function parseTiming(raw) {
    try {
      const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return value && typeof value.userId === 'string' && value.userId &&
        Number.isFinite(value.startedAt) && value.startedAt > 0 &&
        Number.isFinite(value.lastActivityAt) && value.lastActivityAt >= value.startedAt ? value : null;
    } catch (_) { return null; }
  }
  function readTiming() {
    try { if (env.localStorage) return parseTiming(env.localStorage.getItem(timingKey)); }
    catch (_) {}
    return timingMemory;
  }
  function writeTiming(value) {
    timingMemory = value;
    try { env.localStorage?.setItem(timingKey, JSON.stringify(value)); } catch (_) {}
  }
  function clearTiming() {
    timingMemory = null;
    try { env.localStorage?.removeItem(timingKey); } catch (_) {}
  }
  function stopTimingTimer() {
    if (timingTimer != null) env.clearTimeout?.(timingTimer);
    timingTimer = null;
  }
  function timingStatus(value) {
    const idleEnd = value.lastActivityAt + idleMs;
    const maximumEnd = value.startedAt + maximumMs;
    const remainingMs = Math.min(idleEnd, maximumEnd) - now();
    return { remainingMs: Math.max(0, remainingMs), warning: remainingMs <= warningMs,
      expired: remainingMs <= 0 || now() < value.startedAt || now() < value.lastActivityAt,
      reason: maximumEnd <= idleEnd ? 'maximum' : 'idle' };
  }
  function getSessionTiming() {
    if (!activeUserId || (state.mode !== 'active' && state.mode !== 'blocked')) return null;
    const value = readTiming();
    return value && value.userId === activeUserId ? timingStatus(value) : null;
  }
  function notifyTiming(value) {
    if (env.dispatchEvent && env.CustomEvent) {
      env.dispatchEvent(new env.CustomEvent('sk:session-timing', { detail: value }));
    }
  }
  function scheduleTiming() {
    stopTimingTimer();
    const status = getSessionTiming();
    if (!status) {
      if (activeUserId && (state.mode === 'active' || state.mode === 'blocked')) {
        void expireSession('idle');
      } else notifyTiming(null);
      return;
    }
    if (status.expired) { void expireSession(status.reason); return; }
    notifyTiming(status);
    const next = status.warning ? status.remainingMs : status.remainingMs - warningMs;
    timingTimer = env.setTimeout(() => scheduleTiming(), Math.max(1, Math.min(next, 2147483647)));
  }
  function rememberTiming(userId) {
    let value = readTiming();
    if (!value || value.userId !== userId) {
      value = { userId, startedAt: now(), lastActivityAt: now() };
      writeTiming(value);
    }
    return timingStatus(value);
  }
  function extendSession() {
    const value = readTiming();
    if (!value || value.userId !== activeUserId || !getSessionTiming()) return false;
    const status = timingStatus(value);
    if (status.expired) { void expireSession(status.reason); return false; }
    if (status.reason === 'maximum' && status.warning) return false;
    writeTiming({ ...value, lastActivityAt: now() });
    scheduleTiming();
    return true;
  }
  function recordActivity() {
    const value = readTiming();
    if (!activeUserId || !value || value.userId !== activeUserId) return;
    const status = timingStatus(value);
    if (status.expired) { void expireSession(status.reason); return; }
    if (now() - value.lastActivityAt >= 15000) extendSession();
  }
  function bindTimingEvents() {
    if (!env.document?.addEventListener) return;
    for (const event of ['pointerdown', 'keydown', 'touchstart', 'scroll']) {
      env.document.addEventListener(event, recordActivity, { passive: true });
    }
    env.document.addEventListener('visibilitychange', () => {
      if (!env.document.hidden) scheduleTiming();
    });
    env.addEventListener?.('pageshow', () => scheduleTiming());
    env.addEventListener?.('storage', event => {
      if (event.key !== timingKey) return;
      timingMemory = parseTiming(event.newValue);
      if (activeUserId && !event.newValue) {
        ++revision;
        activeUserId = null;
        stopTimingTimer();
        publish({ mode: 'guest', email: '', profile: null, isAdmin: false });
      }
      scheduleTiming();
    });
  }
  async function expireSession(reason) {
    if (expiring) return snapshot();
    expiring = true;
    try {
      const pending = signOut();
      if (env.dispatchEvent && env.CustomEvent) {
        env.dispatchEvent(new env.CustomEvent('sk:session-expired', { detail: { reason } }));
      }
      return await pending;
    } finally { expiring = false; }
  }
  function publish(next) {
    state = next;
    if (env.dispatchEvent && env.CustomEvent) env.dispatchEvent(new env.CustomEvent('sk:access', { detail: snapshot() }));
    return snapshot();
  }
  function loadScript(url, ready) {
    if (ready()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = env.document.createElement('script');
      script.src = url;
      script.async = true;
      script.referrerPolicy = 'no-referrer';
      script.onload = () => ready() ? resolve() : reject(new Error('The account service is temporarily unavailable.'));
      script.onerror = () => { script.remove(); reject(new Error('Could not connect to the account service.')); };
      env.document.head.appendChild(script);
    });
  }
  async function refresh() {
    if (!client) return snapshot();
    const version = ++revision;
    try {
      const storedTiming = readTiming();
      if (storedTiming) {
        const status = timingStatus(storedTiming);
        if (status.expired) return await expireSession(status.reason);
      }
      // getUser verifies the session with Auth; no trust in editable local data.
      const { data, error } = await client.auth.getUser();
      if (version !== revision) return snapshot();
      if (error || !data.user) {
        activeUserId = null;
        clearTiming();
        stopTimingTimer();
        return publish({ mode: 'guest', email: '', profile: null, isAdmin: false });
      }
      const timing = rememberTiming(data.user.id);
      if (timing.expired) return await expireSession(timing.reason);
      const profileResult = await client.from('instructor_access')
        .select('display_name,instructor_id,enabled,valid_until').eq('user_id', data.user.id).maybeSingle();
      const permission = await client.rpc('portal_has_access');
      // The central role is granted in a private database allowlist.
      // If the central migration is not yet installed, normal instructor login still works.
      const centralRole = await client.rpc('portal_is_admin');
      if (version !== revision) return snapshot();
      const latestValue = readTiming();
      if (!latestValue || latestValue.userId !== data.user.id) return await expireSession('idle');
      const latestTiming = timingStatus(latestValue);
      if (latestTiming.expired) return await expireSession(latestTiming.reason);
      if (profileResult.error || permission.error) throw new Error('Could not verify your authorisation.');
      activeUserId = data.user.id;
      const result = publish({
        mode: permission.data === true && profileResult.data ? 'active' : 'blocked',
        email: data.user.email || '', profile: profileResult.data || null,
        isAdmin: centralRole.error == null && centralRole.data === true
      });
      scheduleTiming();
      return result;
    } catch (_) {
      if (version !== revision) return snapshot();
      return publish({ mode: 'unavailable', email: '', profile: null, isAdmin: false });
    }
  }
  async function init() {
    if (!configured) return snapshot();
    if (!initialization) initialization = (async () => {
      await loadScript(sdkUrl, () => Boolean(env.supabase && env.supabase.createClient));
      client = env.supabase.createClient(config.supabaseUrl, config.publishableKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'sks-instructor-session' }
      });
      bindTimingEvents();
      client.auth.onAuthStateChange(event => {
        if (event === 'SIGNED_OUT') {
          ++revision;
          activeUserId = null;
          clearTiming();
          stopTimingTimer();
          publish({ mode: 'guest', email: '', profile: null, isAdmin: false });
          notifyTiming(null);
          return;
        }
        // Avoid calling Auth methods while the SDK holds its auth-event lock.
        env.setTimeout(() => { refresh(); }, 0);
      });
      return refresh();
    })().catch(() => {
      publish({ mode: 'unavailable', email: '', profile: null, isAdmin: false });
      throw new Error('The account service is temporarily unavailable. Try again later.');
    });
    await initialization;
    return snapshot();
  }
  async function requireClient() {
    if (!configured) throw new Error('Sign-in is not available yet.');
    await init();
    if (!client) throw new Error('The account service is temporarily unavailable.');
    const timing = getSessionTiming();
    if (activeUserId && (!timing || timing.expired)) {
      await expireSession(timing?.reason || 'idle');
      throw new Error('Your session has expired. Sign in again.');
    }
    return client;
  }
  async function signIn(email, password, captchaToken) {
    const api = await requireClient();
    const { data, error } = await api.auth.signInWithPassword({
      email: String(email || '').trim(), password,
      options: { captchaToken: captchaToken || undefined }
    });
    if (error) throw new Error('Sign-in failed. Check your details or try again later.');
    if (data?.user?.id) writeTiming({ userId: data.user.id, startedAt: now(), lastActivityAt: now() });
    else clearTiming();
    return refresh();
  }
  async function signOut() {
    ++revision;
    activeUserId = null;
    stopTimingTimer();
    clearTiming();
    const result = publish({ mode: configured ? 'guest' : 'disabled', email: '', profile: null, isAdmin: false });
    notifyTiming(null);
    if (client) {
      // Supabase clears this browser first. Other devices stay signed in.
      try { await client.auth.signOut({ scope: 'local' }); } catch (_) {}
    }
    return result;
  }
  async function listCentralInstructors() {
    if (state.isAdmin !== true) throw new Error('PBCS administrator access required.');
    const api = await requireClient();
    const { data, error } = await api.rpc('portal_admin_list_instructors');
    if (error || !Array.isArray(data)) throw new Error('Could not load the instructor register.');
    return data;
  }
  // Private materials: listing and signed links are authorised by Supabase Storage RLS.
  const materialNamePattern = /^PBCS-[0-9]{2}_[A-Za-z0-9._-]+[.]pdf$/;
  function mayReadMaterials() {
    return state.mode === 'active' || state.isAdmin === true;
  }
  async function listInstructorMaterials() {
    if (!mayReadMaterials()) throw new Error('You do not have active access to PBCS materials.');
    const api = await requireClient();
    const { data, error } = await api.storage.from('instructor-materials')
      .list('', { limit: 100, sortBy: { column: 'name', order: 'asc' } });
    if (error || !Array.isArray(data)) throw new Error('Could not load the private PBCS library.');
    return data.filter(item => item && materialNamePattern.test(item.name));
  }
  async function getInstructorMaterialUrl(fileName) {
    if (!mayReadMaterials()) throw new Error('You do not have active access to PBCS materials.');
    if (typeof fileName !== 'string' || !materialNamePattern.test(fileName)) throw new Error('Invalid PBCS document.');
    const api = await requireClient();
    const { data, error } = await api.storage.from('instructor-materials')
      .createSignedUrl(fileName, 60);
    if (error || !data || !data.signedUrl) throw new Error('Could not open the file. Try again.');
    return data.signedUrl;
  }
  async function uploadInstructorMaterials(inputFiles) {
    if (state.isAdmin !== true) throw new Error('Publishing materials requires PBCS administrator access.');
    const files = Array.from(inputFiles || []);
    if (!files.length || files.length > 15) throw new Error('Select between one and 15 PDF files.');
    for (const file of files) {
      if (!file || !materialNamePattern.test(file.name) ||
          !Number.isFinite(file.size) || file.size < 100 || file.size > 10 * 1024 * 1024 ||
          (file.type && file.type !== 'application/pdf')) {
        throw new Error('Only programme PDF files up to 10 MB are allowed.');
      }
    }
    const api = await requireClient();
    const store = api.storage.from('instructor-materials');
    for (const file of files) {
      const { error } = await store.upload(file.name, file, {
        upsert: true, contentType: 'application/pdf', cacheControl: '60'
      });
      if (error) throw new Error('Could not upload: ' + file.name + '. Check the dedicated backend permissions.');
    }
    return files.map(file => file.name);
  }

  // Courses: RLS controls ownership; the client never accepts owner IDs from the form.
  const courseIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function normalizeCourseInput(input) {
    const date = String(input && input.training_date || '').trim();
    const location = String(input && input.location_name || '').trim();
    const count = Number(input && input.participant_count);
    const notes = String(input && input.notes || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date + 'T12:00:00Z')) ||
        new Date(date + 'T12:00:00Z').toISOString().slice(0, 10) !== date) {
      throw new Error('Choose a valid training date.');
    }
    if (location.length < 2 || location.length > 140) {
      throw new Error('The venue must be 2–140 characters long.');
    }
    if (!Number.isInteger(count) || count < 1 || count > 1000) {
      throw new Error('Enter a participant count between 1 and 1000.');
    }
    if (notes.length > 1000) throw new Error('Notes must not exceed 1000 characters.');
    return {training_date:date,location_name:location,participant_count:count,notes};
  }
  async function verifiedInstructorUser(api) {
    const result = await api.auth.getUser();
    if (result.error || !result.data || !result.data.user) {
      throw new Error('Your session has expired. Sign in again.');
    }
    return result.data.user;
  }
  async function addInstructorCourse(input) {
    if (state.mode !== 'active') throw new Error('Adding a course requires active authorisation.');
    const payload = normalizeCourseInput(input);
    const api = await requireClient();
    const { error } = await api.from('sk_courses').insert(payload);
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') {
        throw new Error('The course register has not been activated in the dedicated backend.');
      }
      throw new Error('Could not save the course. Try again or contact the PBCS administrator.');
    }
    return true;
  }
  async function updateInstructorCourse(courseId, input) {
    if (state.mode !== 'active') throw new Error('Editing a course requires active authorisation.');
    if (typeof courseId !== 'string' || !courseIdPattern.test(courseId)) {
      throw new Error('Invalid course ID.');
    }
    const payload = normalizeCourseInput(input);
    const api = await requireClient();
    const user = await verifiedInstructorUser(api);
    // RLS and column-scoped SQL grants enforce ownership and prevent changing the instructor.
    const { data, error } = await api.from('sk_courses').update(payload)
      .eq('id', courseId).eq('instructor_user_id', user.id)
      .select('id').maybeSingle();
    if (error) throw new Error('Could not save changes. Check whether permission migration 006 is installed.');
    if (!data) throw new Error('Course not found or you do not have edit access.');
    return true;
  }
  async function deleteInstructorCourse(courseId) {
    if (state.mode !== 'active') throw new Error('Deleting a course requires active authorisation.');
    if (typeof courseId !== 'string' || !courseIdPattern.test(courseId)) {
      throw new Error('Invalid course ID.');
    }
    const api = await requireClient();
    const user = await verifiedInstructorUser(api);
    const { data, error } = await api.from('sk_courses').delete()
      .eq('id', courseId).eq('instructor_user_id', user.id)
      .select('id').maybeSingle();
    if (error) throw new Error('Could not delete the course. Check whether permission migration 006 is installed.');
    if (!data) throw new Error('Course not found or you do not have delete access.');
    return true;
  }
  async function listMyCourses() {
    if (state.mode !== 'active') throw new Error('Wymagana aktywna autoryzacja instruktora.');
    const api = await requireClient();
    const authResult = await api.auth.getUser();
    if (authResult.error || !authResult.data || !authResult.data.user) {
      throw new Error('Your session has expired. Sign in again.');
    }
    const { data, error } = await api.from('sk_courses')
      .select('id,training_date,location_name,participant_count,notes,created_at')
      .eq('instructor_user_id', authResult.data.user.id)
      .order('training_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(200);
    if (error || !Array.isArray(data)) throw new Error('Could not load your courses.');
    return data;
  }
  async function listCentralCourses() {
    if (state.isAdmin !== true) throw new Error('PBCS administrator access required.');
    const api = await requireClient();
    const { data, error } = await api.rpc('portal_admin_list_courses');
    if (error || !Array.isArray(data)) throw new Error('Could not load the central course register.');
    return data;
  }
  async function setPassword(password) {
    if (typeof password !== 'string' || password.length < 12) throw new Error('Your password must be at least 12 characters.');
    const api = await requireClient();
    const verified = await api.auth.getUser();
    if (verified.error || !verified.data.user) throw new Error('The invitation has expired. Ask the organiser for a new link.');
    const { error } = await api.auth.updateUser({ password });
    if (error) throw new Error('Could not set your password. Try again or request a new link.');
    return refresh();
  }
  async function resetPassword(email, captchaToken) {
    const api = await requireClient();
    const { error } = await api.auth.resetPasswordForEmail(String(email || '').trim(), {
      redirectTo: new URL('account.html', env.location.href).href,
      captchaToken: captchaToken || undefined
    });
    if (error) throw new Error('Could not send the message. Try again later.');
  }
  async function mountCaptcha(element, onToken) {
    if (!config.turnstileSiteKey) return { reset() {}, remove() {} };
    await loadScript('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', () => Boolean(env.turnstile));
    const id = env.turnstile.render(element, {
      sitekey: config.turnstileSiteKey, language: 'pl',
      callback: onToken, 'expired-callback': () => onToken(''), 'error-callback': () => onToken('')
    });
    return { reset() { onToken(''); env.turnstile.reset(id); }, remove() { env.turnstile.remove(id); } };
  }
  return Object.freeze({
    isConfigured: () => configured, needsCaptcha: () => Boolean(config.turnstileSiteKey),
    getState: snapshot, getSessionTiming, extendSession, init, refresh, signIn, signOut,
    setPassword, resetPassword, mountCaptcha, listCentralInstructors,
    listInstructorMaterials, getInstructorMaterialUrl, uploadInstructorMaterials,
    addInstructorCourse, updateInstructorCourse, deleteInstructorCourse, listMyCourses, listCentralCourses
  });
});
