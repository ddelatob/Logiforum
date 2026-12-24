const statusBanner = document.getElementById("status-banner");
const topicEl = document.getElementById("subthread-topic");
const authorEl = document.getElementById("subthread-author");
const dateEl = document.getElementById("subthread-date");
const titleEl = document.getElementById("subthread-title");
const bodyEl = document.getElementById("subthread-body");
const commentCountEl = document.getElementById("comment-count");
const postFooterEl = document.querySelector(".post-footer");

const commentForm = document.getElementById("comment-form");
const commentInput = document.getElementById("comment-input");
const commentSubmitBtn = document.getElementById("comment-submit-btn");
const composerStatusEl = document.getElementById("composer-status");
const commentsListEl = document.getElementById("comments-list");

// Optional feed/search elements (present when reusing this module on a feed view)
const searchInputEl = document.getElementById("search-input");
const scopeBannerEl = document.getElementById("scope-banner");
const emptyStateEl = document.getElementById("empty-state");
const feedContainerEl = document.getElementById("feed-container");
const virtualSpacerEl = document.getElementById("virtual-spacer");
const virtualListEl = document.getElementById("virtual-list");

const params = new URLSearchParams(window.location.search);
const subthreadId = Number(params.get("id"));
const superthreadParam = params.get("superthread");

const SCOPED_SEARCH_REGEX = /^(?:in|st):(?:"([^"]+)"|([^\s"]+))(?:\s+(.*))?$/i;

let currentSubthread = null;
let currentComments = [];
let threadDeleteBtn = null;
let replyingToCommentId = null;
let superthreadsCatalog = [];
let currentUserIsAdmin = false;

const feedState = {
  superThreadId: superthreadParam || "all", // Sidebar selection (default scope)
  activeScopeId: null, // One-off override from `in:` / `st:`
  activeScopeLabel: null,
  query: "",
  items: [],
  measuredHeights: new Map(),
  hasMore: false,
  isLoading: false,
  activeRequestId: 0,
};

function parseScopedSearch(rawInput, knownSuperthreads = superthreadsCatalog) {
  const input = String(rawInput ?? "").trim();
  const match = SCOPED_SEARCH_REGEX.exec(input);

  if (!match) {
    return { scope: null, matchedSuperthread: null, query: input };
  }

  const scope = (match[1] ?? match[2] ?? "").trim();
  const query = (match[3] ?? "").trim();
  const normalizedScope = scope.toLowerCase();

  const matchedSuperthread =
    knownSuperthreads.find(
      (st) =>
        String(st.slug ?? "").toLowerCase() === normalizedScope ||
        String(st.title ?? "").toLowerCase() === normalizedScope ||
        String(st.id ?? "") === scope,
    ) ?? null;

  if (!matchedSuperthread) {
    // Disambiguate unknown/glued tokens like `in:FPGAfoo` by treating as plain query
    return { scope, matchedSuperthread: null, query: input };
  }

  return { scope, matchedSuperthread, query };
}

function getSidebarThreadName(superThreadId) {
  if (!superThreadId || superThreadId === "all") return "all superthreads";
  const match = superthreadsCatalog.find(
    (st) => String(st.id) === String(superThreadId),
  );
  return match?.title || `Superthread #${superThreadId}`;
}

function resetFeedState({
  superThreadId = feedState.superThreadId,
  activeScopeId = null,
  activeScopeLabel = null,
  query = "",
}) {
  feedState.superThreadId = superThreadId;
  feedState.activeScopeId = activeScopeId;
  feedState.activeScopeLabel = activeScopeLabel;
  feedState.query = query;
  feedState.items = [];
  feedState.hasMore = false;

  // Clear stale row heights from prior queries/unfiltered views to avoid gaps
  feedState.measuredHeights.clear();
  if (feedContainerEl) feedContainerEl.scrollTop = 0;
}

