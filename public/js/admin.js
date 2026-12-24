const statusEl = document.getElementById("admin-status");
const siteLocksEl = document.getElementById("site-locks");
const usersEl = document.getElementById("users-list");
const blocksEl = document.getElementById("signup-blocks-list");
const superthreadsEl = document.getElementById("superthreads-list");
const subthreadsEl = document.getElementById("subthreads-list");
const commentsEl = document.getElementById("comments-list");
const auditEl = document.getElementById("audit-list");
const signupBlockForm = document.getElementById("signup-block-form");

const lockLabels = {
  all_changes: "All changes",
  signups: "New account registration",
  profile_changes: "Profile and avatar changes",
  superthread_creation: "Superthread creation",
  subthread_creation: "Subthread creation",
  comment_creation: "Comment and reply creation",
};

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle("error", isError);
}

function makeCheckbox(labelText, checked, className = "") {
  const label = document.createElement("label");
  label.className = className;
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = Boolean(checked);
  const text = document.createElement("span");
  text.textContent = labelText;
  label.append(input, text);
  return { label, input };
}

function makeButton(text, style = "secondary") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `button ${style}`;
  button.textContent = text;
  return button;
}

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

function appendEntityMeta(parent, text) {
  const meta = document.createElement("div");
  meta.className = "entity-meta";
  meta.textContent = text;
  parent.appendChild(meta);
}

function renderLocks(locks) {
  siteLocksEl.replaceChildren();
  for (const lock of locks) {
    const card = document.createElement("div");
    card.className = "lock-card";
    const label = lockLabels[lock.lock_key] || lock.lock_key;
    const { label: control, input } = makeCheckbox(
      label,
      lock.is_locked,
      "switch-label",
    );
    input.addEventListener("change", async () => {
      input.disabled = true;
      try {
        await requestJson(`/api/admin/locks/${encodeURIComponent(lock.lock_key)}`, {
          method: "PATCH",
          body: JSON.stringify({ isLocked: input.checked }),
        });
        setStatus(`${label} ${input.checked ? "locked" : "unlocked"}.`);
        await loadState();
      } catch (error) {
        input.checked = !input.checked;
        setStatus(error.message, true);
      } finally {
        input.disabled = false;
      }
    });
    card.append(control);
    card.appendChild(document.createTextNode(lock.is_locked ? "Locked" : "Open"));
    siteLocksEl.appendChild(card);
  }
}

function renderUsers(users) {
  usersEl.replaceChildren();
  document.getElementById("user-count").textContent = String(users.length);
  for (const user of users) {
    const card = document.createElement("article");
    card.className = "user-card";

    const heading = document.createElement("div");
    heading.className = "section-heading";
    const identity = document.createElement("div");
    identity.className = "user-main";
    const username = document.createElement("p");
    username.className = "user-name";
    username.textContent = `${user.username}${user.is_admin ? " · administrator" : ""}`;
    const email = document.createElement("p");
    email.className = "user-email";
    email.textContent = user.email;
    identity.append(username, email);
    appendEntityMeta(identity, `Account #${user.id} · joined ${formatDate(user.created_at)}`);
    heading.appendChild(identity);
    card.appendChild(heading);

    if (!user.is_admin) {
      const permissions = document.createElement("div");
      permissions.className = "permission-grid";
      const controls = [
        ["canCreateSuperthreads", "Create superthreads", user.can_create_superthreads],
        ["canCreateSubthreads", "Create subthreads", user.can_create_subthreads],
        ["canComment", "Comment and reply", user.can_comment],
        ["isSuspended", "Suspend account", user.is_suspended],
      ];
      const inputs = new Map();
      for (const [key, text, value] of controls) {
        const { label, input } = makeCheckbox(text, value, "permission-label");
        input.dataset.permission = key;
        inputs.set(key, input);
        permissions.appendChild(label);
      }
      card.appendChild(permissions);

      const actions = document.createElement("div");
      actions.className = "row-actions";
      const saveButton = makeButton("Save permissions", "primary");
      saveButton.addEventListener("click", async () => {
        saveButton.disabled = true;
        try {
          await requestJson(`/api/admin/users/${user.id}/permissions`, {
            method: "PATCH",
            body: JSON.stringify(
              Object.fromEntries(
                [...inputs].map(([key, input]) => [key, input.checked]),
              ),
            ),
          });
          setStatus(`Permissions updated for ${user.username}.`);
          await loadState();
        } catch (error) {
          setStatus(error.message, true);
        } finally {
          saveButton.disabled = false;
        }
      });
      const deleteButton = makeButton("Delete user", "danger");
      deleteButton.addEventListener("click", async () => {
        if (
          !window.confirm(
            `Delete ${user.username}? Their superthreads, subthreads, comments, and dependent replies will also be deleted.`,
          )
        ) {
          return;
        }
        deleteButton.disabled = true;
        try {
          await requestJson(`/api/admin/users/${user.id}`, { method: "DELETE" });
          setStatus(`Deleted user ${user.username} and their content.`);
          await loadState();
        } catch (error) {
          setStatus(error.message, true);
        } finally {
          deleteButton.disabled = false;
        }
      });
      actions.append(saveButton, deleteButton);
      card.appendChild(actions);
    }
    usersEl.appendChild(card);
  }
}

