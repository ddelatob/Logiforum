let currentPage = 1;
let availableSuperThreads = [];
let matchedSuperThreadId = null;
let currentUserIsAdmin = false;

function setSelectedSuperThreadInUrl(superThreadId) {
  const url = new URL(window.location.href);
  if (superThreadId) {
    url.searchParams.set("superthread", String(superThreadId));
  } else {
    url.searchParams.delete("superthread");
  }
  window.history.replaceState({}, "", url);
}

function configPostExpand() {
  const container = document.getElementById("posts-container");
  if (!container) return;

  container.addEventListener("click", (event) => {
    const postEl = event.target.closest(".posts");
    if (!postEl || !container.contains(postEl)) return;

    // Ignore clicks on interactive controls if any are added inside a card later
    if (event.target.closest("a, button, input, textarea, select")) return;

    const postId = Number(postEl.dataset.postId);
    if (!Number.isInteger(postId) || postId <= 0) return;

    const url = new URL("/html/subthread.html", window.location.origin);
    url.searchParams.set("id", String(postId));
    if (feedState.activeSuperThreadId !== null) {
      url.searchParams.set(
        "superthread",
        String(feedState.activeSuperThreadId),
      );
    }
    window.location.assign(url);
  });
}

function configSuperThreadList() {
  const list = document.querySelector(".superthread-list");
  if (!list) return;

  list.addEventListener("click", (event) => {
    const item = event.target.closest(".superthread-item[data-superthread-id]");
    if (!item) return;

    const clickedId = Number(item.dataset.superthreadId);
    const nextId =
      feedState.activeSuperThreadId === clickedId ? null : clickedId;
    const query =
      document.getElementById("search-input")?.value.trim() ?? "";

    setSelectedSuperThreadInUrl(nextId);
    resetFeedState(nextId, query);

    const container = document.getElementById("posts-container");
    if (container) container.scrollTop = 0;

    updateActiveSidebarState();
    fetchSubthreads();
  });
}

async function loadSuperThreads() {
  const response = await fetch("/api/superthreads");
  const data = await response.json();
  availableSuperThreads = data.superthreads ?? [];
  currentUserIsAdmin = Boolean(data.isAdmin);

  renderSuperThreadSidebar();
  renderSuperThreadSuggestions();
  syncSuperThreadMatch();
}

function renderSuperThreadSidebar() {
  const container = document.getElementById("superthread-list");
  if (!container) return;

  container.innerHTML = availableSuperThreads
    .map(
      (superThread) => `
        <li class="superthread-row" data-superthread-id="${escapeHtml(superThread.id)}">
          <button
            type="button"
            class="superthread-item"
            data-superthread-id="${escapeHtml(superThread.id)}"
          >
            <span class="superthread-title">${escapeHtml(superThread.title)}</span>
            <span class="superthread-meta">${escapeHtml(superThread.numSubThreads)} subthreads</span>
          </button>
          ${
            superThread.isOwner || currentUserIsAdmin
              ? `<button
                   type="button"
                   class="superthread-delete-btn${currentUserIsAdmin ? " admin-delete-btn" : ""}"
                   data-delete-superthread-id="${escapeHtml(superThread.id)}"
                   aria-label="Delete ${escapeHtml(superThread.title)}"
                   title="Delete superthread"
                 >×</button>`
              : ""
          }
        </li>
      `,
    )
    .join("");

  filterSuperThreadSidebar();
}

function filterSuperThreadSidebar() {
  const input = document.getElementById("superthread-search-input");
  const list = document.getElementById("superthread-list");
  const emptyState = document.getElementById("superthread-search-empty");
  if (!input || !list) return;

  const query = input.value.trim().toLowerCase();
  let hasMatches = false;

  list.querySelectorAll(".superthread-row").forEach((row) => {
    const title = row
      .querySelector(".superthread-title")
      ?.textContent.toLowerCase() ?? "";
    const matches = title.includes(query);
    row.hidden = !matches;
    hasMatches ||= matches;
  });

  if (emptyState) {
    emptyState.hidden = !query || hasMatches;
  }
}

function configSuperThreadSearch() {
  const input = document.getElementById("superthread-search-input");
  if (!input) return;

  input.addEventListener("input", filterSuperThreadSidebar);
}

