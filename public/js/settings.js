const statusBanner = document.getElementById("status-banner");

// Avatar elements
const avatarForm = document.getElementById("avatar-form");
const avatarInput = document.getElementById("avatar-input");
const avatarPreview = document.getElementById("avatar-preview");
const avatarInitial = document.getElementById("avatar-initial");
const uploadAvatarBtn = document.getElementById("upload-avatar-btn");

// Profile elements
const profileForm = document.getElementById("profile-form");
const usernameInput = document.getElementById("username-input");
const emailInput = document.getElementById("email-input");
const saveProfileBtn = document.getElementById("save-profile-btn");
const passwordForm = document.getElementById("password-form");
const changePasswordBtn = document.getElementById("change-password-btn");

// Logout
const logoutBtn = document.getElementById("logout-btn");

// 2FA elements
const sectionEl = document.getElementById("two-factor-section");
const badgeEl = document.getElementById("tfa-status-badge");
const alertEl = document.getElementById("tfa-alert");

const disabledPanel = document.getElementById("tfa-disabled-panel");
const setupPanel = document.getElementById("tfa-setup-panel");
const recoveryPanel = document.getElementById("tfa-recovery-panel");
const enabledPanel = document.getElementById("tfa-enabled-panel");

const startBtn = document.getElementById("tfa-start-btn");
const cancelSetupBtn = document.getElementById("tfa-cancel-setup-btn");
const qrImgEl = document.getElementById("tfa-qr-img");
const qrCanvasEl = document.getElementById("tfa-qr-canvas");
const otpauthFallbackEl = document.getElementById("tfa-otpauth-fallback");
const otpauthUriEl = document.getElementById("tfa-otpauth-uri");
const secretTextEl = document.getElementById("tfa-secret-text");
const copySecretBtn = document.getElementById("tfa-copy-secret-btn");

const verifyForm = document.getElementById("tfa-verify-form");
const verifyCodeInput = document.getElementById("tfa-verify-code");
const verifyBtn = document.getElementById("tfa-verify-btn");

const recoveryListEl = document.getElementById("tfa-recovery-list");
const copyCodesBtn = document.getElementById("tfa-copy-codes-btn");
const downloadCodesBtn = document.getElementById("tfa-download-codes-btn");
const savedCheckbox = document.getElementById("tfa-saved-checkbox");
const finishSetupBtn = document.getElementById("tfa-finish-setup-btn");

const remainingCodesEl = document.getElementById("tfa-remaining-codes");
const regenCodesBtn = document.getElementById("tfa-regen-codes-btn");
const toggleDisableBtn = document.getElementById("tfa-toggle-disable-btn");
const disableForm = document.getElementById("tfa-disable-form");
const disablePasswordInput = document.getElementById("tfa-disable-password");
const disableCodeInput = document.getElementById("tfa-disable-code");
const disableSubmitBtn = document.getElementById("tfa-disable-submit-btn");
const cancelDisableBtn = document.getElementById("tfa-cancel-disable-btn");

let currentUser = null;
let pendingAvatarObjectUrl = null;

let statusState = {
  enabled: false,
  pendingEnrollment: false,
  remainingRecoveryCodes: 0,
};
let pendingRecoveryCodes = [];
let viewState = "disabled"; // "disabled" | "setup" | "recovery" | "enabled"

