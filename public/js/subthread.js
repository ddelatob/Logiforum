const params = new URLSearchParams(window.location.search);
const subthreadId = Number(params.get("id"));

const statusBanner = document.getElementById("status-banner");
const titleEl = document.getElementById("subthread-title");
const topicEl = document.getElementById("subthread-topic");
const authorEl = document.getElementById("subthread-author");
const dateEl = document.getElementById("subthread-date");
const bodyEl = document.getElementById("subthread-body");
const commentCountEl = document.getElementById("comment-count");
const commentsListEl = document.getElementById("comments-list");

const commentForm = document.getElementById("comment-form");
const commentInput = document.getElementById("comment-input");
const commentSubmitBtn = document.getElementById("comment-submit-btn");
const composerStatus = document.getElementById("composer-status");

let postAuthor = null;
let isSubthreadOwner = false;

function showError(message) {
  statusBanner.textContent = message;
  statusBanner.hidden = false;
}

function formatRelativeTime(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";

  const diffSeconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSeconds < 60) return "just now";
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;

  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function renderSubthread(subthread) {
  document.title = `${subthread.title} — logiforum`;
  titleEl.textContent = subthread.title;

  if (subthread.topic) {
    topicEl.textContent = subthread.topic;
    topicEl.hidden = false;
  } else {
    topicEl.hidden = true;
  }

  postAuthor = subthread.author || "Anonymous";
  isSubthreadOwner = Boolean(subthread.isOwner);
  authorEl.textContent = `Posted by ${postAuthor}`;
  dateEl.textContent = formatRelativeTime(subthread.created_at);
  bodyEl.textContent = subthread.body || "";
}

function createCommentNode(comment, { isOwner = false, subthreadId } = {}) {
  const article = document.createElement("article");
  article.className = "comment-node";
  if (comment.id != null) {
    article.dataset.commentId = comment.id;
  }

  const header = document.createElement("div");
  header.className = "comment-header";

  const authorName = comment.author || "Anonymous";

  const avatar = document.createElement("span");
  avatar.className = "comment-avatar";
  avatar.textContent = authorName.charAt(0);

  const authorSpan = document.createElement("span");
  authorSpan.className = "comment-author";
  authorSpan.textContent = authorName;

  header.append(avatar, authorSpan);

  if (
    postAuthor &&
    authorName.toLowerCase() === postAuthor.toLowerCase() &&
    authorName !== "Anonymous"
  ) {
    const opBadge = document.createElement("span");
    opBadge.className = "op-badge";
    opBadge.textContent = "OP";
    header.append(opBadge);
  }

  const timeText = formatRelativeTime(comment.createdAt ?? comment.created_at);
  if (timeText) {
    const dot = document.createElement("span");
    dot.className = "meta-dot";
    dot.textContent = "•";

    const timeEl = document.createElement("time");
    timeEl.className = "comment-time";
    timeEl.textContent = timeText;

    header.append(dot, timeEl);
  }

  if (isOwner && subthreadId && comment.id != null) {
    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "comment-delete-btn";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", async () => {
      deleteBtn.disabled = true;
      try {
        const res = await fetch(
          `/api/subthreads/${subthreadId}/comments/${comment.id}`,
          { method: "DELETE" },
        );
        if (res.ok) {
          article.remove();
        } else {
          deleteBtn.disabled = false;
        }
      } catch {
        deleteBtn.disabled = false;
      }
    });
    header.append(deleteBtn);
  }

  const bodyP = document.createElement("p");
  bodyP.className = "comment-body";
  bodyP.textContent = comment.body ?? comment.content ?? "";

  article.append(header, bodyP);
  return article;
}

function renderComments(comments) {
  commentsListEl.replaceChildren();
  const count = comments.length;
  commentCountEl.textContent = `${count} ${count === 1 ? "Comment" : "Comments"}`;

  if (count === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-comments";
    empty.textContent =
      "No comments yet. Be the first to start the discussion.";
    commentsListEl.append(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const comment of comments) {
    fragment.append(
      createCommentNode(comment, {
        isOwner: isSubthreadOwner,
        subthreadId,
      }),
    );
  }
  commentsListEl.append(fragment);
}

async function loadSubthreadPage() {
  if (!Number.isInteger(subthreadId) || subthreadId <= 0) {
    titleEl.textContent = "Invalid subthread";
    showError("No valid subthread ID was provided in the URL.");
    return;
  }

  try {
    const [subthreadRes, commentsRes] = await Promise.all([
      fetch(`/api/subthreads/${subthreadId}`),
      fetch(`/api/subthreads/${subthreadId}/comments`),
    ]);

    if (!subthreadRes.ok) {
      titleEl.textContent = "Subthread not found";
      showError(`Could not load subthread (${subthreadRes.status}).`);
      return;
    }

    const subthreadData = await subthreadRes.json();
    const subthread = subthreadData.subThread ?? subthreadData;
    renderSubthread(subthread);

    if (commentsRes.ok) {
      const commentsData = await commentsRes.json();
      const comments = Array.isArray(commentsData)
        ? commentsData
        : (commentsData.comments ?? []);
      renderComments(comments);
    } else {
      renderComments([]);
    }
  } catch (err) {
    console.error(err);
    titleEl.textContent = "Error loading subthread";
    showError("Network error while loading this subthread.");
  }
}

commentForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const body = commentInput.value.trim();
  if (!body) return;

  commentSubmitBtn.disabled = true;
  composerStatus.classList.remove("error");
  composerStatus.textContent = "Posting comment...";

  try {
    const res = await fetch(`/api/subthreads/${subthreadId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body }),
    });

    if (!res.ok) {
      throw new Error(`Failed to post comment (${res.status})`);
    }

    commentInput.value = "";
    composerStatus.textContent = "";

    // Refresh comments list
    const commentsRes = await fetch(`/api/subthreads/${subthreadId}/comments`);
    if (commentsRes.ok) {
      const commentsData = await commentsRes.json();
      const comments = Array.isArray(commentsData)
        ? commentsData
        : (commentsData.comments ?? []);
      renderComments(comments);
    }
  } catch (err) {
    console.error(err);
    composerStatus.classList.add("error");
    composerStatus.textContent =
      "Could not post comment. Make sure you are signed in or the endpoint is active.";
  } finally {
    commentSubmitBtn.disabled = false;
  }
});

loadSubthreadPage();