function renderScopeIndicator() {
  if (!scopeBannerEl) return;

  const effectiveId = feedState.activeScopeId ?? feedState.superThreadId;
  if (!feedState.activeScopeId || effectiveId === feedState.superThreadId) {
    scopeBannerEl.hidden = true;
    scopeBannerEl.replaceChildren();
    return;
  }

  scopeBannerEl.hidden = false;
  scopeBannerEl.replaceChildren();

  const label = document.createElement("span");
  label.textContent = `Searching in ${feedState.activeScopeLabel || getSidebarThreadName(effectiveId)} · `;

  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.textContent = "Clear scope";
  clearBtn.addEventListener("click", () => {
    feedState.activeScopeId = null;
    feedState.activeScopeLabel = null;
    fetchFeedSubthreads({ reset: true });
  });

  scopeBannerEl.append(label, clearBtn);
}

function renderFeedEmptyState() {
  if (!emptyStateEl) return;

  emptyStateEl.hidden = false;
  emptyStateEl.replaceChildren();

  const effectiveScopeId = feedState.activeScopeId ?? feedState.superThreadId;
  const isScoped = effectiveScopeId && effectiveScopeId !== "all";
  const scopeName =
    feedState.activeScopeLabel || getSidebarThreadName(effectiveScopeId);

  if (!feedState.query) {
    emptyStateEl.textContent = isScoped
      ? `No subthreads in ${scopeName} yet.`
      : "No subthreads yet.";
    return;
  }

  const msg = document.createElement("span");
  msg.textContent = isScoped
    ? `No matches for "${feedState.query}" in ${scopeName} `
    : `No matches for "${feedState.query}".`;
  emptyStateEl.appendChild(msg);

  if (isScoped) {
    const searchAllBtn = document.createElement("button");
    searchAllBtn.type = "button";
    searchAllBtn.textContent = "(Search all superthreads)";
    searchAllBtn.addEventListener("click", () => {
      resetFeedState({
        superThreadId: "all",
        activeScopeId: "all",
        activeScopeLabel: "all superthreads",
        query: feedState.query,
      });
      fetchFeedSubthreads({ reset: true });
    });
    emptyStateEl.appendChild(searchAllBtn);
  }
}

function createFeedRow(item) {
  const row = document.createElement("article");
  row.className = "subthread-row";
  row.style.position = "absolute";
  row.style.left = "0";
  row.style.right = "0";
  row.style.top = "0";

  const link = document.createElement("a");
  link.className = "subthread-link";
  const url = new URL("/subthread.html", window.location.origin);
  url.searchParams.set("id", String(item.id));
  if (item.super_thread_id != null) {
    url.searchParams.set("superthread", String(item.super_thread_id));
  }
  link.href = url.toString();
  link.textContent = item.title || "Untitled";

  const meta = document.createElement("div");
  meta.className = "subthread-meta";
  meta.textContent = [item.topic, formatDate(item.created_at)]
    .filter(Boolean)
    .join(" · ");

  row.append(link, meta);
  return row;
}

function renderVisibleWindow() {
  if (!feedContainerEl || !virtualSpacerEl || !virtualListEl) return;

  const scrollTop = feedContainerEl.scrollTop;
  const viewportHeight = feedContainerEl.clientHeight;
  const overscan = 240;
  const defaultHeight = 92;

  let offsetY = 0;
  const fragment = document.createDocumentFragment();
  const rowsToMeasure = [];

  for (const item of feedState.items) {
    const height = feedState.measuredHeights.get(item.id) ?? defaultHeight;
    const itemBottom = offsetY + height;

    if (
      itemBottom >= scrollTop - overscan &&
      offsetY <= scrollTop + viewportHeight + overscan
    ) {
      const row = createFeedRow(item);
      row.style.transform = `translateY(${offsetY}px)`;
      fragment.appendChild(row);
      rowsToMeasure.push({ id: item.id, row });
    }

    offsetY += height;
  }

  virtualSpacerEl.style.height = `${offsetY}px`;
  virtualListEl.replaceChildren(fragment);

  if (rowsToMeasure.length > 0) {
    requestAnimationFrame(() => {
      let changed = false;
      for (const { id, row } of rowsToMeasure) {
        const measured = Math.round(row.getBoundingClientRect().height);
        if (measured > 0 && feedState.measuredHeights.get(id) !== measured) {
          feedState.measuredHeights.set(id, measured);
          changed = true;
        }
      }
      if (changed) {
        renderVisibleWindow();
      }
    });
  }
}

