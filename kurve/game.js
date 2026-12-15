(() => {
  "use strict";

  const STORAGE_KEY = "achtung.settings.v1";
  // How long a powerup stays active after picking it up in seconds
  const POWERUP_TIME = 12;
  // Logical board resolution at 1x; CSS scaling does not change simulation physics.
  const BASE_WIDTH = 960;
  const BASE_HEIGHT = 640;
  const TAU = Math.PI * 2;
  // Players stay still for this long at the start of each round.
  const ROUND_SECONDS = 3;
  // Average gap-to-gap distance; 336px is 6x the old 56px (46px trail + 10px hole) cycle.
  const TRAIL_CYCLE_AVERAGE = 500;
  // Average gap width in logical pixels; 25px is 2.5x a normal 10px head diameter.
  const TRAIL_GAP_AVERAGE = 40;
  // Randomizes each gap cycle and width by ±10% while keeping their averages.
  const TRAIL_VARIATION = 0.1;
  // Trail thickness in logical pixels before power-up size effects.
  const TRAIL_WIDTH = 10;
  // Base movement and steering rates, in logical pixels/second and radians/second.
  const PLAYER_BASE_SPEED = 145;
  const PLAYER_TURN_RATE = 3.25;
  // Orb radius and maximum number visible at once, in logical board units.
  const ORB_RADIUS = 9;
  const MAX_ORBS = 5;
  // Custom board multipliers are bounded to avoid excessive canvas allocations.
  const MIN_BOARD_SIZE = 0.5;
  const MAX_BOARD_SIZE = 4;
  // Default logical board multiplier when no saved preference exists.
  const DEFAULT_BOARD_SIZE = 1;
  // Time between power-up spawn attempts, in seconds.
  const MIN_ORB_INTERVAL = 1;
  const MAX_ORB_INTERVAL = 30;
  // Default power-up spawn interval, in seconds.
  const DEFAULT_ORB_INTERVAL = 5;
  const COLORS = ["#f05252", "#f39a38", "#58bf70", "#4d91ed", "#a779e8", "#ed78b0"];
  const PLAYER_NAMES = ["Red", "Orange", "Green", "Blue", "Purple", "Pink"];
  const DEFAULT_KEYS = [
    ["1", "q"], ["ArrowLeft", "ArrowDown"], ["y", "x"],
    ["b", "n"], ["l", "o"], ["5", "6"]
  ];
  const EFFECTS = {
    green: [
      ["invisible", "Invisible"],
      ["small", "Smaller"],
      ["speedUp", "Speed up"],
      ["slowDown", "Slow down"],
      ["crossWalls", "Cross walls"]
    ],
    red: [
      ["big", "Bigger"],
      ["speedUp", "Speed up"],
      ["slowDown", "Slow down"],
      ["switch", "Switch controls"]
    ],
    blue: [
      ["clear", "Clear board"],
      ["removeWalls", "Remove walls"]
    ]
  };
  const EFFECT_ICONS = {
    invisible: "◌", small: "↓", big: "↑", speedUp: "»",
    slowDown: "«", crossWalls: "↻", switch: "⇄", removeWalls: "▱"
  };

  const elements = {
    menu: document.getElementById("menu-screen"),
    game: document.getElementById("game-screen"),
    rows: document.getElementById("player-rows"),
    advanced: document.getElementById("advanced-settings"),
    targetInput: document.getElementById("target-setting"),
    sizeInput: document.getElementById("size-setting"),
    orbIntervalInput: document.getElementById("orb-interval-setting"),
    targetValue: document.getElementById("target-value"),
    scoreList: document.getElementById("score-list"),
    message: document.getElementById("game-message"),
    canvas: document.getElementById("board"),
    themeButton: document.getElementById("theme-toggle"),
    toast: document.getElementById("toast")
  };
  const context = elements.canvas.getContext("2d");
  let config = loadSettings();
  let players = [];
  let orbs = [];
  let roundState = "menu";
  let countdown = 0;
  let targetScore = 0;
  let boardWidth = BASE_WIDTH;
  let boardHeight = BASE_HEIGHT;
  let wallsExpireAt = 0;
  let lastFrame = 0;
  let toastTimer = 0;
  let rebinding = null;
  let lastUiUpdate = 0;

  function loadSettings() {
    const defaults = {
      keys: DEFAULT_KEYS.map(pair => [...pair]),
      joined: Array(6).fill(false),
      target: "",
      boardSize: DEFAULT_BOARD_SIZE,
      orbInterval: DEFAULT_ORB_INTERVAL,
      theme: "dark"
    };
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!stored || typeof stored !== "object") return defaults;
      // Older versions persisted lobby selections; discard them so refresh starts with no players joined.
      const hadSavedPlayers = Object.prototype.hasOwnProperty.call(stored, "joined");
      if (hadSavedPlayers) {
        delete stored.joined;
      }
      if (Array.isArray(stored.keys) && stored.keys.length === 6) {
        defaults.keys = stored.keys.map((pair, index) =>
          Array.isArray(pair) && pair.length === 2
            ? pair.map((key, side) => typeof key === "string" && key.length > 0 ? key : DEFAULT_KEYS[index][side])
            : [...DEFAULT_KEYS[index]]
        );
      }
      if (typeof stored.target === "string" && (stored.target === "" || /^\d+$/.test(stored.target))) {
        defaults.target = stored.target;
      }
      const storedBoardSize = Number(stored.boardSize);
      if (Number.isFinite(storedBoardSize) && storedBoardSize >= MIN_BOARD_SIZE && storedBoardSize <= MAX_BOARD_SIZE) {
        defaults.boardSize = storedBoardSize;
      }
      const storedOrbInterval = Number(stored.orbInterval);
      if (Number.isFinite(storedOrbInterval) && storedOrbInterval >= MIN_ORB_INTERVAL && storedOrbInterval <= MAX_ORB_INTERVAL) {
        defaults.orbInterval = storedOrbInterval;
      }
      if (stored.theme === "light" || stored.theme === "dark") defaults.theme = stored.theme;
      if (hadSavedPlayers) {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
        } catch (error) {
          console.warn("Could not clear previous saved player selections.", error);
        }
      }
    } catch (error) {
      console.warn("Could not load saved game settings.", error);
    }
    return defaults;
  }

  function saveSettings() {
    try {
      const { keys, target, boardSize, orbInterval, theme } = config;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ keys, target, boardSize, orbInterval, theme }));
    } catch (error) {
      showToast("Settings could not be saved in this browser.");
      console.warn("Could not save game settings.", error);
    }
  }

  function applyTheme() {
    document.documentElement.dataset.theme = config.theme;
    elements.themeButton.textContent = config.theme === "dark" ? "Light mode" : "Dark mode";
    elements.themeButton.setAttribute("aria-label", `Switch to ${config.theme === "dark" ? "light" : "dark"} mode`);
  }

  function displayKey(key) {
    if (key === "ArrowLeft") return "◀";
    if (key === "ArrowRight") return "▶";
    if (key === "ArrowUp") return "▲";
    if (key === "ArrowDown") return "▼";
    if (key === " ") return "Space";
    if (key.length === 1) return key.toUpperCase();
    return key;
  }

  function renderPlayerRows() {
    elements.rows.replaceChildren();
    PLAYER_NAMES.forEach((name, index) => {
      const row = document.createElement("tr");
      row.style.setProperty("--player-color", COLORS[index]);
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      row.setAttribute("aria-pressed", String(config.joined[index]));
      row.setAttribute("aria-label", `${name}: ${config.joined[index] ? "joined" : "not joined"}. Click to toggle.`);
      row.addEventListener("click", event => {
        if (event.target.closest(".key-button")) return;
        togglePlayerJoined(index);
      });
      row.addEventListener("keydown", event => {
        if (event.target === row && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          event.stopPropagation();
          togglePlayerJoined(index);
        }
      });
      const nameCell = document.createElement("td");
      const nameSpan = document.createElement("span");
      nameSpan.className = `player-name${config.joined[index] ? " joined" : ""}`;
      nameSpan.textContent = name;
      nameCell.append(nameSpan);
      const colorCell = document.createElement("td");
      colorCell.className = "color-cell";
      const dot = document.createElement("span");
      dot.className = "color-dot";
      colorCell.append(dot);
      row.append(nameCell, colorCell);
      ["left", "right"].forEach((side, keyIndex) => {
        const cell = document.createElement("td");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "key-button";
        button.textContent = displayKey(config.keys[index][keyIndex]);
        button.setAttribute("aria-label", `${name} ${side} key: ${displayKey(config.keys[index][keyIndex])}. Click to rebind.`);
        if (rebinding && rebinding.player === index && rebinding.side === keyIndex) {
          button.classList.add("listening");
          button.textContent = "Press…";
        }
        button.addEventListener("click", () => {
          rebinding = { player: index, side: keyIndex };
          renderPlayerRows();
        });
        cell.append(button);
        row.append(cell);
      });
      elements.rows.append(row);
    });
  }

  function getJoinedIndices() {
    return config.joined.flatMap((joined, index) => joined ? [index] : []);
  }

  function togglePlayerJoined(index) {
    config.joined[index] = !config.joined[index];
    saveSettings();
    renderPlayerRows();
  }

  function configureBoard() {
    boardWidth = Math.round(BASE_WIDTH * config.boardSize);
    boardHeight = Math.round(BASE_HEIGHT * config.boardSize);
    elements.canvas.width = boardWidth;
    elements.canvas.height = boardHeight;
    elements.canvas.style.aspectRatio = `${boardWidth} / ${boardHeight}`;
  }

  function currentTarget(count) {
    const override = Number.parseInt(config.target, 10);
    return Number.isFinite(override) && override > 0 ? override : (count - 1) * 10;
  }

  function startMatch() {
    const selected = getJoinedIndices();
    if (selected.length < 2) {
      showToast("Join at least 2 players to start.");
      return;
    }
    elements.themeButton.hidden = true;
    configureBoard();
    players = selected.map(index => ({
      id: index,
      name: PLAYER_NAMES[index],
      color: COLORS[index],
      score: 0,
      alive: true,
      x: 0,
      y: 0,
      angle: 0,
      trail: [],
      effects: [],
      trailDistance: 0,
      totalDistance: 0,
      turn: 0,
      hitAt: 0
    }));
    targetScore = currentTarget(players.length);
    elements.targetValue.textContent = String(targetScore);
    elements.menu.hidden = true;
    elements.game.hidden = false;
    startRound();
  }

  function startRound() {
    orbs = [];
    wallsExpireAt = 0;
    const now = performance.now() / 1000;
    let spawnFailed = false;
    players.forEach(player => {
      player.alive = true;
      player.trail = [];
      player.effects = [];
      player.totalDistance = 0;
      player.trailDistance = 0;
      player.trailGapEnd = null;
      scheduleTrailGap(player, 0);
      player.turn = 0;
      let found = false;
      for (let attempt = 0; attempt < 400 && !found; attempt++) {
        const x = boardWidth * (.12 + Math.random() * .76);
        const y = boardHeight * (.12 + Math.random() * .76);
        found = players.every(other => other === player || !other.alive ||
          Math.hypot(x - other.x, y - other.y) > Math.min(boardWidth, boardHeight) * .2);
        if (found) {
          player.x = x;
          player.y = y;
          player.angle = Math.random() * TAU;
        }
      }
      if (!found) {
        spawnFailed = true;
      }
      player.spawnTime = now;
    });
    if (spawnFailed) {
      const radius = Math.min(boardWidth, boardHeight) * .3;
      const offset = Math.random() * TAU;
      players.forEach((player, index) => {
        const angle = offset + TAU * index / players.length;
        player.x = boardWidth / 2 + Math.cos(angle) * radius;
        player.y = boardHeight / 2 + Math.sin(angle) * radius;
        player.angle = Math.random() * TAU;
      });
    }
    countdown = ROUND_SECONDS;
    roundState = "countdown";
    drawBoard(performance.now() / 1000);
    updateGameUi(true);
  }

  function keyMatches(a, b) {
    if (a.startsWith("Arrow") || b.startsWith("Arrow")) return a === b;
    return a.toLowerCase() === b.toLowerCase();
  }

  function onKeyDown(event) {
    if (rebinding) {
      event.preventDefault();
      config.keys[rebinding.player][rebinding.side] = event.key === " " ? " " : event.key;
      rebinding = null;
      saveSettings();
      renderPlayerRows();
      return;
    }
    const key = event.key;
    if (key === " " || key === "Spacebar") {
      event.preventDefault();
      if (event.repeat) return;
      if (roundState === "menu") startMatch();
      else if (roundState === "roundover") {
        if (roundState === "roundover" && hasMatchWinner()) {
          returnToMenu();
        } else startRound();
      } else if (roundState === "won") returnToMenu();
      else if (roundState === "countdown" || roundState === "playing" || roundState === "paused") {
        if (roundState === "paused") {
          roundState = "playing";
          lastFrame = performance.now();
        } else roundState = "paused";
        updateGameUi(true);
      }
      return;
    }
    if (roundState !== "menu" || event.repeat) return;
    const joinedPlayers = [];
    config.keys.forEach((pair, index) => {
      if (pair.some(control => keyMatches(key, control))) {
        joinedPlayers.push(index);
      }
    });
    joinedPlayers.forEach(togglePlayerJoined);
  }

  function activeEffect(player, type, now) {
    return player.effects.some(effect => effect.type === type && effect.expiresAt > now);
  }

  function effectCount(player, type, now) {
    return player.effects.filter(effect => effect.type === type && effect.expiresAt > now).length;
  }

  function effectScale(player, type, now, scale) {
    return Math.pow(scale, effectCount(player, type, now));
  }

  function wallFree(player, now) {
    return (wallsExpireAt > now) || activeEffect(player, "crossWalls", now);
  }

  function addEffect(player, type, now, duration = POWERUP_TIME) {
    if (type === "clear") {
      players.forEach(entry => { entry.trail = []; });
      return;
    }
    if (type === "removeWalls") {
      wallsExpireAt = Math.max(wallsExpireAt, now + duration);
      return;
    }
    player.effects.push({ type, expiresAt: now + duration });
  }

  function collectOrb(orb, collector, now) {
    let category = orb.category;
    let type = orb.type;
    if (category === "mystery") {
      category = ["green", "red", "blue"][Math.floor(Math.random() * 3)];
      const choices = EFFECTS[category];
      type = choices[Math.floor(Math.random() * choices.length)][0];
    }
    let targets = [];
    if (category === "green") targets = [collector];
    if (category === "red") targets = players.filter(player => player.alive && player !== collector);
    if (category === "blue") targets = [collector];
    if (type === "removeWalls" || type === "clear") targets = [collector];
    targets.forEach(player => addEffect(player, type, now));
    const label = EFFECTS[category].find(item => item[0] === type)?.[1] || "Power-up";
    const affected = category === "red" ? "opponents" : category === "blue" ? "everyone" : collector.name;
    showToast(`${label} · ${affected}`);
  }

  function segmentPointDistanceSquared(ax, ay, bx, by, px, py) {
    const dx = bx - ax;
    const dy = by - ay;
    const length = dx * dx + dy * dy;
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
    const x = ax + t * dx - px;
    const y = ay + t * dy - py;
    return x * x + y * y;
  }

  function segmentsIntersect(a, b, c, d) {
    const cross = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const onSegment = (p, q, r) => q.x <= Math.max(p.x, r.x) + 1e-8 &&
      q.x + 1e-8 >= Math.min(p.x, r.x) && q.y <= Math.max(p.y, r.y) + 1e-8 &&
      q.y + 1e-8 >= Math.min(p.y, r.y);
    const abC = cross(a, b, c);
    const abD = cross(a, b, d);
    const cdA = cross(c, d, a);
    const cdB = cross(c, d, b);
    if (((abC > 0 && abD < 0) || (abC < 0 && abD > 0)) &&
        ((cdA > 0 && cdB < 0) || (cdA < 0 && cdB > 0))) return true;
    return (Math.abs(abC) < 1e-8 && onSegment(a, c, b)) ||
      (Math.abs(abD) < 1e-8 && onSegment(a, d, b)) ||
      (Math.abs(cdA) < 1e-8 && onSegment(c, a, d)) ||
      (Math.abs(cdB) < 1e-8 && onSegment(c, b, d));
  }

  function segmentDistanceSquared(a, b, c, d) {
    if (segmentsIntersect(a, b, c, d)) return 0;
    return Math.min(
      segmentPointDistanceSquared(a.x, a.y, b.x, b.y, c.x, c.y),
      segmentPointDistanceSquared(a.x, a.y, b.x, b.y, d.x, d.y),
      segmentPointDistanceSquared(c.x, c.y, d.x, d.y, a.x, a.y),
      segmentPointDistanceSquared(c.x, c.y, d.x, d.y, b.x, b.y)
    );
  }

  function hasTrailCollision(player, from, to, radius, now) {
    for (const other of players) {
      if (!other.alive || activeEffect(other, "invisible", now)) continue;
      for (let index = 0; index < other.trail.length; index++) {
        const segment = other.trail[index];
        if (other === player && now - segment.time < .22) continue;
        if (segmentDistanceSquared(from, to, segment.a, segment.b) <= Math.pow(radius + segment.width / 2, 2)) {
          return true;
        }
      }
    }
    return false;
  }

  function processOrbCollisions(from, to, player, now) {
    for (let i = orbs.length - 1; i >= 0; i--) {
      const orb = orbs[i];
      if (segmentPointDistanceSquared(from.x, from.y, to.x, to.y, orb.x, orb.y) <= Math.pow(ORB_RADIUS + 4, 2)) {
        orbs.splice(i, 1);
        collectOrb(orb, player, now);
      }
    }
  }

  function spawnOrb() {
    const category = weightedCategory();
    // Mystery orbs choose their effect only when collected.
    const available = EFFECTS[category];
    const type = available ? available[Math.floor(Math.random() * available.length)][0] : null;
    for (let attempt = 0; attempt < 40; attempt++) {
      const x = boardWidth * (.07 + Math.random() * .86);
      const y = boardHeight * (.07 + Math.random() * .86);
      const blockedByTrail = players.some(player => player.alive && player.trail.some(segment =>
        segmentPointDistanceSquared(segment.a.x, segment.a.y, segment.b.x, segment.b.y, x, y) < 70 * 70));
      const blockedByHead = players.some(player => player.alive && Math.hypot(x - player.x, y - player.y) < 70);
      if (!blockedByTrail && !blockedByHead) {
        orbs.push({ x, y, category, type });
        return;
      }
    }
  }

  function weightedCategory() {
    const choice = Math.random();
    if (choice < .33) return "green";
    if (choice < .66) return "red";
    if (choice < .9) return "blue";
    return "mystery";
  }

  function updateGame(dt, now) {
    const living = players.filter(player => player.alive);
    const crashed = [];
    for (const player of living) {
      const leftPressed = config.keys[player.id].some((key, index) => index === 0 && keyIsDown(key));
      const rightPressed = config.keys[player.id].some((key, index) => index === 1 && keyIsDown(key));
      const inverted = activeEffect(player, "switch", now);
      let turnDirection = (rightPressed ? 1 : 0) - (leftPressed ? 1 : 0);
      if (inverted) turnDirection *= -1;
      const size = effectScale(player, "small", now, .72) * effectScale(player, "big", now, 1.42);
      const turnRate = PLAYER_TURN_RATE / size;
      player.angle += turnDirection * turnRate * dt;
      const speed = PLAYER_BASE_SPEED * effectScale(player, "speedUp", now, 1.45) * effectScale(player, "slowDown", now, .67);
      const distance = speed * dt;
      const from = { x: player.x, y: player.y };
      let nextX = player.x + Math.cos(player.angle) * distance;
      let nextY = player.y + Math.sin(player.angle) * distance;
      const radius = 3.5 * size;
      const canCross = wallFree(player, now);
      let wallHit = false;
      if (canCross) {
        nextX = (nextX + boardWidth) % boardWidth;
        nextY = (nextY + boardHeight) % boardHeight;
      } else if (nextX < radius || nextX > boardWidth - radius || nextY < radius || nextY > boardHeight - radius) {
        wallHit = true;
      }
      const to = { x: nextX, y: nextY };
      const pieces = canCross ? splitWrappedPath(from, {
        x: player.x + Math.cos(player.angle) * distance,
        y: player.y + Math.sin(player.angle) * distance
      }) : [{ from, to }];
      const collided = wallHit || pieces.some(piece =>
        hasTrailCollision(player, piece.from, piece.to, radius, now));
      if (collided) {
        crashed.push(player);
        player.hitAt = now;
        continue;
      }

      player.x = nextX;
      player.y = nextY;
      const leaveTrail = !activeEffect(player, "invisible", now);
      pieces.forEach(piece => recordTrail(player, piece.from, piece.to, now, size, leaveTrail));
      player.totalDistance += distance;
      pieces.forEach(piece => processOrbCollisions(piece.from, piece.to, player, now));
    }

    crashed.forEach(player => { player.alive = false; });
    if (crashed.length) {
      const survivors = players.filter(player => player.alive);
      survivors.forEach(player => { player.score += crashed.length; });
    }

    if (now > nextOrbTime) {
      if (orbs.length < MAX_ORBS) spawnOrb();
      nextOrbTime = now + config.orbInterval;
    }
    players.forEach(player => {
      player.effects = player.effects.filter(effect => effect.expiresAt > now);
    });
    if (wallsExpireAt <= now) wallsExpireAt = 0;

    if (players.filter(player => player.alive).length <= 1) finishRound();
  }

  function scheduleTrailGap(player, afterDistance) {
    const cycle = TRAIL_CYCLE_AVERAGE * (1 - TRAIL_VARIATION + Math.random() * TRAIL_VARIATION * 2);
    player.nextGapLength = TRAIL_GAP_AVERAGE * (1 - TRAIL_VARIATION + Math.random() * TRAIL_VARIATION * 2);
    player.nextGapAt = afterDistance + cycle - player.nextGapLength;
  }

  function recordTrail(player, from, to, now, size, leaveTrail = true) {
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    if (distance === 0) return;
    let consumed = 0;
    while (consumed < distance) {
      const pathPosition = player.trailDistance + consumed;
      if (player.trailGapEnd !== null && pathPosition >= player.trailGapEnd) {
        scheduleTrailGap(player, player.trailGapEnd);
        player.trailGapEnd = null;
      }
      if (player.trailGapEnd === null && pathPosition >= player.nextGapAt) {
        player.trailGapEnd = player.nextGapAt + player.nextGapLength;
      }
      const inGap = player.trailGapEnd !== null;
      const boundary = inGap ? player.trailGapEnd : player.nextGapAt;
      const step = Math.min(distance - consumed, boundary - pathPosition);
      if (step <= 0) break;
      const startRatio = consumed / distance;
      const endRatio = (consumed + step) / distance;
      if (!inGap && leaveTrail) {
        player.trail.push({
          a: { x: from.x + (to.x - from.x) * startRatio, y: from.y + (to.y - from.y) * startRatio },
          b: { x: from.x + (to.x - from.x) * endRatio, y: from.y + (to.y - from.y) * endRatio },
          width: TRAIL_WIDTH * size,
          time: now
        });
      }
      consumed += step;
    }
    player.trailDistance += distance;
    if (player.trail.length > 12000) player.trail.splice(0, player.trail.length - 12000);
  }

  function splitWrappedPath(from, rawTo) {
    const dx = rawTo.x - from.x;
    const dy = rawTo.y - from.y;
    const events = [];
    if (rawTo.x < 0) events.push({ t: (0 - from.x) / dx, axis: "x", edge: 0, opposite: boardWidth });
    else if (rawTo.x >= boardWidth) events.push({ t: (boardWidth - from.x) / dx, axis: "x", edge: boardWidth, opposite: 0 });
    if (rawTo.y < 0) events.push({ t: (0 - from.y) / dy, axis: "y", edge: 0, opposite: boardHeight });
    else if (rawTo.y >= boardHeight) events.push({ t: (boardHeight - from.y) / dy, axis: "y", edge: boardHeight, opposite: 0 });
    events.sort((a, b) => a.t - b.t);
    if (!events.length) return [{ from, to: { x: rawTo.x, y: rawTo.y } }];

    const pieces = [];
    let current = { ...from };
    let offsetX = 0;
    let offsetY = 0;
    for (const crossing of events) {
      const point = {
        x: from.x + dx * crossing.t + offsetX,
        y: from.y + dy * crossing.t + offsetY
      };
      if (crossing.axis === "x") point.x = crossing.edge;
      else point.y = crossing.edge;
      pieces.push({ from: current, to: point });
      if (crossing.axis === "x") {
        offsetX += crossing.opposite - crossing.edge;
        current = { x: crossing.opposite, y: point.y };
      } else {
        offsetY += crossing.opposite - crossing.edge;
        current = { x: point.x, y: crossing.opposite };
      }
    }
    pieces.push({
      from: current,
      to: { x: rawTo.x + offsetX, y: rawTo.y + offsetY }
    });
    return pieces;
  }

  function finishRound() {
    roundState = "roundover";
    players.forEach(player => { player.alive = false; });
    const sorted = [...players].sort((a, b) => b.score - a.score);
    const lead = sorted[0].score - (sorted[1]?.score ?? 0);
    if (sorted[0].score >= targetScore && lead >= players.length) {
      roundState = "won";
      winner = sorted[0];
    } else winner = null;
    updateGameUi(true);
  }

  function hasMatchWinner() {
    return roundState === "won";
  }

  function returnToMenu() {
    roundState = "menu";
    elements.game.hidden = true;
    elements.menu.hidden = false;
    elements.themeButton.hidden = false;
    renderPlayerRows();
  }

  function drawBoard(now) {
    if (!context || !boardWidth || !boardHeight) return;
    const styles = getComputedStyle(document.documentElement);
    context.clearRect(0, 0, boardWidth, boardHeight);
    context.fillStyle = styles.getPropertyValue("--board").trim();
    context.fillRect(0, 0, boardWidth, boardHeight);
    drawGrid(context, boardWidth, boardHeight, styles.getPropertyValue("--board-grid").trim());

    const wallsRemoved = wallsExpireAt > now;
    const blinkingWalls = wallsRemoved && wallsExpireAt - now <= 1.5;
    if (!wallsRemoved || (blinkingWalls && Math.floor(now * 8) % 2 === 0)) {
      context.save();
      context.strokeStyle = styles.getPropertyValue("--line").trim();
      context.lineWidth = Math.max(2, 2 * config.boardSize);
      context.strokeRect(context.lineWidth / 2, context.lineWidth / 2,
        boardWidth - context.lineWidth, boardHeight - context.lineWidth);
      context.restore();
    }

    for (const orb of orbs) drawOrb(orb, now);
    for (const player of players) {
      for (const segment of player.trail) {
        context.beginPath();
        context.moveTo(segment.a.x, segment.a.y);
        context.lineTo(segment.b.x, segment.b.y);
        context.strokeStyle = player.color;
        context.lineWidth = segment.width;
        context.lineCap = "round";
        context.stroke();
      }
    }

    const showCountdown = roundState === "countdown";
    for (const player of players) {
      if (!player.alive) continue;
      drawHead(player, now);
      if (showCountdown) drawDirection(player);
    }
    if (showCountdown) drawCountdown(Math.ceil(countdown));
    else if (roundState === "paused") drawOverlay("PAUSED", "Press Space to resume");
    else if (roundState === "roundover") drawOverlay("ROUND OVER", "Press Space for the next round");
    else if (roundState === "won") drawOverlay("MATCH WON", `${winner?.name || ""} · Press Space for menu`);
  }

  function drawGrid(ctx, width, height, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    const spacing = 32 * config.boardSize;
    ctx.beginPath();
    for (let x = spacing; x < width; x += spacing) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = spacing; y < height; y += spacing) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawOrb(orb, now) {
    const colors = {
      green: "#58bf70", red: "#f05252", blue: "#4d91ed", mystery: "#c27bdb"
    };
    const color = colors[orb.category];
    const pulse = 1 + Math.sin(now * 5 + orb.x) * .08;
    context.save();
    context.shadowBlur = 17;
    context.shadowColor = color;
    context.fillStyle = color;
    context.beginPath();
    context.arc(orb.x, orb.y, ORB_RADIUS * pulse, 0, TAU);
    context.fill();
    context.shadowBlur = 0;
    context.fillStyle = "#fff";
    context.font = "700 11px ui-sans-serif, system-ui";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(orb.category === "mystery" ? "?" : "•", orb.x, orb.y + .5);
    context.restore();
  }

  function drawHead(player, now) {
    const crossExpiry = player.effects
      .filter(effect => effect.type === "crossWalls" && effect.expiresAt > now)
      .reduce((latest, effect) => Math.max(latest, effect.expiresAt), 0);
    const cross = crossExpiry > now;
    const blinkInterval = crossExpiry - now <= 1.5 ? .09 : .25;
    const visible = !cross || Math.floor(now / blinkInterval) % 2 === 0;
    if (!visible) return;
    const size = effectScale(player, "small", now, .72) * effectScale(player, "big", now, 1.42);
    context.save();
    context.translate(player.x, player.y);
    context.rotate(player.angle);
    context.beginPath();
    context.arc(0, 0, 5 * size, 0, TAU);
    context.fillStyle = activeEffect(player, "invisible", now) ? "#ffffff" : player.color;
    context.fill();
    context.lineWidth = 2;
    context.strokeStyle = activeEffect(player, "switch", now) ? "#ffffff" :
      activeEffect(player, "speedUp", now) ? "#ffe28a" :
      activeEffect(player, "slowDown", now) ? "#86d9ff" : player.color;
    context.stroke();
    context.restore();
  }

  function drawDirection(player) {
    const startX = player.x + Math.cos(player.angle) * 13;
    const startY = player.y + Math.sin(player.angle) * 13;
    const endX = player.x + Math.cos(player.angle) * 33;
    const endY = player.y + Math.sin(player.angle) * 33;
    context.save();
    context.strokeStyle = player.color;
    context.fillStyle = player.color;
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(startX, startY);
    context.lineTo(endX, endY);
    context.stroke();
    context.beginPath();
    context.moveTo(endX, endY);
    context.lineTo(endX - Math.cos(player.angle - .55) * 7, endY - Math.sin(player.angle - .55) * 7);
    context.lineTo(endX - Math.cos(player.angle + .55) * 7, endY - Math.sin(player.angle + .55) * 7);
    context.closePath();
    context.fill();
    context.restore();
  }

  function drawOverlay(title, subtitle) {
    context.save();
    context.fillStyle = "rgba(10,12,11,.42)";
    context.fillRect(0, 0, boardWidth, boardHeight);
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#fff";
    context.font = `600 ${Math.round(30 * config.boardSize)}px ui-sans-serif, system-ui`;
    context.fillText(title, boardWidth / 2, boardHeight / 2 - 11 * config.boardSize);
    context.fillStyle = "rgba(255,255,255,.76)";
    context.font = `${Math.round(13 * config.boardSize)}px ui-sans-serif, system-ui`;
    context.fillText(subtitle, boardWidth / 2, boardHeight / 2 + 19 * config.boardSize);
    context.restore();
  }

  function drawCountdown(number) {
    context.save();
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "rgba(255,255,255,.92)";
    context.shadowColor = "rgba(0,0,0,.7)";
    context.shadowBlur = 12 * config.boardSize;
    context.font = `600 ${Math.round(42 * config.boardSize)}px ui-sans-serif, system-ui`;
    context.fillText(String(number), boardWidth / 2, boardHeight / 2);
    context.restore();
  }

  function updateGameUi(force = false) {
    const now = performance.now() / 1000;
    if (!force && now - lastUiUpdate < .2) return;
    lastUiUpdate = now;
    elements.scoreList.replaceChildren();
    players.forEach(player => {
      const row = document.createElement("div");
      row.className = `score-row${player.alive ? " active" : roundState === "playing" || roundState === "countdown" ? " eliminated" : ""}`;
      row.style.setProperty("--player-color", player.color);
      const mark = document.createElement("span");
      mark.className = "score-mark";
      const name = document.createElement("span");
      name.textContent = player.name;
      const extras = document.createElement("span");
      extras.style.display = "flex";
      extras.style.alignItems = "center";
      extras.style.gap = "8px";
      const icons = document.createElement("span");
      icons.className = "effect-icons";
      const effects = [...new Set(player.effects.filter(effect => effect.expiresAt > now).map(effect => effect.type))];
      effects.forEach(type => {
        const badge = document.createElement("span");
        badge.className = "effect-badge";
        badge.title = `${type} · ${Math.max(1, Math.ceil(Math.max(...player.effects.filter(effect => effect.type === type).map(effect => effect.expiresAt)) - now))}s`;
        badge.textContent = EFFECT_ICONS[type] || "•";
        icons.append(badge);
      });
      const score = document.createElement("span");
      score.className = "score-value";
      score.textContent = String(player.score);
      extras.append(icons, score);
      row.append(mark, name, extras);
      elements.scoreList.append(row);
    });

    const status = roundState === "countdown" ? `Starting in ${Math.max(1, Math.ceil(countdown))}…` :
      roundState === "playing" ? "Space to pause" :
      roundState === "paused" ? "Game paused · Space to resume" :
      roundState === "roundover" ? "Round over · Space for next round" :
      roundState === "won" ? `${winner?.name || "A player"} wins · Space for menu` : "";
    elements.message.replaceChildren();
    const strong = document.createElement("strong");
    strong.textContent = status;
    elements.message.append(strong);
    const hint = document.createElement("span");
    hint.textContent = "Collect orbs for temporary effects.";
    elements.message.append(hint);
    document.getElementById("pause-button").textContent = roundState === "paused" ? "Resume" : "Pause";
  }

  const pressedKeys = new Set();
  function keyIsDown(key) {
    return pressedKeys.has(normalizePressedKey(key));
  }

  function normalizePressedKey(key) {
    return key.startsWith("Arrow") ? key : key.toLowerCase();
  }

  let nextOrbTime = 0;
  let winner = null;
  function animate(timestamp) {
    const now = timestamp / 1000;
    if (!lastFrame) lastFrame = timestamp;
    const dt = Math.min((timestamp - lastFrame) / 1000, .04);
    lastFrame = timestamp;

    if (roundState === "countdown") {
      countdown -= dt;
      if (countdown <= 0) {
        countdown = 0;
        roundState = "playing";
        nextOrbTime = now + config.orbInterval;
      }
    } else if (roundState === "playing") {
      updateGame(dt, now);
    }

    if (!elements.game.hidden) {
      drawBoard(now);
      updateGameUi();
    }
    requestAnimationFrame(animate);
  }

  function showToast(message) {
    elements.toast.textContent = message;
    elements.toast.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => elements.toast.classList.remove("visible"), 1800);
  }

  document.getElementById("advanced-toggle").addEventListener("click", event => {
    const expanded = elements.advanced.hidden;
    elements.advanced.hidden = !expanded;
    event.currentTarget.setAttribute("aria-expanded", String(expanded));
  });

  document.getElementById("start-button").addEventListener("click", startMatch);
  document.getElementById("reset-settings").addEventListener("click", () => {
    try {
      localStorage.clear();
    } catch (error) {
      console.warn("Could not clear saved settings.", error);
    }
    config = {
      keys: DEFAULT_KEYS.map(pair => [...pair]),
      joined: Array(6).fill(false),
      target: "",
      boardSize: DEFAULT_BOARD_SIZE,
      orbInterval: DEFAULT_ORB_INTERVAL,
      theme: "dark"
    };
    rebinding = null;
    elements.targetInput.value = "";
    elements.sizeInput.value = String(DEFAULT_BOARD_SIZE);
    elements.orbIntervalInput.value = String(DEFAULT_ORB_INTERVAL);
    applyTheme();
    renderPlayerRows();
    showToast("Settings reset.");
  });

  elements.themeButton.addEventListener("click", () => {
    config.theme = config.theme === "dark" ? "light" : "dark";
    applyTheme();
    saveSettings();
  });

  elements.targetInput.addEventListener("change", () => {
    const parsed = Number.parseInt(elements.targetInput.value, 10);
    config.target = Number.isFinite(parsed) && parsed > 0 ? String(Math.min(parsed, 999)) : "";
    elements.targetInput.value = config.target;
    saveSettings();
  });

  elements.sizeInput.addEventListener("change", () => {
    const value = Number(elements.sizeInput.value);
    if (Number.isFinite(value) && value >= MIN_BOARD_SIZE && value <= MAX_BOARD_SIZE) {
      config.boardSize = value;
      saveSettings();
    } else {
      elements.sizeInput.value = String(config.boardSize);
      showToast("Board size must be between 0.5× and 4×.");
    }
  });

  elements.orbIntervalInput.addEventListener("change", () => {
    const value = Number(elements.orbIntervalInput.value);
    if (Number.isFinite(value) && value >= MIN_ORB_INTERVAL && value <= MAX_ORB_INTERVAL) {
      config.orbInterval = value;
      saveSettings();
    } else {
      elements.orbIntervalInput.value = String(config.orbInterval);
      showToast("Power-up interval must be between 1 and 30 seconds.");
    }
  });

  document.getElementById("pause-button").addEventListener("click", () => {
    if (roundState === "paused") {
      roundState = "playing";
      lastFrame = performance.now();
    } else if (roundState === "playing" || roundState === "countdown") {
      roundState = "paused";
    }
    updateGameUi(true);
  });

  document.getElementById("menu-button").addEventListener("click", returnToMenu);

  window.addEventListener("keydown", event => {
    pressedKeys.add(normalizePressedKey(event.key));
    if (event.key.startsWith("Arrow") && config.keys.some(pair => pair.some(key => keyMatches(event.key, key)))) {
      event.preventDefault();
    }
    onKeyDown(event);
  });
  window.addEventListener("keyup", event => pressedKeys.delete(normalizePressedKey(event.key)));
  window.addEventListener("blur", () => pressedKeys.clear());
  window.addEventListener("resize", () => {
    if (!elements.game.hidden) drawBoard(performance.now() / 1000);
  });

  elements.targetInput.value = config.target;
  elements.sizeInput.value = String(config.boardSize);
  elements.orbIntervalInput.value = String(config.orbInterval);
  applyTheme();
  renderPlayerRows();
  requestAnimationFrame(animate);
})();
