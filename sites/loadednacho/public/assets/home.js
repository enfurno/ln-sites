
(function(){
  var d = document.documentElement;

  /* Mobile drawer */
  var mBtn = document.getElementById('menuBtn');
  var mDrw = document.getElementById('mobDrawer');
  if(mBtn && mDrw){
    mBtn.addEventListener('click', function(){
      var open = mDrw.classList.toggle('open');
      mBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    mDrw.querySelectorAll('a').forEach(function(a){
      a.addEventListener('click', function(){
        mDrw.classList.remove('open');
        mBtn.setAttribute('aria-expanded', 'false');
      });
    });
  }

  /* Option 1 · Expand-in-Place Flip Deck (Eric's chosen showcase) */
  var PROJECTS = [
    {
      id: 'meiji',
      name: 'Meiji Japanese Steakhouse',
      kind: 'live',
      kindLabel: 'Live client',
      loc: 'Midwest City, OK',
      url: 'https://meijiok.com/',
      urlLabel: 'meijiok.com · Midwest City, OK',
      cta: 'View live site',
      acc: '#ec3d63',
      logoDark: '/assets/logos/meiji.webp',
      logoLight: '/assets/logos/meiji.webp',
      logoClass: '',
      shot: '/assets/img/work-meiji-full.webp'
    },
    {
      id: 'cove',
      name: 'Catfish Cove',
      kind: 'live',
      kindLabel: 'Live client',
      loc: 'Yukon, OK',
      url: 'https://catfishcove.co',
      urlLabel: 'catfishcove.co · Yukon, OK',
      cta: 'View live site',
      acc: '#f7892b',
      logoDark: '/assets/logos/cove.png',
      logoLight: '/assets/logos/cove.png',
      logoClass: 'wide inv-light',
      shot: '/assets/img/work-cove-full.webp'
    },
    {
      id: 'feast',
      name: 'Feast Buffet',
      kind: 'live',
      kindLabel: 'Live client',
      loc: '2 locations',
      url: 'https://feastbuffetok.com',
      urlLabel: 'feastbuffetok.com · OKC & MWC',
      cta: 'View live site',
      acc: '#c8232b',
      logoDark: '/assets/logos/feast-full-0.svg',
      logoLight: '/assets/logos/feast-light.svg',
      logoClass: 'wide',
      dualSvg: true,
      shot: '/assets/img/work-feast-full.webp'
    },
    {
      id: 'toc',
      name: 'Taste of China',
      kind: 'live',
      kindLabel: 'Live client',
      loc: 'South OKC',
      url: 'https://tasteofchinaok.com',
      urlLabel: 'tasteofchinaok.com · South OKC',
      cta: 'View live site',
      acc: '#f6cf1d',
      logoDark: '/assets/logos/toc-full-0.svg',
      logoLight: '/assets/logos/toc-full-1.svg',
      logoClass: 'wide',
      dualSvg: true,
      shot: '/assets/img/work-toc-full.webp'
    },
    {
      id: 'jerky',
      name: 'Uptown Jerky Co.',
      kind: 'live',
      kindLabel: 'Live client',
      loc: 'Oklahoma',
      url: 'https://uptownjerky.com',
      urlLabel: 'uptownjerky.com · Oklahoma',
      cta: 'View live site',
      acc: '#b9dd2a',
      logoDark: '/assets/logos/jerky.png',
      logoLight: '/assets/logos/jerky.png',
      logoClass: 'inv-light',
      shot: '/assets/img/work-jerky-full.webp'
    },
    {
      id: 'canrocks',
      name: "Canrock's Grindhouse & Tavern",
      kind: 'preview',
      kindLabel: 'Preview',
      loc: 'Concept build',
      url: 'https://canrocks.loadednacho.com',
      urlLabel: 'canrocks.loadednacho.com · Preview',
      cta: 'View demo',
      acc: '#f7892b',
      logoDark: '/assets/logos/canrocks.webp',
      logoLight: '/assets/logos/canrocks.webp',
      logoClass: 'tall',
      shot: '/assets/img/work-canrocks-full.webp'
    },
    {
      id: 'rexters',
      name: "Rexter's Self Storage",
      kind: 'preview',
      kindLabel: 'Preview',
      loc: 'Gainesville, TX',
      url: 'https://rexters-preview.loadednacho.workers.dev/',
      urlLabel: 'rexters-preview.loadednacho.workers.dev',
      cta: 'View preview',
      acc: '#f6cf1d',
      logoDark: '/assets/logos/rexters-clean.png',
      logoLight: '/assets/logos/rexters-clean.png',
      logoClass: 'wide',
      shot: '/assets/img/work-rexters-full.webp'
    }
  ];

  var CLOSE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  var deckWrap = document.getElementById('workFlipDeck');
  var activeSlot = null;
  var activeDemoMode = 'live';
  var leaveTimer = null;
  var rmMql = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  function prefersReducedMotion(){
    return d.classList.contains('rm') || !!(rmMql && rmMql.matches);
  }

  /* Native scrollTop-driven auto-glide (exact 0..maxScroll, seamless wheel/touch takeover, zero snap-back) */
  function createAutoScroller(){
    var rafId = null;
    var startTimer = null;
    var activePort = null;
    var dir = 1;
    var pauseUntil = 0;
    var lastTs = 0;
    var pos = 0;

    function stop(){
      if(startTimer){ clearTimeout(startTimer); startTimer = null; }
      if(rafId){ cancelAnimationFrame(rafId); rafId = null; }
      activePort = null;
    }

    function tick(ts){
      if(!activePort){ rafId = null; return; }
      var maxScroll = Math.max(0, activePort.scrollHeight - activePort.clientHeight);
      if(maxScroll <= 2){ rafId = requestAnimationFrame(tick); return; }
      if(!lastTs){ lastTs = ts; pos = activePort.scrollTop; }
      var dt = Math.min(100, ts - lastTs) / 1000;
      lastTs = ts;

      if(ts < pauseUntil){
        rafId = requestAnimationFrame(tick);
        return;
      }

      var speed = dir > 0 ? 64 : 104;
      pos += dir * speed * dt;
      if(pos >= maxScroll){
        pos = maxScroll;
        dir = -1;
        pauseUntil = ts + 1150;
      } else if(pos <= 0){
        pos = 0;
        dir = 1;
        pauseUntil = ts + 900;
      }
      activePort.scrollTop = pos;
      rafId = requestAnimationFrame(tick);
    }

    function start(port, delayMs){
      stop();
      if(!port || prefersReducedMotion()) return;
      activePort = port;
      dir = 1;
      pauseUntil = 0;
      lastTs = 0;
      pos = port.scrollTop;
      startTimer = setTimeout(function(){
        startTimer = null;
        if(activePort !== port || prefersReducedMotion()) return;
        lastTs = 0;
        pos = port.scrollTop;
        rafId = requestAnimationFrame(tick);
      }, delayMs == null ? 560 : delayMs);
    }

    return { start: start, stop: stop };
  }

  var deckScroller = createAutoScroller();

  function logoMarkup(p){
    if(p.dualSvg){
      return '<img class="logo-art svg-dark ' + p.logoClass + '" src="' + p.logoDark + '" alt="' + p.name + ' logo">' +
             '<img class="logo-art svg-light ' + p.logoClass + '" src="' + p.logoLight + '" alt="' + p.name + ' logo">';
    }
    return '<img class="logo-art ' + p.logoClass + '" src="' + p.logoDark + '" alt="' + p.name + ' logo">';
  }

  function tagMarkup(p){
    return '<span class="card-tag' + (p.kind === 'live' ? ' live' : '') + '">' + (p.kind === 'live' ? '<i></i>' : '') + p.kindLabel + '</span>';
  }

  function clampSlot(slot){
    if(window.innerWidth <= 720){
      slot.style.setProperty('--fd-dx', '0px');
      slot.style.setProperty('--fd-dy', '0px');
      return;
    }
    var gRect = deckWrap.getBoundingClientRect();
    var sRect = slot.getBoundingClientRect();
    var targetW = Math.min(420, gRect.width);
    var targetH = 444;

    var idealDx = (sRect.width - targetW) / 2;
    var leftInGrid = (sRect.left - gRect.left) + idealDx;
    var maxLeft = Math.max(0, gRect.width - targetW);
    if(leftInGrid < 0) idealDx -= leftInGrid;
    else if(leftInGrid > maxLeft) idealDx -= (leftInGrid - maxLeft);

    var idealDy = (sRect.height - targetH) / 2;
    var topInGrid = (sRect.top - gRect.top) + idealDy;
    var maxTop = Math.max(0, gRect.height - targetH);
    if(topInGrid < 0) idealDy -= topInGrid;
    else if(topInGrid > maxTop) idealDy -= (topInGrid - maxTop);

    slot.style.setProperty('--fd-dx', Math.round(idealDx) + 'px');
    slot.style.setProperty('--fd-dy', Math.round(idealDy) + 'px');
  }

  function setDemoScrollPos(port, ratio){
    if(!port) return;
    function apply(){
      var maxScroll = Math.max(0, port.scrollHeight - port.clientHeight);
      if(maxScroll > 0) port.scrollTop = Math.round(maxScroll * ratio);
    }
    apply();
    var img = port.querySelector('img');
    if(img && !img.complete) img.addEventListener('load', apply, { once: true });
    requestAnimationFrame(apply);
  }

  function setSlotActive(slot, mode, instant){
    var m = mode || 'live';
    if(leaveTimer){ clearTimeout(leaveTimer); leaveTimer = null; }
    deckScroller.stop();
    activeSlot = slot;

    deckWrap.querySelectorAll('.fd-slot').forEach(function(s){
      var on = (s === slot);
      s.classList.toggle('is-instant', !!instant);
      s.classList.toggle('is-active', on);
      var f = s.querySelector('.fd-front');
      if(f) f.setAttribute('aria-expanded', on ? 'true' : 'false');
      var port = s.querySelector('.scroll-port');
      if(on){
        clampSlot(s);
        if(port){
          if(m === 'scrolled'){
            setDemoScrollPos(port, 0.45);
          } else {
            port.scrollTop = 0;
            if(m === 'live') deckScroller.start(port, 520);
          }
        }
      } else if(port){
        port.scrollTop = 0;
      }
    });

    try{
      if(window.parent && window.parent !== window){
        window.parent.postMessage({ type: 'showcaseExpanded', open: !!slot, mobile: window.innerWidth <= 720 }, '*');
      }
    }catch(e){}
  }

  PROJECTS.forEach(function(p, idx){
    var slot = document.createElement('div');
    slot.className = 'fd-slot';
    slot.setAttribute('data-kind', p.kind);
    slot.setAttribute('data-id', p.id);
    slot.setAttribute('data-idx', idx);
    slot.innerHTML =
      '<div class="fd-card">' +
        '<div class="fd-inner">' +
          '<div class="fd-face fd-front" style="--acc:' + p.acc + '" tabindex="0" role="button" aria-expanded="false" aria-label="Flip and inspect ' + p.name + ' website">' +
            '<div class="fd-front-top">' + tagMarkup(p) + '<span class="fd-hint">Flip &amp; scroll</span></div>' +
            '<div class="fd-logo-box">' + logoMarkup(p) + '</div>' +
            '<div class="fd-front-bot"><b>' + p.name + '</b><span>' + p.loc + '</span></div>' +
          '</div>' +
          '<div class="fd-face fd-back">' +
            '<div class="b-chrome">' +
              '<div class="b-dots"><i></i><i></i><i></i></div>' +
              '<span class="b-url">' + p.urlLabel + '</span>' +
              '<button type="button" class="flip-close" aria-label="Close ' + p.name + ' preview">' + CLOSE_SVG + '</button>' +
            '</div>' +
            '<div class="scroll-port"><img src="' + p.shot + '" width="1400" height="2400" alt="' + p.name + ' full-page website capture"></div>' +
            '<div class="back-foot">' +
              '<div><b>' + p.name + '</b><span>' + p.loc + '</span></div>' +
              '<a class="go-link" href="' + p.url + '" target="_blank" rel="noopener">' + p.cta + ' &nearr;</a>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    var front = slot.querySelector('.fd-front');
    var closeBtn = slot.querySelector('.flip-close');
    var port = slot.querySelector('.scroll-port');

    slot.addEventListener('mouseenter', function(){
      if(activeDemoMode !== 'live' || window.innerWidth <= 720) return;
      if(leaveTimer){ clearTimeout(leaveTimer); leaveTimer = null; }
      if(activeSlot !== slot) setSlotActive(slot, 'live', false);
    });
    slot.addEventListener('mouseleave', function(){
      if(activeDemoMode !== 'live' || window.innerWidth <= 720) return;
      if(activeSlot === slot){
        leaveTimer = setTimeout(function(){
          leaveTimer = null;
          if(activeSlot === slot) setSlotActive(null, 'live', false);
        }, 90);
      }
    });
    front.addEventListener('click', function(){
      activeDemoMode = 'live';
      setSlotActive(activeSlot === slot ? null : slot, 'live', false);
    });
    front.addEventListener('keydown', function(e){
      if(e.key === 'Enter' || e.key === ' '){
        e.preventDefault();
        activeDemoMode = 'live';
        var opening = activeSlot !== slot;
        setSlotActive(opening ? slot : null, 'live', false);
        if(opening){
          setTimeout(function(){ if(activeSlot === slot) closeBtn.focus(); }, prefersReducedMotion() ? 0 : 250);
        }
      }
    });
    closeBtn.addEventListener('click', function(e){
      e.stopPropagation();
      activeDemoMode = 'live';
      setSlotActive(null, 'live', false);
      setTimeout(function(){ if(!activeSlot) front.focus(); }, prefersReducedMotion() ? 0 : 250);
    });
    if(port){
      port.addEventListener('wheel', function(){ deckScroller.stop(); }, { passive: true });
      port.addEventListener('touchstart', function(){ deckScroller.stop(); }, { passive: true });
      port.addEventListener('pointerdown', function(){ deckScroller.stop(); }, { passive: true });
    }

    deckWrap.appendChild(slot);
  });

  var fBtns = document.querySelectorAll('[data-work-filter]');
  function applyWorkFilter(mode){
    fBtns.forEach(function(b){ b.setAttribute('aria-pressed', b.getAttribute('data-work-filter') === mode ? 'true' : 'false'); });
    setSlotActive(null, 'live', false);
    deckWrap.querySelectorAll('.fd-slot').forEach(function(s){
      var hide = mode === 'live' && s.getAttribute('data-kind') !== 'live';
      s.classList.toggle('is-hidden', hide);
    });
  }
  fBtns.forEach(function(btn){
    btn.addEventListener('click', function(){
      activeDemoMode = 'live';
      applyWorkFilter(btn.getAttribute('data-work-filter'));
    });
  });

  document.addEventListener('keydown', function(e){
    if(e.key === 'Escape' && activeSlot && (!modal || !modal.open)){
      var prevFront = activeSlot.querySelector('.fd-front');
      activeDemoMode = 'live';
      setSlotActive(null, 'live', false);
      if(prevFront && prevFront.focus){
        setTimeout(function(){ if(!activeSlot) prevFront.focus(); }, prefersReducedMotion() ? 0 : 250);
      }
    }
  });
  window.addEventListener('resize', function(){
    if(activeSlot) clampSlot(activeSlot);
  });

  /* Optional deep-link query params for deterministic review captures */
  try{
    var qp = new URLSearchParams(location.search);
    if(qp.get('rm') === '1') d.classList.add('rm');
    var wf = qp.get('workFilter');
    if(wf === 'live') applyWorkFilter('live');
    var wd = qp.get('workDemo');
    var wc = qp.get('workCard') || 'meiji';
    if(wd === 'flipped' || wd === 'scrolled'){
      activeDemoMode = wd;
      var targetSlot = deckWrap.querySelector('.fd-slot[data-id="' + wc + '"]:not(.is-hidden)') || deckWrap.querySelector('.fd-slot:not(.is-hidden)');
      if(targetSlot) setSlotActive(targetSlot, wd, true);
    }
  }catch(e){}

  /* Real client report modal */
  var REPORTS = {
    seafood: {
      title: 'Profile performance · Facebook + Instagram (One month vs. previous)',
      html: '<div class="rx-kpis"><div class="rx-k"><span>Followers</span><b>2.7k</b><i>+13%</i></div><div class="rx-k"><span>Engagement</span><b>2.1k</b><i>+1,722%</i></div><div class="rx-k"><span>Impressions</span><b>315k</b><i>+218%</i></div></div><ul class="rx-list"><li><span>Facebook posts</span><b>262 (+495%)</b></li><li><span>Facebook engagement</span><b>2,108 (+1,765%)</b></li><li><span>Instagram posts</span><b>110 (+150%)</b></li><li><span>Instagram engagement</span><b>42 (+740%)</b></li><li><span>Total impressions</span><b>314,983 (+218%)</b></li></ul><p class="rx-note">Source: Loaded Nacho client portfolio data, one-month period. *Results vary by client.</p>'
    },
    ai: {
      title: 'AI search visibility · Competitor set',
      html: '<ul class="rx-list"><li><span>#1 Our client (2-location family restaurant group)</span><b>60% visibility</b></li><li><span>#2 Listing 2</span><b>30%</b></li><li><span>#3 Listing 3</span><b>30%</b></li><li><span>#4 Listing 4</span><b>15%</b></li><li><span>#5 Listing 5</span><b>15%</b></li></ul><p class="rx-note">Top cited sources: Client website homepage (13 refs) and client website menus (7 refs). *Results vary by client.</p>'
    },
    reach: {
      title: 'Reporting summary · Facebook + Instagram (8-week period)',
      html: '<div class="rx-kpis"><div class="rx-k"><span>Impressions</span><b>1.25M</b><i>Held steady</i></div><div class="rx-k"><span>Follower growth</span><b>+12%</b><i>vs. previous</i></div><div class="rx-k"><span>Engagement rate</span><b>4.8%</b><i>+8%</i></div></div><p class="rx-note">Combined engagement stayed within 15% of the previous period while followers grew 12%. Source: Loaded Nacho client portfolio data. *Results vary by client.</p>'
    },
    bot: {
      title: 'Comment-to-Messenger automation · Example flow',
      html: '<ul class="rx-list"><li><span>Guest comments on a post</span><b>"Love this place!"</b></li><li><span>Instant Messenger reply</span><b>Personal thank-you + next-visit offer</b></li><li><span>Review nudge</span><b>Direct link to leave a Google review</b></li></ul><p class="rx-note">Not a canned auto-reply. Reads what each guest wrote and responds any hour. Source: Loaded Nacho 2-location family restaurant group.</p>'
    }
  };
  var modal = document.getElementById('rxModal');
  var rxTitle = document.getElementById('rxTitle');
  var rxBody = document.getElementById('rxBody');
  var rxClose = document.getElementById('rxClose');
  var lastRxTrigger = null;
  function openReport(key, trigger){
    if(!REPORTS[key] || !modal) return;
    lastRxTrigger = trigger || null;
    rxTitle.textContent = REPORTS[key].title;
    rxBody.innerHTML = REPORTS[key].html;
    if(!modal.open && modal.showModal) modal.showModal();
    rxClose.focus();
  }
  document.querySelectorAll('[data-rx]').forEach(function(b){
    b.addEventListener('click', function(){
      openReport(b.getAttribute('data-rx'), b);
    });
  });
  function closeModal(){
    if(modal && modal.open) modal.close();
  }
  if(rxClose) rxClose.addEventListener('click', closeModal);
  if(modal){
    modal.addEventListener('click', function(e){ if(e.target === modal) closeModal(); });
    modal.addEventListener('cancel', function(e){
      e.preventDefault();
      closeModal();
    });
    modal.addEventListener('close', function(){
      if(lastRxTrigger && lastRxTrigger.focus) lastRxTrigger.focus();
      lastRxTrigger = null;
    });
  }

  /* Optional deep-link ?openRx=reach|seafood|ai|bot for direct review inspection */
  try{
    var rxParam = new URLSearchParams(location.search).get('openRx');
    if(rxParam && REPORTS[rxParam]) openReport(rxParam, null);
  }catch(e){}

  })();