async function fetchFeedSubthreads({ reset = false } = {}) {
  if (!feedContainerEl || !virtualListEl) return;

  const requestId = ++feedState.activeRequestId;
  feedState.isLoading = true;

  const effectiveScopeId = feedState.activeScopeId ?? feedState.superThreadId;
  const searchParams = new URLSearchParams({
    superThreadId: String(effectiveScopeId || "all"),
    q: feedState.query,
    limit: "50",
  });

  if (!reset && feedState.items.length > 0) {
    const lastId = feedState.items[feedState.items.length - 1].id;
    searchParams.set("beforeId", String(lastId));
  }

  try {
    const res = await fetch(`/api/subthreads?${searchParams.toString()}`, {
      credentials: "same-origin",
    });
    const data = await res.json().catch(() => ({}));
    if (requestId !== feedState.activeRequestId) return;

    if (!res.ok) {
      setBanner(data.error || "Failed to load subthreads.");
      return;
    }

    const incoming = Array.isArray(data.subthreads) ? data.subthreads : [];
    if (reset) {
      feedState.items = incoming;
      feedState.measuredHeights.clear();
      feedContainerEl.scrollTop = 0;
    } else {
      const seen = new Set(feedState.items.map((item) => item.id));
      for (const item of incoming) {
        if (!seen.has(item.id)) feedState.items.push(item);
      }
    }

    feedState.hasMore = incoming.length === 50;
    renderScopeIndicator();

    if (feedState.items.length === 0) {
      virtualListEl.replaceChildren();
      if (virtualSpacerEl) virtualSpacerEl.style.height = "0px";
      renderFeedEmptyState();
      return;
    }

    if (emptyStateEl) emptyStateEl.hidden = true;
    renderVisibleWindow();
  } catch {
    if (requestId !== feedState.activeRequestId) return;
    setBanner("Network error while loading subthreads.");
  } finally {
    if (requestId === feedState.activeRequestId) {
      feedState.isLoading = false;
    }
  }
}

function handleSearchSubmit(rawInput) {
  const parsed = parseScopedSearch(rawInput);

  if (parsed.matchedSuperthread) {
    resetFeedState({
      superThreadId: feedState.superThreadId, // Preserve sidebar highlight by default
      activeScopeId: String(parsed.matchedSuperthread.id),
      activeScopeLabel: parsed.matchedSuperthread.title,
      query: parsed.query,
    });
  } else {
    resetFeedState({
      superThreadId: feedState.superThreadId,
      activeScopeId: null,
      activeScopeLabel: null,
      query: parsed.query,
    });
  }

  fetchFeedSubthreads({ reset: true });
}

function setBanner(message = "") {
  if (!statusBanner) return;
  statusBanner.textContent = message;
  statusBanner.hidden = !message;
}

function setComposerStatus(
  message = "",
  isError = false,
  statusEl = composerStatusEl,
) {
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.classList.toggle("error", Boolean(isError));
}

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function syncBackLink() {
  const backLink = document.querySelector(".back-link");
  if (!backLink) return;
  const url = new URL("/forum.html", window.location.origin);
  if (superthreadParam) {
    url.searchParams.set("superthread", superthreadParam);
  }
  backLink.href = url.toString();
}

