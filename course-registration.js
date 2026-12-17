/* DefendEUrself — verified course access.
   Uses the original Supabase schema (course_registrations and course_enrollments).
   Basic: open. Intermediate/Advanced: sign-in + verified email + registration record.
   Do not add a service_role or secret API key here. The published Genially URLs themselves remain public.
*/
(function () {
  'use strict';

  function ready() {
    const form = document.getElementById('deu-registration-form');
    const feedback = document.getElementById('deu-access-feedback');
    const signOutButton = document.getElementById('deu-course-signout');
    const signedIn = document.getElementById('deu-signed-in');
    const signedEmail = document.getElementById('deu-signed-email');
    const submit = document.getElementById('deu-registration-submit');
    const nextLink = document.getElementById('deu-pending-module');
    const anchors = Array.from(document.querySelectorAll('a[data-deu-url][data-deu-level]'));
    if (!form || !feedback) return;

    const config = window.DEU_COURSE_SUPABASE || window.DEU_COURSE_CONFIG || window.DEU_SUPABASE_CONFIG || window.DEFENDEURSELF_COURSE_CONFIG || window.COURSE_SUPABASE_CONFIG || window.COURSE_CONFIG || window.courseConfig || window.DEU_CONFIG || window.DEFENDEURSELF_CONFIG || window.courseRegistrationConfig || {};
    const url = config.url || config.supabaseUrl || config.SUPABASE_URL || window.DEU_SUPABASE_URL || '';
    const key = config.publishableKey || config.supabasePublishableKey || config.anonKey || config.supabaseAnonKey || config.supabaseKey || config.SUPABASE_ANON_KEY || window.DEU_SUPABASE_ANON_KEY || '';
    const hasConfig = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url) && /^(sb_publishable_|eyJ)/.test(key);
    const sdk = window.supabase;
    const safeStorage = {
      get: (name) => { try { return window.sessionStorage.getItem(name); } catch (_) { return null; } },
      set: (name, value) => { try { window.sessionStorage.setItem(name, value); } catch (_) {} },
      remove: (name) => { try { window.sessionStorage.removeItem(name); } catch (_) {} }
    };
    const DRAFT_KEY = 'deu_course_registration_draft_v1';
    const MODULE_KEY = 'deu_course_requested_module_v1';
    let client = null;
    let currentUser = null;
    let profile = null;
    let working = false;

    function setFeedback(message, state) {
      feedback.textContent = message;
      if (state) feedback.dataset.state = state;
      else delete feedback.dataset.state;
    }
    function lockButton(isBusy) {
      working = isBusy;
      submit.disabled = isBusy;
      submit.textContent = isBusy ? 'Please wait…' : (currentUser && !profile ? 'Complete registration' : 'Send secure sign-in link');
    }
    function readForm() {
      const fd = new FormData(form);
      return {
        first_name: String(fd.get('first_name') || '').trim(),
        last_name: String(fd.get('last_name') || '').trim(),
        email: String(fd.get('email') || '').trim().toLowerCase(),
        country: String(fd.get('country') || '').trim(),
        acknowledged: fd.get('privacy_ack') === 'on'
      };
    }
    function isProfileDataValid(d) {
      return d.first_name.length >= 1 && d.first_name.length <= 80 &&
        d.last_name.length >= 1 && d.last_name.length <= 80 &&
        d.country.length <= 80;
    }
    function pendingModule() {
      try {
        const x = JSON.parse(safeStorage.get(MODULE_KEY) || 'null');
        return x && /^https:\/\/view\.genially\.com\/[a-zA-Z0-9]+/.test(x.url) &&
          ['intermediate','advanced'].includes(x.level) ? x : null;
      } catch (_) { return null; }
    }
    function showPendingLink() {
      const x = pendingModule();
      const allow = Boolean(x && currentUser && profile);
      if (!nextLink) return;
      nextLink.hidden = !allow;
      if (allow) {
        nextLink.href = x.url;
        nextLink.textContent = 'Continue to your ' + (x.level === 'advanced' ? 'Advanced' : 'Intermediate') + ' module ↗';
      } else {
        nextLink.removeAttribute('href');
      }
    }
    function updateView() {
      const allowed = Boolean(currentUser && profile);
      signedIn.hidden = !allowed;
      form.hidden = allowed;
      if (allowed) signedEmail.textContent = 'Signed in with verified email: ' + currentUser.email;
      anchors.forEach(a => {
        const card = a.closest('.deu-module-card');
        if (card) card.classList.toggle('deu-is-unlocked', allowed);
        if (a.classList.contains('deu-module-cta')) {
          a.textContent = allowed ? 'Open interactive module ↗' : 'Register / sign in to open ↗';
        }
        a.setAttribute('aria-label', allowed ? 'Open this module (verified)' : 'Register or sign in to access this module');
      });
      lockButton(false);
      showPendingLink();
    }
    async function readOrCreateProfile() {
      const { data: existing, error: fetchError } = await client.from('course_registrations')
        .select('user_id,email,first_name,last_name').eq('user_id', currentUser.id).maybeSingle();
      if (fetchError) throw new Error('Cannot read course registration: ' + fetchError.message);
      if (existing) { profile = existing; safeStorage.remove(DRAFT_KEY); return true; }
      let draft;
      try { draft = JSON.parse(safeStorage.get(DRAFT_KEY) || 'null'); } catch (_) { draft = null; }
      if (!draft || !isProfileDataValid(draft) || !draft.acknowledged) {
        profile = null;
        setFeedback('Your email is verified. Complete your first name, last name and privacy acknowledgement below to finish your free registration.', 'error');
        return false;
      }
      if ((currentUser.email || '').toLowerCase() !== draft.email) {
        profile = null;
        setFeedback('The verified email is different from the one entered. Please complete registration again.', 'error');
        return false;
      }
      const {error: insertError} = await client.from('course_registrations').insert({
        user_id: currentUser.id,
        email: currentUser.email,
        first_name: draft.first_name,
        last_name: draft.last_name,
        country: draft.country || null,
        privacy_ack_at: draft.ack_at || new Date().toISOString()
      });
      if (insertError && insertError.code !== '23505') throw new Error('Cannot save course registration: ' + insertError.message);
      const {data: saved, error: savedError} = await client.from('course_registrations')
        .select('user_id,email,first_name,last_name').eq('user_id', currentUser.id).single();
      if (savedError || !saved) throw new Error('Registration could not be verified in the database.');
      profile = saved;
      safeStorage.remove(DRAFT_KEY);
      return true;
    }
    async function refreshSession() {
      const {data, error} = await client.auth.getSession();
      if (error) throw error;
      // Supabase's session user is established by its verified email auth flow.
      currentUser = data.session && data.session.user ? data.session.user : null;
      if (!currentUser) { profile = null; updateView(); return; }
      const ok = await readOrCreateProfile();
      updateView();
      if (ok) setFeedback('Your email has been verified. Intermediate and Advanced modules are now available.', 'success');
    }
    async function recordEnrollment(level) {
      if (!currentUser || !profile) throw new Error('Please sign in first.');
      const {data, error: lookupError} = await client.from('course_enrollments')
        .select('level').eq('user_id', currentUser.id).eq('level', level).maybeSingle();
      if (lookupError) throw new Error('Cannot check course access: ' + lookupError.message);
      if (!data) {
        const {error: createError} = await client.from('course_enrollments')
          .insert({user_id: currentUser.id,level:level});
        if (createError && createError.code !== '23505') throw new Error('Cannot record course access: ' + createError.message);
      }
    }
    function focusAccess() {
      document.getElementById('course-access').scrollIntoView({behavior: 'smooth', block: 'start'});
      if (form && !form.hidden) form.querySelector('input[name="email"]').focus({preventScroll:true});
    }
    async function requestModule(event) {
      event.preventDefault();
      const anchor = event.currentTarget;
      const moduleUrl = anchor.dataset.deuUrl;
      const level = anchor.dataset.deuLevel;
      safeStorage.set(MODULE_KEY, JSON.stringify({url:moduleUrl,level:level}));
      if (!currentUser || !profile) {
        setFeedback(hasConfig ? 'This module requires free registration. Enter your email to receive a secure sign-in link.':
          'Registration cannot start until the project’s existing Supabase configuration is connected. Basic modules remain open.', hasConfig ? '' : 'error');
        focusAccess();
        return;
      }
      // Open the new tab while the user is clicking (avoids popup blockers after async work).
      const tab = window.open('about:blank', '_blank');
      if (tab) { try {tab.opener = null;} catch (_) {} }
      try {
        await recordEnrollment(level);
        setFeedback('Access recorded. Your module is opening.', 'success');
        if (tab) tab.location.replace(moduleUrl);
        else window.location.assign(moduleUrl);
      } catch (error) {
        if (tab) tab.close();
        setFeedback(error.message || 'The module could not be opened. Please try again.', 'error');
        focusAccess();
      }
    }
    anchors.forEach(a=>a.addEventListener('click', requestModule));
    if (nextLink) nextLink.addEventListener('click', async event => {
      event.preventDefault();
      const mod = pendingModule();
      if (!mod || !profile || !currentUser) return;
      const tab = window.open('about:blank','_blank');
      if (tab) { try {tab.opener=null;} catch (_){} }
      try { await recordEnrollment(mod.level); if (tab) tab.location.replace(mod.url); else window.location.assign(mod.url); }
      catch (err) { if(tab)tab.close(); setFeedback(err.message,'error'); }
    });
    form.addEventListener('submit',async event => {
      event.preventDefault();
      if (working) return;
      if (!client) { setFeedback('Registration is not connected yet. Please contact the project team. Basic modules remain available.', 'error');return; }
      const info = readForm();
      if (!info.acknowledged) {setFeedback('Please read and acknowledge the registration privacy information.', 'error');return;}
      if (!info.email || !/^\S+@\S+\.\S+$/.test(info.email)) {setFeedback('Please provide a valid email address.', 'error');return;}
      if (currentUser) {
        if (!isProfileDataValid(info)) {setFeedback('Please enter your first and last name to complete registration.', 'error');return;}
        if ((currentUser.email||'').toLowerCase()!==info.email) {setFeedback('Use the email address verified for this session.', 'error');return;}
        safeStorage.set(DRAFT_KEY, JSON.stringify(Object.assign({},info,{ack_at:new Date().toISOString()})));
        lockButton(true);
        try { const good = await readOrCreateProfile();updateView();if(good)setFeedback('Registration completed. You can now access both higher levels.','success'); }
        catch(err) {setFeedback(err.message,'error');}
        finally {lockButton(false);}
        return;
      }
      const d = Object.assign({}, info, {ack_at:new Date().toISOString()});
      safeStorage.set(DRAFT_KEY,JSON.stringify(d));
      lockButton(true);
      try {
        const redirect = window.location.origin + window.location.pathname + '#course-access';
        const {error} = await client.auth.signInWithOtp({email:info.email,options:{emailRedirectTo:redirect,shouldCreateUser:true}});
        if (error) throw error;
        setFeedback('Check your email and open the verification link in this browser. When you return here, your registration will be completed. If you have registered before, you will be signed in.','success');
      } catch(err) {setFeedback('Could not send the verification email: '+(err.message||'Unknown error'),'error');}
      finally {lockButton(false);}
    });
    signOutButton.addEventListener('click', async () => {
      if (!client) return;
      const {error} = await client.auth.signOut();
      if (error) {setFeedback(error.message,'error');return;}
      currentUser=null; profile=null;
      safeStorage.remove(MODULE_KEY);
      updateView();
      setFeedback('You are signed out. Basic modules remain accessible without registration.');
    });

    if (!hasConfig) {
      updateView();
      setFeedback('Registration requires the existing Supabase Project URL and publishable key in assets/js/course-config.js. The Basic modules work without registration; Levels 2 and 3 cannot be opened until this connection is configured.', 'error');
      return;
    }
    if (!sdk || typeof sdk.createClient !== 'function') {
      updateView();
      setFeedback('The registration service could not load. Check your internet connection and try again. Basic modules remain available.', 'error');
      return;
    }
    client=sdk.createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
    updateView();
    refreshSession().catch(e=>{setFeedback('The registration connection needs attention: '+(e.message||'Unknown error'),'error');});
    client.auth.onAuthStateChange((_event, session)=>{
      if (!session) { currentUser=null;profile=null;updateView();return; }
      // Wait until Supabase has finished storing its session before making DB calls.
      window.setTimeout(()=>refreshSession().catch(e=>setFeedback(e.message,'error')),50);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',ready,{once:true});
  else ready();
})();
