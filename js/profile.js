// ─────────────────────────────────────────────
// 个人主页：邮箱 + 密码注册 / 登录、只读主页、编辑资料（昵称 / 头像 / 签名 / 目标）、退出登录
//   邮箱只以加盐哈希保存在服务端，客户端只保存登录 token 与用户资料缓存
// ─────────────────────────────────────────────
(function () {
  'use strict';

  var TOKEN_KEY = 'jwkz-auth-token';
  var USER_KEY = 'jwkz-auth-user';
  var ENDPOINT_KEY = 'jwkz-usage-endpoint';
  var AVATARS = ['🐼', '🐱', '🐶', '🦊', '🐨', '🐯', '🦁', '🐸', '🐵', '🐰', '🐻', '🐷', '🐧', '🐤', '🦉', '🐙'];

  var P = {
    token: '',
    user: null,
    endpoint: '',
    mode: 'login',
    busy: false,
    saving: false,
    editing: false,
    picked: AVATARS[0],
    booted: false
  };

  function el(id) { return document.getElementById(id); }

  function loadToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }
  function saveToken(t) {
    try {
      if (t) localStorage.setItem(TOKEN_KEY, t);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (e) { /* ignore */ }
  }
  function loadUser() {
    try {
      var u = JSON.parse(localStorage.getItem(USER_KEY) || 'null');
      if (u && typeof u.nickname === 'string') return u;
    } catch (e) { /* ignore */ }
    return null;
  }
  function saveUser(u) {
    try {
      if (u) localStorage.setItem(USER_KEY, JSON.stringify(u));
      else localStorage.removeItem(USER_KEY);
    } catch (e) { /* ignore */ }
  }
  function clearAuth() {
    P.token = '';
    P.user = null;
    saveToken('');
    saveUser(null);
  }

  function cachedEndpoint() {
    try {
      var u = localStorage.getItem(ENDPOINT_KEY) || '';
      return /^https:\/\//.test(u) ? u.replace(/\/+$/, '') : '';
    } catch (e) { return ''; }
  }

  function endpointFromAnnounce(data) {
    var items = Array.isArray(data) ? data : (data ? [data] : []);
    for (var i = 0; i < items.length; i++) {
      var u = items[i] && items[i].usageEndpoint;
      if (typeof u === 'string' && /^https:\/\//.test(u)) return u.replace(/\/+$/, '');
    }
    return '';
  }

  async function resolveEndpoint() {
    if (P.endpoint) return P.endpoint;
    var cached = cachedEndpoint();
    var data = (typeof announceFetchShared === 'function') ? await announceFetchShared() : null;
    if (data) {
      var remote = endpointFromAnnounce(data);
      try {
        if (remote) localStorage.setItem(ENDPOINT_KEY, remote);
        else localStorage.removeItem(ENDPOINT_KEY);
      } catch (e) { /* ignore */ }
      P.endpoint = remote;
      return remote;
    }
    P.endpoint = cached;
    return cached;
  }

  async function api(path, payload, method, withAuth) {
    var ep = await resolveEndpoint();
    if (!ep) throw { code: 'no_endpoint' };
    var headers = { 'Content-Type': 'application/json' };
    if (withAuth !== false && P.token) headers['Authorization'] = 'Bearer ' + P.token;
    var res;
    try {
      res = await fetch(ep + path, {
        method: method || 'POST',
        headers: headers,
        body: payload != null ? JSON.stringify(payload) : undefined
      });
    } catch (e) {
      throw { code: 'network' };
    }
    var data = {};
    try { data = await res.json(); } catch (e) { /* ignore */ }
    if (!res.ok || !data || !data.ok) {
      throw { code: (data && data.error) || ('http_' + res.status), field: (data && data.field) || '' };
    }
    return data;
  }

  function notify() {
    if (typeof srOnProfileChanged === 'function') srOnProfileChanged(P.token ? P.user : null);
  }

  function sameProfile(a, b) {
    if (!a || !b) return false;
    return a.nickname === b.nickname && a.avatar === b.avatar
      && (a.signature || '') === (b.signature || '')
      && (a.goal || '') === (b.goal || '');
  }

  function applyMeUser(user) {
    if (!user) return;
    var changed = !sameProfile(P.user, user);
    P.user = user;
    saveUser(P.user);
    updateAboutEntry();
    render();
    if (changed) notify();
  }

  function updateAboutEntry() {
    var node = el('about-profile-entry');
    if (!node) return;
    var u = P.token ? P.user : null;
    node.textContent = u ? ((u.avatar || AVATARS[0]) + ' ' + (u.nickname || '同学')) : '登录 / 注册后用于自习室显示';
  }

  function authErrorText(code, field) {
    if (code === 'bad_credentials') return '邮箱或密码不正确';
    if (code === 'bad_email') return '请输入正确的邮箱';
    if (code === 'weak_password') return '密码至少 8 位';
    if (code === 'password_too_long') return '密码不能超过 72 位';
    if (code === 'email_taken') return '该邮箱已注册，请直接登录';
    if (code === 'too_many_attempts') return '尝试次数过多，请稍后再试';
    if (code === 'bad_nickname') return '请填写昵称';
    if (code === 'sensitive_word') {
      var label = field === 'nickname' ? '昵称' : (field === 'signature' ? '个人签名' : (field === 'goal' ? '学习目标' : '内容'));
      return label + '包含敏感词，请修改后再保存';
    }
    if (code === 'no_endpoint' || code === 'network') return '网络异常，请稍后重试';
    return '操作失败，请稍后重试';
  }

  function validEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
  }

  function setBusy(id, busy, text) {
    var btn = el(id);
    if (!btn) return;
    btn.disabled = !!busy;
    btn.textContent = text;
  }

  function renderAuthMode() {
    var loginForm = el('pf-login-form');
    var regForm = el('pf-register-form');
    if (!loginForm || !regForm) return;
    var isReg = P.mode === 'register';
    loginForm.classList.toggle('hidden', isReg);
    regForm.classList.toggle('hidden', !isReg);
    document.querySelectorAll('#pf-seg .rp-seg-item').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-mode') === P.mode);
    });
  }

  function renderAvatarGrid() {
    var grid = el('pf-avatar-grid');
    if (!grid) return;
    grid.innerHTML = AVATARS.map(function (a) {
      return '<button type="button" class="pf-avatar-opt' + (a === P.picked ? ' on' : '') + '" data-avatar="' + a + '" onclick="pfPickAvatar(this.dataset.avatar)">' + a + '</button>';
    }).join('');
  }

  function setTextView(id, value, emptyText) {
    var node = el(id);
    if (!node) return;
    var v = value || '';
    node.textContent = v || emptyText;
    node.classList.toggle('is-empty', !v);
  }

  function render() {
    var login = el('pf-login');
    var box = el('pf-user');
    var edit = el('pf-edit');
    if (!login || !box) return;
    var logged = !!(P.token && P.user);
    login.classList.toggle('hidden', logged);
    box.classList.toggle('hidden', !logged || P.editing);
    if (edit) edit.classList.toggle('hidden', !logged || !P.editing);
    updateAboutEntry();
    if (!logged) {
      P.editing = false;
      renderAuthMode();
      return;
    }
    var u = P.user;
    var av = el('pf-avatar-view'); if (av) av.textContent = u.avatar || AVATARS[0];
    var nv = el('pf-nick-view'); if (nv) nv.textContent = u.nickname || '同学';
    var ev = el('pf-email-view'); if (ev) ev.textContent = u.emailMask || '';
    setTextView('pf-sign-view', u.signature, '还没有填写签名');
    setTextView('pf-goal-view', u.goal, '还没有设定学习目标');
    if (!P.editing) P.picked = AVATARS.indexOf(u.avatar) >= 0 ? u.avatar : AVATARS[0];
    renderAvatarGrid();
  }

  function profileInit() {
    if (P.booted) return;
    P.booted = true;
    P.token = loadToken();
    P.user = loadUser();
    updateAboutEntry();
    if (P.token) {
      api('/api/auth/me', null, 'GET', true).then(function (data) {
        if (!data || !data.user) return;
        applyMeUser(data.user);
      }).catch(function (e) {
        if (e && e.code === 'unauthorized') {
          clearAuth();
          updateAboutEntry();
          render();
          notify();
        }
      });
    }
  }

  function profileOnEnter() {
    P.editing = false;
    render();
    if (P.token) {
      api('/api/auth/me', null, 'GET', true).then(function (data) {
        if (!data || !data.user) return;
        applyMeUser(data.user);
      }).catch(function (e) {
        if (e && e.code === 'unauthorized') {
          clearAuth();
          render();
          notify();
          toast('登录已失效，请重新登录');
        }
      });
    }
  }

  function pfSwitchAuthMode(mode) {
    P.mode = mode === 'register' ? 'register' : 'login';
    renderAuthMode();
  }

  function pfPickAvatar(avatar) {
    if (AVATARS.indexOf(avatar) < 0) return;
    P.picked = avatar;
    renderAvatarGrid();
  }

  function pfStartEdit() {
    if (!(P.token && P.user)) return;
    var u = P.user;
    P.editing = true;
    P.picked = AVATARS.indexOf(u.avatar) >= 0 ? u.avatar : AVATARS[0];
    var inp = el('pf-nickname'); if (inp) inp.value = u.nickname || '';
    var sig = el('pf-signature'); if (sig) sig.value = u.signature || '';
    var goal = el('pf-goal'); if (goal) goal.value = u.goal || '';
    render();
  }

  function pfCancelEdit() {
    if (!P.editing) return;
    P.editing = false;
    render();
  }

  function pfIsEditing() {
    return !!(P.editing && P.token && P.user);
  }

  function onAuthSuccess(data) {
    P.token = data.token;
    P.user = data.user;
    saveToken(P.token);
    saveUser(P.user);
    ['pf-login-password', 'pf-reg-password', 'pf-reg-confirm'].forEach(function (id) {
      var n = el(id); if (n) n.value = '';
    });
    render();
    notify();
  }

  async function pfLogin() {
    if (P.busy) return;
    var emailInp = el('pf-login-email');
    var passInp = el('pf-login-password');
    var email = emailInp ? emailInp.value.trim() : '';
    var password = passInp ? passInp.value : '';
    if (!validEmail(email)) { toast('请输入正确的邮箱'); if (emailInp) emailInp.focus(); return; }
    if (!password) { toast('请输入密码'); if (passInp) passInp.focus(); return; }
    P.busy = true;
    setBusy('pf-login-btn', true, '登录中…');
    try {
      var data = await api('/api/auth/login', { email: email, password: password }, 'POST', false);
      onAuthSuccess(data);
      toast('登录成功');
    } catch (e) {
      toast(authErrorText(e && e.code));
    } finally {
      P.busy = false;
      setBusy('pf-login-btn', false, '登录');
    }
  }

  async function pfRegister() {
    if (P.busy) return;
    var emailInp = el('pf-reg-email');
    var passInp = el('pf-reg-password');
    var confirmInp = el('pf-reg-confirm');
    var email = emailInp ? emailInp.value.trim() : '';
    var password = passInp ? passInp.value : '';
    var confirm = confirmInp ? confirmInp.value : '';
    if (!validEmail(email)) { toast('请输入正确的邮箱'); if (emailInp) emailInp.focus(); return; }
    if (password.length < 8) { toast('密码至少 8 位'); if (passInp) passInp.focus(); return; }
    if (password.length > 72) { toast('密码不能超过 72 位'); return; }
    if (password !== confirm) { toast('两次输入的密码不一致'); if (confirmInp) confirmInp.focus(); return; }
    P.busy = true;
    setBusy('pf-register-btn', true, '注册中…');
    try {
      var data = await api('/api/auth/register', { email: email, password: password }, 'POST', false);
      onAuthSuccess(data);
      toast('注册成功');
    } catch (e) {
      toast(authErrorText(e && e.code));
    } finally {
      P.busy = false;
      setBusy('pf-register-btn', false, '注册并登录');
    }
  }

  async function pfSaveProfile() {
    if (P.saving || !(P.token && P.user)) return;
    var inp = el('pf-nickname');
    var sigInp = el('pf-signature');
    var goalInp = el('pf-goal');
    var nickname = inp ? inp.value.replace(/\s+/g, ' ').trim().slice(0, 12) : '';
    var signature = sigInp ? sigInp.value.replace(/\s+/g, ' ').trim().slice(0, 30) : '';
    var goal = goalInp ? goalInp.value.replace(/\s+/g, ' ').trim().slice(0, 30) : '';
    if (!nickname) { toast('请填写昵称'); if (inp) inp.focus(); return; }
    var avatar = P.picked || AVATARS[0];
    P.saving = true;
    var btn = el('pf-save-btn');
    if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
    try {
      var data = await api('/api/auth/profile', {
        nickname: nickname, avatar: avatar, signature: signature, goal: goal
      }, 'POST', true);
      P.user = data.user;
      saveUser(P.user);
      P.editing = false;
      toast('已保存');
      render();
      notify();
    } catch (e) {
      if (e && e.code === 'unauthorized') {
        clearAuth();
        P.editing = false;
        render();
        notify();
        toast('登录已失效，请重新登录');
      } else if (e && e.code === 'sensitive_word') {
        toast(authErrorText('sensitive_word', e.field));
        var target = e.field === 'nickname' ? inp : (e.field === 'signature' ? sigInp : goalInp);
        if (target) target.focus();
      } else {
        toast('保存失败，请稍后重试');
      }
    } finally {
      P.saving = false;
      if (btn) { btn.disabled = false; btn.textContent = '保存修改'; }
    }
  }

  async function pfLogout() {
    if (!(P.token && P.user)) return;
    if (typeof confirmDialog === 'function') {
      var ok = await confirmDialog('退出登录？');
      if (!ok) return;
    }
    try { await api('/api/auth/logout', {}, 'POST', true); } catch (e) { /* 离线也允许本地退出 */ }
    clearAuth();
    P.editing = false;
    P.mode = 'login';
    toast('已退出登录');
    render();
    notify();
  }

  window.profileInit = profileInit;
  window.profileOnEnter = profileOnEnter;
  window.pfGetUser = function () { return (P.token && P.user) ? P.user : null; };
  window.pfSwitchAuthMode = pfSwitchAuthMode;
  window.pfLogin = pfLogin;
  window.pfRegister = pfRegister;
  window.pfSaveProfile = pfSaveProfile;
  window.pfLogout = pfLogout;
  window.pfPickAvatar = pfPickAvatar;
  window.pfStartEdit = pfStartEdit;
  window.pfCancelEdit = pfCancelEdit;
  window.pfIsEditing = pfIsEditing;
})();