function renderSubthread(subthread) {
  currentSubthread = subthread;
  currentUserIsAdmin = Boolean(subthread.isAdmin);
  document.title = `${subthread.title || "Subthread"} — logiforum`;

  if (titleEl) titleEl.textContent = subthread.title || "Untitled";
  if (bodyEl) bodyEl.textContent = subthread.body || "";
  if (authorEl) {
    authorEl.textContent = `Posted by ${subthread.author || "Anonymous"}`;
  }

  if (topicEl) {
    if (subthread.topic) {
      topicEl.textContent = subthread.topic;
      topicEl.hidden = false;
    } else {
      topicEl.textContent = "";
      topicEl.hidden = true;
    }
  }

  const formattedDate = formatDate(subthread.createdAt ?? subthread.created_at);
  if (dateEl) {
    dateEl.textContent = formattedDate;
    dateEl.hidden = !formattedDate;
  }

  if (postFooterEl) {
    if (!threadDeleteBtn) {
      threadDeleteBtn = document.createElement("button");
      threadDeleteBtn.type = "button";
      threadDeleteBtn.className = "thread-delete-btn";
      threadDeleteBtn.textContent = "Delete Thread";
      threadDeleteBtn.addEventListener("click", handleDeleteThread);
      postFooterEl.appendChild(threadDeleteBtn);
    }
    threadDeleteBtn.hidden = !(subthread.isOwner || currentUserIsAdmin);
  }
}

function updateCommentCount(count) {
  if (!commentCountEl) return;
  commentCountEl.textContent = `${count} ${count === 1 ? "Comment" : "Comments"}`;
}

function createReplyComposer(comment) {
  const form = document.createElement("form");
  form.className = "reply-composer";

  const input = document.createElement("textarea");
  input.className = "reply-input";
  input.rows = 3;
  input.required = true;
  input.placeholder = `Reply to ${comment.author || "Anonymous"}...`;
  input.setAttribute("aria-label", input.placeholder);

  const status = document.createElement("span");
  status.className = "composer-hint";

  const actions = document.createElement("div");
  actions.className = "reply-composer-actions";

  const cancelButton = document.createElement("button");
  cancelButton.type = "button";
  cancelButton.className = "reply-cancel-btn";
  cancelButton.textContent = "Cancel";
  cancelButton.addEventListener("click", () => {
    replyingToCommentId = null;
    renderComments(currentComments);
  });

  const submitButton = document.createElement("button");
  submitButton.type = "submit";
  submitButton.className = "btn-primary";
  submitButton.textContent = "Reply";

  actions.append(status, cancelButton, submitButton);
  form.append(input, actions);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    await submitComment({
      input,
      submitButton,
      statusEl: status,
      parentCommentId: comment.id,
    });
  });

  return form;
}

function createCommentNode(comment, childrenByParentId, threadAuthor) {
  const node = document.createElement("div");
  node.className = "comment-node";

  const article = document.createElement("article");
  article.className = "comment-card";

  const header = document.createElement("div");
  header.className = "comment-header";

  const avatar = document.createElement("span");
  avatar.className = "comment-avatar";
  avatar.textContent = (comment.author || "?").charAt(0).toUpperCase();

  const author = document.createElement("span");
  author.className = "comment-author";
  author.textContent = comment.author || "Anonymous";

  header.append(avatar, author);

  if (threadAuthor && comment.author === threadAuthor) {
    const opBadge = document.createElement("span");
    opBadge.className = "op-badge";
    opBadge.textContent = "OP";
    header.appendChild(opBadge);
  }

  const formattedDate = formatDate(comment.createdAt ?? comment.created_at);
  if (formattedDate) {
    const timeEl = document.createElement("time");
    timeEl.className = "post-time";
    timeEl.textContent = formattedDate;
    header.appendChild(timeEl);
  }

  const body = document.createElement("div");
  body.className = "post-body";
  body.textContent = comment.body || "";

  const actions = document.createElement("div");
  actions.className = "comment-actions";

  const replyButton = document.createElement("button");
  replyButton.type = "button";
  replyButton.className = "comment-reply-btn";
  replyButton.textContent = "Reply";
  replyButton.setAttribute(
    "aria-expanded",
    String(replyingToCommentId === String(comment.id)),
  );
  replyButton.addEventListener("click", () => {
    const commentId = String(comment.id);
    replyingToCommentId =
      replyingToCommentId === commentId ? null : commentId;
    renderComments(currentComments);
    if (replyingToCommentId) {
      requestAnimationFrame(() =>
        commentsListEl?.querySelector(".reply-input")?.focus(),
      );
    }
  });
  actions.appendChild(replyButton);

  if (comment.canDelete || currentUserIsAdmin) {
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "comment-delete-btn";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () =>
      handleDeleteComment(comment.id, delBtn),
    );
    actions.appendChild(delBtn);
  }

  article.append(header, body, actions);
  node.appendChild(article);

  if (replyingToCommentId === String(comment.id)) {
    node.appendChild(createReplyComposer(comment));
  }

  const children = childrenByParentId.get(String(comment.id)) ?? [];
  if (children.length > 0) {
    const childBranch = document.createElement("div");
    childBranch.className = "comment-children";
    childBranch.setAttribute("role", "group");
    childBranch.setAttribute(
      "aria-label",
      `Replies to ${comment.author || "Anonymous"}`,
    );
    for (const child of children) {
      childBranch.appendChild(
        createCommentNode(child, childrenByParentId, threadAuthor),
      );
    }
    node.appendChild(childBranch);
  }

  return node;
}

