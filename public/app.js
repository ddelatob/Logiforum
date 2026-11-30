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

    const isExpanded = postEl.classList.toggle("expanded");
    postEl.setAttribute("aria-expanded", String(isExpanded));

    const details = postEl.querySelector(".post-details");
    if (details) {
      details.hidden = !isExpanded;
    }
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

      updateActiveSidebarState();
      loadPosts(currentPage);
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
      await Promise.all([loadSuperThreads(), loadPosts(1)]);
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

configSuperThreadPicker();
configPagination();
configSuperThreadList();
configCancelButton();
configNewButton();
loadSuperThreads();
configCreatePost();
configPostExpand();