async function readJsonSafe(res) {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

function setBanner(message = "", type = "info") {
  if (!statusBanner) return;
  statusBanner.textContent = message;
  statusBanner.classList.remove("error", "success");
  if (type === "error" || type === "success") {
    statusBanner.classList.add(type);
  }
  statusBanner.hidden = !message;
}

function revokePendingAvatarUrl() {
  if (pendingAvatarObjectUrl) {
    URL.revokeObjectURL(pendingAvatarObjectUrl);
    pendingAvatarObjectUrl = null;
  }
}

function renderAvatar(user, overrideSrc = null) {
  const name = user?.username || "";
  if (avatarInitial) {
    avatarInitial.textContent = name ? name.charAt(0).toUpperCase() : "?";
  }

  const src =
    overrideSrc ||
    (user?.avatarFilename
      ? `/api/avatars/${encodeURIComponent(user.avatarFilename)}?v=${Date.now()}`
      : null);

  if (avatarPreview && src) {
    avatarPreview.src = src;
    avatarPreview.hidden = false;
    if (avatarInitial) avatarInitial.hidden = true;
  } else if (avatarPreview) {
    avatarPreview.removeAttribute("src");
    avatarPreview.hidden = true;
    if (avatarInitial) avatarInitial.hidden = false;
  }
}

function hydrateProfile(user) {
  currentUser = user;
  if (!user) return;
  if (usernameInput) usernameInput.value = user.username ?? "";
  if (emailInput) emailInput.value = user.email ?? "";
  renderAvatar(user);
}

async function loadProfile() {
  try {
    let res = await fetch("/api/profile", { credentials: "same-origin" });
    if (res.status === 404) {
      res = await fetch("/api/auth/me", { credentials: "same-origin" });
    }
    if (!res.ok) {
      setBanner("Please log in to view and edit your profile.", "error");
      return;
    }
    const data = await readJsonSafe(res);
    if (!data.user) {
      setBanner("Please log in to view and edit your profile.", "error");
      return;
    }
    hydrateProfile(data.user);
  } catch {
    setBanner("Unable to load profile details.", "error");
  }
}

avatarInput?.addEventListener("change", () => {
  revokePendingAvatarUrl();
  const file = avatarInput.files?.[0];
  if (!file) {
    if (uploadAvatarBtn) uploadAvatarBtn.disabled = true;
    renderAvatar(currentUser);
    return;
  }
  pendingAvatarObjectUrl = URL.createObjectURL(file);
  renderAvatar(currentUser, pendingAvatarObjectUrl);
  if (uploadAvatarBtn) uploadAvatarBtn.disabled = false;
});

avatarForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const file = avatarInput?.files?.[0];
  if (!file) return;

  setBanner("");
  if (uploadAvatarBtn) uploadAvatarBtn.disabled = true;

  try {
    const body = new FormData();
    body.append("avatar", file);

    const res = await fetch("/api/profile/avatar", {
      method: "POST",
      credentials: "same-origin",
      body,
    });
    const data = await readJsonSafe(res);
    if (!res.ok) {
      setBanner(data.error || "Failed to upload avatar.", "error");
      if (uploadAvatarBtn) uploadAvatarBtn.disabled = false;
      return;
    }

    revokePendingAvatarUrl();
    avatarInput.value = "";
    if (data.user) {
      hydrateProfile(data.user);
    } else if (currentUser && data.avatarFilename) {
      currentUser.avatarFilename = data.avatarFilename;
      renderAvatar(currentUser);
    }
    setBanner("Avatar updated.", "success");
  } catch {
    setBanner("Network error while uploading avatar.", "error");
    if (uploadAvatarBtn) uploadAvatarBtn.disabled = false;
  }
});

profileForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  setBanner("");
  if (saveProfileBtn) saveProfileBtn.disabled = true;

  try {
    const payload = {
      username: usernameInput?.value?.trim() ?? "",
      email: emailInput?.value?.trim() ?? "",
    };

    const res = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
    });
    const data = await readJsonSafe(res);
    if (!res.ok) {
      setBanner(data.error || "Failed to update profile.", "error");
      return;
    }

    if (data.user) hydrateProfile(data.user);
    setBanner("Profile changes saved.", "success");
  } catch {
    setBanner("Network error while saving profile.", "error");
  } finally {
    if (saveProfileBtn) saveProfileBtn.disabled = false;
  }
});

passwordForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  setBanner("");
  if (changePasswordBtn) changePasswordBtn.disabled = true;

  try {
    const formData = new FormData(passwordForm);
    const res = await fetch("/api/profile/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        currentPassword: formData.get("currentPassword"),
        newPassword: formData.get("newPassword"),
        confirmPassword: formData.get("confirmPassword"),
      }),
    });
    const data = await readJsonSafe(res);
    if (!res.ok) {
      setBanner(data.error || "Failed to change password.", "error");
      return;
    }

    passwordForm.reset();
    setBanner("Password changed. Other active sessions were signed out.", "success");
  } catch {
    setBanner("Network error while changing password.", "error");
  } finally {
    if (changePasswordBtn) changePasswordBtn.disabled = false;
  }
});

logoutBtn?.addEventListener("click", async () => {
  try {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin",
    });
  } finally {
    window.location.assign("/");
  }
});

// --- 2FA Section ---

function setAlert(message = "") {
  if (!alertEl) return;
  alertEl.textContent = message;
  alertEl.hidden = !message;
}

