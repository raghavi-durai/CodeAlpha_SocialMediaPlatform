(() => {
  const AVATAR_SWATCHES = [
    '#2563eb',
    '#0f766e',
    '#db2777',
    '#7c3aed',
    '#ea580c',
    '#0284c7',
    '#16a34a',
    '#4f46e5',
  ];

  const state = {
    currentUser: null,
    view: 'home', // 'home' | 'explore' | 'profile'
    feedTab: 'for-you', // 'for-you' | 'following'
    exploreTab: 'people', // 'people' | 'posts'
    exploreQuery: '',
    profileUsername: null,
    posts: [],
    openComments: new Map(), // postId -> comment[]
    authMode: 'login',
    selectedAvatarColor: '#2563eb',
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeHref(url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.toString();
      }
      return '';
    } catch {
      return '';
    }
  }

  function initials(name) {
    const parts = String(name || '?').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function formatRelativeTime(sqliteUtc) {
    if (!sqliteUtc) return '';
    const date = new Date(sqliteUtc.replace(' ', 'T') + 'Z');
    const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    if (diffSec < 60) return 'just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
    if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d`;
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function formatJoinDate(sqliteUtc) {
    if (!sqliteUtc) return '';
    const date = new Date(sqliteUtc.replace(' ', 'T') + 'Z');
    return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  }

  function showToast(message, isError = false) {
    const container = $('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast${isError ? ' error' : ''}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'Something went wrong.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function requireAuthOrPrompt() {
    if (state.currentUser) return true;
    openAuthModal('login');
    return false;
  }

  // --- Navigation ---
  function updateActiveNav() {
    document.querySelectorAll('[data-nav]').forEach((el) => {
      el.classList.toggle('active', el.dataset.nav === state.view);
    });
  }

  async function navigate(view, options = {}) {
    if (view === 'profile') {
      const target = options.username || state.currentUser?.username;
      if (!target) {
        openAuthModal('login');
        return;
      }
      state.profileUsername = target;
    }
    if (typeof options.query === 'string') {
      state.exploreQuery = options.query;
    }
    if (options.exploreTab) {
      state.exploreTab = options.exploreTab;
    }
    state.view = view;
    updateActiveNav();
    window.scrollTo({ top: 0, behavior: 'instant' });
    await renderCurrentView();
  }

  // --- Sidebar ---
  function renderSidebarUser() {
    const card = $('sidebarUserCard');
    if (state.currentUser) {
      const u = state.currentUser;
      card.innerHTML = `
        <div class="sidebar-user-row">
          <div class="avatar avatar-sm" style="background:${escapeHtml(u.avatarColor)}">${escapeHtml(initials(u.displayName))}</div>
          <div class="sidebar-user-meta">
            <div class="sidebar-user-name">${escapeHtml(u.displayName)}</div>
            <div class="sidebar-user-handle">@${escapeHtml(u.username)}</div>
          </div>
        </div>
        <div class="sidebar-user-actions">
          <button class="btn btn-secondary btn-sm btn-block" id="sidebarProfileBtn" type="button">Profile</button>
          <button class="btn btn-secondary btn-sm" id="logoutBtn" type="button">Log out</button>
        </div>
      `;
      $('sidebarProfileBtn').addEventListener('click', () => navigate('profile', { username: u.username }));
      $('logoutBtn').addEventListener('click', handleLogout);
    } else {
      card.innerHTML = `
        <div class="small muted" style="margin-bottom:10px;">Sign in to share posts, like, comment, and follow creators.</div>
        <div class="sidebar-user-actions">
          <button class="btn btn-primary btn-sm btn-block" id="sidebarSignInBtn" type="button">Sign in</button>
          <button class="btn btn-secondary btn-sm btn-block" id="sidebarSignUpBtn" type="button">Join</button>
        </div>
      `;
      $('sidebarSignInBtn').addEventListener('click', () => openAuthModal('login'));
      $('sidebarSignUpBtn').addEventListener('click', () => openAuthModal('register'));
    }
  }

  async function loadSuggestions() {
    const list = $('suggestionsList');
    try {
      const data = await api('/api/users?suggest=true');
      const users = (data.users || []).slice(0, 4);
      if (!users.length) {
        list.innerHTML = '<div class="muted small">You are following everyone!</div>';
        return;
      }
      list.innerHTML = users.map((u) => renderUserRowHtml(u, true)).join('');
      bindFollowButtons(list);
      bindProfileLinks(list);
    } catch {
      list.innerHTML = '<div class="muted small">Could not load suggestions.</div>';
    }
  }

  async function loadStats() {
    try {
      const s = await api('/api/stats');
      $('communityStats').innerHTML = `
        <div><strong>${s.users}</strong><span>Users</span></div>
        <div><strong>${s.posts}</strong><span>Posts</span></div>
        <div><strong>${s.comments}</strong><span>Comments</span></div>
        <div><strong>${s.likes}</strong><span>Likes</span></div>
      `;
    } catch {
      // ignore transient stats error
    }
  }

  function renderUserRowHtml(u, compact = false) {
    const isMe = state.currentUser && state.currentUser.id === u.id;
    const followBtn = isMe
      ? ''
      : `<button class="btn btn-sm ${u.isFollowing ? 'btn-following' : 'btn-primary'}" data-follow-id="${u.id}" data-following="${u.isFollowing ? '1' : '0'}" type="button">${u.isFollowing ? 'Following' : 'Follow'}</button>`;
    return `
      <div class="user-row">
        <button class="avatar avatar-sm" style="background:${escapeHtml(u.avatarColor)};border:0;cursor:pointer;" data-profile="${escapeHtml(u.username)}" type="button">${escapeHtml(initials(u.displayName))}</button>
        <div class="user-row-info">
          <button class="user-row-name" data-profile="${escapeHtml(u.username)}" type="button">${escapeHtml(u.displayName)}</button>
          <div class="user-row-sub">@${escapeHtml(u.username)}${compact ? '' : ` · ${u.followersCount} followers`}</div>
        </div>
        ${followBtn}
      </div>
    `;
  }

  function bindProfileLinks(root) {
    root.querySelectorAll('[data-profile]').forEach((el) => {
      el.addEventListener('click', () => navigate('profile', { username: el.dataset.profile }));
    });
  }

  function bindFollowButtons(root, onToggled) {
    root.querySelectorAll('[data-follow-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!requireAuthOrPrompt()) return;
        const userId = btn.dataset.followId;
        btn.disabled = true;
        try {
          const res = await api(`/api/users/${userId}/follow`, { method: 'POST' });
          btn.dataset.following = res.isFollowing ? '1' : '0';
          btn.textContent = res.isFollowing ? 'Following' : 'Follow';
          btn.classList.toggle('btn-following', res.isFollowing);
          btn.classList.toggle('btn-primary', !res.isFollowing);
          // Sync all matching follow buttons on screen
          document.querySelectorAll(`[data-follow-id="${userId}"]`).forEach((other) => {
            other.dataset.following = res.isFollowing ? '1' : '0';
            other.textContent = res.isFollowing ? 'Following' : 'Follow';
            other.classList.toggle('btn-following', res.isFollowing);
            other.classList.toggle('btn-primary', !res.isFollowing);
          });
          if (onToggled) onToggled(res);
          await loadSuggestions();
        } catch (err) {
          showToast(err.message, true);
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  // --- Views ---
  async function renderCurrentView() {
    if (state.view === 'home') return renderHomeView();
    if (state.view === 'explore') return renderExploreView();
    if (state.view === 'profile') return renderProfileView();
  }

  function renderPostCardHtml(post) {
    const isMine = state.currentUser && state.currentUser.id === post.userId;
    const safeImg = post.imageUrl ? safeHref(post.imageUrl) : '';
    const commentsOpen = state.openComments.has(post.id);
    const commentsList = state.openComments.get(post.id) || [];

    return `
      <article class="card post-card" data-post-id="${post.id}">
        <div class="post-header">
          <div class="post-author">
            <button class="avatar" style="background:${escapeHtml(post.author.avatarColor)};border:0;cursor:pointer;" data-profile="${escapeHtml(post.author.username)}" type="button">${escapeHtml(initials(post.author.displayName))}</button>
            <button class="post-author-link" data-profile="${escapeHtml(post.author.username)}" type="button">
              <span class="post-author-name">${escapeHtml(post.author.displayName)}</span>
              <span class="post-author-meta">@${escapeHtml(post.author.username)} · ${escapeHtml(formatRelativeTime(post.createdAt))}</span>
            </button>
          </div>
        </div>
        <p class="post-content">${escapeHtml(post.content)}</p>
        ${safeImg ? `<div class="post-media"><img src="${escapeHtml(safeImg)}" alt="Post attachment" loading="lazy" /></div>` : ''}
        <div class="post-actions">
          <button class="action-btn like-btn ${post.likedByMe ? 'liked' : ''}" data-like-id="${post.id}" type="button" aria-label="Like post">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="${post.likedByMe ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21.2l7.8-7.8 1-1a5.5 5.5 0 0 0 0-7.8z"/></svg>
            <span class="like-count">${post.likesCount}</span>
          </button>
          <button class="action-btn comment-btn" data-comment-toggle="${post.id}" type="button" aria-label="Comments">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
            <span class="comment-count">${post.commentsCount}</span>
          </button>
          ${isMine ? `<button class="action-btn delete-btn" data-delete-post="${post.id}" type="button">Delete</button>` : ''}
        </div>
        ${commentsOpen ? renderCommentsSectionHtml(post.id, commentsList) : ''}
      </article>
    `;
  }

  function renderCommentsSectionHtml(postId, comments) {
    const itemsHtml = comments.length
      ? comments
          .map((c) => {
            const isMine = state.currentUser && state.currentUser.id === c.userId;
            return `
              <div class="comment-item" data-comment-id="${c.id}">
                <button class="avatar avatar-sm" style="background:${escapeHtml(c.author.avatarColor)};border:0;cursor:pointer;" data-profile="${escapeHtml(c.author.username)}" type="button">${escapeHtml(initials(c.author.displayName))}</button>
                <div class="comment-body">
                  <div class="comment-head">
                    <button class="comment-author" data-profile="${escapeHtml(c.author.username)}" type="button">${escapeHtml(c.author.displayName)}</button>
                    <span class="comment-time">@${escapeHtml(c.author.username)} · ${escapeHtml(formatRelativeTime(c.createdAt))}</span>
                    ${isMine ? `<button class="comment-delete" data-delete-comment="${c.id}" data-post-id="${postId}" type="button">Delete</button>` : ''}
                  </div>
                  <p class="comment-text">${escapeHtml(c.content)}</p>
                </div>
              </div>
            `;
          })
          .join('')
      : `<div class="muted small" style="padding:4px 2px;">No comments yet. Start the conversation!</div>`;

    return `
      <div class="comments-section" data-comments-for="${postId}">
        ${itemsHtml}
        <form class="comment-form" data-comment-form="${postId}">
          <input class="comment-input" type="text" maxlength="300" placeholder="${state.currentUser ? 'Write a comment...' : 'Sign in to comment...'}" required />
          <button class="btn btn-primary btn-sm" type="submit">Reply</button>
        </form>
      </div>
    `;
  }

  function bindPostInteractions(root) {
    bindProfileLinks(root);

    root.querySelectorAll('[data-like-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!requireAuthOrPrompt()) return;
        const postId = Number(btn.dataset.likeId);
        try {
          const res = await api(`/api/posts/${postId}/like`, { method: 'POST' });
          const post = state.posts.find((p) => p.id === postId);
          if (post) {
            post.likedByMe = res.likedByMe;
            post.likesCount = res.likesCount;
          }
          btn.classList.toggle('liked', res.likedByMe);
          btn.querySelector('svg').setAttribute('fill', res.likedByMe ? 'currentColor' : 'none');
          btn.querySelector('.like-count').textContent = res.likesCount;
          loadStats();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    root.querySelectorAll('[data-comment-toggle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const postId = Number(btn.dataset.commentToggle);
        const card = root.querySelector(`[data-post-id="${postId}"]`);
        if (!card) return;
        if (state.openComments.has(postId)) {
          state.openComments.delete(postId);
          const existing = card.querySelector('.comments-section');
          if (existing) existing.remove();
          return;
        }
        try {
          const data = await api(`/api/posts/${postId}/comments`);
          state.openComments.set(postId, data.comments || []);
          const wrapper = document.createElement('div');
          wrapper.innerHTML = renderCommentsSectionHtml(postId, data.comments || []);
          const section = wrapper.firstElementChild;
          card.appendChild(section);
          bindCommentSection(section, postId);
          const input = section.querySelector('.comment-input');
          if (input && state.currentUser) input.focus();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    root.querySelectorAll('[data-delete-post]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const postId = Number(btn.dataset.deletePost);
        try {
          await api(`/api/posts/${postId}`, { method: 'DELETE' });
          state.posts = state.posts.filter((p) => p.id !== postId);
          state.openComments.delete(postId);
          const card = root.querySelector(`[data-post-id="${postId}"]`);
          if (card) card.remove();
          showToast('Post deleted.');
          loadStats();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    root.querySelectorAll('.comments-section').forEach((section) => {
      bindCommentSection(section, Number(section.dataset.commentsFor));
    });
  }

  function bindCommentSection(section, postId) {
    bindProfileLinks(section);

    const form = section.querySelector('[data-comment-form]');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!requireAuthOrPrompt()) return;
        const input = form.querySelector('.comment-input');
        const content = input.value.trim();
        if (!content) return;
        try {
          const res = await api(`/api/posts/${postId}/comments`, {
            method: 'POST',
            body: JSON.stringify({ content }),
          });
          const list = state.openComments.get(postId) || [];
          list.push(res.comment);
          state.openComments.set(postId, list);
          const post = state.posts.find((p) => p.id === postId);
          if (post) post.commentsCount = res.commentsCount;
          const card = section.closest('.post-card');
          if (card) {
            card.querySelector('.comment-count').textContent = res.commentsCount;
            const wrapper = document.createElement('div');
            wrapper.innerHTML = renderCommentsSectionHtml(postId, list);
            const nextSection = wrapper.firstElementChild;
            section.replaceWith(nextSection);
            bindCommentSection(nextSection, postId);
          }
          loadStats();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    }

    section.querySelectorAll('[data-delete-comment]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const commentId = Number(btn.dataset.deleteComment);
        try {
          const res = await api(`/api/comments/${commentId}`, { method: 'DELETE' });
          const list = (state.openComments.get(postId) || []).filter((c) => c.id !== commentId);
          state.openComments.set(postId, list);
          const card = section.closest('.post-card');
          if (card) {
            card.querySelector('.comment-count').textContent = res.commentsCount;
            const wrapper = document.createElement('div');
            wrapper.innerHTML = renderCommentsSectionHtml(postId, list);
            const nextSection = wrapper.firstElementChild;
            section.replaceWith(nextSection);
            bindCommentSection(nextSection, postId);
          }
          showToast('Comment deleted.');
          loadStats();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  // --- Home View ---
  async function renderHomeView() {
    const main = $('mainColumn');
    const composerHtml = state.currentUser
      ? `
        <section class="card composer-card">
          <div class="composer-row">
            <div class="avatar" style="background:${escapeHtml(state.currentUser.avatarColor)}">${escapeHtml(initials(state.currentUser.displayName))}</div>
            <form class="composer-body" id="inlineComposeForm">
              <textarea class="composer-textarea" id="inlineComposeText" maxlength="500" placeholder="Share an update with your orbit..."></textarea>
              <input type="url" class="input-compact hidden" id="inlineComposeImage" placeholder="Paste an image URL (https://...)" />
              <div class="composer-footer">
                <div class="composer-tools">
                  <button class="composer-tool-btn" id="toggleInlineImage" type="button">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
                    <span>Image URL</span>
                  </button>
                </div>
                <div class="composer-right">
                  <span class="char-count" id="inlineCharCount">0 / 500</span>
                  <button class="btn btn-primary btn-sm" id="inlineSubmitBtn" type="submit" disabled>Post</button>
                </div>
              </div>
            </form>
          </div>
        </section>
      `
      : `
        <section class="card guest-banner">
          <div>
            <h2>Join the conversation on Orbit</h2>
            <p>Create an account or sign in as <strong>@maya</strong> to post, like, comment, and follow people.</p>
          </div>
          <div style="display:flex;gap:8px;flex-shrink:0;">
            <button class="btn btn-secondary btn-sm" id="bannerSignIn" type="button">Sign in</button>
            <button class="btn btn-primary btn-sm" id="bannerSignUp" type="button">Create account</button>
          </div>
        </section>
      `;

    main.innerHTML = `
      <section class="card" style="overflow:hidden;">
        <div class="page-header">
          <h1 class="page-title">Home</h1>
        </div>
        <div class="feed-tabs">
          <button class="tab-btn ${state.feedTab === 'for-you' ? 'active' : ''}" data-feed-tab="for-you" type="button">For You</button>
          <button class="tab-btn ${state.feedTab === 'following' ? 'active' : ''}" data-feed-tab="following" type="button">Following</button>
        </div>
      </section>
      ${composerHtml}
      <div class="posts-stack" id="feedPosts">
        <div class="card empty-state"><p>Loading posts...</p></div>
      </div>
    `;

    main.querySelectorAll('[data-feed-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.feedTab = btn.dataset.feedTab;
        if (state.feedTab === 'following' && !state.currentUser) {
          openAuthModal('login');
          return;
        }
        renderHomeView();
      });
    });

    if (state.currentUser) {
      const textarea = $('inlineComposeText');
      const imageInput = $('inlineComposeImage');
      const counter = $('inlineCharCount');
      const submitBtn = $('inlineSubmitBtn');

      $('toggleInlineImage').addEventListener('click', () => {
        imageInput.classList.toggle('hidden');
        if (!imageInput.classList.contains('hidden')) imageInput.focus();
      });

      textarea.addEventListener('input', () => {
        const len = textarea.value.length;
        counter.textContent = `${len} / 500`;
        counter.classList.toggle('warn', len > 420 && len < 480);
        counter.classList.toggle('danger', len >= 480);
        submitBtn.disabled = textarea.value.trim().length === 0;
      });

      $('inlineComposeForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const content = textarea.value.trim();
        const imageUrl = imageInput.value.trim();
        if (!content) return;
        submitBtn.disabled = true;
        try {
          const res = await api('/api/posts', {
            method: 'POST',
            body: JSON.stringify({ content, imageUrl }),
          });
          textarea.value = '';
          imageInput.value = '';
          imageInput.classList.add('hidden');
          counter.textContent = '0 / 500';
          state.posts.unshift(res.post);
          renderFeedPosts();
          loadStats();
          showToast('Post published!');
        } catch (err) {
          showToast(err.message, true);
          submitBtn.disabled = false;
        }
      });
    } else {
      $('bannerSignIn').addEventListener('click', () => openAuthModal('login'));
      $('bannerSignUp').addEventListener('click', () => openAuthModal('register'));
    }

    try {
      const data = await api(`/api/posts?feed=${encodeURIComponent(state.feedTab)}`);
      state.posts = data.posts || [];
      renderFeedPosts();
    } catch (err) {
      $('feedPosts').innerHTML = `<div class="card empty-state"><h3>Could not load feed</h3><p>${escapeHtml(err.message)}</p></div>`;
    }
  }

  function renderFeedPosts() {
    const container = $('feedPosts');
    if (!container) return;
    if (!state.posts.length) {
      const msg =
        state.feedTab === 'following'
          ? '<h3>Your Following feed is quiet</h3><p>Follow a few creators from Explore to see their posts here.</p>'
          : '<h3>No posts yet</h3><p>Be the first to share something!</p>';
      container.innerHTML = `<div class="card empty-state">${msg}</div>`;
      return;
    }
    container.innerHTML = state.posts.map(renderPostCardHtml).join('');
    bindPostInteractions(container);
  }

  // --- Explore View ---
  async function renderExploreView() {
    const main = $('mainColumn');
    main.innerHTML = `
      <section class="card" style="overflow:hidden;">
        <div class="page-header">
          <h1 class="page-title">Explore</h1>
        </div>
        <div class="explore-search">
          <form class="search-box" id="exploreSearchForm">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input type="search" id="exploreSearchInput" value="${escapeHtml(state.exploreQuery)}" placeholder="Search people or posts..." autocomplete="off" />
          </form>
        </div>
        <div class="feed-tabs">
          <button class="tab-btn ${state.exploreTab === 'people' ? 'active' : ''}" data-explore-tab="people" type="button">People</button>
          <button class="tab-btn ${state.exploreTab === 'posts' ? 'active' : ''}" data-explore-tab="posts" type="button">Posts</button>
        </div>
      </section>
      <div id="exploreResults" class="posts-stack">
        <div class="card empty-state"><p>Loading...</p></div>
      </div>
    `;

    main.querySelectorAll('[data-explore-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.exploreTab = btn.dataset.exploreTab;
        renderExploreView();
      });
    });

    $('exploreSearchForm').addEventListener('submit', (e) => {
      e.preventDefault();
      state.exploreQuery = $('exploreSearchInput').value.trim();
      renderExploreView();
    });

    const results = $('exploreResults');
    const q = state.exploreQuery;
    try {
      if (state.exploreTab === 'people') {
        const data = await api(`/api/users${q ? `?q=${encodeURIComponent(q)}` : ''}`);
        const users = data.users || [];
        if (!users.length) {
          results.innerHTML = `<div class="card empty-state"><h3>No matching people</h3><p>Try a different search term.</p></div>`;
          return;
        }
        results.innerHTML = users
          .map(
            (u) => `
              <div class="card user-card">
                ${renderUserRowHtml(u, false)}
                ${u.bio ? `<p class="user-card-bio">${escapeHtml(u.bio)}</p>` : ''}
              </div>
            `
          )
          .join('');
        bindFollowButtons(results);
        bindProfileLinks(results);
      } else {
        const data = await api(`/api/posts?feed=for-you${q ? `&q=${encodeURIComponent(q)}` : ''}`);
        state.posts = data.posts || [];
        if (!state.posts.length) {
          results.innerHTML = `<div class="card empty-state"><h3>No matching posts</h3><p>Try a different search term.</p></div>`;
          return;
        }
        results.innerHTML = state.posts.map(renderPostCardHtml).join('');
        bindPostInteractions(results);
      }
    } catch (err) {
      results.innerHTML = `<div class="card empty-state"><h3>Could not load results</h3><p>${escapeHtml(err.message)}</p></div>`;
    }
  }

  // --- Profile View ---
  async function renderProfileView() {
    const main = $('mainColumn');
    main.innerHTML = `<div class="card empty-state"><p>Loading profile...</p></div>`;

    try {
      const [userRes, postsRes] = await Promise.all([
        api(`/api/users/${encodeURIComponent(state.profileUsername)}`),
        api(`/api/posts?username=${encodeURIComponent(state.profileUsername)}`),
      ]);
      const profile = userRes.user;
      state.posts = postsRes.posts || [];
      const isMe = state.currentUser && state.currentUser.id === profile.id;
      const websiteHref = profile.website ? safeHref(profile.website) : '';

      main.innerHTML = `
        <section class="card profile-card">
          <div class="profile-cover" style="background:${escapeHtml(profile.coverColor)}"></div>
          <div class="profile-body">
            <div class="profile-top-row">
              <div class="avatar avatar-lg" style="background:${escapeHtml(profile.avatarColor)}">${escapeHtml(initials(profile.displayName))}</div>
              ${
                isMe
                  ? `<button class="btn btn-secondary btn-sm" id="editProfileBtn" type="button">Edit profile</button>`
                  : `<button class="btn btn-sm ${profile.isFollowing ? 'btn-following' : 'btn-primary'}" data-follow-id="${profile.id}" data-following="${profile.isFollowing ? '1' : '0'}" type="button">${profile.isFollowing ? 'Following' : 'Follow'}</button>`
              }
            </div>
            <h1 class="profile-name">${escapeHtml(profile.displayName)}</h1>
            <p class="profile-handle">@${escapeHtml(profile.username)}</p>
            ${profile.bio ? `<p class="profile-bio">${escapeHtml(profile.bio)}</p>` : ''}
            <div class="profile-meta">
              ${profile.location ? `<span>📍 ${escapeHtml(profile.location)}</span>` : ''}
              ${websiteHref ? `<a href="${escapeHtml(websiteHref)}" target="_blank" rel="noopener noreferrer">🔗 ${escapeHtml(websiteHref.replace(/^https?:\/\//, ''))}</a>` : ''}
              <span>Joined ${escapeHtml(formatJoinDate(profile.createdAt))}</span>
            </div>
            <div class="profile-stats">
              <button class="stat-link" id="openFollowingBtn" type="button"><strong>${profile.followingCount}</strong> Following</button>
              <button class="stat-link" id="openFollowersBtn" type="button"><strong id="profileFollowersCount">${profile.followersCount}</strong> Followers</button>
              <span class="stat-link" style="cursor:default;"><strong>${profile.postsCount}</strong> Posts</span>
            </div>
          </div>
        </section>
        <div class="posts-stack" id="profilePosts"></div>
      `;

      if (isMe) {
        $('editProfileBtn').addEventListener('click', () => openEditProfileModal(profile));
      } else {
        bindFollowButtons(main, (res) => {
          const countEl = $('profileFollowersCount');
          if (countEl) countEl.textContent = res.followersCount;
        });
      }

      $('openFollowersBtn').addEventListener('click', () => openConnectionsModal(profile.username, 'followers'));
      $('openFollowingBtn').addEventListener('click', () => openConnectionsModal(profile.username, 'following'));

      const postsContainer = $('profilePosts');
      if (!state.posts.length) {
        postsContainer.innerHTML = `<div class="card empty-state"><h3>No posts yet</h3><p>${isMe ? 'Share your first post from the Home feed!' : `@${escapeHtml(profile.username)} hasn't posted yet.`}</p></div>`;
      } else {
        postsContainer.innerHTML = state.posts.map(renderPostCardHtml).join('');
        bindPostInteractions(postsContainer);
      }
    } catch (err) {
      main.innerHTML = `<div class="card empty-state"><h3>Profile unavailable</h3><p>${escapeHtml(err.message)}</p></div>`;
    }
  }

  // --- Auth Modal ---
  function openAuthModal(mode = 'login') {
    state.authMode = mode;
    setAuthMode(mode);
    $('authError').classList.add('hidden');
    $('authModal').classList.remove('hidden');
  }

  function closeAuthModal() {
    $('authModal').classList.add('hidden');
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    document.querySelectorAll('.auth-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.authMode === mode);
    });
    const isReg = mode === 'register';
    $('loginFields').classList.toggle('hidden', isReg);
    $('registerFields').classList.toggle('hidden', !isReg);
    $('authModalTitle').textContent = isReg ? 'Create your account' : 'Welcome back';
    $('authModalSubtitle').textContent = isReg
      ? 'Pick a handle and join the Orbit community.'
      : 'Sign in to post, like, comment, and follow people.';
    $('authSubmitBtn').textContent = isReg ? 'Create account' : 'Sign in';
    $('demoBox').classList.toggle('hidden', isReg);
    $('authError').classList.add('hidden');
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    const errorEl = $('authError');
    errorEl.classList.add('hidden');
    const password = $('authPassword').value;

    try {
      let data;
      if (state.authMode === 'login') {
        const identifier = $('authIdentifier').value.trim();
        data = await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ identifier, password }),
        });
      } else {
        data = await api('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            displayName: $('authDisplayName').value.trim(),
            username: $('authUsername').value.trim(),
            email: $('authEmail').value.trim(),
            password,
          }),
        });
      }
      state.currentUser = data.user;
      $('authPassword').value = '';
      closeAuthModal();
      renderSidebarUser();
      await Promise.all([loadSuggestions(), loadStats(), renderCurrentView()]);
      showToast(`Signed in as @${data.user.username}`);
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.classList.remove('hidden');
    }
  }

  async function handleDemoLogin() {
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: 'maya', password: 'password123' }),
      });
      state.currentUser = data.user;
      closeAuthModal();
      renderSidebarUser();
      await Promise.all([loadSuggestions(), loadStats(), renderCurrentView()]);
      showToast('Signed in as @maya');
    } catch (err) {
      const errorEl = $('authError');
      errorEl.textContent = err.message;
      errorEl.classList.remove('hidden');
    }
  }

  async function handleLogout() {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // continue clearing local state
    }
    state.currentUser = null;
    if (state.feedTab === 'following') state.feedTab = 'for-you';
    renderSidebarUser();
    await Promise.all([loadSuggestions(), navigate('home')]);
    showToast('Signed out.');
  }

  // --- Edit Profile Modal ---
  function openEditProfileModal(profile) {
    $('editDisplayName').value = profile.displayName;
    $('editBio').value = profile.bio || '';
    $('editLocation').value = profile.location || '';
    $('editWebsite').value = profile.website || '';
    state.selectedAvatarColor = profile.avatarColor || AVATAR_SWATCHES[0];
    $('editProfileError').classList.add('hidden');

    const picker = $('avatarColorPicker');
    picker.innerHTML = AVATAR_SWATCHES.map(
      (c) => `<button type="button" class="color-swatch ${c === state.selectedAvatarColor ? 'active' : ''}" data-color="${c}" style="background:${c}" aria-label="Color ${c}"></button>`
    ).join('');
    picker.querySelectorAll('.color-swatch').forEach((sw) => {
      sw.addEventListener('click', () => {
        state.selectedAvatarColor = sw.dataset.color;
        picker.querySelectorAll('.color-swatch').forEach((other) => {
          other.classList.toggle('active', other === sw);
        });
      });
    });

    $('editProfileModal').classList.remove('hidden');
  }

  function closeEditProfileModal() {
    $('editProfileModal').classList.add('hidden');
  }

  async function handleEditProfileSubmit(e) {
    e.preventDefault();
    const errEl = $('editProfileError');
    errEl.classList.add('hidden');
    try {
      const res = await api('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: $('editDisplayName').value.trim(),
          bio: $('editBio').value.trim(),
          location: $('editLocation').value.trim(),
          website: $('editWebsite').value.trim(),
          avatarColor: state.selectedAvatarColor,
        }),
      });
      state.currentUser = res.user;
      closeEditProfileModal();
      renderSidebarUser();
      await renderCurrentView();
      showToast('Profile updated!');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  }

  // --- Connections Modal ---
  async function openConnectionsModal(username, type) {
    const modal = $('connectionsModal');
    const title = $('connectionsModalTitle');
    const list = $('connectionsList');
    title.textContent = type === 'followers' ? `Followers of @${username}` : `@${username} is following`;
    list.innerHTML = '<div class="muted small">Loading...</div>';
    modal.classList.remove('hidden');
    try {
      const data = await api(`/api/users/${encodeURIComponent(username)}/${type}`);
      const users = data.users || [];
      if (!users.length) {
        list.innerHTML = `<div class="muted small">No ${type} yet.</div>`;
        return;
      }
      list.innerHTML = users.map((u) => renderUserRowHtml(u, false)).join('');
      bindFollowButtons(list);
      list.querySelectorAll('[data-profile]').forEach((el) => {
        el.addEventListener('click', () => {
          modal.classList.add('hidden');
          navigate('profile', { username: el.dataset.profile });
        });
      });
    } catch (err) {
      list.innerHTML = `<div class="muted small">${escapeHtml(err.message)}</div>`;
    }
  }

  // --- Compose Modal ---
  function openComposeModal() {
    if (!requireAuthOrPrompt()) return;
    $('modalComposeText').value = '';
    $('modalComposeImage').value = '';
    $('modalComposeCount').textContent = '0 / 500';
    $('modalComposeError').classList.add('hidden');
    $('composeModal').classList.remove('hidden');
    $('modalComposeText').focus();
  }

  function closeComposeModal() {
    $('composeModal').classList.add('hidden');
  }

  async function handleModalComposeSubmit(e) {
    e.preventDefault();
    const errEl = $('modalComposeError');
    errEl.classList.add('hidden');
    const content = $('modalComposeText').value.trim();
    const imageUrl = $('modalComposeImage').value.trim();
    try {
      await api('/api/posts', {
        method: 'POST',
        body: JSON.stringify({ content, imageUrl }),
      });
      closeComposeModal();
      loadStats();
      showToast('Post published!');
      if (state.view === 'home') {
        await renderHomeView();
      } else {
        await navigate('home');
      }
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  }

  // --- Wire Static Controls ---
  function bindEvents() {
    document.querySelectorAll('[data-nav]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        navigate(el.dataset.nav);
      });
    });

    $('sidebarComposeBtn').addEventListener('click', openComposeModal);
    $('mobileComposeBtn').addEventListener('click', openComposeModal);
    $('seeAllUsersBtn').addEventListener('click', () => navigate('explore', { exploreTab: 'people', query: '' }));

    $('sidebarSearchForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const q = $('sidebarSearchInput').value.trim();
      navigate('explore', { query: q, exploreTab: 'posts' });
    });

    // Auth modal
    $('closeAuthModal').addEventListener('click', closeAuthModal);
    $('authModal').addEventListener('click', (e) => {
      if (e.target.id === 'authModal') closeAuthModal();
    });
    document.querySelectorAll('.auth-tab').forEach((tab) => {
      tab.addEventListener('click', () => setAuthMode(tab.dataset.authMode));
    });
    $('authForm').addEventListener('submit', handleAuthSubmit);
    $('demoLoginBtn').addEventListener('click', handleDemoLogin);

    // Edit profile modal
    $('closeEditProfileModal').addEventListener('click', closeEditProfileModal);
    $('cancelEditProfile').addEventListener('click', closeEditProfileModal);
    $('editProfileModal').addEventListener('click', (e) => {
      if (e.target.id === 'editProfileModal') closeEditProfileModal();
    });
    $('editProfileForm').addEventListener('submit', handleEditProfileSubmit);

    // Connections modal
    $('closeConnectionsModal').addEventListener('click', () => $('connectionsModal').classList.add('hidden'));
    $('connectionsModal').addEventListener('click', (e) => {
      if (e.target.id === 'connectionsModal') $('connectionsModal').classList.add('hidden');
    });

    // Compose modal
    $('closeComposeModal').addEventListener('click', closeComposeModal);
    $('composeModal').addEventListener('click', (e) => {
      if (e.target.id === 'composeModal') closeComposeModal();
    });
    $('modalComposeText').addEventListener('input', () => {
      $('modalComposeCount').textContent = `${$('modalComposeText').value.length} / 500`;
    });
    $('modalComposeForm').addEventListener('submit', handleModalComposeSubmit);
  }

  // --- Bootstrap ---
  async function init() {
    bindEvents();
    try {
      const me = await api('/api/auth/me');
      state.currentUser = me.user || null;
    } catch {
      state.currentUser = null;
    }
    renderSidebarUser();
    await Promise.all([renderCurrentView(), loadSuggestions(), loadStats()]);
  }

  init();
})();
