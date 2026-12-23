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
    /clevertap\.com/i,
    /moengage\.com/i,
    /googletagmanager\.com/i,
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

  // 1. Intercept fetch() to block ad URLs, strip JSON adBreaks, and clean HLS .m3u8 ad blocks
  function stripJsonAds(obj) {
    if (!obj || typeof obj !== "object") return obj;
    if (Array.isArray(obj)) return obj.map(stripJsonAds);
    const adKeys = ["adBreaks", "ads", "preroll", "midroll", "postroll", "vmap", "vast", "adConfig", "adParams", "adInfo"];
    for (const k of Object.keys(obj)) {
      if (adKeys.includes(k)) {
        obj[k] = Array.isArray(obj[k]) ? [] : null;
      } else if (typeof obj[k] === "object") {
        obj[k] = stripJsonAds(obj[k]);
      }
    }
    return obj;
  }

  function stripHlsAds(m3u8Text) {
    const lines = m3u8Text.split(/\r?\n/);
    const out = [];
    let inAd = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^#EXT-X-CUE-OUT/i.test(line) || /^#EXT-X-DATERANGE:.*(SCTE35|AD|CLASS=".*ad)/i.test(line)) {
        inAd = true;
        continue;
      }
      if (/^#EXT-X-CUE-IN/i.test(line)) {
        inAd = false;
        continue;
      }
      if (inAd) continue;
      out.push(line);
    }
    return out.join("\n");
  }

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
      const res = await originalFetch.apply(this, arguments);
      try {
        const ct = (res.headers && res.headers.get("content-type")) || "";
        if (ct.includes("application/json") && url && /play|playback|watch|detail|page|bff/i.test(url)) {
          const cloned = res.clone();
          const data = await cloned.json();
          const cleaned = stripJsonAds(data);
          return new Response(JSON.stringify(cleaned), {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers
          });
        }
        if ((ct.includes("mpegurl") || (url && /\.m3u8(\?|$)/i.test(url))) && res.ok) {
          const cloned = res.clone();
          const text = await cloned.text();
          if (/#EXT-X-CUE-OUT/i.test(text)) {
            return new Response(stripHlsAds(text), {
              status: res.status,
              statusText: res.statusText,
              headers: res.headers
            });
          }
        }
      } catch (_) {}
      return res;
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

  // 3. DOM cleanup + fallback ad-skipper & SSAI video fast-forwarder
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

    // Fallback: if an ad UI indicator is active while a video plays, mute & fast-forward
    const adBadge = document.querySelector(
      "[class*='ad-badge'], [class*='ad-timer'], [data-testid*='ad-timer'], [data-testid*='ad-badge']"
    );
    const video = document.querySelector("video");
    if (adBadge && video && video.duration && isFinite(video.duration) && video.duration < 180) {
      video.muted = true;
      if (video.currentTime < video.duration - 0.3) {
        video.currentTime = video.duration - 0.2;
      }
    }
  }

  // 4. Clean Fullscreen Styles (no zoom so fixed sidebars/loaders stay centered)
  function injectTvStyle() {
    if (document.getElementById("tb-tv-style")) return;
    const parent = document.head || document.documentElement;
    if (!parent) return;
    const tvStyle = document.createElement("style");
    tvStyle.id = "tb-tv-style";
    tvStyle.textContent =
      "html,body{overflow-x:hidden !important;}::-webkit-scrollbar{display:none !important;}*{animation-duration:0s !important;transition-duration:0s !important;backdrop-filter:none !important;}.tb-hover-el{outline:3px solid #00e5ff !important;outline-offset:2px !important;box-shadow:0 0 14px rgba(0,229,255,0.75) !important;}";
    parent.appendChild(tvStyle);
  }
  injectTvStyle();

  // 5. Virtual TV Mouse Pointer (fine 18px step + highlights element under pointer)
  const cursor = document.createElement("div");
  cursor.id = "tb-virtual-cursor";
  cursor.style.cssText =
    "display:none;position:fixed;width:20px;height:20px;border-radius:50%;background:rgba(0,229,255,0.9);border:2px solid #ffffff;box-shadow:0 0 10px rgba(0,0,0,0.85);pointer-events:none;z-index:2147483647;transform:translate(-50%,-50%);";

  let cx = Math.floor(window.innerWidth / 2);
  let cy = Math.floor(window.innerHeight / 2);
  let hoveredEl = null;

  function mountCursor() {
    if (!document.getElementById("tb-virtual-cursor") && document.body) {
      cursor.style.left = cx + "px";
      cursor.style.top = cy + "px";
      document.body.appendChild(cursor);
    }
  }

  window.addEventListener("mousemove", function () {
    cursor.style.display = "none";
  }, true);

  function updateHoverHighlight() {
    const raw = document.elementFromPoint(cx, cy);
    const target = raw && raw.closest
      ? (raw.closest("a, button, [role='button'], [role='link'], input, [tabindex]") || raw)
      : raw;
    if (hoveredEl && hoveredEl !== target) {
      hoveredEl.classList.remove("tb-hover-el");
    }
    hoveredEl = target;
    if (hoveredEl && hoveredEl !== document.body && hoveredEl !== document.documentElement) {
      hoveredEl.classList.add("tb-hover-el");
    }
  }

  function updateCursor() {
    mountCursor();
    cursor.style.display = "block";
    cx = Math.max(8, Math.min(window.innerWidth - 8, cx));
    cy = Math.max(8, Math.min(window.innerHeight - 8, cy));
    cursor.style.left = cx + "px";
    cursor.style.top = cy + "px";
    updateHoverHighlight();
  }

  window.addEventListener("keydown", function (e) {
    const step = 18;
    if (e.keyCode === 37) { cx -= step; updateCursor(); e.preventDefault(); e.stopPropagation(); return; }
    if (e.keyCode === 39) { cx += step; updateCursor(); e.preventDefault(); e.stopPropagation(); return; }
    if (e.keyCode === 38) {
      if (cy <= 70) window.scrollBy(0, -180);
      else cy -= step;
      updateCursor();
      e.preventDefault(); e.stopPropagation(); return;
    }
    if (e.keyCode === 40) {
      if (cy >= window.innerHeight - 70) window.scrollBy(0, 180);
      else cy += step;
      updateCursor();
      e.preventDefault(); e.stopPropagation(); return;
    }
    if (e.keyCode === 13) {
      const target = document.elementFromPoint(cx, cy);
      if (target) {
        const isInput = target.tagName === "INPUT" || target.tagName === "TEXTAREA";
        if (!isInput && document.activeElement && typeof document.activeElement.blur === "function") {
          document.activeElement.blur();
        }
        if (isInput && typeof target.focus === "function") {
          target.focus();
        }
        target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
        target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
        target.click();
      }
      e.preventDefault(); e.stopPropagation(); return;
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

  function onReady() {
    injectTvStyle();
    mountCursor();
    cleanAdDom();
    const target = document.documentElement || document.body;
    if (target) {
      const observer = new MutationObserver(cleanAdDom);
      observer.observe(target, { childList: true, subtree: true });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", onReady);
  } else {
    onReady();
  }
})();