function renderComments(comments) {
  currentComments = Array.isArray(comments) ? comments : [];
  updateCommentCount(currentComments.length);

  if (!commentsListEl) return;
  commentsListEl.replaceChildren();

  if (currentComments.length === 0) {
    replyingToCommentId = null;
    const empty = document.createElement("p");
    empty.className = "composer-hint";
    empty.textContent = "No comments yet. Start the discussion.";
    commentsListEl.appendChild(empty);
    return;
  }

  const childrenByParentId = new Map();
  for (const comment of currentComments) {
    const parentId = comment.parentCommentId ?? comment.parent_comment_id;
    const key = parentId == null ? null : String(parentId);
    const siblings = childrenByParentId.get(key) ?? [];
    siblings.push(comment);
    childrenByParentId.set(key, siblings);
  }

  const threadAuthor = currentSubthread?.author || "";
  for (const comment of childrenByParentId.get(null) ?? []) {
    commentsListEl.appendChild(
      createCommentNode(comment, childrenByParentId, threadAuthor),
    );
  }
}

async function handleDeleteThread() {
  if (!threadDeleteBtn || !Number.isInteger(subthreadId) || subthreadId <= 0) {
    return;
  }
  if (
    currentUserIsAdmin &&
    !window.confirm(
      "Delete this subthread and all of its comments and replies?",
    )
  ) {
    return;
  }
  threadDeleteBtn.disabled = true;

  try {
    const res = await fetch(
      currentUserIsAdmin
        ? `/api/admin/resources/subthreads/${encodeURIComponent(subthreadId)}`
        : `/api/subthreads/${encodeURIComponent(subthreadId)}`,
      {
        method: "DELETE",
        credentials: "same-origin",
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setBanner(data.error || "Could not delete subthread.");
      threadDeleteBtn.disabled = false;
      return;
    }

    const url = new URL("/forum.html", window.location.origin);
    if (superthreadParam) {
      url.searchParams.set("superthread", superthreadParam);
    }
    window.location.assign(url.toString());
  } catch {
    setBanner("Network error while deleting subthread.");
    threadDeleteBtn.disabled = false;
  }
}

async function handleDeleteComment(commentId, button) {
  if (!Number.isInteger(subthreadId) || subthreadId <= 0) return;
  if (
    currentUserIsAdmin &&
    !window.confirm(
      "Delete this comment and all nested replies?",
    )
  ) {
    return;
  }
  if (button) button.disabled = true;

  try {
    const res = await fetch(
      currentUserIsAdmin
        ? `/api/admin/resources/comments/${encodeURIComponent(commentId)}`
        : `/api/subthreads/${encodeURIComponent(subthreadId)}/comments/${encodeURIComponent(commentId)}`,
      {
        method: "DELETE",
        credentials: "same-origin",
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setComposerStatus(data.error || "Could not delete comment.", true);
      if (button) button.disabled = false;
      return;
    }

    const childrenByParentId = new Map();
    for (const comment of currentComments) {
      const parentId = comment.parentCommentId ?? comment.parent_comment_id;
      if (parentId == null) continue;

      const key = String(parentId);
      const children = childrenByParentId.get(key) ?? [];
      children.push(String(comment.id));
      childrenByParentId.set(key, children);
    }

    const deletedIds = new Set([String(commentId)]);
    const pendingIds = [String(commentId)];
    while (pendingIds.length > 0) {
      const parentId = pendingIds.pop();
      for (const childId of childrenByParentId.get(parentId) ?? []) {
        if (deletedIds.has(childId)) continue;
        deletedIds.add(childId);
        pendingIds.push(childId);
      }
    }

    if (deletedIds.has(replyingToCommentId)) {
      replyingToCommentId = null;
    }
    renderComments(
      currentComments.filter((item) => !deletedIds.has(String(item.id))),
    );
  } catch {
    setComposerStatus("Network error while deleting comment.", true);
    if (button) button.disabled = false;
  }
}

async function submitComment({
  input,
  submitButton,
  statusEl,
  parentCommentId = null,
}) {
  setComposerStatus("", false, statusEl);

  const body = String(input?.value ?? "").trim();
  if (!body) {
    setComposerStatus("Comment body is required.", true, statusEl);
    input?.focus();
    return;
  }

  if (submitButton) submitButton.disabled = true;
  try {
    const res = await fetch(
      `/api/subthreads/${encodeURIComponent(subthreadId)}/comments`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ body, parentCommentId }),
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setComposerStatus(
        res.status === 401
          ? "Please log in on the home page before commenting."
          : data.error || "Could not post comment.",
        true,
        statusEl,
      );
      return;
    }

    if (input) input.value = "";
    if (parentCommentId !== null) replyingToCommentId = null;
    if (data.comment) {
      renderComments([
        ...currentComments,
        { ...data.comment, canDelete: true },
      ]);
    } else {
      await loadComments();
    }
  } catch {
    setComposerStatus("Network error while posting comment.", true, statusEl);
  } finally {
    if (submitButton) submitButton.disabled = false;
  }
}

commentForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  await submitComment({
    input: commentInput,
    submitButton: commentSubmitBtn,
    statusEl: composerStatusEl,
  });
});

async function loadSubthread() {
  const res = await fetch(
    `/api/subthreads/${encodeURIComponent(subthreadId)}`,
    {
      credentials: "same-origin",
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.subThread) {
    throw new Error(data.error || "Subthread not found");
  }
  renderSubthread(data.subThread);
}

async function loadComments() {
  const res = await fetch(
    `/api/subthreads/${encodeURIComponent(subthreadId)}/comments`,
    { credentials: "same-origin" },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || "Failed to load comments");
  }
  currentUserIsAdmin ||= Boolean(data.isAdmin);
  renderComments(data.comments ?? []);
}

function wireFeedControls() {
  if (!feedContainerEl) return;

  feedContainerEl.addEventListener("scroll", () => {
    renderVisibleWindow();
    const nearBottom =
      feedContainerEl.scrollTop + feedContainerEl.clientHeight >=
      feedContainerEl.scrollHeight - 240;
    if (nearBottom && feedState.hasMore && !feedState.isLoading) {
      fetchFeedSubthreads({ reset: false });
    }
  });

  if (searchInputEl) {
    searchInputEl.form?.addEventListener("submit", (event) => {
      event.preventDefault();
      handleSearchSubmit(searchInputEl.value);
    });
  }
}

async function initSubthreadPage() {
  syncBackLink();
  wireFeedControls();

  if (feedContainerEl) {
    await fetchFeedSubthreads({ reset: true });
    return;
  }

  if (!Number.isInteger(subthreadId) || subthreadId <= 0) {
    if (titleEl) titleEl.textContent = "Invalid subthread";
    setBanner("Missing or invalid subthread ID in the URL.");
    if (commentForm) commentForm.hidden = true;
    return;
  }

  try {
    await loadSubthread();
    await loadComments();
  } catch (err) {
    if (titleEl) titleEl.textContent = "Unable to load subthread";
    setBanner(err?.message || "Failed to load subthread.");
  }
}

initSubthreadPage();