function setBadge(state) {
  if (!badgeEl) return;
  badgeEl.classList.remove(
    "tfa-badge--off",
    "tfa-badge--pending",
    "tfa-badge--on",
  );
  badgeEl.dataset.state = state;

  if (state === "enabled") {
    badgeEl.textContent = "Enabled";
    badgeEl.classList.add("tfa-badge--on");
  } else if (state === "pending") {
    badgeEl.textContent = "Pending Verification";
    badgeEl.classList.add("tfa-badge--pending");
  } else {
    badgeEl.textContent = "Disabled";
    badgeEl.classList.add("tfa-badge--off");
  }
}

function renderPanels() {
  if (disabledPanel) disabledPanel.hidden = viewState !== "disabled";
  if (setupPanel) setupPanel.hidden = viewState !== "setup";
  if (recoveryPanel) recoveryPanel.hidden = viewState !== "recovery";
  if (enabledPanel) enabledPanel.hidden = viewState !== "enabled";

  if (viewState === "recovery") {
    setBadge("pending");
  } else if (statusState.enabled) {
    setBadge("enabled");
  } else if (statusState.pendingEnrollment) {
    setBadge("pending");
  } else {
    setBadge("disabled");
  }

  if (remainingCodesEl) {
    remainingCodesEl.textContent = String(statusState.remainingRecoveryCodes);
  }
}

function renderQr({ qrDataUrl, otpauthUri }) {
  if (qrImgEl) {
    qrImgEl.hidden = true;
    qrImgEl.removeAttribute("src");
  }
  if (qrCanvasEl) {
    qrCanvasEl.hidden = true;
  }
  if (otpauthFallbackEl) {
    otpauthFallbackEl.hidden = true;
  }

  if (qrDataUrl && qrImgEl) {
    qrImgEl.src = qrDataUrl;
    qrImgEl.hidden = false;
    return;
  }

  if (otpauthUri && otpauthUriEl && otpauthFallbackEl) {
    otpauthUriEl.textContent = otpauthUri;
    otpauthFallbackEl.hidden = false;
  }
}

function renderRecoveryCodes(codes) {
  pendingRecoveryCodes = Array.isArray(codes) ? codes : [];
  if (!recoveryListEl) return;
  recoveryListEl.replaceChildren();

  for (const code of pendingRecoveryCodes) {
    const li = document.createElement("li");
    li.className = "tfa-recovery-code";
    li.textContent = code;
    recoveryListEl.appendChild(li);
  }

  if (savedCheckbox) savedCheckbox.checked = false;
  if (finishSetupBtn) finishSetupBtn.disabled = true;
}

async function copyText(text, button, defaultLabel) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    if (button) {
      button.textContent = "Copied";
      window.setTimeout(() => {
        button.textContent = defaultLabel;
      }, 1500);
    }
  } catch {
    setAlert("Could not copy to clipboard. Select and copy manually.");
  }
}

async function fetchStatus() {
  setAlert("");
  try {
    const res = await fetch("/api/auth/2fa/status", {
      credentials: "same-origin",
    });
    if (!res.ok) {
      if (sectionEl) sectionEl.hidden = true;
      return;
    }

    const data = await readJsonSafe(res);
    statusState = {
      enabled: Boolean(data.enabled),
      pendingEnrollment: Boolean(data.pendingEnrollment),
      remainingRecoveryCodes: Number(data.remainingRecoveryCodes ?? 0),
    };

    if (viewState !== "recovery") {
      if (statusState.enabled) {
        viewState = "enabled";
      } else if (statusState.pendingEnrollment) {
        viewState = "setup";
      } else {
        viewState = "disabled";
      }
    }

    renderPanels();
  } catch {
    setAlert("Unable to load 2FA status.");
  }
}

startBtn?.addEventListener("click", async () => {
  setAlert("");
  startBtn.disabled = true;

  try {
    const res = await fetch("/api/auth/2fa/setup", {
      method: "POST",
      credentials: "same-origin",
    });
    const data = await readJsonSafe(res);
    if (!res.ok) {
      setAlert(data.error || "Could not start 2FA enrollment.");
      return;
    }

    if (secretTextEl) {
      secretTextEl.textContent = data.secret || data.manualSecret || "";
    }
    renderQr({
      qrDataUrl: data.qrDataUrl,
      otpauthUri: data.otpauthUri,
    });

    verifyForm?.reset();
    statusState.pendingEnrollment = true;
    viewState = "setup";
    renderPanels();
    verifyCodeInput?.focus();
  } finally {
    startBtn.disabled = false;
  }
});