function renderBlocks(blocks) {
  blocksEl.replaceChildren();
  if (!blocks.length) {
    blocksEl.textContent = "No signup blocks.";
    return;
  }
  for (const block of blocks) {
    const item = document.createElement("div");
    item.className = "block-item";
    const details = document.createElement("div");
    const identifier = document.createElement("strong");
    identifier.textContent = `${block.identifier_type}: ${block.normalized_identifier}`;
    details.appendChild(identifier);
    if (block.reason) {
      const reason = document.createElement("div");
      reason.className = "entity-description";
      reason.textContent = block.reason;
      details.appendChild(reason);
    }
    const remove = makeButton("Remove", "danger");
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        await requestJson(`/api/admin/signup-blocks/${block.id}`, {
          method: "DELETE",
        });
        setStatus("Signup block removed.");
        await loadState();
      } catch (error) {
        setStatus(error.message, true);
      } finally {
        remove.disabled = false;
      }
    });
    item.append(details, remove);
    blocksEl.appendChild(item);
  }
}

function renderResources(container, rows, type, getTitle, getDescription) {
  container.replaceChildren();
  if (!rows.length) {
    container.textContent = "No records.";
    return;
  }

  for (const row of rows) {
    const card = document.createElement("article");
    card.className = "entity-card";
    const rowEl = document.createElement("div");
    rowEl.className = "entity-row";
    const details = document.createElement("div");
    const title = document.createElement("p");
    title.className = "entity-title";
    title.textContent = getTitle(row);
    details.appendChild(title);
    appendEntityMeta(
      details,
      `#${row.id} · ${row.author || "deleted account"} · ${formatDate(row.created_at)}`,
    );
    const description = getDescription(row);
    if (description) {
      const text = document.createElement("p");
      text.className = "entity-description";
      text.textContent = description;
      details.appendChild(text);
    }

    const actions = document.createElement("div");
    actions.className = "row-actions";
    const { label: lockLabel, input: lockInput } = makeCheckbox(
      "Locked",
      row.is_locked,
      "switch-label",
    );
    lockInput.setAttribute("aria-label", `Lock ${type} ${row.id}`);
    lockInput.addEventListener("change", async () => {
      lockInput.disabled = true;
      try {
        await requestJson(`/api/admin/resources/${type}/${row.id}/lock`, {
          method: "PATCH",
          body: JSON.stringify({ isLocked: lockInput.checked }),
        });
        setStatus(`${type.slice(0, -1)} #${row.id} ${lockInput.checked ? "locked" : "unlocked"}.`);
        await loadState();
      } catch (error) {
        lockInput.checked = !lockInput.checked;
        setStatus(error.message, true);
      } finally {
        lockInput.disabled = false;
      }
    });
    const deleteButton = makeButton("Delete", "danger");
    deleteButton.addEventListener("click", async () => {
      const impact =
        type === "superthreads"
          ? "All subthreads, comments, and replies in it will also be deleted."
          : type === "subthreads"
            ? "All comments and nested replies in it will also be deleted."
            : "All nested replies to this comment will also be deleted.";
      if (!window.confirm(`Delete ${type.slice(0, -1)} #${row.id}? ${impact}`)) {
        return;
      }
      deleteButton.disabled = true;
      try {
        await requestJson(`/api/admin/resources/${type}/${row.id}`, {
          method: "DELETE",
        });
        setStatus(`Deleted ${type.slice(0, -1)} #${row.id}.`);
        await loadState();
      } catch (error) {
        setStatus(error.message, true);
      } finally {
        deleteButton.disabled = false;
      }
    });
    actions.append(lockLabel, deleteButton);
    rowEl.append(details, actions);
    card.appendChild(rowEl);
    container.appendChild(card);
  }
}

