/* reWatt — deck behaviour
   1. Scale the 1920×1080 deck to fit any screen.
   2. Page between slides on a spring: keys, pager, swipe/drag (1:1, momentum-projected,
      rubber-banded at the ends) and trackpad swipes. Every transition starts from the
      current on-screen position and keeps its velocity, so it can be grabbed and reversed.
   3. Each slide plays one orchestrated entrance when it arrives (replay: button or R).
   4. Count-up on the problem slide's numbers.
   5. Pointer parallax on the hero's product shots, driven by critically damped springs.
   Sections 3b and 3c hold the data animations: full-slide openers and in-slide scenes. */

(() => {
  const root = document.documentElement;
  const deck = document.getElementById('deck');
  const track = document.getElementById('track');
  const slides = [...track.querySelectorAll('.slide')];
  const n = slides.length;
  const hero = document.getElementById('hero');
  const stage = document.getElementById('stage');
  const replayBtn = document.getElementById('replay');
  const prevBtn = document.getElementById('prev');
  const nextBtn = document.getElementById('next');
  const dotsEl = document.getElementById('dots');
  const announcer = document.getElementById('announcer');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  root.classList.add('js');
  document.querySelectorAll('.feature').forEach((el, i) => el.style.setProperty('--n', i));

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /* ---------- Springs: damping ratio + response (seconds), Apple-style ---------- */
  function spring(value = 0, { damping = 1, response = 0.42 } = {}) {
    return { x: value, v: 0, target: value, damping, response };
  }
  function stepSpring(s, dt) {
    const k = Math.pow((2 * Math.PI) / s.response, 2);   // stiffness (mass = 1)
    const c = (4 * Math.PI * s.damping) / s.response;    // damping coefficient
    let left = dt;
    while (left > 0) {                                   // fixed sub-steps: stable at any frame rate
      const h = Math.min(1 / 240, left);
      const a = -k * (s.x - s.target) - c * s.v;
      s.v += a * h;
      s.x += s.v * h;
      left -= h;
    }
  }
  const resting = (s) => Math.abs(s.x - s.target) < 1e-4 && Math.abs(s.v) < 1e-3;

  /* Where a flick will come to rest: exponential decay, decelerationRate ≈ 0.998 (scroll feel) */
  function project(velocity, decelerationRate = 0.998) {
    return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);
  }
  /* Past an edge, the further you pull the less it follows */
  function rubberband(overshoot, dimension, constant = 0.55) {
    return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
  }

  /* ---------- 1. Fit ---------- */
  const W = 1920, H = 1080;
  let scale = 1;
  function fit() {
    scale = Math.min(window.innerWidth / W, window.innerHeight / H);
    deck.style.setProperty('--scale', scale.toFixed(4));
  }
  fit();
  window.addEventListener('resize', fit);

  /* ---------- Video sync: play only on the active slide ---------- */
  const allVideos = [...document.querySelectorAll('video')];
  allVideos.forEach((v) => {
    v.muted = true;
    v.addEventListener('click', (e) => {
      e.stopPropagation();
      if (v.paused) v.play().catch(() => {});
      else v.pause();
    });
  });

  function syncSlideVideos(targetSlide) {
    if (reduceMotion.matches) {
      allVideos.forEach((v) => { v.pause(); v.currentTime = 0; });
      return;
    }
    allVideos.forEach((v) => {
      if (targetSlide && targetSlide.contains(v)) {
        if (v.paused) {
          v.play().catch(() => {});
        }
      } else {
        if (!v.paused) v.pause();
        v.currentTime = 0;
      }
    });
  }
  reduceMotion.addEventListener('change', () => syncSlideVideos(slides[index]));

  /* ---------- 3. Entrance (per slide) ---------- */
  function play(slide, { restart = false } = {}) {
    if (slide.classList.contains('is-playing') && !restart) return;   // already on screen: leave it be
    slide.classList.remove('is-playing');
    void slide.offsetWidth;            // restart CSS animations
    if (restart) slide.classList.remove('is-carry');
    if (playOpeners(slide, restart)) return;   // the slide's own entrance follows its openers
    enter(slide);
  }
  function enter(slide) {
    slide.classList.add('is-playing');
    countUp(slide);
    loadMeters(slide);
    syncSlideVideos(slide);
    const scene = scenes.get(slide);
    if (scene) scene.play();
  }
  /* Once a slide is fully off screen, reset it so coming back replays its entrance */
  function resetHidden() {
    slides.forEach((s, i) => {
      if (i === index) return;
      s.classList.remove('is-playing', 'is-carry');
      const scene = scenes.get(s);
      if (scene) scene.stop();
      s.querySelectorAll('video').forEach((v) => { v.pause(); v.currentTime = 0; });
    });
  }

  /* ---------- 3b. Openers: full-slide data animations that play before a slide's entrance ----------
     Each plays once per load (R replays) and then stays on screen, still alive, for as long as anyone
     wants to look: "next" or a click moves on, so a keypress never jumps past the slide. A slide can
     queue several; after the last, they all shrink into their cards as the slide comes in. The button
     on a card brings its scene back. They run on their own clock, so a hidden tab pauses them. */
  function makeOpener(layer, { card, reset, frame, ratio }) {
    const canvas = layer.querySelector('canvas');
    let raf = 0, last = 0, t = 0, done = null, pr = 1;
    function tick(now) {
      const dt = clamp((now - last) / 1000, 0, 0.05);
      last = now;
      t += dt;
      frame(t, dt, pr);
      raf = requestAnimationFrame(tick);
    }
    const api = {
      layer,
      slide: layer.closest('.slide'),
      active: false,
      start(onDone, fadeIn) {
        layer.getAnimations().forEach((a) => a.cancel());
        pr = ratio ? ratio() : clamp(scale * (window.devicePixelRatio || 1), 1, 2);
        canvas.width = W * pr; canvas.height = H * pr;
        t = 0;
        reset();
        layer.hidden = false;
        if (fadeIn) layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 350, easing: 'ease-out' });
        done = onDone;
        api.active = true;
        last = performance.now();
        raf = requestAnimationFrame(tick);
      },
      stop() { api.active = false; cancelAnimationFrame(raf); done = null; },
      finish() {
        if (!api.active) return;
        const then = done;
        api.stop();
        if (then) then();
      },
      hide() { layer.getAnimations().forEach((a) => a.cancel()); layer.hidden = true; },
      /* The final frame shrinks into the card that carries the same numbers */
      exit() {
        const target = api.slide.querySelector(card).getBoundingClientRect();
        const box = layer.getBoundingClientRect();
        if (!box.width) { api.hide(); return; }
        const size = target.width / box.width;
        const dx = (target.left - box.left) / scale, dy = (target.top - box.top) / scale;
        layer.getAnimations().forEach((a) => a.cancel());
        layer.animate(
          [{ transform: 'none', opacity: 1 },
           { transform: `translate(${dx}px, ${dy}px) scale(${size})`, opacity: 0 }],
          { duration: 700, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
        ).onfinish = () => { layer.hidden = true; };
      },
      /* The finished scene, drawn at once: for print and for reduced motion.
         Two pixels per unit: Chrome's PDF output misplaces canvases at fractional scales */
      renderAt(at) {
        cancelAnimationFrame(raf);
        api.active = false;
        pr = 2;
        canvas.width = W * pr; canvas.height = H * pr;
        t = 0;
        reset();
        while (t < at) { t += 1 / 30; frame(t, 1 / 30, pr); }
      },
      /* Print / PDF: the finished scene as a page of its own, built just before printing */
      printPage(at) {
        api.renderAt(at);
        const still = document.createElement('canvas');
        still.width = canvas.width; still.height = canvas.height;
        still.className = 'opener-canvas';
        still.getContext('2d').drawImage(canvas, 0, 0);
        const copy = layer.cloneNode(true);
        copy.hidden = false;
        copy.classList.add('opener-print');
        copy.removeAttribute('id');
        copy.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
        copy.querySelector('canvas').replaceWith(still);
        const page = document.createElement('section');
        page.className = 'slide print-scene';
        page.setAttribute('aria-hidden', 'true');
        page.appendChild(copy);
        return page;
      },
      /* Debugging: hold at a given second */
      seek(to) {
        cancelAnimationFrame(raf);
        t = 0;
        reset();
        while (t < to) { t += 1 / 30; frame(t, 1 / 30, pr); }
      },
    };
    return api;
  }

  const openerQueues = new Map();   // slide → { list, seen }
  let liveQueue = null;             // the queue playing right now
  function playOpeners(slide, restart) {
    const queue = openerQueues.get(slide);
    if (!queue || reduceMotion.matches || (!restart && queue.seen)) return false;
    if (liveQueue) { liveQueue.list.forEach((o) => { o.stop(); o.hide(); }); liveQueue = null; }
    queue.list.forEach((o) => o.hide());
    queue.seen = true;
    liveQueue = queue;
    const run = (i) => {
      if (i === queue.list.length) {
        liveQueue = null;
        queue.list.forEach((o) => o.exit());
        enter(slide);
        return;
      }
      queue.current = queue.list[i];
      queue.current.start(() => run(i + 1), i > 0);
    };
    run(0);
    return true;
  }
  const skipOpener = () => { if (liveQueue) liveQueue.current.finish(); };
  function cancelOpeners() {
    if (!liveQueue) return;
    const queue = liveQueue;
    liveQueue = null;
    queue.list.forEach((o) => { o.stop(); o.hide(); });
    if (!queue.reopened) enter(queue.list[0].slide);
  }
  /* The button on a card: the same scene again, on top of a slide that has already played */
  function reopenScene(opener) {
    if (liveQueue || reduceMotion.matches || slides[index] !== opener.slide) return;
    liveQueue = { list: [opener], current: opener, reopened: true };
    opener.hide();
    opener.start(() => { liveQueue = null; opener.exit(); }, true);
  }

  /* One township lighting up: every light is one building, and each adds its real share,
     so the counter lands on 1,000 × 40 + 200 × 120 = 64,000 kWh a month. */
  const townshipOpener = (() => {
    const layer = document.getElementById('s8Township');
    if (!layer) return null;
    const ctx = layer.querySelector('canvas').getContext('2d');
    const count = document.getElementById('s8TownshipCount');
    const result = layer.querySelector('.opener-town-result');
    const CARD = { x: 96, y: 286, w: 1728, h: 664 };
    const HOME = { x: 134, y: 322, dx: 19, dy: 21, gap: 12 };
    const SITE = { x: 1200, y: 322, dx: 29, dy: 44, gap: 12 };
    const ORIGIN = { x: 960, y: 560 };

    const seeded = (a) => () => ((a = (a * 16807) % 2147483647) / 2147483647);
    const rand = seeded(1200);
    const sites = [];
    for (let row = 0; row < 20; row++) for (let col = 0; col < 50; col++) {
      sites.push({ x: HOME.x + col * HOME.dx + Math.floor(col / 10) * HOME.gap, y: HOME.y + row * HOME.dy + Math.floor(row / 5) * HOME.gap, kind: 'home', kwh: 40 });
    }
    for (let row = 0; row < 10; row++) for (let col = 0; col < 20; col++) {
      sites.push({ x: SITE.x + col * SITE.dx + Math.floor(col / 5) * SITE.gap, y: SITE.y + row * SITE.dy + Math.floor(row / 5) * SITE.gap, kind: 'facility', kwh: 120 });
    }
    sites.forEach((s) => { s.d = Math.hypot(s.x - ORIGIN.x, s.y - ORIGIN.y) + rand() * 240; });
    [...sites].sort((a, b) => a.d - b.d).forEach((s, rank) => { s.t0 = 0.3 + 3.1 * (rank / (sites.length - 1)); });

    /* Small buildings from above: a roof, a lit window when they wake */
    const sprite = (kind, roof, shade, window) => {
      const size = kind === 'home' ? 16 : 26;
      const c = document.createElement('canvas');
      c.width = c.height = size * 3;
      const g = c.getContext('2d');
      g.scale(3, 3);
      if (kind === 'home') {
        g.fillStyle = shade;
        g.beginPath(); g.moveTo(8, 0.5); g.lineTo(15.5, 7); g.lineTo(13.5, 7); g.lineTo(13.5, 15.5); g.lineTo(2.5, 15.5); g.lineTo(2.5, 7); g.lineTo(0.5, 7); g.closePath(); g.fill();
        g.fillStyle = roof;
        g.beginPath(); g.moveTo(8, 0.5); g.lineTo(15.5, 7); g.lineTo(0.5, 7); g.closePath(); g.fill();
        g.fillStyle = window;
        g.fillRect(6, 9.5, 4, 4);
      } else {
        g.fillStyle = shade;
        g.beginPath(); g.roundRect(0.5, 0.5, 25, 25, 3); g.fill();
        g.fillStyle = roof;
        g.fillRect(0.5, 0.5, 25, 3.5);
        g.fillStyle = window;
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) g.fillRect(4 + a * 6.6, 6.5 + b * 6.2, 4.4, 3.8);
      }
      return { c, size };
    };
    const look = {
      home: { off: sprite('home', '#2A3040', '#232836', '#171B25'), on: sprite('home', '#3CF07A', '#12A852', '#FFF3C4') },
      facility: { off: sprite('facility', '#2F3647', '#262B39', '#191D28'), on: sprite('facility', '#6FF0E0', '#16A398', '#FFF3C4') },
    };
    const halo = (colour) => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d');
      const r = g.createRadialGradient(32, 32, 1, 32, 32, 32);
      r.addColorStop(0, colour + 'AA');
      r.addColorStop(1, colour + '00');
      g.fillStyle = r;
      g.fillRect(0, 0, 64, 64);
      return c;
    };
    const glow = { home: halo('#23E06A'), facility: halo('#3BD9CC') };

    let scene = null, sceneRatio = 0;
    function paintScene(pr) {
      const c = document.createElement('canvas');
      c.width = W * pr; c.height = H * pr;
      const g = c.getContext('2d');
      g.scale(pr, pr);
      g.save();
      g.shadowColor = 'rgba(20, 22, 30, 0.3)';
      g.shadowBlur = 36;
      g.shadowOffsetY = 16;
      g.fillStyle = '#10141D';
      g.beginPath(); g.roundRect(CARD.x, CARD.y, CARD.w, CARD.h, 26); g.fill();
      g.restore();
      g.beginPath(); g.roundRect(CARD.x, CARD.y, CARD.w, CARD.h, 26); g.clip();
      const night = g.createLinearGradient(0, CARD.y, 0, CARD.y + CARD.h);
      night.addColorStop(0, '#141A26');
      night.addColorStop(1, '#0C1017');
      g.fillStyle = night;
      g.fillRect(CARD.x, CARD.y, CARD.w, CARD.h);
      /* Street blocks: each ten homes by five, each five facilities by five */
      const plate = (x, y, w, h) => { g.fillStyle = '#1B2230'; g.beginPath(); g.roundRect(x, y, w, h, 7); g.fill(); };
      for (let b = 0; b < 5; b++) for (let a = 0; a < 4; a++) {
        plate(HOME.x - 7 + b * (10 * HOME.dx + HOME.gap), HOME.y - 6 + a * (5 * HOME.dy + HOME.gap), 10 * HOME.dx - 2, 5 * HOME.dy + 1);
      }
      for (let b = 0; b < 4; b++) for (let a = 0; a < 2; a++) {
        plate(SITE.x - 6 + b * (5 * SITE.dx + SITE.gap), SITE.y - 6 + a * (5 * SITE.dy + SITE.gap), 5 * SITE.dx + 4, 5 * SITE.dy - 6);
      }
      /* The main road between the two districts */
      g.fillStyle = '#232B3A';
      g.fillRect(1148, CARD.y, 26, CARD.h);
      g.strokeStyle = 'rgba(255,255,255,0.28)';
      g.lineWidth = 2;
      g.setLineDash([16, 16]);
      g.beginPath(); g.moveTo(1161, CARD.y); g.lineTo(1161, CARD.y + CARD.h); g.stroke();
      scene = c;
      sceneRatio = pr;
    }

    return makeOpener(layer, {
      card: '.s11-scale',
      reset() { count.textContent = '0'; result.classList.remove('is-on'); },
      frame(t, dt, pr) {
        if (sceneRatio !== pr) paintScene(pr);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.clearRect(0, 0, W * pr, H * pr);
        ctx.drawImage(scene, 0, 0);
        ctx.setTransform(pr, 0, 0, pr, 0, 0);
        let kwh = 0;
        for (const s of sites) {
          const set = look[s.kind];
          const size0 = set.on.size;
          const age = t - s.t0;
          if (age < 0) { ctx.drawImage(set.off.c, s.x, s.y, size0, size0); continue; }
          kwh += s.kwh;
          const flash = age < 0.4 ? 1 - age / 0.4 : 0;
          const reach = size0 * (s.kind === 'home' ? 1.7 : 1.9) * (1 + flash);
          ctx.globalAlpha = 0.34 + flash * 0.66 + Math.sin(t * 2.2 + s.d) * 0.1;
          ctx.drawImage(glow[s.kind], s.x + size0 / 2 - reach / 2, s.y + size0 / 2 - reach / 2, reach, reach);
          ctx.globalAlpha = 1;
          const pop = age < 0.26 ? 1 + 0.4 * Math.sin((age / 0.26) * Math.PI) : 1;
          const size = size0 * pop, off = (size - size0) / 2;
          ctx.drawImage(set.on.c, s.x - off, s.y - off, size, size);
        }
        /* The wave of light moving out across the township */
        if (t > 0.2 && t < 3.8) {
          const f = (t - 0.2) / 3.6;
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(CARD.x, CARD.y, CARD.w, CARD.h, 26);
          ctx.clip();
          ctx.strokeStyle = '#7CFFB2';
          ctx.lineWidth = 3;
          ctx.globalAlpha = (1 - f) * 0.5;
          ctx.beginPath();
          ctx.arc(ORIGIN.x, ORIGIN.y, 40 + f * 1100, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        ctx.globalAlpha = 1;
        count.textContent = kwh.toLocaleString('en-US');
        result.classList.toggle('is-on', t > 3.5);
      },
    });
  })();

  document.querySelectorAll('.scene-btn').forEach((btn) => {
    const opener = { township: townshipOpener }[btn.dataset.scene];
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      btn.blur();                                     // so Space moves on rather than clicking it again
      if (opener) reopenScene(opener);
    });
  });
  deck.addEventListener('click', () => { if (liveQueue) skipOpener(); });   // a click moves on too

  /* The township opener is on-demand via the "See it" button, not queued automatically */
  // if (townshipOpener) openerQueues.set(townshipOpener.slide, { list: [townshipOpener], seen: false });

  /* ---------- 3c. Scenes: data animations inside a slide, started by its entrance ----------
     The markup always holds the final values, so stopping a scene just restores them. */
  const scenes = new Map();
  function addScene(selector, { play, settle }) {
    const slide = document.querySelector(selector);
    if (!slide) return;
    let timers = [];
    const at = (ms, fn) => timers.push(setTimeout(fn, ms));
    const scene = {
      play() {
        scene.stop();
        if (reduceMotion.matches) scene.stop(true);
        else play(slide, at);
      },
      /* finished: the slide must show its final state now, as in print and reduced motion */
      stop(finished = false) {
        timers.forEach(clearTimeout);
        timers = [];
        settle(slide, finished);
      },
    };
    scenes.set(slide, scene);
  }

  /* Slide 8: the parts list prints, and the total adds up as it goes */
  addScene('.s8', {
    play(slide, at) {
      const total = slide.querySelector('.s8-total span');
      total.textContent = '0.00';
      [13, 22, 25, 28, 42].forEach((sum, i) => at(800 + i * 250, () => {
        total.textContent = sum.toFixed(2);
        total.animate([{ transform: 'scale(1)' }, { transform: `scale(${i === 4 ? 1.22 : 1.08})` }, { transform: 'scale(1)' }],
          { duration: i === 4 ? 520 : 240, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
      }));
    },
    settle(slide) { slide.querySelector('.s8-total span').textContent = '42.00'; },
  });

  /* Slide 10: three prices add up, the devices fly into one phone, the price collapses.
     Both bars share one scale, so RM49 really is 7% of RM697. */
  addScene('.s10', {
    play(slide, at) {
      const total = slide.querySelector('.s10-total b');
      const them = slide.querySelector('.s10-bar-them i');
      const us = slide.querySelector('.s10-bar-us i');
      const price = slide.querySelector('.s10-rewatt .s10-price');
      const card = slide.querySelector('.s10-rewatt');
      const show = (v) => { price.textContent = `RM${Math.round(v)}`; };
      total.textContent = 'RM0';
      total.classList.remove('is-struck');
      them.style.width = '0%';
      us.style.width = '100%';
      show(697);
      [[269, 350], [568, 700], [697, 1050]].forEach(([sum, ms]) => at(ms + 200, () => {
        total.textContent = `RM${sum}`;
        them.style.width = `${(sum / 697) * 100}%`;
      }));
      at(2250, () => {
        const home = slide.getBoundingClientRect();
        const end = slide.querySelector('.s10-rewatt-pic').getBoundingClientRect();
        slide.querySelectorAll('.s10-pic img').forEach((img, i) => {
          const r = img.getBoundingClientRect();
          const fly = img.cloneNode();
          fly.className = 's10-fly';
          fly.alt = '';
          fly.style.width = `${r.width / scale}px`;
          fly.style.height = `${r.height / scale}px`;
          slide.appendChild(fly);
          const x0 = (r.left - home.left) / scale, y0 = (r.top - home.top) / scale;
          const x1 = (end.left + end.width / 2 - home.left) / scale - 30;
          const y1 = (end.top + end.height / 2 - home.top) / scale - 30;
          const size = 60 / (r.width / scale);
          fly.animate(
            [{ transform: `translate(${x0}px, ${y0}px) scale(1)`, opacity: 1 },
             { transform: `translate(${x1}px, ${y1}px) scale(${size})`, opacity: 0.2 }],
            { duration: 640, delay: i * 70, easing: 'cubic-bezier(0.77, 0, 0.175, 1)', fill: 'both' }
          ).onfinish = () => fly.remove();
        });
      });
      at(2980, () => {
        total.classList.add('is-struck');
        card.animate(
          [{ transform: 'scale(1)', boxShadow: '0 0 0 0 rgba(9, 211, 47, 0.55)' },
           { transform: 'scale(1.04)', boxShadow: '0 0 0 12px rgba(9, 211, 47, 0.22)', offset: 0.35 },
           { transform: 'scale(1)', boxShadow: '0 0 0 30px rgba(9, 211, 47, 0)' }],
          { duration: 760, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
        price.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.3)', offset: 0.75 }, { transform: 'scale(1)' }],
          { duration: 900, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
        us.style.width = '7.03%';
      });
      for (let k = 1; k <= 14; k++) {
        at(2980 + k * 45, () => {
          const f = 1 - Math.pow(1 - k / 14, 3);
          show(697 + (49 - 697) * f);
        });
      }
    },
    settle(slide) {
      slide.querySelector('.s10-total b').textContent = 'RM697';
      slide.querySelector('.s10-total b').classList.add('is-struck');   // the end state is struck through, as in the markup
      slide.querySelector('.s10-rewatt .s10-price').textContent = 'RM49';
      slide.querySelector('.s10-bar-them i').style.width = '';
      slide.querySelector('.s10-bar-us i').style.width = '';
      slide.querySelectorAll('.s10-fly').forEach((el) => el.remove());
    },
  });

  /* Slides 12 and 13: a phone laps the loop, lighting each step it passes and adding a home to
     the hub each lap. One builder, used by both loops (each with its own ellipse and node count). */
  (() => {
    const NS = 'http://www.w3.org/2000/svg';
    function makeLoop({ sel, prefix, cx, cy, rx, ry }) {
      const loop = document.querySelector(sel);
      const ring = loop && loop.querySelector(`.${prefix}-ring`);
      if (!ring) return null;
      const nodes = [...loop.querySelectorAll(`.${prefix}-node`)];
      const N = nodes.length;
      const runner = document.createElementNS(NS, 'g');
      runner.setAttribute('class', `${prefix}-runner`);
      runner.innerHTML = `<circle r="32" fill="url(#${prefix}-runner-glow)"/>` +
        '<rect x="-12" y="-21" width="24" height="42" rx="6" fill="#1D1D1F"/>' +
        `<rect x="-9" y="-17" width="18" height="30" rx="2" fill="url(#${prefix}-runner-screen)"/><circle cy="17" r="1.8" fill="#FFF"/>`;
      ring.querySelector('defs').insertAdjacentHTML('beforeend',
        `<radialGradient id="${prefix}-runner-glow"><stop offset="0" stop-color="#09D32F" stop-opacity="0.5"/><stop offset="1" stop-color="#09D32F" stop-opacity="0"/></radialGradient>` +
        `<linearGradient id="${prefix}-runner-screen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#09D32F"/><stop offset="1" stop-color="#45C3DD"/></linearGradient>`);
      const trail = Array.from({ length: 9 }, (_, i) => {
        const c = document.createElementNS(NS, 'circle');
        c.setAttribute('class', `${prefix}-trail`);
        c.setAttribute('r', String(8 - i * 0.7));
        c.setAttribute('fill', '#09D32F');
        c.setAttribute('opacity', String(0.42 - i * 0.042));
        return c;
      });
      const hub = loop.querySelector(`.${prefix}-hub`);
      const dots = document.createElementNS(NS, 'g');
      dots.setAttribute('class', `${prefix}-dots`);
      ring.append(dots, ...trail, runner);
      let raf = 0;
      const LAP = 5.6, MAX_DOTS = 24;
      const at = (a) => `${(cx + rx * Math.cos(a)).toFixed(1)} ${(cy + ry * Math.sin(a)).toFixed(1)}`;
      function stop() {
        cancelAnimationFrame(raf);
        raf = 0;
        dots.replaceChildren();
        trail.forEach((c) => c.setAttribute('cx', '-99'));
        nodes.forEach((n) => n.classList.remove('is-hit'));
      }
      function start() {
        stop();
        const begin = performance.now() + 2200;
        let hits = 0, added = 0;
        runner.setAttribute('transform', `translate(${at(-Math.PI / 2)})`);
        const tick = (now) => {
          const lap = Math.max(0, now - begin) / 1000 / LAP;
          const a = lap * Math.PI * 2 - Math.PI / 2;
          runner.setAttribute('transform', `translate(${at(a)})`);
          trail.forEach((c, i) => {
            const back = lap > 0 ? a - (i + 1) * 0.05 : -9;
            c.setAttribute('cx', lap > 0 ? (cx + rx * Math.cos(back)).toFixed(1) : '-99');
            c.setAttribute('cy', (cy + ry * Math.sin(back)).toFixed(1));
          });
          const passed = Math.floor(lap * N);
          if (passed + 1 > hits && now >= begin) {
            hits = passed + 1;
            const node = nodes[passed % N];
            node.classList.remove('is-hit');
            void node.getBoundingClientRect();
            node.classList.add('is-hit');
          }
          const laps = Math.floor(lap);
          while (added < Math.min(laps, MAX_DOTS)) {     // back at the start: one more home joins
            const d = document.createElementNS(NS, 'circle');
            const spot = (added / 12) * Math.PI * 2 - Math.PI / 2;
            const reach = added < 12 ? 132 : 150;
            d.setAttribute('cx', (cx + reach * 1.05 * Math.cos(spot + (added >= 12 ? 0.26 : 0))).toFixed(1));
            d.setAttribute('cy', (cy + reach * Math.sin(spot + (added >= 12 ? 0.26 : 0))).toFixed(1));
            d.setAttribute('r', '7');
            d.setAttribute('fill', `url(#${prefix}-runner-screen)`);
            d.setAttribute('class', `${prefix}-dot`);
            dots.appendChild(d);
            hub.animate([{ boxShadow: 'inset 0 0 0 2px rgba(10,159,69,0.25), 0 0 0 0 rgba(9,211,47,0.45)' },
              { boxShadow: 'inset 0 0 0 2px rgba(10,159,69,0.25), 0 0 0 26px rgba(9,211,47,0)' }], { duration: 800, easing: 'ease-out' });
            added++;
          }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      }
      return { start, stop };
    }

    /* A8: the five-step phone loop */
    const phoneLoop = makeLoop({ sel: '.a8-loop', prefix: 'a8', cx: 450, cy: 318, rx: 322, ry: 240 });
    if (phoneLoop) addScene('.a8', { play() { phoneLoop.start(); }, settle() { phoneLoop.stop(); } });

    /* A7: the township loop, and the jar fills month by month */
    const ecoLoop = makeLoop({ sel: '.a7-loop', prefix: 'a7', cx: 450, cy: 310, rx: 300, ry: 240 });
    if (!ecoLoop) return;
    const startLoop = ecoLoop.start, stopLoop = ecoLoop.stop;
    addScene('.a7', {
      play(slide, at) {
        startLoop();
        const jar = slide.querySelector('.a7-jar');
        const coins = [...slide.querySelectorAll('.a7-coin')];
        const amount = document.getElementById('s9JarAmount');
        const when = document.getElementById('s9JarWhen');
        jar.classList.add('is-saving');
        coins.forEach((c) => c.classList.add('is-out'));
        amount.textContent = 'RM0';
        when.textContent = 'saved so far';
        [18, 36, 54].forEach((sum, i) => at(2000 + i * 900, () => {
          [0, 1, 2].forEach((k) => at(k * 130, () => {         // each month's RM18 drops in as coins
            const coin = coins[i * 3 + k];
            coin.classList.remove('is-out');
            coin.animate(
              [{ transform: `translateY(${-100 + (i * 3 + k) * 8}px)`, opacity: 0.2, easing: 'cubic-bezier(0.55, 0, 1, 0.45)' },
               { transform: 'translateY(0)', opacity: 1, offset: 0.72, easing: 'ease-out' },
               { transform: 'translateY(-5px)', offset: 0.86, easing: 'ease-in' },
               { transform: 'translateY(0)' }],
              { duration: 460 });
          }));
          at(360, () => {
            amount.textContent = `RM${sum}`;
            when.textContent = `saved by month ${i + 1}`;
            if (sum === 54) {
              jar.classList.remove('is-saving');
              jar.classList.add('is-paid');
            }
          });
        }));
      },
      settle(slide) {
        stopLoop();
        slide.querySelector('.a7-jar').classList.remove('is-paid', 'is-saving');
        slide.querySelectorAll('.a7-coin').forEach((c) => { c.classList.remove('is-out'); c.getAnimations().forEach((a) => a.cancel()); });
        document.getElementById('s9JarAmount').textContent = 'RM54';
        document.getElementById('s9JarWhen').textContent = 'saved by month 3';
      },
    });
  })();

  /* A2: three impact scenes. Each card's backdrop is painted
     once per pixel ratio, the things in it are painted once and stamped, and light is added with
     glow sprites. No words on them, the card under each says it. All three tell their story
     together, once, when the slide arrives (R replays), then stay alive: the meter keeps turning,
     the sensors keep blinking. Every frame is a pure function of time, so print and reduced
     motion get the last frame. */
  (() => {
    const figs = ['s11Room', 's11Catch', 's11Meter'].map((id) => document.getElementById(id));
    if (figs.some((f) => !f || !f.querySelector('canvas'))) return;
    const font = getComputedStyle(figs[0]).fontFamily;
    const ease = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
    const inOut = (x) => { x = clamp(x, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
    const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
    const lerp = (a, b, f) => a + (b - a) * f;
    const noise = (s) => { const v = Math.sin(s * 127.1) * 43758.5453; return v - Math.floor(v); };
    const END = 1e9;                                 // the last frame: print, reduced motion

    /* ---- Paint kit ---- */
    const rr = (g, x, y, w, h, r, fill) => { g.fillStyle = fill; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };
    const poly = (g, pts, fill) => {
      g.fillStyle = fill;
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
      g.fill();
    };
    const vgrad = (g, y0, y1, a, b) => { const v = g.createLinearGradient(0, y0, 0, y1); v.addColorStop(0, a); v.addColorStop(1, b); return v; };
    const hgrad = (g, x0, x1, stops) => { const v = g.createLinearGradient(x0, 0, x1, 0); stops.forEach(([at, c]) => v.addColorStop(at, c)); return v; };
    function offscreen(w, h, res, paint) {
      const c = document.createElement('canvas');
      c.width = Math.ceil(w * res);
      c.height = Math.ceil(h * res);
      const g = c.getContext('2d');
      g.scale(res, res);
      paint(g);
      return c;
    }
    const glow = (stops) => offscreen(128, 128, 1, (g) => {
      const v = g.createRadialGradient(64, 64, 1, 64, 64, 64);
      stops.forEach(([at, colour]) => v.addColorStop(at, colour));
      g.fillStyle = v;
      g.fillRect(0, 0, 128, 128);
    });
    const warmBloom = glow([[0, 'rgba(255,226,170,0.95)'], [0.3, 'rgba(255,200,120,0.34)'], [1, 'rgba(255,190,100,0)']]);
    const coldBloom = glow([[0, 'rgba(190,240,255,0.7)'], [0.4, 'rgba(120,215,240,0.22)'], [1, 'rgba(120,215,240,0)']]);
    const greenGlow = glow([[0, 'rgba(120,255,170,0.9)'], [0.35, 'rgba(40,220,110,0.34)'], [1, 'rgba(30,200,100,0)']]);
    const redBloom = glow([[0, 'rgba(255,70,50,0.95)'], [0.3, 'rgba(255,50,40,0.32)'], [1, 'rgba(255,50,40,0)']]);
    const goldGlow = glow([[0, 'rgba(255,238,170,0.95)'], [0.35, 'rgba(255,196,60,0.34)'], [1, 'rgba(255,180,40,0)']]);
    const smokePuff = glow([[0, 'rgba(34,30,32,0.75)'], [0.55, 'rgba(40,36,38,0.34)'], [1, 'rgba(46,40,42,0)']]);
    const co2Puff = glow([[0, 'rgba(176,180,192,0.85)'], [0.5, 'rgba(150,154,166,0.4)'], [1, 'rgba(140,144,156,0)']]);
    const blit = (ctx, img, x, y, w, h = w, alpha = 1) => { ctx.globalAlpha = alpha; ctx.drawImage(img, x - w / 2, y - h / 2, w, h); };
    const lit = (ctx, draw) => { ctx.globalCompositeOperation = 'lighter'; draw(); ctx.globalCompositeOperation = 'source-over'; };

    /* A phone, face on: an old one with a cracked screen, or one refitted as a reWatt sensor */
    const PHONE_W = 26, PHONE_H = 46;
    const paintPhone = (sensor, tint = ['#8C8E97', '#B4B7BF', '#DCE2EA']) => offscreen(PHONE_W, PHONE_H, 4, (g) => {
      g.translate(2, 4);
      rr(g, 0, 0, 22, 40, 4.5, sensor ? '#1C1E24' : tint[0]);
      if (sensor) {
        g.fillStyle = vgrad(g, 3, 37, '#0F2C1F', '#08140F');
        g.beginPath(); g.roundRect(2, 3, 18, 34, 2); g.fill();
        g.strokeStyle = '#34D399';
        g.lineWidth = 1.6;
        g.beginPath(); g.arc(11, 16, 5, 0, Math.PI * 2); g.stroke();   // presence ring
        rr(g, 5.5, 26, 11, 1.6, 0.8, 'rgba(124,242,168,0.75)');
        rr(g, 7, 29.5, 8, 1.6, 0.8, 'rgba(124,242,168,0.4)');
        rr(g, 6, -3, 10, 5, 2, '#2E313A');                               // the module, fitted on top
        g.fillStyle = '#7CF2A8';
        g.beginPath(); g.arc(11, -0.5, 1.3, 0, Math.PI * 2); g.fill();
      } else {
        const glass = g.createLinearGradient(2, 3, 20, 37);
        glass.addColorStop(0, tint[2]);
        glass.addColorStop(1, tint[1]);
        g.fillStyle = glass;
        g.beginPath(); g.roundRect(2, 3, 18, 34, 2); g.fill();
        g.strokeStyle = tint[0];
        g.lineWidth = 0.8;
        g.beginPath(); g.moveTo(6, 8); g.lineTo(11, 17); g.lineTo(8, 24); g.lineTo(14, 33); g.moveTo(11, 17); g.lineTo(18, 14); g.stroke();
      }
    });
    const oldPhone = paintPhone(false);
    const sensorPhone = paintPhone(true);
    /* Stamp a sprite centred at x, y: turned, squeezed across (sx), sized */
    function stamp(ctx, pr, img, w, h, x, y, rot = 0, size = 1, sx = 1, alpha = 1) {
      const cos = Math.cos(rot) * size * pr, sin = Math.sin(rot) * size * pr;
      ctx.globalAlpha = alpha;
      ctx.setTransform(cos * sx, sin * sx, -sin, cos, x * pr, y * pr);
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
      ctx.setTransform(pr, 0, 0, pr, 0, 0);
    }
    /* A ring of green going out from reWatt: the moment it switches the room off */
    function pulse(ctx, x, y, age, from, to) {
      for (let k = 0; k < 2; k++) {
        const f = (age - k * 0.18) / 0.7;
        if (f <= 0 || f >= 1) continue;
        ctx.globalAlpha = 1 - f;
        ctx.strokeStyle = '#7CF2A8';
        ctx.lineWidth = 0.8 + 2.4 * (1 - f);
        ctx.beginPath(); ctx.arc(x, y, lerp(from, to, ease(f)), 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    /* Each card's canvas: sized to its box at a crisp ratio, its backdrop repainted when that changes */
    const ratio = () => clamp(Math.ceil(scale * (window.devicePixelRatio || 1) * 2) / 2, 2, 3);
    const surface = (fig, paint) => {
      const canvas = fig.querySelector('canvas');
      return { fig, canvas, ctx: canvas.getContext('2d'), w: 0, h: 0, pr: 0, back: null, paint };
    };
    function begin(s) {
      const pr = ratio(), w = s.fig.clientWidth, h = s.fig.clientHeight;
      if (!w || !h) return null;
      if (pr !== s.pr || w !== s.w || h !== s.h) {
        Object.assign(s, { pr, w, h });
        s.canvas.width = Math.round(w * pr);
        s.canvas.height = Math.round(h * pr);
        s.back = offscreen(w, h, pr, (g) => s.paint(g, w, h, pr));
      }
      const { ctx } = s;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(s.back, 0, 0);
      ctx.setTransform(pr, 0, 0, pr, 0, 0);
      return ctx;
    }

    /* ---- 1 · An empty bedroom left on fills with CO2, until reWatt switches it off and the air clears ---- */
    const DW = 366, DH = 164;                        // the bedroom is drawn in this space, then fitted to the card
    const WALL = { x0: 48, x1: DW - 48, y0: 22, y1: 105 };
    const ROOM_PAL = {
      lit: { wall: ['#FFDFA3', '#A97E4C'], side: '#7D5C3B', ceil: '#8F6E49', floor: ['#94704A', '#553D28'], line: 'rgba(40,20,0,0.14)',
        f0: '#402D1E', f1: '#67492F', f2: '#916E49', glass: ['#16202F', '#27344A'], duvet: ['#4E8597', '#2C5664'], sheet: '#F4E9D6', ac: ['#EEF6F8', '#C9DCE2'], shade: '#FFE9B4' },
      off: { wall: ['#3A4256', '#232836'], side: '#1C202B', ceil: '#151821', floor: ['#262B37', '#12151B'], line: 'rgba(255,255,255,0.035)',
        f0: '#1B1E27', f1: '#2A2E3B', f2: '#3A3F4F', glass: ['#1A2436', '#2B3A55'], duvet: ['#33405A', '#222A3A'], sheet: '#454B5E', ac: ['#454A59', '#363A47'], shade: '#454A59' },
    };
    const LAMP = { x: 256, y: WALL.y1 - 40 }, AC = { x: 188, y: 50 }, BADGE = { x: 257, y: 38 }, WIN = { x: 62, y: 34, w: 42, h: 44 };
    function paintBedroom(g, p) {
      const b = WALL;
      g.save();
      g.beginPath(); g.roundRect(0, 0, DW, DH, 12); g.clip();
      poly(g, [[0, 0], [DW, 0], [b.x1, b.y0], [b.x0, b.y0]], p.ceil);
      poly(g, [[0, 0], [b.x0, b.y0], [b.x0, b.y1], [0, DH]], p.side);
      poly(g, [[DW, 0], [b.x1, b.y0], [b.x1, b.y1], [DW, DH]], p.side);
      const wall = g.createRadialGradient(DW / 2, b.y0 + 20, 6, DW / 2, b.y0 + 60, 190);
      wall.addColorStop(0, p.wall[0]);
      wall.addColorStop(1, p.wall[1]);
      g.fillStyle = wall;
      g.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      poly(g, [[b.x0, b.y1], [b.x1, b.y1], [DW, DH], [0, DH]], vgrad(g, b.y1, DH, p.floor[0], p.floor[1]));
      g.strokeStyle = p.line;                         // floorboards run towards the back wall
      g.lineWidth = 1.2;
      for (let k = -6; k <= 6; k++) { g.beginPath(); g.moveTo(DW / 2 + k * 22, b.y1); g.lineTo(DW / 2 + k * 34, DH); g.stroke(); }
      rr(g, b.x0, b.y1 - 4, b.x1 - b.x0, 4, 0, p.f1);   // skirting
      /* A window, the city still awake, and a desk under it */
      const { x: wx, y: wy, w: ww, h: wh } = WIN;
      rr(g, wx - 3, wy - 3, ww + 6, wh + 6, 3, p.f2);
      g.fillStyle = vgrad(g, wy, wy + wh, p.glass[0], p.glass[1]);
      g.fillRect(wx, wy, ww, wh);
      g.fillStyle = 'rgba(255, 214, 140, 0.55)';
      [[0.14, 0.7], [0.3, 0.84], [0.6, 0.66], [0.78, 0.8], [0.44, 0.58], [0.86, 0.6]].forEach(([a, c]) => g.fillRect(wx + a * ww, wy + c * wh, 3, 3));
      rr(g, wx + ww / 2 - 1.2, wy, 2.4, wh, 0, p.f2);
      rr(g, 54, 84, 60, 4, 1, p.f2);                  // desk
      rr(g, 57, 88, 3, 17, 0, p.f0);
      rr(g, 108, 88, 3, 17, 0, p.f0);
      rr(g, 66, 77, 22, 7, [2, 2, 0, 0], p.f0);       // a closed laptop and a mug
      rr(g, 96, 78, 6, 6, 1, p.f1);
      rr(g, 72, 92, 26, 20, 5, p.f1);                 // the chair, its back to us
      rr(g, 69, 110, 32, 5, 2, p.f0);
      rr(g, 83, 115, 4, 10, 0, p.f0);
      rr(g, 72, 124, 26, 3, 1.5, p.f0);
      /* The AC, high on the wall over the bed */
      rr(g, AC.x - 38, 28, 76, 22, 6, p.ac[0]);
      rr(g, AC.x - 38, 42, 76, 8, [0, 0, 6, 6], p.ac[1]);
      rr(g, AC.x - 32, 45, 64, 1.6, 1, 'rgba(0,0,0,0.2)');
      /* The bed: headboard on the wall, the bed coming towards us */
      rr(g, 132, b.y1 - 40, 104, 40, [8, 8, 0, 0], p.f1);
      rr(g, 138, b.y1 - 34, 92, 28, 5, p.f2);
      const backY = b.y1 - 8, frontY = DH - 22;
      poly(g, [[134, backY], [234, backY], [252, frontY], [116, frontY]], p.sheet);
      rr(g, 144, backY - 6, 36, 12, 5, p.sheet);      // pillows
      rr(g, 188, backY - 6, 36, 12, 5, p.sheet);
      g.fillStyle = 'rgba(0,0,0,0.08)';
      g.fillRect(144, backY + 4, 80, 2);
      const dY = backY + (frontY - backY) * 0.36;
      poly(g, [[129, dY], [239, dY], [255, frontY + 2], [113, frontY + 2]], vgrad(g, dY, frontY, p.duvet[0], p.duvet[1]));
      poly(g, [[129, dY], [239, dY], [240, dY + 3], [128, dY + 3]], 'rgba(255,255,255,0.18)');   // the fold
      poly(g, [[113, frontY + 2], [255, frontY + 2], [255, frontY + 12], [113, frontY + 12]], p.f0);
      /* Bedside table and lamp */
      rr(g, 244, b.y1 - 22, 24, 22, 2, p.f1);
      rr(g, 242, b.y1 - 24, 28, 4, 1, p.f2);
      rr(g, 254.5, b.y1 - 34, 3, 10, 0, p.f0);
      poly(g, [[248, b.y1 - 34], [264, b.y1 - 34], [260, b.y1 - 46], [252, b.y1 - 46]], p.shade);
      /* A wardrobe in the corner */
      rr(g, 278, 36, 36, b.y1 - 36, 2, p.f1);
      rr(g, 295.5, 39, 1, b.y1 - 42, 0, p.f0);
      rr(g, 291, 66, 2, 8, 1, p.f2);
      rr(g, 299, 66, 2, 8, 1, p.f2);
      g.restore();
    }

    const roomArt = {};
    const room = surface(figs[0], (g, w, h, pr) => {
      const box = { x: 10, y: 10, w: w - 20, h: h - 20 };
      roomArt.box = box;
      roomArt.lit = offscreen(box.w, box.h, pr, (c) => { c.scale(box.w / DW, box.h / DH); paintBedroom(c, ROOM_PAL.lit); });
      roomArt.off = offscreen(box.w, box.h, pr, (c) => { c.scale(box.w / DW, box.h / DH); paintBedroom(c, ROOM_PAL.off); });
      g.fillStyle = vgrad(g, 0, h, '#171C28', '#0C0F16');
      g.fillRect(0, 0, w, h);
      g.save();
      g.shadowColor = 'rgba(0, 0, 0, 0.55)';
      g.shadowBlur = 18;
      g.shadowOffsetY = 8;
      rr(g, box.x, box.y, box.w, box.h, 14, '#15171D');
      g.restore();
      g.drawImage(roomArt.lit, box.x, box.y, box.w, box.h);
    });

    const FILL = [0.25, 2.6], ARRIVE = 2.6, DARK = [2.85, 0.45], CLEAR = [2.9, 1.0];
    function drawRoom(t) {
      const ctx = begin(room);
      if (!ctx) return;
      const { box } = roomArt, pr = room.pr, sx = box.w / DW, sy = box.h / DH;
      const at = (x, y) => [box.x + x * sx, box.y + y * sy];   // a point in the bedroom, on the card
      const dark = smooth((t - DARK[0]) / DARK[1]), on = 1 - dark;
      if (dark > 0) {
        ctx.globalAlpha = dark;
        ctx.drawImage(roomArt.off, box.x, box.y, box.w, box.h);
      }
      ctx.save();
      ctx.beginPath(); ctx.roundRect(box.x, box.y, box.w, box.h, 14); ctx.clip();
      if (dark > 0) {                                 // only the moon through the window now
        const [mx0, my] = at(WIN.x, WIN.y), [mx1] = at(WIN.x + WIN.w, WIN.y), [fx0, fy] = at(WIN.x - 14, DH), [fx1] = at(WIN.x + WIN.w + 70, DH);
        const moon = ctx.createLinearGradient(0, my, 0, fy);
        moon.addColorStop(0, 'rgba(170,200,255,0.22)');
        moon.addColorStop(1, 'rgba(170,200,255,0)');
        ctx.globalAlpha = dark;
        ctx.fillStyle = moon;
        ctx.beginPath(); ctx.moveTo(mx0, my); ctx.lineTo(mx1, my); ctx.lineTo(fx1, fy); ctx.lineTo(fx0, fy); ctx.closePath(); ctx.fill();
      }
      if (on > 0) {
        /* The lamp left on, and the AC pouring cold air into nobody */
        const [lx, ly] = at(LAMP.x, LAMP.y), [ax, ay] = at(AC.x, AC.y);
        blit(ctx, warmBloom, lx, ly, 300, 300, on * 0.85);
        blit(ctx, coldBloom, ax, ay + 12, 240, 160, on * 0.85);
        ctx.lineCap = 'round';
        ctx.lineWidth = 2;
        ctx.globalAlpha = on * 0.7;
        for (let k = 0; k < 6; k++) {
          const x0 = ax - 62 + k * 25, spread = (k - 2.5) * 5;
          const air = ctx.createLinearGradient(0, ay + 2, 0, ay + 76);
          air.addColorStop(0, 'rgba(235,252,255,0.85)');
          air.addColorStop(1, 'rgba(235,252,255,0)');
          ctx.strokeStyle = air;
          ctx.beginPath();
          for (let s = 0; s <= 14; s++) {
            const f = s / 14;
            const px = x0 + spread * f * 2 + Math.sin(f * 5 - t * 3.4 + k * 1.3) * 4 * f;
            const py = ay + 2 + f * 74;
            if (s) ctx.lineTo(px, py); else ctx.moveTo(px, py);
          }
          ctx.stroke();
        }
      }
      /* CO2 rising from the floor until the room is full of it, then gone once the room is off */
      const level = t >= END ? 0 : inOut((t - FILL[0]) / (FILL[1] - FILL[0])) * (1 - smooth((t - CLEAR[0]) / CLEAR[1]));
      if (level > 0) {
        const bottom = box.y + box.h, top = bottom - box.h * level * 1.06;
        ctx.globalAlpha = 1;
        ctx.fillStyle = vgrad(ctx, top, bottom, 'rgba(122,126,138,0.6)', 'rgba(88,92,104,0.9)');
        ctx.beginPath();
        ctx.moveTo(box.x, bottom);
        for (let x = 0; x <= box.w; x += 6) ctx.lineTo(box.x + x, top + Math.sin(x / 19 + t * 2.6) * 3 + Math.sin(x / 8 - t * 1.7) * 1.4);
        ctx.lineTo(box.x + box.w, bottom);
        ctx.closePath();
        ctx.fill();
        for (let k = 0; k < 14; k++) {
          blit(ctx, co2Puff, box.x + 8 + k * 37 + Math.sin(t * 1.1 + k * 2.1) * 10, top + 5 + Math.sin(t * 1.9 + k) * 4, 86, 52, 0.5 * Math.min(1, level * 5));
        }
      }
      ctx.restore();
      /* reWatt, on the wall: it arrives, and the room goes dark */
      const a = t - ARRIVE;
      if (a >= 0) {
        const [bx, by] = at(BADGE.x, BADGE.y);
        const pop = a < 0.35 ? ease(a / 0.35) * (1 + 0.2 * Math.sin((a / 0.35) * Math.PI)) : 1;
        const breathe = t >= END ? 1 : 0.85 + 0.15 * Math.sin(t * 2.2);
        lit(ctx, () => blit(ctx, greenGlow, bx, by, 96 + 70 * Math.max(0, 1 - a / 0.6), 96 + 70 * Math.max(0, 1 - a / 0.6), a < 0.6 ? 1 - (a / 0.6) * 0.45 : 0.55 * breathe));
        if (t < END) pulse(ctx, bx, by, a - 0.2, 16, 70);
        stamp(ctx, pr, sensorPhone, PHONE_W, PHONE_H, bx, by, 0, 0.7 * Math.max(0.01, pop));
      }
      ctx.globalAlpha = 1;
    }

    /* ---- 2 · A phone heading for landfill is caught, refitted as a sensor, and the stack grows to 8 m ---- */
    const PILE = { x: 106, w: 94, h: 84 };           // centre, half width, height
    const CATCH_Y = 76;
    const STACK = { x: 240, w: 40, rows: 50 };       // each row is 20 phones
    const HOUSE = { x: 310, w: 122 };
    const TINTS = {
      dark: ['#2B2C33', '#4A4C55', '#6F7786', '#28453D'],
      mid: ['#51535B', '#7A7D87', '#A3ACB9', '#3C6155'],
      light: ['#8C8E97', '#B4B7BF', '#DCE2EA', '#5C8676'],
    };
    const JUNK = {
      board: [42, 28, (c, p) => {
        rr(c, 0, 0, 42, 28, 2, p[3]);
        c.strokeStyle = p[2];
        c.lineWidth = 0.8;
        c.beginPath(); c.moveTo(3, 6); c.lineTo(15, 6); c.lineTo(20, 12); c.moveTo(3, 22); c.lineTo(22, 22); c.lineTo(27, 16); c.moveTo(30, 24); c.lineTo(39, 24); c.stroke();
        c.fillStyle = p[0]; c.fillRect(19, 5, 12, 11); c.fillRect(6, 11, 8, 7);
        c.fillStyle = p[2]; c.fillRect(33, 5, 5, 3); c.fillRect(33, 11, 5, 3); c.fillRect(33, 17, 5, 3);
      }],
      laptop: [48, 32, (c, p) => {
        rr(c, 0, 0, 48, 32, 3, p[1]);
        rr(c, 3, 3, 42, 19, 1.5, p[0]);
        c.fillStyle = p[2];
        for (let r = 0; r < 2; r++) for (let i = 0; i < 9; i++) c.fillRect(4 + i * 4.5, 24 + r * 3, 3.4, 2);
      }],
      battery: [34, 18, (c, p) => {
        rr(c, 0, 0, 31, 18, 3, p[0]);
        c.fillRect(31, 5, 3, 8);
        c.fillStyle = p[1]; c.fillRect(3, 3, 25, 12);
        c.fillStyle = p[2]; c.fillRect(5, 5, 8, 8);
      }],
      charger: [24, 28, (c, p) => {
        rr(c, 0, 7, 24, 21, 4, p[1]);
        c.fillStyle = p[0]; c.fillRect(5, 0, 3.5, 8); c.fillRect(15.5, 0, 3.5, 8);
        c.fillStyle = p[2]; c.fillRect(4, 22, 16, 2);
      }],
    };
    const junk = {};
    const junkSprite = (kind, tint) => {
      const key = kind + tint;
      if (junk[key]) return junk[key];
      if (kind === 'phone') return (junk[key] = { c: paintPhone(false, TINTS[tint]), w: PHONE_W, h: PHONE_H });
      const [w, h, paint] = JUNK[kind];
      return (junk[key] = { c: offscreen(w + 4, h + 4, 3, (g) => { g.translate(2, 2); paint(g, TINTS[tint]); }), w: w + 4, h: h + 4 });
    };
    /* The same pile every time: spread evenly under its ridge, the higher pieces catching more light */
    const pile = (() => {
      let a = 1000;
      const rand = () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const ridge = (x) => PILE.h * Math.pow(Math.max(0, 1 - ((x - PILE.x) / PILE.w) ** 2), 0.75) + Math.sin(x / 9) * 2.5;
      const spots = [];
      while (spots.length < 170) {
        let best = null, bestD = -1;
        for (let k = 0; k < 8; k++) {
          const x = PILE.x - PILE.w + rand() * PILE.w * 2, up = rand() * PILE.h;
          if (up > ridge(x)) continue;
          let d = Infinity;
          for (const o of spots) d = Math.min(d, (o.x - x) ** 2 + (o.up - up) ** 2);
          if (d > bestD) { bestD = d; best = { x, up }; }
        }
        if (best) spots.push(best);
      }
      const kinds = ['phone', 'phone', 'phone', 'phone', 'board', 'laptop', 'battery', 'charger', 'phone'];
      const greys = ['dark', 'mid', 'light'];
      return spots
        .map((s) => ({ ...s, rot: rand() * Math.PI * 2, kind: kinds[Math.floor(rand() * kinds.length)],
          grey: greys[Math.min(2, Math.floor((s.up / PILE.h) * 1.8 + rand() * 1.3))], size: 0.6 + rand() * 0.18 }))
        .sort((p, q) => q.up - p.up);                 // the back of the pile first
    })();

    const groundOf = (h) => h - 18;
    const pxmOf = (h) => Math.floor((groundOf(h) - 30) / 8);   // pixels per metre: 8 m fills the frame
    const catcher = surface(figs[1], (g, w, h) => {
      const ground = groundOf(h), PXM = pxmOf(h);
      const sky = g.createLinearGradient(0, 0, 0, ground);
      sky.addColorStop(0, '#1D2138');
      sky.addColorStop(0.4, '#4B3657');
      sky.addColorStop(0.72, '#A94F55');
      sky.addColorStop(0.92, '#F0984D');
      sky.addColorStop(1, '#F8C47C');
      g.fillStyle = sky;
      g.fillRect(0, 0, w, h);
      const sun = g.createRadialGradient(380, ground - 6, 4, 380, ground - 6, 220);
      sun.addColorStop(0, 'rgba(255,236,190,0.95)');
      sun.addColorStop(0.1, 'rgba(255,214,150,0.7)');
      sun.addColorStop(0.32, 'rgba(255,170,100,0.28)');
      sun.addColorStop(1, 'rgba(255,150,90,0)');
      g.fillStyle = sun;
      g.fillRect(0, 0, w, h);
      [[ground - 28, 11, 0.04, 7, 'rgba(86,52,74,0.75)'], [ground - 11, 7, 0.065, 5, 'rgba(58,38,56,0.88)']].forEach(([base, tall, freq, wob, fill]) => {
        g.fillStyle = fill;
        g.beginPath();
        g.moveTo(0, ground);
        for (let x = 0; x <= w; x += 4) g.lineTo(x, base - Math.sin(x * freq) * tall - Math.sin(x * freq * 2.7 + 1) * wob * 0.5);
        g.lineTo(w, ground);
        g.closePath();
        g.fill();
      });
      g.fillStyle = vgrad(g, ground - 2, h, '#2C2228', '#100C10');
      g.fillRect(0, ground - 2, w, h - ground + 2);

      /* A palm against the sky */
      const palm = (x, tall, lean) => {
        const tx = x + lean, ty = ground - tall;
        g.strokeStyle = '#1B1420';
        g.lineCap = 'round';
        g.lineWidth = 5;
        g.beginPath(); g.moveTo(x, ground); g.quadraticCurveTo(x + lean * 0.15, ground - tall * 0.6, tx, ty); g.stroke();
        g.fillStyle = '#1B1420';
        [-3.0, -2.55, -2.05, -1.55, -1.05, -0.55, -0.1].forEach((ang, i) => {
          const len = 30 + (i % 3) * 7;
          const ex = tx + Math.cos(ang) * len, ey = ty + Math.sin(ang) * len * 0.45 + 16;
          const cx = tx + Math.cos(ang) * len * 0.55, cy = ty + Math.sin(ang) * len * 0.55 - 6;
          g.beginPath();
          g.moveTo(tx, ty);
          g.quadraticCurveTo(cx, cy - 4, ex, ey);
          g.quadraticCurveTo(cx, cy + 3, tx, ty);
          g.fill();
        });
      };
      palm(w - 34, 128, -10);
      palm(w - 70, 96, 8);

      /* A two-storey house against the sun, lights on */
      const eaves = ground - 5.6 * PXM, ridge = ground - 7.4 * PXM, mid = (eaves + ground) / 2;
      const { x: hx, w: hw } = HOUSE, k = hw / 88;
      g.save();
      g.shadowColor = 'rgba(255, 180, 110, 0.35)';
      g.shadowBlur = 12;
      poly(g, [[hx - 9, eaves + 4], [hx + hw / 2, ridge], [hx + hw + 9, eaves + 4]], '#1F1823');
      g.restore();
      rr(g, hx, eaves, hw, ground - eaves, 0, vgrad(g, eaves, ground, '#30283A', '#221B28'));
      poly(g, [[hx - 9, eaves + 4], [hx + hw / 2, ridge], [hx + hw + 9, eaves + 4]], '#1F1823');
      poly(g, [[hx + hw / 2, ridge], [hx + hw + 9, eaves + 4], [hx + hw + 4, eaves + 4], [hx + hw / 2, ridge + 4]], 'rgba(255,190,120,0.35)');
      rr(g, hx - 4, mid - 2.5, hw + 8, 5, 1, '#1A1420');
      const win = (x, y) => {
        const ww = 22 * k, wh = 15 * k;
        rr(g, x - 2, y - 2, ww + 4, wh + 4, 2, '#17121A');
        g.fillStyle = vgrad(g, y, y + wh, '#FFE6AE', '#F2A85A');
        g.fillRect(x, y, ww, wh);
        rr(g, x + ww / 2 - 0.8, y, 1.6, wh, 0, '#17121A');
        return [x + ww / 2, y + wh / 2];
      };
      const glows = [win(hx + 12 * k, eaves + 11 * k), win(hx + hw - 34 * k, eaves + 11 * k), win(hx + 12 * k, mid + 11 * k)];
      rr(g, hx + hw - 30 * k, ground - 30 * k, 17 * k, 30 * k, [2, 2, 0, 0], '#17121A');
      rr(g, hx + hw - 27 * k, ground - 27 * k, 11 * k, 25 * k, 1, '#3A2E3E');
      g.globalCompositeOperation = 'lighter';
      glows.forEach(([x, y]) => blit(g, warmBloom, x, y, 70, 70, 0.4));
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;

      /* A ruler beside the stack, a mark every metre */
      const rx = STACK.x + STACK.w + 9;
      g.strokeStyle = 'rgba(255,255,255,0.32)';
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(rx + 0.5, ground); g.lineTo(rx + 0.5, ground - 8 * PXM); g.stroke();
      for (let m = 0; m <= 8; m++) {
        const y = Math.round(ground - m * PXM) + 0.5;
        g.beginPath(); g.moveTo(rx - (m % 4 ? 2.5 : 5), y); g.lineTo(rx + (m % 4 ? 2.5 : 5), y); g.stroke();
      }

      /* The landfill */
      for (const p of pile) {
        const s = junkSprite(p.kind, p.grey);
        g.save();
        g.translate(p.x, ground - 3 - p.up);
        g.rotate(p.rot);
        g.scale(p.size, p.size);
        g.drawImage(s.c, -s.w / 2, -s.h / 2, s.w, s.h);
        g.restore();
      }
      g.fillStyle = vgrad(g, ground - 34, ground + 2, 'rgba(16,12,16,0)', 'rgba(16,12,16,0.6)');
      g.fillRect(PILE.x - PILE.w - 10, ground - 34, PILE.w * 2 + 20, 36);
    });

    const DROPS = 30;
    function drawCatch(t) {
      const ctx = begin(catcher);
      if (!ctx) return;
      const pr = catcher.pr, ground = groundOf(catcher.h), full = 8 * pxmOf(catcher.h), slab = STACK.w;
      /* Smoke drifting off the pile */
      for (let i = 0; i < 6; i++) {
        const ph = (t * 0.2 + i / 6) % 1;
        const size = 34 + ph * 60;
        blit(ctx, smokePuff, PILE.x - 46 + i * 18 + ph * 18, ground - PILE.h + 10 - ph * 72, size, size, 0.4 * Math.sin(Math.PI * ph));
      }
      /* The stack: a thousand phones, eight millimetres each */
      const grow = t >= END ? 1 : inOut((t - 1.75) / 2.15);
      const rows = grow * STACK.rows, sh = full / STACK.rows;
      ctx.globalAlpha = 1;
      for (let r = 0; r < Math.ceil(rows); r++) {
        const part = Math.min(1, rows - r), y = ground - (r + part) * sh;
        const x = STACK.x + (noise(r * 3.1) - 0.5) * 3;
        rr(ctx, x, y, slab, sh * part - 0.5, 1, ['#2A2D35', '#363A44', '#2F323B'][r % 3]);
        ctx.fillStyle = 'rgba(255,255,255,0.1)';
        ctx.fillRect(x + 1, y, slab - 2, 0.7);
        ctx.fillStyle = 'rgba(255,176,110,0.4)';      // the sunset on its edge
        ctx.fillRect(x + slab - 1.5, y, 1.5, sh * part - 0.5);
      }
      const leds = [];                                // the sensors' lights, alive in the stack
      for (let r = 0; r < Math.floor(rows); r++) {
        if (noise(r * 7.7) < 0.45) continue;
        leds.push([STACK.x + 4 + noise(r * 5.3) * (slab - 8), ground - (r + 0.5) * sh, 0.55 + 0.45 * Math.sin(t * 2.4 + r * 1.7)]);
      }
      lit(ctx, () => leds.forEach(([x, y, beat]) => blit(ctx, greenGlow, x, y, 15, 15, 0.65 * beat)));
      ctx.fillStyle = '#9CF7BE';
      leds.forEach(([x, y, beat]) => { ctx.globalAlpha = 0.6 + 0.4 * beat; ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6); });
      ctx.globalAlpha = 1;
      /* More phones, caught the same way, raining onto the stack */
      if (t < END) {
        for (let i = 0; i < DROPS; i++) {
          const t0 = 1.85 + i * 0.065, f = (t - t0) / 0.26;
          if (f < 0 || f >= 1) continue;
          const land = ground - full * inOut((t0 + 0.26 - 1.75) / 2.15) - 2;
          const x = STACK.x + slab / 2 + (noise(i * 2.3) - 0.5) * 10, y = lerp(-10, land, f * f);
          const tilt = (noise(i + 7) - 0.5) * 0.8 * (1 - f);
          ctx.setTransform(Math.cos(tilt) * pr, Math.sin(tilt) * pr, -Math.sin(tilt) * pr, Math.cos(tilt) * pr, x * pr, y * pr);
          rr(ctx, -slab / 2, -2, slab, 4, 1.2, '#3A3E49');
          ctx.fillStyle = '#7CF2A8';
          ctx.fillRect(-slab / 2 + 5 + noise(i * 5.1) * (slab - 10), -0.7, 1.6, 1.4);
          ctx.setTransform(pr, 0, 0, pr, 0, 0);
        }
      }
      /* The one we follow: falling, caught, flipped into a sensor, carried to the stack */
      if (t < 1.75) {
        let x = PILE.x, y = CATCH_Y, rot = 0, sx = 1, size = 1.15;
        if (t < 0.8) {
          const p = clamp((t - 0.2) / 0.6, 0, 1);
          y = lerp(-34, CATCH_Y, p * p);
          rot = (1 - p) * 1.6;
        } else if (t < 1.25) {
          y = CATCH_Y - 4 * Math.sin(clamp((t - 0.8) / 0.45, 0, 1) * Math.PI);
          if (t >= 0.85 && t < 1.2) sx = Math.max(0.02, Math.abs(Math.cos((Math.PI * (t - 0.85)) / 0.35)));
        } else {
          const f = inOut((t - 1.25) / 0.5);
          x = lerp(PILE.x, STACK.x + slab / 2, f);
          y = lerp(CATCH_Y, ground - 4, f) - 52 * Math.sin(Math.PI * f);
          rot = (f * Math.PI) / 2;
          sx = 1 - 0.86 * smooth((f - 0.55) / 0.45);   // and turns flat, a slab like the rest
          size = lerp(1.15, 0.95, f);
        }
        if (t >= 0.78) {
          const flash = Math.max(0, 1 - (t - 0.8) / 0.35);
          lit(ctx, () => blit(ctx, greenGlow, x, y, 90 + flash * 90, 90 + flash * 90, 0.55 + 0.45 * flash));
        }
        stamp(ctx, pr, t < 1.025 ? oldPhone : sensorPhone, PHONE_W, PHONE_H, x, y, rot, size, sx);
      }
      /* The catch: a ring and a burst of sparks */
      if (t < END) pulse(ctx, PILE.x, CATCH_Y, t - 0.78, 18, 60);
      const age = t - 0.8;
      if (age > 0 && age < 0.55) {
        for (let i = 0; i < 14; i++) {
          const angle = (i / 14) * Math.PI * 2 + 0.3, v = 90 + noise(i * 3.7) * 90;
          const x = PILE.x + Math.cos(angle) * v * age, y = CATCH_Y + Math.sin(angle) * v * age + 140 * age * age;
          lit(ctx, () => blit(ctx, greenGlow, x, y, 14, 14, 1 - age / 0.55));
          ctx.globalAlpha = 1 - age / 0.55;
          ctx.fillStyle = '#D8FFE6';
          ctx.fillRect(x - 0.9, y - 0.9, 1.8, 1.8);
        }
      }
      /* Eight metres, marked once it gets there */
      const top = t >= END ? 1 : clamp((t - 3.85) / 0.3, 0, 1);
      if (top > 0) {
        ctx.globalAlpha = top;
        ctx.strokeStyle = '#7CF2A8';
        ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.moveTo(STACK.x - 6, ground - full - 0.5); ctx.lineTo(STACK.x + slab + 15, ground - full - 0.5); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    /* ---- 3 · The meter races while the empty room runs, slows when reWatt switches it off, and the savings stack up ---- */
    const MT = { x: 22, y: 12, w: 212 };
    const COINS = { x: 258, per: 18, step: 2.7, w: 18 };
    const OFF = 1.6, FAST = 16, SLOW = 1.6;           // reWatt switches the room off at 1.6 s
    const coin = offscreen(18, 8, 4, (g) => {
      g.fillStyle = '#6E4C07';
      g.beginPath(); g.ellipse(9, 5.2, 8.6, 2.7, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = hgrad(g, 0, 18, [[0, '#9A6F0C'], [0.5, '#D9A532'], [1, '#8A600A']]);
      g.fillRect(0.4, 2.8, 17.2, 2.4);
      g.strokeStyle = 'rgba(255, 226, 140, 0.35)';
      g.lineWidth = 0.4;
      for (let x = 1.5; x < 17; x += 1.5) { g.beginPath(); g.moveTo(x, 2.9); g.lineTo(x, 5.1); g.stroke(); }
      g.fillStyle = hgrad(g, 0, 18, [[0, '#F4C64E'], [0.4, '#FFE9A0'], [1, '#D19A1E']]);
      g.beginPath(); g.ellipse(9, 2.8, 8.6, 2.7, 0, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(150, 100, 10, 0.5)';
      g.lineWidth = 0.5;
      g.beginPath(); g.ellipse(9, 2.8, 5.9, 1.7, 0, 0, Math.PI * 2); g.stroke();
    });
    const meterGeo = (h) => {
      const mh = h - 2 * MT.y, plate = { x: MT.x + 14, y: MT.y + 14, w: MT.w - 28, h: mh - 66 };
      const reg = { x: MT.x + (MT.w - 143.5) / 2, y: plate.y + 14, w: 21, h: 27, gap: 3.5 };
      const slot = { x: MT.x + 20, y: reg.y + reg.h + 28, w: MT.w - 40, h: 28 };
      return { mh, plate, reg, slot, disc: { x: slot.x + slot.w / 2, y: slot.y + 14, rx: slot.w / 2 - 9, ry: 5.5 }, led: { x: MT.x + 36, y: slot.y + slot.h + 24 } };
    };
    const badgeOf = (w, h) => ({ x: (COINS.x + w - 16) / 2, y: h * 0.33 });   // reWatt, on the wall above the savings
    const meter = surface(figs[2], (g, w, h) => {
      const m = meterGeo(h), badge = badgeOf(w, h);
      /* A wall at night, a light above the meter */
      g.fillStyle = vgrad(g, 0, h, '#272C38', '#151922');
      g.fillRect(0, 0, w, h);
      g.strokeStyle = 'rgba(255,255,255,0.028)';
      g.lineWidth = 1;
      for (let y = 8, row = 0; y < h; y += 15, row++) {
        g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(w, y + 0.5); g.stroke();
        for (let x = (row % 2) * 22; x < w; x += 44) { g.beginPath(); g.moveTo(x + 0.5, y - 15); g.lineTo(x + 0.5, y); g.stroke(); }
      }
      [[m.disc.x, 260], [badge.x, 200]].forEach(([x, r]) => {
        const pool = g.createRadialGradient(x, -10, 4, x, -10, r);
        pool.addColorStop(0, 'rgba(255,236,200,0.15)');
        pool.addColorStop(1, 'rgba(255,236,200,0)');
        g.fillStyle = pool;
        g.fillRect(0, 0, w, h);
      });
      /* Conduit in, cable out */
      rr(g, m.disc.x - 8, 0, 16, MT.y + 4, 0, hgrad(g, m.disc.x - 8, m.disc.x + 8, [[0, '#2A2E36'], [0.4, '#5A606C'], [1, '#2A2E36']]));
      rr(g, m.disc.x - 6, MT.y + m.mh - 4, 12, h, 0, hgrad(g, m.disc.x - 6, m.disc.x + 6, [[0, '#1C1F25'], [0.4, '#3F444E'], [1, '#1C1F25']]));
      /* The meter */
      g.save();
      g.shadowColor = 'rgba(0, 0, 0, 0.55)';
      g.shadowBlur = 20;
      g.shadowOffsetY = 9;
      rr(g, MT.x, MT.y, MT.w, m.mh, 18, vgrad(g, MT.y, MT.y + m.mh, '#525866', '#2B2F38'));
      g.restore();
      g.strokeStyle = 'rgba(255,255,255,0.14)';
      g.lineWidth = 1;
      g.beginPath(); g.roundRect(MT.x + 0.5, MT.y + 0.5, MT.w - 1, m.mh - 1, 18); g.stroke();
      rr(g, MT.x + 8, MT.y + 8, MT.w - 16, m.mh - 54, 12, 'rgba(10,12,16,0.35)');
      rr(g, m.plate.x, m.plate.y, m.plate.w, m.plate.h, 9, vgrad(g, m.plate.y, m.plate.y + m.plate.h, '#F1ECDD', '#D3CCB9'));
      rr(g, m.reg.x - 3.5, m.reg.y - 3.5, 6 * m.reg.w + 5 * m.reg.gap + 7, m.reg.h + 7, 5, '#2A2C31');
      g.font = `700 10px ${font}`;
      g.textAlign = 'right';
      g.fillStyle = '#6B6453';
      g.fillText('kWh', m.reg.x + 6 * m.reg.w + 5 * m.reg.gap, m.reg.y + m.reg.h + 16);
      g.textAlign = 'left';
      g.fillText('1000 imp/kWh', m.led.x + 10, m.led.y + 3.5);
      g.font = `600 8px ${font}`;
      g.textAlign = 'center';
      g.fillStyle = '#8A8270';
      g.fillText('SINGLE PHASE · 230 V · 50 Hz', MT.x + MT.w / 2, m.plate.y + m.plate.h - 8);
      rr(g, m.slot.x, m.slot.y, m.slot.w, m.slot.h, 14, '#131418');
      g.fillStyle = vgrad(g, m.slot.y, m.slot.y + 9, 'rgba(0,0,0,0.5)', 'rgba(0,0,0,0)');
      g.beginPath(); g.roundRect(m.slot.x, m.slot.y, m.slot.w, m.slot.h, 14); g.fill();
      g.fillStyle = '#2A2C31';
      g.beginPath(); g.arc(m.led.x, m.led.y, 5, 0, Math.PI * 2); g.fill();
      /* Terminal cover and its screws */
      const ty = MT.y + m.mh - 44;
      rr(g, MT.x + 12, ty, MT.w - 24, 32, 7, vgrad(g, ty, ty + 32, '#343842', '#22252C'));
      [MT.x + 30, MT.x + MT.w - 30].forEach((x) => {
        g.fillStyle = '#596070';
        g.beginPath(); g.arc(x, ty + 16, 3.8, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#2A2E36';
        g.fillRect(x - 2.8, ty + 15.4, 5.6, 1.2);
      });
      poly(g, [[MT.x + 8, MT.y + 8], [MT.x + 88, MT.y + 8], [MT.x + 36, MT.y + m.mh - 47], [MT.x + 8, MT.y + m.mh - 47]], 'rgba(255,255,255,0.05)');   // the glass
      /* reWatt's phone on its wall plate */
      g.save();
      g.shadowColor = 'rgba(0, 0, 0, 0.5)';
      g.shadowBlur = 14;
      g.shadowOffsetY = 6;
      rr(g, badge.x - 30, badge.y - 46, 60, 92, 12, vgrad(g, badge.y - 46, badge.y + 46, '#3A3F4B', '#262A33'));
      g.restore();
      g.strokeStyle = 'rgba(255,255,255,0.1)';
      g.beginPath(); g.roundRect(badge.x - 29.5, badge.y - 45.5, 59, 91, 12); g.stroke();
      /* A ledge for the savings */
      g.fillStyle = vgrad(g, h - 16, h, 'rgba(255,255,255,0.08)', 'rgba(255,255,255,0)');
      g.fillRect(COINS.x - 10, h - 16, w - COINS.x - 2, 16);
    });

    const phase = (t) => {                          // the angle the disc has turned: its speed, integrated
      if (t <= OFF) return FAST * t;
      const d = Math.min(t - OFF, 1.2);
      return FAST * OFF + SLOW * (t - OFF) + (FAST - SLOW) * (d - (d * d) / 2.4);
    };
    const speedAt = (t) => (t <= OFF ? FAST : SLOW + (FAST - SLOW) * Math.max(0, 1 - (t - OFF) / 1.2));
    const stackStart = (i) => (i ? 3 + (i - 1) * 0.1 : 1.8);
    const coinsIn = (t, i) => {
      if (t >= END) return COINS.per;
      if (i === 0) return clamp(Math.floor((t - 1.8) / 0.06) + 1, 0, COINS.per);
      return Math.round(COINS.per * ease((t - stackStart(i)) / 0.35));
    };
    function drawMeter(t) {
      const ctx = begin(meter);
      if (!ctx) return;
      const m = meterGeo(meter.h), badge = badgeOf(meter.w, meter.h), pr = meter.pr, live = t < END;
      const a = live ? phase(t) : phase(4.6);
      const speed = live ? speedAt(t) : SLOW;
      /* The register: five drums and a red tenths drum, rolling */
      const v = 42170 + (a / (Math.PI * 2)) * 4;
      ctx.font = `700 18px ${font}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let j = 0; j < 6; j++) {
        const x = m.reg.x + j * (m.reg.w + m.reg.gap), p = 5 - j;   // p: the drum's place, tenths = 0
        rr(ctx, x, m.reg.y, m.reg.w, m.reg.h, 2, p ? '#101114' : '#8E1B14');
        const digit = Math.floor(v / 10 ** p) % 10;
        const below = Math.floor(v) % 10 ** p;
        const roll = !p || below === 10 ** p - 1 ? v % 1 : 0;   // a drum turns while every drum below it shows 9
        ctx.save();
        ctx.beginPath(); ctx.rect(x, m.reg.y, m.reg.w, m.reg.h); ctx.clip();
        ctx.fillStyle = '#F4F1E8';
        const cy = m.reg.y + m.reg.h / 2 + 1 - roll * m.reg.h;
        ctx.fillText(String(digit), x + m.reg.w / 2, cy);
        ctx.fillText(String((digit + 1) % 10), x + m.reg.w / 2, cy + m.reg.h);
        ctx.fillStyle = vgrad(ctx, m.reg.y, m.reg.y + m.reg.h, 'rgba(0,0,0,0.55)', 'rgba(0,0,0,0)');
        ctx.fillRect(x, m.reg.y, m.reg.w, 7);
        ctx.fillStyle = vgrad(ctx, m.reg.y + m.reg.h - 7, m.reg.y + m.reg.h, 'rgba(0,0,0,0)', 'rgba(0,0,0,0.55)');
        ctx.fillRect(x, m.reg.y + m.reg.h - 7, m.reg.w, 7);
        ctx.restore();
      }
      ctx.textBaseline = 'alphabetic';
      /* The disc, edge on: a black mark sweeping past, blurred when it races */
      const d = m.disc;
      ctx.fillStyle = '#4A4F57';
      ctx.beginPath(); ctx.ellipse(d.x, d.y + 1.8, d.rx, d.ry, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = hgrad(ctx, d.x - d.rx, d.x + d.rx, [[0, '#7E848C'], [0.42, '#EEF1F4'], [0.7, '#A3A9B1'], [1, '#6A7078']]);
      ctx.beginPath(); ctx.ellipse(d.x, d.y, d.rx, d.ry, 0, 0, Math.PI * 2); ctx.fill();
      ctx.save();
      ctx.beginPath(); ctx.ellipse(d.x, d.y + 0.9, d.rx, d.ry + 0.9, 0, 0, Math.PI * 2); ctx.clip();
      const trail = speed > 4 ? 5 : 1;
      for (let k = trail - 1; k >= 0; k--) {
        const ang = a - k * speed * 0.011;
        if (Math.sin(ang) <= 0) continue;               // the mark is round the back
        ctx.globalAlpha = k ? 0.35 * (1 - k / trail) : 1;
        ctx.fillStyle = '#16171B';
        ctx.fillRect(d.x + d.rx * Math.cos(ang) - 3, d.y - d.ry - 1, 6, d.ry * 2 + 3);
      }
      ctx.restore();
      ctx.globalAlpha = 1;
      /* The pulse light: one flash per sixth of a turn, a flicker when it races */
      const flash = (a / (Math.PI / 3)) % 1 < 0.32, racing = live && t < OFF;
      ctx.fillStyle = flash ? '#FF5A48' : '#4A1C17';
      ctx.beginPath(); ctx.arc(m.led.x, m.led.y, 3.2, 0, Math.PI * 2); ctx.fill();
      if (flash) lit(ctx, () => blit(ctx, redBloom, m.led.x, m.led.y, 36, 36, racing ? 0.95 : 0.6));
      if (racing) lit(ctx, () => blit(ctx, redBloom, d.x, d.y, 240, 70, 0.12 + 0.06 * noise(Math.floor(t * 18))));
      /* reWatt switches the room off: its phone pulses, the meter flashes green */
      const off = t - OFF;
      lit(ctx, () => blit(ctx, greenGlow, badge.x, badge.y, 130, 130, !live ? 0.5 : off < 0 ? 0.18 : off < 0.6 ? 1 - (off / 0.6) * 0.5 : 0.42 + 0.08 * Math.sin(t * 2.2)));
      if (live && off >= 0 && off < 0.9) lit(ctx, () => blit(ctx, greenGlow, MT.x + MT.w / 2, MT.y + m.mh / 2, 200 + off * 260, 200 + off * 260, 0.75 * (1 - off / 0.9)));
      if (live) pulse(ctx, badge.x, badge.y, off, 34, 110);
      stamp(ctx, pr, sensorPhone, PHONE_W, PHONE_H, badge.x, badge.y, 0, 1.55);
      /* Savings: a coin for every ringgit, a stack for every month */
      const base = meter.h - 15, gap = (meter.w - 16 - COINS.x - 12 * COINS.w) / 11;
      for (let i = 0; i < 12; i++) {
        const n = coinsIn(t, i), x = COINS.x + i * (COINS.w + gap);
        if (n) {
          ctx.globalAlpha = 0.35;
          ctx.fillStyle = '#000000';
          ctx.beginPath(); ctx.ellipse(x + COINS.w / 2, base + 1.8, COINS.w / 2 + 1, 3, 0, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 1;
        }
        for (let c = 0; c < n; c++) ctx.drawImage(coin, x + (noise(i * 31 + c) - 0.5) * 1, base - 7 - c * COINS.step, COINS.w, 8);
        if (i === 0 && live && n < COINS.per) {         // the next ringgit, dropping in
          for (let c = n; c < COINS.per; c++) {
            const f = (t - (1.8 + c * 0.06 - 0.16)) / 0.16;
            if (f < 0 || f >= 1) continue;
            const land = base - 7 - c * COINS.step;
            ctx.drawImage(coin, x, lerp(land - 22, land, f * f), COINS.w, 8);
          }
        }
        const done = live ? t - (i ? stackStart(i) + 0.35 : 1.8 + COINS.per * 0.06) : -1;
        if (done >= 0 && done < 0.4) lit(ctx, () => blit(ctx, goldGlow, x + COINS.w / 2, base - 7 - COINS.per * COINS.step, 46, 46, 0.8 * (1 - done / 0.4)));
      }
      ctx.globalAlpha = 1;
    }

    const draws = [drawRoom, drawCatch, drawMeter];
    let raf = 0;
    const rest = () => draws.forEach((draw) => draw(END));
    function settle() {
      cancelAnimationFrame(raf);
      raf = 0;
      rest();
    }
    rest();
    document.fonts.ready.then(() => { [room, catcher, meter].forEach((s) => { s.pr = 0; }); if (!raf) rest(); });
    window.addEventListener('resize', () => { if (!raf) rest(); });
    addScene('.s11', {
      play() {
        cancelAnimationFrame(raf);
        draws.forEach((draw) => draw(0));          // the opening frames, while the cards rise in
        const t0 = performance.now() + 700;
        const step = (now) => {
          const t = Math.max(0, (now - t0) / 1000);
          draws.forEach((draw) => draw(t));        // once through; after that only the idle life goes on
          raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
      },
      settle,
    });
  })();

  /* A9: the 28 townships, one dot each */
  (() => {
    const sites = document.getElementById('s10Sites');
    if (!sites) return;
    for (let i = 0; i < 28; i++) {
      const dot = document.createElement('i');
      dot.style.setProperty('--n', i);
      sites.appendChild(dot);
    }
  })();

  /* Problem → hero: one phone leaves the pile and lands as the hero, with the module on it */
  function carryPhone() {
    if (reduceMotion.matches) return;
    const from = hero.previousElementSibling && hero.previousElementSibling.querySelector('.s3-photos');
    const to = hero.querySelector('.shot-phone img');
    if (!from || !to) return;
    const d = deck.getBoundingClientRect();
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
    if (!b.width) return;
    const toUnits = (v, o) => (v - o) / scale;
    const ex = toUnits(b.left, d.left) - (1 - page.x) * W, ey = toUnits(b.top, d.top);
    const ew = b.width / scale, eh = b.height / scale;
    const sx = toUnits(a.left + a.width / 2, d.left) - ew * 0.12;
    const sy = toUnits(a.top + a.height / 2, d.top) - eh * 0.12;
    hero.classList.add('is-carry');
    const fly = document.createElement('div');
    fly.className = 'carry-phone';
    fly.style.width = `${ew}px`;
    fly.style.height = `${eh}px`;
    fly.innerHTML = `<svg viewBox="0 0 772 349" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <defs><linearGradient id="carry-back" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4A4C55"/><stop offset="1" stop-color="#26272D"/></linearGradient></defs>
      <rect x="8" y="8" width="756" height="333" rx="46" fill="#1A1B20"/>
      <rect x="16" y="16" width="740" height="317" rx="40" fill="url(#carry-back)"/>
      <rect x="70" y="62" width="176" height="94" rx="24" fill="#17181C"/>
      <circle cx="116" cy="109" r="30" fill="#0C0D10" stroke="#55575F" stroke-width="4"/>
      <circle cx="194" cy="109" r="30" fill="#0C0D10" stroke="#55575F" stroke-width="4"/>
      <path d="M330 40 402 150 368 214 452 318M402 150 540 112 610 42M368 214 262 262M540 112 610 196" fill="none" stroke="#A3A7B0" stroke-width="4" stroke-linejoin="round"/>
      <path d="M40 60 90 40M660 300 730 250" stroke="rgba(255,255,255,0.14)" stroke-width="10" stroke-linecap="round"/>
    </svg><img alt="" src="${to.getAttribute('src')}">`;
    deck.appendChild(fly);
    const img = fly.querySelector('img');
    const ease = 'cubic-bezier(0.77, 0, 0.175, 1)';
    img.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], { duration: 1100, easing: 'linear', fill: 'both' });
    fly.querySelector('svg').animate([{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { opacity: 0 }], { duration: 1100, easing: 'linear', fill: 'both' });
    fly.animate(
      [{ transform: `translate(${sx}px, ${sy}px) scale(0.24) rotate(-14deg)`, opacity: 0 },
       { transform: `translate(${sx}px, ${sy - 60}px) scale(0.26) rotate(-10deg)`, opacity: 1, offset: 0.14 },
       { transform: `translate(${(sx + ex) / 2}px, ${Math.min(sy, ey) - 80}px) scale(0.6) rotate(4deg)`, opacity: 1, offset: 0.6 },
       { transform: `translate(${ex}px, ${ey}px) scale(1) rotate(0deg)`, opacity: 1 }],
      { duration: 1100, easing: ease, fill: 'both' }
    ).onfinish = () => {
      fly.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'both' }).onfinish = () => fly.remove();
      const ring = document.createElement('div');          // a second life: green light on landing
      ring.className = 'carry-ring';
      ring.style.left = `${ex + ew / 2}px`;
      ring.style.top = `${ey + eh / 2}px`;
      deck.appendChild(ring);
      ring.animate([{ transform: 'translate(-50%, -50%) scale(0.35)', opacity: 0.9 }, { transform: 'translate(-50%, -50%) scale(1.5)', opacity: 0 }],
        { duration: 720, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }).onfinish = () => ring.remove();
    };
  }

  /* ---------- 4. Count-up: the markup holds the final value; it rolls up on arrival ----------
     data-count="64000" counts to that value; the element's own text (e.g. "64,000") is what
     it settles on, so thousands separators and units in the markup are kept. */
  function countUp(slide) {
    slide.querySelectorAll('[data-count]').forEach((el) => {
      if (el._final === undefined) el._final = el.textContent;
      const final = el._final;
      const target = parseFloat(el.dataset.count);
      const decimals = (el.dataset.count.split('.')[1] || '').length;
      const sep = /\d,\d/.test(final);
      const fmt = (v) => sep
        ? v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
        : v.toFixed(decimals);
      cancelAnimationFrame(el._raf || 0);
      if (reduceMotion.matches || !isFinite(target)) { el.textContent = final; return; }
      const start = performance.now() + (parseFloat(el.dataset.countDelay) || 180), dur = 1200;
      const ease = (t) => 1 - Math.pow(1 - t, 3);
      const tick = (now) => {
        const t = clamp((now - start) / dur, 0, 1);
        el.textContent = fmt(target * ease(t));
        if (t < 1) el._raf = requestAnimationFrame(tick); else el.textContent = final;
      };
      el.textContent = fmt(0);
      el._raf = requestAnimationFrame(tick);
    });
  }

  /* ---------- 4b. Bars and meters: load from 0 to their value on a critically damped spring ----------
     Any .meter-bar or [data-load] element gets --p (0 → 1) once its track has settled in
     (data-delay, ms after the entrance starts); CSS turns --p into width or clip.
     A .meter-pct inside counts with it, and .is-loading is on while it moves. */
  const METER_DELAY = 1150;   // ms after the slide starts its entrance
  function loadMeters(slide) {
    slide.querySelectorAll('.meter-bar, [data-load]').forEach((bar) => {
      const label = bar.querySelector('.meter-pct');
      const delay = parseFloat(bar.dataset.delay) || METER_DELAY;
      const to = parseFloat(bar.dataset.fill) || 0;
      const show = (p) => {
        bar.style.setProperty('--p', p.toFixed(4));
        if (label) label.textContent = `${Math.round(to * p)}%`;
      };
      cancelAnimationFrame(bar._raf || 0);
      clearTimeout(bar._wait || 0);
      bar.classList.remove('is-loading');
      if (reduceMotion.matches) { show(1); return; }
      show(0);
      bar._wait = setTimeout(() => {
        const s = spring(0, { damping: 1, response: 1.1 });
        s.target = 1;
        let t0 = performance.now();
        bar.classList.add('is-loading');
        const tick = (now) => {
          stepSpring(s, clamp((now - t0) / 1000, 0, 0.064));
          t0 = now;
          if (resting(s) || s.x > 0.9995) {
            show(1);
            bar.classList.remove('is-loading');
            return;
          }
          show(clamp(s.x, 0, 1));
          bar._raf = requestAnimationFrame(tick);
        };
        bar._raf = requestAnimationFrame(tick);
      }, delay);
    });
  }

  /* Print / PDF: every counter and bar shows its final value, even if it was mid-flight */
  function settleForPrint() {
    cancelOpeners();
    scenes.forEach((scene) => scene.stop(true));
    allVideos.forEach((v) => { v.pause(); });
    document.querySelectorAll('[data-count]').forEach((el) => {
      cancelAnimationFrame(el._raf || 0);
      if (el._final !== undefined) el.textContent = el._final;
    });
    document.querySelectorAll('.meter-bar, [data-load]').forEach((bar) => {
      cancelAnimationFrame(bar._raf || 0);
      clearTimeout(bar._wait || 0);
      bar.classList.remove('is-loading');
      bar.style.setProperty('--p', '1');
      const label = bar.querySelector('.meter-pct');
      if (label) label.textContent = `${Math.round(parseFloat(bar.dataset.fill) || 0)}%`;
    });
  }
  const removePrintScenes = () => track.querySelectorAll('.print-scene').forEach((page) => page.remove());
  window.addEventListener('beforeprint', settleForPrint);
  window.addEventListener('afterprint', () => {
    removePrintScenes();
    syncSlideVideos(slides[index]);
  });
  const printQuery = window.matchMedia('print');
  printQuery.addEventListener('change', (e) => {
    if (e.matches) settleForPrint();
    else {
      removePrintScenes();
      syncSlideVideos(slides[index]);
    }
  });

  /* ---------- 2. Paging ---------- */
  const SPRING_PAGE = { damping: 1, response: 0.42 };    // keys, pager: no overshoot
  const SPRING_FLICK = { damping: 0.86, response: 0.38 }; // released with momentum: a touch of bounce
  const FLICK_SPEED = 350;                                // px/s
  const SLOP = 10;                                        // px before a drag commits to a direction

  const fromHash = () => { const m = /^#(\d+)$/.exec(location.hash); return m ? clamp(+m[1] - 1, 0, n - 1) : null; };
  let index = fromHash() ?? 0;
  const page = spring(index, SPRING_PAGE);                // position in slide units
  let raf = 0, last = 0;

  function soften(p) {
    if (p < 0) return -rubberband(-p * W, W) / W;
    if (p > n - 1) return n - 1 + rubberband((p - (n - 1)) * W, W) / W;
    return p;
  }
  function render() {
    track.style.transform = `translate3d(${(-page.x * W).toFixed(2)}px, 0, 0)`;
  }
  function frame(t) {
    const dt = clamp((t - last) / 1000, 0, 0.064);
    last = t;
    stepSpring(page, dt);
    if (resting(page)) {
      page.x = page.target; page.v = 0;
      render(); raf = 0;
      resetHidden();
      return;
    }
    render();
    raf = requestAnimationFrame(frame);
  }
  function run() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }

  function goTo(i, { velocity, spring: cfg = SPRING_PAGE } = {}) {
    const target = clamp(i, 0, n - 1);
    const changed = target !== index;
    if (hero && slides[target] === hero && slides[index] === hero.previousElementSibling) carryPhone();   // only while the hero slide is in the deck
    index = target;
    updateUI(changed);
    syncSlideVideos(slides[index]);
    if (reduceMotion.matches) {                           // no sliding: a short cross-fade instead
      stop(); page.x = page.target = index; page.v = 0; render(); resetHidden();
      if (changed) slides[index].animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
      return;
    }
    page.target = index;
    page.damping = cfg.damping; page.response = cfg.response;
    if (velocity !== undefined) page.v = velocity;        // velocity handoff from the gesture
    run();
  }
  const next = () => {
    if (liveQueue) { skipOpener(); return; }   // first press skips the opener
    goTo(index + 1);
  };
  const prev = () => goTo(index - 1);

  /* Wayfinding: dots, buttons, announcement, deep link */
  const labels = slides.map((s, i) => s.dataset.label || `Slide ${i + 1}`);
  const dots = slides.map((_, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pager-dot';
    b.setAttribute('aria-label', `Go to slide ${i + 1}: ${labels[i]}`);
    b.addEventListener('click', () => goTo(i));
    dotsEl.appendChild(b);
    return b;
  });
  let announce = false;
  function updateUI(changed) {
    prevBtn.disabled = index === 0;
    nextBtn.disabled = index === n - 1;
    dots.forEach((d, i) => d.setAttribute('aria-current', i === index ? 'true' : 'false'));
    slides.forEach((s, i) => { s.toggleAttribute('inert', i !== index); s.setAttribute('aria-hidden', String(i !== index)); });
    if (announce && changed) announcer.textContent = `Slide ${index + 1} of ${n}: ${labels[index]}`;
    announce = true;
    if (location.hash !== `#${index + 1}`) history.replaceState(null, '', `#${index + 1}`);
    if (changed && liveQueue && slides[index] !== liveQueue.list[0].slide) cancelOpeners();
    if (changed) { play(slides[index]); if (slides[index] !== hero) aim(0, 0); }
  }

  prevBtn.addEventListener('click', prev);
  nextBtn.addEventListener('click', next);
  window.addEventListener('hashchange', () => { const i = fromHash(); if (i !== null && i !== index) goTo(i); });

  /* Keyboard and presenter clickers */
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || drag) return;
    const onControl = e.target.closest && e.target.closest('button, a, input, select, textarea');
    switch (e.key) {
      case 'ArrowRight': case 'ArrowDown': case 'PageDown': next(); break;
      case 'ArrowLeft': case 'ArrowUp': case 'PageUp': prev(); break;
      case ' ': if (onControl) return; e.shiftKey ? prev() : next(); break;
      case 'Home': goTo(0); break;
      case 'End': goTo(n - 1); break;
      case 'Escape': if (!liveQueue) return; skipOpener(); break;
      case 'r': case 'R': play(slides[index], { restart: true }); break;
      case 'f': case 'F':
        if (document.fullscreenElement) document.exitFullscreen();
        else if (root.requestFullscreen) root.requestFullscreen().catch(() => {});
        break;
      default: return;
    }
    e.preventDefault();
  });

  /* Drag / swipe: 1:1 tracking, grab mid-flight, momentum on release */
  let drag = null;
  deck.addEventListener('dragstart', (e) => e.preventDefault());
  deck.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag || e.target.closest('button, a')) return;
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, active: false, from: index, samples: [] };
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.active) {
      if (Math.abs(dy) > SLOP && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }   // vertical: not ours
      if (Math.abs(dx) < SLOP) return;
      drag.active = true;
      stop();                                    // interrupt: start from the presentation value
      drag.p0 = page.x; drag.x0 = e.clientX;
      drag.from = clamp(Math.round(page.x), 0, n - 1);
      deck.setPointerCapture(e.pointerId);
      deck.classList.add('is-dragging');
    }
    const p = drag.p0 - (e.clientX - drag.x0) / (W * scale);
    page.x = page.target = soften(p);
    page.v = 0;
    render();
    drag.samples.push({ x: e.clientX, t: e.timeStamp });
    while (drag.samples.length > 2 && e.timeStamp - drag.samples[0].t > 100) drag.samples.shift();
  });
  function endDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (!d.active) return;
    deck.classList.remove('is-dragging');
    const s = d.samples, a = s[0], b = s[s.length - 1];
    const vPx = s.length > 1 && b.t > a.t ? (b.x - a.x) / ((b.t - a.t) / 1000) : 0;   // px/s on screen
    const unit = W * scale;
    const flick = Math.abs(vPx) > FLICK_SPEED;
    // A flick commits in the direction it was moving (velocity sign, not position);
    // a slow drag lands on the slide nearest to where its momentum projects.
    const target = flick
      ? d.from + (vPx < 0 ? 1 : -1)
      : clamp(Math.round(page.x - project(vPx) / unit), d.from - 1, d.from + 1);
    goTo(target, { velocity: -vPx / unit, spring: flick ? SPRING_FLICK : SPRING_PAGE });
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  /* Trackpad swipe / mouse wheel: one step per gesture */
  let wheelLock = false, wheelTimer = 0;
  deck.addEventListener('wheel', (e) => {
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (e.ctrlKey || Math.abs(delta) < 12) return;
    e.preventDefault();
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { wheelLock = false; }, 240);
    if (wheelLock) return;
    wheelLock = true;
    goTo(index + (delta > 0 ? 1 : -1));
  }, { passive: false });

  replayBtn.addEventListener('click', () => play(slides[index], { restart: true }));

  /* ---------- 5. Spring parallax (hero) ---------- */
  const floats = [...document.querySelectorAll('.float')].map((el) => ({
    el,
    depth: parseFloat(el.dataset.depth || '1'),
    sx: spring(0, { damping: 1, response: 0.55 }),
    sy: spring(0, { damping: 1, response: 0.55 }),
  }));

  const RANGE = 14; // px of travel at depth 1, in slide space
  let praf = 0, plast = 0;

  function ptick(t) {
    const dt = Math.min((t - plast) / 1000 || 0.016, 0.032);
    plast = t;
    let moving = false;
    for (const f of floats) {
      stepSpring(f.sx, dt);
      stepSpring(f.sy, dt);
      f.el.style.transform = `translate3d(${f.sx.x.toFixed(2)}px, ${f.sy.x.toFixed(2)}px, 0)`;
      if (Math.abs(f.sx.v) + Math.abs(f.sy.v) > 0.01 ||
          Math.abs(f.sx.x - f.sx.target) + Math.abs(f.sy.x - f.sy.target) > 0.01) moving = true;
    }
    praf = moving ? requestAnimationFrame(ptick) : 0;
  }
  function aim(nx, ny) {           // nx, ny in [-1, 1]
    for (const f of floats) {
      f.sx.target = -nx * RANGE * f.depth;
      f.sy.target = -ny * RANGE * f.depth * 0.6;
    }
    if (!praf) { plast = performance.now(); praf = requestAnimationFrame(ptick); }
  }

  window.addEventListener('pointermove', (e) => {
    if (reduceMotion.matches || e.pointerType === 'touch' || drag || slides[index] !== hero) return;
    const r = stage.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    aim(clamp((e.clientX - cx) / (window.innerWidth / 2), -1, 1), clamp((e.clientY - cy) / (window.innerHeight / 2), -1, 1));
  }, { passive: true });
  document.addEventListener('pointerleave', () => aim(0, 0));

  /* ---------- Start ---------- */
  render();
  updateUI(false);
  syncSlideVideos(slides[index]);
  play(slides[index]);

  window.deck = { goTo, next, prev, townshipOpener, scenes, get index() { return index; }, count: n };   // for automation / debugging
})();
