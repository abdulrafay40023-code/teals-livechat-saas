(function () {
  'use strict';

  // Prevent multiple executions
  if (window.__TEALS_WIDGET_LOADED__) return;
  window.__TEALS_WIDGET_LOADED__ = true;

  var scriptEl = document.currentScript || document.querySelector('script[src*="widget.js"]');
  var serverOrigin = 'https://teals-livechat-saas-seven.vercel.app';
  if (scriptEl && scriptEl.src) {
    try {
      var url = new URL(scriptEl.src);
      serverOrigin = url.origin;
    } catch (e) {}
  }

  var currentPath = (window.location.pathname || '').toLowerCase();
  // Only disable widget on internal CRM dashboard, admin, livechat, and login routes
  if (currentPath.startsWith('/dashboard') || currentPath.startsWith('/admin') || currentPath.startsWith('/livechat') || currentPath.startsWith('/login')) {
    return;
  }

  function detectSlugFromHostname(hostname) {
    var h = (hostname || '').toLowerCase();
    if (h.indexOf('amzsolutionshub.com') !== -1) return 'amz-solutions-hub';
    if (h.indexOf('amzinnovators.com') !== -1) return 'amz-innovators';
    if (h.indexOf('authorsbreeze.com') !== -1) return 'authors-breeze';
    if (h.indexOf('probookpublishing.com') !== -1) return 'pro-book-publishing';
    if (h.indexOf('amzwritershub.com') !== -1) return 'amz-writers-hub';
    if (h.indexOf('patchandpromos.com') !== -1) return 'patch-and-promos';
    if (h && h !== 'localhost' && h !== '127.0.0.1' && h.indexOf('vercel.app') === -1) {
      return h.replace(/^www\./, '').replace(/\.[a-z.]+$/, '').replace(/[^a-z0-9]+/g, '-');
    }
    return null;
  }

  var explicitSlug = scriptEl && (scriptEl.getAttribute('data-property-slug') || scriptEl.getAttribute('data-property'));
  var detectedSlug = detectSlugFromHostname(window.location.hostname);
  var propertySlug = explicitSlug || detectedSlug || 'amz-solutions-hub';
  var isAdmin = window.location.pathname.startsWith('/dashboard') || window.location.pathname.startsWith('/admin');

  // PER-TAB SESSION ID GENERATED STRICTLY ONCE PER TAB
  var tabSessionId;
  try {
    tabSessionId = sessionStorage.getItem('teals_tab_session_id');
  } catch (e) {}

  if (!tabSessionId) {
    tabSessionId = 'tab_' + Math.random().toString(36).substring(2, 10) + '_' + Date.now().toString(36);
    try {
      sessionStorage.setItem('teals_tab_session_id', tabSessionId);
    } catch (e) {}
  }

  // TAB START TIME: Locked once per tab in sessionStorage so duration never resets on refresh/nav
  var tabStartTime;
  try {
    tabStartTime = sessionStorage.getItem('teals_tab_start_time');
  } catch (e) {}

  if (!tabStartTime) {
    tabStartTime = new Date().toISOString();
    try {
      sessionStorage.setItem('teals_tab_start_time', tabStartTime);
    } catch (e) {}
  }

  // Persistent visitor token across reloads
  var visitorToken;
  try {
    visitorToken = localStorage.getItem('teals_visitor_token');
  } catch (e) {}

  if (!visitorToken) {
    visitorToken = 'vis_' + Math.random().toString(36).substring(2, 10);
    try {
      localStorage.setItem('teals_visitor_token', visitorToken);
    } catch (e) {}
  }

  function getCurrentPageInfo() {
    var path = window.location.pathname || '/';
    var title = document.title || '';
    return {
      path: path,
      fullUrl: window.location.href || '',
      title: title
    };
  }

    var hasTrackedSessionKey = 'teals_visitor_tracked_' + tabSessionId;
    function sendTracking(isNew) {
      if (isAdmin) return;
      try {
        var pageInfo = getCurrentPageInfo();
        var referrer = document.referrer || 'Direct';

        var alreadyTracked = false;
        try {
          alreadyTracked = Boolean(sessionStorage.getItem(hasTrackedSessionKey));
        } catch (e) {}
        var isFirstVisit = !alreadyTracked;
        if (isFirstVisit) {
          try { sessionStorage.setItem(hasTrackedSessionKey, '1'); } catch (e) {}
        }

        fetch(serverOrigin + '/api/visitor/track', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: tabSessionId,
            visitorToken: visitorToken,
            propertySlug: propertySlug,
            currentPage: pageInfo.path,
            fullUrl: pageInfo.fullUrl,
            pageTitle: pageInfo.title,
            referrer: referrer,
            isNewPageView: isNew,
            isFirstVisit: isFirstVisit,
            sessionStartTime: tabStartTime
          })
        }).catch(function () {});
      } catch (e) {}
    }

    // Initial track on page load
    sendTracking(true);

  function sendPing() {
    if (isAdmin) return;
    try {
      var pageInfo = getCurrentPageInfo();
      fetch(serverOrigin + '/api/visitor/ping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: tabSessionId,
          visitorToken: visitorToken,
          propertySlug: propertySlug,
          currentPage: pageInfo.path,
          fullUrl: pageInfo.fullUrl,
          pageTitle: pageInfo.title,
          sessionStartTime: tabStartTime
        })
      }).catch(function () {});
    } catch (e) {}
  }

  // SPA navigation listener to immediately track new page and trigger arrival chime
  function onPageNavigated() {
    setTimeout(function () {
      sendTracking(true);
    }, 150);
  }
  window.addEventListener('popstate', onPageNavigated);
  window.addEventListener('hashchange', onPageNavigated);
  if (window.history && window.history.pushState) {
    var _origPush = window.history.pushState;
    window.history.pushState = function () {
      var ret = _origPush.apply(this, arguments);
      onPageNavigated();
      return ret;
    };
  }
  if (window.history && window.history.replaceState) {
    var _origReplace = window.history.replaceState;
    window.history.replaceState = function () {
      var ret = _origReplace.apply(this, arguments);
      onPageNavigated();
      return ret;
    };
  }

  // 4-Second Active Heartbeat Ping
  setInterval(sendPing, 4000);

  // Background Web Worker: Continues pinging every 10s even when Chrome on mobile is minimized/backgrounded
  try {
    if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
      var workerBlob = new Blob([
        'setInterval(function() { postMessage("ping"); }, 10000);'
      ], { type: 'application/javascript' });
      var workerUrl = URL.createObjectURL(workerBlob);
      var bgWorker = new Worker(workerUrl);
      bgWorker.onmessage = function () {
        sendPing();
      };
    }
  } catch (workerErr) {}

  // Immediate ping when visitor switches back to the tab or unlocks phone
  if (typeof document.addEventListener !== 'undefined') {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        offlineSent = false;
        sendPing();
      }
    });
  }
  window.addEventListener('focus', function () {
    sendPing();
  });

  // Throttled user interaction ping (max once per 8 seconds)
  var lastInteractionPing = 0;
  function onUserActive() {
    var now = Date.now();
    if (now - lastInteractionPing > 8000) {
      lastInteractionPing = now;
      sendPing();
    }
  }
  window.addEventListener('mousemove', onUserActive, { passive: true });
  window.addEventListener('scroll', onUserActive, { passive: true });
  window.addEventListener('touchstart', onUserActive, { passive: true });
  window.addEventListener('keydown', onUserActive, { passive: true });

  // Guard: Do not disconnect visitor if they click an internal link or submit a form on the same site
  var isNavigatingInternally = false;
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a') : null;
    if (a && a.href) {
      try {
        var linkUrl = new URL(a.href, window.location.href);
        if (linkUrl.origin === window.location.origin) {
          isNavigatingInternally = true;
          setTimeout(function () {
            isNavigatingInternally = false;
          }, 4000);
        }
      } catch (err) {}
    }
  }, { capture: true, passive: true });

  document.addEventListener('submit', function () {
    isNavigatingInternally = true;
    setTimeout(function () {
      isNavigatingInternally = false;
    }, 4000);
  }, { capture: true, passive: true });

  // Instant departure notification on actual tab close / window unload / pagehide
  var offlineSent = false;
  function handleOffline(e) {
    if (isAdmin || isNavigatingInternally || offlineSent) return;
    offlineSent = true;
    try {
      var url = serverOrigin + '/api/visitor/offline?sessionId=' + encodeURIComponent(tabSessionId) + '&_t=' + Date.now();

      // 1. Synchronous Image GET Beacon (zero CORS preflight, guaranteed transmission on Android Chrome, iOS Safari & Desktop)
      try {
        var img = new Image();
        img.src = url;
      } catch (imgErr) {}

      // 2. Standard navigator.sendBeacon
      try {
        if (navigator.sendBeacon) {
          navigator.sendBeacon(url, 'offline');
        }
      } catch (beaconErr) {}

      // 3. fetch with keepalive
      try {
        if (typeof fetch !== 'undefined') {
          fetch(url, { method: 'POST', keepalive: true, mode: 'no-cors' }).catch(function () {});
        }
      } catch (fetchErr) {}
    } catch (e) {}
  }

  // Trigger offline when tab or window is closed on desktop or mobile
  window.addEventListener('beforeunload', handleOffline);
  window.addEventListener('pagehide', handleOffline);
  window.addEventListener('unload', handleOffline);

  // Auto-detect host website's brand primary & header colors for automatic theme matching
  function parseRgbToHex(str) {
    if (!str || typeof str !== 'string') return null;
    var s = str.trim().toLowerCase();
    if (s === 'transparent' || s === 'none' || s === 'inherit' || s === 'initial') return null;
    var hm6 = s.match(/^#([0-9a-f]{6})$/);
    if (hm6) return '#' + hm6[1];
    var hm3 = s.match(/^#([0-9a-f]{3})$/);
    if (hm3) return '#' + hm3[1][0] + hm3[1][0] + hm3[1][1] + hm3[1][1] + hm3[1][2] + hm3[1][2];
    var rm = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/);
    if (!rm) return null;
    if (rm[4] !== undefined && parseFloat(rm[4]) < 0.25) return null;
    var r = Math.min(255, parseInt(rm[1], 10));
    var g = Math.min(255, parseInt(rm[2], 10));
    var b = Math.min(255, parseInt(rm[3], 10));
    return '#' + [r, g, b].map(function (v) { return v.toString(16).padStart(2, '0'); }).join('');
  }

  function isVibrantBrandColor(hex) {
    if (!hex) return false;
    var r = parseInt(hex.slice(1, 3), 16);
    var g = parseInt(hex.slice(3, 5), 16);
    var b = parseInt(hex.slice(5, 7), 16);
    var max = Math.max(r, g, b);
    var min = Math.min(r, g, b);
    var diff = max - min;
    var lum = 0.299 * r + 0.587 * g + 0.114 * b;
    // Reject pure white, pure black, and dull grays
    return diff >= 28 && lum >= 32 && lum <= 235;
  }

  function detectSiteBrandColors() {
    var primary = null;
    var header = null;
    try {
      var explicitColor = scriptEl && scriptEl.getAttribute('data-theme-color');
      if (explicitColor && parseRgbToHex(explicitColor)) {
        primary = parseRgbToHex(explicitColor);
      }

      if (!primary) {
        var metaTheme = document.querySelector('meta[name="theme-color"]');
        var metaHex = metaTheme ? parseRgbToHex(metaTheme.getAttribute('content')) : null;
        if (isVibrantBrandColor(metaHex)) primary = metaHex;
      }

      if (!primary && window.getComputedStyle && document.documentElement) {
        var rootStyle = window.getComputedStyle(document.documentElement);
        var varNames = ['--primary', '--color-primary', '--brand-color', '--brand', '--accent', '--btn-bg-color', '--theme-color', '--main-color', '--bs-primary'];
        for (var i = 0; i < varNames.length; i++) {
          var vHex = parseRgbToHex(rootStyle.getPropertyValue(varNames[i]));
          if (isVibrantBrandColor(vHex)) {
            primary = vHex;
            break;
          }
        }
      }

      if (!primary && window.getComputedStyle) {
        var btnSelectors = 'a.btn-primary, button.btn-primary, .btn, button[type="submit"], a[class*="btn"], button[class*="cta"], header a[class*="button"], nav a[class*="btn"], button';
        var btns = document.querySelectorAll(btnSelectors);
        for (var j = 0; j < Math.min(btns.length, 25); j++) {
          var bgHex = parseRgbToHex(window.getComputedStyle(btns[j]).backgroundColor);
          if (isVibrantBrandColor(bgHex)) {
            primary = bgHex;
            break;
          }
        }
      }

      if (window.getComputedStyle) {
        var hdrEl = document.querySelector('header, nav, .navbar, .site-header');
        if (hdrEl) {
          var hdrHex = parseRgbToHex(window.getComputedStyle(hdrEl).backgroundColor);
          if (hdrHex && hdrHex !== '#ffffff') {
            header = hdrHex;
          }
        }
      }
    } catch (e) {}
    return { primary: primary, header: header };
  }

  // Embed Live Chat Iframe
  if (!isAdmin) {
    function mountWidgetIframe() {
      if (document.getElementById('teals-livechat-iframe')) return;
      var brandColors = detectSiteBrandColors();
      var iframe = document.createElement('iframe');
      iframe.id = 'teals-livechat-iframe';
      var themeQs = '';
      if (brandColors.primary) themeQs += '&themePrimary=' + encodeURIComponent(brandColors.primary);
      if (brandColors.header) themeQs += '&themeHeader=' + encodeURIComponent(brandColors.header);
      iframe.src = serverOrigin + '/widget?property=' + encodeURIComponent(propertySlug) + '&page=' + encodeURIComponent(window.location.href || window.location.pathname || '/') + '&ref=' + encodeURIComponent(document.referrer || 'Direct') + '&session=' + encodeURIComponent(tabSessionId) + '&token=' + encodeURIComponent(visitorToken) + '&embedded=1' + themeQs + '&_v=20261218_theme';
      iframe.style.position = 'fixed';
      iframe.style.bottom = '20px';
      iframe.style.right = '20px';
      iframe.style.width = '80px';
      iframe.style.height = '80px';
      iframe.style.border = 'none';
      iframe.style.zIndex = '9999999';
      iframe.style.colorScheme = 'none';
      iframe.style.background = 'transparent';
      iframe.allow = 'autoplay';

      window.addEventListener('message', function (e) {
        if (e.data && e.data.type === 'TEALS_WIDGET_RESIZE') {
          if (e.data.isOpen === true) {
            iframe.style.width = '400px';
            iframe.style.height = '580px';
          } else if (e.data.isOpen === 'bubble') {
            // Show greeting bubble - expand enough so multiline agent message is never clipped
            iframe.style.width = '380px';
            iframe.style.height = '200px';
          } else {
            iframe.style.width = '80px';
            iframe.style.height = '80px';
          }
        }
      });

      document.body.appendChild(iframe);
    }

    if (document.readyState === 'loading') {
      window.addEventListener('DOMContentLoaded', mountWidgetIframe);
    } else if (document.body) {
      mountWidgetIframe();
    } else {
      window.addEventListener('DOMContentLoaded', mountWidgetIframe);
    }
  }
})();