function renderAudit(audit) {
  auditEl.replaceChildren();
  if (!audit.length) {
    auditEl.textContent = "No admin actions recorded.";
    return;
  }
  for (const entry of audit) {
    const item = document.createElement("li");
    item.className = "audit-item";
    const action = document.createElement("span");
    action.textContent = `${entry.actor || "Deleted admin"} · ${entry.action} · ${entry.entity_type}${entry.entity_id ? ` #${entry.entity_id}` : ""}`;
    const time = document.createElement("time");
    time.dateTime = entry.created_at;
    time.textContent = formatDate(entry.created_at);
    item.append(action, time);
    auditEl.appendChild(item);
  }
}

function renderState(data) {
  renderLocks(data.locks);
  renderUsers(data.users);
  renderBlocks(data.signupBlocks);
  renderResources(
    superthreadsEl,
    data.superthreads,
    "superthreads",
    (row) => row.title,
    () => "",
  );
  renderResources(
    subthreadsEl,
    data.subthreads,
    "subthreads",
    (row) => row.title,
    (row) => `Superthread #${row.super_thread_id}`,
  );
  renderResources(
    commentsEl,
    data.comments,
    "comments",
    (row) => `Comment #${row.id}`,
    (row) => {
      const replyLabel = row.parent_comment_id
        ? `Reply to #${row.parent_comment_id}\n`
        : "";
      return `${replyLabel}${row.body}${row.bodyTruncated ? "\n[content preview truncated]" : ""}`;
    },
  );
  document.getElementById("superthread-count").textContent =
    `(${data.superthreads.length})`;
  document.getElementById("subthread-count").textContent =
    `(${data.subthreads.length})`;
  document.getElementById("comment-count").textContent =
    `(${data.comments.length}${data.comments.length === 500 ? "+" : ""})`;
  renderAudit(data.audit);
}

async function loadState() {
  try {
    const data = await requestJson("/api/admin/state");
    renderState(data);
    if (!statusEl.classList.contains("error")) {
      setStatus("Administration data loaded.");
    }
  } catch (error) {
    setStatus(error.message, true);
    throw error;
  }
}

signupBlockForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = signupBlockForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const formData = new FormData(signupBlockForm);
    await requestJson("/api/admin/signup-blocks", {
      method: "POST",
      body: JSON.stringify({
        identifierType: formData.get("identifierType"),
        identifier: formData.get("identifier"),
        reason: formData.get("reason"),
      }),
    });
    signupBlockForm.reset();
    setStatus("Signup block added.");
    await loadState();
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    submit.disabled = false;
  }
});

loadState().catch(() => {});
