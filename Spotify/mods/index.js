(function () {
  "use strict";

  const AD_URL_PATTERNS = [
    /doubleclick\.net/i,
    /googlesyndication\.com/i,
    /googleadservices\.com/i,
    /imasdk\.googleapis\.com/i,
    /dai\.google\.com/i,
    /pagead2\.googlesyndication/i,
    /scorecardresearch\.com/i,
    /branch\.io/i,
    /appsflyer\.com/i,
    /conviva\.com/i,
    /adeventtracker\.spotify\.com/i,
    /spclient\.wg\.spotify\.com\/ad/i,
    /\/vmap(\?|$|\.)/i,
    /\/vast(\?|$|\.)/i,
    /\/adserver\//i,
    /\/ads?\//i,
    /bifrost.*ad/i,
    /telemetry|analytics|beacon/i
  ];

  function isAdUrl(url) {
    if (!url || typeof url !== "string") return false;
    return AD_URL_PATTERNS.some((pattern) => pattern.test(url));
  }

  // 1. Intercept fetch() to neutralize ad/VAST/VMAP requests
  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = async function (input, init) {
      const url = typeof input === "string" ? input : input && input.url;
      if (isAdUrl(url)) {
        return new Response("{}", {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }
      return originalFetch.apply(this, arguments);
    };
  }

  // 2. Intercept XMLHttpRequest for legacy player ad calls
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    this._tizenAdBlocked = isAdUrl(url);
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function () {
    if (this._tizenAdBlocked) {
      Object.defineProperty(this, "readyState", { value: 4, configurable: true });
      Object.defineProperty(this, "status", { value: 200, configurable: true });
      Object.defineProperty(this, "responseText", { value: "{}", configurable: true });
      Object.defineProperty(this, "response", { value: "{}", configurable: true });
      setTimeout(() => {
        this.dispatchEvent(new Event("readystatechange"));
        this.dispatchEvent(new Event("load"));
        this.dispatchEvent(new Event("loadend"));
      }, 0);
      return;
    }
    return origSend.apply(this, arguments);
  };

  // 3. DOM cleanup + fallback ad-skipper
  const AD_SELECTORS = [
    "[class*='ad-container']",
    "[class*='ad-overlay']",
    "[class*='ad-banner']",
    "[data-testid*='ad-']"
  ];

  function cleanAdDom() {
    AD_SELECTORS.forEach((selector) => {
      document.querySelectorAll(selector).forEach((el) => {
        el.style.display = "none";
      });
    });

    const skipBtn = document.querySelector(
      "button[class*='skip'], [data-testid*='skip-ad']"
    );
    if (skipBtn && typeof skipBtn.click === "function") {
      skipBtn.click();
    }
  }

  // 4. TV Remote Spatial Navigation (D-Pad focus ring) + Back/Media Keys
  const style = document.createElement("style");
  style.textContent =
    ".tb-tv-focus{outline:4px solid #00e5ff !important;outline-offset:3px !important;border-radius:8px !important;box-shadow:0 0 18px rgba(0,229,255,0.75) !important;transition:outline 0.1s ease;}";
  (document.head || document.documentElement).appendChild(style);

  let currentFocus = null;

  function getFocusableElements() {
    const nodes = document.querySelectorAll(
      "a[href], button, [role='button'], [role='link'], input, [tabindex]:not([tabindex='-1'])"
    );
    const list = [];
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      const r = el.getBoundingClientRect();
      if (r.width >= 20 && r.height >= 20) {
        const s = window.getComputedStyle(el);
        if (s.visibility !== "hidden" && s.display !== "none") {
          list.push({ el, rect: r });
        }
      }
    }
    return list;
  }

  function setFocus(el) {
    if (currentFocus && currentFocus !== el) {
      currentFocus.classList.remove("tb-tv-focus");
    }
    currentFocus = el;
    if (el) {
      el.classList.add("tb-tv-focus");
      if (typeof el.focus === "function") el.focus({ preventScroll: true });
      el.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
    }
  }

  function moveFocus(dir) {
    const items = getFocusableElements();
    if (!items.length) return false;
    if (!currentFocus || !document.contains(currentFocus)) {
      setFocus(items[0].el);
      return true;
    }
    const cur = currentFocus.getBoundingClientRect();
    const cx = cur.left + cur.width / 2;
    const cy = cur.top + cur.height / 2;

    let best = null;
    let bestScore = Infinity;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.el === currentFocus) continue;
      const r = item.rect;
      const ix = r.left + r.width / 2;
      const iy = r.top + r.height / 2;
      const dx = ix - cx;
      const dy = iy - cy;

      if (dir === "up" && dy >= -8) continue;
      if (dir === "down" && dy <= 8) continue;
      if (dir === "left" && dx >= -8) continue;
      if (dir === "right" && dx <= 8) continue;

      const primary = dir === "up" || dir === "down" ? Math.abs(dy) : Math.abs(dx);
      const secondary = dir === "up" || dir === "down" ? Math.abs(dx) : Math.abs(dy);
      const score = primary + secondary * 2.2;
      if (score < bestScore) {
        bestScore = score;
        best = item.el;
      }
    }
    if (best) {
      setFocus(best);
      return true;
    }
    return false;
  }

  window.addEventListener("keydown", function (e) {
    // D-Pad Arrow Keys (37=Left, 38=Up, 39=Right, 40=Down, 13=Enter)
    if (e.keyCode === 37 && moveFocus("left")) { e.preventDefault(); return; }
    if (e.keyCode === 38 && moveFocus("up")) { e.preventDefault(); return; }
    if (e.keyCode === 39 && moveFocus("right")) { e.preventDefault(); return; }
    if (e.keyCode === 40 && moveFocus("down")) { e.preventDefault(); return; }
    if (e.keyCode === 13 && currentFocus && document.contains(currentFocus)) {
      currentFocus.click();
      e.preventDefault();
      return;
    }

    // Samsung TV Return / Back key (10009)
    if (e.keyCode === 10009) {
      if (window.history.length > 1) {
        window.history.back();
      }
      e.preventDefault();
      return;
    }

    const video = document.querySelector("video");
    if (!video) return;

    // Play (415), Pause (19), Rewind (412), Fast-Forward (417)
    if (e.keyCode === 415) video.play();
    else if (e.keyCode === 19) video.pause();
    else if (e.keyCode === 412) video.currentTime = Math.max(0, video.currentTime - 10);
    else if (e.keyCode === 417) video.currentTime = Math.min(video.duration || 0, video.currentTime + 10);
  }, true);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", cleanAdDom);
  } else {
    cleanAdDom();
  }

  const observer = new MutationObserver(cleanAdDom);
  observer.observe(document.documentElement || document.body, {
    childList: true,
    subtree: true
  });
})();
