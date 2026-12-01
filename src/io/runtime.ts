/**
 * Standalone runtime for the "Vector HTML5" export.
 *
 * The exported project ships this script verbatim as `runtime.js`. It is plain
 * ES5-flavoured JavaScript with no dependency on React, Vite or the editor:
 * it draws the per-frame *vector display lists* produced by `flattenFrame`
 * (paths, gradients, text, images, clips), plays embedded audio clips and
 * dispatches frame/button actions.
 *
 * It is intentionally NOT a timeline-editable CreateJS project: the editor's
 * document model is not shipped. What is produced is a resolution-independent,
 * script-capable vector animation player for the exported frame range.
 */
export const RUNTIME_JS = String.raw`(function () {
  "use strict";
  var D = window.ANISTUDIO_DATA;
  if (!D) return;
  var canvas = document.getElementById("stage");
  var ctx = canvas.getContext("2d");
  var W = D.w, H = D.h;
  var frame = 0, playing = true, last = performance.now(), acc = 0;
  var vars = {};
  var images = {};
  var imageQueue = 0;
  var audioCtx = null, audioNodes = [];

  function setSize() {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var box = canvas.parentNode.getBoundingClientRect();
    var scale = Math.min(box.width / W, box.height / H) || 1;
    canvas.style.width = Math.round(W * scale) + "px";
    canvas.style.height = Math.round(H * scale) + "px";
    canvas.width = Math.round(W * scale * dpr);
    canvas.height = Math.round(H * scale * dpr);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale((W * scale * dpr) / W, (H * scale * dpr) / H);
    draw();
  }

  function loadImages() {
    for (var key in D.assets.images) {
      if (images[key]) continue;
      var im = new Image();
      imageQueue++;
      im.onload = im.onerror = function () { imageQueue--; draw(); };
      im.src = D.assets.images[key];
      images[key] = im;
    }
  }

  var pathCache = {};
  function path(d) {
    if (!pathCache[d]) pathCache[d] = new Path2D(d);
    return pathCache[d];
  }

  function gradient(p) {
    var g;
    if (p.type === "linear") {
      var a = (p.angle * Math.PI) / 180;
      g = ctx.createLinearGradient(p.x - Math.cos(a) * p.r, p.y - Math.sin(a) * p.r,
        p.x + Math.cos(a) * p.r, p.y + Math.sin(a) * p.r);
    } else {
      g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r || 1);
    }
    for (var i = 0; i < p.stops.length; i++) g.addColorStop(Math.max(0, Math.min(1, p.stops[i].o)), p.stops[i].c);
    return g;
  }

  function paint(p) {
    if (!p) return null;
    return p.g ? gradient(p.g) : p.c;
  }

  function applyCommon(pr) {
    ctx.transform(pr.m[0], pr.m[1], pr.m[2], pr.m[3], pr.m[4], pr.m[5]);
    if (pr.a != null && pr.a !== 1) ctx.globalAlpha *= pr.a;
    if (pr.b) ctx.globalCompositeOperation = pr.b;
    if (pr.f && pr.f !== "none" && "filter" in ctx) ctx.filter = pr.f;
  }

  function drawPrims(list) {
    for (var i = 0; i < list.length; i++) drawPrim(list[i]);
  }

  function drawPrim(pr) {
    if (pr.k === "group") {
      ctx.save();
      if (pr.clip && pr.clip.length) {
        ctx.beginPath();
        for (var c = 0; c < pr.clip.length; c++) {
          var cp = pr.clip[c];
          ctx.save();
          ctx.transform(cp.m[0], cp.m[1], cp.m[2], cp.m[3], cp.m[4], cp.m[5]);
          if (typeof Path2D !== "undefined") ctx.clip(new Path2D(cp.d), cp.ev ? "evenodd" : "nonzero");
          ctx.restore();
        }
      }
      drawPrims(pr.items || []);
      ctx.restore();
      return;
    }
    ctx.save();
    applyCommon(pr);
    if (pr.k === "path") {
      var p2 = path(pr.d);
      if (pr.fill) {
        var f = paint(pr.fill);
        if (f) { ctx.fillStyle = f; ctx.fill(p2, pr.ev ? "evenodd" : "nonzero"); }
      }
      if (pr.stroke && pr.sw > 0) {
        var s = paint(pr.stroke);
        if (s) {
          ctx.strokeStyle = s;
          ctx.lineWidth = pr.sw;
          ctx.lineJoin = (pr.ss && pr.ss.join) || "round";
          ctx.lineCap = (pr.ss && pr.ss.cap) || "round";
          if (pr.ss && pr.ss.miter) ctx.miterLimit = pr.ss.miter;
          if (pr.ss && pr.ss.dash && pr.ss.dash.length) ctx.setLineDash(pr.ss.dash);
          ctx.stroke(p2);
        }
      }
    } else if (pr.k === "text") {
      var t = pr.t;
      ctx.font = t.font;
      ctx.fillStyle = t.color;
      ctx.textBaseline = "top";
      ctx.textAlign = t.align;
      if ("letterSpacing" in ctx) ctx.letterSpacing = (t.ls || 0) + "px";
      for (var i = 0; i < t.lines.length; i++) {
        var ly = t.ys && t.ys.length > i ? t.ys[i] : t.y + i * t.size * t.lh;
        var tx = t.xs && t.xs.length > i ? t.xs[i] : t.x;
        ctx.fillText(t.lines[i], tx, ly);
        if (t.ul || t.st) {
          var wLine = ctx.measureText(t.lines[i]).width;
          var lx = t.align === "left" ? tx : t.align === "center" ? tx - wLine / 2 : tx - wLine;
          ctx.fillRect(lx, ly + (t.st ? t.size * 0.45 : t.size * 0.95), wLine, Math.max(1, t.size * 0.06));
        }
      }
      if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
    } else if (pr.k === "img") {
      var im = images[pr.src];
      if (im && im.complete && im.naturalWidth) ctx.drawImage(im, -pr.w / 2, -pr.h / 2, pr.w, pr.h);
    }
    ctx.restore();
  }

  function stopAudio() {
    for (var i = 0; i < audioNodes.length; i++) {
      try { audioNodes[i].stop(); } catch (e) { /* ended */ }
    }
    audioNodes = [];
  }

  function startAudio(fromFrame) {
    if (!D.audio || !D.audio.length) return;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === "suspended") audioCtx.resume();
    var nowSec = fromFrame / D.fps;
    var t0 = audioCtx.currentTime + 0.03;
    for (var i = 0; i < D.audio.length; i++) {
      var c = D.audio[i];
      if (c.muted) continue;
      var start = c.start / D.fps;
      var offset = (c.inPoint || 0) + Math.max(0, nowSec - start);
      var dur = (c.outPoint || 0) - (c.inPoint || 0);
      if (start < nowSec && !c.loop && offset >= (c.outPoint || 0)) continue;
      var src = audioCtx.createBufferSource();
      (function (clip) {
        fetch(clip.src).then(function (r) { return r.arrayBuffer(); }).then(function (buf) {
          return audioCtx.decodeAudioData(buf);
        }).then(function (decoded) {
          src.buffer = decoded;
          var g = audioCtx.createGain();
          var vol = Math.max(0, Math.min(2, clip.volume == null ? 1 : clip.volume));
          g.gain.value = vol;
          src.loop = !!clip.loop;
          var when = t0 + Math.max(0, start - nowSec);
          var off = clip.inPoint || 0;
          if (clip.fadeIn > 0) {
            g.gain.setValueAtTime(0.0001, when);
            g.gain.exponentialRampToValueAtTime(Math.max(vol, 0.0001), when + clip.fadeIn);
          }
          if (clip.fadeOut > 0 && dur > 0) {
            var end = when + dur;
            g.gain.setValueAtTime(vol, end - clip.fadeOut);
            g.gain.exponentialRampToValueAtTime(0.0001, end);
          }
          src.connect(g);
          if (clip.pan) {
            if (audioCtx.createStereoPanner) {
              var pan = audioCtx.createStereoPanner();
              pan.pan.value = Math.max(-1, Math.min(1, clip.pan));
              g.connect(pan); pan.connect(audioCtx.destination);
            } else g.connect(audioCtx.destination);
          } else g.connect(audioCtx.destination);
          if (clip.loop) src.start(when, off);
          else src.start(when, off, Math.max(0.01, (clip.outPoint || dur) - off));
          audioNodes.push(src);
        }).catch(function () { /* unsupported codec: silence */ });
      })(c);
    }
  }

  // ---------------------------------------------------------------- actions
  function api(name) {
    return {
      name: name || "",
      play: function () { playing = true; last = performance.now(); },
      stop: function () { playing = false; },
      gotoFrame: function (n) { frame = Math.max(0, Math.min(D.total - 1, n | 0)); draw(); },
      gotoAndPlay: function (n) {
        frame = Math.max(0, Math.min(D.total - 1, n | 0)); playing = true; last = performance.now(); draw();
      },
      gotoAndStop: function (n) {
        frame = Math.max(0, Math.min(D.total - 1, n | 0)); playing = false; draw();
      },
      getVar: function (k) { return vars[k]; },
      setVar: function (k, v) { vars[k] = v; },
      trace: function () { if (window.console) console.log.apply(console, arguments); }
    };
  }

  function runAction(action, script, name) {
    if (script) {
      try {
        new Function("api", "with (api) {" + script + "}")(api(name));
      } catch (e) {
        if (window.console) console.error("[animation script]", e);
      }
      return;
    }
    if (!action) return;
    if (action === "play") { playing = true; last = performance.now(); }
    else if (action === "stop") playing = false;
    else if (action.indexOf("goto:") === 0) {
      var n = parseInt(action.slice(5), 10);
      if (!isNaN(n)) { frame = Math.max(0, Math.min(D.total - 1, n)); draw(); }
    } else if (action.indexOf("script:") === 0) runAction("", action.slice(7), name);
  }

  // ---------------------------------------------------------------- frames
  function frameData() {
    var idx = D.frames[frame];
    return idx == null ? null : D.lists[idx];
  }

  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    var dpr = canvas.width / W;
    ctx.scale(dpr, dpr);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    if ("filter" in ctx) ctx.filter = "none";
    if (D.transparent) ctx.clearRect(0, 0, W, H);
    else {
      ctx.fillStyle = D.bg || "#ffffff";
      ctx.fillRect(0, 0, W, H);
    }
    var data = frameData();
    if (data) drawPrims(data.prims);
    if (D.onFrame) D.onFrame(frame);
  }

  function enterFrame() {
    var data = frameData();
    if (!data) return;
    if (data.frameAction) runAction(data.frameAction.action, data.frameAction.script, null);
  }

  var lastEntered = -1;
  function loop(t) {
    if (playing) {
      acc += t - last;
      var step = 1000 / D.fps;
      while (acc >= step) {
        acc -= step;
        frame++;
        if (frame >= D.total) {
          if (D.loop) frame = 0;
          else { frame = D.total - 1; playing = false; }
          if (audioCtx) { stopAudio(); if (D.loop) startAudio(frame); }
        }
        draw();
      }
      if (frame !== lastEntered) {
        lastEntered = frame;
        enterFrame();
      }
    }
    last = t;
    requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------ hit testing
  function hitPrim(pr, x, y) {
    if (!pr.box) return null;
    var m = pr.m, b = pr.box;
    var pts = [
      [b[0], b[1]], [b[0] + b[2], b[1]], [b[0] + b[2], b[1] + b[3]], [b[0], b[1] + b[3]]
    ].map(function (p) {
      return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
    });
    var inside = false;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      var xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside ? pr : null;
  }

  function pick(list, x, y) {
    for (var i = list.length - 1; i >= 0; i--) {
      var pr = list[i];
      if (pr.k === "group") {
        var inner = pick(pr.items || [], x, y);
        if (inner) return inner;
        continue;
      }
      if (pr.name) {
        var hit = hitPrim(pr, x, y);
        if (hit) return hit;
      }
    }
    return null;
  }

  function toStage(ev) {
    var box = canvas.getBoundingClientRect();
    return [((ev.clientX - box.left) / box.width) * W, ((ev.clientY - box.top) / box.height) * H];
  }

  function activate(ev) {
    var pt = toStage(ev);
    var data = frameData();
    if (!data) return;
    var hit = pick(data.prims, pt[0], pt[1]);
    if (!hit) return;
    for (var i = 0; i < data.actions.length; i++) {
      var a = data.actions[i];
      if (a.name === hit.name) { runAction(a.action, a.script, a.name); return; }
    }
  }

  canvas.addEventListener("click", activate);
  canvas.addEventListener("touchstart", function (e) {
    if (e.touches.length) activate(e.touches[0]);
  }, { passive: true });

  window.ANISTUDIO = {
    play: function () { playing = true; last = performance.now(); startAudio(frame); },
    stop: function () { playing = false; stopAudio(); },
    gotoFrame: function (n) { frame = Math.max(0, Math.min(D.total - 1, n | 0)); draw(); },
    get frame() { return frame; },
    get total() { return D.total; },
    vars: vars
  };

  loadImages();
  setSize();
  window.addEventListener("resize", setSize);
  lastEntered = 0;
  enterFrame();
  if (D.autoplay !== false) { startAudio(0); requestAnimationFrame(loop); }
  else { playing = false; draw(); }
})();`;
