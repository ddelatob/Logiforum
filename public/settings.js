const statusBanner = document.querySelector("#status-banner");
const logoutBtn = document.querySelector("#logout-btn");

const avatarForm = document.querySelector("#avatar-form");
const avatarInput = document.querySelector("#avatar-input");
const uploadAvatarBtn = document.querySelector("#upload-avatar-btn");
const avatarInitial = document.querySelector("#avatar-initial");
const avatarPreview = document.querySelector("#avatar-preview");

const profileForm = document.querySelector("#profile-form");
const usernameInput = document.querySelector("#username-input");
const emailInput = document.querySelector("#email-input");
const saveProfileBtn = document.querySelector("#save-profile-btn");

const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

let currentUser = null;
let objectUrl = null;

function setStatus(message, type = "info") {
  if (!statusBanner) return;
  statusBanner.textContent = message;
  statusBanner.className = "status-banner";
  if (type === "error" || type === "success") {
    statusBanner.classList.add(type);
  }
  statusBanner.hidden = false;
}

function clearStatus() {
  if (!statusBanner) return;
  statusBanner.textContent = "";
  statusBanner.className = "status-banner";
  statusBanner.hidden = true;
}

function revokeObjectUrl() {
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
}

function renderAvatar(user, tempPreviewUrl = null) {
  const letter = (user?.username || "?").charAt(0).toUpperCase() || "?";
  if (avatarInitial) {
    avatarInitial.textContent = letter;
  }

  if (!avatarPreview || !avatarInitial) return;

  if (tempPreviewUrl) {
    avatarPreview.src = tempPreviewUrl;
    avatarPreview.hidden = false;
    avatarInitial.hidden = true;
    return;
  }

  const avatarFilename = user?.avatarFilename || user?.avatar_filename;
  if (avatarFilename) {
    avatarPreview.src = `/api/avatars/${encodeURIComponent(avatarFilename)}?v=${Date.now()}`;
    avatarPreview.hidden = false;
    avatarInitial.hidden = true;
  } else {
    avatarPreview.removeAttribute("src");
    avatarPreview.hidden = true;
    avatarInitial.hidden = false;
  }
}

if (avatarPreview && avatarInitial) {
  avatarPreview.addEventListener("error", () => {
    avatarPreview.removeAttribute("src");
    avatarPreview.hidden = true;
    avatarInitial.hidden = false;
  });
}

function populateForm(user) {
  currentUser = user;
  if (usernameInput) usernameInput.value = user.username ?? "";
  if (emailInput) emailInput.value = user.email ?? "";
  renderAvatar(user);
}

async function loadCurrentUser() {
  try {
    const res = await fetch("/api/auth/me", {
      cache: "no-store",
    });

    if (!res.ok) {
      window.location.replace("/");
      return;
    }

    const data = await res.json();
    if (!data?.user) {
      window.location.replace("/");
      return;
    }

    populateForm(data.user);
  } catch (err) {
    console.error("Failed to verify session:", err);
    setStatus(
      "Could not verify your session. Please refresh or sign in again.",
      "error",
    );
  }
}

// Local image preview + validation before upload
avatarInput?.addEventListener("change", () => {
  clearStatus();
  revokeObjectUrl();

  const file = avatarInput.files?.[0];
  if (!file) {
    if (uploadAvatarBtn) uploadAvatarBtn.disabled = true;
    renderAvatar(currentUser);
    return;
  }

  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    avatarInput.value = "";
    if (uploadAvatarBtn) uploadAvatarBtn.disabled = true;
    renderAvatar(currentUser);
    setStatus("Please select a PNG, JPG, or WebP image.", "error");
    return;
  }

  if (file.size > MAX_AVATAR_BYTES) {
    avatarInput.value = "";
    if (uploadAvatarBtn) uploadAvatarBtn.disabled = true;
    renderAvatar(currentUser);
    setStatus("Avatar must be 2 MB or smaller.", "error");
    return;
  }

  objectUrl = URL.createObjectURL(file);
  renderAvatar(currentUser, objectUrl);
  if (uploadAvatarBtn) uploadAvatarBtn.disabled = false;
});

// Upload avatar image via multipart FormData
avatarForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearStatus();

  const file = avatarInput?.files?.[0];
  if (!file) {
    setStatus("Choose an image first.", "error");
    return;
  }

  const formData = new FormData();
  formData.append("avatar", file);

  if (uploadAvatarBtn) uploadAvatarBtn.disabled = true;

  try {
    const res = await fetch("/api/profile/avatar", {
      method: "POST",
      body: formData,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || "Failed to upload avatar.");
    }

    revokeObjectUrl();
    if (avatarInput) avatarInput.value = "";

    const updatedFilename =
      data.avatarFilename ??
      data.avatar_filename ??
      data.user?.avatarFilename ??
      data.user?.avatar_filename;

    currentUser = {
      ...currentUser,
      ...(data.user ?? {}),
      ...(updatedFilename ? { avatarFilename: updatedFilename } : {}),
    };

    renderAvatar(currentUser);
    setStatus("Avatar updated.", "success");
  } catch (err) {
    if (uploadAvatarBtn) uploadAvatarBtn.disabled = false;
    setStatus(err.message || "Failed to upload avatar.", "error");
  }
});

// Save profile details (username & email) via PATCH
profileForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearStatus();

  const username = usernameInput?.value.trim() ?? "";
  const email = emailInput?.value.trim() ?? "";

  if (username.length < 3 || username.length > 32) {
    setStatus("Username must be between 3 and 32 characters.", "error");
    return;
  }

  if (!email) {
    setStatus("Email is required.", "error");
    return;
  }

  if (saveProfileBtn) saveProfileBtn.disabled = true;

  try {
    const res = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, email }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || "Failed to save profile changes.");
    }

    const updatedUser = data.user ?? { ...currentUser, username, email };
    populateForm(updatedUser);
    setStatus("Profile details saved.", "success");
  } catch (err) {
    setStatus(err.message || "Failed to save profile changes.", "error");
  } finally {
    if (saveProfileBtn) saveProfileBtn.disabled = false;
  }
});

// Log out via POST /api/auth/logout
logoutBtn?.addEventListener("click", async () => {
  try {
    await fetch("/api/auth/logout", { method: "POST" });
  } catch (err) {
    console.error("Logout failed:", err);
  } finally {
    revokeObjectUrl();
    window.location.replace("/");
  }
});

window.addEventListener("beforeunload", revokeObjectUrl);

loadCurrentUser();
