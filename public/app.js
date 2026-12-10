let activeSuperThreadId = null;
let currentPage = 1;
let availableSuperThreads = [];
let matchedSuperThreadId = null;
// Frontend JavaScript running in the user's browser
async function loadPosts(page) {
  // 1. Sends the GET request to server.js and PAUSES until server calls res.json(...)
  const params = new URLSearchParams({ page });

  if (activeSuperThreadId !== null) {
    params.set("superThread", activeSuperThreadId);
  }

  const response = await fetch(`/api/subthreads?${params.toString()}`);

  // 2. Reads the JSON text that server.js put into res.json(...) and turns it back into a JS object
  const data = await response.json();

  // 3. Updates the webpage's HTML (DOM) using the data from the server
  const container = document.getElementById("posts-container");
  container.innerHTML = data.subThreads
    .map(
      (post) => `
      <article class="posts" data-post-id="${escapeHtml(post.id)}" aria-expanded="false">
        <div class="post-header">
          <h2>${escapeHtml(post.title)}</h2>
          ${post.topic ? `<span class="post-topic">${escapeHtml(post.topic)}</span>` : ""}
        </div>
        <div class="post-details" hidden>
          <p class="post-body">${escapeHtml(post.body || "No body text.")}</p>
          ${post.author ? `<span class="post-meta">Posted by ${escapeHtml(post.author)}</span>` : ""}
        </div>
      </article>
    `,
    )
    .join("");
}

function configPostExpand() {
  const container = document.getElementById("posts-container");
  if (!container) return;

  container.addEventListener("click", (event) => {
    const postEl = event.target.closest(".posts");
    if (!postEl || !container.contains(postEl)) return;

    const postId = Number(postEl.dataset.postId);
    const post = feedState.loadedPosts.find((p) => Number(p.id) === postId);
    if (!post) return;
    post.expanded = !post.expanded;
    renderVisibleWindow();
  });
}

function configPagination() {
  document.querySelector(".pagination").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-page]");
    if (button) {
      loadPosts(Number(button.dataset.page));
    }
  });
}

function configSuperThreadList() {
  document
    .querySelector(".superthread-list")
    .addEventListener("click", (event) => {
      const item = event.target.closest(
        ".superthread-item[data-superthread-id]",
      );
      if (!item) return;

      const clickedId = Number(item.dataset.superthreadId);
      activeSuperThreadId =
        activeSuperThreadId === clickedId ? null : clickedId;

      resetFeedState(activeSuperThreadId);
      const container = document.getElementById("posts-container");
      if (container) container.scrollTop = 0;

      updateActiveSidebarState();
      if (activeSuperThreadId !== null) {
        fetchSubthreads();
      } else if (container) {
        container.innerHTML = "";
      }
    });
}

async function loadSuperThreads() {
  const response = await fetch("/api/superthreads");
  const data = await response.json();
  availableSuperThreads = data.superthreads ?? [];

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
        <li>
          <button class="superthread-item" data-superthread-id="${escapeHtml(superThread.id)}">
            <span class="superthread-title">${escapeHtml(superThread.title)}</span>
            <span class="superthread-meta">${escapeHtml(superThread.numSubThreads)} subthreads</span>
          </button>
        </li>
      `,
    )
    .join("");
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
    .querySelectorAll(".superthread-item[data-superthread-id")
    .forEach((el) => {
      const id = Number(el.dataset.superthreadId);
      el.classList.toggle("active", id === activeSuperThreadId);
    });
}

function configNewButton() {
  const button = document.querySelector(".new-btn");
  const createView = document.getElementById("create-view");
  const postWrapper = document.querySelector("#feed-view");
  button.addEventListener("click", () => {
    createView.hidden = false;
    postWrapper.hidden = true;
  });
}

function configCancelButton() {
  const button = document.querySelector("#cancel-create-btn");
  const createView = document.querySelector(".create-view");
  const postWrapper = document.querySelector("#feed-view");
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

      form.reset();
      matchedSuperThreadId = null;
      const statusEl = document.getElementById("superthread-match-status");
      if (statusEl) {
        statusEl.textContent = "";
        statusEl.dataset.state = "empty";
      }
      document.getElementById("create-view").hidden = true;
      document.getElementById("feed-view").hidden = false;
      await Promise.all([loadSuperThreads(), fetchSubthreads()]);
    } catch (err) {
      console.error(err);
      alert("Could not publish your post. Please try again.");
    } finally {
      if (submitBtn) submitBtn.disabled = false;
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
  loadedPosts: [],
  nextPage: 1,
  hasMore: true,
  isFetching: false,
  estimatedRowHeight: 72,
  measuredHeights: new Map(),
  overscan: 4,
};

function resetFeedState(superThreadId) {
  feedState.activeSuperThreadId = superThreadId;
  feedState.loadedPosts = [];
  feedState.measuredHeights.clear();
  feedState.nextPage = 1;
  feedState.hasMore = true;
  feedState.isFetching = false;
}

async function fetchSubthreads() {
  if (
    feedState.isFetching ||
    !feedState.hasMore ||
    feedState.activeSuperThreadId === null
  ) {
    return;
  }
  feedState.isFetching = true;

  try {
    const params = new URLSearchParams({
      superThread: feedState.activeSuperThreadId,
      page: feedState.nextPage,
      limit: 50,
    });
    const res = await fetch(`/api/subthreads?${params}`);
    const data = await res.json();

    feedState.loadedPosts.push(...data.subThreads);
    feedState.hasMore = data.hasMore;
    feedState.nextPage += 1;
    renderVisibleWindow();
  } finally {
    feedState.isFetching = false;
  }
}

let ESTIMATED_ROW_HEIGHT = 94;
let OVERSCAN = 4;

function getRowHeight(post) {
  return feedState.measuredHeights.get(post.id) ?? ESTIMATED_ROW_HEIGHT;
}

function renderVisibleWindow() {
  const container = document.getElementById("posts-container");
  if (!container) return;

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
              ${post.topic ? `<span class="post-topic">${escapeHtml(post.topic)}</span>` : ""}
            </div>
            <div class="post-details" ${post.expanded ? "" : "hidden"}>
              <p class="post-body">${escapeHtml(post.body || "No body text.")}</p>
              ${post.author ? `<span class="post-meta">Posted by ${escapeHtml(post.author)}</span>` : ""}
              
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
document.getElementById("posts-container").addEventListener("scroll", () => {
  if (scrollScheduled) return;
  scrollScheduled = true;
  requestAnimationFrame(() => {
    renderVisibleWindow();
    scrollScheduled = false;
  });
});


configSuperThreadPicker();
//configPagination();
configSuperThreadList();
configCancelButton();
configNewButton();
loadSuperThreads();
configCreatePost();
configPostExpand();
renderAuthUI();
