const dialog = document.getElementById("auth");
const openBtn = document.getElementById("open-auth");
const closeBtn = document.getElementById("close-auth");
const toggleBtn = document.getElementById("toggle-auth-mode");
const titleEl = document.getElementById("auth-title");
const subtitleEl = document.querySelector(".auth-subtitle");
const submitBtn = document.getElementById("auth-submit");
const switchText = document.getElementById("auth-switch-text");
const authSwitchEl = document.querySelector(".auth-switch");
const authForm = document.getElementById("auth-form");
const authErrorEl = document.getElementById("auth-error");
const logoutBtn = document.getElementById("logout-btn");

const totpForm = document.getElementById("totp-form");
const totpInput = document.getElementById("totp-input");
const totpLabel = document.getElementById("totp-label");
const totpSubmitBtn = document.getElementById("totp-submit");
const toggle2faModeBtn = document.getElementById("toggle-2fa-mode");
const backToLoginBtn = document.getElementById("back-to-login");

const emailField = document.getElementById("email-field");
const emailInput = emailField?.querySelector("input");
const passwordInput = document.querySelector(
  '#auth-form input[name="password"]',
);

let mode = "login"; // "login" | "signup"
let authStep = "credentials"; // "credentials" | "totp"
let twoFactorMode = "totp"; // "totp" | "recovery"
let pendingChallengeToken = null;
let dropdownListenersBound = false;

async function readJsonSafe(res) {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

function setAuthError(message = "") {
  if (!authErrorEl) return;
  authErrorEl.textContent = message;
  authErrorEl.hidden = !message;
}

function resetTwoFactorState() {
  authStep = "credentials";
  twoFactorMode = "totp";
  pendingChallengeToken = null;
  totpForm?.reset();
}

function clearAuthHash() {
  if (window.location.hash === "#auth") {
    history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
  }
}

function openAuth() {
  if (dialog && !dialog.open) dialog.showModal();
  if (window.location.hash !== "#auth") {
    history.replaceState(null, "", "#auth");
  }
  renderAuthStepUI();
}

function closeAuth() {
  resetTwoFactorState();
  setAuthError("");
  renderAuthStepUI();
  if (dialog?.open) dialog.close();
  clearAuthHash();
}

openBtn?.addEventListener("click", (e) => {
  e.preventDefault();
  openAuth();
});

closeBtn?.addEventListener("click", closeAuth);

dialog?.addEventListener("click", (e) => {
  if (e.target === dialog) closeAuth();
});

dialog?.addEventListener("close", () => {
  resetTwoFactorState();
  setAuthError("");
  renderAuthStepUI();
  clearAuthHash();
});

function syncAuthModeUI() {
  const isLogin = mode === "login";
  if (titleEl) titleEl.textContent = isLogin ? "Log In" : "Sign Up";
  if (submitBtn) submitBtn.textContent = isLogin ? "Log In" : "Create Account";
  if (switchText) {
    switchText.textContent = isLogin
      ? "New to LogiForum?"
      : "Already have an account?";
  }
  if (toggleBtn) toggleBtn.textContent = isLogin ? "Sign Up" : "Log In";

  if (emailField && emailInput) {
    emailField.hidden = isLogin;
    emailInput.required = !isLogin;
    if (isLogin) emailInput.value = "";
  }

  if (passwordInput) {
    passwordInput.autocomplete = isLogin ? "current-password" : "new-password";
    passwordInput.minLength = isLogin ? 0 : 12;
  }
}

function syncTwoFactorModeUI() {
  const isRecovery = twoFactorMode === "recovery";
  if (totpLabel) {
    totpLabel.innerHTML = isRecovery
      ? 'Recovery Code <strong aria-hidden="true">*</strong>'
      : 'Authenticator Code <strong aria-hidden="true">*</strong>';
  }
  if (totpInput) {
    totpInput.value = "";
    totpInput.inputMode = isRecovery ? "text" : "numeric";
    totpInput.autocomplete = isRecovery ? "off" : "one-time-code";
    totpInput.placeholder = isRecovery ? "xxxx-xxxx" : "123456";
  }
  if (toggle2faModeBtn) {
    toggle2faModeBtn.textContent = isRecovery
      ? "Use authenticator code"
      : "Use a recovery code";
  }
}

function renderAuthStepUI() {
  const isTotp = authStep === "totp";
  if (authForm) authForm.hidden = isTotp;
  if (totpForm) totpForm.hidden = !isTotp;
  if (authSwitchEl) authSwitchEl.hidden = isTotp;

  if (isTotp) {
    if (titleEl) titleEl.textContent = "Two-Factor Authentication";
    if (subtitleEl) {
      subtitleEl.textContent =
        "Enter the 6-digit code from your authenticator app or a recovery code.";
    }
    syncTwoFactorModeUI();
    totpInput?.focus();
  } else {
    if (subtitleEl) {
      subtitleEl.textContent =
        "Sign in to post superthreads and join discussions on LogiForum.";
    }
    syncAuthModeUI();
  }
}

toggleBtn?.addEventListener("click", () => {
  mode = mode === "login" ? "signup" : "login";
  setAuthError("");
  syncAuthModeUI();
});

toggle2faModeBtn?.addEventListener("click", () => {
  twoFactorMode = twoFactorMode === "totp" ? "recovery" : "totp";
  setAuthError("");
  syncTwoFactorModeUI();
  totpInput?.focus();
});

backToLoginBtn?.addEventListener("click", () => {
  resetTwoFactorState();
  setAuthError("");
  renderAuthStepUI();
});

if (window.location.hash === "#auth") {
  openAuth();
}

function renderAuthUI(user) {
  const guestControls = document.getElementById("guest-controls");
  const profileControls = document.getElementById("user-controls");
  const profileLabel = document.querySelector(".profile-username");
  const adminLink = document.getElementById("admin-panel-link");

  if (user) {
    if (guestControls) guestControls.hidden = true;
    if (profileControls) profileControls.hidden = false;
    if (profileLabel) profileLabel.textContent = user.username;
    if (adminLink) adminLink.hidden = !user.isAdmin;
  } else {
    if (guestControls) guestControls.hidden = false;
    if (profileControls) profileControls.hidden = true;
    if (profileLabel) profileLabel.textContent = "";
    if (adminLink) adminLink.hidden = true;
  }
}

function completeLogin(user) {
  authForm?.reset();
  closeAuth();
  renderAuthUI(user);
  initProfileDropdown(user);
}

async function initAuth() {
  try {
    const res = await fetch("/api/auth/me", { credentials: "same-origin" });
    if (!res.ok) {
      renderAuthUI(null);
      return;
    }
    const data = await readJsonSafe(res);
    if (!data.user) {
      renderAuthUI(null);
      return;
    }
    renderAuthUI(data.user);
    initProfileDropdown(data.user);
  } catch {
    renderAuthUI(null);
  }
}

authForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  setAuthError("");
  if (submitBtn) submitBtn.disabled = true;

  try {
    const formData = new FormData(authForm);
    const password = formData.get("password");
    const username = formData.get("username");
    const email = formData.get("email");

    const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/signup";
    const payload =
      mode === "login"
        ? { username, password }
        : {
            username,
            email,
            password,
          };

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
    });

    const data = await readJsonSafe(res);
    if (!res.ok) {
      setAuthError(data.error || "Authentication failed");
      return;
    }

    if (mode === "login" && data.requiresTwoFactor) {
      pendingChallengeToken = data.challengeToken;
      authStep = "totp";
      renderAuthStepUI();
      return;
    }

    completeLogin(data.user);
  } catch {
    setAuthError("Network error while authenticating. Please try again.");
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

totpForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  setAuthError("");

  if (!pendingChallengeToken) {
    resetTwoFactorState();
    renderAuthStepUI();
    setAuthError("Challenge expired. Please sign in again.");
    return;
  }

  const rawCode = String(totpInput?.value ?? "").trim();
  const normalizedCode =
    twoFactorMode === "totp" ? rawCode.replace(/[\s-]/g, "") : rawCode;

  if (totpSubmitBtn) totpSubmitBtn.disabled = true;
  try {
    const res = await fetch("/api/auth/2fa/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        challengeToken: pendingChallengeToken,
        code: normalizedCode,
        mode: twoFactorMode,
      }),
    });

    const data = await readJsonSafe(res);
    if (!res.ok) {
      if (
        data.code === "CHALLENGE_INVALID" ||
        data.code === "CHALLENGE_EXHAUSTED"
      ) {
        resetTwoFactorState();
        renderAuthStepUI();
        setAuthError("Verification expired. Please sign in again.");
        return;
      }
      setAuthError(data.error || "Invalid verification code");
      return;
    }

    completeLogin(data.user);
  } catch {
    setAuthError("Network error while verifying code. Please try again.");
  } finally {
    if (totpSubmitBtn) totpSubmitBtn.disabled = false;
  }
});

