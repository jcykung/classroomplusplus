/**
 * Classroom++ — content script.
 *
 * On Google Classroom's Classwork page:
 * 1. Shows each Topic's 5-post scroll window straight away, then loads the
 *    remaining posts in the background (clicking Google's "View more"): topics
 *    near the viewport first, with one pipeline per topic. Nothing waits for
 *    the load, the page is never dimmed or scrolled for you, and every post
 *    ends up scrollable. (User can click "View all" to show every post now).
 * 2. Each Topic section is scrollable through all posts. Expanding a post
 *    grows the scroll window by the same amount, so the whole post stays
 *    visible while it is being edited.
 * 3. By default (on entering/returning to Classwork), scrolls so that
 *    the latest published post (not drafts) is aligned to the middle
 *    of the scroll (the 3rd post of the 5 showing), allowing the user to
 *    see what came before and what needs to be edited and posted next.
 * 4. Entering a class's Classwork never forces a page reload: the view mounts
 *    fresh, so its posts come from Classroom, and returning to a class reuses
 *    the posts already on the page. If Classroom's own re-render has dropped
 *    posts we fetched, they are fetched again. The loading bar only appears
 *    when there is actually work to do.
 * 5. Every post in a topic carries a small overlay that fades in on hover: an
 *    up arrow, a dot that opens the topic picker, and a down arrow. Dragging a
 *    post is fiddly, so these move it one step (or into another topic) instead.
 */