function syncSuperThreadMatch() {
  const input = document.getElementById("superthread-input");
  const statusEl = document.getElementById("superthread-match-status");
  if (!input || !statusEl) return;

  const query = input.value.trim().toLowerCase();
  statusEl.textContent = "";

  if (!query) {
    matchedSuperThreadId = null;
    statusEl.dataset.state = "empty";
    return;
  }

  const match = availableSuperThreads.find(
    (st) => st.title.trim().toLowerCase() === query,
  );

  if (match) {
    matchedSuperThreadId = match.id;
    input.value = match.title;
    statusEl.dataset.state = "matched";
  } else {
    matchedSuperThreadId = null;
    statusEl.dataset.state = "unmatched";
  }
}

function updateActiveSidebarState() {
  document
    .querySelectorAll(".superthread-item[data-superthread-id]")
    .forEach((el) => {
      const id = Number(el.dataset.superthreadId);
      el.classList.toggle("active", id === feedState.activeSuperThreadId);
    });

  const scopePill = document.getElementById("search-scope-pill");
  const activeSuperThread = availableSuperThreads.find(
    (st) => Number(st.id) === feedState.activeSuperThreadId,
  );
  if (scopePill) {
    scopePill.textContent = activeSuperThread?.title ?? "All";
    scopePill.title = activeSuperThread?.title ?? "All superthreads";
  }
}

function configNewButton() {
  const button = document.querySelector(".new-btn");
  const createView = document.getElementById("create-view");
  const postWrapper = document.querySelector("#feed-view");
  if (!button || !createView || !postWrapper) return;

  button.addEventListener("click", () => {
    createView.hidden = false;
    postWrapper.hidden = true;
  });
}

function configNewSuperThread() {
  const openBtn = document.getElementById("new-superthread-btn");
  const form = document.getElementById("new-superthread-form");
  const input = document.getElementById("new-superthread-input");
  const cancelBtn = document.getElementById("cancel-superthread-btn");
  const errorEl = document.getElementById("new-superthread-error");
  const submitBtn = form?.querySelector(".new-superthread-submit");

  if (!openBtn || !form || !input || !cancelBtn) return;

  function setError(message) {
    if (!errorEl) return;
    if (message) {
      errorEl.textContent = message;
      errorEl.hidden = false;
    } else {
      errorEl.textContent = "";
      errorEl.hidden = true;
    }
  }

  function closeForm() {
    form.hidden = true;
    form.reset();
    setError("");
  }

  openBtn.addEventListener("click", () => {
    const isOpening = form.hidden;
    if (isOpening) {
      setError("");
      form.hidden = false;
      input.focus();
    } else {
      closeForm();
    }
  });

  cancelBtn.addEventListener("click", closeForm);

  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeForm();
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const title = input.value.trim();
    if (!title) {
      setError("Title is required.");
      input.focus();
      return;
    }

    setError("");
    if (submitBtn) submitBtn.disabled = true;
    input.disabled = true;

    try {
      const res = await fetch("/api/superthreads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Could not create superthread.");
        return;
      }

      const data = await res.json();
      const createdId = Number(data.superThread?.id ?? data.superthread?.id);

      closeForm();
      await loadSuperThreads();
      if (Number.isInteger(createdId) && createdId > 0) {
        await selectSuperThread(createdId);
      } else {
        updateActiveSidebarState();
      }
    } catch {
      setError("Network error while creating superthread.");
    } finally {
      if (submitBtn) submitBtn.disabled = false;
      input.disabled = false;
    }
  });
}

function configCancelButton() {
  const button = document.querySelector("#cancel-create-btn");
  const createView = document.querySelector(".create-view");
  const postWrapper = document.querySelector("#feed-view");
  if (!button || !createView || !postWrapper) return;

  button.addEventListener("click", () => {
    createView.hidden = true;
    postWrapper.hidden = false;
  });
}

