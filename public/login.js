(() => {
  const $ = selector => document.querySelector(selector);
  const roleButtons = [...document.querySelectorAll('.role-choice')];
  const tabs = [...document.querySelectorAll('.form-tab')];
  const form = $('#account-form');
  const roleByParam = { host: 'HOST', vendor: 'VENDOR', invitee: 'INVITEE' };
  const params = new URLSearchParams(location.search);
  const resetToken = params.get('reset-password');
  let role = roleByParam[(params.get('role') || '').toLowerCase()] || 'HOST';
  let mode = 'login';

  function setRole(nextRole) {
    role = nextRole;
    roleButtons.forEach(button => {
      const selected = button.dataset.role === role;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }
  function setMode(nextMode) {
    mode = nextMode;
    tabs.forEach(tab => tab.classList.toggle('selected', tab.dataset.mode === mode));
    const registering = mode === 'register';
    $('#name-wrap').classList.toggle('is-hidden', !registering);
    $('#name-wrap input').required = registering;
    $('#age-wrap').classList.toggle('is-hidden', !registering);
    $('#age-wrap input').required = registering;
    $('#phone-wrap').classList.toggle('is-hidden', !registering);
    $('#share-phone-wrap').classList.toggle('is-hidden', !registering);
    $('#city-wrap').classList.toggle('is-hidden', !registering);
    const password = form.elements.password;
    password.autocomplete = registering ? 'new-password' : 'current-password';
    // An empty pattern attribute rejects every value, so remove the attributes instead of blanking them.
    if (registering) {
      password.minLength = 8;
      password.pattern = '(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9]).{8,}';
    } else {
      password.removeAttribute('minlength');
      password.removeAttribute('pattern');
    }
    $('#password-hint').classList.toggle('is-hidden', !registering);
    $('#forgot-password').classList.toggle('is-hidden', registering);
    $('#form-title').textContent = registering ? 'Let’s get acquainted.' : 'Welcome back.';
    $('#form-intro').textContent = registering ? 'Create one account, then switch between Gather roles whenever you need.' : 'Choose how you would like to use Gather today.';
    $('#submit-button').innerHTML = registering ? 'Create account <span aria-hidden="true">&rarr;</span>' : 'Sign in <span aria-hidden="true">&rarr;</span>';
    $('#form-error').classList.remove('visible');
  }
  async function request(url, options = {}) {
    const { token, ...init } = options;
    const response = await fetch(url, { ...init, headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || `Request failed (${response.status})`);
    return data;
  }
  function showMessage(message) {
    $('#form-error').textContent = message;
    $('#form-error').classList.add('visible');
  }
  function setResetMode() {
    roleButtons.forEach(button => button.closest('.role-picker').classList.add('is-hidden'));
    document.querySelector('.form-tabs').classList.add('is-hidden');
    ['#name-wrap', '#age-wrap', '#phone-wrap', '#share-phone-wrap', '#city-wrap', '#email-wrap', '#forgot-password', '#role-note'].forEach(selector => $(selector).classList.add('is-hidden'));
    form.elements.email.required = false;
    form.elements.password.autocomplete = 'new-password';
    form.elements.password.minLength = 8;
    form.elements.password.pattern = '(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9]).{8,}';
    $('#password-hint').classList.remove('is-hidden');
    $('#form-title').textContent = 'Choose a new password.';
    $('#form-intro').textContent = 'Use a strong password you have not used elsewhere.';
    $('#submit-button').innerHTML = 'Reset password <span aria-hidden="true">&rarr;</span>';
  }
  function finishLogin(user) {
    sessionStorage.setItem('gather_user', JSON.stringify(user));
    const next = params.get('next');
    location.assign(next && next.startsWith('/app') ? next : '/app');
  }

  roleButtons.forEach(button => button.addEventListener('click', () => setRole(button.dataset.role)));
  tabs.forEach(tab => tab.addEventListener('click', () => setMode(tab.dataset.mode)));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    const button = $('#submit-button');
    const error = $('#form-error');
    error.classList.remove('visible');
    button.disabled = true;
    button.textContent = mode === 'login' ? 'Signing in…' : 'Creating account…';
    try {
      if (resetToken) {
        await request('/api/auth/password-reset/confirm', { method: 'POST', body: JSON.stringify({ token: resetToken, password: values.password }) });
        showMessage('Password reset. You can now sign in.');
        window.setTimeout(() => location.assign('/login'), 900);
      } else if (mode === 'register') {
        const result = await request('/api/auth/register', { method: 'POST', body: JSON.stringify({ ...values, role }) });
        if (/check your email/i.test(result.message || '')) {
          error.textContent = result.message;
          error.classList.add('visible');
          return;
        }
        finishLogin(result.user);
      } else {
        const result = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: values.email, password: values.password }) });
        let user = result.user;
        // Production uses an HttpOnly cookie and intentionally disallows self-service
        // role changes. Keep the legacy role-view switch only when the API explicitly
        // returns a bearer token (development compatibility).
        if (result.token && user.role !== role) {
          const switched = await request('/api/auth/role', { method: 'PATCH', token: result.token, body: JSON.stringify({ role }) });
          user = switched.user;
        }
        finishLogin(user);
      }
    } catch (err) {
      error.textContent = err.message;
      error.classList.add('visible');
    } finally {
      button.disabled = false;
      button.innerHTML = mode === 'login' ? 'Sign in <span aria-hidden="true">&rarr;</span>' : 'Create account <span aria-hidden="true">&rarr;</span>';
    }
  });
  setRole(role);
  setMode('login');
  const verificationToken = params.get('verify-email');
  if (verificationToken) request('/api/auth/verify-email', { method: 'POST', body: JSON.stringify({ token: verificationToken }) })
    .then(() => { $('#form-error').textContent = 'Email verified. You can sign in now.'; $('#form-error').classList.add('visible'); history.replaceState({}, '', '/login'); })
    .catch(error => { $('#form-error').textContent = error.message; $('#form-error').classList.add('visible'); });
  if (resetToken) setResetMode();
  $('#forgot-password').addEventListener('click', async () => {
    const email = form.elements.email.value.trim();
    if (!email) return showMessage('Enter your email address first.');
    try { await request('/api/auth/password-reset/request', { method: 'POST', body: JSON.stringify({ email }) }); showMessage('If that account exists, a reset email has been sent.'); }
    catch (error) { showMessage(error.message); }
  });
})();