(() => {
  'use strict';

  const CONFIG = {
    /** How many posts fit in a collapsed topic window. */
    visiblePosts: 5,
    /** Topics with this many posts or fewer are left untouched. */
    minPostsToWindow: 6,
    /** Set true for console logging while debugging selectors. */
    debug: false,
  };

  const CLASS = {
    window: 'cpp-scroll-window',
    expanded: 'cpp-expanded',
    ui: 'cpp-ui',
    controls: 'cpp-controls',
    toggle: 'cpp-toggle',
    toggleText: 'cpp-toggle-text',
    toggleIcon: 'cpp-toggle-icon',
    moveHost: 'cpp-move-host',
    moveActive: 'cpp-move-active',
    moveControls: 'cpp-move-controls',
    moveBtn: 'cpp-move-btn',
    moveUp: 'cpp-move-up',
    moveDown: 'cpp-move-down',
    moveTopic: 'cpp-move-topic',
    topicMenu: 'cpp-move-menu',
    topicMenuTitle: 'cpp-move-menu-title',
    topicOption: 'cpp-move-option',
    topicCurrent: 'cpp-move-current',
    topicMenuEmpty: 'cpp-move-menu-empty',
    searchHidden: 'cpp-search-hidden',
    searchFiltering: 'cpp-search-filtering',
    searchEmpty: 'cpp-search-empty',
    searchActive: 'cpp-post-search-active',
    create: 'cpp-create',
    archivedIsland: 'cpp-archived-island',
    archivedHidden: 'cpp-archived-hidden',
    selectMode: 'cpp-select-mode',
    selectHost: 'cpp-select-host',
    selectWrap: 'cpp-post-check-wrap',
    selectBox: 'cpp-post-check',
    selectSelected: 'cpp-post-selected',
    deleteBackdrop: 'cpp-delete-backdrop',
    deleteModal: 'cpp-delete-modal',
  };

  const VARS = {
    height: '--cpp-window-height',
  };

  const MAIN_SELECTOR = '[role="main"], main, #yDmH0d, body';

  /**
   * The main region of the view currently on screen.
   *
   * Classroom keeps previously visited classes' regions in the DOM, and they
   * come first in document order. Taking the first match therefore meant
   * enhancing a hidden copy of an older class while the class on screen stayed
   * untouched — which looked like the extension doing nothing until a reload.
   */
  function getMainElement() {
    const candidates = Array.from(document.querySelectorAll(MAIN_SELECTOR));
    for (const el of candidates) {
      if (el === document.body || el === document.documentElement) continue;
      if (el.getClientRects().length) return el;
    }
    return candidates[0] || document.body;
  }
  const ROLE_ITEM_SELECTOR = 'li[data-stream-item-id], [data-stream-item-id], [role="listitem"]';
  const SKIP_ANCESTOR_SELECTOR =
    'aside, nav, [role="navigation"], [role="complementary"], [role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [role="combobox"], .aqdrmf-rymPhb, [jscontroller="bZ0mod"], [data-is-select-menu="true"]';

  // Work item links: match assignment, material, question, post links in Google Classroom
  const WORK_LINK_RE = /(?:\/c\/|\/w\/|\/u\/\d+\/c\/|\/u\/\d+\/w\/)[^/]+\/(?:a|m|q|p)\/[^/]+/;

  // Selector for Google Classroom's native "View more" button
  const VIEW_MORE_SELECTOR = 'button[aria-label*="View more" i], [role="button"][aria-label*="View more" i]';

  const CHEVRON_SVG = `
    <svg class="${CLASS.toggleIcon}" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z"/>
    </svg>
  `.trim();

  const SORT_ICON_SVG = `
    <svg class="cpp-sort-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 3L5 6.99h3V14h2V6.99h3L9 3zm7 14.01V10h-2v7.01h-3L15 21l4-3.99h-3z"/>
    </svg>
  `.trim();

  /** Material's unfold_less: the glyph for collapsing every topic. */
  const COLLAPSE_ICON_SVG = `
    <svg class="cpp-sort-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7.41 18.59 8.83 20 12 16.83 15.17 20l1.41-1.41L12 14l-4.59 4.59zm9.18-13.18L15.17 4 12 7.17 8.83 4 7.41 5.41 12 10l4.59-4.59z"/>
    </svg>
  `.trim();

  /** Material's unfold_more: shown once Google's own control offers "Expand all". */
  const EXPAND_ICON_SVG = `
    <svg class="cpp-sort-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 5.83 15.17 9l1.41-1.41L12 3 7.41 7.59 8.83 9 12 5.83zm0 12.34L8.83 15l-1.41 1.41L12 21l4.59-4.59L15.17 15 12 18.17z"/>
    </svg>
  `.trim();

  /** Material's add glyph: the Classwork island's Create button. */
  const CREATE_ICON_SVG = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>
    </svg>
  `.trim();

  const MOVE_ICON = {
    up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6.5 18 13h-3.7v4.5H9.7V13H6z"/></svg>',
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17.5 6 11h3.7V6.5h4.6V11H18z"/></svg>',
    dot: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/></svg>',
  };

  /** Used for the move controls until the course's own theme colour is read. */
  const DEFAULT_THEME_COLOR = '#0b57d0';
  /** How long a post takes to slide into its new place. */
  const MOVE_ANIM_MS = 220;
  // Keeps the dot on the post header's vertical midpoint, not low on the card.
  const MOVE_TOP = 2;

  /** Theme colour cache: the class banner is read once, not on every scan. */
  let themeColorCache = '';
  let themeColorCacheAt = 0;
  let themeColorCachePath = '';

  /** Pull a saturated colour out of a CSS colour or gradient, if there is one. */
  function colorFromStyle(value) {
    const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/.exec(
      value || ''
    );
    if (!match) return '';
    if (match[4] !== undefined && parseFloat(match[4]) < 0.5) return '';
    const rgb = [match[1], match[2], match[3]].map((n) => Math.round(parseFloat(n)));
    const max = Math.max(rgb[0], rgb[1], rgb[2]);
    const min = Math.min(rgb[0], rgb[1], rgb[2]);
    // Whites, blacks and greys are page chrome, not a course theme.
    if (max - min < 24 || min > 232 || max < 40) return '';
    return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  }

  function themeColorFrom(el) {
    if (!el) return '';
    let style = null;
    try {
      style = getComputedStyle(el);
    } catch (_) {
      return '';
    }
    const direct = colorFromStyle(style.backgroundColor);
    if (direct) return direct;
    const image = style.backgroundImage || '';
    if (!image || image === 'none') return '';
    for (const value of image.match(/rgba?\([^)]*\)/g) || []) {
      const found = colorFromStyle(value);
      if (found) return found;
    }
    return '';
  }

  /**
   * The class's own theme colour, so the move controls look like part of the
   * course instead of generic white chrome.
   *
   * Classroom paints the class banner with the course theme (a flat colour for
   * colour themes, a gradient for image themes), so the banner is read first
   * and the first large coloured surface near the top is the fallback.
   */
  function courseThemeColor() {
    const path = location.pathname;
    const now = Date.now();
    if (themeColorCache && themeColorCachePath === path && now - themeColorCacheAt < 5000) {
      return themeColorCache;
    }
    const banner = document.querySelector(
      '[jsname="r4nke"], .d4Fe0d, .tLDEHd, [data-course-theme], header, [role="banner"]'
    );
    let color = themeColorFrom(banner);
    if (!color) {
      const scope = banner || document.body;
      const all = scope.querySelectorAll('*');
      for (let i = 0; i < all.length && i < 600; i++) {
        const el = all[i];
        if (el.closest(`.${CLASS.ui}`)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 40 || rect.height < 40) continue;
        const found = themeColorFrom(el);
        if (found) {
          color = found;
          break;
        }
      }
    }
    themeColorCache = color || DEFAULT_THEME_COLOR;
    themeColorCacheAt = now;
    themeColorCachePath = path;
    return themeColorCache;
  }

  const SORT_STORAGE_KEY = 'cpp_reverse_order';
  let isReversed = (() => {
    try {
      return localStorage.getItem(SORT_STORAGE_KEY) === 'true';
    } catch (_) {
      return false;
    }
  })();

  function saveSettings() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.set({ isReversed });
    }
    try {
      localStorage.setItem(SORT_STORAGE_KEY, String(isReversed));
    } catch (_) {}
  }

  /** Bulk "mark as reviewed" checkboxes on the To review page (on by default). */
  let bulkReviewEnabled = true;
  /** 5-post scroll areas, full loading, centring and View all / View fewer. */
  let scrollWindowsEnabled = true;
  /** The up arrow / topic dot / down arrow overlay beside each post. */
  let moveOverlayEnabled = true;
  /** The Reverse order button in the Classwork header toolbar. */
  let reverseButtonEnabled = true;

  /**
   * The old single "Classwork Layout" switch. It is a fallback now: anyone who
   * turned it off keeps all three Classwork features off until they choose.
   */
  function readLegacyClassworkLayout(result) {
    if (!result) return true;
    if (typeof result.classworkLayout === 'boolean') return result.classworkLayout;
    return result.smartCentering !== false;
  }

  /** A feature switch, falling back to the old master switch if never set. */
  function readFeatureSwitch(result, key) {
    if (result && typeof result[key] === 'boolean') return result[key];
    return readLegacyClassworkLayout(result);
  }

  const SETTINGS_KEYS = [
    'isReversed',
    'bulkReview',
    'scrollWindows',
    'moveOverlay',
    'reverseButton',
    'classworkLayout',
    'smartCentering',
  ];

  function loadInitialSettings() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.get(SETTINGS_KEYS, (result) => {
        if (result && typeof result.isReversed === 'boolean') {
          if (result.isReversed !== isReversed) {
            isReversed = result.isReversed;
            try {
              localStorage.setItem(SORT_STORAGE_KEY, String(isReversed));
            } catch (_) {}
            refreshSortButton();
            applySortOrderToAll();
          }
        }
        if (result && typeof result.bulkReview === 'boolean') {
          bulkReviewEnabled = result.bulkReview;
          updateReviewMode();
        }
        const windows = readFeatureSwitch(result, 'scrollWindows');
        const overlay = readFeatureSwitch(result, 'moveOverlay');
        const reverse = readFeatureSwitch(result, 'reverseButton');
        if (
          windows !== scrollWindowsEnabled ||
          overlay !== moveOverlayEnabled ||
          reverse !== reverseButtonEnabled
        ) {
          scrollWindowsEnabled = windows;
          moveOverlayEnabled = overlay;
          reverseButtonEnabled = reverse;
          scan();
        }
      });
    }
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync' && changes.isReversed) {
        const newVal = changes.isReversed.newValue === true;
        if (newVal !== isReversed) {
          isReversed = newVal;
          try {
            localStorage.setItem(SORT_STORAGE_KEY, String(isReversed));
          } catch (_) {}
          refreshSortButton();
          applySortOrderToAll();
        }
      }
      if (area === 'sync' && changes.bulkReview) {
        bulkReviewEnabled = changes.bulkReview.newValue !== false;
        updateReviewMode();
      }
      if (area === 'sync' && changes.scrollWindows) {
        scrollWindowsEnabled = changes.scrollWindows.newValue !== false;
        scan();
      }
      if (area === 'sync' && changes.moveOverlay) {
        moveOverlayEnabled = changes.moveOverlay.newValue !== false;
        scan();
      }
      if (area === 'sync' && changes.reverseButton) {
        reverseButtonEnabled = changes.reverseButton.newValue !== false;
        scan();
      }
      if (area === 'sync' && changes.classworkLayout) {
        const on = changes.classworkLayout.newValue !== false;
        scrollWindowsEnabled = on;
        moveOverlayEnabled = on;
        reverseButtonEnabled = on;
        scan();
      }
    });
  }

  const log = (...args) => {
    if (CONFIG.debug) console.log('[Classroom++]', ...args);
  };

  /** Track whether we're in the middle of expanding Google's hidden posts. */
  let isExpanding = false;
  /** Track whether we've injected our CSS to hide Google's View more. */
  let viewMoreCssInjected = false;

  // ── Loading overlay ──────────────────────────────────────────────────────

  let overlayEl = null;
  let overlayBar = null;
  let overlayLabel = null;
  let overlayHideTimer = null;

  /** How long to wait after the last setup activity before hiding the overlay. */
  const SETUP_QUIET_MS = 300;
  /** Hard cap per loading burst: the global overlay always hides after this long
   * unless batches are still arriving (see SETUP_ABSOLUTE_MAX_MS). */
  const SETUP_MAX_MS = 2500;
  /** Absolute cap for a single bulk load, however many batches it needs. */
  const SETUP_ABSOLUTE_MAX_MS = 60000;
  /** View more clicks can take a while on school networks; don't hang forever. */
  const EXPANSION_WAIT_TIMEOUT = 1800;
  /**
   * A second click on the same button is a retry, not a batch: either the first
   * click already worked (its posts are on their way) or the button is inert
   * (Classroom left a stale one behind). Neither deserves another full wait.
   */
  const EXPANSION_RETRY_TIMEOUT = 500;

  let setupActive = false;
  /** Topics on screen that are fetching right now: keeps the status pill up. */
  const loadingOnScreen = new Set();
  let setupStartedAt = 0;
  let setupFinishTimer = 0;
  let setupHardTimer = 0;

  function ensureOverlay() {
    if (overlayEl && overlayEl.isConnected) {
      // Re-use an overlay that is still fading out instead of creating a new one.
      clearTimeout(overlayHideTimer);
      overlayHideTimer = null;
      overlayEl.classList.remove('cpp-loading-done');
      overlayEl.classList.add('cpp-loading-visible');
      return;
    }

    overlayEl = document.createElement('div');
    overlayEl.className = 'cpp-loading-overlay';
    overlayEl.setAttribute('role', 'status');
    overlayEl.setAttribute('aria-live', 'polite');
    overlayEl.setAttribute('aria-label', 'Loading posts…');

    overlayLabel = document.createElement('div');
    overlayLabel.className = 'cpp-loading-label';
    overlayLabel.innerHTML = '<span class="cpp-loading-icon"></span><span class="cpp-loading-text">Loading posts…</span>';

    const track = document.createElement('div');
    track.className = 'cpp-loading-track';

    overlayBar = document.createElement('progress');
    overlayBar.className = 'cpp-loading-bar';
    overlayBar.setAttribute('aria-hidden', 'true');
    // Start indeterminate (no value attr) until we know total
    track.appendChild(overlayBar);

    overlayEl.appendChild(overlayLabel);
    overlayEl.appendChild(track);
    document.body.appendChild(overlayEl);

    // Trigger fade-in on next frame. The timeout is a fallback for cases where
    // requestAnimationFrame is throttled (background tab / headless render).
    const showOverlay = () => {
      if (overlayEl) overlayEl.classList.add('cpp-loading-visible');
    };
    requestAnimationFrame(() => requestAnimationFrame(showOverlay));
    setTimeout(showOverlay, 50);
  }

  /**
   * Start the global loading session. Only called when a topic actually has
   * posts left to fetch, so tabs/visits with everything already loaded show
   * no bar at all. The overlay always hides after SETUP_QUIET_MS of calm or
   * SETUP_MAX_MS per burst, whichever is first.
   */
  function beginSetup() {
    if (!setupActive) {
      setupActive = true;
      setupStartedAt = Date.now();
      ensureOverlay();
      // Absolute guarantee: the bar can never get stuck.
      clearTimeout(setupHardTimer);
      setupHardTimer = window.setTimeout(forceFinishSetup, SETUP_MAX_MS);
    }
    noteSetupActivity();
  }

  /** Push the overlay's dismissal back while initial setup work is happening. */
  function noteSetupActivity(extraMs = 0) {
    if (!setupActive) return;
    clearTimeout(setupFinishTimer);
    setupFinishTimer = window.setTimeout(finishSetupIfIdle, SETUP_QUIET_MS + extraMs);
  }

  function finishSetupIfIdle() {
    if (!setupActive) return;

    const timedOut = Date.now() - setupStartedAt > SETUP_MAX_MS;

    // Give the scan a moment to settle. Off-screen loading never holds the pill
    // open, and neither does scroll alignment: the pill reports posts being
    // fetched, and a window that is still sliding into place 500 ms later is not
    // loading. Holding it open for that was most of the wait after the last post
    // had already arrived.
    if (!timedOut && (scanTimer || loadingOnScreen.size > 0)) {
      noteSetupActivity();
      return;
    }

    forceFinishSetup();
  }

  function forceFinishSetup() {
    if (!setupActive) return;
    // A topic on screen can take longer than the hard cap on a school network;
    // keep the (non-blocking) pill alive while its batches arrive, with an
    // absolute overall limit. Background topics never hold it open.
    if (loadingOnScreen.size > 0 && Date.now() - setupStartedAt < SETUP_ABSOLUTE_MAX_MS) {
      clearTimeout(setupHardTimer);
      setupHardTimer = window.setTimeout(forceFinishSetup, SETUP_MAX_MS);
      noteSetupActivity();
      return;
    }
    setupActive = false;
    clearTimeout(setupFinishTimer);
    setupFinishTimer = 0;
    clearTimeout(setupHardTimer);
    setupHardTimer = 0;
    hideOverlay();
  }

  function cancelSetup() {
    setupActive = false;
    clearTimeout(setupFinishTimer);
    setupFinishTimer = 0;
    clearTimeout(setupHardTimer);
    setupHardTimer = 0;
    if (overlayEl) hideOverlay();
  }

  /**
   * The overlay only says what it is doing. Classroom never tells us how many
   * posts a topic still holds behind "View more", so any number here is a
   * guess — the count was removed rather than kept inaccurate.
   */
  function updateOverlay() {
    if (!overlayEl || !overlayBar) return;
    overlayBar.removeAttribute('value'); // stay indeterminate
    const text = overlayEl.querySelector('.cpp-loading-text');
    if (text) text.textContent = 'Loading posts…';
  }

  function hideOverlay() {
    if (!overlayEl) return;
    clearTimeout(overlayHideTimer);
    overlayEl.classList.add('cpp-loading-done');
    overlayEl.classList.remove('cpp-loading-visible');
    // Remove from DOM after fade-out transition (0.4s + 0.1s delay + buffer)
    overlayHideTimer = setTimeout(() => {
      if (overlayEl) { overlayEl.remove(); overlayEl = null; overlayBar = null; overlayLabel = null; }
    }, 650);
  }

  // ── End loading overlay ──────────────────────────────────────────────────

  /** @type {Set<Element>} - Post-list containers currently enhanced. */
  const activeContainers = new Set();
  /** @type {WeakMap<Element, {expanded: boolean, centered: boolean, items: Element[], ui: Element|null, button: Element|null, itemCount: number}>} */
  const stateByContainer = new WeakMap();

  /**
   * Determine if an element represents a Draft post in Google Classroom.
   */
  function isDraftItem(item) {
    if (!item || !item.nodeType) return false;

    // 1. Direct check: element with aria-label="Draft Assignment" or similar
    if (item.querySelector('[aria-label*="Draft" i]')) {
      return true;
    }

    // 2. Check aria-label of the item itself
    const ariaLabel = (item.getAttribute('aria-label') || '').toLowerCase();
    if (/\b(?:draft|brouillon|borrador|entwurf|rascunho|bozza|drafts)\b/i.test(ariaLabel) || ariaLabel.includes('草稿')) {
      return true;
    }

    // 3. Check for draft badge or chip element with exact text "Draft"
    const candidates = item.querySelectorAll('div, span, p, [role="status"]');
    for (const el of candidates) {
      if (el.children.length === 0) {
        const text = el.textContent.trim().toLowerCase();
        if (
          text === 'draft' ||
          text === 'drafts' ||
          text === 'saved as draft' ||
          text.startsWith('draft -') ||
          text === 'brouillon' ||
          text === 'borrador' ||
          text === 'entwurf' ||
          text === 'rascunho' ||
          text === 'bozza' ||
          text === '草稿'
        ) {
          return true;
        }
      }
    }

    // 4. Check for specific draft class names or data attributes
    if (
      (item.matches && item.matches('[class*="draft" i], [data-draft="true"]')) ||
      item.querySelector('[class*="draft" i], [data-draft="true"]')
    ) {
      return true;
    }

    return false;
  }

  /**
   * Find the index of the most recent published post (not a draft).
   *
   * Classroom lists a topic's items newest first — the classwork feed opens on
   * "Posted 1:51 PM" and ends on "Posted Oct 14" — so the most recent published
   * post is the first published item in the list. Any drafts above it are newer
   * still, waiting to be posted. Returns -1 when every item is a draft, which
   * shows the topic from its start.
   */
  function findLatestPostIndex(items) {
    if (!items || items.length === 0) return -1;
    for (let i = 0; i < items.length; i++) {
      if (!isDraftItem(items[i])) return i;
    }
    return -1;
  }

  /**
   * Land the scroll window on the most recent post of a topic.
   *
   * The most recent published post (the target) goes in the middle of the
   * 5-post window, with the newer drafts above it on screen. Centring needs two
   * posts above it; when there are fewer (or none), the target goes as high as
   * the scroll allows instead — the top of the window. Reversed order shows the
   * topic oldest first, so it needs two older posts above the target and falls
   * back to the bottom of the scroll. A targetIndex of -1 (a topic made only of
   * drafts) shows the topic from its start.
   */
  function alignLatestPostToMiddle(container, items, targetIndex, reversed = false) {
    if (!items || items.length === 0) return;

    markProgrammaticScroll(container, 800);

    // If no published posts (all drafts, targetIndex < 0), scroll to the very top
    if (targetIndex < 0) {
      container.scrollTop = 0;
      return;
    }

    // Centring needs two posts above the target on screen: in normal order those
    // are the newer drafts the target sits below, and in reversed order the two
    // older posts that flip above it. With fewer, the target cannot be centred
    // and goes to the edge it sits on instead.
    const canCentre = reversed
      ? items.length - 1 - targetIndex >= 2
      : targetIndex >= 2;

    // The 3rd post of 5 visible posts is items[targetIndex].
    // In normal order, top visible item is targetIndex - 2.
    // In reversed order, items are displayed reversed, so top visible item is targetIndex + 2.
    let topIndex;
    if (reversed) {
      topIndex = canCentre ? Math.min(items.length - 1, targetIndex + 2) : targetIndex;
    } else {
      topIndex = canCentre ? Math.max(0, targetIndex - 2) : targetIndex;
    }

    const topItem = items[topIndex];

    const applyScroll = () => {
      if (!container.isConnected) return;
      if (!topItem || !topItem.isConnected) {
        container.scrollTop = 0;
        return;
      }
      if (topItem.offsetParent === container) {
        container.scrollTop = topItem.offsetTop;
      } else {
        const cRect = container.getBoundingClientRect();
        const iRect = topItem.getBoundingClientRect();
        if (cRect.height === 0 || iRect.height === 0) return;
        const delta = iRect.top - cRect.top;
        container.scrollTop = Math.max(0, Math.round(container.scrollTop + delta));
      }
    };

    applyScroll();
    requestAnimationFrame(() => {
      const st = stateByContainer.get(container);
      if (st && (st.expanded || st.userTouched)) return;
      applyScroll();
    });
  }

  /**
   * A window that has not been touched and shows the most recent post out of
   * sight is put back on it. Classroom's own re-render resets a list to its
   * start and leaves the count unchanged, so the alignment above has no reason
   * to run — the topic then stays on an older post with the most recent one
   * away from the middle.
   */
  function ensureNewestVisible(container, items, st, latestIndex) {
    if (!st || st.expanded || st.userTouched) return;
    if (latestIndex < 0 || latestIndex >= items.length) return;
    // The most recent post, which is what the topic was aligned to. A window
    // anywhere else was put there by the user.
    const newest = items[latestIndex];
    if (!newest || !newest.isConnected) return;
    const box = container.getBoundingClientRect();
    if (!box.height) return;
    const rect = newest.getBoundingClientRect();
    if (rect.bottom > box.top + 1 && rect.top < box.bottom - 1) return;
    alignLatestPostToMiddle(container, items, latestIndex, isReversed);
  }

  /**
   * Resolved pathname of an anchor's href.
   */
  function linkPath(a) {
    const raw = a.getAttribute('href');
    if (!raw || /^(?:javascript|mailto|tel|sms|#)/i.test(raw.trim())) return '';
    try {
      return new URL(raw, location.href).pathname;
    } catch (_) {
      return '';
    }
  }

  /**
   * Multi-strategy collection of Topic containers and their post lists:
   * Strategy 1 (Native Classroom): Outermost [data-topic-id] sections and their <ol> post lists.
   * Strategy 2 (Heading-based): <h2> topic headings and their associated post lists.
   * Strategy 3 (Role/Tag): <ol> or [role="list"] with [data-stream-item-id] or [role="listitem"].
   * Strategy 4 (Fallback): Work links matching assignment paths.
   */
  function collectGroups(main) {
    const groups = new Map();
    const seenContainers = new Set();

    // Strategy 1: Google Classroom native [data-topic-id]
    // Filter strictly to outermost topic containers only, excluding menus or nested elements
    const topicNodes = Array.from(main.querySelectorAll('[data-topic-id]')).filter((node) => {
      if (node.closest(SKIP_ANCESTOR_SELECTOR)) return false;
      if (node.parentElement && node.parentElement.closest('[data-topic-id]')) return false;
      return true;
    });

    for (const topicNode of topicNodes) {
      // Find the posts container: ol[jsname="bN97Pc"], ol.Xzp3fc, or ol
      let list = topicNode.querySelector('ol[jsname="bN97Pc"], ol.Xzp3fc, ol');
      if (!list) {
        list = topicNode.querySelector('ol, [role="list"]:not([role="menu"]):not([role="listbox"])');
      }
      if (!list) {
        // Look for element following the topic header
        const header = topicNode.querySelector('[jsname="K3jAGe"], .jLMcgc') || topicNode.firstElementChild;
        if (header && header.nextElementSibling) {
          list = header.nextElementSibling.matches('ol, ul, [role="list"]')
            ? header.nextElementSibling
            : header.nextElementSibling.querySelector('ol, ul, [role="list"]');
        }
      }

      if (list && !seenContainers.has(list)) {
        if (list.closest(SKIP_ANCESTOR_SELECTOR) || list.getAttribute('role') === 'menu') {
          continue;
        }

        // Only count direct LI children if it's an OL/UL, avoiding duplicate child tags
        let items = Array.from(list.children).filter(
          (c) => (c.tagName === 'LI' || c.getAttribute('role') === 'listitem') && !c.classList.contains(CLASS.ui)
        );

        if (items.length === 0) {
          items = Array.from(list.children).filter(
            (c) =>
              !c.classList.contains(CLASS.ui) &&
              !c.classList.contains(CLASS.controls) &&
              c.getBoundingClientRect().height > 10
          );
        }

        if (items.length > 0) {
          seenContainers.add(list);
          groups.set(list, items);
        }
      }
    }

    // Strategy 2: Heading-based (h2 in main)
    const headings = Array.from(main.querySelectorAll('h2, [role="heading"][aria-level="2"]')).filter(
      (h2) => !h2.closest(SKIP_ANCESTOR_SELECTOR)
    );

    for (const h2 of headings) {
      const topicSection =
        h2.closest('[data-topic-id], section, [aria-label*="Topic" i], [role="region"]') ||
        h2.parentElement;
      if (!topicSection || topicSection === main) continue;

      let list = topicSection.querySelector('ol[jsname="bN97Pc"], ol.Xzp3fc, ol');
      if (!list) {
        let sibling = (h2.closest('div') || h2).nextElementSibling;
        while (sibling) {
          if (
            sibling.matches &&
            (sibling.matches('ol, [role="list"]:not([role="menu"])') ||
              sibling.querySelector('ol, [role="list"]:not([role="menu"])'))
          ) {
            list = sibling.matches('ol, [role="list"]')
              ? sibling
              : sibling.querySelector('ol, [role="list"]');
            break;
          }
          sibling = sibling.nextElementSibling;
        }
      }

      if (list && !seenContainers.has(list)) {
        if (list.closest(SKIP_ANCESTOR_SELECTOR) || list.getAttribute('role') === 'menu') continue;

        let items = Array.from(list.children).filter(
          (c) => (c.tagName === 'LI' || c.getAttribute('role') === 'listitem') && !c.classList.contains(CLASS.ui)
        );
        if (items.length === 0) {
          items = Array.from(list.children).filter(
            (c) =>
              !c.classList.contains(CLASS.ui) &&
              !c.classList.contains(CLASS.controls) &&
              c.getBoundingClientRect().height > 10
          );
        }
        if (items.length > 0) {
          seenContainers.add(list);
          groups.set(list, items);
        }
      }
    }

    // Strategy 3: Any ol or [role="list"] containing items (excluding menus)
    const roleLists = Array.from(main.querySelectorAll('ol, [role="list"]')).filter(
      (l) => !seenContainers.has(l) && !l.closest(SKIP_ANCESTOR_SELECTOR) && l.getAttribute('role') !== 'menu'
    );
    for (const list of roleLists) {
      const items = Array.from(list.children).filter(
        (child) =>
          (child.tagName === 'LI' ||
            (child.matches && child.matches('[role="listitem"]')) ||
            child.querySelector('[role="listitem"]')) &&
          !child.classList.contains(CLASS.ui)
      );
      if (items.length >= 2) {
        seenContainers.add(list);
        groups.set(list, items);
      }
    }

    // Strategy 4: Link-based fallback (anchors with coursework paths)
    const allLinks = Array.from(main.querySelectorAll('a[href]')).filter(
      (a) => !a.closest(SKIP_ANCESTOR_SELECTOR) && WORK_LINK_RE.test(linkPath(a))
    );

    if (allLinks.length > 0) {
      const roots = new Set();
      for (const link of allLinks) {
        const roleItem = link.closest(ROLE_ITEM_SELECTOR);
        if (roleItem && main.contains(roleItem)) {
          roots.add(roleItem);
          continue;
        }
        let node = link;
        while (node.parentElement && node.parentElement !== main && node.parentElement !== document.body) {
          const parent = node.parentElement;
          const otherLinks = allLinks.filter((l) => parent.contains(l) && !node.contains(l));
          if (otherLinks.length > 0) break;
          node = parent;
        }
        if (node && node !== main) roots.add(node);
      }

      const rootList = Array.from(roots).filter(
        (r) => !Array.from(roots).some((o) => o !== r && o.contains(r))
      );

      for (const root of rootList) {
        const container = root.parentElement;
        if (!container || seenContainers.has(container)) continue;
        if (!groups.has(container)) groups.set(container, []);
        groups.get(container).push(root);
      }
    }

    return groups;
  }

  function shouldHandle(container, items) {
    if (container === document.body || container === document.documentElement) return false;
    if (!container.isConnected) return false;
    if (container.closest(SKIP_ANCESTOR_SELECTOR)) return false;
    if (items.length >= CONFIG.minPostsToWindow) return true;
    // Truncated topics (Google still holds unloaded posts behind "View more")
    // are enhanced even while small, so scrolling them loads the next batch
    // lazily instead of waiting for a manual "View more" click.
    try {
      if (findViewMoreForContainer(container)) return true;
    } catch (_) {}
    return false;
  }

  function gapBetween(items) {
    if (items.length >= 2) {
      try {
        const style = getComputedStyle(items[0].parentElement);
        const rowGap = parseFloat(style.rowGap || '');
        if (!Number.isNaN(rowGap) && rowGap > 0) return rowGap;
      } catch (_) {
        // fall through to bounding rects
      }
      const a = items[0].getBoundingClientRect();
      const b = items[1].getBoundingClientRect();
      return Math.max(0, b.top - a.bottom);
    }
    return 0;
  }

  /** Measure the collapsed window height so 5 posts fit exactly. */
  function measureWindow(items) {
    const sample = items.slice(0, CONFIG.visiblePosts);
    let heights = sample.map((el) => el.getBoundingClientRect().height);
    const validHeights = heights.filter((h) => h > 0);
    const fallbackHeight = validHeights.length > 0
      ? validHeights.reduce((sum, h) => sum + h, 0) / validHeights.length
      : 66;

    heights = heights.map((h) => (h > 0 ? h : fallbackHeight));
    const gap = gapBetween(items);
    const contentHeight = heights.reduce((sum, h) => sum + h, 0) + gap * (heights.length - 1);
    if (!(contentHeight > 40)) return null;
    return {
      windowHeight: Math.round(contentHeight),
      avgHeight: contentHeight / heights.length,
      gap,
    };
  }

  function getControlsAnchor(container) {
    const dragCtrl = container.closest('[jscontroller="CJc2td"], [data-drag-list-group-key]');
    if (dragCtrl) {
      const next = dragCtrl.nextElementSibling;
      if (next && next.classList.contains('Mvr5Ef')) {
        return next;
      }
      return dragCtrl;
    }
    return container;
  }

  function ensureControls(container, st) {
    let ui = st.ui;
    if (!ui) {
      ui = document.createElement('div');
      ui.className = `${CLASS.ui} ${CLASS.controls}`;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = CLASS.toggle;
      button.addEventListener('click', () => {
        // A drag that ends over the toggle must not expand the topic: the
        // click belongs to the drag, not to a request to see every post.
        if (isDragging || Date.now() - dragEndedAt < 400) return;
        const state = stateByContainer.get(container);
        if (!state) return;
        const wasExpanded = state.expanded;
        // Where the button sits on screen right now. Collapsing shrinks the
        // scroll window, which drags the button (and the page below it) up.
        const anchorY = button.getBoundingClientRect().top;
        setExpanded(container, state, !wasExpanded);
        if (wasExpanded) lockPageToToggle(container, anchorY);
      });

      const textSpan = document.createElement('span');
      textSpan.className = CLASS.toggleText;
      button.appendChild(textSpan);

      const iconWrap = document.createElement('span');
      iconWrap.innerHTML = CHEVRON_SVG;
      button.appendChild(iconWrap.firstElementChild);

      ui.appendChild(button);

      // Shown only while this topic still has posts behind "View more".
      const note = document.createElement('span');
      note.className = 'cpp-loading-note';
      note.textContent = 'Loading more posts…';
      ui.appendChild(note);

      st.ui = ui;
      st.button = button;
    }

    // Classroom can replace the wrapper around the list at drag start,
    // detaching the usual anchor along with our bar. The list itself
    // survives, so fall back to it rather than inserting into a dead tree.
    let anchor = getControlsAnchor(container);
    if (!anchor.isConnected) anchor = container;
    if (!ui.isConnected || ui.previousElementSibling !== anchor) {
      anchor.insertAdjacentElement('afterend', ui);
    }

    // Toggle label: "View all" to expand, "View fewer" to collapse.
    const textLabel = st.expanded ? 'View fewer' : `View all (${st.itemCount})`;
    const textSpan = st.button.querySelector(`.${CLASS.toggleText}`);
    if (textSpan && textSpan.textContent !== textLabel) {
      textSpan.textContent = textLabel;
    }
    st.button.setAttribute('aria-expanded', String(st.expanded));
    st.button.setAttribute(
      'aria-label',
      st.expanded ? 'View fewer posts' : `View all ${st.itemCount} posts`
    );

    // A topic whose posts are still being fetched says so, so a part-loaded
    // topic never looks like its newest posts were deleted.
    ui.classList.toggle('cpp-pending', !!findViewMoreForContainer(container));
  }

  /**
   * Collapsing a topic shrinks its scroll window by thousands of pixels, which
   * yanks the toggle button and everything under it up the page, leaving the
   * user somewhere near the bottom. Re-anchor the window scroll so the button
   * the user just clicked stays exactly where it was on screen.
   */
  function lockPageToToggle(container, anchorY) {
    const st = stateByContainer.get(container);
    const button = st && st.button;
    if (!button) return;

    // Our own last scroll position. If the page moved by anything else (the
    // user scrolled), stop fighting them.
    let expectedY = null;
    const adjust = () => {
      if (!button.isConnected) return;
      if (expectedY !== null && Math.abs(window.scrollY - expectedY) > 2) return;
      const delta = button.getBoundingClientRect().top - anchorY;
      if (Math.abs(delta) >= 1) {
        window.scrollTo({ top: window.scrollY + delta, behavior: 'instant' });
      }
      expectedY = window.scrollY;
    };

    // The height change lands synchronously, but Classroom's own layout can
    // settle a frame or two later, so re-anchor a few times.
    adjust();
    requestAnimationFrame(adjust);
    setTimeout(adjust, 80);
    setTimeout(adjust, 240);
  }

  function setExpanded(container, st, expanded) {
    if (st.expanded === expanded) return;
    st.expanded = expanded;
    if (!expanded) {
      container.classList.remove(CLASS.expanded);
      st.centered = false; // re-align to the latest post in the middle
      if (st.items && st.items.length) applyWindow(container, st.items);
    } else {
      container.classList.add(CLASS.expanded);
      markProgrammaticScroll(container, 250);
      container.scrollTop = 0;
      ensureControls(container, st);
    }
  }

  function teardown(container) {
    container.classList.remove(CLASS.window, CLASS.expanded);
    container.classList.remove('cpp-reversed', 'cpp-reversed-stack');
    for (const child of container.children) {
      if (child.style && child.style.order) child.style.removeProperty('order');
    }
    for (const prop of Object.values(VARS)) container.style.removeProperty(prop);
    const topicNode = topicNodeForContainer(container);
    if (topicNode) {
      for (const btn of topicNode.querySelectorAll('.cpp-native-view-more')) {
        btn.classList.remove('cpp-native-view-more');
      }
    }
    if (openTopicMenu && container.contains(openTopicMenu.anchor)) closeTopicMenu();
    for (const el of container.querySelectorAll(`.${CLASS.moveControls}`)) el.remove();
    for (const el of container.querySelectorAll(`.${CLASS.moveHost}`)) {
      el.classList.remove(CLASS.moveHost, CLASS.moveActive);
    }
    const st = stateByContainer.get(container);
    if (st && st.ui) st.ui.remove();
    if (st && st.heightObserver) st.heightObserver.disconnect();
    stateByContainer.delete(container);
    activeContainers.delete(container);
  }

  function applyWindow(container, items, align = true) {
    let st = stateByContainer.get(container);

    // Mid-load streaming fast-path: the 5-post window is already measured and
    // styled. Skip getBoundingClientRect(), getComputedStyle(), move-overlay
    // creation and draft subtree scans on intermediate batches; the final pass
    // runs them once complete.
    if (
      align === false &&
      st &&
      st.windowHeight > 0 &&
      st.itemCount >= CONFIG.visiblePosts &&
      container.classList.contains(CLASS.window)
    ) {
      const previousScroll = container.scrollTop;
      st.items = items;
      st.itemCount = items.length;
      trackBaseItemHeights(st, items);
      if (isReversed) applySortOrderToContainer(container, items, isReversed);
      ensureControls(container, st);
      if (!st.expanded && container.scrollTop !== previousScroll) {
        markProgrammaticScroll(container, 150);
        container.scrollTop = previousScroll;
      }
      return;
    }

    const rect = container.getBoundingClientRect();
    if (!st) {
      st = {
        expanded: false,
        centered: false,
        /** Set once the user scrolls, clicks or types in this topic. */
        userTouched: false,
        items: [],
        ui: null,
        button: null,
        itemCount: 0,
        /** Height currently applied to the scroll window. */
        windowHeight: 0,
        /** Height the 5-post window naturally needs (post expansion grows past it). */
        baseWindowHeight: 0,
        /** Natural height of each post at the time the window was measured. */
        baseItemHeights: null,
        /** Items currently watched for size changes by the height observer. */
        observedItems: null,
        heightObserver: null,
        heightSyncScheduled: false,
      };
      stateByContainer.set(container, st);
    }

    // Check if topic is collapsed by Google's native accordion or hidden
    const topicNode = container.closest('[data-topic-id]');
    const accordionBtn = topicNode ? topicNode.querySelector('button[jsname="ix0Hvc"]') : null;
    const collapsedByAccordion =
      accordionBtn && accordionBtn.getAttribute('aria-expanded') === 'false';
    const boxless = rect.width === 0 || rect.height === 0;
    // A press on a post is the start of a drag even before the pointer has
    // moved the 5px that sets isDragging. Classroom momentarily boxes the
    // topic out while it lifts the post, and hiding our 56px "View all" bar
    // then shifts every topic under the cursor. Leave the bar alone until the
    // press is over; the next scan decides the real state.
    const dragInProgress = isDragging || !!potentialDrag;

    if (collapsedByAccordion || boxless) {
      if (st.ui && !dragInProgress) st.ui.style.display = 'none';
      // A view Classroom reveals by style alone (entering a class) can be
      // caught by the scan before its box is laid out, just once: the poll has
      // already recorded the new view, so nothing would look at it again and
      // the topic would stay a plain list. One retry covers the frame it takes
      // to get a box. A topic that stays hidden -- another class' view parked
      // in the DOM -- is retried this once and then left alone.
      if (boxless && !st.boxlessRetried) {
        st.boxlessRetried = true;
        scheduleScan(160);
      }
      return;
    }
    st.boxlessRetried = false;
    if (!dragInProgress && st.ui && st.ui.style.display === 'none') {
      st.ui.style.display = '';
    }

    const prevCount = st.itemCount;
    const countChanged = prevCount !== items.length;
    st.items = items;
    st.itemCount = items.length;

    const previousScroll = container.scrollTop;

    // Every post in a managed topic gets the hover overlay; posts in the short
    // topics get theirs from applyMoveControls() during the scan. The overlay
    // moves posts within the whole list, so a single-topic view never gets it.
    if (moveOverlayAllowed()) {
      for (const item of items) ensureMoveControls(item);
    }

    const metrics = measureWindow(items);
    if (!metrics) {
      log('could not measure posts yet');
      return;
    }

    let measuredBase = false;
    if (countChanged || !st.windowHeight) {
      st.baseWindowHeight = metrics.windowHeight;
      st.baseItemHeights = measureItemHeights(items);
      st.windowHeight = metrics.windowHeight;
      measuredBase = true;
    }

    // Posts fetched behind "View more" arrive after the window was measured;
    // their collapsed height becomes their base, so clicking one still grows
    // the window (they were the posts most likely to be clicked, and the ones
    // the growth check used to ignore).
    trackBaseItemHeights(st, items);

    container.classList.add(CLASS.window);
    if (!loadStats.firstWindowAt) loadStats.firstWindowAt = performance.now();
    container.classList.toggle(CLASS.expanded, st.expanded);
    container.style.setProperty(VARS.height, `${Math.round(st.windowHeight)}px`);

    // If the user expands a post inline (e.g. to edit it), grow the window by
    // the same amount so the whole post stays visible.
    observeWindowHeights(container, st, items);
    watchInlineExpansion(container);
    watchUserInteraction(container);
    if (!measuredBase) syncWindowHeight(container);

    // Hide this topic's native View more; the bulk loader handles it.
    hideViewMoreForContainer(container);

    const latestIndex = findLatestPostIndex(items);

    // Apply sort order (normal or reversed)
    applySortOrderToContainer(container, items, isReversed);

    ensureControls(container, st);
    syncMoveControls(container);

    if (st.expanded) return;

    // Finishing a topic always lands on its newest post, whichever position
    // the part-loaded list had: the user's, or one left by scroll anchoring as
    // batches landed. Only a mid-load refresh (align === false) keeps place.
    if (!st.centered || (countChanged && align !== false)) {
      alignLatestPostToMiddle(container, items, latestIndex, isReversed);
      st.centered = true;
    } else if (container.scrollTop !== previousScroll) {
      // Only restore when the position actually drifted (e.g. posts
      // re-rendered). A topic the user has not taken over belongs on its newest
      // post: a re-render resets the list to its start, and restoring that
      // drifted position is what used to leave the newest post out of the
      // middle of the window.
      if (!st.userTouched) {
        alignLatestPostToMiddle(container, items, latestIndex, isReversed);
        st.centered = true;
        return;
      }
      markProgrammaticScroll(container, 150);
      container.scrollTop = previousScroll;
    }

    ensureNewestVisible(container, items, st, latestIndex);
  }

  // --- Scroll window height follows inline post expansion ---

  function measureItemHeights(items) {
    const heights = new Map();
    for (const item of items) heights.set(item, item.getBoundingClientRect().height);
    return heights;
  }

  /**
   * Record the natural height of every post the window is showing, including
   * posts that streamed in after the window was first measured. Growth is
   * measured against these, so a post must be in the map before the user can
   * expand it. Stale entries (posts moved out or replaced) are dropped.
   */
  function trackBaseItemHeights(st, items) {
    if (!st.baseItemHeights) st.baseItemHeights = new Map();
    const present = new Set(items);
    for (const item of Array.from(st.baseItemHeights.keys())) {
      if (!present.has(item)) st.baseItemHeights.delete(item);
    }
    for (const item of items) {
      if (!st.baseItemHeights.has(item)) {
        st.baseItemHeights.set(item, item.getBoundingClientRect().height);
      }
    }
  }

  /**
   * Watch every post in the topic so an inline expansion can be noticed even
   * when it happens without a click we see (e.g. restored edit state).
   */
  function observeWindowHeights(container, st, items) {
    if (typeof ResizeObserver === 'undefined') return;

    if (!st.heightObserver) {
      st.heightObserver = new ResizeObserver(() => scheduleWindowHeightSync(container));
    }
    const ro = st.heightObserver;
    if (st.observedItems) {
      for (const el of st.observedItems) ro.unobserve(el);
    }
    for (const el of items) ro.observe(el);
    st.observedItems = items;
  }

  /**
   * A post expands when the user clicks it (or presses Enter). ResizeObserver
   * covers the layout change, but it is not delivered in every rendering
   * environment, so re-measure shortly after any interaction as well.
   */
  function watchInlineExpansion(container) {
    if (container._cppHeightWatch) return;
    container._cppHeightWatch = true;

    const remeasure = () => syncWindowHeight(container);
    const kick = (event) => {
      // Some Classroom builds finish a drag with a click on the post. Opening
      // the post then would scroll the page and grow the topic under the drag
      // shadow, so a click that belongs to a drag is ignored.
      if (isDragging || Date.now() - dragEndedAt < 400) return;
      remeasure();
      setTimeout(remeasure, 80);
      setTimeout(remeasure, 250);
      setTimeout(remeasure, 600);
      watchPostOpening(container, event && event.target);
    };

    container.addEventListener('click', kick, true);
    container.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter' || e.key === ' ') kick(e);
      },
      true
    );
  }

  /**
   * When a post opens (the height of the post the user clicked grows), bring it
   * to the top of its scroll area and the scroll area to the top of the page,
   * so the whole opened post has room without the user scrolling first.
   *
   * The height check matters: a click that closes a post, opens a menu or
   * follows a link must leave the page where it is.
   */
  function watchPostOpening(container, target) {
    if (!target || target.nodeType !== 1) return;
    // The post is the direct child of the topic list that was clicked in.
    let item = target;
    while (item && item.parentElement !== container) item = item.parentElement;
    if (!item || !container.contains(item)) return;

    const wasHeight = item.getBoundingClientRect().height;
    let done = false;
    const follow = () => {
      if (done || !item.isConnected) return;
      // Layout settles over a few frames while Classroom animates the post.
      if (item.getBoundingClientRect().height <= wasHeight + 20) return;
      done = true;
      revealOpenedPost(container, item);
      holdPostAtTop(container, item);
    };
    setTimeout(follow, 60);
    setTimeout(follow, 200);
    setTimeout(follow, 480);
  }

  /**
   * The post's header row: the title, due date and menu above its contents.
   *
   * Aligning the post's outer box is not the same thing: Classroom wraps it in
   * a card whose own top edge sits above the header, so the header (not the
   * card) is what has to end up at the top of the screen.
   */
  function postHeaderFor(item) {
    return item.querySelector('[jsname="tdoU3e"]') || item.firstElementChild || item;
  }

  /** Clear space left above the post when it is brought to the top. */
  const POST_TOP_GAP = 12;

  /** The nearest fixed/sticky box pinned to the top that contains this node. */
  function pinnedTopBox(el) {
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.position !== 'fixed' && style.position !== 'sticky') continue;
      const rect = node.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > 0 && rect.top <= 1) return node;
    }
    return null;
  }

  /**
   * How much of the viewport top is covered by Classroom's own chrome.
   *
   * The markup of that chrome is not stable, so walk down the page at the
   * post's own horizontal position and see how far the painted overlay reaches:
   * everything above the first non-pinned element is app bar and menu. Aligning
   * a post to y=0 put its header underneath all of it.
   */
  function pageTopInset(x) {
    const limit = Math.min(window.innerHeight / 2, 360);
    let inset = 0;
    for (let y = 1; y < limit; y += 4) {
      const el = document.elementFromPoint(x, y);
      const box = el && pinnedTopBox(el);
      if (!box) break;
      inset = Math.max(inset, box.getBoundingClientRect().bottom, y);
    }
    return Math.round(inset);
  }

  /** Every ancestor that scrolls vertically, innermost first. */
  function scrollableAncestors(el) {
    const scrollers = [];
    for (let node = el.parentElement; node; node = node.parentElement) {
      const overflow = getComputedStyle(node).overflowY;
      if (/(auto|scroll|overlay)/.test(overflow) && node.scrollHeight > node.clientHeight + 1) {
        scrollers.push(node);
      }
    }
    return scrollers;
  }

  /**
   * Put a post's header at the top of its scroll area and of the page.
   *
   * The innermost scroller takes as much of the offset as it can; whichever
   * scroller is clamped at its end leaves the rest to the next one out, and the
   * page takes the remainder. Returns the header for the caller to watch.
   */
  function alignPostHeader(item) {
    const header = postHeaderFor(item);
    for (const scroller of scrollableAncestors(item)) {
      const delta = header.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      if (Math.abs(delta) < 1) continue;
      markProgrammaticScroll(scroller, 1500);
      scroller.scrollTop = Math.max(0, Math.round(scroller.scrollTop + delta));
    }
    // Land the header just below Classroom's chrome (or at the top when there
    // is none), never flush against the viewport edge.
    const headerRect = header.getBoundingClientRect();
    const probeX = Math.max(
      1,
      Math.min(window.innerWidth - 1, headerRect.left + Math.min(headerRect.width / 2, 60))
    );
    const target = pageTopInset(probeX) + POST_TOP_GAP;
    const pageDelta = header.getBoundingClientRect().top - target;
    if (Math.abs(pageDelta) > 1) {
      window.scrollBy({ top: pageDelta, behavior: 'instant' });
    }
    // The page may already be at an end (the topic's window can start above the
    // app bar). Take the rest out of the post's own scroll area, scrolling it
    // up so the header moves down clear of the chrome.
    const remaining = header.getBoundingClientRect().top - target;
    const inner = scrollableAncestors(item)[0];
    if (Math.abs(remaining) > 1 && inner) {
      markProgrammaticScroll(inner, 1500);
      inner.scrollTop = Math.max(0, Math.round(inner.scrollTop + remaining));
    }
    return header;
  }

  /** Put an opened post at the top of its scroll area and of the page. */
  function revealOpenedPost(container, item) {
    // "View all" already shows every post; there is no window to scroll.
    const st = stateByContainer.get(container);
    if (st && st.expanded) return;
    // The user just chose where to read; do not re-centre the topic on its
    // newest post when the rest of its posts finish loading.
    if (st) st.userTouched = true;

    // Grow the window first: scrolling to the header before the extra height
    // exists would clamp at the old maximum and leave it part-way down.
    if (container.classList.contains(CLASS.window)) syncWindowHeight(container);
    alignPostHeader(item);
  }

  /**
   * Keep the opened post's header at the top of the page while it settles.
   *
   * Opening a post focuses its editor, and the browser then scrolls that
   * content into view — after our alignment — which leaves the header above the
   * top edge and the post's contents at the top instead. Re-anchor for a short
   * while, until the user does anything themselves.
   */
  function holdPostAtTop(container, item) {
    const expandedHeight = item.getBoundingClientRect().height;
    const startedAt = performance.now();
    let stopped = false;

    const stop = () => {
      stopped = true;
      cleanup();
    };
    const cleanup = () => {
      window.removeEventListener('wheel', stop, true);
      window.removeEventListener('touchstart', stop, true);
      window.removeEventListener('pointerdown', stop, true);
      window.removeEventListener('keydown', stop, true);
    };

    window.addEventListener('wheel', stop, { capture: true, passive: true });
    window.addEventListener('touchstart', stop, { capture: true, passive: true });
    window.addEventListener('pointerdown', stop, true);
    window.addEventListener('keydown', stop, true);

    const tick = () => {
      if (stopped) return;
      if (!item.isConnected || item.getBoundingClientRect().height < expandedHeight - 20) {
        cleanup();
        return;
      }

      alignPostHeader(item);

      if (performance.now() - startedAt < 4000) setTimeout(tick, 100);
      else cleanup();
    };
    tick();
  }

  /**
   * Notice the user taking a topic over. A topic they have scrolled, clicked or
   * typed in keeps its position when more posts arrive; the ones they have not
   * touched are scrolled to the true newest post once their load completes.
   */
  function watchUserInteraction(container) {
    if (container._cppUserWatch) return;
    container._cppUserWatch = true;

    const mark = () => {
      // Our own alignment scrolls are not the user taking over.
      if (Date.now() < (container._cppIgnoreScrollUntil || 0)) return;
      const st = stateByContainer.get(container);
      if (st) st.userTouched = true;
    };

    container.addEventListener('pointerdown', mark, true);
    container.addEventListener('wheel', mark, { capture: true, passive: true });
    container.addEventListener('touchstart', mark, { capture: true, passive: true });
    container.addEventListener('keydown', mark, true);
    // No 'scroll' listener: Chrome's scroll anchoring and our own alignment
    // both fire it while a topic loads, which used to look like the user
    // taking the topic over. Real gestures (pointer, wheel, touch, key) above
    // still count.
  }

  function scheduleWindowHeightSync(container) {
    const st = stateByContainer.get(container);
    if (!st || st.heightSyncScheduled) return;
    st.heightSyncScheduled = true;
    const run = () => syncWindowHeight(container);
    requestAnimationFrame(run);
    setTimeout(run, 60);
  }

  function syncWindowHeight(container) {
    const st = stateByContainer.get(container);
    if (!st) return;
    st.heightSyncScheduled = false;
    if (st.expanded || !st.items || !st.windowHeight || !st.baseItemHeights || !st.baseWindowHeight) {
      return;
    }

    // Grow by however much the posts currently exceed their natural height,
    // so an expanded post is fully visible and a collapsed one gives the
    // space back.
    let growth = 0;
    for (const [item, height] of measureItemHeights(st.items)) {
      const base = st.baseItemHeights.get(item);
      if (typeof base === 'number' && height > base + 0.5) growth += height - base;
    }

    const target = st.baseWindowHeight + growth;
    if (Math.abs(target - st.windowHeight) < 0.5) return;

    st.windowHeight = target;
    container.style.setProperty(VARS.height, `${Math.round(target)}px`);
  }

  // --- Drag & Drop Enhancements ---

  let isDragging = false;
  /** When the last post drag ended, so its trailing click is not a real one. */
  let dragEndedAt = 0;
  let potentialDrag = null;
  let dragControlsWatch = null;

  /**
   * Classroom rebuilds the wrapper around a topic as it lifts a post, which
   * drops our "View all" bar out of the page. The bar's 56px then disappears
   * and every topic below jumps up under the drag shadow. Re-insert it as soon
   * as the removal happens; putting the bar back does not touch the scroll
   * window or the page scroll.
   */
  function restoreDragControls() {
    if (!isDragging && !potentialDrag) {
      stopDragControlsWatch();
      return;
    }
    for (const container of activeContainers) {
      const st = stateByContainer.get(container);
      if (!st || !st.ui || st.ui.isConnected || !container.isConnected) continue;
      ensureControls(container, st);
    }
  }

  function startDragControlsWatch() {
    if (dragControlsWatch) return;
    dragControlsWatch = new MutationObserver(restoreDragControls);
    dragControlsWatch.observe(document.body, { childList: true, subtree: true });
    restoreDragControls();
  }

  function stopDragControlsWatch() {
    if (!dragControlsWatch) return;
    dragControlsWatch.disconnect();
    dragControlsWatch = null;
  }

  // Dragging past the visible posts opens the topic's "View all" view. A
  // collapsed window hides the rest of the topic, which also leaves Google's
  // native drop line stuck at the window edge; showing every post puts them all
  // in the drag's own layout so the line can move through them.
  const DRAG_EXPAND_EDGE = 40;
  let dragExpanded = false;

  function resetDragExpansion() {
    dragExpanded = false;
  }

  function maybeExpandTopicForDrag(x, y) {
    if (!isDragging || dragExpanded) return;
    const container = potentialDrag && potentialDrag.container;
    if (!container || !container.isConnected) return;
    if (!container.classList.contains(CLASS.window) || container.classList.contains(CLASS.expanded)) {
      return;
    }
    const rect = container.getBoundingClientRect();
    if (rect.height <= 0) return;
    const edge = Math.min(DRAG_EXPAND_EDGE, rect.height / 3);
    const sideMargin = 24;
    if (x < rect.left - sideMargin || x > rect.right + sideMargin) return;
    const nearTop = y >= rect.top - 12 && y < rect.top + edge;
    const nearBottom = y > rect.bottom - edge && y <= rect.bottom + 12;
    if (!nearTop && !nearBottom) return;
    const st = stateByContainer.get(container);
    if (!st || st.expanded) return;
    dragExpanded = true;
    setExpanded(container, st, true);
    log('Post drag opened View all');
  }

  function setupGlobalDragHandlers() {
    if (window._cppGlobalDragAttached) return;
    window._cppGlobalDragAttached = true;

    // Track mousedown on post cards or drag handles (Google Classroom uses mousedown:RlITDf on div.jWCzBe)
    document.addEventListener(
      'mousedown',
      (e) => {
        if (e.button !== 0) return;
        const target = e.target;
        // Do not block post card itself (Google Classroom assigns role="button" to post rows)
        if (target.closest('button, a, input, textarea, select, [role="menuitem"], .cpp-ui, [data-is-tooltip-wrapper="true"]')) {
          return;
        }

        const item = target.closest('li[data-stream-item-id], [data-stream-item-id], li.tfGBod, [role="listitem"]');
        if (item) {
          resetDragExpansion();
          potentialDrag = {
            startX: e.clientX,
            startY: e.clientY,
            container: item.closest('.cpp-scroll-window'),
          };
          startDragControlsWatch();
        }
      },
      true
    );

    document.addEventListener(
      'mousemove',
      (e) => {
        if (!potentialDrag) return;

        if (!isDragging) {
          const dx = e.clientX - potentialDrag.startX;
          const dy = e.clientY - potentialDrag.startY;
          if (Math.hypot(dx, dy) > 5) {
            isDragging = true;
            document.body.classList.add('cpp-dragging-active');
            startDragControlsWatch();
            log('Post drag started');
            // Leave the page layout alone until the pointer reaches the
            // window edge. Classroom places its drag shadow in page
            // coordinates, so expanding early would move the post but not the
            // shadow; at the edge, opening View all is what lets the native
            // drop line travel through the rest of the topic.
          }
        }
        if (isDragging) maybeExpandTopicForDrag(e.clientX, e.clientY);
      },
      true
    );

    const finishDrag = () => {
      if (!potentialDrag && !isDragging) return;
      potentialDrag = null;
      resetDragExpansion();

      if (isDragging) {
        log('Post drag ended');
        dragEndedAt = Date.now();

        // Let Google Classroom's drop handler and DOM mutation settle before re-scanning
        setTimeout(() => {
          isDragging = false;
          document.body.classList.remove('cpp-dragging-active');
          stopDragControlsWatch();
          flushPendingPostSearch();
          scheduleScan(80);
        }, 300);
      } else {
        stopDragControlsWatch();
      }
    };

    document.addEventListener('mouseup', finishDrag, true);
    document.addEventListener('pointerup', finishDrag, true);
    document.addEventListener('dragend', finishDrag, true);
  }

  // --- Per-post move controls (up / topic / down) ---
  //
  // Dragging a post is fiddly, so every post on the Classwork page carries a small
  // overlay that fades in while the post is hovered or focused: an up arrow, a
  // dot that opens the topic picker, and a down arrow. A move happens inside the
  // topic's own post list, one step through the order the user sees — with
  // Reverse order on, "up" is one step earlier on screen.

  /**
   * Every post list this page has, managed or not, so the arrows also work in
   * topics that are too small to need a scroll window.
   */
  let postLists = new Map();

  /**
   * Topic lists seen with posts in them at some point. collectGroups() drops a
   * list the moment it is empty, which used to make the topic vanish from the
   * picker as soon as its last post was moved out.
   */
  let knownTopicLists = new Set();

  /** The post list a post currently lives in, if any. */
  function postListForItem(item) {
    const parent = item && item.parentElement;
    if (!parent) return null;
    if (stateByContainer.has(parent) || postLists.has(parent)) return parent;
    for (const container of activeContainers) {
      if (container.contains(item)) return container;
    }
    for (const container of postLists.keys()) {
      if (container.contains(item)) return container;
    }
    return null;
  }

  /** The posts of a list in DOM order; our own chrome is never a post. */
  function containerItems(container) {
    return Array.from(container.children).filter(
      (child) => !child.classList.contains(CLASS.ui)
    );
  }

  /** The post whose controls are on screen, so they can follow it when it moves. */
  let hoveredMoveItem = null;
  /** Where the pointer was last seen, used to prove a post is still hovered. */
  let pointerPos = null;

  /**
   * Place a post's controls beside it.
   *
   * The controls are position: fixed so a topic's scroll window can never clip
   * them and they never take part in layout: they are placed here, in the empty
   * space left of the post's own box, and follow a post that scrolls. The dot
   * ends up on the post header's vertical midpoint.
   */
  function positionMoveControls(item, controls) {
    const box = item.getBoundingClientRect();
    if (!box.width && !box.height) return;
    const width = controls.offsetWidth || 28;
    controls.style.left = `${box.left - width}px`;
    controls.style.top = `${box.top + MOVE_TOP}px`;
  }

  function activateMoveControls(item, controls) {
    hoveredMoveItem = item;
    item.classList.add(CLASS.moveActive);
    positionMoveControls(item, controls);
  }

  function deactivateMoveControls(item) {
    if (!item) return;
    item.classList.remove(CLASS.moveActive);
    if (hoveredMoveItem === item) hoveredMoveItem = null;
  }

  function pointInBox(box) {
    return (
      !!pointerPos &&
      pointerPos.x >= box.left &&
      pointerPos.x <= box.right &&
      pointerPos.y >= box.top &&
      pointerPos.y <= box.bottom
    );
  }

  /**
   * Hide the controls unless the pointer is really still on the post (or on the
   * overlay itself).
   *
   * CSS :hover is not enough: Chrome keeps a stale hover state through a click,
   * an inline expansion or a scroll, which left the overlay stuck on screen
   * after a post was clicked. The pointer position is checked instead, whenever
   * anything may have moved underneath it.
   */
  function verifyHoveredMoveItem() {
    const item = hoveredMoveItem;
    if (!item) return;
    const controls = moveControlsFor(item);
    if (!item.isConnected || !controls) {
      deactivateMoveControls(item);
      return;
    }
    const onPost = pointInBox(item.getBoundingClientRect());
    const onOverlay = pointInBox(controls.getBoundingClientRect());
    if (!onPost && !onOverlay) {
      deactivateMoveControls(item);
      return;
    }
    positionMoveControls(item, controls);
  }

  document.addEventListener(
    'pointermove',
    (e) => {
      pointerPos = { x: e.clientX, y: e.clientY };
    },
    true
  );
  // A click can expand a post or scroll the page, after which Chrome does not
  // always refresh :hover: re-check once the click has been handled.
  document.addEventListener(
    'pointerdown',
    () => {
      setTimeout(verifyHoveredMoveItem, 0);
      setTimeout(verifyHoveredMoveItem, 260);
    },
    true
  );
  window.addEventListener('scroll', verifyHoveredMoveItem, true);
  window.addEventListener('resize', verifyHoveredMoveItem);
  window.addEventListener('blur', () => deactivateMoveControls(hoveredMoveItem));
  document.addEventListener('pointerleave', () => deactivateMoveControls(hoveredMoveItem));

  function moveControlsFor(item) {
    for (const child of item.children) {
      if (child.classList.contains(CLASS.moveControls)) return child;
    }
    return null;
  }

  function ensureMoveControls(item) {
    if (moveControlsFor(item)) return;

    // Nothing about the post's own box is touched: the overlay is fixed and
    // placed beside it, so the page's CSS layout stays exactly as Classroom
    // built it (no containing block, padding or position changes).
    item.classList.add(CLASS.moveHost);

    const controls = document.createElement('div');
    controls.className = `${CLASS.ui} ${CLASS.moveControls}`;
    controls.style.setProperty('--cpp-theme', courseThemeColor());
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', 'Move this post');
    // Keep the overlay out of Classroom's (and our own) drag gesture.
    controls.addEventListener('mousedown', (e) => e.stopPropagation());

    const up = document.createElement('button');
    up.type = 'button';
    up.className = `${CLASS.moveBtn} ${CLASS.moveUp}`;
    up.innerHTML = MOVE_ICON.up;
    up.setAttribute('aria-label', 'Move post up');
    up.title = 'Move up';
    up.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      movePostByOne(item, -1);
    });

    const topic = document.createElement('button');
    topic.type = 'button';
    topic.className = `${CLASS.moveBtn} ${CLASS.moveTopic}`;
    topic.innerHTML = MOVE_ICON.dot;
    topic.setAttribute('aria-label', 'Move post to another topic');
    topic.setAttribute('aria-haspopup', 'menu');
    topic.setAttribute('aria-expanded', 'false');
    topic.title = 'Move to topic';
    topic.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleTopicMenu(item, topic);
    });

    const down = document.createElement('button');
    down.type = 'button';
    down.className = `${CLASS.moveBtn} ${CLASS.moveDown}`;
    down.innerHTML = MOVE_ICON.down;
    down.setAttribute('aria-label', 'Move post down');
    down.title = 'Move down';
    down.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      movePostByOne(item, 1);
    });

    controls.appendChild(up);
    controls.appendChild(topic);
    controls.appendChild(down);
    item.appendChild(controls);

    item.addEventListener('pointerenter', (e) => {
      // A drag whose mouseup never arrived (the button was released outside the
      // page) would otherwise keep every overlay suppressed for good.
      if (!e.buttons) {
        potentialDrag = null;
        document.body.classList.remove('cpp-dragging-active');
        resetDragExpansion();
        if (isDragging) {
          isDragging = false;
          dragEndedAt = Date.now();
          flushPendingPostSearch();
          scheduleScan(80);
        }
        stopDragControlsWatch();
      }
      pointerPos = { x: e.clientX, y: e.clientY };
      activateMoveControls(item, controls);
    });
    item.addEventListener('pointerleave', () => deactivateMoveControls(item));
    // Keyboard users reach the controls by tabbing; keep the overlay beside the
    // post while focus is inside it.
    controls.addEventListener('focusin', () => positionMoveControls(item, controls));
  }

  function removeMoveControls(item) {
    const controls = moveControlsFor(item);
    if (controls) controls.remove();
    item.classList.remove(CLASS.moveHost, CLASS.moveActive);
    if (hoveredMoveItem === item) hoveredMoveItem = null;
  }

  /** Drop overlays left on posts that no longer belong to a known post list. */
  function pruneMoveControls() {
    for (const controls of document.querySelectorAll(`.${CLASS.moveControls}`)) {
      const post = controls.parentElement;
      if (post && post.parentElement && postLists.has(post.parentElement)) continue;
      if (post) removeMoveControls(post);
      else controls.remove();
    }
  }

  /** Remove every overlay on the page: leaving Classwork, or switching it off. */
  function removeAllMoveControls() {
    for (const el of document.querySelectorAll(`.${CLASS.moveControls}`)) el.remove();
    for (const el of document.querySelectorAll(`.${CLASS.moveHost}`)) {
      el.classList.remove(CLASS.moveHost, CLASS.moveActive);
    }
    hoveredMoveItem = null;
    postLists = new Map();
    knownTopicLists = new Set();
  }

  /**
   * The move overlay belongs to the All topics view: moving within a topic or
   * into another one is a whole-list action, and the single-topic view is too
   * narrow for it.
   */
  function moveOverlayAllowed() {
    return moveOverlayEnabled && isAllTopicsSelected();
  }

  /** Give every visible post its overlay, and keep the arrows in sync. */
  function applyMoveControls(groups) {
    postLists = new Map();
    for (const [container, items] of groups) {
      const live = containerItems(container);
      if (!live.length) continue;
      knownTopicLists.add(container);
      postLists.set(container, live);
      // A collapsed or parked topic has no box on screen: it gets its overlays
      // once it is visible again, so nothing is added to a hidden copy.
      if (!container.getClientRects().length) continue;
      for (const item of live) ensureMoveControls(item);
    }
    for (const container of Array.from(knownTopicLists)) {
      if (!container.isConnected) knownTopicLists.delete(container);
    }
    pruneMoveControls();
    for (const container of postLists.keys()) syncMoveControls(container);
  }

  /**
   * The arrows wrap, so both stay usable whenever a topic has something to
   * move; only a lone post has nowhere to go.
   */
  function syncMoveControls(container) {
    const color = courseThemeColor();
    const movable = containerItems(container).length > 1;
    for (const controls of container.querySelectorAll(`.${CLASS.moveControls}`)) {
      controls.style.setProperty('--cpp-theme', color);
      const up = controls.querySelector(`.${CLASS.moveUp}`);
      const down = controls.querySelector(`.${CLASS.moveDown}`);
      if (up) up.disabled = !movable;
      if (down) down.disabled = !movable;
    }
  }

  /** Re-apply everything that depends on the order of a topic's posts. */
  function afterPostMove(container) {
    const st = stateByContainer.get(container);
    const items = containerItems(container);
    if (st) {
      st.items = items;
      st.itemCount = items.length;
      // Let the next scan re-measure the window: the posts may differ in height.
      st.windowHeight = 0;
      observeWindowHeights(container, st, items);
      if (st.ui) ensureControls(container, st);
    }
    // Also outside a scroll window: `order` has to follow the posts that moved.
    applySortOrderToContainer(container, items, isReversed);
    syncMoveControls(container);
    // The post just jumped, so the overlay's spot moved with it.
    verifyHoveredMoveItem();
    scheduleScan(120);
  }

  function prefersReducedMotion() {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_) {
      return false;
    }
  }

  /** Where every post in a topic sits right now, for the slide animation. */
  function postRects(container) {
    const rects = new Map();
    for (const el of containerItems(container)) rects.set(el, el.getBoundingClientRect());
    return rects;
  }

  /**
   * Slide every post from where it was to where it is now (FLIP).
   *
   * A post that wrapped around the end of the topic is faded back in from the
   * direction it was heading: gliding it across the whole list would look like
   * a glitch and pull the eye away from the post that actually moved.
   */
  function animatePostMove(container, item, before, after, wrapped, delta) {
    if (prefersReducedMotion()) return;
    const timing = { duration: MOVE_ANIM_MS, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)' };
    for (const el of containerItems(container)) {
      const from = before.get(el);
      const to = after.get(el);
      if (!from || !to) continue;
      if (el === item && wrapped) {
        // Down wraps to the top, so it re-enters from above, and vice versa.
        const enterFrom = delta > 0 ? -20 : 20;
        el.animate(
          [
            { opacity: 0, transform: `translateY(${enterFrom}px) scale(0.97)` },
            { opacity: 1, transform: 'none' },
          ],
          timing
        );
        continue;
      }
      const dy = from.top - to.top;
      if (Math.abs(dy) < 1) continue;
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], timing);
    }
  }

  /**
   * Move a post one step through the order shown: -1 up, +1 down.
   *
   * The ends wrap, so the down arrow on the last post sends it to the top of
   * the topic and the up arrow on the first sends it to the bottom.
   */
  function movePostByOne(item, delta) {
    const container = postListForItem(item);
    if (!container || !delta) return;
    const items = containerItems(container);
    if (items.length < 2) return;
    const visual = isReversed ? items.slice().reverse() : items;
    const index = visual.indexOf(item);
    if (index < 0) return;

    let target = index + delta;
    const wrapped = target < 0 || target >= visual.length;
    if (target < 0) target = visual.length - 1;
    else if (target >= visual.length) target = 0;
    const anchor = visual[target];
    if (!anchor || anchor === item) return;

    // Reverse order is a CSS `order` flip, so "next on screen" is "earlier in
    // the DOM" while it is on.
    const towardsStart = target < index;
    const insertBeforeAnchor = isReversed ? !towardsStart : towardsStart;

    const before = postRects(container);
    if (insertBeforeAnchor) container.insertBefore(item, anchor);
    else container.insertBefore(item, anchor.nextSibling);
    const after = postRects(container);

    afterPostMove(container);
    animatePostMove(container, item, before, after, wrapped, delta);
  }

  const TOPIC_HEADING_SELECTOR = 'h2, [role="heading"][aria-level="2"], [jsname="K3jAGe"]';

  function cleanTopicLabel(text) {
    return String(text || '')
      .replace(/\s+/g, ' ')
      .trim()
      // The header sometimes carries the post count next to the title.
      .replace(/\s*[\u00b7\u2022|\u2013-]?\s*\d+\s+(?:post|assignment|material|question|item)s?$/i, '')
      .trim();
  }

  /**
   * The topic title the page shows above a post list.
   *
   * Taking "the first heading in the closest section" picked the wrong heading
   * on Classroom's nested markup, so the picker offered names that were not on
   * the page. The title that belongs to a list is the nearest heading *before*
   * it that lives inside the same topic wrapper.
   */
  function topicNameFor(container) {
    let heading = null;
    const wrapper = container.closest('[data-topic-id], section, [role="region"]');
    if (wrapper) {
      for (const el of wrapper.querySelectorAll(TOPIC_HEADING_SELECTOR)) {
        // Only headings above the list belong to it: a nested topic's heading
        // comes after its parent's list.
        if (el.compareDocumentPosition(container) & Node.DOCUMENT_POSITION_FOLLOWING) {
          heading = el;
        }
      }
    } else {
      // A list without a topic wrapper: walk up looking for the heading right
      // above it, stopping at anything that belongs to another topic.
      const stop = getMainElement();
      let node = container;
      while (node && node !== stop && !heading) {
        let sibling = node.previousElementSibling;
        while (sibling) {
          if (sibling.matches('ol, [role="list"]') || sibling.querySelector('ol, [role="list"]')) {
            break;
          }
          const found = sibling.matches(TOPIC_HEADING_SELECTOR)
            ? sibling
            : sibling.querySelector(TOPIC_HEADING_SELECTOR);
          if (found) {
            heading = found;
            break;
          }
          sibling = sibling.previousElementSibling;
        }
        node = node.parentElement;
      }
    }
    const name = cleanTopicLabel(heading && heading.textContent);
    return name || 'Untitled topic';
  }

  /**
   * Whether a topic counts as somewhere a post can go.
   *
   * An emptied topic list no longer has a box of its own, so its wrapper — the
   * section that still holds the heading — decides. A collapsed topic, or
   * another class' copy parked in the DOM, has no box either and stays out.
   */
  function topicIsOnPage(container) {
    if (!container.isConnected) return false;
    if (container.getClientRects().length) return true;
    if (!containerItems(container).length) {
      try {
        if (getComputedStyle(container).display === 'none') return false;
      } catch (_) {
        return false;
      }
    }
    const wrapper = container.closest('[data-topic-id], section, [role="region"]');
    return !!(wrapper && wrapper.getClientRects().length) || container.offsetParent !== null;
  }

  /** Document order, so the picker matches the order the topics appear in. */
  function byPageOrder(a, b) {
    if (a === b) return 0;
    const relation = a.compareDocumentPosition(b);
    if (relation & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (relation & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  }

  /** Every topic a post could be moved into, including ones that are now empty. */
  function topicTargets() {
    const targets = [];
    const containers = new Set();
    for (const container of postLists.keys()) containers.add(container);
    for (const container of knownTopicLists) containers.add(container);
    for (const container of collectGroups(getMainElement()).keys()) containers.add(container);
    // Sorted rather than listed in discovery order: an emptied topic drops out
    // of the scan, and appending it at the end would reshuffle the menu.
    const ordered = Array.from(containers).filter((c) => c.isConnected).sort(byPageOrder);
    for (const container of ordered) {
      if (!topicIsOnPage(container)) continue;
      targets.push({ container, name: topicNameFor(container) });
    }
    return targets;
  }

  /** Append a post to another topic and keep both topics in shape. */
  function movePostToTopic(item, targetContainer) {
    const source = postListForItem(item);
    if (!targetContainer || !source || targetContainer === source) return false;
    targetContainer.appendChild(item);
    afterPostMove(source);
    afterPostMove(targetContainer);
    revealPostInContainer(targetContainer, item);
    return true;
  }

  /** Scroll a topic's window just enough to show the post that moved into it. */
  function revealPostInContainer(container, item) {
    const box = container.getBoundingClientRect();
    const rect = item.getBoundingClientRect();
    if (rect.height === 0 || box.height === 0) return;
    if (rect.top < box.top) container.scrollTop += rect.top - box.top;
    else if (rect.bottom > box.bottom) container.scrollTop += rect.bottom - box.bottom;
  }

  // --- Topic picker opened by the dot ---

  let openTopicMenu = null;

  function positionTopicMenu(menu, anchor) {
    const anchorRect = anchor.getBoundingClientRect();
    const size = menu.getBoundingClientRect();
    const margin = 8;
    // The controls sit on the left edge of the post, so the menu opens to their
    // right and only flips left when there is no room.
    let left = anchorRect.right + margin;
    if (left + size.width > window.innerWidth - margin) {
      left = Math.max(margin, anchorRect.left - margin - size.width);
    }
    let top = anchorRect.top + anchorRect.height / 2 - size.height / 2;
    top = Math.max(margin, Math.min(top, window.innerHeight - margin - size.height));
    menu.style.left = `${Math.round(Math.max(margin, left))}px`;
    menu.style.top = `${Math.round(top)}px`;
  }

  function onTopicMenuOutside(event) {
    if (!openTopicMenu) return;
    if (openTopicMenu.menu.contains(event.target)) return;
    if (openTopicMenu.anchor.contains(event.target)) return;
    closeTopicMenu();
  }

  function onTopicMenuKey(event) {
    if (event.key === 'Escape') closeTopicMenu();
  }

  function closeTopicMenu() {
    if (!openTopicMenu) return;
    const { anchor, menu } = openTopicMenu;
    openTopicMenu = null;
    document.removeEventListener('mousedown', onTopicMenuOutside, true);
    document.removeEventListener('keydown', onTopicMenuKey, true);
    window.removeEventListener('scroll', closeTopicMenu, true);
    window.removeEventListener('resize', closeTopicMenu);
    if (anchor && anchor.isConnected) anchor.setAttribute('aria-expanded', 'false');
    menu.remove();
  }

  function toggleTopicMenu(item, anchor) {
    if (openTopicMenu && openTopicMenu.anchor === anchor) {
      closeTopicMenu();
      return;
    }
    closeTopicMenu();

    const current = postListForItem(item);
    const menu = document.createElement('div');
    menu.className = `${CLASS.ui} ${CLASS.topicMenu}`;
    menu.style.setProperty('--cpp-theme', courseThemeColor());
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Move post to topic');

    const title = document.createElement('div');
    title.className = CLASS.topicMenuTitle;
    title.textContent = 'Move to topic';
    menu.appendChild(title);

    let choices = 0;
    for (const { container, name } of topicTargets()) {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = CLASS.topicOption;
      option.setAttribute('role', 'menuitem');
      option.textContent = name;
      if (container === current) {
        option.classList.add(CLASS.topicCurrent);
        option.setAttribute('aria-current', 'true');
        option.disabled = true;
      } else {
        choices++;
        option.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeTopicMenu();
          movePostToTopic(item, container);
        });
      }
      menu.appendChild(option);
    }

    if (choices === 0) {
      const empty = document.createElement('div');
      empty.className = CLASS.topicMenuEmpty;
      empty.textContent = 'No other topics on this page';
      menu.appendChild(empty);
    }

    (document.body || document.documentElement).appendChild(menu);
    positionTopicMenu(menu, anchor);
    anchor.setAttribute('aria-expanded', 'true');
    openTopicMenu = { anchor, menu };

    document.addEventListener('mousedown', onTopicMenuOutside, true);
    document.addEventListener('keydown', onTopicMenuKey, true);
    window.addEventListener('scroll', closeTopicMenu, true);
    window.addEventListener('resize', closeTopicMenu);

    const first = menu.querySelector(`.${CLASS.topicOption}:not([disabled])`);
    if (first) {
      try {
        first.focus({ preventScroll: true });
      } catch (_) {
        first.focus();
      }
    }
  }

  // --- Sort Order (Reverse All Topics) ---

  // Looking for "Collapse all" walks every button on the page, so the result is
  // cached for a few seconds per view instead of on every scan.
  let collapseBtnCache = null;
  let collapseBtnCacheAt = 0;
  let collapseBtnCachePath = '';

  function findCollapseAllButton() {
    const now = Date.now();
    if (
      collapseBtnCache &&
      collapseBtnCache.isConnected &&
      collapseBtnCachePath === location.pathname &&
      now - collapseBtnCacheAt < 5000
    ) {
      return collapseBtnCache;
    }
    const found = findCollapseAllButtonUncached();
    collapseBtnCache = found;
    collapseBtnCacheAt = now;
    collapseBtnCachePath = location.pathname;
    return found;
  }

  function findCollapseAllButtonUncached() {
    const allBtns = document.querySelectorAll('button, [role="button"]');
    for (const btn of allBtns) {
      if (
        btn.id === 'cpp-sort-toggle' ||
        btn.id === 'cpp-collapse-toggle' ||
        btn.closest(`.${CLASS.ui}`)
      ) {
        continue;
      }
      const label = (btn.getAttribute('aria-label') || '').toLowerCase();
      const text = (btn.textContent || '').toLowerCase();
      if (
        label.includes('collapse all') || label.includes('expand all') ||
        text.includes('collapse all') || text.includes('expand all') ||
        text.includes('tout réduire') || text.includes('tout développer')
      ) {
        // Classroom parks previously visited classes' views — and their
        // toolbars — in the DOM, ahead of the class on screen. Anchoring to one
        // of those put our button inside a hidden subtree, so it only appeared
        // after a page reload. Only a control with a box on screen counts.
        if (btn.getClientRects().length) return btn;
      }
    }

    // Fallback: look near the first topic heading/section
    const main = getMainElement();
    const firstTopic = main.querySelector('[data-topic-id], section, h2');
    if (firstTopic && firstTopic.parentElement) {
      const candidateBtn = firstTopic.parentElement.querySelector('button');
      if (
        candidateBtn &&
        candidateBtn.id !== 'cpp-sort-toggle' &&
        candidateBtn.id !== 'cpp-collapse-toggle' &&
        !candidateBtn.closest(`.${CLASS.ui}`) &&
        candidateBtn.getClientRects().length
      ) {
        return candidateBtn;
      }
    }

    return null;
  }

  /** Box properties mirrored from Google's "Collapse all" button. */
  const MIRRORED_STYLE_PROPS = [
    'alignItems', 'backgroundImage', 'backgroundColor', 'borderBottomColor',
    'borderBottomLeftRadius', 'borderBottomRightRadius', 'borderBottomStyle',
    'borderBottomWidth', 'borderLeftColor', 'borderLeftStyle', 'borderLeftWidth',
    'borderRightColor', 'borderRightStyle', 'borderRightWidth', 'borderTopColor',
    'borderTopLeftRadius', 'borderTopRightRadius', 'borderTopStyle', 'borderTopWidth',
    'boxSizing', 'boxShadow', 'fontFamily', 'fontSize',
    'fontWeight', 'gap', 'height', 'justifyContent', 'letterSpacing', 'lineHeight',
    'maxHeight', 'minHeight', 'minWidth', 'paddingBottom', 'paddingLeft',
    'paddingRight', 'paddingTop', 'textTransform', 'verticalAlign', 'whiteSpace',
  ];

  /** Text properties mirrored from the element that renders Google's label. */
  const MIRRORED_TEXT_PROPS = [
    'color', 'fontFamily', 'fontSize', 'fontStyle', 'fontWeight',
    'letterSpacing', 'lineHeight', 'textTransform',
  ];

  /**
   * The element that actually renders a control's label text. Google wraps the
   * "Collapse all" label in its own <span> that carries the real typography, so
   * the button's own computed font can differ from the glyphs on screen.
   *
   * Only rendered elements count. Classroom keeps a hidden copy of the label
   * inside the same button (its tooltip), and a tooltip's colour is nothing
   * like the label's — copying it made our text and icon invisible.
   */
  function findLabelElement(el) {
    let best = el;
    let bestDepth = 0;
    const walk = (node, depth) => {
      for (const child of node.children) {
        if (child.namespaceURI === 'http://www.w3.org/2000/svg') continue;
        if (!(child.textContent || '').trim()) continue;
        if (!child.getClientRects().length) continue;
        if (depth + 1 > bestDepth) {
          best = child;
          bestDepth = depth + 1;
        }
        walk(child, depth + 1);
      }
    };
    walk(el, 0);
    return best;
  }

  /** True for colours that would paint nothing, e.g. rgba(0, 0, 0, 0). */
  function isTransparentColor(value) {
    if (!value) return true;
    const text = value.trim();
    if (text === 'transparent') return true;
    const match = /^rgba?\(([^)]+)\)$/.exec(text);
    if (!match) return false;
    const parts = match[1].split(/[,\s/]+/).filter(Boolean);
    return parts.length >= 4 && parseFloat(parts[3]) === 0;
  }

  /**
   * Copy the look of Classroom's own "Collapse all" button onto our button so
   * the two controls form one consistent pair (only the label differs).
   */
  function styleSortButtonLike(btn, source, active) {
    try {
      const cs = getComputedStyle(source);
      // Nothing useful to copy from a hidden button — except Google's own
      // collapse control, which is only made invisible by us and still carries
      // the look our button is meant to match.
      const hiddenByUs = source.hasAttribute(NATIVE_COLLAPSE_ATTR);
      if (!hiddenByUs && (cs.display === 'none' || cs.visibility === 'hidden')) return;
      for (const prop of MIRRORED_STYLE_PROPS) {
        const value = cs[prop];
        if (value) btn.style[prop] = value;
      }
      if (cs.display) btn.style.display = cs.display;

      // Typography comes from the label element, not the button box, so the
      // text matches the "Collapse all" glyphs in type, colour and size.
      const labelEl = findLabelElement(source);
      const labelCS = labelEl === source ? cs : getComputedStyle(labelEl);
      // A fully transparent colour paints nothing; keep the CSS fallback.
      if (!isTransparentColor(labelCS.color)) btn.style.color = labelCS.color;
      const textSpan = btn.querySelector('.cpp-sort-text');
      if (textSpan) {
        for (const prop of MIRRORED_TEXT_PROPS) {
          const value = labelCS[prop];
          if (value && !(prop === 'color' && isTransparentColor(value))) {
            textSpan.style[prop] = value;
          } else {
            // Clear anything left over from a previous source button.
            textSpan.style.removeProperty(
              prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)
            );
          }
        }
      }

      // Sits to the left of "Collapse all" with the same gap it uses itself —
      // unless it lives in our own header toolbar, which spaces its children.
      if (btn.closest('.cpp-toolbar')) {
        btn.style.margin = '0';
      } else {
        btn.style.marginRight = '8px';
        btn.style.marginLeft = '0px';
      }
      btn.style.cursor = 'pointer';
      if (active) {
        // Keep the label exactly like "Collapse all"'s; the tint shows the state.
        btn.style.backgroundColor = 'rgba(11, 87, 208, 0.12)';
        btn.style.borderColor = '#0b57d0';
      }
    } catch (_) {
      // Computed styles are a nicety; the CSS fallback still applies.
    }
  }

  // --- Classwork header: search, Collapse all and Reverse order -----------

  function classworkToolbar() {
    return document.getElementById('cpp-toolbar');
  }

  /**
   * Our controls live in one floating panel, fixed to the top right of the
   * window and attached straight to <body> rather than into any row of
   * Classroom's.
   *
   * They used to ride in the header row beside the tabs, and even a measured,
   * shrink-to-fit version of that box cost Google's tabs and its Calendar,
   * Drive and settings buttons their room: the row squeezed those buttons
   * until they vanished. Outside the page's layout the panel has no say over
   * the size of anything Google draws.
   */
  function ensureClassworkToolbar() {
    if (!document.body) return null;
    let toolbar = classworkToolbar();
    if (!toolbar) {
      toolbar = document.createElement('div');
      toolbar.id = 'cpp-toolbar';
      toolbar.className = 'cpp-ui cpp-toolbar';
      toolbar.setAttribute('role', 'group');
      toolbar.setAttribute('aria-label', 'Classroom++ tools');
    }
    if (toolbar.parentElement !== document.body) document.body.appendChild(toolbar);
    // Being outside the page means the panel would keep floating over whatever
    // Classroom shows next. Only a visible Classwork topic list earns it — but
    // never take it away during a search: a query that matches nothing hides
    // every topic, and taking the box down with them would leave no way to
    // clear the query.
    //
    // The panel is also a view of every topic: search, Collapse all, Reverse
    // order and Select all act on the whole list. When Classroom's topic filter
    // has one topic selected, those controls have nothing to act on, so the
    // island steps aside.
    const allTopics = isAllTopicsSelected();
    toolbar.hidden = (!hasVisibleTopics() && !postSearchQuery) || !allTopics;
    if (!allTopics) {
      // A filter typed for the whole list must not keep single-topic posts
      // hidden once its box is gone, and selection belongs to the whole list.
      if (postSearchQuery || postSearchRaw) clearPostSearch();
      if (postSelectMode) setPostSelectMode(false);
      // The move overlay is a whole-list tool as well: take it away at once,
      // even if the next scan has not run yet.
      if (document.querySelector(`.${CLASS.moveControls}`)) removeAllMoveControls();
    }
    positionClassworkToolbar(toolbar);
    return toolbar;
  }

  /** Gap between the island and Classroom's tabs row. */
  const TOOLBAR_GAP = 10;
  /** Never so high that the island leaves the window. */
  const TOOLBAR_MIN_TOP = 8;

  /**
   * The tab strip holding the Classwork tab: the row the island belongs above.
   *
   * Found from the Classwork link rather than from any of Google's generated
   * class names, which change without notice.
   */
  function classworkTabStrip() {
    const tab = document.querySelector('a[href*="/t/all"]');
    const list = tab && tab.closest('[role="list"]');
    return list && list.getClientRects().length ? list : null;
  }

  /**
   * Classroom's header row: the one holding both the class tabs and the
   * Calendar and Drive links (with the settings button beside them). The first
   * ancestor of the tab strip that carries those buttons is that row.
   */
  function classworkTopRow() {
    const strip = classworkTabStrip();
    if (!strip) return null;
    for (let node = strip.parentElement; node && node !== document.body; node = node.parentElement) {
      if (node.querySelector('a[href*="calendar.google.com"], a[href*="drive.google.com"]')) {
        return node;
      }
    }
    // Sheets without those links still wrap the strip in a tab box inside the
    // row, so the row is the tab box's own parent.
    const box = strip.parentElement;
    return box && box.parentElement !== document.body ? box.parentElement : box;
  }

  /**
   * A dialog Classroom has opened over the page: Create, Reuse post, a post's
   * details. While one is open it owns the screen.
   */
  function openPageDialog() {
    const selector = '[role="dialog"], [role="alertdialog"], [aria-modal="true"]';
    for (const el of document.querySelectorAll(selector)) {
      if (el.closest(`.${CLASS.ui}`)) continue;
      if (el.getAttribute('aria-hidden') === 'true') continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (el.getClientRects().length) return el;
    }
    return null;
  }

  /**
   * Stand the island aside while a dialog is open over Classwork. It is fixed to
   * the window, so left alone it floats on top of the dialog and can be typed
   * into through the backdrop.
   */
  function updateToolbarForModal() {
    const toolbar = classworkToolbar();
    if (!toolbar) return;
    const open = !!openPageDialog();
    if (open === (toolbar.getAttribute('data-modal-open') === 'true')) return;
    if (open) toolbar.setAttribute('data-modal-open', 'true');
    else toolbar.removeAttribute('data-modal-open');
  }

  let modalGuardTimer = 0;
  function scheduleToolbarModalGuard() {
    if (modalGuardTimer) return;
    modalGuardTimer = window.setTimeout(() => {
      modalGuardTimer = 0;
      updateToolbarForModal();
    }, 80);
  }

  /**
   * Sit the island in the top right, just below Classroom's tabs row — the row
   * holding the tabs and the Calendar, Drive and settings buttons — so it
   * floats over the page instead of becoming part of that row.
   *
   * Classroom paints that row in stages (banner, tabs, join button), so the
   * island is re-measured on every pass rather than placed once: a single
   * measurement taken from whichever frame happened to be up during a reload is
   * what left it at a different height each time. Writing the top only when it
   * changes keeps the box still in between. A row with no box yet, or one
   * scrolled out of the window, says nothing about where the island belongs, so
   * the last good top stands.
   */
  function positionClassworkToolbar(toolbar) {
    if (!toolbar || toolbar.hidden) return;
    // Topics scroll with the page, so they only stand in for the row while the
    // page is still at its top; a scrolled topic would drag the island along.
    const row = classworkTopRow();
    const anchor = row || (window.scrollY === 0 ? firstVisibleTopic() : null);
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    if (rect.height < 20 || rect.top < 0) return;
    const top = `${Math.max(TOOLBAR_MIN_TOP, Math.round(rect.bottom + TOOLBAR_GAP))}px`;
    if (toolbar.style.top !== top) toolbar.style.top = top;
  }

  /**
   * Google's own Create control: the blue + button at the top of Classwork.
   * Its label is the only stable handle -- Classwork has used several
   * generated class names for it over the years.
   */
  const CREATE_LABEL_RE =
    /^(?:\+\s*)?(?:create|créer|crear|erstellen|criar|crear|criare|作成|만들기|创建|新增)\b/i;

  /**
   * A button's visible text, without the icon ligatures Material puts in the
   * DOM. Classroom's Create button reads "addCreate" as textContent because
   * its icon is an <i aria-hidden="true">add</i>; the label is just "Create".
   */
  function visibleButtonText(el) {
    let text = '';
    for (const node of el.childNodes) {
      if (node.nodeType === 3) {
        text += node.nodeValue;
      } else if (node.nodeType === 1 && node.getAttribute('aria-hidden') !== 'true') {
        text += visibleButtonText(node);
      }
    }
    return text;
  }

  function googleCreateButton() {
    const matches = [];
    for (const btn of document.querySelectorAll('button, [role="button"]')) {
      if (btn.closest(`.${CLASS.ui}`)) continue;
      if (btn.closest('[role="dialog"], [aria-modal="true"]')) continue;
      if (btn.getAttribute('aria-hidden') === 'true') continue;
      if (btn.querySelector('button')) continue;
      if (!btn.getClientRects().length) continue;
      const label = (btn.getAttribute('aria-label') || visibleButtonText(btn) || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (CREATE_LABEL_RE.test(label)) matches.push(btn);
    }
    // A wrapper that only holds the control carries the same label; the
    // innermost match is the one Classroom wired the click to.
    return (
      matches.find((btn) => !matches.some((other) => other !== btn && btn.contains(other))) ||
      null
    );
  }

  /** Copy the blue of Google's Create button, so the two match on any theme. */
  function styleCreateButtonLike(btn, source) {
    if (!btn) return;
    try {
      if (!source) return;
      const cs = getComputedStyle(source);
      if (cs.backgroundColor && !isTransparentColor(cs.backgroundColor)) {
        btn.style.backgroundColor = cs.backgroundColor;
      }
      const labelEl =
        source.querySelector('[jsname="V67aGc"]') || source.querySelector('span, div') || source;
      const fg = getComputedStyle(labelEl).color;
      if (fg && !isTransparentColor(fg)) btn.style.color = fg;
    } catch (_) {
      // The CSS fallback already is Classroom blue.
    }
  }

  /** Whether the Create menu was open when the + was pressed. */
  let createMenuOpenAtPointerDown = false;

  /**
   * Classroom's Create menu, if it is open. The menu can be above the viewport
   * when Google's Create button is scrolled away, so the button's expanded
   * state is what decides whether an off-screen menu is open or just parked.
   */
  function createMenuElement() {
    const source = googleCreateButton();
    const expanded = !!source && source.getAttribute('aria-expanded') === 'true';
    let offscreen = null;
    for (const menu of document.querySelectorAll('[role="menu"]')) {
      if (menu.closest(`.${CLASS.ui}`)) continue;
      // Classroom's navigation drawer is a menu too; the Create options are a
      // small popup, not a full-height list of pages.
      if (menu.closest('nav, [role="navigation"], aside')) continue;
      if (menu.getAttribute('aria-hidden') === 'true') continue;
      if (!menu.getClientRects().length) continue;
      const rect = menu.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      if (rect.height > window.innerHeight * 0.7) continue;
      const onScreen =
        rect.bottom > 0 &&
        rect.top < window.innerHeight &&
        rect.right > 0 &&
        rect.left < window.innerWidth;
      if (onScreen) return menu;
      if (expanded && !offscreen) offscreen = menu;
    }
    return offscreen;
  }

  /** True while Classroom's Create menu is open, even if it is off screen. */
  function createMenuOpen() {
    const source = googleCreateButton();
    if (source && source.hasAttribute('aria-expanded')) {
      return source.getAttribute('aria-expanded') === 'true';
    }
    return !!createMenuElement();
  }

  /**
   * Classroom opens the Create menu against its own button at the top of the
   * page. The island's + is where the user actually clicked, so the menu is
   * moved under it once it has been laid out.
   */
  function placeCreateMenuUnder(button) {
    const menu = createMenuElement();
    if (!menu || !button) return false;
    const b = button.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    if (!b.width || !m.width) return false;

    // Classroom's menu lives inside a fixed, transformed popup surface. A
    // transformed ancestor becomes the containing block for fixed children, so
    // moving the menu itself lands it at the wrong place. Move the surface and
    // let the menu sit in it normally.
    let surface = menu.parentElement;
    while (surface && surface !== document.body) {
      const style = getComputedStyle(surface);
      if (style.position === 'fixed' || style.position === 'absolute') {
        const r = surface.getBoundingClientRect();
        // Skip a full-screen overlay container; the popup surface is the box
        // that actually holds this menu.
        if (r.width < window.innerWidth - 4 || r.height < window.innerHeight - 4) break;
      }
      surface = surface.parentElement;
    }
    if (!surface || surface === document.body) surface = menu;

    // Classroom keeps writing its own inline position as the menu opens, so
    // these have to win over it rather than race it.
    menu.style.setProperty('position', 'static', 'important');
    menu.style.setProperty('inset', 'auto', 'important');
    menu.style.setProperty('left', 'auto', 'important');
    menu.style.setProperty('top', 'auto', 'important');
    menu.style.setProperty('margin', '0', 'important');

    const left = Math.max(8, Math.min(b.left, window.innerWidth - m.width - 8));
    const top = Math.max(8, Math.min(b.bottom + 6, window.innerHeight - m.height - 8));
    surface.style.setProperty('position', 'fixed', 'important');
    surface.style.setProperty('left', `${Math.round(left)}px`, 'important');
    surface.style.setProperty('top', `${Math.round(top)}px`, 'important');
    surface.style.setProperty('right', 'auto', 'important');
    surface.style.setProperty('bottom', 'auto', 'important');
    surface.style.setProperty('margin', '0', 'important');
    surface.style.setProperty('transform', 'none', 'important');
    return true;
  }

  /**
   * Open Google's Create options from the island.
   *
   * Classroom only renders its Create control near the top of the page, so when
   * it is missing the page is taken to the top and the control is clicked as
   * soon as it appears. The menu is then placed under the island's + rather
   * than under Google's button, which is where the user clicked.
   */
  /**
   * Close Classroom's Create menu the way a click on the page does. Clicking
   * Google's own Create button instead races its outside-click handler: the
   * handler closes the menu and the button immediately reopens it.
   */
  function closeCreateMenu() {
    try {
      document.body.click();
    } catch (_) {
      // Last resort: Google's button is still better than leaving it open.
      const source = googleCreateButton();
      if (source) triggerClick(source);
    }
  }

  function openCreateOptions() {
    const button = document.getElementById('cpp-create');
    // The + is a toggle, like Google's own Create button.
    if (createMenuOpen()) {
      closeCreateMenu();
      return;
    }
    let tries = 0;
    const attempt = () => {
      const source = googleCreateButton();
      if (!source) {
        if (tries === 0) window.scrollTo({ top: 0, behavior: 'instant' });
        if (tries++ < 20) setTimeout(attempt, 100);
        return;
      }
      triggerClick(source);
      // Classroom positions the menu against its own button; move it under the
      // + the user clicked once it has been laid out. The menu can take a few
      // frames to appear, and Classroom repositions its surface as it opens, so
      // keep re-applying the position briefly instead of stopping at the first
      // success.
      let tries = 0;
      const place = () => {
        placeCreateMenuUnder(button);
        tries++;
        if (tries < 20) setTimeout(place, 80);
      };
      place();
    };
    attempt();
  }

  function removeCreateButton() {
    const btn = document.getElementById('cpp-create');
    if (btn) btn.remove();
    pruneClassworkToolbar();
  }

  /** The circular blue + at the far left of the island. */
  function ensureCreateButton() {
    const toolbar = classworkToolbar();
    if (!toolbar || toolbar.hidden) {
      const stale = document.getElementById('cpp-create');
      if (stale) stale.hidden = true;
      return;
    }

    let btn = document.getElementById('cpp-create');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'cpp-create';
      btn.className = CLASS.create;
      btn.setAttribute('aria-label', 'Create');
      btn.title = 'Create';
      btn.innerHTML = CREATE_ICON_SVG;
      // Notice the menu before Classroom's outside-click handler closes it, so
      // a second press on the + does not immediately reopen the options.
      document.addEventListener(
        'pointerdown',
        (event) => {
          const target = event.target;
          if (!target || !target.closest || !target.closest('#cpp-create')) return;
          createMenuOpenAtPointerDown = createMenuOpen();
        },
        true
      );
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (createMenuOpenAtPointerDown) {
          createMenuOpenAtPointerDown = false;
          // Still open: close it. Already closed by the outside click: leave it.
          if (createMenuOpen()) closeCreateMenu();
          return;
        }
        openCreateOptions();
      });
    }
    btn.hidden = false;
    if (btn.parentElement !== toolbar) toolbar.appendChild(btn);
    styleCreateButtonLike(btn, googleCreateButton());
  }

  /** Search box, Collapse all, Reverse order, then Cancel and Delete. */
  // Create is first: a + at the far left is the quickest way back to the
  // Create options. Delete is last: it is the mode toggle, and a mode toggle
  // belongs at the end of the row. Cancel appears just before it, only while
  // posts are ticked.
  const TOOLBAR_ORDER = [
    'cpp-create',
    'cpp-search',
    'cpp-collapse-toggle',
    'cpp-sort-toggle',
    'cpp-select-cancel',
    'cpp-select-toggle',
  ];

  function orderClassworkToolbar(toolbar) {
    if (!toolbar) return;
    let prev = null;
    for (const id of TOOLBAR_ORDER) {
      const el = document.getElementById(id);
      if (!el) continue;
      const expected = prev ? prev.nextElementSibling : toolbar.firstElementChild;
      if (el.parentElement !== toolbar || expected !== el) {
        toolbar.insertBefore(el, prev ? prev.nextSibling : toolbar.firstElementChild);
      }
      prev = el;
    }
  }

  function pruneClassworkToolbar() {
    const toolbar = classworkToolbar();
    if (toolbar && !toolbar.children.length) toolbar.remove();
  }

  /**
   * Take every one of our controls out of Classroom's header row.
   *
   * Classroom reuses the same header row across the Stream, Classwork and
   * People tabs. Leaving a control behind (the Collapse all button was never
   * removed when Classwork went away) kept our flex box in that row on the
   * other tabs, where it took the room Google's own Calendar, Drive and
   * settings buttons needed — and those buttons disappeared with it.
   */
  function removeClassworkToolbar() {
    removeCreateButton();
    removeSortToggleButton();
    removePostSearchBar();
    removeCollapseToggleButton();
    removeSelectToggleButton();
  }

  /** Google's own visible label for its collapse control, in any language. */
  function collapseLabelOf(source) {
    if (!source) return '';
    const labelEl = findLabelElement(source);
    const text = ((labelEl && labelEl.textContent) || '').replace(/\s+/g, ' ').trim();
    return text || (source.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
  }

  /** True when a button really is Google's collapse/expand control. */
  function isCollapseControl(btn) {
    if (!btn) return false;
    const text = `${collapseLabelOf(btn)} ${btn.getAttribute('aria-label') || ''}`.toLowerCase();
    return /collapse|expand|réduire|développer|reduzir|contraer|expandir/.test(text);
  }

  /** Google's own collapse control, once our header button stands in for it. */
  const NATIVE_COLLAPSE_ATTR = 'data-cpp-native-collapse';
  const NATIVE_COLLAPSE_CLASS = 'cpp-native-collapse-hidden';

  /**
   * Keep Google's own collapse control out of sight, but not out of the DOM: it
   * still owns the collapsed state and the click, and its label is what tells
   * our button whether to say "Collapse all" or "Expand all". The CSS only
   * moves and fades it, so it keeps a box we can still read.
   */
  function hideNativeCollapseButton(source) {
    if (!source) return;
    source.setAttribute(NATIVE_COLLAPSE_ATTR, 'true');
    source.classList.add(NATIVE_COLLAPSE_CLASS);
  }

  /** Put Google's own collapse control back on screen. */
  function restoreNativeCollapseButton() {
    for (const btn of Array.from(document.querySelectorAll(`[${NATIVE_COLLAPSE_ATTR}]`))) {
      btn.removeAttribute(NATIVE_COLLAPSE_ATTR);
      btn.classList.remove(NATIVE_COLLAPSE_CLASS);
    }
  }

  /**
   * A "Collapse all" button for the header row. Google's own button sits down
   * beside the topics, so this one mirrors it — icon, label, look and the click
   * — and Google's own control is hidden while ours is on screen.
   */
  function refreshCollapseButton() {
    const btn = document.getElementById('cpp-collapse-toggle');
    if (!btn) return;
    const source = findCollapseAllButton();
    const real = isCollapseControl(source);
    const label = collapseLabelOf(source) || 'Collapse all';
    const textSpan = btn.querySelector('.cpp-sort-text');
    if (textSpan && textSpan.textContent !== label) textSpan.textContent = label;

    // The icon follows Google's own state: arrows inward while it offers
    // "Collapse all", arrows outward once it offers "Expand all".
    const glyph = btn.querySelector('.cpp-collapse-glyph');
    const expanding = /expand|développ|expandir|erweitern|espandi|ausklappen/i.test(label);
    const iconKey = expanding ? 'expand' : 'collapse';
    if (glyph && glyph.dataset.cppIcon !== iconKey) {
      glyph.innerHTML = expanding ? EXPAND_ICON_SVG : COLLAPSE_ICON_SVG;
      glyph.dataset.cppIcon = iconKey;
    }

    btn.setAttribute('aria-label', label);
    btn.title = label;
    btn.hidden = !real;
    if (real) {
      // Copy the look before hiding the source, so the first read sees it as
      // Google draws it.
      styleSortButtonLike(btn, source, false);
      hideNativeCollapseButton(source);
    }
  }

  function removeCollapseToggleButton() {
    const btn = document.getElementById('cpp-collapse-toggle');
    if (btn) btn.remove();
    // With our button gone, Google's own control is the only way to collapse.
    restoreNativeCollapseButton();
    pruneClassworkToolbar();
  }

  function ensureCollapseToggleButton() {
    const toolbar = classworkToolbar();
    // A hidden island cannot stand in for Google's control. Put Google's own
    // Collapse all back on screen instead of leaving the page with no way to
    // collapse its topics.
    if (!toolbar || toolbar.hidden) {
      restoreNativeCollapseButton();
      const hiddenBtn = document.getElementById('cpp-collapse-toggle');
      if (hiddenBtn) hiddenBtn.hidden = true;
      if (!toolbar) removeCollapseToggleButton();
      return;
    }

    let btn = document.getElementById('cpp-collapse-toggle');
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'cpp-collapse-toggle';
      btn.className = 'cpp-sort-toggle cpp-collapse-toggle';
      btn.setAttribute('type', 'button');
      btn.innerHTML = `<span class="cpp-collapse-glyph"></span><span class="cpp-sort-text">Collapse all</span>`;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const target = findCollapseAllButton();
        if (!target) return;
        target.click();
        // Google flips its own label between collapse and expand; follow it.
        window.setTimeout(refreshCollapseButton, 30);
        window.setTimeout(refreshCollapseButton, 400);
      });
    }
    if (btn.parentElement !== toolbar) toolbar.appendChild(btn);
    refreshCollapseButton();
  }

  let sortButtonStyleSource = null;

  /** Re-apply the label and styling of the existing sort button. */
  function refreshSortButton() {
    const btn = document.getElementById('cpp-sort-toggle');
    if (!btn) return;
    btn.classList.toggle('cpp-sort-active', isReversed);
    const textSpan = btn.querySelector('.cpp-sort-text');
    const label = isReversed ? 'Reverse order: ON' : 'Reverse order';
    // Only when it actually changes: rewriting the label every pass replaced
    // its text node, and that churn looked like page activity.
    if (textSpan && textSpan.textContent !== label) textSpan.textContent = label;
    // The label is dropped in a tight header row; the tooltip keeps the name.
    btn.title = isReversed ? 'Reverse order: ON' : 'Reverse order';
    if (sortButtonStyleSource && sortButtonStyleSource.isConnected) {
      styleSortButtonLike(btn, sortButtonStyleSource, isReversed);
    }
  }

  function removeSortToggleButton() {
    const btn = document.getElementById('cpp-sort-toggle');
    if (btn) btn.remove();
    // Don't keep a reference to a button from a class we have left.
    sortButtonStyleSource = null;
    pruneClassworkToolbar();
  }

  function ensureSortToggleButton() {
    let btn = document.getElementById('cpp-sort-toggle');

    // The switch is authoritative: never put the button back while it is off.
    if (!reverseButtonEnabled) {
      if (btn) removeSortToggleButton();
      return;
    }

    // The button belongs to the Classwork tab only: never show it elsewhere.
    if (!onClassworkContent()) {
      // Classroom hides a Classwork view for a moment while it re-renders a
      // class. The button lives in the global toolbar, so leave it alone unless
      // the page is clearly somewhere other than Classwork.
      if (isClassworkPath() || document.querySelector('[data-topic-id]')) return;
      removeSortToggleButton();
      return;
    }

    const toolbar = ensureClassworkToolbar();
    const collapseBtn = findCollapseAllButton();

    // Nothing to anchor to: no header row and no "Collapse all" to sit beside.
    if (!toolbar) {
      removeSortToggleButton();
      return;
    }

    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'cpp-sort-toggle';
      btn.className = 'cpp-sort-toggle';
      btn.setAttribute('type', 'button');
      btn.setAttribute('aria-label', 'Reverse order of posts in all topics');
      btn.innerHTML = `${SORT_ICON_SVG}<span class="cpp-sort-text">${isReversed ? 'Reverse order: ON' : 'Reverse order'}</span>`;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleSortOrder();
      });
    }

    ensureCollapseToggleButton();
    ensureSelectToggleButton();
    if (btn.parentElement !== toolbar) toolbar.appendChild(btn);
    orderClassworkToolbar(toolbar);

    sortButtonStyleSource = collapseBtn;
    refreshSortButton();
  }

  function toggleSortOrder() {
    isReversed = !isReversed;
    try {
      localStorage.setItem(SORT_STORAGE_KEY, String(isReversed));
    } catch (_) {}

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.set({ isReversed });
    }

    const btn = document.getElementById('cpp-sort-toggle');
    if (btn) {
      btn.classList.toggle('cpp-sort-active', isReversed);
      const textSpan = btn.querySelector('.cpp-sort-text');
      if (textSpan) {
        textSpan.textContent = isReversed ? 'Reverse order: ON' : 'Reverse order';
      }
    }

    applySortOrderToAll();
  }

  function applySortOrderToAll() {
    for (const container of activeContainers) {
      const st = stateByContainer.get(container);
      if (!st || !st.items) continue;

      applySortOrderToContainer(container, st.items, isReversed);
      // The arrows follow the order on screen, which just flipped.
      syncMoveControls(container);

      if (!st.expanded) {
        const latestIdx = findLatestPostIndex(st.items);
        alignLatestPostToMiddle(container, st.items, latestIdx, isReversed);
      }
    }

    // Every topic list flips, windowed or not, so the Reverse order button does
    // not depend on scroll areas being on.
    for (const [container, items] of collectGroups(getMainElement())) {
      applySortOrderToContainer(container, items, isReversed);
    }
  }

  function applySortOrderToContainer(container, items, reversed) {
    if (!reversed) {
      container.classList.remove('cpp-reversed', 'cpp-reversed-stack');
      for (let i = 0; i < items.length; i++) {
        if (items[i].style.order) items[i].style.removeProperty('order');
      }
      return;
    }

    container.classList.add('cpp-reversed');

    // `order` only reorders the children of a flex or grid box. Classroom's
    // topic list is often a plain <ol> (a block box), where the flip painted
    // nothing — which is why reversing only worked alongside scroll areas.
    // Such a list is turned into a column while it is reversed. Our own class
    // is lifted first so a second call measures the list's natural display
    // instead of the flex box it just created.
    container.classList.remove('cpp-reversed-stack');
    let needsStack = false;
    try {
      needsStack = !/(?:inline-)?(?:flex|grid)$/.test(getComputedStyle(container).display);
    } catch (_) {
      needsStack = false;
    }
    container.classList.toggle('cpp-reversed-stack', needsStack);

    const count = items.length;
    for (let i = 0; i < count; i++) {
      items[i].style.order = String(count - 1 - i);
    }
  }

  function recenterAllTopics(force) {
    for (const container of activeContainers) {
      const st = stateByContainer.get(container);
      if (!st || !st.items || st.expanded) continue;
      // Never move a topic the user has taken over.
      if (st.userTouched) continue;
      if (!force && st.centered) continue;
      const latestIdx = findLatestPostIndex(st.items);
      alignLatestPostToMiddle(container, st.items, latestIdx, isReversed);
      st.centered = true;
    }
  }

  // --- Classwork topic filter ----------------------------------------------

  /**
   * Classwork's topic filter names the chosen topic in the URL on current
   * builds (`/t/all` or `/t/<topicId>`), in a native <select> on others, and in
   * the selected item of the topic list or filter menu. The floating island is
   * a whole-Classwork tool, so it only belongs on the All topics view.
   */
  const ALL_TOPICS_LABEL_RE =
    /^(?:(?:all|all topics)|todos(?: los)? temas|tous(?: les)? th(?:e|è)mes|alle themen|tutti(?: gli)? argomenti|todos(?: os)? t(?:o|ó)picos|すべてのトピック|전체 주제|所有主题|全部主题)$/i;

  function normalizeLabel(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function topicTokenInPath(path) {
    const match = /\/t\/([^/?#]+)\/?$/i.exec(path || '');
    if (!match) return '';
    try {
      return decodeURIComponent(match[1]);
    } catch (_) {
      return match[1];
    }
  }

  function topicTokenInHref(href) {
    if (!href) return '';
    try {
      return topicTokenInPath(new URL(href, location.href).pathname);
    } catch (_) {
      return '';
    }
  }

  function isAllTopicsLabel(text) {
    return ALL_TOPICS_LABEL_RE.test(normalizeLabel(text));
  }

  /** The "All topics" entry of a filter list, when there is one. */
  function allTopicsItemIn(box) {
    if (!box) return null;
    // Classroom's Material topic filter marks its "All topics" option with
    // data-value="all"; the visible label is localised, the value is not.
    const byValue = box.querySelector('[role="option"][data-value="all"], [data-value="all"]');
    if (byValue) return byValue;
    const items = box.querySelectorAll(
      'a, button, [role="option"], [role="menuitem"], [role="tab"], li, span, div'
    );
    for (const el of items) {
      const token = topicTokenInHref(el.getAttribute('href') || '');
      if (token && token.toLowerCase() === 'all') return el;
      if (isAllTopicsLabel(el.getAttribute('aria-label') || '')) return el;
      if (el.children.length === 0 && isAllTopicsLabel(el.textContent)) return el;
    }
    return null;
  }

  /** 'all', 'topic' or '' (not a topic filter, or no choice recorded). */
  function selectedTopicOptionState() {
    const option = (box) => box.querySelector('[role="option"][aria-selected="true"]');
    const stateOf = (el) => {
      if (!el) return '';
      const value = el.getAttribute('data-value');
      if (value) return value === 'all' ? 'all' : 'topic';
      return isAllTopicsLabel(el.textContent) ? 'all' : 'topic';
    };

    // Classroom's Classwork filter is a combobox; its menu is kept in the DOM
    // (closed and hidden) with the chosen option marked aria-selected="true".
    // Its selected option has no rendered box while the menu is closed, so it
    // must be read without asking whether it is on screen.
    for (const combo of Array.from(document.querySelectorAll('[role="combobox"]'))) {
      const ids = (combo.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean);
      for (const id of ids) {
        const box = document.getElementById(id);
        if (!box || !allTopicsItemIn(box)) continue;
        const state = stateOf(option(box));
        if (state) return state;
        const shown = combo.querySelector('[jsname="Fb0Bif"]') || combo;
        const text = normalizeLabel(shown.textContent);
        if (text) return isAllTopicsLabel(text) ? 'all' : 'topic';
      }

      // A deferred menu may not be in the DOM yet. The combobox still shows
      // the chosen topic as its text.
      const labelledBy = (combo.getAttribute('aria-labelledby') || '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => (document.getElementById(id) || {}).textContent || '')
        .join(' ');
      const name = normalizeLabel(labelledBy || combo.getAttribute('aria-label') || '');
      if (/topic filter/i.test(name)) {
        const shown = combo.querySelector('[jsname="Fb0Bif"]') || combo;
        const text = normalizeLabel(shown.textContent);
        if (text) return isAllTopicsLabel(text) ? 'all' : 'topic';
      }
    }

    // A filter list left in the DOM without its combobox still names the choice.
    for (const box of Array.from(document.querySelectorAll('[role="listbox"]'))) {
      if (!allTopicsItemIn(box)) continue;
      return stateOf(option(box));
    }
    return '';
  }

  function isAllTopicsSelected() {
    const routeToken = topicTokenInPath(location.pathname);
    // A topic route is decisive. `/t/all` is not returned on right away: some
    // builds filter in place and leave the route behind, and the selected item
    // below is then the only sign that one topic is showing.
    if (routeToken && routeToken.toLowerCase() !== 'all') return false;

    // A native <select> is the whole filter: its chosen option is the answer.
    for (const select of Array.from(document.querySelectorAll('select'))) {
      const options = Array.from(select.options || []);
      const allOption = options.find((option) => isAllTopicsLabel(option.textContent));
      if (!allOption) continue;
      const chosen = options.find((option) => option.selected);
      return !chosen || isAllTopicsLabel(chosen.textContent);
    }

    // Classroom's own topic filter, including a closed Material menu.
    const filterState = selectedTopicOptionState();
    if (filterState) return filterState === 'all';

    // Other Classroom builds mark the chosen topic in a visible list. The
    // Classwork tab is selected too and links to /t/all, so a route token on
    // the control is trusted before its label.
    const selected = document.querySelectorAll(
      '[aria-current="page"], [aria-selected="true"], [aria-checked="true"], [aria-pressed="true"]'
    );
    for (const el of selected) {
      if (!el.getClientRects().length || el.closest(`.${CLASS.ui}`)) continue;
      const control =
        el.closest(
          'a, button, [role="tab"], [role="option"], [role="menuitem"], [role="link"], [role="button"]'
        ) || el;
      const token = topicTokenInHref(control.getAttribute('href') || '');
      if (token) return token.toLowerCase() === 'all';
      const label = normalizeLabel(control.getAttribute('aria-label') || control.textContent);
      if (isAllTopicsLabel(label)) return true;

      // A selected topic in a filter that also offers "All topics" means one
      // topic is on screen, even when the control carries no link.
      const box = el.closest(
        '[role="listbox"], [role="menu"], nav, [role="navigation"], aside, [role="tablist"]'
      );
      if (allTopicsItemIn(box)) return false;
    }

    return true;
  }

  // --- Classwork: select posts and delete them -----------------------------

  /** A post's own menu action, in the languages Classroom ships in. */
  const POST_DELETE_LABEL_RE =
    /^(?:delete|delete post|delete assignment|delete question|delete material|delete draft|eliminar|supprimer|löschen|elimina|excluir|verwijderen|削除|삭제|删除|删除帖子|删除作业)$/i;
  const POST_DELETE_TEXT_RE = /delete|eliminar|supprimer|löschen|elimina|excluir|verwijderen|削除|삭제|删除/i;

  /** Selection mode: a checkbox beside every post, and the Delete button. */
  let postSelectMode = false;
  let postDeleteBusy = false;
  let postDeleteRunning = false;
  const postSelected = new Set();
  /** Last post toggled on its own, the anchor for a shift-range. */
  let postSelectAnchor = null;

  let postDeleteModal = null;
  let postDeleteModalBody = null;
  let postDeleteModalConfirm = null;
  let postDeleteModalCancel = null;
  let postDeleteModalDone = false;

  function selectToggleButton() {
    return document.getElementById('cpp-select-toggle');
  }

  function selectCancelButton() {
    return document.getElementById('cpp-select-cancel');
  }

  function postTitleForSelection(item) {
    const link = item.querySelector('a[href]');
    const text = normalizeLabel((link && link.textContent) || item.textContent).slice(0, 80);
    return text || 'post';
  }

  /** Every post on screen, plus any post still ticked across a repaint. */
  function selectablePosts(groups) {
    const map = groups || collectGroups(getMainElement());
    const posts = new Set();
    for (const items of map.values()) {
      for (const item of items) {
        if (item.getClientRects().length) posts.add(item);
      }
    }
    for (const item of postSelected) {
      if (item.isConnected) posts.add(item);
    }
    return Array.from(posts);
  }

  /** Posts in the order they appear on screen, for shift-ranges. */
  function postSelectRangePosts() {
    return selectablePosts()
      .filter(
        (item) => item.getClientRects().length && item.querySelector(`.${CLASS.selectBox}`)
      )
      .sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        if (Math.abs(ar.top - br.top) > 1) return ar.top - br.top;
        return ar.left - br.left;
      });
  }

  /** Every post between two posts inclusive, or null if either is gone. */
  function postSelectRangeBetween(from, to) {
    const posts = postSelectRangePosts();
    const a = posts.indexOf(from);
    const b = posts.indexOf(to);
    if (a < 0 || b < 0) return null;
    return posts.slice(Math.min(a, b), Math.max(a, b) + 1);
  }

  function setPostSelected(item, checked) {
    if (checked) postSelected.add(item);
    else postSelected.delete(item);
    item.classList.toggle(CLASS.selectSelected, checked);
    const box = item.querySelector(`.${CLASS.selectBox}`);
    if (box && box.checked !== checked) box.checked = checked;
  }

  /**
   * Delete is both the way in and the action: clicked with no ticks it brings
   * up the checkboxes, and clicked with a selection it asks to delete them.
   * Once something is ticked it turns red, and Cancel — the way out that drops
   * every tick — appears to its left.
   */
  function syncPostSelectButton() {
    const count = postSelected.size;
    const armed = postSelectMode && count > 0;

    const btn = selectToggleButton();
    if (btn) {
      const span = btn.querySelector('.cpp-sort-text');
      if (span && span.textContent !== 'Delete') span.textContent = 'Delete';
      btn.classList.toggle('cpp-select-on', postSelectMode);
      btn.classList.toggle('cpp-delete-armed', armed);
      btn.setAttribute('aria-pressed', String(postSelectMode));
      const label = armed
        ? `Delete ${count} selected post${count === 1 ? '' : 's'}`
        : postSelectMode
          ? 'Delete posts: stop selecting'
          : 'Delete posts';
      btn.setAttribute('aria-label', label);
      btn.title = armed
        ? label
        : postSelectMode
          ? 'Stop selecting posts; clears the ticks'
          : 'Delete posts; tick the posts to remove';
      btn.disabled = postDeleteBusy;
    }

    const cancel = selectCancelButton();
    if (cancel) {
      cancel.hidden = !armed;
      cancel.disabled = postDeleteBusy;
    }
  }

  function ensurePostCheckbox(item) {
    let wrap = null;
    for (const child of item.children) {
      if (child.classList.contains(CLASS.selectWrap)) {
        wrap = child;
        break;
      }
    }

    if (!wrap) {
      item.classList.add(CLASS.selectHost);
      wrap = document.createElement('span');
      wrap.className = `${CLASS.ui} ${CLASS.selectWrap}`;
      wrap.addEventListener('mousedown', (e) => e.stopPropagation());
      wrap.addEventListener('pointerdown', (e) => e.stopPropagation());

      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = CLASS.selectBox;
      box.setAttribute('aria-label', `Select ${postTitleForSelection(item)} for deletion`);
      box.title = 'Select this post for deletion; shift-click to select a range';
      box.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (postDeleteBusy) {
          box.checked = postSelected.has(item);
          return;
        }
        const range =
          event.shiftKey && postSelectAnchor
            ? postSelectRangeBetween(postSelectAnchor, item)
            : null;
        for (const target of range || [item]) setPostSelected(target, box.checked);
        postSelectAnchor = item;
        syncPostSelectButton();
      });

      wrap.appendChild(box);
      // Appended, not prepended: the checkbox is positioned into its gutter, and
      // postHeaderFor() falls back to the post's first child when Classroom's
      // header marker is missing.
      item.appendChild(wrap);
    }

    item.classList.add(CLASS.selectHost);
    const box = wrap.querySelector(`.${CLASS.selectBox}`);
    const checked = postSelected.has(item);
    if (box && box.checked !== checked) box.checked = checked;
    if (box) box.disabled = postDeleteBusy;
    item.classList.toggle(CLASS.selectSelected, checked);
  }

  function removePostCheckboxes() {
    for (const wrap of Array.from(document.querySelectorAll(`.${CLASS.selectWrap}`))) wrap.remove();
    for (const item of Array.from(document.querySelectorAll(`.${CLASS.selectHost}`))) {
      item.classList.remove(CLASS.selectHost, CLASS.selectSelected);
    }
  }

  function syncPostSelection(groups) {
    if (!postSelectMode) return;
    const posts = new Set(selectablePosts(groups));
    for (const item of posts) ensurePostCheckbox(item);

    for (const wrap of Array.from(document.querySelectorAll(`.${CLASS.selectWrap}`))) {
      const item = wrap.parentElement;
      if (!item || !posts.has(item)) wrap.remove();
    }
    for (const item of Array.from(postSelected)) {
      if (!item.isConnected || !posts.has(item)) {
        postSelected.delete(item);
        item.classList.remove(CLASS.selectSelected);
      }
    }
    if (postSelectAnchor && (!postSelectAnchor.isConnected || !posts.has(postSelectAnchor))) {
      postSelectAnchor = null;
    }
    for (const item of Array.from(document.querySelectorAll(`.${CLASS.selectHost}`))) {
      if (!posts.has(item)) item.classList.remove(CLASS.selectHost, CLASS.selectSelected);
    }
    syncPostSelectButton();
  }

  function setPostSelectMode(on) {
    on = !!on;
    if (postSelectMode === on) {
      syncPostSelectButton();
      if (on) syncPostSelection();
      return;
    }

    postSelectMode = on;
    postSelectAnchor = null;
    document.documentElement.classList.toggle(CLASS.selectMode, on);
    if (on) {
      syncPostSelection();
    } else {
      postSelected.clear();
      removePostCheckboxes();
      closeDeleteModal(true);
    }
    syncPostSelectButton();
  }

  /** Select enters selection mode, Cancel leaves it and drops the selection. */
  function togglePostSelectMode() {
    if (postDeleteBusy) return;
    setPostSelectMode(!postSelectMode);
  }

  function ensureSelectToggleButton() {
    const toolbar = classworkToolbar();
    if (!toolbar) return;

    let btn = selectToggleButton();
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'cpp-select-toggle';
      btn.type = 'button';
      btn.className = 'cpp-sort-toggle cpp-select-toggle';
      // The icon keeps the control legible when narrow windows hide labels.
      btn.innerHTML =
        '<svg class="cpp-sort-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>' +
        '</svg><span class="cpp-sort-text">Delete</span>';
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (postDeleteBusy) return;
        // With posts ticked the button is the action; otherwise it brings the
        // checkboxes up, or puts them away again.
        if (postSelectMode && postSelected.size > 0) openDeleteModal();
        else togglePostSelectMode();
      });
    }

    let cancel = selectCancelButton();
    if (!cancel) {
      cancel = document.createElement('button');
      cancel.id = 'cpp-select-cancel';
      cancel.type = 'button';
      cancel.className = 'cpp-sort-toggle cpp-select-cancel';
      cancel.hidden = true;
      cancel.innerHTML =
        '<svg class="cpp-sort-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>' +
        '</svg><span class="cpp-sort-text">Cancel</span>';
      cancel.setAttribute('aria-label', 'Cancel selecting posts');
      cancel.title = 'Cancel selecting posts; clears the ticks';
      cancel.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (postDeleteBusy) return;
        setPostSelectMode(false);
      });
    }

    // Selecting posts spans the whole Classwork list, so the controls only
    // belong to the All topics view.
    if (!isAllTopicsSelected()) {
      btn.hidden = true;
      cancel.hidden = true;
      return;
    }
    btn.hidden = false;
    if (btn.parentElement !== toolbar) toolbar.appendChild(btn);
    if (cancel.parentElement !== toolbar) toolbar.appendChild(cancel);
    orderClassworkToolbar(toolbar);
    syncPostSelectButton();
  }

  function removeSelectToggleButton() {
    const btn = selectToggleButton();
    if (btn) btn.remove();
    const cancel = selectCancelButton();
    if (cancel) cancel.remove();
    if (postSelectMode) setPostSelectMode(false);
    pruneClassworkToolbar();
  }

  function ensureDeleteModal() {
    if (postDeleteModal && postDeleteModal.isConnected) return postDeleteModal;

    const backdrop = document.createElement('div');
    backdrop.className = `${CLASS.ui} ${CLASS.deleteBackdrop}`;
    backdrop.hidden = true;

    const dialog = document.createElement('div');
    dialog.className = CLASS.deleteModal;
    dialog.tabIndex = -1;
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'cpp-delete-title');
    dialog.setAttribute('aria-describedby', 'cpp-delete-body');

    const title = document.createElement('h2');
    title.id = 'cpp-delete-title';
    title.textContent = 'Delete posts?';

    const body = document.createElement('p');
    body.id = 'cpp-delete-body';
    body.className = 'cpp-delete-body';

    const actions = document.createElement('div');
    actions.className = 'cpp-delete-actions';

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'cpp-delete-cancel';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => closeDeleteModal());

    const confirm = document.createElement('button');
    confirm.type = 'button';
    confirm.className = 'cpp-delete-confirm';
    confirm.textContent = 'Delete';
    confirm.addEventListener('click', () => {
      if (postDeleteBusy) return;
      if (postDeleteModalDone) {
        setPostSelectMode(false);
        return;
      }
      runPostDeletion();
    });

    actions.append(cancel, confirm);
    dialog.append(title, body, actions);
    backdrop.appendChild(dialog);
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) closeDeleteModal();
    });
    backdrop.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeDeleteModal();
    });
    document.body.appendChild(backdrop);

    postDeleteModal = backdrop;
    postDeleteModalBody = body;
    postDeleteModalConfirm = confirm;
    postDeleteModalCancel = cancel;
    return backdrop;
  }

  function openDeleteModal() {
    const count = postSelected.size;
    if (count === 0 || postDeleteBusy) return;
    const modal = ensureDeleteModal();
    postDeleteModalDone = false;
    modal.hidden = false;
    modal.setAttribute('data-open', 'true');
    postDeleteModalBody.textContent = `${count} selected post${
      count === 1 ? '' : 's'
    } will be permanently deleted. This can’t be undone.`;
    postDeleteModalConfirm.textContent = 'Delete';
    postDeleteModalConfirm.disabled = false;
    postDeleteModalCancel.hidden = false;
    postDeleteModalCancel.disabled = false;
    postDeleteModalConfirm.focus();
  }

  function closeDeleteModal(force) {
    if (!postDeleteModal) return;
    if (postDeleteBusy && !force) return;
    postDeleteModal.hidden = true;
    postDeleteModal.removeAttribute('data-open');
    if (postDeleteModalDone) {
      postDeleteModalDone = false;
      setPostSelectMode(false);
    }
  }

  /** The post's own overflow menu button, not one of our overlays. */
  function postMenuTrigger(item) {
    const buttons = Array.from(
      item.querySelectorAll(
        'button[aria-haspopup="menu"], [role="button"][aria-haspopup="menu"], button[aria-label*="more" i], button[aria-label*="option" i], [role="button"][aria-label*="more" i], [role="button"][aria-label*="option" i]'
      )
    ).filter((el) => !el.closest(`.${CLASS.ui}`));

    const ranked = buttons
      .map((el) => {
        const label = normalizeLabel(el.getAttribute('aria-label') || el.textContent);
        let score = 0;
        if (el.getAttribute('aria-haspopup') === 'menu') score += 4;
        if (/more options|post options|assignment options|options for|^more$|^options$/i.test(label)) score += 8;
        if (/more|option/i.test(label)) score += 2;
        return { el, score };
      })
      .sort((a, b) => b.score - a.score);
    return ranked.length ? ranked[0].el : null;
  }

  function deleteMenuItem(item) {
    const labelOf = (el) => normalizeLabel(el.getAttribute('aria-label') || el.textContent);
    const inline = Array.from(item.querySelectorAll('[role="menuitem"], button, [role="button"]')).filter(
      (el) => !el.closest(`.${CLASS.ui}`) && POST_DELETE_LABEL_RE.test(labelOf(el))
    );
    const visibleInline = inline.find((el) => el.getClientRects().length);
    if (visibleInline) return visibleInline;

    // Open menus are often hoisted out of the post to the end of <body>.
    for (const el of document.querySelectorAll('[role="menuitem"], [role="menu"] button')) {
      if (el.closest(`.${CLASS.ui}`)) continue;
      if (!POST_DELETE_LABEL_RE.test(labelOf(el))) continue;
      if (el.getClientRects().length) return el;
    }
    return null;
  }

  /** The confirmation Classroom opens after "Delete" in a post's menu. */
  function deleteConfirmDialog() {
    for (const dialog of document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')) {
      if (dialog.closest(`.${CLASS.ui}`)) continue;
      if (!dialog.getClientRects().length) continue;
      if (!POST_DELETE_TEXT_RE.test(dialog.textContent || '')) continue;
      const buttons = Array.from(dialog.querySelectorAll('button, [role="button"]')).filter(
        (el) =>
          el.getClientRects().length &&
          POST_DELETE_LABEL_RE.test(normalizeLabel(el.getAttribute('aria-label') || el.textContent))
      );
      if (buttons.length) return { dialog, confirm: buttons[buttons.length - 1] };
    }
    return null;
  }

  /**
   * Delete one post through the same menu and confirmation a teacher would
   * click. Classroom owns deletion and permissions, so posts whose menu has no
   * Delete action (a student's view, someone else's post) are simply refused
   * and reported at the end.
   */
  async function deletePostThroughGoogle(item) {
    if (!item || !item.isConnected) return false;
    const trigger = postMenuTrigger(item);
    if (!trigger) return false;

    triggerClick(trigger);
    let choice = await waitForCondition(() => deleteMenuItem(item), 3000);
    if (!choice) return false;
    triggerClick(choice);

    const confirm = await waitForCondition(() => deleteConfirmDialog(), 3000);
    if (!confirm) {
      // Some builds delete straight from the menu, without a second dialog.
      return !!(await waitForCondition(() => !item.isConnected, 1500));
    }

    triggerClick(confirm.confirm);
    const closed = await waitForCondition(
      () => !confirm.dialog.isConnected || !confirm.dialog.getClientRects().length,
      6000
    );
    const gone = await waitForCondition(
      () => !item.isConnected || !item.getClientRects().length,
      1500
    );
    return !!(closed || gone);
  }

  async function runPostDeletion() {
    if (postDeleteBusy) return;
    const posts = Array.from(postSelected).filter((item) => item.isConnected);
    if (posts.length === 0) {
      closeDeleteModal(true);
      return;
    }

    postDeleteBusy = true;
    postDeleteRunning = true;
    postDeleteModalConfirm.disabled = true;
    postDeleteModalCancel.disabled = true;
    postDeleteModalBody.textContent = `Deleting 1 of ${posts.length}…`;
    syncPostSelection();

    let deleted = 0;
    let failed = 0;
    for (let i = 0; i < posts.length; i++) {
      postDeleteModalBody.textContent = `Deleting ${i + 1} of ${posts.length}…`;
      const ok = await deletePostThroughGoogle(posts[i]);
      if (ok) {
        deleted++;
        postSelected.delete(posts[i]);
        // Classroom removes the post itself; drop a stale card immediately so
        // the list the user sees matches what was deleted.
        if (posts[i].isConnected) posts[i].remove();
      } else {
        failed++;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 120));
    }

    postDeleteBusy = false;
    postDeleteRunning = false;
    postDeleteModalDone = true;
    syncPostSelection();
    postDeleteModalBody.textContent = failed
      ? `Deleted ${deleted} of ${posts.length} posts. ${failed} couldn’t be deleted.`
      : `Deleted ${deleted} post${deleted === 1 ? '' : 's'}.`;
    postDeleteModalConfirm.textContent = 'Done';
    postDeleteModalConfirm.disabled = false;
    postDeleteModalCancel.hidden = true;
    postDeleteModalConfirm.focus();
    scheduleScan(0);
  }

  // --- Search: Classwork posts and Create > Reuse post ---------------------

  /**
   * Two search boxes share one behaviour: text typed into the box filters the
   * posts it sits above by title and by body. The box at the top of Classwork
   * filters every topic; the box in the Create > Reuse post dialog filters the
   * class picker's classes, then the chosen class's posts. Both only ever hide
   * elements they own, and put everything back when cleared.
   */
  let postSearchRaw = '';
  let postSearchQuery = '';
  let postSearchMatches = 0;
  /** A search that arrived mid-drag; applied once the post is dropped. */
  let pendingPostSearch = false;

  let reuseDialogEl = null;
  let reuseBarEl = null;
  let reuseRows = [];
  let reuseSearchRaw = '';
  let reuseSearchQuery = '';
  /** Which list the box is filtering: a class's posts, or the class picker. */
  let reuseMode = 'posts';
  /** The sticky strip the box rides in, its loading line, and where it was put. */
  let reuseDockEl = null;
  let reuseProgressEl = null;
  /** The toast that tells the user the rest of the class is being fetched. */
  let reuseToastEl = null;
  let reuseToastCountEl = null;
  /** The list cell the strip is laid over, and the padding it holds open there. */
  let reuseDockAnchorEl = null;
  let reuseDockPad = 0;
  let reuseDockFrame = 0;
  /** Watches the open dialog for our strip being dropped, and puts it back. */
  let reuseKeeper = null;
  let reuseKeeperDialog = null;
  let reuseKeepTimer = 0;
  let reuseKeepTries = 0;

  /** The dialog whose whole post list was asked for, and which class it was. */
  let reuseLoadedDialog = null;
  let reuseLoadedClass = '';
  /** A newer load supersedes the one in flight, so a class switch is never lost. */
  let reuseLoadGen = 0;
  let reuseEmptyTimer = 0;

  const DIALOG_SELECTOR = '[role="dialog"], [aria-modal="true"]';
  /** Text that marks a dialog as the reuse-post flow when its rows carry no link. */
  const REUSE_LABEL_RE =
    /\breuse post\b|\breuse\b|\bréutiliser\b|\breutilizar\b|\bwiederverwenden\b|\briutilizza\b|\breaproveitar\b|重新使用|再使用/;
  /** The control that asks a reuse list for its next page. */
  const REUSE_MORE_RE =
    /^(?:show|load|view|see)\s+more\b|^(?:afficher|voir)\s+plus\b|^mostrar\s+m[aá]s\b|^mehr\s+anzeigen\b/i;

  function normalizeQuery(value) {
    return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  /** Everything a post can be found by: its title, its body and its labels. */
  function searchableText(el) {
    return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function buildSearchBar({ id, placeholder, label, className }) {
    const bar = document.createElement('div');
    bar.id = id;
    bar.className = `cpp-ui cpp-search-bar ${className}`;
    bar.innerHTML = `
      <svg class="cpp-search-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z"/></svg>
      <input class="cpp-search-input" type="search" autocomplete="off" spellcheck="false"
        aria-label="${label}" placeholder="${placeholder}">
      <span class="cpp-search-status" role="status" aria-live="polite" hidden></span>
      <button type="button" class="cpp-search-clear" aria-label="Clear search" title="Clear search" hidden>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
      </button>
    `;
    return bar;
  }

  function updateSearchBarChrome(bar, count, hasQuery, noun) {
    if (!bar) return;
    const clear = bar.querySelector('.cpp-search-clear');
    const status = bar.querySelector('.cpp-search-status');
    if (clear) clear.hidden = !hasQuery;
    if (!status) return;
    const one = noun || 'post';
    const many = one === 'class' ? 'classes' : `${one}s`;
    let text = '';
    if (hasQuery) {
      text = count ? (count === 1 ? `1 ${one}` : `${count} ${many}`) : `No ${many} match`;
    }
    status.hidden = !hasQuery;
    if (status.textContent !== text) status.textContent = text;
  }

  function wireSearchBar(bar, onQuery) {
    const input = bar.querySelector('.cpp-search-input');
    const clear = bar.querySelector('.cpp-search-clear');
    if (!input || !clear) return;
    input.addEventListener('input', () => onQuery(input.value));
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !input.value) return;
      event.preventDefault();
      event.stopPropagation();
      input.value = '';
      onQuery('');
    });
    clear.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      input.value = '';
      onQuery('');
      input.focus();
    });
  }

  // ── Classwork search ──

  function postSearchBar() {
    return document.getElementById('cpp-search');
  }

  function searchSectionFor(container) {
    const section = container.closest('[data-topic-id], section, [role="region"]');
    if (!section || section === document.body || section === document.documentElement) return null;
    return section;
  }

  /** Google-collapsed topics opened for the current query, to put back after. */
  const searchExpandedTopics = new Set();

  /** Google's own topic accordion button, when the topic is collapsed. */
  function collapsedTopicButton(container) {
    const section = searchSectionFor(container);
    if (!section) return null;
    const btn = section.querySelector(
      'button[jsname="ix0Hvc"], [role="button"][jsname="ix0Hvc"]'
    );
    if (!btn || !btn.isConnected) return null;
    return btn.getAttribute('aria-expanded') === 'false' ? btn : null;
  }

  /**
   * Put every topic the search opened back the way Classroom had it. Only the
   * accordions this search clicked are touched; a topic the user expanded
   * themselves stays expanded.
   */
  function restoreSearchExpandedTopics() {
    const buttons = Array.from(searchExpandedTopics);
    searchExpandedTopics.clear();
    for (const btn of buttons) {
      if (!btn.isConnected) continue;
      if (btn.getAttribute('aria-expanded') !== 'true') continue;
      triggerClick(btn);
    }
  }

  /**
   * Hide every post that does not contain the query, and every topic left with
   * no matches. A topic with matches shows all of them at once, rather than
   * five at a time, so a hit can never be parked behind the scroll window. A
   * topic Classroom has collapsed is opened for the search and collapsed again
   * when the query is cleared.
   */
  function applyPostSearch(groups) {
    // Applying a filter hides every topic's "View all" bar, which is exactly
    // the layout the drag shadow is measuring against. Wait for the drop.
    if (isDragging) {
      pendingPostSearch = true;
      return;
    }
    for (const el of Array.from(document.querySelectorAll(`.${CLASS.searchFiltering}`))) {
      el.classList.remove(CLASS.searchFiltering);
    }
    for (const el of Array.from(document.querySelectorAll(`.${CLASS.searchHidden}`))) {
      // The reuse dialog runs its own search. Putting its filtered posts back
      // here would leave that search looking like it does nothing.
      if (reuseDialogEl && reuseDialogEl.contains(el)) continue;
      el.classList.remove(CLASS.searchHidden);
    }
    for (const el of Array.from(document.querySelectorAll(`.${CLASS.searchEmpty}`))) {
      el.classList.remove(CLASS.searchEmpty);
    }

    let matches = 0;
    const query = postSearchQuery;
    if (!query) restoreSearchExpandedTopics();
    if (query) {
      const groupMap = groups || collectGroups(getMainElement());
      const collapsedToOpen = [];
      for (const [container, items] of groupMap) {
        let found = 0;
        for (const item of items) {
          if (searchableText(item).includes(query)) found++;
          else item.classList.add(CLASS.searchHidden);
        }
        matches += found;
        if (found) {
          container.classList.add(CLASS.searchFiltering);
          const accordion = collapsedTopicButton(container);
          if (accordion) collapsedToOpen.push(accordion);
        }
        const section = searchSectionFor(container);
        if (section) section.classList.toggle(CLASS.searchEmpty, found === 0);
      }
      // Open the collapsed topics after every post has been filtered, so a
      // click that makes Classroom re-render cannot undo the classes above.
      for (const accordion of collapsedToOpen) {
        if (!accordion.isConnected) continue;
        if (accordion.getAttribute('aria-expanded') !== 'false') continue;
        searchExpandedTopics.add(accordion);
        triggerClick(accordion);
      }
    }

    // While a query runs, the per-topic "View all" toggle has no job: the
    // whole topic is already showing every match.
    if (document.body) {
      document.body.classList.toggle(CLASS.searchActive, !!query);
    }

    postSearchMatches = matches;
    updateSearchBarChrome(postSearchBar(), matches, !!query);
    return matches;
  }

  /** Apply a search that was held back while a post was being dragged. */
  function flushPendingPostSearch() {
    if (!pendingPostSearch) return;
    pendingPostSearch = false;
    applyPostSearch();
  }

  function setPostSearch(value) {
    postSearchRaw = value;
    postSearchQuery = normalizeQuery(value);
    applyPostSearch();
  }

  function clearPostSearch() {
    const wasActive = !!postSearchQuery || !!postSearchRaw;
    postSearchRaw = '';
    postSearchQuery = '';
    postSearchMatches = 0;
    const bar = postSearchBar();
    if (bar) {
      const input = bar.querySelector('.cpp-search-input');
      if (input) input.value = '';
    }
    applyPostSearch();
    // Restore the windows and their controls that the filter stood down.
    if (wasActive && onClassworkContent()) scheduleScan(0);
  }

  function removePostSearchBar() {
    const bar = postSearchBar();
    if (!bar && !postSearchQuery && !postSearchRaw) return;
    if (bar) bar.remove();
    clearPostSearch();
    pruneClassworkToolbar();
  }

  /**
   * The bar rides in our floating panel with the Collapse all and Reverse order
   * buttons. Without that panel it is left out rather than put into the page
   * flow above the posts, where inserting it after load would shift everything
   * the user has already scrolled to.
   */
  function ensureSearchBar() {
    const toolbar = ensureClassworkToolbar();
    if (!toolbar) return;

    // The Create button and the Delete button belong to this island too,
    // whichever feature switch is off.
    ensureCreateButton();
    ensureSelectToggleButton();

    let bar = postSearchBar();
    if (!bar) {
      bar = buildSearchBar({
        id: 'cpp-search',
        placeholder: 'Search posts',
        label: 'Search Classwork posts',
        className: 'cpp-search-inline',
      });
      const input = bar.querySelector('.cpp-search-input');
      if (input) input.value = postSearchRaw;
      wireSearchBar(bar, setPostSearch);
    }

    bar.classList.add('cpp-search-inline');
    bar.classList.remove('cpp-search-block');

    ensureCollapseToggleButton();
    if (bar.parentElement !== toolbar) toolbar.insertBefore(bar, toolbar.firstElementChild);
    orderClassworkToolbar(toolbar);
    // The row Classroom draws above the posts may have grown since the last
    // pass, so put the island back under it.
    positionClassworkToolbar(toolbar);
    updateSearchBarChrome(bar, postSearchMatches, !!postSearchQuery);
  }

  // ── Archived classes search ──────────────────────────────────────────────

  /**
   * Classroom's archived-classes page lists every class the teacher has put
   * away. That list can be long, and the page has no filter of its own, so a
   * small floating island at the top middle of the page narrows it by class
   * title. It works like the Classwork box: X or Esc leaves the search and
   * puts every class back.
   */
  const ARCHIVED_PATH_RE = /\/h\/archived\/?$/i;
  /** A class's home link; archived cards link to it and nothing else does. */
  // Classroom class ids are base64-like, not only digits.
  const ARCHIVED_CLASS_LINK_RE = /^\/(?:u\/\d+\/)?c\/[A-Za-z0-9_-]+\/?$/;
  const ARCHIVED_HEADING_RE = /archived (?:classes|courses)/i;

  let archivedSearchRaw = '';
  let archivedMatches = 0;
  let archivedIslandEl = null;

  /**
   * How far Classroom's fixed top bar reaches down the window.
   *
   * The bar's markup is not stable, so walk down the middle of the page and
   * see how far the pinned overlay reaches. The island itself is skipped: it
   * is fixed too, and once it has been placed it would otherwise hide the bar
   * it is meant to sit below.
   */
  function archivedTopInset() {
    let inset = 0;
    const x = Math.round(window.innerWidth / 2);
    const limit = Math.min(window.innerHeight / 2, 240);
    for (let y = 1; y < limit; y += 4) {
      const stack = document.elementsFromPoint(x, y);
      const el = stack.find((node) => !node.closest(`.${CLASS.ui}`));
      if (!el) break;
      let pinned = null;
      for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.position !== 'fixed' && style.position !== 'sticky') continue;
        const rect = node.getBoundingClientRect();
        if (rect.height > 0 && rect.bottom > 0 && rect.top <= 1) {
          pinned = node;
          break;
        }
      }
      if (!pinned) break;
      inset = Math.max(inset, pinned.getBoundingClientRect().bottom, y);
    }
    return Math.round(inset);
  }

  function isArchivedClassesView() {
    if (ARCHIVED_PATH_RE.test(location.pathname)) return true;
    // Some builds route the page differently. The page's own heading is the
    // stable signal then -- and it is what the fixture can show.
    for (const heading of document.querySelectorAll('h1, h2, [role="heading"]')) {
      if (heading.closest(`.${CLASS.ui}`)) continue;
      if (!heading.getClientRects().length) continue;
      if (ARCHIVED_HEADING_RE.test((heading.textContent || '').trim())) return true;
    }
    return false;
  }

  function archivedSearchBar() {
    return document.getElementById('cpp-archived-search');
  }

  /** One link per class: the card's own title link, not a secondary action. */
  function archivedClassLinks() {
    const links = [];
    const seen = new Set();
    for (const a of document.querySelectorAll('a[href]')) {
      if (a.closest(`.${CLASS.ui}`)) continue;
      // The left rail's class list also links to /c/<id>, but it is navigation,
      // not an archived-class card. Collapsed rail links have no box at all, so
      // require a real card-sized box as well.
      if (a.closest('nav, [role="navigation"], [role="menu"], [role="menubar"], [role="tree"]')) continue;
      if (a.getAttribute('aria-hidden') === 'true') continue;
      const box = a.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) continue;
      const path = linkPath(a);
      if (!path || !ARCHIVED_CLASS_LINK_RE.test(path)) continue;
      if (seen.has(path)) continue;
      seen.add(path);
      links.push(a);
    }
    return links;
  }

  /**
   * The card each class link belongs to: the largest ancestor that holds only
   * that class. Walking on into a box with another class in it would hide the
   * whole list for a query that matches one card.
   */
  function archivedClassCards(links) {
    const cards = new Set();
    for (const link of links) {
      let node = link;
      while (node.parentElement && node.parentElement !== document.body) {
        const parent = node.parentElement;
        const sharesBox = links.some(
          (other) => other !== link && parent.contains(other) && !node.contains(other)
        );
        if (sharesBox) break;
        node = parent;
      }
      cards.add(node);
    }
    return Array.from(cards).filter(
      (card) => !Array.from(cards).some((other) => other !== card && card.contains(other))
    );
  }

  /** The class's title only -- never the card's period, teacher or date. */
  function archivedClassTitle(card, link) {
    const heading = card.querySelector(
      '[role="heading"], h1, h2, h3, h4, h5, h6'
    );
    return normalizeQuery(((heading || link || {}).textContent) || '');
  }

  function clearArchivedFilter() {
    for (const el of Array.from(document.querySelectorAll(`.${CLASS.archivedHidden}`))) {
      el.classList.remove(CLASS.archivedHidden);
    }
    archivedMatches = 0;
  }

  function applyArchivedSearch() {
    clearArchivedFilter();
    const query = normalizeQuery(archivedSearchRaw);
    let matches = 0;
    if (query) {
      const links = archivedClassLinks();
      for (const card of archivedClassCards(links)) {
        const link = card.matches && card.matches('a[href]') ? card : card.querySelector('a[href]');
        const title = archivedClassTitle(card, link);
        if (title.includes(query)) matches++;
        else card.classList.add(CLASS.archivedHidden);
      }
    }
    archivedMatches = matches;
    updateSearchBarChrome(archivedSearchBar(), matches, !!query, 'class');
  }

  function setArchivedSearch(value) {
    archivedSearchRaw = value;
    applyArchivedSearch();
  }

  function ensureArchivedSearch() {
    if (!document.body) return null;
    let island = archivedIslandEl && archivedIslandEl.isConnected
      ? archivedIslandEl
      : document.getElementById('cpp-archived-island');
    if (!island) {
      island = document.createElement('div');
      island.id = 'cpp-archived-island';
      island.className = `cpp-ui ${CLASS.archivedIsland}`;
      island.setAttribute('role', 'group');
      island.setAttribute('aria-label', 'Search archived classes');

      const bar = buildSearchBar({
        id: 'cpp-archived-search',
        placeholder: 'Search archived classes',
        label: 'Search archived classes',
        className: 'cpp-search-archived',
      });
      wireSearchBar(bar, setArchivedSearch);
      island.appendChild(bar);
      document.body.appendChild(island);
    }
    archivedIslandEl = island;

    // The page's own top bar is fixed over the window. The island is centred
    // inside that bar, in its empty middle, so it never covers the class cards
    // below. Without a fixed bar it falls back to a small top inset.
    const barBottom = archivedTopInset();
    const islandHeight = island.offsetHeight || 50;
    const top = barBottom > islandHeight + 8
      ? `${Math.max(8, Math.round((barBottom - islandHeight) / 2))}px`
      : `${Math.max(12, barBottom + 12)}px`;
    if (island.style.top !== top) island.style.top = top;

    const bar = archivedSearchBar();
    if (bar) {
      const input = bar.querySelector('.cpp-search-input');
      if (input && input.value !== archivedSearchRaw) input.value = archivedSearchRaw;
    }
    // Cards can arrive after the first scan. Re-apply the query to whatever is
    // on the page now instead of leaving a stale filter behind.
    if (archivedSearchRaw) applyArchivedSearch();
    return island;
  }

  function removeArchivedSearch() {
    const island = document.getElementById('cpp-archived-island');
    if (island) island.remove();
    archivedIslandEl = null;
    archivedSearchRaw = '';
    clearArchivedFilter();
  }

  // ── Create > Reuse post search ──

  /** The row a post link belongs to: the largest subtree holding only that link. */
  function reuseRowFor(link, scope) {
    let node = link;
    while (node.parentElement && node.parentElement !== scope) {
      const parent = node.parentElement;
      const hasSiblingLink = Array.from(parent.querySelectorAll('a[href]')).some(
        (a) => a !== link && WORK_LINK_RE.test(linkPath(a))
      );
      if (hasSiblingLink) break;
      node = parent;
    }
    return node;
  }

  /**
   * The posts listed in the reuse dialog. Once a class is chosen, Classroom
   * renders that class's posts as listbox options carrying `data-stream-item-id`
   * (see the "Select post" dialog); the class picker's own options carry a
   * course id instead, so this scan never mistakes a class for a post (the
   * picker has its own scan in `reuseClassOptions`). Course work links and a
   * reuse-labelled list cover older markup.
   */
  /**
   * The post options of a reuse list. The stream item id marks a post rather
   * than a class, whether it sits on the option itself or on a node inside it.
   */
  function reusePostOptions(scope) {
    const rows = new Set();
    for (const marked of Array.from(scope.querySelectorAll('[data-stream-item-id]'))) {
      // The id by itself does not make something a post: Classroom also puts it
      // on layout containers (the Assignment editor's whole body carries one),
      // which are not lists and must never get a search box. A reused post is
      // an option of a listbox, or a node inside one.
      const inListbox = !!marked.closest('[role="listbox"]');
      const isOption =
        marked.getAttribute('role') === 'option' || !!marked.closest('[role="option"]');
      if (!inListbox && !isOption) continue;
      const row = marked.closest('[role="option"], [role="listitem"], li') || marked;
      if (row === scope || !scope.contains(row)) continue;
      // Rows our own search hid have no box, but they are exactly the rows the
      // search has to put back when the query is cleared, so they still count.
      if (!row.getClientRects().length && !row.classList.contains(CLASS.searchHidden)) continue;
      rows.add(row);
    }
    const all = Array.from(rows);
    // A wrapper that holds another row is a list, not a post.
    return all.filter((row) => !all.some((other) => other !== row && row.contains(other)));
  }

  function reusePostRows(dialog) {
    const listed = reusePostOptions(dialog);
    if (listed.length) return listed;

    const links = Array.from(dialog.querySelectorAll('a[href]')).filter((a) =>
      WORK_LINK_RE.test(linkPath(a))
    );
    const rows = new Set();
    if (links.length >= 2) {
      for (const link of links) {
        const row = reuseRowFor(link, dialog);
        if (row && row !== dialog) rows.add(row);
      }
      return Array.from(rows);
    }

    if (!REUSE_LABEL_RE.test(searchableText(dialog))) return [];

    // The class picker opens in the same dialog shell. Its options are classes,
    // not posts, so it must not get a post search of its own.
    const listbox = dialog.querySelector('[role="listbox"]');
    if (dialog.querySelector('[role="option"][data-course-id]')) return [];
    if (listbox && !/\bposts?\b/i.test(listbox.getAttribute('aria-label') || '')) return [];

    return Array.from(dialog.querySelectorAll('li, [role="listitem"], [role="option"]')).filter(
      (row) =>
        !row.querySelector('li, [role="listitem"], [role="option"]') &&
        // A row our own search hid still counts: it is a post of this class and
        // has to come back when the query is cleared.
        (row.getClientRects().length > 0 || row.classList.contains(CLASS.searchHidden)) &&
        searchableText(row).length > 0
    );
  }

  /**
   * The class options of the picker step. They are listbox options too, but they
   * carry a course id instead of a stream item id — that is what tells a class
   * from a post. As with the posts, a row our own search hid is still a class.
   */
  function reuseClassOptions(dialog) {
    return Array.from(dialog.querySelectorAll('[role="option"][data-course-id]')).filter(
      (row) =>
        (row.getClientRects().length > 0 || row.classList.contains(CLASS.searchHidden)) &&
        searchableText(row).length > 0
    );
  }

  /**
   * The class picker's listbox, when this dialog is on that step. The label is
   * what keeps an unrelated course list on another Classroom dialog from
   * getting a search box of its own.
   */
  function reuseClassPickerBox(dialog) {
    if (!dialog.querySelector('[role="option"][data-course-id]')) return null;
    for (const box of Array.from(dialog.querySelectorAll('[role="listbox"]'))) {
      if (!box.querySelector('[role="option"][data-course-id]')) continue;
      if (/(?:class|course)/i.test(box.getAttribute('aria-label') || '')) return box;
    }
    return null;
  }

  /**
   * Which class's posts are on screen, taken from its first post. Classroom
   * keeps the same dialog shell when the user goes back and picks another
   * class, so the posts alone say whether this is still the class that was
   * loaded in full.
   */
  function reuseClassSignature(dialog) {
    for (const row of reusePostOptions(dialog)) {
      const marked = row.hasAttribute('data-stream-item-id')
        ? row
        : row.querySelector('[data-stream-item-id]');
      if (marked) return marked.getAttribute('data-stream-item-id') || '';
    }
    return '';
  }

  /**
   * Is this a class whose list was never fetched to the end? A dialog that has
   * just opened, or a list whose first post is not the one that was loaded, is
   * a class that still needs loading — including when the user switched
   * classes without the picker being scanned in between.
   */
  function reuseNeedsLoad(dialog, signature) {
    if (reuseLoadedDialog !== dialog) return true;
    if (!signature) return false;
    return reuseLoadedClass !== signature;
  }

  /** Whatever the box is filtering right now, and which kind of thing it is. */
  function reuseTargets(dialog) {
    const classes = reuseClassOptions(dialog);
    if (classes.length) return { rows: classes, mode: 'classes' };
    return { rows: collectReuseRows(dialog), mode: 'posts' };
  }

  /**
   * Move the box between the class picker and the chosen class's posts. A query
   * written for one list means nothing in the other — left in place it would
   * hide every class the moment the picker came back — so the box is emptied.
   */
  function setReuseMode(mode) {
    if (reuseMode === mode) return;
    reuseMode = mode;
    clearReuseHidden();
    reuseSearchRaw = '';
    reuseSearchQuery = '';
    if (mode === 'classes') reuseLoadedDialog = null;
    const input = reuseBarEl && reuseBarEl.querySelector('.cpp-search-input');
    if (input) {
      input.value = '';
      input.placeholder = mode === 'classes' ? 'Search classes' : 'Search posts from this class';
      input.setAttribute(
        'aria-label',
        mode === 'classes' ? 'Search classes to select' : 'Search posts to reuse'
      );
    }
    updateSearchBarChrome(reuseBarEl, 0, false, mode === 'classes' ? 'class' : 'post');
  }

  /** The deepest element that contains every listed post. */
  function commonAncestorOf(rows) {
    if (!rows.length) return null;
    let node = rows[0];
    while (node.parentElement) {
      const parent = node.parentElement;
      if (rows.every((row) => parent.contains(row))) return parent;
      node = parent;
    }
    return null;
  }

  /** Is this element in the page and DRAWN? A parked node has no box. */
  function elOnScreen(el) {
    return !!el && el.isConnected && el.getClientRects().length > 0;
  }

  /**
   * The list cell the strip is laid over: the listbox's own parent, so the strip
   * still has somewhere to sit while Classroom has the list itself hidden.
   */
  function reuseDockAnchor(dialog, rows) {
    const geo = rows && rows.length ? rows : reusePostRows(dialog);
    if (!geo.length) return null;
    const box = (geo[0].closest && geo[0].closest('[role="listbox"]')) || null;
    const cell = box && box.parentElement ? box.parentElement : null;
    if (elOnScreen(cell)) return cell;
    if (elOnScreen(box)) return box;
    const list = commonAncestorOf(geo);
    return elOnScreen(list) ? list : null;
  }

  /**
   * Give the list back the top padding the strip was holding open. Only padding
   * we put there is taken back: a value that came with the list, or with a node
   * Classroom cloned from a padded list, is not ours to clear.
   */
  function releaseDockPadding() {
    const anchor = reuseDockAnchorEl;
    if (anchor && anchor.isConnected && anchor.dataset.cppDockPad === '1') {
      anchor.style.paddingTop = anchor.dataset.cppDockPadPrev || '';
      delete anchor.dataset.cppDockPadPrev;
      delete anchor.dataset.cppDockPad;
    }
    reuseDockAnchorEl = null;
    reuseDockPad = 0;
  }

  /**
   * Put the box over the top of the list, and hold the list's first post below
   * it. The box is deliberately NOT inside the dialog: Classroom's renderer
   * deletes nodes it did not render, and it did exactly that to this strip and
   * to the box inside it wherever inside the dialog they were put — in the list,
   * beside it, in the list's column. Fixed to the page, the strip is never in
   * the tree Classroom walks, so there is nothing for it to delete and nothing
   * to put back. Only the strip's own style and the list's top padding change;
   * an aligned strip changes nothing.
   */
  function placeReuseDock(dialog, rows) {
    const dock = reuseDockEl;
    if (!dock || !dialog || !dialog.isConnected || !elOnScreen(dialog)) return false;
    const anchor = reuseDockAnchor(dialog, rows);
    if (!anchor) return false;
    if (dock.parentElement !== document.body) document.body.appendChild(dock);
    const area = anchor.getBoundingClientRect();
    if (!area.width) return false;
    const height = Math.round(dock.getBoundingClientRect().height) || 0;
    const width = Math.round(area.width) + 'px';
    const left = Math.round(area.left) + 'px';
    const top = Math.round(area.top) + 'px';
    if (dock.style.width !== width) dock.style.width = width;
    if (dock.style.left !== left) dock.style.left = left;
    if (dock.style.top !== top) dock.style.top = top;
    if (anchor !== reuseDockAnchorEl) {
      releaseDockPadding();
      reuseDockAnchorEl = anchor;
      // A node Classroom cloned from the list we padded carries our padding; it
      // is not the list's own, so it must not come back when the strip leaves.
      anchor.dataset.cppDockPadPrev =
        anchor.style.paddingTop === height + 'px' ? '' : anchor.style.paddingTop || '';
      anchor.dataset.cppDockPad = '1';
    }
    const pad = height + 'px';
    if (anchor.style.paddingTop !== pad) anchor.style.paddingTop = pad;
    reuseDockPad = height;
    if (!elOnScreen(dock)) return false;
    reuseKeepTries = 0;
    return true;
  }

  /**
   * Is the strip in the page, over the top of the list, with the list still held
   * open under it? Anything else is a spot Classroom has moved out from under it.
   */
  function dockSettled(dialog) {
    const dock = reuseDockEl;
    const anchor = reuseDockAnchorEl;
    if (!dock || !anchor || !dialog) return false;
    if (dock.parentElement !== document.body) return false;
    if (!elOnScreen(dock) || !anchor.isConnected || !elOnScreen(anchor)) return false;
    if (!dialog.contains(anchor)) return false;
    if (Math.abs(dock.getBoundingClientRect().top - anchor.getBoundingClientRect().top) > 1) {
      return false;
    }
    return anchor.dataset.cppDockPad === '1' && anchor.style.paddingTop === reuseDockPad + 'px';
  }

  /** Follow the dialog when it scrolls, the window resizes, or the list moves. */
  function trackReuseDock() {
    if (reuseDockFrame) return;
    reuseDockFrame = window.requestAnimationFrame(() => {
      reuseDockFrame = 0;
      const dialog = reuseDialogEl;
      if (!reuseDockEl || !dialog) return;
      if (!dialog.isConnected || !elOnScreen(dialog)) {
        removeReuseSearch();
        return;
      }
      if (!dockSettled(dialog)) keepReuseBar(dialog);
    });
  }

  /** The dialog scrolls and the page does not: listen in the capture phase. */
  function watchReuseDock() {
    window.addEventListener('scroll', trackReuseDock, true);
    window.addEventListener('resize', trackReuseDock);
  }

  function unwatchReuseDock() {
    window.removeEventListener('scroll', trackReuseDock, true);
    window.removeEventListener('resize', trackReuseDock);
    if (reuseDockFrame) {
      window.cancelAnimationFrame(reuseDockFrame);
      reuseDockFrame = 0;
    }
  }

  function stopReuseKeeper() {
    if (reuseKeeper) {
      reuseKeeper.disconnect();
      reuseKeeper = null;
    }
    reuseKeeperDialog = null;
    reuseKeepTries = 0;
    if (reuseKeepTimer) {
      window.clearTimeout(reuseKeepTimer);
      reuseKeepTimer = 0;
    }
  }

  /**
   * Watch the open dialog itself. Classroom's renderer drops nodes it does not
   * know about — the strip, the box inside it, sometimes the list around them —
   * and waiting for the next scan to notice is what made the box look gone for
   * good. This puts it back in the same task, before the page is painted
   * without it.
   */
  function armReuseKeeper(dialog) {
    if (!dialog || reuseKeeperDialog === dialog) return;
    stopReuseKeeper();
    reuseKeeperDialog = dialog;
    reuseKeeper = new MutationObserver(() => {
      if (reuseDialogEl !== dialog) return;
      if (dockSettled(dialog)) {
        reuseKeepTries = 0;
        return;
      }
      keepReuseBar(dialog);
    });
    reuseKeeper.observe(dialog, { childList: true, subtree: true });
  }

  /** Put the box back where it belongs, without waiting for a scan. */
  function keepReuseBar(dialog) {
    if (!dialog || !dialog.isConnected || !reuseDockEl) return;
    if (!dockSettled(dialog)) {
      const targets = reuseTargets(dialog);
      setReuseMode(targets.mode);
      const rows = targets.rows;
      if (rows.length) reuseRows = rows;
      if (reuseRows.length && placeReuseDock(dialog, reuseRows)) {
        if (reuseSearchQuery && reuseBarEl && reuseBarEl.isConnected) applyReuseSearch();
      }
    }
    // Keep trying while the dialog is open: one page of a class can take
    // seconds, and giving up early is what left the box missing for good.
    if (!dockSettled(dialog) && !reuseKeepTimer && reuseKeepTries < 120) {
      reuseKeepTries++;
      reuseKeepTimer = window.setTimeout(() => {
        reuseKeepTimer = 0;
        if (reuseDialogEl === dialog) keepReuseBar(dialog);
      }, 120);
    }
  }

  function findReuseDialog() {
    const candidates = [];
    const seen = new Set();
    const add = (el) => {
      if (!el || seen.has(el) || !el.getClientRects().length) return;
      seen.add(el);
      candidates.push(el);
    };

    for (const el of Array.from(document.querySelectorAll(DIALOG_SELECTOR))) add(el);

    // Some builds draw the picker inside a plain overlay with no dialog role.
    // The listbox holding the post options is then the only marker, so its
    // surroundings are checked too.
    for (const box of Array.from(document.querySelectorAll('[role="listbox"]'))) {
      const classes = !!box.querySelector('[role="option"][data-course-id]');
      if (!classes && !reusePostOptions(box).length) continue;
      add(box.closest(DIALOG_SELECTOR));
      add(box.closest('[aria-modal], [role="presentation"], [role="region"]'));
      // A class list is reached through its dialog: the list's own parent cell
      // is not a dialog and must never be mistaken for one.
      if (!classes) add(box.parentElement);
    }

    for (const dialog of candidates) {
      if (!dialog.isConnected || !dialog.getClientRects().length) continue;
      if (reusePostRows(dialog).length >= 1) return dialog;
      if (reuseClassPickerBox(dialog)) return dialog;
    }
    return null;
  }

  /**
   * Every post row the reuse box owns: the rows Classroom lists now plus the
   * ones we filtered out ourselves. A hidden row has no box on screen, and
   * forgetting it is what used to leave posts missing after clearing the box.
   */
  function collectReuseRows(dialog) {
    const rows = reusePostRows(dialog);
    if (dialog !== reuseDialogEl) return rows;
    for (const row of reuseRows) {
      if (row !== dialog && row.isConnected && dialog.contains(row) && !rows.includes(row)) {
        rows.push(row);
      }
    }
    return rows;
  }

  /** Put back every post our own reuse search hid inside the dialog. */
  function clearReuseHidden() {
    if (!reuseDialogEl || !reuseDialogEl.isConnected) return;
    for (const el of Array.from(reuseDialogEl.querySelectorAll(`.${CLASS.searchHidden}`))) {
      el.classList.remove(CLASS.searchHidden);
    }
  }

  function applyReuseSearch() {
    if (!reuseBarEl || !reuseBarEl.isConnected) return;
    let matches = 0;
    const query = reuseSearchQuery;
    for (const row of reuseRows) {
      const hit = !query || searchableText(row).includes(query);
      row.classList.toggle(CLASS.searchHidden, !hit);
      if (hit) matches++;
    }
    updateSearchBarChrome(
      reuseBarEl,
      matches,
      !!query,
      reuseMode === 'classes' ? 'class' : 'post'
    );
  }

  function setReuseSearch(value) {
    reuseSearchRaw = value;
    reuseSearchQuery = normalizeQuery(value);
    // Every query starts from the whole list: the posts the last query hid are
    // put back first, so two searches never stack up and a row we lost track of
    // is found again by the scan that follows.
    clearReuseHidden();
    if (
      reuseDialogEl &&
      reuseDialogEl.isConnected &&
      reuseDialogEl.getClientRects().length
    ) {
      const targets = reuseTargets(reuseDialogEl);
      if (targets.rows.length) reuseRows = targets.rows;
    }
    applyReuseSearch();
  }

  function removeReuseSearch() {
    unwatchReuseDock();
    releaseDockPadding();
    if (reuseDockEl) reuseDockEl.remove();
    else if (reuseBarEl) reuseBarEl.remove();
    stopReuseKeeper();
    cancelReuseEmptyCheck();
    clearReuseHidden();
    for (const row of reuseRows) row.classList.remove(CLASS.searchHidden);
    reuseBarEl = null;
    reuseDockEl = null;
    reuseProgressEl = null;
    reuseToastEl = null;
    reuseToastCountEl = null;
    reuseDialogEl = null;
    reuseRows = [];
    reuseSearchRaw = '';
    reuseSearchQuery = '';
    reuseMode = 'posts';
    reuseLoadedDialog = null;
    reuseLoadedClass = '';
    reuseLoadGen++;
  }

  /**
   * The element that scrolls the listed posts, when the list sits in one. This
   * can be the scroller inside Classroom's listbox, which is the right node to
   * scroll for the next page — but it is never a place to put the box.
   */
  function reuseScrollShell(rows, dialog) {
    let node = commonAncestorOf(rows);
    while (node && node !== dialog && node !== document.body && node.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node;
      node = node.parentElement;
    }
    return null;
  }

  /** A "Show more"/"Load more" control inside the dialog, when it has one. */
  function reuseLoadMoreButton(dialog) {
    for (const btn of dialog.querySelectorAll('button, [role="button"]')) {
      if (!btn.getClientRects().length || btn.closest(`.${CLASS.ui}`)) continue;
      const text = (btn.textContent || '').replace(/\s+/g, ' ').trim();
      if (REUSE_MORE_RE.test(text)) return btn;
    }
    return null;
  }

  /** The element the dialog's posts scroll in, when they sit in one. */
  function reuseListScroller(rows, dialog) {
    const shell = reuseScrollShell(rows, dialog);
    if (shell) return shell;
    if (dialog.scrollHeight > dialog.clientHeight + 8) return dialog;
    return null;
  }

  // Classroom lists a class's posts a page at a time, so a box that only looks
  // at the rows on screen could never find a post on a later page. Scroll the
  // list (or press its "Show more") to ask for the next page, until two waves in
  // a row bring nothing new.
  const REUSE_MAX_LOAD_WAVES = 150;
  const REUSE_LOAD_WAIT_MS = 400;
  // Classroom fetches a page on demand, and a slow page can take seconds. Only
  // a long stretch with nothing new means the class has no more posts: the old
  // three quick waves gave up mid-class whenever a page was slow, which is why
  // a second class sometimes stopped loading after a few pages.
  const REUSE_LOAD_QUIET_WAVES = 10;

  /**
   * The thin line across the top of the strip, plus the toast that spells out
   * what is happening: the list is being filled in.
   */
  function setReuseProgress(on, count) {
    if (reuseProgressEl) reuseProgressEl.hidden = !on;
    if (reuseToastEl) {
      reuseToastEl.hidden = !on;
      if (reuseToastCountEl) {
        const n = Number(count) || 0;
        reuseToastCountEl.textContent = n ? `${n} found` : '';
        reuseToastCountEl.hidden = !n;
      }
    }
  }

  /**
   * Hide the posts while they are paged through. Only the box holding the
   * options is hidden, never the scroll area around it: that area has to keep
   * scrolling for Classroom to hand over the next page, and it is the thing the
   * dialog is sized by — hiding it is what stopped the pages arriving and left
   * the dialog taller afterwards. A hidden element keeps its layout, so the list
   * still scrolls, still asks for its next page, and its rows still measure; the
   * user just does not watch it jump to the bottom and back on every page.
   */
  function hideListForLoad(rows, dialog) {
    const target = commonAncestorOf(rows);
    if (!target || target === dialog || target === document.body || !target.isConnected) return null;
    // The box sits above the list, never in it; if it is somehow in here, leave
    // this node alone rather than hiding the box along with the posts.
    if (reuseDockEl && target.contains(reuseDockEl)) return null;
    const visible = target.style.visibility === 'hidden' ? '' : target.style.visibility;
    target.style.visibility = 'hidden';
    return { list: target, visible };
  }

  /**
   * Ask Classroom for every post of the chosen class, not just the page it
   * rendered. Silent on the page: a thin line across the top of the box is the
   * only sign, and the list is put back where the user had it once done.
   */
  async function loadAllReusePosts(dialog) {
    if (!dialog || !dialog.isConnected) return;
    // A new request takes over from the pass in flight instead of being dropped:
    // choosing another class while a page is still loading must still load that
    // class in full.
    const gen = ++reuseLoadGen;
    reuseLoadedDialog = dialog;
    reuseLoadedClass = reuseClassSignature(dialog);
    let startScroller = null;
    let startTop = 0;
    let hiddenList = null;
    try {
      let last = -1;
      let stable = 0;
      for (
        let wave = 0;
        wave < REUSE_MAX_LOAD_WAVES && stable < REUSE_LOAD_QUIET_WAVES;
        wave++
      ) {
        const rows = collectReuseRows(dialog);
        if (rows.length === last) stable++;
        else {
          stable = 0;
          last = rows.length;
        }
        const more = reuseLoadMoreButton(dialog);
        const scroller = reuseListScroller(rows, dialog);
        if (!more && !scroller) break;
        if (wave === 0) {
          startScroller = scroller;
          startTop = scroller ? scroller.scrollTop : 0;
        }
        setReuseProgress(true, rows.length);
        if (more) {
          triggerClick(more);
        } else {
          // Page through it with the posts hidden: the line at the top is the
          // only thing to watch, not the list racing to its end each wave. The
          // box holding the options can be handed back as a new node between
          // pages, so whatever holds them now is hidden again on every wave.
          hiddenList = hideListForLoad(collectReuseRows(dialog), dialog) || hiddenList;
          scroller.scrollTop = scroller.scrollHeight;
          scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
        }
        await new Promise((resolve) => window.setTimeout(resolve, REUSE_LOAD_WAIT_MS));
        if (gen !== reuseLoadGen) return;
        if (!dialog.isConnected || reuseDialogEl !== dialog || reuseMode === 'classes') return;
        reuseRows = collectReuseRows(dialog);
        setReuseProgress(true, reuseRows.length);
        // A page Classroom drew by replacing the scroll area leaves the strip
        // beside a node that is no longer there; put it back now, not later.
        if (!dockSettled(dialog) && reuseRows.length) placeReuseDock(dialog, reuseRows);
        // Posts that arrive behind a query are filtered like the rest.
        if (reuseSearchQuery) applyReuseSearch();
      }
    } finally {
      if (hiddenList && hiddenList.list.isConnected) {
        hiddenList.list.style.visibility = hiddenList.visible;
      }
      // A superseded pass leaves the strip and list to the newer one.
      if (gen !== reuseLoadGen) return;
      if (reuseDialogEl === dialog) setReuseProgress(false);
      if (reuseDialogEl === dialog && dialog.isConnected) {
        const rows = collectReuseRows(dialog);
        if (rows.length) reuseRows = rows;
        // The load was ours, not the user's, so leave the list where they had
        // it. Classroom hands back a replacement list while it draws the last
        // page, so find whichever node scrolls the posts now instead of the one
        // we started on — left at the bottom, the list hides its own top, and
        // with it anything sitting there.
        const scroller = startScroller && startScroller.isConnected
          ? startScroller
          : reuseListScroller(rows, dialog);
        if (scroller && scroller.scrollTop !== startTop) scroller.scrollTop = startTop;
        // The last page is drawn after our final scroll, so make sure the box is
        // still on screen next to the list that is on screen now.
        if (reuseDockEl && !dockSettled(dialog) && reuseRows.length) placeReuseDock(dialog, reuseRows);
        applyReuseSearch();
        // One more tracked pass after the render settles, in case Classroom
        // replaced the list's shell along with the last page.
        scheduleDialogSearch();
      }
    }
  }

  const REUSE_EMPTY_GRACE_MS = 700;
  // Classroom can take seconds to draw a freshly fetched page, and it empties
  // the list while it does. Waiting a moment and then taking the box away is
  // what made it vanish exactly when the loading finished.
  const REUSE_EMPTY_LONG_MS = 4000;

  /** The class picker step, which has options but no posts. */
  function reuseShowsClassPicker(dialog) {
    return !!dialog.querySelector('[role="option"][data-course-id]');
  }

  /**
   * The dialog keeps its shell while Classroom swaps the list inside it, so an
   * empty list means nothing for a moment. The picker is empty only while it is
   * being drawn, so it gets a short grace; a class's list can take seconds and
   * gets a long one.
   */
  function cancelReuseEmptyCheck() {
    if (!reuseEmptyTimer) return;
    window.clearTimeout(reuseEmptyTimer);
    reuseEmptyTimer = 0;
  }

  function scheduleReuseEmptyCheck() {
    if (reuseEmptyTimer) return;
    const current = reuseDialogEl;
    const wait = current && reuseShowsClassPicker(current) ? REUSE_EMPTY_GRACE_MS : REUSE_EMPTY_LONG_MS;
    reuseEmptyTimer = window.setTimeout(() => {
      reuseEmptyTimer = 0;
      const dialog = reuseDialogEl;
      if (!dialog) return;
      if (!dialog.isConnected || !dialog.getClientRects().length) {
        removeReuseSearch();
        return;
      }
      // An empty list is Classroom drawing the picker or the next page of a
      // class. The box sits outside the list and belongs to both steps, so
      // there is nothing to take away: look again instead of leaving the user
      // without a search box.
      scheduleDialogSearch();
    }, wait);
  }

  /**
   * Put the box above the chosen class's posts, once — then leave it alone.
   * Classroom repaints the list while it loads; the box keeps its node, its
   * query and its spot through those repaints instead of being rebuilt.
   */
  function syncReuseSearch() {
    const found = findReuseDialog();
    // The dialog outlives a repaint of its list: Classroom empties the listbox
    // while it fetches another page, and taking the box down for those moments
    // is what made it appear and then vanish.
    const tracked =
      reuseDialogEl && reuseDialogEl.isConnected && reuseDialogEl.getClientRects().length
        ? reuseDialogEl
        : null;
    const dialog = found || tracked;
    if (!dialog) {
      removeReuseSearch();
      return;
    }

    // The picker step and the post list share one dialog, so the box follows
    // the dialog from one to the other instead of being taken down and rebuilt.
    const targets = reuseTargets(dialog);

    // Same dialog, same box: keep the node being typed into, put it back if a
    // repaint dropped it, and keep the filter on whatever rows are there now.
    if (dialog === reuseDialogEl && reuseBarEl) {
      setReuseMode(targets.mode);
      const rows = targets.rows.length ? targets.rows : reuseRows;
      if (targets.rows.length) reuseRows = rows;
      armReuseKeeper(dialog);
      // A repaint can drop the box out of its strip. The strip is ours and lives
      // in the page, but the box inside it is ours too: put it back without
      // needing the posts to exist.
      if (reuseBarEl.parentElement !== reuseDockEl) reuseDockEl.append(reuseBarEl);
      // Over the top of whatever list is on screen now. While the list is where
      // it was this moves nothing; when Classroom has swapped the list out, the
      // strip follows the new one — the picker's list included.
      if (!placeReuseDock(dialog, rows)) scheduleDialogSearch();
      if (!rows.length) {
        // The list is empty while Classroom fetches or draws a page. Restart
        // the clock each pass: a list that keeps churning is still being drawn.
        cancelReuseEmptyCheck();
        scheduleReuseEmptyCheck();
        return;
      }
      cancelReuseEmptyCheck();
      // A class was just chosen on the picker step: fetch the rest of its posts
      // now, so a search can find a post Classroom has not drawn yet.
      if (
        reuseMode === 'posts' &&
        reuseNeedsLoad(dialog, reuseClassSignature(dialog))
      ) {
        loadAllReusePosts(dialog);
      }
      // Re-apply an active filter only: with no query every row is already
      // shown, and this keeps the DOM untouched while the user types.
      if (reuseSearchQuery && reuseBarEl.isConnected) applyReuseSearch();
      return;
    }

    const rows = targets.rows;
    if (!rows.length) {
      // Nothing to search yet. Look again shortly rather than forgetting the
      // dialog, so a repaint that emptied the list cannot lose the box.
      if (dialog === reuseDialogEl) scheduleDialogSearch();
      return;
    }

    if (reuseDockEl) reuseDockEl.remove();
    else if (reuseBarEl) reuseBarEl.remove();
    if (dialog !== reuseDialogEl) {
      // A dialog that opens later starts with an empty box, and the posts an
      // earlier query hid in this one are put back.
      for (const row of reuseRows) row.classList.remove(CLASS.searchHidden);
      clearReuseHidden();
      reuseSearchRaw = '';
      reuseSearchQuery = '';
      reuseMode = 'posts';
      releaseDockPadding();
    }
    cancelReuseEmptyCheck();
    reuseDialogEl = dialog;
    reuseRows = rows;
    const picker = targets.mode === 'classes';
    reuseMode = targets.mode;
    reuseBarEl = buildSearchBar({
      id: 'cpp-reuse-search',
      placeholder: picker ? 'Search classes' : 'Search posts from this class',
      label: picker ? 'Search classes to select' : 'Search posts to reuse',
      className: 'cpp-search-dialog',
    });
    const input = reuseBarEl.querySelector('.cpp-search-input');
    if (input) input.value = reuseSearchRaw;
    wireSearchBar(reuseBarEl, setReuseSearch);
    // The box and its loading line ride in one strip laid over the top of the
    // list. It is appended to the page, not to the dialog: Classroom deletes
    // nodes it did not render, wherever inside its dialog they are put.
    reuseDockEl = document.createElement('div');
    reuseDockEl.className = 'cpp-ui cpp-search-dock';
    reuseProgressEl = document.createElement('div');
    reuseProgressEl.className = 'cpp-reuse-progress';
    reuseProgressEl.setAttribute('role', 'progressbar');
    reuseProgressEl.setAttribute('aria-label', 'Loading every post');
    reuseProgressEl.hidden = true;
    reuseProgressEl.appendChild(document.createElement('span'));
    // The toast rides under the strip, over the top of the list, so the user
    // can see that the rest of the class is still being fetched. It is fixed
    // with the strip and outside the dialog for the same reason the strip is.
    reuseToastEl = document.createElement('div');
    reuseToastEl.className = 'cpp-ui cpp-reuse-toast';
    reuseToastEl.setAttribute('role', 'status');
    reuseToastEl.setAttribute('aria-live', 'polite');
    reuseToastEl.hidden = true;
    const toastText = document.createElement('span');
    toastText.className = 'cpp-reuse-toast-text';
    toastText.textContent = 'Loading posts… ';
    reuseToastCountEl = document.createElement('span');
    reuseToastCountEl.className = 'cpp-reuse-toast-count';
    reuseToastCountEl.setAttribute('aria-hidden', 'true');
    reuseToastCountEl.hidden = true;
    reuseToastEl.append(toastText, reuseToastCountEl);
    reuseDockEl.append(reuseProgressEl, reuseBarEl, reuseToastEl);
    armReuseKeeper(dialog);
    watchReuseDock();
    placeReuseDock(dialog, rows);
    applyReuseSearch();
    // Only the page Classroom rendered is on the page at this point, so fetch
    // the rest before the user starts looking for a post that is not in it.
    if (!picker && reuseNeedsLoad(dialog, reuseClassSignature(dialog))) {
      loadAllReusePosts(dialog);
    }
  }

  let dialogSearchTimer = 0;
  function scheduleDialogSearch() {
    if (dialogSearchTimer) return;
    dialogSearchTimer = window.setTimeout(() => {
      dialogSearchTimer = 0;
      syncReuseSearch();
    }, 150);
  }

  const expansionAttemptsByTopic = new Map();
  // Maximum View more clicks per topic. Google loads ~10 posts per click.
  // A topic with 50+ posts needs 4+ clicks. Set high enough to cover any real classroom.
  const MAX_EXPANSION_ATTEMPTS = 30;

  /**
   * Put Google's own "View more" buttons back on screen. They are only hidden
   * while the scroll areas load a topic's whole list; with the scroll areas off
   * Classwork should look and scroll exactly as Google rendered it.
   */
  function restoreNativeViewMore() {
    for (const btn of document.querySelectorAll('.cpp-native-view-more')) {
      btn.classList.remove('cpp-native-view-more');
    }
  }

  /**
   * Inject CSS to hide the native "View more" button for topics we manage.
   * Buttons are only hidden after we add `.cpp-native-view-more`, so topics
   * that have not been enhanced keep Google's normal button.
   */
  function injectViewMoreHidingCSS() {
    if (viewMoreCssInjected) return;
    const style = document.createElement('style');
    style.id = 'cpp-hide-view-more';
    style.textContent = `
      /* Classroom++ — Visually hide a native "View more" button we manage */
      .cpp-native-view-more {
        position: absolute !important;
        opacity: 0 !important;
        width: 1px !important;
        height: 1px !important;
        margin: 0 !important;
        padding: 0 !important;
        border: 0 !important;
        overflow: hidden !important;
        clip: rect(0, 0, 0, 0) !important;
        clip-path: inset(50%) !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
    viewMoreCssInjected = true;
    log('injected CSS to hide managed View more buttons');
  }

  /**
   * Strictly verify if an element is Google Classroom's native "View more" button.
   * Must NOT match topic accordion buttons, post menus, or other Classroom buttons.
   */
  function isViewMoreButton(btn) {
    if (!btn || !btn.isConnected) return false;

    // Must not be disabled
    if (btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true') {
      return false;
    }

    // Must not be inside a container that Google Classroom explicitly hid
    const hiddenAncestor = btn.closest('[style*="display: none"], [style*="display:none"], [hidden]');
    if (hiddenAncestor) {
      return false;
    }

    // Check aria-label specifically for "View more"
    const ariaLabel = (btn.getAttribute('aria-label') || '').trim().toLowerCase();
    if (ariaLabel.includes('view more')) {
      return true;
    }

    // Check inner text strictly
    const text = (btn.textContent || '').trim().toLowerCase();
    if (text === 'view more' || text.includes('view more posts') || text === 'afficher plus' || text === 'ver más') {
      return true;
    }

    // Check Google Classroom's topic overflow jsname="t6Kl7b"
    if (btn.getAttribute('jsname') === 't6Kl7b') {
      if (!ariaLabel || ariaLabel.includes('more') || text.includes('more')) {
        return true;
      }
    }

    return false;
  }

  /**
   * Safely dispatch click event to trigger Google Wiz/Closure actions without stealing focus.
   * Dispatches a full pointer event sequence (pointerdown → pointerup → click) because
   * Google's WIZ jsaction listens for pointerdown:FEiYhc and pointerup:mF5Elf in addition
   * to click:h5M12e. Using only .click() may miss the pointer handlers on slow-loading pages.
   */
  function triggerClick(el) {
    if (!el) return;
    try {
      const origFocus = el.focus;
      const origScroll = el.scrollIntoView;
      el.focus = () => {};
      el.scrollIntoView = () => {};
      const rect = el.getBoundingClientRect();
      const opts = {
        bubbles: true,
        cancelable: true,
        view: window,
        button: 0,
        clientX: rect.left + Math.min(rect.width / 2, 24),
        clientY: rect.top + rect.height / 2,
      };
      el.dispatchEvent(
        new PointerEvent('pointerdown', { ...opts, pointerId: 1, isPrimary: true, buttons: 1 })
      );
      el.dispatchEvent(new MouseEvent('mousedown', { ...opts, buttons: 1 }));
      el.dispatchEvent(
        new PointerEvent('pointerup', { ...opts, pointerId: 1, isPrimary: true, buttons: 0 })
      );
      el.dispatchEvent(new MouseEvent('mouseup', { ...opts, buttons: 0 }));
      el.dispatchEvent(new MouseEvent('click', opts));
      el.focus = origFocus;
      el.scrollIntoView = origScroll;
      if (document.activeElement === el) el.blur();
    } catch (_) {
      // Fallback to the native .click() if PointerEvent isn't supported
      try { el.click(); } catch (_2) {}
    }
  }

  /**
   * Topics whose posts we already fetched: when, and how many posts the topic
   * held in the DOM at that moment.
   *
   * Classroom re-renders the Classwork list by itself — often while the tab is
   * in the background — and a re-render drops the posts our "View more" clicks
   * fetched, leaving only Google's first batch behind a fresh "View more".
   * Time alone cannot tell a re-render apart from an untouched list: the post
   * count is the evidence. While a topic still holds at least as many posts as
   * we loaded, it is complete and its button is left alone; once it holds
   * fewer, the rest were thrown away and have to be fetched again. Topics not
   * remembered here are new and load at once, and after a real absence the
   * topics are fetched again so posts changed elsewhere are picked up.
   */
  const AUTO_LOAD_INTERVAL_MS = 15 * 60 * 1000;
  /** @type {Map<string, {at: number, posts: number}>} */
  const loadedTopicState = new Map();

  function topicIdFor(btn) {
    const node = btn.closest('[data-topic-id]');
    return node ? node.dataset.topicId || node.getAttribute('data-topic-id') || 'unknown' : 'unknown';
  }

  /** How many posts one topic's own post list currently holds. */
  function countTopicPosts(topicNode) {
    if (!topicNode) return 0;
    let most = 0;
    for (const list of topicNode.querySelectorAll('ol, [role="list"]')) {
      if (list.closest(SKIP_ANCESTOR_SELECTOR) || list.getAttribute('role') === 'menu') continue;
      const items = Array.from(list.children).filter(
        (c) =>
          (c.tagName === 'LI' ||
            c.getAttribute('role') === 'listitem' ||
            (c.matches && c.matches('[data-stream-item-id]'))) &&
          !c.classList.contains(CLASS.ui) &&
          !c.classList.contains(CLASS.controls)
      );
      if (items.length > most) most = items.length;
    }
    // Markup that is not a list of items still identifies its posts.
    if (most === 0) return topicNode.querySelectorAll('[data-stream-item-id]').length;
    return most;
  }

  /** The topic node with this id that is on screen, else the first match. */
  function topicNodeById(id) {
    let first = null;
    for (const node of document.querySelectorAll('[data-topic-id]')) {
      const nodeId = node.dataset.topicId || node.getAttribute('data-topic-id');
      if (nodeId !== id) continue;
      if (node.getClientRects().length) return node;
      if (!first) first = node;
    }
    return first;
  }

  /**
   * Is this button's topic still fully on screen from a load we already did?
   * A topic whose posts were re-rendered away holds fewer posts than we loaded,
   * so it is not complete and its "View more" is clicked again.
   */
  function isTopicAlreadyLoaded(btn) {
    const id = topicIdFor(btn);
    if (id === 'unknown') return false;
    const state = loadedTopicState.get(id);
    if (!state) return false;
    if (Date.now() - state.at > AUTO_LOAD_INTERVAL_MS) {
      loadedTopicState.delete(id);
      return false;
    }
    if (countTopicPosts(btn.closest('[data-topic-id]')) < state.posts) return false;
    return true;
  }

  /**
   * Find any genuine "View more" buttons that haven't been clicked yet.
   */
  function findUnclickedViewMore() {
    const results = [];
    const seen = new Set();

    const selectors = [
      'button[aria-label*="View more" i]',
      '[role="button"][aria-label*="View more" i]',
      'button[jsname="t6Kl7b"]',
      '[role="button"][jsname="t6Kl7b"]',
    ];
    const candidates = document.querySelectorAll(selectors.join(', '));
    for (const el of candidates) {
      const btn = el.closest('button, [role="button"]') || el;
      if (!seen.has(btn) && !btn.dataset.cppClicked && isViewMoreButton(btn) && !isTopicAlreadyLoaded(btn)) {
        const topicNode = btn.closest('[data-topic-id]');
        const topicId = topicNode ? topicNode.dataset.topicId || topicNode.getAttribute('data-topic-id') : 'unknown';
        const attempts = expansionAttemptsByTopic.get(topicId) || 0;
        if (attempts < MAX_EXPANSION_ATTEMPTS) {
          seen.add(btn);
          results.push(btn);
        }
      }
    }

    // Also check other buttons strictly for "View more" text
    const allButtons = document.querySelectorAll('button, [role="button"]');
    for (const btn of allButtons) {
      if (!seen.has(btn) && !btn.dataset.cppClicked && isViewMoreButton(btn) && !isTopicAlreadyLoaded(btn)) {
        const topicNode = btn.closest('[data-topic-id]');
        const topicId = topicNode ? topicNode.dataset.topicId || topicNode.getAttribute('data-topic-id') : 'unknown';
        const attempts = expansionAttemptsByTopic.get(topicId) || 0;
        if (attempts < MAX_EXPANSION_ATTEMPTS) {
          seen.add(btn);
          results.push(btn);
        }
      }
    }

    return results;
  }

  /**
   * Find the topic section that owns a post-list container.
   */
  function topicNodeForContainer(container) {
    return (
      container.closest('[data-topic-id]') ||
      container.closest('section, [role="region"], [aria-label*="Topic" i]') ||
      container.parentElement
    );
  }

  function topicIdForNode(node) {
    const topicNode = node && node.closest ? node.closest('[data-topic-id]') : null;
    return topicNode
      ? topicNode.dataset.topicId || topicNode.getAttribute('data-topic-id') || 'unknown'
      : 'unknown';
  }

  /**
   * Find the native "View more" button belonging to one topic only.
   */
  function findViewMoreForContainer(container) {
    const topicNode = topicNodeForContainer(container);
    if (!topicNode) return null;

    for (const btn of topicNode.querySelectorAll('button, [role="button"]')) {
      if (btn.dataset.cppClicked || !isViewMoreButton(btn)) continue;
      const attempts = expansionAttemptsByTopic.get(topicIdForNode(btn)) || 0;
      if (attempts < MAX_EXPANSION_ATTEMPTS) return btn;
    }
    return null;
  }

  /**
   * Hide the native button for an enhanced topic (our scroll window takes over).
   */
  function hideViewMoreForContainer(container) {
    injectViewMoreHidingCSS();
    const topicNode = topicNodeForContainer(container);
    if (!topicNode) return;
    for (const btn of topicNode.querySelectorAll('button, [role="button"]')) {
      if (btn.dataset.cppClicked || isViewMoreButton(btn)) {
        btn.classList.add('cpp-native-view-more');
      }
    }
  }

  /**
   * Count the posts Classroom++ actually sees: the list items of the topic post
   * lists inside the Classwork main area. Uses the same grouping as the scanner,
   * so menus and the To-do sidebar are not counted as posts.
   */
  function countLoadedPosts() {
    const main = getMainElement();
    // Count each post once. Two things used to inflate this number:
    //   - overlapping groups (a wrapper list and the topic list inside it both
    //     contributed the same posts), and
    //   - the previous class' topic lists, which Classroom leaves in the DOM
    //     (hidden) while switching classes, so a second load added the first
    //     class' posts to the total.
    const counted = new Set();
    for (const [container, items] of collectGroups(main)) {
      if (!container.getClientRects().length) continue;
      for (const item of items) counted.add(item);
    }
    return counted.size;
  }

  /**
   * Cheap counter used only to notice that a "View more" click appended posts.
   * Includes role="listitem" so fixtures and pages that don't expose
   * data-stream-item-id still report progress.
   */
  function currentPostCount() {
    const main = getMainElement();
    return main.querySelectorAll('[data-stream-item-id], [role="listitem"]').length;
  }

  // ── Loading one topic at a time ──────────────────────────────────────────

  /**
   * How many topics may have a native batch in flight at once. One topic's
   * batches have to run in order (Google renders one "View more" at a time),
   * so this is what decides how much of a class loads in parallel.
   */
  const MAX_PARALLEL_TOPICS = 16;

  /**
   * What the last load run did. A minute of loading used to be invisible; this
   * makes it measurable from the console (`__classroomPlusPlus.getLoadStats()`)
   * and from `diagnose()` on a real class.
   */
  const loadStats = {
    /** When this script started, i.e. roughly page load. */
    sessionStartAt: performance.now(),
    /** performance.now() when the last run started, and when its last batch landed. */
    startedAt: 0,
    finishedAt: 0,
    batches: 0,
    /** Clicks that added no posts: a stale or not-yet-wired View more. */
    emptyClicks: 0,
    /** The same count for the run in progress. */
    emptyThisRun: 0,
    topics: [],
    /** Full scans, and the time they spent reading layout. */
    scans: 0,
    scanMs: 0,
    /** When the first 5-post window appeared, relative to page load. */
    firstWindowAt: 0,
    /**
     * Every load run of this page. A later single-topic refetch must not hide
     * the big initial load, which is the one worth measuring.
     */
    runs: [],
    /** Totals per topic id across the whole session. */
    totals: new Map(),
  };

  /** A plain snapshot of the timings above, safe to serialise. */
  function loadStatsSnapshot() {
    return {
      /** Bumped when the instrumentation changes, so a stale script is obvious. */
      statsVersion: 3,
      sessionStartAt: Math.round(loadStats.sessionStartAt),
      startedAt: Math.round(loadStats.startedAt),
      finishedAt: Math.round(loadStats.finishedAt),
      batches: loadStats.batches,
      emptyClicks: loadStats.emptyClicks,
      scans: loadStats.scans,
      scanMs: Math.round(loadStats.scanMs),
      firstWindowAt: Math.round(loadStats.firstWindowAt),
      // The last run: the shape the first version of this hook reported.
      topics: loadStats.topics.map((topic) => ({ ...topic })),
      // Every run, and per-topic totals for the whole page session.
      runs: loadStats.runs.map((run) => ({ ...run })),
      totals: Array.from(loadStats.totals.values()).map((total) => ({ ...total })),
    };
  }

  /**
   * A content script runs in its own world, so DevTools' default (page) console
   * cannot see `window.__classroomPlusPlus`. Mirror the timing into an attribute
   * so it can be read from either console:
   *
   *   document.dispatchEvent(new Event('cpp-load-stats'));
   *   JSON.parse(document.documentElement.dataset.cppLoadStats)
   */
  function publishLoadStats() {
    try {
      document.documentElement.dataset.cppLoadStats = JSON.stringify(loadStatsSnapshot());
    } catch (_) {
      // A page that forbids the attribute is not worth failing a load over.
    }
  }

  // Publish as soon as the script runs: the attribute then exists before the
  // first scan, and its statsVersion proves which build is actually running.
  publishLoadStats();

  let groupKeySeq = 0;

  /**
   * The post list a native "View more" button belongs to.
   *
   * Classroom puts the button inside the topic section, after the list, so the
   * topic's own list is the one that grows. Markup with no topic wrapper falls
   * back to the nearest preceding list.
   */
  function listForViewMoreButton(btn) {
    const topicNode = btn.closest('[data-topic-id]');
    if (topicNode) {
      for (const list of topicNode.querySelectorAll('ol, [role="list"]')) {
        if (list.closest(SKIP_ANCESTOR_SELECTOR) || list.getAttribute('role') === 'menu') continue;
        if (list.children.length) return list;
      }
    }
    for (let node = btn.previousElementSibling; node; node = node.previousElementSibling) {
      if (node.matches && node.matches('ol, [role="list"]') && node.children.length) return node;
    }
    const parent = btn.parentElement;
    if (parent && parent !== document.body) {
      for (const list of parent.querySelectorAll('ol, [role="list"]')) {
        if (list.closest(SKIP_ANCESTOR_SELECTOR) || !list.children.length) continue;
        return list;
      }
    }
    return null;
  }

  /** A stable key for one topic's pipeline (no data-topic-id required). */
  function viewMoreGroupKey(btn, list) {
    const topicNode = btn.closest('[data-topic-id]');
    const topicId = topicNode ? topicNode.getAttribute('data-topic-id') : '';
    if (topicId) return `topic:${topicId}`;
    if (list) {
      if (!list._cppGroupKey) list._cppGroupKey = `list:${++groupKeySeq}`;
      return list._cppGroupKey;
    }
    if (!btn._cppGroupKey) btn._cppGroupKey = `button:${++groupKeySeq}`;
    return btn._cppGroupKey;
  }

  /** One topic that still holds posts behind Google's "View more". */
  function truncatedTopicEntry(btn) {
    const list = listForViewMoreButton(btn);
    const topicNode = btn.closest('[data-topic-id]');
    return {
      key: viewMoreGroupKey(btn, list),
      list,
      topicNode,
      btn,
    };
  }

  /** Posts this topic currently has on screen, used to spot a new batch. */
  function topicPostCount(entry) {
    if (entry.list && entry.list.isConnected) return entry.list.children.length;
    if (entry.topicNode && entry.topicNode.isConnected) return countTopicPosts(entry.topicNode);
    return currentPostCount();
  }

  /**
   * Resolve when this topic's own click adds posts. Only this topic is watched,
   * so four topics can load at once without one slow batch holding up the rest.
   */
  function waitForTopicBatch(entry, before, timeoutMs = EXPANSION_WAIT_TIMEOUT, pageGuard = null) {
    return new Promise((resolve) => {
      let settled = false;
      let observer = null;
      let poll = 0;
      let timeout = 0;

      const finish = (grew) => {
        if (settled) return;
        settled = true;
        if (observer) observer.disconnect();
        clearInterval(poll);
        clearTimeout(timeout);
        resolve(grew);
      };

      const check = () => {
        if (settled) return;
        if (topicPostCount(entry) > before) {
          if (pageGuard) pageGuard.restore();
          finish(true);
        }
      };

      const hasDirectList = entry.list && entry.list.isConnected;
      const target = hasDirectList ? entry.list : entry.topicNode;
      if (target && target.isConnected) {
        observer = new MutationObserver(check);
        // Observe only direct children on the post <ol> so inner Wiz hydration
        // mutations inside each card never spam check().
        observer.observe(target, { childList: true, subtree: !hasDirectList });
      }
      // Polling covers a response that replaces the list (fixtures, re-renders)
      // and anything a scoped observer would miss.
      poll = setInterval(check, 40);
      timeout = setTimeout(() => finish(topicPostCount(entry) > before), timeoutMs);
      check();
    });
  }

  /** The topic's native button, refetched after each batch replaced it. */
  function nextViewMoreFor(entry) {
    if (entry.list && entry.list.isConnected) {
      const btn = findViewMoreForContainer(entry.list);
      if (btn) return btn;
    }
    if (entry.topicNode && entry.topicNode.isConnected) {
      for (const btn of entry.topicNode.querySelectorAll('button, [role="button"]')) {
        if (btn.dataset.cppClicked || !isViewMoreButton(btn)) continue;
        const attempts = expansionAttemptsByTopic.get(entry.key) || 0;
        if (attempts < MAX_EXPANSION_ATTEMPTS) return btn;
      }
    }
    return null;
  }

  /**
   * Google usually renders the next batch's button with the posts, but on a
   * slow response it can appear a beat later. Waiting for it is what tells a
   * finished topic apart from a paused one: 300 ms was too eager and marked a
   * topic complete with posts still waiting behind "View more".
   */
  function waitForNextButton(entry, timeout = 440) {
    const immediate = nextViewMoreFor(entry);
    if (immediate) return Promise.resolve(immediate);
    if (document.visibilityState === 'hidden') return Promise.resolve(null);
    return new Promise((resolve) => {
      let settled = false;
      let observer = null;
      let poll = 0;
      let timer = 0;

      const finish = (btn) => {
        if (settled) return;
        settled = true;
        if (observer) observer.disconnect();
        document.removeEventListener('visibilitychange', onVis);
        clearInterval(poll);
        clearTimeout(timer);
        resolve(btn || null);
      };

      const check = () => {
        if (settled) return;
        const btn = nextViewMoreFor(entry);
        if (btn) finish(btn);
      };

      const onVis = () => {
        if (document.visibilityState === 'hidden') finish(null);
      };
      document.addEventListener('visibilitychange', onVis);

      const target = entry.topicNode || entry.list;
      if (target && target.isConnected) {
        observer = new MutationObserver(check);
        observer.observe(target, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['style', 'hidden', 'disabled', 'aria-disabled'],
        });
      }
      poll = setInterval(check, 25);
      timer = setTimeout(() => finish(nextViewMoreFor(entry)), timeout);
      check();
    });
  }

  /** How far a topic is from what the user is looking at; on screen is 0. */
  function topicDistance(entry) {
    const node = entry.topicNode || entry.list || entry.btn;
    if (!node || !node.isConnected) return Number.MAX_SAFE_INTEGER;
    const rect = node.getBoundingClientRect();
    if (!rect.width && !rect.height) return Number.MAX_SAFE_INTEGER - 1;
    if (rect.bottom < 0) return -rect.bottom;
    if (rect.top > window.innerHeight) return rect.top - window.innerHeight;
    return 0;
  }

  /** Re-apply the 5-post window to the topic that just gained posts. */
  function refreshLoadedTopic(entry, complete) {
    const list = entry.list;
    if (!list || !list.isConnected) return;
    if (!stateByContainer.has(list)) return;
    const items = Array.from(list.children).filter((child) => !child.classList.contains(CLASS.ui));
    if (!items.length) return;
    // Mid-load the window keeps its place; the single alignment to the true
    // newest post happens once the topic's own last batch has arrived.
    const st = stateByContainer.get(list);
    if (complete && st) {
      // The topic is finished, so past scrolling no longer protects a
      // part-loaded position: the completion alignment must land on the newest
      // post. Anything the user does from here on is respected again by the
      // late re-centre below.
      st.centered = false;
      st.userTouched = false;
    }
    applyWindow(list, items, complete);
    if (complete) settleOnLatestPost(list);
  }

  /**
   * Google can re-render a topic's list a moment after its last batch arrives,
   * which drops the scroll window back to its start. Centre the newest post
   * again once that layout has settled — but never over the user: if they
   * scroll or click the topic after it finished, their position wins.
   */
  function settleOnLatestPost(container) {
    const recentre = () => {
      const st = stateByContainer.get(container);
      if (!st || st.expanded || st.userTouched || !container.isConnected) return;
      const items = Array.from(container.children).filter(
        (child) => !child.classList.contains(CLASS.ui)
      );
      if (!items.length) return;
      alignLatestPostToMiddle(container, items, findLatestPostIndex(items), isReversed);
      st.centered = true;
    };
    window.setTimeout(recentre, 250);
  }

  /**
   * Clicking Google's button can make its handler focus or reveal the new
   * posts, and the browser then scrolls the page to them. Loading must never
   * move the page, so the position is put back after each such click. A real
   * scroll from the user (a trusted event) cancels the guard for that batch.
   */
  function keepPageStill(top) {
    let released = false;
    let userMoved = false;

    const mark = (event) => {
      // Our own synthetic pointer events are not the user scrolling.
      if (event && event.isTrusted === false) return;
      userMoved = true;
    };
    const options = { capture: true, passive: true };
    window.addEventListener('wheel', mark, options);
    window.addEventListener('touchstart', mark, options);
    window.addEventListener('keydown', mark, true);
    window.addEventListener('pointerdown', mark, true);

    // Chrome's own scroll anchoring moves the page by a few pixels to keep the
    // visible posts steady when something above them changes height. Leave that
    // alone; only a real jump is undone.
    const JUMP_PX = 4;
    const restore = () => {
      if (released || userMoved) return;
      if (Math.abs(window.scrollY - top) > JUMP_PX) {
        window.scrollTo({ top, behavior: 'instant' });
      }
    };

    requestAnimationFrame(restore);

    return {
      restore,
      release() {
        released = true;
        window.removeEventListener('wheel', mark, options);
        window.removeEventListener('touchstart', mark, options);
        window.removeEventListener('keydown', mark, true);
        window.removeEventListener('pointerdown', mark, true);
      },
    };
  }

  /** A next "View more" that only lands after the posts it belongs to. */
  const NEXT_BUTTON_TIMEOUT = 420;
  /** Maximum concurrent in-flight batch clicks across topics. */
  const MAX_ACTIVE_CLICKS = 24;

  /**
   * Record what one topic's load did, once it has settled.
   */
  function finishTopicRun(entry, stats, complete) {
    entry.stats = null;
    // Only a topic whose pipeline reached the end of it may be remembered as
    // loaded. A run that was paused by a tab switch or leaving Classwork stops
    // with posts still behind "View more", and must be picked up again.
    entry.complete = !!complete;
    if (!stats) return null;

    stats.posts = topicPostCount(entry);
    stats.ms = Math.round(performance.now() - stats.startedAt);
    const result = { id: stats.id, posts: stats.posts, batches: stats.batches, ms: stats.ms };
    loadStats.topics.push(result);

    const total = loadStats.totals.get(entry.key) ||
      { id: entry.key, runs: 0, batches: 0, posts: 0, ms: 0 };
    total.runs += 1;
    total.batches += result.batches;
    total.posts = result.posts;
    total.ms += result.ms;
    loadStats.totals.set(entry.key, total);

    publishLoadStats();
    return result;
  }

  /**
   * Priority semaphore for active batch clicks: visible topics (smallest
   * topicDistance) always acquire slots ahead of off-screen topics, while
   * confirmation waits hold zero slots and never block other topics.
   */
  function createClickSemaphore(limit) {
    let active = 0;
    const waiters = [];

    const dispatch = () => {
      while (active < limit && waiters.length > 0) {
        let bestIndex = 0;
        let bestDist = topicDistance(waiters[0].entry);
        for (let i = 1; i < waiters.length; i++) {
          const d = topicDistance(waiters[i].entry);
          if (d < bestDist) {
            bestDist = d;
            bestIndex = i;
          }
        }
        const next = waiters.splice(bestIndex, 1)[0];
        active++;
        next.resolve();
      }
    };

    return {
      acquire(entry) {
        if (active < limit && waiters.length === 0) {
          active++;
          return Promise.resolve();
        }
        return new Promise((resolve) => {
          waiters.push({ entry, resolve });
          // Schedule dispatch on microtask if slots happen to be free
          if (active < limit) Promise.resolve().then(dispatch);
        });
      },
      release() {
        active = Math.max(0, active - 1);
        dispatch();
      },
    };
  }

  /**
   * Load one topic to the end completely independently of every other topic.
   * Holds a semaphore slot only while an actual click's batch RPC is in flight.
   */
  async function loadTopicPosts(entry, semaphore, latencyHint) {
    const stats = entry.stats || {
      id: entry.key,
      posts: topicPostCount(entry),
      batches: 0,
      ms: 0,
      startedAt: performance.now(),
    };
    entry.stats = stats;
    let waitRetries = 0;

    for (;;) {
      if (stats.batches >= MAX_EXPANSION_ATTEMPTS) break;
      if (!scrollWindowsEnabled || !onClassworkContent()) break;
      if (document.visibilityState === 'hidden') break;
      if (entry.topicNode && !entry.topicNode.isConnected) break;
      if (entry.list && !entry.list.isConnected) break;

      const btn = entry.btn && entry.btn.isConnected && !entry.btn.dataset.cppClicked
        ? entry.btn
        : nextViewMoreFor(entry);
      entry.btn = null;
      if (!btn) break;

      await semaphore.acquire(entry);
      // Re-check abort conditions after waiting in the queue
      const topicAlive =
        scrollWindowsEnabled &&
        onClassworkContent() &&
        document.visibilityState !== 'hidden' &&
        (!entry.topicNode || entry.topicNode.isConnected) &&
        (!entry.list || entry.list.isConnected);
      if (!topicAlive) {
        semaphore.release();
        break;
      }
      if (!btn.isConnected || !isViewMoreButton(btn)) {
        semaphore.release();
        const temporarilyDisabled =
          btn.isConnected &&
          (btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true');
        if (waitRetries < 100 && (temporarilyDisabled || !btn.isConnected)) {
          waitRetries++;
          const recovered = await waitForNextButton(
            entry,
            temporarilyDisabled ? EXPANSION_WAIT_TIMEOUT * 3 : NEXT_BUTTON_TIMEOUT
          );
          if (recovered) {
            entry.btn = recovered;
            continue;
          }
        }
        break;
      }

      const onScreen = topicDistance(entry) === 0;
      if (onScreen) loadingOnScreen.add(entry);

      let grew = false;
      let retry = false;
      try {
        btn.dataset.cppClicked = 'true';
        btn.classList.add('cpp-native-view-more');
        const attempts = (expansionAttemptsByTopic.get(entry.key) || 0) + 1;
        if (expansionAttemptsByTopic.size > 500) expansionAttemptsByTopic.clear();
        expansionAttemptsByTopic.set(entry.key, attempts);

        const before = topicPostCount(entry);
        retry = btn.dataset.cppRetry === 'true';
        const scrollYBefore = window.scrollY;
        const pageGuard = keepPageStill(scrollYBefore);
        const clickStarted = performance.now();
        triggerClick(btn);
        if (Math.abs(window.scrollY - scrollYBefore) > 0) {
          window.scrollTo({ top: scrollYBefore, behavior: 'instant' });
        }
        if (setupActive) noteSetupActivity();

        // After at least one successful batch, scale timeout to observed speed
        // so stale/inert buttons fail fast instead of stalling 2 seconds.
        const waitMs = retry
          ? EXPANSION_RETRY_TIMEOUT
          : stats.batches > 0 && latencyHint.maxBatchMs > 0
            ? Math.min(EXPANSION_WAIT_TIMEOUT, Math.max(700, Math.round(latencyHint.maxBatchMs * 3.5)))
            : EXPANSION_WAIT_TIMEOUT;

        grew = await waitForTopicBatch(entry, before, waitMs, pageGuard);
        if (grew) {
          const elapsed = performance.now() - clickStarted;
          if (elapsed > latencyHint.maxBatchMs) latencyHint.maxBatchMs = elapsed;
        }
        pageGuard.restore();
        pageGuard.release();
      } finally {
        if (onScreen) loadingOnScreen.delete(entry);
        semaphore.release();
      }

      if (!grew) {
        loadStats.emptyClicks++;
        loadStats.emptyThisRun++;
        // Retry once inline only if no batch has succeeded yet on this topic
        // (guards against clicking before Wiz finished hydrating on initial load).
        if (stats.batches === 0 && btn.isConnected && !retry && isViewMoreButton(btn)) {
          btn.dataset.cppRetry = 'true';
          delete btn.dataset.cppClicked;
          entry.btn = btn;
          continue;
        }
        // If batches already succeeded, this trailing button is inert: topic is complete!
        if (stats.batches > 0) {
          refreshLoadedTopic(entry, true);
          return finishTopicRun(entry, stats, true);
        }
        break;
      }
      delete btn.dataset.cppRetry;

      // If Google Wiz Incremental DOM reused the exact same <button> element and
      // kept it visible/enabled for the next page, allow it to be clicked again.
      if (btn.isConnected && isViewMoreButton(btn)) {
        delete btn.dataset.cppClicked;
      }

      stats.posts = topicPostCount(entry);
      stats.batches++;
      loadStats.batches++;
      log(`topic ${entry.key}: ${stats.posts} post(s) after batch ${stats.batches}`);

      if (entry.list && entry.list.isConnected) {
        refreshLoadedTopic(entry, false);
      }

      if (document.visibilityState === 'hidden') break;

      let nextBtn = nextViewMoreFor(entry);
      if (!nextBtn) {
        // Hold ZERO semaphore slots while waiting to confirm whether more posts exist.
        nextBtn = await waitForNextButton(entry, NEXT_BUTTON_TIMEOUT);
      }
      if (document.visibilityState === 'hidden') break;
      if (nextBtn) {
        entry.btn = nextBtn;
        continue;
      }

      // No button remains: topic is complete!
      refreshLoadedTopic(entry, true);
      return finishTopicRun(entry, stats, true);
    }

    return finishTopicRun(entry, stats, false);
  }

  /**
   * Load every truncated topic concurrently with priority for on-screen topics
   * and zero global wave barriers between topics. Also watches for new topics
   * that finish rendering into the DOM mid-run and starts them immediately.
   */
  async function loadAllTopics(entries, seen = null) {
    const semaphore = createClickSemaphore(MAX_ACTIVE_CLICKS);
    const latencyHint = { maxBatchMs: 0 };
    const seenKeys = seen || new Set(entries.map((entry) => entry.key));
    const pending = new Set();

    const startEntry = (entry) => {
      const p = loadTopicPosts(entry, semaphore, latencyHint).finally(() => {
        pending.delete(p);
      });
      pending.add(p);
    };

    for (const entry of entries) startEntry(entry);

    let discoverTimer = 0;
    let observer = null;
    const discoverMore = () => {
      if (!scrollWindowsEnabled || !onClassworkContent()) return;
      if (document.visibilityState === 'hidden') return;
      for (const btn of findUnclickedViewMore()) {
        const entry = truncatedTopicEntry(btn);
        if (seenKeys.has(entry.key)) continue;
        seenKeys.add(entry.key);
        entries.push(entry);
        startEntry(entry);
      }
    };

    const main = getMainElement();
    if (main && main.isConnected && seen) {
      observer = new MutationObserver(() => {
        if (discoverTimer) return;
        discoverTimer = window.setTimeout(() => {
          discoverTimer = 0;
          discoverMore();
        }, 40);
      });
      observer.observe(main, { childList: true, subtree: true });
    }

    try {
      while (pending.size > 0) {
        await Promise.all(Array.from(pending));
        if (seen) discoverMore();
      }
    } finally {
      if (observer) observer.disconnect();
      if (discoverTimer) clearTimeout(discoverTimer);
    }
  }

  /**
   * Mark programmatic scroll changes so they don't look like the user asking
   * for more posts.
   */
  function markProgrammaticScroll(container, ms = 700) {
    container._cppIgnoreScrollUntil = Date.now() + ms;
  }

  let expansionRequested = false;
  /** A request parked because the tab was in the background when it arrived. */
  let pendingExpansion = false;

  /**
   * Expand every topic in the background whenever there is something left to
   * fetch. A no-op when everything is already loaded, which is what keeps a
   * return trip to the Classwork tab from reloading anything.
   */
  function requestExpansion(delay = 0) {
    if (isExpanding || expansionRequested) return;
    // Only the scroll windows need every post. With them off the page is
    // Classwork's default view, so nothing is fetched in the background.
    if (!scrollWindowsEnabled) return;
    if (!onClassworkContent()) return;
    if (findUnclickedViewMore().length === 0) return;

    // Never fetch in the background. Classroom keeps rebuilding the list while
    // the tab is hidden, and the work was invisible — the bar was still
    // finishing when the tab came back. Replay the request once, on the way in.
    if (document.visibilityState === 'hidden') {
      pendingExpansion = true;
      return;
    }

    expansionRequested = true;
    window.setTimeout(() => {
      expansionRequested = false;
      triggerAutoExpansion();
    }, delay);
  }

  /**
   * Safety net for a Classwork view that appears without a mutation our
   * observer can see (switching classes reuses the previous class' DOM and new
   * topics can be revealed by style/attribute changes only). Without this, a
   * half-loaded topic stayed that way until the page was reloaded.
   */
  function ensurePostsLoaded() {
    if (document.visibilityState === 'hidden') return;
    if (isExpanding || expansionRequested) return;
    if (!scrollWindowsEnabled) return;
    if (!onClassworkContent()) return;
    if (findUnclickedViewMore().length === 0) return;
    requestExpansion(0);
  }

  /**
   * Cheap snapshot of what Classwork is currently showing. Classroom can put a
   * whole page on screen by revealing already-rendered nodes (style/attribute
   * changes) rather than by adding nodes, which the MutationObserver never
   * reports — that is why entering a class sometimes did nothing until a
   * reload. The poll below compares this snapshot and rescans on any change.
   */
  function viewSignature() {
    const topics = Array.from(document.querySelectorAll('[data-topic-id]'));
    let visibleTopics = 0;
    let firstVisibleId = '';
    for (const topic of topics) {
      if (!topic.getClientRects().length) continue;
      visibleTopics++;
      if (!firstVisibleId) firstVisibleId = topic.getAttribute('data-topic-id') || '';
    }
    return [
      location.pathname,
      topics.length,
      visibleTopics,
      // Topic ids differ per class, so switching between two classes with the
      // same number of topics still counts as a change.
      firstVisibleId,
    ].join('|');
  }

  let lastViewSignature = '';
  let pollTimer = 0;

  /** Timer-driven fallback for views the observer cannot see. */
  function pollView() {
    // Nothing here matters while the tab is in the background; resuming the tab
    // fires visibilitychange, which scans immediately.
    if (document.visibilityState === 'hidden') return;

    // Silent SPA navigation (history.pushState) fires no event of its own.
    if (location.pathname !== lastPath) onNavigationChange();

    const signature = viewSignature();
    const changed = signature !== lastViewSignature;
    // Also retry while Classwork is showing but nothing has been enhanced yet,
    // in case the first scan ran before the page was ready. Only scroll areas
    // make a topic count as enhanced, so this retry is pointless without them.
    const stuck =
      scrollWindowsEnabled &&
      activeContainers.size === 0 &&
      onClassworkContent() &&
      document.querySelectorAll('[data-topic-id]').length > 0 &&
      Date.now() - lastScanAt > 1500;

    if (changed) lastViewSignature = signature;
    if (changed || stuck) scheduleScan(0);

    ensurePostsLoaded();

    // Keep the toolbar button there and on screen. Classroom re-renders its
    // toolbar and parks old views in the DOM; a button dropped along the way, or
    // left inside a hidden toolbar, would otherwise stay that way until the next
    // unrelated scan (or a page reload). ensureSortToggleButton() respects the
    // reverseButton switch, so this never resurrects a button the user turned
    // off.
    if (isArchivedClassesView()) {
      ensureArchivedSearch();
    } else {
      removeArchivedSearch();
      if (onClassworkContent()) {
        ensureSortToggleButton();
        ensureSearchBar();
      } else if (classworkToolbar()) {
        // The other tabs draw their Calendar, Drive and settings buttons in the
        // same header row; a control we leave behind there crowds them out.
        removeClassworkToolbar();
      }
    }
    // A dialog opened or grown through a style change only is not seen by the
    // MutationObserver, so the poll also checks for it.
    scheduleDialogSearch();
    updateToolbarForModal();
  }

  /**
   * Load every post of every topic, nearest the viewport first. The 5-post
   * windows are already on the page by the time this runs, so none of this is
   * on the critical path: posts stream in topic by topic while the user can
   * already scroll, switch tabs or leave.
   */
  async function triggerAutoExpansion() {
    if (isExpanding) return;
    // The switch may have been turned off while this request was waiting.
    if (!scrollWindowsEnabled) return;

    const initial = findUnclickedViewMore();
    if (initial.length === 0) return;

    // One pipeline per topic, even if the page renders two buttons for it.
    const entries = [];
    const seen = new Set();
    for (const btn of initial) {
      const entry = truncatedTopicEntry(btn);
      if (seen.has(entry.key)) continue;
      seen.add(entry.key);
      entries.push(entry);
    }
    if (entries.length === 0) return;

    // Window every topic before fetching anything. Their heights then stay put
    // while posts stream in, so nothing else on the page has to move.
    if (!scan._running) scan();

    // Only the Classwork tab has posts to load, so only it gets the status pill.
    if (onClassworkContent()) {
      beginSetup();
      updateOverlay();
    }
    isExpanding = true;
    injectViewMoreHidingCSS();

    loadStats.startedAt = performance.now();
    loadStats.finishedAt = 0;
    loadStats.batches = 0;
    loadStats.emptyThisRun = 0;
    loadStats.topics = [];

    try {
      await loadAllTopics(entries, seen);
    } catch (err) {
      console.error('[Classroom++] auto expansion error:', err);
    } finally {
      isExpanding = false;
      loadingOnScreen.clear();
      loadStats.finishedAt = performance.now();
      loadStats.runs.push({
        startedAt: Math.round(loadStats.startedAt),
        finishedAt: Math.round(loadStats.finishedAt),
        batches: loadStats.batches,
        empty: loadStats.emptyThisRun,
        topics: entries.length,
        posts: loadStats.topics.reduce((count, topic) => count + topic.posts, 0),
      });
      if (loadStats.runs.length > 20) loadStats.runs.shift();
      publishLoadStats();
      noteSetupActivity();

      // Remember the topics that are now complete — and how many posts are on
      // screen for them — so a re-render that kept the posts fetches nothing,
      // while one that dropped them is noticed and fetched again.
      const stillTruncated = new Set(findUnclickedViewMore().map(topicIdFor));
      for (const entry of entries) {
        // A paused or interrupted pipeline is never "loaded".
        if (!entry.complete) continue;
        const id = entry.topicNode ? topicIdForNode(entry.topicNode) : 'unknown';
        if (id === 'unknown' || stillTruncated.has(id)) continue;
        const node = topicNodeById(id);
        if (!node) continue;
        loadedTopicState.set(id, { at: Date.now(), posts: countTopicPosts(node) });
      }
      if (loadedTopicState.size > 500) loadedTopicState.clear();

      // One last full pass for topics that appeared while the queue ran, then
      // centre only the topics that still need it: the ones loaded on the way
      // were already centred when their last batch landed, and re-aligning all
      // of them here was a second full round of scroll corrections after the
      // posts were already on screen. The page is never scrolled for them: the
      // user may be reading somewhere else by now.
      if (scrollWindowsEnabled) {
        if (scanTimer) {
          clearTimeout(scanTimer);
          scanTimer = 0;
        }
        scan();
        recenterAllTopics(false);
      }
      finishSetupIfIdle();
      if (CONFIG.debug) log('load finished', loadStats);
    }
  }

  function scan() {
    // Bulk deletion drives Classroom's own menus and dialogs one post at a
    // time. A scan mid-run would re-window the page under an open menu.
    if (postDeleteRunning) return;
    // Don't rearrange while posts are still being appended; triggerAutoExpansion
    // runs a final scan once every View more batch has arrived.
    // While a load runs, each topic's pipeline refreshes that topic as its own
    // batches land, so a full pass here would only add layout work. Turning the
    // scroll areas off mid-load must still be applied at once, though.
    if (isDragging || potentialDrag || (isExpanding && scrollWindowsEnabled) || scan._running) return;
    const scanStartedAt = performance.now();
    scan._running = true;
    try {
      // A different page or class is a fresh start: clear the per-topic click
      // budget so a topic that had hit the cap gets loaded after all (this is
      // what made switching classes sometimes need a full reload).
      if (location.pathname !== lastScanPath) {
        lastScanPath = location.pathname;
        expansionAttemptsByTopic.clear();
      }

      // The archived-classes page is its own list, not Classwork: it gets the
      // floating title search and nothing else.
      if (isArchivedClassesView()) {
        for (const container of Array.from(activeContainers)) teardown(container);
        removeAllMoveControls();
        removeClassworkToolbar();
        ensureArchivedSearch();
        return;
      }
      removeArchivedSearch();

      // The "To review" page has its own enhancement; its rows are not topic
      // posts and must never be turned into a 5-post scroll window.
      updateReviewMode();
      if (isToReviewView()) {
        for (const container of Array.from(activeContainers)) teardown(container);
        removeAllMoveControls();
        removeClassworkToolbar();
        return;
      }

      // Not the Classwork view: leave the page exactly as Classroom rendered it
      // (no wrapping, no hidden buttons, no overlay). Anything we added on a
      // previous view is undone — but only once the topic nodes are really gone.
      // While Classroom re-renders a class, or keeps another class' view parked
      // in the DOM, tearing down would strip a view we are about to reuse, so we
      // simply do nothing and let the next scan finish the job.
      if (!onClassworkContent()) {
        // The Reverse order, Collapse all and search controls live in the
        // global header toolbar, outside the parked view, so they all go away
        // here: on the Stream and People tabs that row belongs to Google.
        removeClassworkToolbar();
        // A different view means these per-topic counters are no longer useful.
        expansionAttemptsByTopic.clear();
        const parkedTopics = document.querySelector('[data-topic-id]');
        if (!parkedTopics && !isExpanding) {
          for (const container of Array.from(activeContainers)) teardown(container);
          removeAllMoveControls();
          cancelSetup();
        }
        return;
      }

      // Each Classwork feature has its own switch: turning one off only undoes
      // that feature and leaves the other two exactly as they are.
      if (reverseButtonEnabled) ensureSortToggleButton();
      else removeSortToggleButton();

      const main = getMainElement();
      const groups = collectGroups(main);

      if (scrollWindowsEnabled) {
        for (const [container, items] of groups) {
          if (!shouldHandle(container, items)) {
            if (activeContainers.has(container)) teardown(container);
            continue;
          }
          activeContainers.add(container);
          applyWindow(container, items);
        }

        for (const container of Array.from(activeContainers)) {
          if (!groups.has(container) || !container.isConnected) teardown(container);
        }
      } else {
        for (const container of Array.from(activeContainers)) teardown(container);
        // No scroll areas means the default Classwork page: nothing is being
        // loaded any more, and Google's own View more buttons are visible again.
        cancelSetup();
        restoreNativeViewMore();
      }

      // Each topic list flips on its own, whether or not it is a scroll window,
      // so the Reverse order button works with scroll areas switched off.
      for (const [container, items] of groups) {
        applySortOrderToContainer(container, items, isReversed);
      }

      if (moveOverlayAllowed()) {
        applyMoveControls(groups);
      } else if (document.querySelector(`.${CLASS.moveControls}`)) {
        removeAllMoveControls();
      }

      // Selection mode keeps its checkboxes on posts that appeared, and drops
      // the ones whose posts are gone.
      if (postSelectMode) syncPostSelection(groups);

      // The search box stays put while Classroom re-renders its toolbar, and an
      // active filter is re-applied to posts that arrived since the last pass.
      ensureSearchBar();
      if (postSearchQuery) applyPostSearch(groups);
      reportScan(groups);
    } catch (err) {
      console.error('[Classroom++] scan failed', err);
    } finally {
      scan._running = false;
      lastScanAt = Date.now();
      loadStats.scans++;
      loadStats.scanMs += performance.now() - scanStartedAt;
      // No noteSetupActivity() here: routine scans (SPA mutations, re-renders)
      // must not keep the global overlay alive. Only actual loading shows it.

      // A topic may have appeared with posts still behind "View more" (new
      // topic, new post, return trip). Finish loading it in the background.
      if (!isExpanding && isClassworkView() && findUnclickedViewMore().length > 0) {
        requestExpansion(0);
      }
    }
  }

  let lastScanPath = location.pathname;

  let lastReport = '';
  function reportScan(groups) {
    const summary = `enhanced=${activeContainers.size} groups=${groups.size} path=${location.pathname}`;
    if (summary !== lastReport) {
      lastReport = summary;
      console.info(`[Classroom++] active (${extensionVersion()}): ${summary}`);
    }
  }

  function extensionVersion() {
    try {
      return chrome.runtime.getManifest().version;
    } catch (_) {
      return '?';
    }
  }

  /**
   * Reset all enhanced topics to default:
   * Collapsed (5 posts visible) and re-aligned with latest post in the middle.
   */
  function resetAllToDefault() {
    for (const container of activeContainers) {
      const st = stateByContainer.get(container);
      if (st) {
        st.expanded = false;
        st.centered = false;
        container.classList.remove(CLASS.expanded);
      }
    }
  }

  /**
   * A Classwork route (/c/<id>/t/all, /w/<id>/t/<topicId>) or a query that
   * names the Classwork view. Archived classes render the same tab with
   * different chrome, so the route is the most reliable signal.
   */
  function isClassworkPath() {
    return (
      /\/t\/(?:all|[^/]+)\/?$/i.test(location.pathname) ||
      /[?&]tab=classwork\b/i.test(location.search)
    );
  }

  /**
   * Check if current page is within the Classwork section.
   *
   * Only the Classwork tab may be enhanced. Its topic sections are the only
   * place Classroom++ has anything to do; the class Stream, Home, Calendar,
   * People and the To-do page share the same URL prefix for a class, so a class
   * page is never treated as Classwork just because of its path.
   */
  function isClassworkView() {
    // A visible topic list means the Classwork view is the one on screen.
    const topicNode = document.querySelector('[data-topic-id]');
    if (topicNode && topicNode.getClientRects().length > 0) return true;

    // A classwork route or a title that names the Classwork view is
    // authoritative. Archived classes render the same tab with different
    // chrome — their tab strip is missing or does not expose the selected tab —
    // and requiring those signals made the extension skip every archived class
    // entirely.
    if (isClassworkPath()) return true;
    if (/(?:^|[-–—|·:]\s*)classwork\s*$/i.test(document.title || '')) return true;

    // Classroom's own navigation, because a class' Stream page shares the class
    // URL prefix with its Classwork tab.
    const activeTab = document.querySelector('[role="tab"][aria-selected="true"]');
    if (activeTab) return /classwork/i.test(activeTab.textContent || '');
    const currentLink = document.querySelector('a[aria-current="page"]');
    if (currentLink) return /classwork/i.test(currentLink.textContent || '');

    // Topic nodes exist but are hidden, with no other signal: another tab is
    // showing, so there is nothing to load (and no progress bar).
    return false;
  }

  /** The first topic section with a box on screen, or null when none has. */
  function firstVisibleTopic() {
    for (const topic of document.querySelectorAll('[data-topic-id]')) {
      if (topic.getClientRects().length) return topic;
    }
    return null;
  }

  /** Does any topic section currently have a visible box on screen? */
  function hasVisibleTopics() {
    return !!firstVisibleTopic();
  }

  /**
   * Are we looking at something Classroom++ should enhance?
   *
   * Visible topic sections are unambiguous — no other Classroom view (Home,
   * Stream, Calendar, People, To-do) renders topics — so they decide on their
   * own, no URL or tab-name guessing. That is what makes every class behave the
   * same, whatever the route looks like.
   *
   * A typed search counts too. It only exists while the user is searching
   * Classwork posts, and a query that matches nothing hides every topic — the
   * very thing the checks above read — so without this the page would look like
   * somewhere else and the search box would be torn down mid-search.
   */
  function onClassworkContent() {
    return hasVisibleTopics() || isClassworkView() || !!postSearchQuery;
  }

  let lastPath = location.pathname;
  let lastWasClasswork = isClassworkView();

  function onNavigationChange() {
    const currentPath = location.pathname;
    const currentIsClasswork = isClassworkView();

    // A page-level search belongs to the page it was typed on.
    if (currentPath !== lastPath) clearPostSearch();

    // When the user enters Classwork, or exits and comes back:
    if (currentIsClasswork && (!lastWasClasswork || currentPath !== lastPath)) {
      // Entering Classwork mounts the view fresh, so Classroom fetches that
      // class's posts by itself; nothing needs reloading.
      resetAllToDefault();
      scheduleScan(100);
      // Only loads (and only shows the bar) if something is still behind
      // "View more"; posts already on the page are reused as-is.
      requestExpansion(0);
    } else if (!currentIsClasswork && lastWasClasswork) {
      cancelSetup();
    }

    lastPath = currentPath;
    lastWasClasswork = currentIsClasswork;
    updateReviewMode();
    scheduleScan(100);
  }

  let scanTimer = 0;
  let lastScanAt = 0;
  function scheduleScan(customWait) {
    if (scanTimer) return;
    const wait = customWait || Math.max(100, 300 - (Date.now() - lastScanAt));
    scanTimer = window.setTimeout(() => {
      scanTimer = 0;
      scan();
    }, wait);
  }

  function isOurNode(node) {
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!el || !el.classList || !el.classList.contains) return false;
    return (
      el.classList.contains(CLASS.ui) ||
      el.classList.contains('cpp-loading-overlay') ||
      el.id === 'cpp-sort-toggle' ||
      el.closest(`.${CLASS.ui}`) !== null ||
      el.closest('.cpp-loading-overlay') !== null
    );
  }

  const observer = new MutationObserver((records) => {
    // The Reuse post dialog is not a Classwork topic list, so it is tracked on
    // its own — including while a Classwork load is streaming. Our own search
    // box and its counter change nothing about the dialog, and rescanning for
    // it on those mutations made the dialog jump every time the box redrew.
    if (records.some((record) => !isOurNode(record.target))) scheduleDialogSearch();
    // A dialog opening or closing changes what the island may sit over.
    scheduleToolbarModalGuard();

    // Ignore DOM mutations while dragging posts or while background expansion
    // is streaming batches (triggerAutoExpansion runs a final scan when done).
    if (isDragging || (isExpanding && scrollWindowsEnabled)) return;

    let hasRelevantChanges = false;

    for (const record of records) {
      if (record.type !== 'childList') continue;
      // A change inside our own chrome is never a Classroom change. Tests on
      // the added/removed nodes alone miss text we replace: a `textContent`
      // write detaches the old text node, and by the time this callback runs it
      // has no parent left to look at, so our own label rewrite read as a real
      // page mutation. That put the page in a loop — every scan rewrote the
      // label, the label queued another scan, several times a second, for as
      // long as Classwork stayed open. The record's target still says where it
      // happened, so our subtree is judged by that first.
      if (isOurNode(record.target)) continue;
      const addedNodes = Array.from(record.addedNodes);
      const allNodes = addedNodes.concat(Array.from(record.removedNodes));
      if (!allNodes.length) continue;
      if (allNodes.every(isOurNode)) continue;

      hasRelevantChanges = true;
    }

    if (!hasRelevantChanges) return;

    // New topics are enhanced silently. The scan itself starts a background
    // load only when a topic is actually truncated, so ordinary SPA mutations
    // never resurrect the loading bar.
    scheduleScan(120);
  });

  function diagnose() {
    const main = getMainElement();
    let groups = new Map();
    try {
      groups = collectGroups(main);
    } catch (err) {
      return { error: String(err) };
    }
    return {
      url: location.href,
      extensionVersion: extensionVersion(),
      isClassworkView: isClassworkView(),
      onClassworkContent: onClassworkContent(),
      visibleTopics: hasVisibleTopics(),
      title: document.title,
      topicsCount: document.querySelectorAll('[data-topic-id]').length,
      streamItemsCount: document.querySelectorAll('[data-stream-item-id]').length,
      roleMainFound: !!document.querySelector(MAIN_SELECTOR),
      h2Headings: main.querySelectorAll('h2').length,
      groups: Array.from(groups.entries()).map(([container, items]) => {
        const latestIdx = findLatestPostIndex(items);
        return {
          itemsCount: items.length,
          handled: shouldHandle(container, items),
          latestPostIndex: latestIdx,
          latestIsDraft: latestIdx >= 0 ? isDraftItem(items[latestIdx]) : false,
          hidden: container.getBoundingClientRect().width === 0,
        };
      }),
      enhanced: activeContainers.size,
      load: {
        batches: loadStats.batches,
        scans: loadStats.scans,
        scanMs: Math.round(loadStats.scanMs),
        firstWindowAt: Math.round(loadStats.firstWindowAt),
        topics: loadStats.topics.slice(),
      },
      sortButtonPresent: !!document.getElementById('cpp-sort-toggle'),
      collapseButtonFound: !!findCollapseAllButton(),
      collapseCandidates: Array.from(document.querySelectorAll('button, [role="button"]'))
        .filter((b) => b.getClientRects().length)
        .slice(0, 25)
        .map((b) => `${(b.getAttribute('aria-label') || '').trim()} | ${(b.textContent || '').trim()}`.slice(0, 80)),
    };
  }

  // ── To review: bulk "Mark as reviewed" ──────────────────────────────────

  const REVIEW_PATH_RE = /^\/(?:u\/\d+\/)?ta\/not-reviewed/;
  const REVIEW_ROW_SELECTOR = 'li[data-role="task-row"]';
  const REVIEW_MARK_LABEL_RE = /^mark as reviewed\b/i;

  let reviewActive = false;
  let reviewObserver = null;
  let reviewSyncTimer = 0;
  let reviewBar = null;
  let reviewBusy = false;
  let reviewMessage = '';
  let reviewMessageTimer = 0;
  let reviewAnchor = null; // last row toggled on its own, for shift-ranges
  const reviewSelected = new Set();

  /**
   * On the "To review" page each assignment is marked reviewed one at a time
   * through its "Assignment options" menu. This mode adds a checkbox per row
   * and a bar that marks every selected row in one go.
   */
  function isToReviewView() {
    if (REVIEW_PATH_RE.test(location.pathname)) return true;
    // Also covers fixtures and any rendered To review list regardless of URL.
    const row = document.querySelector(REVIEW_ROW_SELECTOR);
    return !!(row && row.getClientRects().length > 0);
  }

  function reviewRows() {
    return Array.from(document.querySelectorAll(REVIEW_ROW_SELECTOR));
  }

  function reviewMenuItemLabel(el) {
    return (el.getAttribute('aria-label') || el.textContent || '').trim();
  }

  /** Only rows whose options menu can mark the assignment reviewed. */
  function rowSupportsBulkReview(row) {
    const items = row.querySelectorAll('[role="menuitem"]');
    if (items.length) {
      return Array.from(items).some((item) => REVIEW_MARK_LABEL_RE.test(reviewMenuItemLabel(item)));
    }
    // Menus are rendered lazily on some Classroom versions.
    return !!row.querySelector(
      'button[aria-haspopup="menu"], [role="button"][aria-haspopup="menu"], button[aria-label*="options" i]'
    );
  }

  function reviewRowTitle(row) {
    const titleEl = row.querySelector('.YH8M6e, a[href*="/submissions/"] p, a[href*="/a/"] p');
    const text = titleEl && titleEl.textContent.trim();
    if (text) return text;
    const trigger = row.querySelector('button[aria-label*="options" i]');
    return ((trigger && trigger.getAttribute('aria-label')) || '')
      .replace(/^.*?options for\s*/i, '')
      .trim();
  }

  /** Markable rows in document order, i.e. the rows a shift-range can span. */
  function reviewRangeRows() {
    return reviewRows().filter((row) => !!row.querySelector('.cpp-review-box'));
  }

  /** Every row between two rows inclusive, or null if either is no longer listed. */
  function reviewRangeBetween(from, to) {
    const rows = reviewRangeRows();
    const a = rows.indexOf(from);
    const b = rows.indexOf(to);
    if (a < 0 || b < 0) return null;
    return rows.slice(Math.min(a, b), Math.max(a, b) + 1);
  }

  function setRowSelected(row, checked) {
    const box = row.querySelector('.cpp-review-box');
    if (box && box.checked !== checked) box.checked = checked;
    if (checked) reviewSelected.add(row);
    else reviewSelected.delete(row);
  }

  /**
   * A plain click selects one row and becomes the anchor. Shift-click selects
   * everything from the anchor to the clicked row, all in the clicked box's new
   * state, so a shift-click on a checked row clears the whole span.
   */
  function onReviewBoxClick(row, box, event) {
    if (reviewBusy) {
      box.checked = reviewSelected.has(row);
      return;
    }
    clearReviewMessage();

    const range = event.shiftKey && reviewAnchor ? reviewRangeBetween(reviewAnchor, row) : null;
    const affected = range || [row];
    for (const target of affected) setRowSelected(target, box.checked);

    reviewAnchor = row;
    updateReviewBar();
  }

  function addReviewCheckbox(row) {
    if (row.querySelector('.cpp-review-check')) return;
    row.classList.add('cpp-review-row');

    const wrap = document.createElement('span');
    wrap.className = 'cpp-review-check';
    wrap.addEventListener('click', (e) => e.stopPropagation());

    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'cpp-review-box';
    box.setAttribute('aria-label', `Select ${reviewRowTitle(row) || 'assignment'} for bulk review`);
    box.title = 'Shift-click to select a range';
    box.addEventListener('mousedown', (e) => e.stopPropagation());
    box.addEventListener('click', (e) => {
      e.stopPropagation();
      onReviewBoxClick(row, box, e);
    });

    wrap.appendChild(box);
    row.insertBefore(wrap, row.firstChild);
  }

  function ensureReviewBar() {
    if (reviewBar && reviewBar.isConnected) return reviewBar;

    const bar = document.createElement('div');
    bar.className = 'cpp-review-bar';
    bar.hidden = true;
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Bulk review actions');

    const allLabel = document.createElement('label');
    allLabel.className = 'cpp-review-all';
    const allBox = document.createElement('input');
    allBox.type = 'checkbox';
    allBox.className = 'cpp-review-all-box';
    allBox.setAttribute('aria-label', 'Select every assignment shown');
    allBox.addEventListener('change', () => {
      clearReviewMessage();
      reviewAnchor = null;
      for (const row of reviewRows()) {
        if (!row.querySelector('.cpp-review-box')) continue;
        setRowSelected(row, allBox.checked);
      }
      updateReviewBar();
    });
    const allText = document.createElement('span');
    allText.textContent = 'Select all';
    allLabel.appendChild(allBox);
    allLabel.appendChild(allText);

    const status = document.createElement('span');
    status.className = 'cpp-review-status';
    status.setAttribute('aria-live', 'polite');

    const run = document.createElement('button');
    run.type = 'button';
    run.className = 'cpp-review-run';
    run.addEventListener('click', () => markSelectedAsReviewed());

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'cpp-review-cancel';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => clearReviewSelection());

    bar.appendChild(allLabel);
    bar.appendChild(status);
    bar.appendChild(run);
    bar.appendChild(cancel);
    document.body.appendChild(bar);
    reviewBar = bar;
    return bar;
  }

  function setReviewText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  function clearReviewMessage() {
    reviewMessage = '';
    clearTimeout(reviewMessageTimer);
    reviewMessageTimer = 0;
  }

  function setReviewMessage(text, ms = 0) {
    reviewMessage = text;
    clearTimeout(reviewMessageTimer);
    reviewMessageTimer = 0;
    if (ms) {
      reviewMessageTimer = window.setTimeout(() => {
        reviewMessageTimer = 0;
        reviewMessage = '';
        updateReviewBar();
      }, ms);
    }
    updateReviewBar();
  }

  function updateReviewBar() {
    if (!reviewBar) return;

    let selected = 0;
    let selectable = 0;
    for (const row of reviewRows()) {
      const box = row.querySelector('.cpp-review-box');
      if (box) selectable++;
      const checked = reviewSelected.has(row);
      if (box && box.checked !== checked) box.checked = checked;
      if (box && box.disabled !== reviewBusy) box.disabled = reviewBusy;
      row.classList.toggle('cpp-review-selected', checked);
      if (checked) selected++;
    }

    const allBox = reviewBar.querySelector('.cpp-review-all-box');
    const status = reviewBar.querySelector('.cpp-review-status');
    const run = reviewBar.querySelector('.cpp-review-run');
    const cancel = reviewBar.querySelector('.cpp-review-cancel');

    const hide = selected === 0 && !reviewBusy;
    if (reviewBar.hidden !== hide) reviewBar.hidden = hide;

    if (allBox) {
      const allChecked = selected > 0 && selected === selectable;
      if (allBox.checked !== allChecked) allBox.checked = allChecked;
      const mixed = selected > 0 && !allChecked;
      if (allBox.indeterminate !== mixed) allBox.indeterminate = mixed;
      if (allBox.disabled !== reviewBusy) allBox.disabled = reviewBusy;
    }

    if (status) {
      const countText = selected === 1 ? '1 assignment selected' : `${selected} assignments selected`;
      setReviewText(status, reviewMessage || countText);
    }
    if (run) {
      setReviewText(run, selected === 1 ? 'Mark as reviewed' : `Mark ${selected} as reviewed`);
      const disabled = reviewBusy || selected === 0;
      if (run.disabled !== disabled) run.disabled = disabled;
    }
    if (cancel && cancel.disabled !== reviewBusy) cancel.disabled = reviewBusy;
  }

  function syncReviewRows() {
    if (!reviewActive) return;

    for (const row of reviewRows()) {
      // Skip rows that cannot be marked reviewed, and rows inside a collapsed
      // due-date group where the options menu cannot be opened.
      if (!rowSupportsBulkReview(row) || !row.getClientRects().length) {
        const existing = row.querySelector('.cpp-review-check');
        if (existing) existing.remove();
        row.classList.remove('cpp-review-row', 'cpp-review-selected');
        reviewSelected.delete(row);
        continue;
      }
      addReviewCheckbox(row);
    }

    for (const row of Array.from(reviewSelected)) {
      if (!row.isConnected) reviewSelected.delete(row);
    }
    updateReviewBar();
  }

  function scheduleReviewSync() {
    if (!reviewActive || reviewSyncTimer) return;
    reviewSyncTimer = window.setTimeout(() => {
      reviewSyncTimer = 0;
      syncReviewRows();
    }, 150);
  }

  function activateReviewMode() {
    reviewActive = true;
    document.documentElement.classList.add('cpp-review-mode');
    ensureReviewBar();
    if (!reviewObserver) {
      reviewObserver = new MutationObserver(scheduleReviewSync);
      reviewObserver.observe(document.body, { childList: true, subtree: true });
    }
    syncReviewRows();
  }

  function deactivateReviewMode() {
    if (!reviewActive && !reviewBar) return;
    reviewActive = false;
    document.documentElement.classList.remove('cpp-review-mode');
    reviewBusy = false;
    reviewMessage = '';
    clearTimeout(reviewMessageTimer);
    reviewMessageTimer = 0;
    clearTimeout(reviewSyncTimer);
    reviewSyncTimer = 0;
    if (reviewObserver) {
      reviewObserver.disconnect();
      reviewObserver = null;
    }
    reviewAnchor = null;
    reviewSelected.clear();
    for (const row of reviewRows()) {
      row.classList.remove('cpp-review-row', 'cpp-review-selected');
      const check = row.querySelector('.cpp-review-check');
      if (check) check.remove();
    }
    if (reviewBar) {
      reviewBar.remove();
      reviewBar = null;
    }
  }

  function updateReviewMode() {
    // The extra checkboxes/action bar are opt-in from the extension popup, and
    // they only ever exist on the To review tab.
    if (bulkReviewEnabled && isToReviewView()) {
      if (!reviewActive) activateReviewMode();
      else syncReviewRows();
    } else if (reviewActive) {
      deactivateReviewMode();
    }
  }

  function clearReviewSelection() {
    if (reviewBusy) return;
    clearReviewMessage();
    reviewAnchor = null;
    reviewSelected.clear();
    for (const row of reviewRows()) {
      const box = row.querySelector('.cpp-review-box');
      if (box) box.checked = false;
    }
    updateReviewBar();
  }

  function waitForCondition(condition, timeout = 2000, interval = 100) {
    return new Promise((resolve) => {
      const started = Date.now();
      const tick = () => {
        let result = null;
        try {
          result = condition();
        } catch (_) {}
        if (result) return resolve(result);
        if (Date.now() - started >= timeout) return resolve(null);
        window.setTimeout(tick, interval);
      };
      tick();
    });
  }

  function findReviewMenuTrigger(row) {
    const buttons = Array.from(
      row.querySelectorAll(
        'button[aria-haspopup="menu"], [role="button"][aria-haspopup="menu"], button[aria-label*="options" i]'
      )
    );
    return (
      buttons.find((btn) => /options/i.test(btn.getAttribute('aria-label') || '')) ||
      buttons[0] ||
      null
    );
  }

  function findMarkReviewedItem(row) {
    const direct = Array.from(row.querySelectorAll('button, [role="button"]')).find((el) =>
      REVIEW_MARK_LABEL_RE.test((el.getAttribute('aria-label') || '').trim())
    );
    if (direct) return direct;

    const isVisible = (el) => !!el.getClientRects().length;
    const inRow = Array.from(row.querySelectorAll('[role="menuitem"]')).filter((el) =>
      REVIEW_MARK_LABEL_RE.test(reviewMenuItemLabel(el))
    );
    const visibleInRow = inRow.find(isVisible);
    if (visibleInRow) return visibleInRow;

    // Open menus can be hoisted to the end of <body> instead of staying inline.
    for (const el of document.querySelectorAll('[role="menuitem"]')) {
      if (!REVIEW_MARK_LABEL_RE.test(reviewMenuItemLabel(el))) continue;
      if (isVisible(el) && !el.closest(REVIEW_ROW_SELECTOR)) return el;
    }
    // Closed menus keep their items in the DOM; the caller opens the menu first.
    return inRow[0] || null;
  }

  /** Open a row's options menu and click its "Mark as reviewed" action. */
  async function markRowAsReviewed(row) {
    if (!row.isConnected) return false;

    let item = findMarkReviewedItem(row);
    if (!item || !item.getClientRects().length) {
      const trigger = findReviewMenuTrigger(row);
      if (trigger) {
        triggerClick(trigger);
        item = await waitForCondition(() => {
          const found = findMarkReviewedItem(row);
          return found && found.getClientRects().length ? found : null;
        }, 1500);
      }
    }
    if (!item) return false;

    triggerClick(item);

    // Classroom drops the row from "To review" once the change is recorded
    // (some versions instead swap the row's action to "Mark as not reviewed").
    const finished = await waitForCondition(
      () => !row.isConnected || !rowSupportsBulkReview(row),
      5000
    );
    return !!finished;
  }

  async function markSelectedAsReviewed() {
    if (reviewBusy) return;
    const rows = reviewRows().filter((row) => reviewSelected.has(row));
    if (rows.length === 0) return;

    reviewBusy = true;
    updateReviewBar();

    let marked = 0;
    let failed = 0;
    for (let i = 0; i < rows.length; i++) {
      if (!isToReviewView()) break;
      setReviewMessage(`Marking ${i + 1} of ${rows.length}…`);
      const ok = await markRowAsReviewed(rows[i]);
      if (ok) {
        marked++;
        reviewSelected.delete(rows[i]);
      } else {
        failed++;
      }
    }

    reviewBusy = false;
    if (!reviewActive) return; // navigated away mid-run

    if (failed > 0) setReviewMessage(`${failed} of ${rows.length} could not be marked as reviewed.`, 6000);
    else setReviewMessage(`Marked ${marked} as reviewed.`, 4000);
  }

  // ── End To review bulk mode ──────────────────────────────────────────────

  function init() {
    loadInitialSettings();
    // Nothing is ever fetched or hidden outside the Classwork tab.
    if (isClassworkView()) injectViewMoreHidingCSS();
    setupGlobalDragHandlers();
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('resize', () => {
      // Re-measure the 5-post windows from scratch.
      for (const container of activeContainers) {
        const st = stateByContainer.get(container);
        if (!st) continue;
        st.windowHeight = 0;
        st.baseWindowHeight = 0;
        st.baseItemHeights = null;
      }
      // The posts moved with the window, so the island follows them.
      positionClassworkToolbar(classworkToolbar());
      scheduleScan();
    });
    window.addEventListener('popstate', onNavigationChange);
    window.addEventListener('hashchange', onNavigationChange);

    // One timer covers both jobs: noticing a Classwork view that appeared
    // without a mutation we could observe, and finishing posts Classroom still
    // holds behind "View more". It is paused while the tab is in the background.
    pollTimer = window.setInterval(pollView, 1200);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      // A paused load may have stopped before its next "View more" button was
      // rendered, so resume from what is on the page now instead of only
      // replaying a request that happened to arrive while the tab was hidden.
      pendingExpansion = false;
      requestExpansion(0);
      pollView();
    });
    // Release the timer if the page is put in the back/forward cache.
    window.addEventListener('pagehide', () => {
      clearInterval(pollTimer);
      pollTimer = 0;
    });
    window.addEventListener('pageshow', () => {
      if (!pollTimer) pollTimer = window.setInterval(pollView, 1200);
    });

    // Listen for genuine user tab clicks (e.g. clicking Classwork tab)
    document.addEventListener(
      'click',
      (e) => {
        // Ignore programmatic clicks dispatched by extension
        if (!e.isTrusted) return;

        const target = e.target.closest('a, button, [role="tab"]');
        if (!target) return;

        // Ignore clicks on our own toggle buttons
        if (target.classList.contains(CLASS.toggle) || target.closest(`.${CLASS.ui}`)) {
          return;
        }

        const role = target.getAttribute('role');
        const label = (target.getAttribute('aria-label') || '').toLowerCase();
        const text = (target.textContent || '').toLowerCase();
        const href = target.getAttribute('href') || '';

        // Only reset when user clicks the main Classwork navigation tab
        if (
          (role === 'tab' || target.tagName === 'A') &&
          (text.includes('classwork') || label.includes('classwork') || href.includes('/w/'))
        ) {
          // Reuse whatever is already loaded: no bar unless posts are missing.
          resetAllToDefault();
          scheduleScan(150);
          requestExpansion(150);
        }
      },
      true
    );

    // DevTools' default console is the page's world, where this script's
    // globals are invisible. Let it ask for the load timing through the DOM.
    document.addEventListener('cpp-load-stats', publishLoadStats);

    // Load every post of every topic, then apply the 5-post windows.
    // On later visits the posts are already in the DOM and nothing is fetched.
    scan();
    requestExpansion(0);
    publishLoadStats();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }

  // Test and diagnostic hooks
  window.__classroomPlusPlus = {
    scan,
    scheduleScan,
    diagnose,
    isDraftItem,
    findLatestPostIndex,
    alignLatestPostToMiddle,
    resetAllToDefault,
    expandAllTopics: triggerAutoExpansion,
    triggerAutoExpansion,
    requestExpansion,
    countLoadedPosts,
    isClassworkView,
    isToReviewView,
    isAllTopicsSelected,
    setPostSelectMode,
    isPostSelectMode: () => postSelectMode,
    syncPostSelection,
    openDeleteModal,
    deleteSelectedPosts: runPostDeletion,
    markSelectedAsReviewed,
    setBulkReviewEnabled(on) {
      bulkReviewEnabled = on !== false;
      updateReviewMode();
    },
    isBulkReviewEnabled: () => bulkReviewEnabled,
    setScrollWindowsEnabled(on) {
      scrollWindowsEnabled = on !== false;
      scan();
    },
    isScrollWindowsEnabled: () => scrollWindowsEnabled,
    setMoveOverlayEnabled(on) {
      moveOverlayEnabled = on !== false;
      scan();
    },
    isMoveOverlayEnabled: () => moveOverlayEnabled,
    setReverseButtonEnabled(on) {
      reverseButtonEnabled = on !== false;
      scan();
    },
    isReverseButtonEnabled: () => reverseButtonEnabled,
    // The single switch used before each feature had its own: it still flips
    // all three together for older callers.
    setClassworkLayoutEnabled(on) {
      scrollWindowsEnabled = on !== false;
      moveOverlayEnabled = on !== false;
      reverseButtonEnabled = on !== false;
      scan();
    },
    isClassworkLayoutEnabled: () =>
      scrollWindowsEnabled && moveOverlayEnabled && reverseButtonEnabled,
    ensurePostsLoaded,
    pollView,
    viewSignature,
    getLoadStats: loadStatsSnapshot,
    publishLoadStats,
    syncWindowHeight,
    toggleSortOrder,
    movePostByOne,
    movePostToTopic,
    topicTargets,
    ensureMoveControls,
    getIsReversed: () => isReversed,
    recenterAllTopics,
    ensureSortToggleButton,
    ensureSearchBar,
    ensureCreateButton,
    openCreateOptions,
    ensureArchivedSearch,
    applyArchivedSearch,
    setArchivedSearch,
    isArchivedClassesView,
    applyPostSearch,
    setPostSearch,
    clearPostSearch,
    syncReuseSearch,
    getPostSearchQuery: () => postSearchQuery,
    reset() {
      for (const container of Array.from(activeContainers)) teardown(container);
    },
  };
})();