function configCreatePost() {
  const form = document.getElementById("create-view");
  const titleInput = document.querySelector("#post-title-input");
  const topicInput = document.querySelector("#post-topic-input");
  const bodyInput = document.querySelector("#post-body-input");
  const submitBtn = form?.querySelector(".post-submit-btn");

  if (!form || !titleInput || !topicInput || !bodyInput) return;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const title = titleInput.value;
    const topic = topicInput.value;
    const body = bodyInput.value;

    if (!matchedSuperThreadId) {
      alert("Please select an existing superthread from the list.");
      document.getElementById("superthread-input")?.focus();
      return;
    }
    if (!title) {
      titleInput.focus();
      return;
    }
    if (submitBtn) submitBtn.disabled = true;

    try {
      const response = await fetch("/api/subthreads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          superThreadId: matchedSuperThreadId,
          title,
          topic: topic || null,
          body: body || null,
        }),
      });
      if (!response.ok) {
        throw new Error(`Failed to create post (${response.status})`);
      }

      const targetSuperThreadId = matchedSuperThreadId;
      form.reset();
      matchedSuperThreadId = null;

      const statusEl = document.getElementById("superthread-match-status");
      if (statusEl) {
        statusEl.textContent = "";
        statusEl.dataset.state = "empty";
      }

      document.getElementById("create-view").hidden = true;
      document.getElementById("feed-view").hidden = false;

      setSelectedSuperThreadInUrl(targetSuperThreadId);
      resetFeedState(targetSuperThreadId);
      const container = document.getElementById("posts-container");
      if (container) container.scrollTop = 0;

      await loadSuperThreads();
      updateActiveSidebarState();
      await fetchSubthreads();
    } catch (err) {
      console.error(err);
      alert("Could not publish your post. Please try again.");
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

function configSuperThreadDelete() {
  const list = document.getElementById("superthread-list");
  if (!list) return;

  list.addEventListener("click", async (event) => {
    const btn = event.target.closest(".superthread-delete-btn");
    if (!btn || !list.contains(btn)) return;

    event.preventDefault();
    event.stopPropagation();

    const superthreadId = Number(btn.dataset.deleteSuperthreadId);
    if (!Number.isInteger(superthreadId) || superthreadId <= 0) return;
    if (
      currentUserIsAdmin &&
      !window.confirm(
        "Delete this superthread and all of its subthreads, comments, and replies?",
      )
    ) {
      return;
    }

    btn.disabled = true;
    try {
      const res = await fetch(
        currentUserIsAdmin
          ? `/api/admin/resources/superthreads/${encodeURIComponent(superthreadId)}`
          : `/api/superthreads/${encodeURIComponent(superthreadId)}`,
        {
          method: "DELETE",
          credentials: "same-origin",
        },
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        alert(data.error || "Could not delete superthread.");
        btn.disabled = false;
        return;
      }

      const postsContainer = document.getElementById("posts-container");
      if (feedState.activeSuperThreadId === superthreadId) {
        setSelectedSuperThreadInUrl(null);
        resetFeedState(null);
        if (postsContainer) {
          postsContainer.scrollTop = 0;
        }
      }

      await loadSuperThreads();
      updateActiveSidebarState();
      await fetchSubthreads();
    } catch {
      alert("Network error while deleting superthread.");
      btn.disabled = false;
    }
  });
}

function configPostDelete() {
  const container = document.getElementById("posts-container");
  if (!container) return;

  container.addEventListener("click", async (event) => {
    const btn = event.target.closest(".post-delete-btn");
    if (!btn || !container.contains(btn)) return;

    event.preventDefault();
    event.stopPropagation();

    const postId = Number(btn.dataset.deletePostId);
    if (!Number.isInteger(postId) || postId <= 0) return;
    if (
      currentUserIsAdmin &&
      !window.confirm(
        "Delete this subthread and all of its comments and replies?",
      )
    ) {
      return;
    }

    btn.disabled = true;
    try {
      const res = await fetch(
        currentUserIsAdmin
          ? `/api/admin/resources/subthreads/${encodeURIComponent(postId)}`
          : `/api/subthreads/${encodeURIComponent(postId)}`,
        {
          method: "DELETE",
          credentials: "same-origin",
        },
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        alert(data.error || "Could not delete subthread.");
        btn.disabled = false;
        return;
      }

      feedState.loadedPosts = feedState.loadedPosts.filter(
        (post) => Number(post.id) !== postId,
      );
      feedState.measuredHeights.delete(postId);
      renderVisibleWindow();
      await loadSuperThreads();
      updateActiveSidebarState();
      if (feedState.loadedPosts.length === 0 && !feedState.hasMore) {
        renderVisibleWindow();
      }
    } catch {
      alert("Network error while deleting subthread.");
      btn.disabled = false;
    }
  });
}

function renderSuperThreadSuggestions() {
  const datalist = document.getElementById("superthread-suggestions");
  if (!datalist) return;

  datalist.innerHTML = availableSuperThreads
    .map((st) => `<option value="${escapeHtml(st.title)}"></option>`)
    .join("");
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function configSuperThreadPicker() {
  const input = document.getElementById("superthread-input");
  if (!input) return;

  input.addEventListener("input", syncSuperThreadMatch);
  input.addEventListener("change", syncSuperThreadMatch);
}

const feedState = {
  activeSuperThreadId: null,
  query: "",
  requestId: 0,
  loadedPosts: [],
  nextPage: 1,
  hasMore: true,
  isFetching: false,
  estimatedRowHeight: 72,
  measuredHeights: new Map(),
  overscan: 4,
};

function resetFeedState(superThreadId, query = "") {
  feedState.requestId += 1;
  feedState.activeSuperThreadId = superThreadId;
  feedState.query = query;
  feedState.loadedPosts = [];
  feedState.measuredHeights.clear();
  feedState.nextPage = 1;
  feedState.hasMore = true;
  feedState.isFetching = false;
}

async function fetchSubthreads() {
  if (feedState.isFetching || !feedState.hasMore) {
    return;
  }
  feedState.isFetching = true;
  const requestId = feedState.requestId;

  try {
    const params = new URLSearchParams({
      superThreadId:
        feedState.activeSuperThreadId === null
          ? "all"
          : String(feedState.activeSuperThreadId),
      page: String(feedState.nextPage),
      limit: "50",
      q: feedState.query,
    });
    const res = await fetch(`/api/subthreads?${params}`);
    if (!res.ok) {
      throw new Error(`GET /api/subthreads failed (${res.status})`);
    }
    const data = await res.json();
    if (requestId !== feedState.requestId) return;
    currentUserIsAdmin = Boolean(data.isAdmin);

    const rows = Array.isArray(data)
      ? data
      : (data.subThreads ?? data.subthreads ?? data.posts ?? []);

    feedState.loadedPosts.push(...rows);
    feedState.hasMore = Boolean(data.hasMore);
    feedState.nextPage += 1;
    renderVisibleWindow();
  } catch (err) {
    if (requestId !== feedState.requestId) return;

    console.error(err);
    feedState.hasMore = false;
    const container = document.getElementById("posts-container");
    if (container && feedState.loadedPosts.length === 0) {
      container.innerHTML = `<p class="post-meta">Could not load subthreads.</p>`;
    }
  } finally {
    if (requestId === feedState.requestId) {
      feedState.isFetching = false;
    }
  }
}

function renderEmptyFeedState(container) {
  const activeSt = availableSuperThreads.find(
    (st) => Number(st.id) === Number(feedState.activeSuperThreadId),
  );

  const heading = activeSt
    ? `No subthreads in "${activeSt.title}" yet`
    : "No subthreads yet";

  const copy = activeSt
    ? "Start the first discussion in this superthread."
    : "Create a superthread or publish the first post.";

  container.innerHTML = `
    <div class="empty-feed-state">
      <h3>${escapeHtml(heading)}</h3>
      <p>${escapeHtml(copy)}</p>
      <button type="button" class="empty-feed-cta">New Post</button>
    </div>
  `;
}

function configEmptyFeedCta() {
  const container = document.getElementById("posts-container");
  if (!container) return;

  container.addEventListener("click", (event) => {
    const cta = event.target.closest(".empty-feed-cta");
    if (!cta) return;

    const createView = document.getElementById("create-view");
    const feedView = document.getElementById("feed-view");
    const input = document.getElementById("superthread-input");

    if (createView) createView.hidden = false;
    if (feedView) feedView.hidden = true;

    const activeSt = availableSuperThreads.find(
      (st) => Number(st.id) === Number(feedState.activeSuperThreadId),
    );
    if (activeSt && input) {
      input.value = activeSt.title;
      syncSuperThreadMatch();
      document.getElementById("post-title-input")?.focus();
    } else {
      input?.focus();
    }
  });
}

let ESTIMATED_ROW_HEIGHT = 94;
let OVERSCAN = 4;

function getRowHeight(post) {
  return feedState.measuredHeights.get(post.id) ?? ESTIMATED_ROW_HEIGHT;
}

function renderVisibleWindow() {
  const container = document.getElementById("posts-container");
  if (!container) return;

  if (feedState.loadedPosts.length === 0 && !feedState.hasMore) {
    renderEmptyFeedState(container);
    return;
  }

  const scrollTop = container.scrollTop;
  const viewportHeight = container.clientHeight;

  let y = 0;
  let startIndex = 0;
  while (
    startIndex < feedState.loadedPosts.length &&
    y + getRowHeight(feedState.loadedPosts[startIndex]) < scrollTop
  ) {
    y += getRowHeight(feedState.loadedPosts[startIndex]);
    startIndex++;
  }

  const bufferedStart = Math.max(0, startIndex - OVERSCAN);
  let topSpacer = 0;
  for (let i = 0; i < bufferedStart; i++) {
    topSpacer += getRowHeight(feedState.loadedPosts[i]);
  }

  let endIndex = startIndex;
  let visibleY = y;
  while (
    endIndex < feedState.loadedPosts.length &&
    visibleY < scrollTop + viewportHeight
  ) {
    visibleY += getRowHeight(feedState.loadedPosts[endIndex]);
    endIndex++;
  }
  const bufferedEnd = Math.min(
    feedState.loadedPosts.length,
    endIndex + OVERSCAN,
  );

  let bottomSpacer = 0;
  for (let i = bufferedEnd; i < feedState.loadedPosts.length; i++) {
    bottomSpacer += getRowHeight(feedState.loadedPosts[i]);
  }

  const slice = feedState.loadedPosts.slice(bufferedStart, bufferedEnd);
  container.innerHTML = `
    <div style="height:${topSpacer}px; flex-shrink:0;"></div>
${slice
  .map(
    (post) => `
<article class="posts" data-post-id="${escapeHtml(post.id)}">
            <div class="post-header">
              <h2>${escapeHtml(post.title)}</h2>
              <div class="post-header-actions">
                ${post.topic ? `<span class="post-topic">${escapeHtml(post.topic)}</span>` : ""}
                ${
                  (currentUserIsAdmin || post.canDelete || post.isOwner)
                    ? `<button
                         type="button"
                         class="post-delete-btn"
                         data-delete-post-id="${escapeHtml(post.id)}"
                       >Delete</button>`
                    : ""
                }
              </div>
            </div>
          </article>
        `,
  )
  .join("")}
    <div style="height:${bottomSpacer}px; flex-shrink:0;"></div>
  `;

  container.querySelectorAll(".posts").forEach((el) => {
    const id = Number(el.dataset.postId);
    feedState.measuredHeights.set(id, el.offsetHeight + 12);
  });

  if (feedState.hasMore && bufferedEnd >= feedState.loadedPosts.length - 3) {
    fetchSubthreads();
  }
}

let scrollScheduled = false;
document.getElementById("posts-container")?.addEventListener("scroll", () => {
  if (scrollScheduled) return;
  scrollScheduled = true;
  requestAnimationFrame(() => {
    renderVisibleWindow();
    scrollScheduled = false;
  });
});

async function selectSuperThread(superThreadId) {
  const exists = availableSuperThreads.some(
    (st) => Number(st.id) === superThreadId,
  );
  if (!exists) {
    resetFeedState(null);
    setSelectedSuperThreadInUrl(null);
    updateActiveSidebarState();
    await fetchSubthreads();
    return;
  }

  setSelectedSuperThreadInUrl(superThreadId);
  resetFeedState(superThreadId);

  const container = document.getElementById("posts-container");
  if (container) container.scrollTop = 0;

  updateActiveSidebarState();
  await fetchSubthreads();
}

function configSearch() {
  const form = document.getElementById("search-form");
  const input = document.getElementById("search-input");
  if (!form || !input) return;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    resetFeedState(feedState.activeSuperThreadId, input.value.trim());

    const container = document.getElementById("posts-container");
    if (container) container.scrollTop = 0;

    await fetchSubthreads();
  });
}

async function initForum() {
  configSearch();
  configSuperThreadSearch();
  configSuperThreadPicker();
  configNewSuperThread();
  configSuperThreadList();
  configCancelButton();
  configNewButton();
  configCreatePost();
  configPostExpand();
  configSuperThreadDelete();
  configPostDelete();
  configEmptyFeedCta();

  await loadSuperThreads();

  const params = new URLSearchParams(window.location.search);
  const initialSuperThreadId = Number(params.get("superthread"));

  if (Number.isInteger(initialSuperThreadId) && initialSuperThreadId > 0) {
    await selectSuperThread(initialSuperThreadId);
  } else {
    await fetchSubthreads();
  }
}

initForum();
