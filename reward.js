/**
 * auto-reward.js — UTM click-based (mobile only, no onload reward)
 *
 * FLOW:
 *   Any utm_* tag + mobile -> URL strip -> session flag
 *     -> rewarded ad on load + user ke pehle 4 button/card clicks pe
 *   Desktop / non-UTM                     -> silent no-op
 */

(function () {
  'use strict';

  var rewardEnabled = true;
  if (!rewardEnabled) return;

  // User ke pehle N clicks pe reward (page ke pehle N elements nahi)
  var MAX_REWARD_CLICKS = 4;
  var SESSION_FLAG_KEY = 'utmRewardActive';
  var CLICK_COUNT_KEY = 'utmRewardClickCount';
   var ONLOAD_FLAG_KEY = 'utmRewardOnloadShown';
var ONLOAD_DELAY_MS = 1200;
  var REWARD_AD_UNIT = '/23393188659/gamevoki.com_reward';

  var adShowing = false;
  var rewardEventsBound = false;
  var pendingOnClosed = null;
  var activeRewardedSlot = null;
  var loadTimer = null;
  var AD_LOAD_TIMEOUT_MS = 5000;

  function dbg(msg, data, color) {
    if (window._dbg) window._dbg('[auto-reward] ' + msg, data, color);
    else console.log('[auto-reward]', msg, data !== undefined ? data : '');
  }

  // Reward sirf mobile pe — desktop/system pe nahi
  function isMobileDevice() {
    try {
      var ua = navigator.userAgent || navigator.vendor || window.opera || '';
      var mobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua);
      var coarsePointer = false;
      try {
        coarsePointer = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      } catch (e) {}
      var narrowScreen = Math.min(window.screen.width || 0, window.innerWidth || 0) <= 1024;
      return mobileUa || (coarsePointer && narrowScreen);
    } catch (e) {
      return false;
    }
  }

  // -- UTM check + URL clean + session flag -----------------------
  function getSessionType() {
    try {
      var url = new URL(window.location.href);
      var params = url.searchParams;
      // Koi bhi utm_* tag (utm_source, utm_campaign, utm_campign, ...)
      var utmKeys = Array.from(params.keys()).filter(function (k) {
        return k.toLowerCase().indexOf('utm_') === 0;
      });

      if (utmKeys.length) {
        try {
          sessionStorage.setItem(SESSION_FLAG_KEY, '1');
        } catch (e) {}

        utmKeys.forEach(function (k) { params.delete(k); });
        var cleanUrl =
          url.pathname +
          (params.toString() ? '?' + params.toString() : '') +
          url.hash;
        history.replaceState(null, document.title, cleanUrl);
        dbg('UTM stripped from URL -> ACTIVE user', utmKeys.join(','), '#88ff88');
        return 'active';
      }

      try {
        if (sessionStorage.getItem(SESSION_FLAG_KEY) === '1') {
          dbg('Session flag -> ACTIVE user', null, '#88ff88');
          return 'active';
        }
      } catch (e) {}

      dbg('No UTM -> INACTIVE user (no-op)', null, '#ffaa00');
      return 'inactive';
    } catch (e) {
      dbg('URL parse error -> inactive fallback', e.message, '#ff4444');
      return 'inactive';
    }
  }

  function getClickCount() {
    try {
      var n = parseInt(sessionStorage.getItem(CLICK_COUNT_KEY), 10);
      return isNaN(n) || n < 0 ? 0 : n;
    } catch (e) {
      return 0;
    }
  }

  function bumpClickCount() {
    var count = getClickCount() + 1;
    try {
      sessionStorage.setItem(CLICK_COUNT_KEY, String(count));
    } catch (e) {
      dbg('sessionStorage write failed for click count', e.message, '#ff4444');
    }
    return count;
  }

  // Interactive btn / card (user click target), not fixed first N DOM items
  function findInteractiveTarget(el) {
    if (!el || !el.closest) return null;
    return el.closest(
      'button, a[href], .game_section2, .play-btn, .click_btn, .click_btn_option, .earn-coin-btn, #earnCoinBtn'
    );
  }

  function resolveNavUrl(target, eventTarget) {
    var link = (target && target.closest) ? target.closest('a[href]') : null;
    if (!link && eventTarget && eventTarget.closest) {
      link = eventTarget.closest('a[href]');
    }
    if (!link) return null;
    var href = link.getAttribute('href');
    if (!href || href === '#' || href.indexOf('javascript:') === 0) return null;
    return href;
  }

  function grantCoinsFallback(amount) {
    if (typeof window.addCoins === 'function') {
      window.addCoins(amount);
      return;
    }
    try {
      var total = parseInt(localStorage.getItem('coins') || '0', 10) + amount;
      localStorage.setItem('coins', String(total));
      var coinEl = document.getElementById('coin');
      if (coinEl) coinEl.textContent = total;
    } catch (e) {}
  }

  function bindRewardEventsOnce() {
    if (rewardEventsBound) return;
    rewardEventsBound = true;

    googletag.pubads().addEventListener('rewardedSlotReady', function (event) {
      if (event.slot !== activeRewardedSlot) return;
      clearTimeout(loadTimer);
      dbg('rewardedSlotReady', null, '#88ff88');
      event.makeRewardedVisible();
    });

    googletag.pubads().addEventListener('rewardedSlotGranted', function (event) {
      if (event.slot !== activeRewardedSlot) return;
      dbg('Reward GRANTED', null, '#ffff00');
      grantCoinsFallback(100);
    });

    googletag.pubads().addEventListener('rewardedSlotClosed', function (event) {
      if (event.slot !== activeRewardedSlot) return;
      dbg('Slot closed', null, '#888888');
      finishAd();
    });
  }

  // Ad closed or never loaded: release clicks and continue
  function finishAd() {
    clearTimeout(loadTimer);
    if (activeRewardedSlot) {
      try {
        googletag.destroySlots([activeRewardedSlot]);
      } catch (e) {}
      activeRewardedSlot = null;
    }
    adShowing = false;
    var cb = pendingOnClosed;
    pendingOnClosed = null;
    if (cb) cb();
  }

  function launchRewardedAd(onClosed) {
    window.googletag = window.googletag || { cmd: [] };
    adShowing = true;
    pendingOnClosed = onClosed || null;

    clearTimeout(loadTimer);
    var timedOut = false;
    loadTimer = setTimeout(function () {
      timedOut = true;
      dbg('Reward ad did not load -> continue', null, '#ff4444');
      finishAd();
    }, AD_LOAD_TIMEOUT_MS);

    googletag.cmd.push(function () {
      if (timedOut) return;
      if (
        !googletag.enums ||
        !googletag.enums.OutOfPageFormat ||
        !googletag.enums.OutOfPageFormat.REWARDED
      ) {
        dbg('Reward format not supported', null, '#ff4444');
        finishAd();
        return;
      }

      if (activeRewardedSlot) {
        try {
          googletag.destroySlots([activeRewardedSlot]);
        } catch (e) {}
        activeRewardedSlot = null;
      }

      var rewardedSlot = googletag.defineOutOfPageSlot(
        REWARD_AD_UNIT,
        googletag.enums.OutOfPageFormat.REWARDED
      );

      if (!rewardedSlot) {
        dbg('defineOutOfPageSlot returned null', null, '#ff4444');
        finishAd();
        return;
      }

      activeRewardedSlot = rewardedSlot;
      rewardedSlot.addService(googletag.pubads());
      bindRewardEventsOnce();
      googletag.enableServices();
      googletag.display(rewardedSlot);
    });
  }
  
  function showOnloadReward() {
  try {
    if (sessionStorage.getItem(ONLOAD_FLAG_KEY) === '1') {
      dbg('Onload reward already shown this session', null, '#888888');
      return;
    }
    sessionStorage.setItem(ONLOAD_FLAG_KEY, '1');
  } catch (e) {}

  if (adShowing) return;
  dbg('UTM + mobile first page load -> REWARD', null, '#88ff88');
  launchRewardedAd(null);
}

  function onUserInteractiveClick(e) {
    if (adShowing) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      return;
    }

    var target = findInteractiveTarget(e.target);
    if (!target) return;

    var count = getClickCount();
    if (count >= MAX_REWARD_CLICKS) {
      dbg('Click #' + (count + 1) + ' past max (' + MAX_REWARD_CLICKS + ') -> no reward', null, '#888888');
      return;
    }

    count = bumpClickCount();
    dbg('UTM user click #' + count + '/' + MAX_REWARD_CLICKS + ' -> REWARD', null, '#88ff88');

    var navUrl = resolveNavUrl(target, e.target);

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    launchRewardedAd(function () {
      if (navUrl) {
        window.location.href = navUrl;
      }
    });
  }

  // -- Main: mobile + UTM only; no onload; click-based ------------
  if (!isMobileDevice()) {
    dbg('Desktop/system -> UTM reward disabled. Exiting.', null, '#ffaa00');
    // UTM URL phir bhi clean karo agar present ho, bas reward mat dikhao
    getSessionType();
    return;
  }

  var sessionType = getSessionType();

  if (sessionType === 'inactive') {
    dbg('Inactive -> no popup, no dialog, no ad. Exiting.', null, '#ffaa00');
    return;
  }

  dbg('Active (UTM + mobile) -> onload + first ' + MAX_REWARD_CLICKS + ' clicks', null, '#88ff88');
  // Pages with their own rewarded slot use this instead (one slot per page)
  window.utmShowReward = function () {
    if (!adShowing) launchRewardedAd(null);
  };
  document.addEventListener('click', onUserInteractiveClick, true);
  setTimeout(showOnloadReward, ONLOAD_DELAY_MS);
})();