cancelSetupBtn?.addEventListener("click", () => {
  setAlert("");
  verifyForm?.reset();
  statusState.pendingEnrollment = false;
  viewState = statusState.enabled ? "enabled" : "disabled";
  renderPanels();
});

copySecretBtn?.addEventListener("click", () => {
  copyText(secretTextEl?.textContent?.trim() || "", copySecretBtn, "Copy");
});

verifyForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  setAlert("");

  const code = String(verifyCodeInput?.value ?? "")
    .trim()
    .replace(/[\s-]/g, "");
  if (!code) {
    setAlert("Enter the 6-digit code from your authenticator app.");
    return;
  }

  if (verifyBtn) verifyBtn.disabled = true;
  try {
    const res = await fetch("/api/auth/2fa/verify-setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ code }),
    });
    const data = await readJsonSafe(res);
    if (!res.ok) {
      setAlert(
        data.error || "Verification failed. Check your code and try again.",
      );
      return;
    }

    statusState.enabled = true;
    statusState.pendingEnrollment = false;
    statusState.remainingRecoveryCodes = Array.isArray(data.recoveryCodes)
      ? data.recoveryCodes.length
      : 0;

    renderRecoveryCodes(data.recoveryCodes || []);
    viewState = "recovery";
    renderPanels();
  } finally {
    if (verifyBtn) verifyBtn.disabled = false;
  }
});

copyCodesBtn?.addEventListener("click", () => {
  copyText(pendingRecoveryCodes.join("\n"), copyCodesBtn, "Copy Codes");
});

downloadCodesBtn?.addEventListener("click", () => {
  if (!pendingRecoveryCodes.length) return;
  const content = [
    "LogiForum Two-Factor Recovery Codes",
    "Each code can be used once.",
    "",
    ...pendingRecoveryCodes,
    "",
  ].join("\n");
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "logiforum-recovery-codes.txt";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
});

savedCheckbox?.addEventListener("change", () => {
  if (finishSetupBtn) {
    finishSetupBtn.disabled = !savedCheckbox.checked;
  }
});

finishSetupBtn?.addEventListener("click", () => {
  pendingRecoveryCodes = [];
  if (recoveryListEl) recoveryListEl.replaceChildren();
  if (savedCheckbox) savedCheckbox.checked = false;
  viewState = "enabled";
  renderPanels();
});

regenCodesBtn?.addEventListener("click", async () => {
  setAlert("");
  regenCodesBtn.disabled = true;

  try {
    const res = await fetch("/api/auth/2fa/recovery-codes/regenerate", {
      method: "POST",
      credentials: "same-origin",
    });
    const data = await readJsonSafe(res);
    if (!res.ok) {
      setAlert(data.error || "Could not regenerate recovery codes.");
      return;
    }

    statusState.remainingRecoveryCodes = Array.isArray(data.recoveryCodes)
      ? data.recoveryCodes.length
      : 0;
    renderRecoveryCodes(data.recoveryCodes || []);
    viewState = "recovery";
    renderPanels();
  } finally {
    regenCodesBtn.disabled = false;
  }
});

toggleDisableBtn?.addEventListener("click", () => {
  setAlert("");
  if (!disableForm) return;
  disableForm.hidden = !disableForm.hidden;
  if (!disableForm.hidden) {
    disableForm.reset();
    disablePasswordInput?.focus();
  }
});

cancelDisableBtn?.addEventListener("click", () => {
  setAlert("");
  disableForm?.reset();
  if (disableForm) disableForm.hidden = true;
});

disableForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  setAlert("");

  const password = String(disablePasswordInput?.value ?? "");
  const code = String(disableCodeInput?.value ?? "").trim();
  if (!password || !code) {
    setAlert(
      "Enter your current password and an authenticator or recovery code.",
    );
    return;
  }

  if (disableSubmitBtn) disableSubmitBtn.disabled = true;
  try {
    const res = await fetch("/api/auth/2fa/disable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ password, code }),
    });
    const data = await readJsonSafe(res);
    if (!res.ok) {
      setAlert(data.error || "Could not disable 2FA.");
      return;
    }

    disableForm.reset();
    disableForm.hidden = true;
    pendingRecoveryCodes = [];
    statusState = {
      enabled: false,
      pendingEnrollment: false,
      remainingRecoveryCodes: 0,
    };
    viewState = "disabled";
    renderPanels();
  } finally {
    if (disableSubmitBtn) disableSubmitBtn.disabled = false;
  }
});

loadProfile();
fetchStatus();