logoutBtn?.addEventListener("click", async () => {
  try {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin",
    });
  } finally {
    renderAuthUI(null);
  }
});

function initProfileDropdown(user) {
  const menuWrapper = document.querySelector("[data-profile-menu]");
  if (!menuWrapper || !user) return;

  const trigger = menuWrapper.querySelector(".profile-trigger");
  const dropdown = menuWrapper.querySelector("#profile-dropdown");
  const usernameEl = menuWrapper.querySelector("[data-profile-username]");
  const avatarEl = menuWrapper.querySelector("[data-profile-avatar]");
  const initialEl = menuWrapper.querySelector("[data-profile-initial]");
  const adminLink = menuWrapper.querySelector("#admin-panel-link");

  if (usernameEl) usernameEl.textContent = user.username;
  if (adminLink) adminLink.hidden = !user.isAdmin;

  if (initialEl) {
    initialEl.textContent = user.username.charAt(0).toUpperCase();
  }

  if (avatarEl && user.avatarFilename) {
    avatarEl.src = `/api/avatars/${encodeURIComponent(user.avatarFilename)}`;
    avatarEl.hidden = false;
    if (initialEl) initialEl.hidden = true;
  } else if (avatarEl) {
    avatarEl.removeAttribute("src");
    avatarEl.hidden = true;
    if (initialEl) initialEl.hidden = false;
  }

  menuWrapper.hidden = false;

  if (dropdownListenersBound) return;
  dropdownListenersBound = true;

  function setOpen(open) {
    if (dropdown) dropdown.hidden = !open;
    trigger?.setAttribute("aria-expanded", String(open));
  }

  trigger?.addEventListener("click", (event) => {
    event.stopPropagation();
    const isOpen = dropdown ? !dropdown.hidden : false;
    setOpen(!isOpen);
  });

  document.addEventListener("click", (event) => {
    if (!menuWrapper.contains(event.target)) {
      setOpen(false);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && dropdown && !dropdown.hidden) {
      setOpen(false);
      trigger?.focus();
    }
  });
}

initAuth();
