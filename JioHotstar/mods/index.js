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

  // 4. TV Remote Back & Media Key Support
  window.addEventListener("keydown", function (e) {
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
  });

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
