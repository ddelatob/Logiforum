const dialog = document.getElementById("auth");
const openBtn = document.getElementById("open-auth");
const closeBtn = document.getElementById("close-auth");
const toggleBtn = document.getElementById("toggle-auth-mode");
const titleEl = document.getElementById("auth-title");
const submitBtn = document.getElementById("auth-submit");
const switchText = document.getElementById("auth-switch-text");
const authForm = document.getElementById("auth-form");
const logoutBtn = document.getElementById("logout-btn");

const emailField = document.getElementById("email-field");
const emailInput = emailField?.querySelector("input");
const passwordInput = document.querySelector(
  '#auth-form input[name="password"]',
);

let mode = "login";

function openAuth() {
  if (!dialog.open) dialog.showModal();
  if (window.location.hash !== "#auth") {
    history.replaceState(null, "", "#auth");
  }
}

function closeAuth() {
  if (dialog.open) dialog.close();
  if (window.location.hash === "#auth") {
    history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
  }
}

openBtn?.addEventListener("click", (e) => {
  e.preventDefault();
  openAuth();
});

closeBtn?.addEventListener("click", closeAuth);

dialog?.addEventListener("click", (e) => {
  if (e.target === dialog) closeAuth();
});

dialog?.addEventListener("close", closeAuth);

function syncAuthModeUI() {
  const isLogin = mode === "login";
  titleEl.textContent = isLogin ? "Log In" : "Sign Up";
  submitBtn.textContent = isLogin ? "Log In" : "Create Account";
  switchText.textContent = isLogin
    ? "New to LogiForum?"
    : "Already have an account?";
  toggleBtn.textContent = isLogin ? "Sign Up" : "Log In";

  if (emailField && emailInput) {
    emailField.hidden = isLogin;
    emailInput.required = !isLogin;
    if (isLogin) emailInput.value = "";
  }

  if (passwordInput) {
    passwordInput.autocomplete = isLogin ? "current-password" : "new-password";
  }
}

toggleBtn?.addEventListener("click", () => {
  mode = mode === "login" ? "signup" : "login";
  syncAuthModeUI();
});

if (window.location.hash === "#auth") {
  openAuth();
}

function renderAuthUI(user) {
  const guestControls = document.getElementById("guest-controls");
  const profileControls = document.getElementById("user-controls");
  const profileLabel = document.querySelector(".profile-username");

  if (user) {
    guestControls.hidden = true;
    profileControls.hidden = false;
    profileLabel.textContent = user.username;
  } else {
    guestControls.hidden = false;
    profileControls.hidden = true;
    profileLabel.textContent = "";
  }
}

async function initAuth() {
  try {
    const res = await fetch("/api/auth/me", { credentials: "same-origin" });
    if (!res.ok) {
      renderAuthUI(null);
      return;
    }
    const { user } = await res.json();
    renderAuthUI(user);
    initProfileDropdown(user);
  } catch {
    renderAuthUI(null);
  }
}

authForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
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

  const data = await res.json();
  if (!res.ok) {
    alert(data.error || "Authentication failed");
    return;
  }

  authForm.reset();
  closeAuth();
  renderAuthUI(data.user);
  initProfileDropdown(data.user);
});

logoutBtn?.addEventListener("click", async () => {
  await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "same-origin",
  });
  renderAuthUI(null);
});

let dropdownListenersBound = false;

function initProfileDropdown(user) {
  const menuWrapper = document.querySelector("[data-profile-menu]");
  if (!menuWrapper || !user) return;

  const trigger = menuWrapper.querySelector(".profile-trigger");
  const dropdown = menuWrapper.querySelector("#profile-dropdown");
  const usernameEl = menuWrapper.querySelector("[data-profile-username]");
  const avatarEl = menuWrapper.querySelector("[data-profile-avatar]");
  const initialEl = menuWrapper.querySelector("[data-profile-initial]");

  usernameEl.textContent = user.username;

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
    dropdown.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
  }

  trigger.addEventListener("click", (event) => {
    event.stopPropagation();
    const isOpen = !dropdown.hidden;
    setOpen(!isOpen);
  });

  document.addEventListener("click", (event) => {
    if (!menuWrapper.contains(event.target)) {
      setOpen(false);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !dropdown.hidden) {
      setOpen(false);
      trigger.focus();
    }
  });
}
initAuth();
