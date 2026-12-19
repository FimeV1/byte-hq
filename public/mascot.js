/* Roo: a little pixel mascot that sits on the message box.
   It reacts to what is happening: paws tap while you type, a thinking bubble while a reply
   is being written, a hop when it lands, a yawn and then sleep when nobody types for a
   while, and in a new chat it sits bigger in the middle of the box and may say hi.
   It never covers the chat: it reserves its own height under the message list, slides to a
   spot with no buttons or text under it (or ducks behind the box), ducks while you scroll
   back, and lets clicks through while text is being selected. Clicking it hops and says a
   line. Its own bubbles show only some of the time; its mute button (on hover) or Settings >
   This device stops them, and Settings also turns it off (window.Roo, in localStorage).
   index.html points it at HQ's markup with data- attributes: data-bar, data-perch,
   data-messages, data-busy, data-user, data-dark. */
(function () {
  "use strict";
  if (window.__hqRoo) return;
  window.__hqRoo = true;

  var me = document.currentScript, cfg = (me && me.dataset) || {};
  var BAR = cfg.bar || ".chat-input-row";
  var PERCH = cfg.perch !== undefined ? cfg.perch : "textarea, input[type=text]";
  var MSGS = cfg.messages || ".chat-messages,#messages";
  var BUSY = cfg.busy || ".chat-input-row .stop-btn";
  var USER = cfg.user || ".message.user,.msg.user";

  // ---- on/off ----
  function isOn() {
    try { return localStorage.getItem("hqRooOff") !== "1"; } catch (e) { return true; }
  }
  function setOn(v) {
    try {
      localStorage.setItem("hqRooOff", v ? "0" : "1");
    } catch (e) {}
    if (v) start(); else stop();
    syncToggles();
    try { window.dispatchEvent(new CustomEvent("roo-change", { detail: v })); } catch (e) {}
  }
  function syncMute() {
    if (!muteBtn) return;
    var q = isQuiet();
    muteBtn.textContent = q ? "🔇" : "🔈";
    var label = q ? "Let Roo talk on its own again" : "Mute Roo: it only talks when you click it";
    muteBtn.title = label;
    muteBtn.setAttribute("aria-label", label);
    muteBtn.setAttribute("aria-pressed", q ? "true" : "false");
  }
  function syncToggles() {
    var on = isOn();
    var els = document.querySelectorAll("[data-roo-toggle]");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.type === "checkbox") { el.checked = on; continue; }
      var label = on ? "Hide Roo" : "Show Roo";
      el.setAttribute("aria-pressed", on ? "true" : "false");
      el.title = label + " (the mascot on the message box)";
      if (el.getAttribute("data-roo-toggle") === "text") el.textContent = label;
      else el.setAttribute("aria-label", label);
    }
  }
  // Muted ("quiet"): no bubbles of its own, only when clicked. Shared like the on/off switch.
  function isQuiet() {
    try {
      return localStorage.getItem("hqRooQuiet") === "1";
    } catch (e) { return false; }
  }
  function setQuiet(v) {
    try {
      localStorage.setItem("hqRooQuiet", v ? "1" : "0");
    } catch (e) {}
    syncMute();
    try { window.dispatchEvent(new CustomEvent("roo-quiet", { detail: v })); } catch (e) {}
  }
  window.Roo = { isOn: isOn, set: setOn, isQuiet: isQuiet, setQuiet: setQuiet };
  document.addEventListener("click", function (e) {
    var t = e.target.closest && e.target.closest("[data-roo-toggle]");
    if (!t || t.type === "checkbox") return;
    e.preventDefault();
    setOn(!isOn());
  });
  document.addEventListener("change", function (e) {
    var t = e.target;
    if (t && t.type === "checkbox" && t.hasAttribute("data-roo-toggle")) setOn(t.checked);
  });
  setInterval(syncToggles, 700);  // settings panels mount later; keep their switches true

  var reduce = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);

  // ---- art: 20 x 19 grid, 2 px per cell. D body, L belly, E eye/nose, S far foot ----
  var COLS = { D: "#13785f", L: "#2ee0a8", E: "#0a3028", S: "#0c5c4a" };
  var BASE = [
    "....D...D...........",
    "....DD.DD...........",
    "....DD.DD...........",
    ".....DDDD...........",
    "...DDDDDDD..........",
    "..DDDEDDDD..........",
    ".DDDDEDDDD..........",
    "EDDDDDDDDD..........",
    "..DDDDDDDD..........",
    ".....LLDDDD.........",
    "....LLLDDDDD........",
    "...DLLLDDDDDD.......",
    "..DD.LLLDDDDDD......",
    ".....LLLDDDDDD......",
    ".....LLDDDDDDD......",
    "......DDDDDDDD......",
    "......DD..DDDDDD....",
    "..SSSSDD....DDDDDDD.",
    "..SSSSSS......DDDDDD"
  ];
  var GW = 20, GH = 19, PX = 2, W = GW * PX, H = GH * PX;
  // Each frame is a list of [x, y, cell] changes to BASE.
  var PATCH = {
    idle: [],
    blink: [[5, 5, "D"], [5, 6, "D"], [4, 6, "E"]],
    sleep: [[5, 5, "D"], [5, 6, "D"], [4, 6, "E"], [8, 0, "."], [8, 1, "."], [9, 2, "D"], [9, 3, "D"],
            [4, 0, "."], [4, 1, "."], [3, 2, "D"], [3, 3, "D"]],
    up: [[5, 4, "E"], [5, 6, "D"]],
    yawn: [[5, 5, "D"], [5, 6, "D"], [4, 6, "E"], [1, 8, "E"], [2, 8, "E"], [1, 7, "D"]],
    down: [[5, 5, "D"], [5, 7, "E"]],
    ear: [[8, 0, "."], [7, 1, "."], [9, 0, "D"], [9, 1, "D"]],
    tapA: [[5, 5, "D"], [5, 7, "E"], [2, 12, "."], [3, 12, "."], [2, 13, "D"], [3, 13, "D"], [4, 13, "D"]],
    tapB: [[5, 5, "D"], [5, 7, "E"]]
  };
  function frameSvg(name) {
    var g = BASE.map(function (r) { return r.split(""); });
    (PATCH[name] || []).forEach(function (p) { g[p[1]][p[0]] = p[2]; });
    var out = "";
    for (var y = 0; y < GH; y++) {
      for (var x = 0; x < GW; x++) {
        var c = g[y][x];
        if (!COLS[c]) continue;
        var run = 1;  // merge horizontal runs so the SVG stays small
        while (x + run < GW && g[y][x + run] === c) run++;
        out += '<rect x="' + x + '" y="' + y + '" width="' + run + '" height="1" fill="' + COLS[c] + '"/>';
        x += run - 1;
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + GW + " " + GH + '" width="' + W +
      '" height="' + H + '" shape-rendering="crispEdges" aria-hidden="true">' + out + "</svg>";
  }
  var FRAMES = {};
  Object.keys(PATCH).forEach(function (k) { FRAMES[k] = frameSvg(k); });

  // ---- style ----
  var SPACE = H + 6;
  var css =
    MSGS.split(",").map(function (q) { return q.trim() + "::after"; }).join(",") + "{content:'';display:block;height:" + SPACE + "px;flex:none}" +
    "#hq-roo{position:fixed;left:0;top:0;width:" + W + "px;height:" + H + "px;z-index:60;" +
    "pointer-events:none;user-select:none;-webkit-user-select:none;will-change:transform}" +
    "#hq-roo .roo-body{position:absolute;inset:0;pointer-events:auto;cursor:pointer;" +
    "transition:transform .25s ease,clip-path .25s ease;transform-origin:50% 100%}" +
    "#hq-roo.flip .roo-sprite{transform:scaleX(-1)}" +
    "#hq-roo .roo-sprite{width:100%;height:100%;transform-origin:50% 100%}" +
    "#hq-roo .roo-sprite svg{width:100%;height:100%}" +
    "#hq-roo.peek .roo-body{transform:translateY(" + (H - 12) + "px);clip-path:inset(0 0 " + (H - 12) + "px 0)}" +
    "#hq-roo.noclick .roo-body{pointer-events:none}" +
    "#hq-roo.hop .roo-sprite{animation:roo-hop .45s ease-out}" +
    "#hq-roo.bounce .roo-sprite{animation:roo-hop .45s ease-out 2}" +
    "@keyframes roo-hop{0%{transform:translateY(0) scaleY(1)}15%{transform:translateY(0) scaleY(.86)}" +
    "45%{transform:translateY(-12px) scaleY(1.05)}75%{transform:translateY(0) scaleY(.92)}100%{transform:none}}" +
    "#hq-roo .roo-bubble{position:absolute;right:" + (W - 2) + "px;bottom:" + (H - 18) + "px;" +
    "white-space:nowrap;padding:3px 7px;border-radius:9px;font:600 11px/1.3 -apple-system,BlinkMacSystemFont," +
    "'Segoe UI',system-ui,sans-serif;background:#fff;color:#0d3b30;border:1.5px solid #13785f;" +
    "box-shadow:0 2px 8px rgba(0,0,0,.18);opacity:0;transform:translateX(4px);" +
    "transition:opacity .18s ease,transform .18s ease;pointer-events:none}" +
    "#hq-roo .roo-bubble.on{opacity:1;transform:none}" +
    "#hq-roo.b-up .roo-bubble{right:auto;left:-10px;bottom:" + (H + 2) + "px}" +
    "#hq-roo.b-right .roo-bubble{right:auto;left:" + (W + 2) + "px}" +
    "#hq-roo.blocked .roo-bubble{bottom:-1px;right:" + (W - 6) + "px;padding:0 5px;font-size:10px;line-height:12px;border-width:1px}" +
    "#hq-roo.b-up .roo-bubble:after,#hq-roo.b-right .roo-bubble:after,#hq-roo.blocked .roo-bubble:after{display:none}" +
    "#hq-roo .roo-bubble:after{content:'';position:absolute;right:-5px;bottom:5px;width:6px;height:6px;" +
    "background:#fff;border-right:1.5px solid #13785f;border-top:1.5px solid #13785f;transform:rotate(45deg)}" +
    "[data-theme=dark] #hq-roo .roo-bubble,[data-theme=dark] #hq-roo .roo-bubble:after," +
    "#hq-roo.dark .roo-bubble,#hq-roo.dark .roo-bubble:after{background:#14201c;color:#d9fff1}" +
    "#hq-roo .roo-dots i{display:inline-block;width:3px;height:3px;margin:0 1.5px;border-radius:50%;" +
    "background:currentColor;vertical-align:middle;animation:roo-dot 1.1s infinite ease-in-out}" +
    "#hq-roo .roo-dots i:nth-child(2){animation-delay:.15s}#hq-roo .roo-dots i:nth-child(3){animation-delay:.3s}" +
    "@keyframes roo-dot{0%,60%,100%{opacity:.25;transform:none}30%{opacity:1;transform:translateY(-2px)}}" +
    "#hq-roo.asleep .roo-sprite{animation:roo-breathe 3.2s ease-in-out infinite}" +
    "@keyframes roo-breathe{0%,100%{transform:scaleY(1)}50%{transform:scaleY(.94)}}" +
    "#hq-roo .roo-z{position:absolute;left:4px;top:2px;font:700 10px/1 monospace;color:#13785f;opacity:0;pointer-events:none}" +
    "#hq-roo.asleep .roo-z{animation:roo-z 3.6s linear infinite}" +
    "#hq-roo.asleep .roo-z:nth-of-type(2){animation-delay:1.2s;font-size:12px}" +
    "#hq-roo.asleep .roo-z:nth-of-type(3){animation-delay:2.4s;font-size:14px}" +
    "@keyframes roo-z{0%{opacity:0;transform:translate(0,0)}15%{opacity:.9}100%{opacity:0;transform:translate(-14px,-26px)}}" +
    "[data-theme=dark] #hq-roo .roo-z,#hq-roo.dark .roo-z{color:#2ee0a8}" +
    "[data-theme=light] #hq-roo.dark .roo-bubble,[data-theme=light] #hq-roo.dark .roo-bubble:after{background:#fff;color:#0d3b30}" +
    "[data-theme=light] #hq-roo.dark .roo-z{color:#13785f}" +
    "#hq-roo.blocked .roo-z,#hq-roo.peek .roo-z{display:none}" +
    "#hq-roo.glide{transition:transform .45s ease,width .45s ease,height .45s ease}" +
    "#hq-roo.hero{width:" + 2 * W + "px;height:" + 2 * H + "px}" +
    "#hq-roo.hero .roo-dots i{width:6px;height:6px;margin:0 3px}" +
    "#hq-roo.hero.hop .roo-sprite,#hq-roo.hero.bounce .roo-sprite{animation-name:roo-hop2}" +
    "@keyframes roo-hop2{0%{transform:translateY(0) scaleY(1)}15%{transform:translateY(0) scaleY(.86)}" +
    "45%{transform:translateY(-24px) scaleY(1.05)}75%{transform:translateY(0) scaleY(.92)}100%{transform:none}}" +
    "#hq-roo.hero .roo-bubble{right:auto;left:" + (2 * W + 2) + "px;bottom:" + (2 * H - 30) + "px;font-size:13px;" +
    "padding:3px 8px;border-width:2px;border-radius:10px;box-shadow:0 2px 8px rgba(0,0,0,.15)}" +
    "#hq-roo.hero .roo-bubble:after{display:none}" +
    "#hq-roo .roo-mute{position:absolute;top:-7px;right:-3px;width:17px;height:17px;padding:0;" +
    "display:flex;align-items:center;justify-content:center;border-radius:50%;cursor:pointer;" +
    "font:10px/1 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;background:#fff;" +
    "border:1px solid #13785f;box-shadow:0 1px 4px rgba(0,0,0,.18);opacity:0;pointer-events:none;" +
    "transition:opacity .15s ease}" +
    "#hq-roo:hover .roo-mute,#hq-roo.show-mute .roo-mute{opacity:1;pointer-events:auto}" +
    "#hq-roo.peek .roo-mute,#hq-roo.noclick .roo-mute{display:none}" +
    "#hq-roo.hero .roo-mute{transform:scale(1.2);top:-8px;right:0}" +
    "[data-theme=dark] #hq-roo .roo-mute,#hq-roo.dark .roo-mute{background:#14201c}" +
    "[data-theme=light] #hq-roo.dark .roo-mute{background:#fff}" +
    "#hq-roo.hero.hero-up .roo-bubble{left:50%;bottom:" + (2 * H + 2) + "px;transform:translateX(-50%)}" +
    "@media (prefers-reduced-motion:reduce){#hq-roo *{animation:none!important;transition:none!important}}" +
    "@media print{#hq-roo{display:none}}";

  // ---- state ----
  var root, body, sprite, bubble;
  var anchor = null, row = null, scroller = null;
  var busy = false, busySince = 0, typingUntil = 0, lastActive = Date.now();
  var think2Tried = false, muteT = 0, muteBtn = null;
  var timer = 0, idleGen = 0, hero = false, wasEmpty = null;
  var asleep = false, frame = "", bubbleKind = "", bubbleTimer = 0, tapTick = false, specialUntil = 0, special = "";

  var LINES = ["hi!", "boing", "*hop*", "g'day", "👋", "hehe", "that tickles", "boing boing",
    "I'm Roo", "pocket's empty, sorry", "ready when you are", "wheee", "again!", "hop hop",
    "you found me", "*happy thump*", "ok ok I'm awake", "best job ever",
    "boop", "*ear wiggle*", "I've got springs for legs", "tail check: still fabulous", "hop count: lots",
    "still here!", "drink some water", "stretch break?", "I like your typing", "small but mighty",
    "is it snack time", "you're doing great", "one more hop", "nap later, maybe", "pixel perfect",
    "I'd high-five you but, paws", "*proud little bounce*", "careful, I bounce back"];
  // How often each bubble it says on its own shows (clicks always answer).
  var CHANCE = { hello: 0.6, think: 0.4, think2: 0.5, done: 0.35, wake: 0.3 };
  var THINK2 = ["still on it", "hmm…", "big one"];
  var DONE = ["done!", "ta-da", "there you go", "✓"];
  var deck = [];
  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }

  function setFrame(name) {
    if (name === frame) return;
    frame = name;
    sprite.innerHTML = FRAMES[name];
  }

  function say(kind, html, ms) {
    clearTimeout(bubbleTimer);
    bubbleKind = kind;
    bubble.innerHTML = html;
    bubble.classList.add("on");
    if (ms) bubbleTimer = setTimeout(hush, ms);
  }
  function autoSay(kind, html, ms) {
    if (isQuiet() || Math.random() > CHANCE[kind]) return false;
    say(kind, html, ms);
    return true;
  }
  function hush() { bubbleKind = ""; bubble.classList.remove("on"); }

  function hop(twice) {
    if (reduce) return;
    root.classList.remove("hop", "bounce");
    void root.offsetWidth;  // restart the animation
    root.classList.add(twice ? "bounce" : "hop");
  }

  // ---- where to sit ----
  function findAnchor() {
    row = document.querySelector(BAR);
    anchor = row ? ((PERCH && row.querySelector(PERCH)) || row) : null;
    scroller = document.querySelector(MSGS);
  }

  function visible(el) {
    if (!el || !el.isConnected) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  // Roo slides along the bar to the right-most spot where nothing it would cover is
  // clickable or has text; if there is none it ducks behind the bar ("blocked" peek).
  var hx = 0, heroLift = 0, heroUp = false, onBar = false;
  function wantHero() { return onBar && !document.querySelector(USER) && !busy; }
  function setHero(v) {
    if (v === hero) return;
    hero = v;
    root.style.transformOrigin = "0 0";
    root.classList.toggle("hero", v);
    root.classList.add("glide");
    setTimeout(function () { root && root.classList.remove("glide"); }, 500);
    if (v) {
      hop();
      if (!busy && !asleep) autoSay("hello", pick(["hi! what are we doing today?", "g'day! ask me anything",
        "hey :) ready when you are", "ooh, a new chat"]), 3200);
    } else if (bubbleKind === "hello") hush();
  }
  var placed = "", dx = null, blocked = false, scanKey = "", lastScan = 0;
  function covers(el) {
    if (!el || (root && root.contains(el))) return false;
    if (el.closest("button,a,input,textarea,select,label,[role=button],img,video,canvas,svg,iframe")) return true;
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 && n.nodeValue.trim()) return true;
    }
    return false;
  }
  function clearAt(x, y, w, h) {
    for (var sy = y + 3; sy < y + h; sy += 8) {
      for (var sx = x + 3; sx < x + w; sx += 8) {
        if (sx < 0 || sy < 0 || sx >= innerWidth || sy >= innerHeight) continue;
        if (covers(document.elementFromPoint(sx, sy))) return false;
      }
    }
    return true;
  }
  function scan(left, right, top) {
    root.classList.add("noclick");
    root.style.visibility = "hidden";
    var found = null;
    for (var x = right - W; x >= left; x -= 10) {
      if (clearAt(x, top, W, H - 3)) { found = right - x; break; }
    }
    blocked = found === null;
    dx = blocked ? W + 14 : found;
    // The bubble goes where it hides nothing: left of the head, above it, or to the right.
    var rx = right - dx, side = "";
    if (!blocked) {
      if (clearAt(rx - 84, top - 2, 84, 20)) side = "";
      else if (clearAt(rx - 10, top - 24, 84, 22)) side = "b-up";
      else if (clearAt(rx + W + 2, top - 2, 84, 20)) side = "b-right";
    }
    root.classList.remove("b-up", "b-right");
    if (side) root.classList.add(side);
    root.style.visibility = "";
    root.classList.remove("noclick");
  }

  function place() {
    if (!visible(anchor)) findAnchor();
    var show = true, left, right, base;
    var r = visible(anchor) ? anchor.getBoundingClientRect() : null;
    onBar = !!r && r.bottom > 0 && r.top < innerHeight;
    if (onBar) {
      var rr = row && row !== anchor ? row.getBoundingClientRect() : r;
      left = rr.left; right = Math.min(rr.right, innerWidth) - 10;
      base = r.top + 2;  // feet rest on the bar's top border
    } else {
      // No chat bar on this page, or it is scrolled away: sit on the bottom edge of the window.
      left = 0; right = innerWidth - 18; base = innerHeight;
    }
    var now = Date.now();
    var key = Math.round(left) + "," + Math.round(right) + "," + innerHeight + "," + wantHero();
    if (show && (key !== scanKey || dx === null || now - lastScan > 2000)) {
      scanKey = key; lastScan = now;
      scan(left, right, base - H);
      // A new chat with nothing sent yet: sit twice as big in the middle of the bar, if
      // nothing is there. Otherwise the usual corner.
      // If something sits just above the middle of the bar (a row of quick buttons), stand on
      // top of it instead: step up until the space is clear, at most 120 px.
      var heroNow = false;
      if (wantHero()) {
        hx = (left + right) / 2 - W;
        root.style.visibility = "hidden";
        // The greeting goes right of Roo, or above its head when the window is too narrow.
        heroUp = hx + 2 * W + 130 > innerWidth;
        for (var lift = 0; lift <= 120 && !heroNow; lift += 4) {
          var top = base - lift - 2 * H;
          heroNow = clearAt(hx, top, 2 * W, 2 * H - 4) &&
                    (heroUp ? clearAt(hx - 20, top - 22, 2 * W + 40, 20) : clearAt(hx + 2 * W, top + 4, 110, 20));
          if (heroNow) heroLift = lift;
        }
        root.classList.toggle("hero-up", heroNow && heroUp);
        root.style.visibility = "";
      }
      setHero(heroNow);
    }
    var x = hero ? hx : right - dx, y = base - (hero ? 2 * H + heroLift : H);
    root.classList.toggle("blocked", blocked && !hero);
    var pk = show + "," + hero + "," + Math.round(x) + "," + Math.round(y);
    if (pk === placed) return;
    placed = pk;
    root.style.display = show ? "" : "none";
    root.style.transform = "translate(" + Math.round(x) + "px," + Math.round(y) + "px)";
  }

  // Duck while reading older messages, so it never hides a line you scrolled to.
  function updatePeek() {
    var up = false;
    if (scroller && scroller.isConnected && anchor) {
      up = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > SPACE + 40;
    }
    root.classList.toggle("peek", !hero && (blocked || (up && !busy)));
  }

  // ---- what is happening ----
  function isBusy() {
    return !!document.querySelector(BUSY);
  }

  // A Roo scene just landed in the chat (iframe from /roo/scene/<id>): look pleased about it.
  var scenesSeen = -1;
  function watchScenes() {
    var n = document.querySelectorAll('iframe[src^="/roo/scene/"]').length;
    if (scenesSeen >= 0 && n > scenesSeen) {
      wake(); hop(true);
      if (!isQuiet()) say("look", pick(["look!", "that's me!", "ta-da!", "did you see that?"]), 2400);
    }
    scenesSeen = n;  // the first count (old chats) only sets the baseline
  }

  function tick() {
    if (!root) return;
    var now = Date.now();
    watchScenes();
    place();
    updatePeek();

    var b = isBusy();
    if (b && !busy) {
      busy = true; busySince = now; think2Tried = false; wake();
      autoSay("think", '<span class="roo-dots"><i></i><i></i><i></i></span>');
    } else if (b && busy && now - busySince > 25000 && !think2Tried) {
      think2Tried = true;
      autoSay("think2", pick(THINK2) + ' <span class="roo-dots"><i></i><i></i><i></i></span>');
    } else if (!b && busy) {
      busy = false; lastActive = now;
      hop(true);
      if (bubbleKind === "think" || bubbleKind === "think2") hush();
      autoSay("done", pick(DONE), 1800);
    }

    var idleFor = now - lastActive;
    if (!busy && !asleep && idleFor > 60000) {
      asleep = true;
      root.classList.add("asleep");
      if (bubbleKind) hush();
    }

    var f;
    if (asleep) f = "sleep";
    else if (!busy && idleFor > 40000 && idleFor < 42200) f = "yawn";
    else if (now < specialUntil) f = special;
    else if (busy) f = "up";
    else if (now < typingUntil) { tapTick = !tapTick; f = (reduce || tapTick) ? "tapB" : "tapA"; }
    else f = "idle";
    setFrame(f);
  }

  function wake() {
    lastActive = Date.now();
    if (root && asleep) {
      asleep = false;
      root.classList.remove("asleep");
      hop();
      if (!busy) autoSay("wake", "!", 900);
    }
  }

  // Blinks, ear twitches, a look the other way now and then.
  function idleLoop(gen) {
    if (gen !== idleGen || !root) return;
    setTimeout(function () { idleLoop(gen); }, 2200 + Math.random() * 3800);
    if (asleep || document.hidden) return;
    var roll = Math.random();
    if (roll < 0.6) { special = "blink"; specialUntil = Date.now() + 140; }
    else if (!reduce && roll < 0.85) { special = "ear"; specialUntil = Date.now() + 260; }
    else if (!reduce && !busy) {
      root.classList.add("flip");
      setTimeout(function () { root && root.classList.remove("flip"); }, 1600);
    }
  }

  // ---- mount ----
  var listening = false;
  function stop() {
    clearInterval(timer); timer = 0; idleGen++;
    if (root) root.remove();
    var st = document.getElementById("hq-roo-style");
    if (st) st.remove();
    root = null; muteBtn = null; frame = ""; placed = ""; scanKey = ""; hero = false; busy = false; asleep = false;
  }
  function start() {
    if (!isOn() || root || !document.body) return;
    var st = document.createElement("style");
    st.id = "hq-roo-style";
    st.textContent = css;
    document.head.appendChild(st);

    root = document.createElement("div");
    root.id = "hq-roo";
    if (cfg.dark === "1") root.className = "dark";
    root.innerHTML = '<div class="roo-body" title="Roo"><div class="roo-sprite"></div></div>' +
      '<div class="roo-bubble" role="status" aria-live="off"></div>' +
      '<button type="button" class="roo-mute"></button>' +
      '<span class="roo-z">z</span><span class="roo-z">z</span><span class="roo-z">z</span>';
    body = root.firstChild;
    sprite = body.firstChild;
    bubble = root.querySelector(".roo-bubble");
    muteBtn = root.querySelector(".roo-mute");
    syncMute();
    muteBtn.addEventListener("mousedown", function (e) { e.preventDefault(); });
    muteBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      var q = !isQuiet();
      setQuiet(q);
      hop();
      say("hi", q ? "ok, I'll only talk when you click me" : "yay, I can chat again!", 2200);
    });
    document.body.appendChild(root);
    findAnchor();
    setFrame("idle");
    place();
    lastActive = Date.now();
    setTimeout(function () { root && hop(); }, 700);
    timer = setInterval(tick, 160);
    var gen = ++idleGen;
    setTimeout(function () { idleLoop(gen); }, 1800);

    // Clicking Roo must not take focus away from the chat box.
    body.addEventListener("mousedown", function (e) { e.preventDefault(); });
    // Every click hops and says the next line; the lines come in a shuffled order and all
    // of them show before any repeats. (No double-click action: fast clicking used to hide it.)
    body.addEventListener("click", function () {
      wake(); hop();
      root.classList.add("show-mute");
      clearTimeout(muteT);
      muteT = setTimeout(function () { root && root.classList.remove("show-mute"); }, 3500);
      if (bubbleKind === "think" || bubbleKind === "think2") return;  // keep the thinking bubble
      if (!deck.length) deck = LINES.slice().sort(function () { return Math.random() - 0.5; });
      say("hi", deck.pop(), 1600);
    });
    if (listening) return;
    listening = true;

    // While someone drags to select text, let the pointer pass straight through Roo.
    document.addEventListener("selectstart", function () { root && root.classList.add("noclick"); }, true);
    document.addEventListener("pointerup", function () { root && root.classList.remove("noclick"); }, true);

    document.addEventListener("input", function (e) {
      if (anchor && e.target === anchor) { typingUntil = Date.now() + 1100; wake(); }
    }, true);
    var lastLook = 0;
    document.addEventListener("pointermove", function (e) {
      var now = Date.now();
      if (!root || reduce || busy || asleep || now - lastLook < 300) return;
      lastLook = now;
      var r = body.getBoundingClientRect();
      var near = Math.abs(e.clientY - r.top) < 260;
      root.classList.toggle("flip", near && e.clientX > r.right + 10);
    }, { passive: true });
    ["pointermove", "keydown", "wheel", "touchstart"].forEach(function (ev) {
      document.addEventListener(ev, wake, { capture: true, passive: true });
    });
    var onMove = function () { if (root) { place(); updatePeek(); } };
    window.addEventListener("resize", onMove, { passive: true });
    document.addEventListener("scroll", onMove, { capture: true, passive: true });
  }

  function boot() { start(); syncToggles(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
