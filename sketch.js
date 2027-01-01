var songOrder;
var gameLoaded = false;
var animsDisabled = false;   // used by anim.js

const MAX_TICKETS = 3;
const MAX_GAME_NAME = 30;
const MAX_PLAYER_NAME = 24;
const MAX_GENERATE = 200;
const DEFAULT_PRIZES = { line1: true, line2: true, line3: true, full1: true, full2: true, full3: true };
// faceless default picture for players added by the admin
const FACELESS = "data:image/svg+xml;utf8," + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
    '<rect width="64" height="64" fill="#3b4085"/>' +
    '<circle cx="32" cy="25" r="12" fill="#c9cdf0"/>' +
    '<path d="M10 64c3-15 13-21 22-21s19 6 22 21z" fill="#c9cdf0"/></svg>');

const $ = (id) => document.getElementById(id);
const gameRef = () => database.ref("Live_Game");
const ticketsRef = () => database.ref("Tickets");
const serverTime = () => firebase.database.ServerValue.TIMESTAMP;

// /Tickets has three fields:
//   unassigned  spare tickets, not yet used in any game
//   assigned    tickets in the current game (online or offline)
//   used        history: tickets from past games, never handed out again
const bucket = (name) => (pool[name] || {});
const unassignedPool = () => bucket("unassigned");
const assignedPool = () => bucket("assigned");

let game = null;
let pool = {};
let listening = false;
let onPageTwo = false;
let openView = null;           // { playerId, ticketId | null } for the ticket dialog
let countingDown = false;
const claimed = new Set();     // tickets handed out, before the pool catches up
const served = new Set();      // ticket requests already being handled
const codesInUse = new Set();  // every ticket code ever made

const gameName = (g) => (g && g.name) || "Musical Housie";
let openPrizeId = null;    // the prize whose pending completions are open

/* ---------- called by cloudFunctions.js ---------- */

function promptNewGame() {
    if (listening) return;
    showSetup("new-view", "Set up a new game");
}

// A game still in the lobby goes straight back to the lobby; only a started game asks to resume
function promptLoadGame(data) {
    if (listening) return;
    game = data;
    if (data.status === "lobby") return watchGame();
    $("resume-text").textContent =
        `${gameName(data)} is live, with ${(data.rigidCurrentSongIndex ?? -1) + 1} songs played so far.`;
    showSetup("resume-view", "Welcome back");
}

// The setup screen has no game listener, so it watches the spare pool on its own
let spareWatching = false;
function watchSpares() {
    if (spareWatching) return;
    spareWatching = true;
    ticketsRef().child("unassigned").on("value", (snap) => {
        const n = Object.values(snap.val() || {}).filter((t) => t && t.cells).length;
        $("unassigned-count").textContent = `${n} unassigned ticket${n === 1 ? "" : "s"} ready`;
    }, fail);
}

function showSetup(view, status) {
    ["resume-view", "new-view", "lobby-view"].forEach((id) => ($(id).hidden = id !== view));
    document.querySelector(".setup-row").hidden = view !== "new-view";
    if (view === "new-view") watchSpares();
    $("tickets-card").hidden = view !== "new-view";
    $("setup-status").textContent = status;
}

function fail(error) {
    console.error(error);
    alert(error.message || "Something went wrong.");
}

function newCode() {
    return String(Math.floor(100000 + Math.random() * 900000));
}

function shuffled(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

/* ---------- game create, watch, start, end ---------- */

function createNewGame() {
    const name = $("game-name").value.trim();
    if (!name) return alert("Give the game a name.");
    if (name.length > MAX_GAME_NAME) return alert(`The name can be at most ${MAX_GAME_NAME} characters.`);
    $("create-game-button").disabled = true;
    songOrder = chooseSongOrder();
    gameRef().set({
        code: newCode(),
        name,
        status: "lobby",
        createdAt: serverTime(),
        prizes: DEFAULT_PRIZES,
        rigidSongOrder: songOrder,
        rigidCurrentSongIndex: -1
    }).then(watchGame).catch(fail).finally(() => ($("create-game-button").disabled = false));
}

// Follow the live game and the ticket pool for the rest of the session
function watchGame() {
    if (listening) return;
    listening = true;
    ticketsRef().on("value", (snap) => {
        pool = snap.val() || {};
        rebuildCodes();
        serveRequests();
        $("unassigned-count").textContent = `${Object.keys(unassignedPool()).length} unassigned tickets ready`;
        render();
    }, fail);
    gameRef().on("value", (snap) => {
        if (!snap.exists()) {
            location.reload();
            return;
        }
        game = snap.val();
        serveRequests();
        if (game.status === "lobby") {
            showSetup("lobby-view", "Waiting for players");
        } else if (!gameLoaded) {
            loadGame(game);
        }
        render();
    }, fail);
}

function rebuildCodes() {
    codesInUse.clear();
    ["used", "assigned", "unassigned"].forEach((name) =>
        Object.values(bucket(name)).forEach((t) => t && t.code && codesInUse.add(t.code)));
}

function loadGame(data) {
    gameLoaded = true;
    readCount = logEntries().length;   // what was already there counts as read
    updateSongList(data);      // also shows the playing screen
    updateRecentList();
    render();
    fitSongName();
    fitSidebar();
}

/* ---------- the countdown before the game starts ---------- */

// 3, 2, 1, then "Begin" with the same flash a song uses (flash() from anim.js)
function playCountdown() {
    return new Promise((resolve) => {
        const overlay = $("countdown");
        const text = $("count-text");
        const show = (label) => {
            text.textContent = label;
            text.classList.remove("pop");
            void text.offsetWidth;          // restart the animation
            text.classList.add("pop");
        };
        $("pre-game-elts").hidden = true;   // the page behind is the flash's canvas
        document.body.classList.add("counting");   // hides the title while counting
        overlay.hidden = false;
        const steps = ["3", "2", "1"];
        let i = 0;
        const tick = () => {
            if (i < steps.length) {
                show(steps[i++]);
                setTimeout(tick, 1000);
                return;
            }
            show("Begin");
            if (!animsDisabled) flash(2, "red", "blue", 2000, 100, 0.4, 0.05);
            setTimeout(() => {
                overlay.hidden = true;
                document.body.classList.remove("counting");
                document.body.style.backgroundColor = "#010332";
                resolve();
            }, 2000);
        };
        tick();
    });
}

function startGame() {
    if (countingDown) return;
    const count = Object.keys(game.players || {}).length;
    if (!count && !confirm("Nobody has joined yet. Start anyway?")) return;
    countingDown = true;
    $("start-game-button").disabled = true;
    playCountdown()
        .then(() => {
            // pre-game marks are cleared, so the game starts with clean tickets
            const updates = { "Live_Game/status": "started" };
            playerList().forEach((p) => p.tickets.forEach((t) => (updates[`Tickets/assigned/${t.id}/marks`] = null)));
            return database.ref().update(updates);
        })
        .catch((e) => {
            $("pre-game-elts").hidden = false;
            fail(e);
        })
        .finally(() => {
            countingDown = false;
            $("start-game-button").disabled = false;
        });
}

function calledSongs() {
    return (game.rigidSongOrder || []).slice(0, (game.rigidCurrentSongIndex ?? -1) + 1);
}

/* ---------- ticket buckets ---------- */

// Two capital letters then two digits, e.g. KQ37. Unique across all tickets, ever.
function newTicketCode() {
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const pick = (s) => s[Math.floor(Math.random() * s.length)];
    let code;
    do {
        code = pick(letters) + pick(letters) + pick("0123456789") + pick("0123456789");
    } while (codesInUse.has(code));
    codesInUse.add(code);
    return code;
}

// Plans tickets for a player: spare tickets from "unassigned" first, new ones if none are left.
// Songs already called are pre-marked, so a mid-game ticket starts with them.
// Spare tickets not yet handed out. Online and offline players both draw from this pool.
const freeSpares = () => Object.entries(unassignedPool()).filter(([id, t]) => t && t.cells && !claimed.has(id));
const spareCount = () => freeSpares().length;

// Hands out up to `count` spare tickets. New tickets are never made while spares remain.
function planTickets(playerId, count, type) {
    const called = new Set(calledSongs());
    const free = freeSpares();
    const out = [];
    for (let i = 0; i < count && free.length; i++) {
        const [id, t] = free.shift();
        claimed.add(id);
        const marks = {};
        t.cells.forEach((n) => { if (n >= 0 && called.has(n)) marks[n] = true; });
        out.push({
            id,
            data: { code: t.code, cells: t.cells, type, marks, assignedAt: serverTime() }
        });
    }
    return out;
}

// Moves planned tickets from "unassigned" into "assigned"
function ticketWrites(plan) {
    const updates = {};
    plan.forEach(({ id, data }) => {
        updates[`Tickets/unassigned/${id}`] = null;
        updates[`Tickets/assigned/${id}`] = data;
    });
    return updates;
}

// Moves tickets out of "assigned" into "used". They are history from now on.
function retireWrites(ids) {
    const updates = {};
    ids.forEach((id) => {
        const data = assignedPool()[id];
        if (!data) return;
        updates[`Tickets/used/${id}`] = { ...data, usedAt: serverTime() };
        updates[`Tickets/assigned/${id}`] = null;
    });
    return updates;
}

function assignTickets(playerId, count, type) {
    const plan = planTickets(playerId, count, type);
    const updates = ticketWrites(plan);
    plan.forEach(({ id }) => (updates[`Live_Game/players/${playerId}/ticketIds/${id}`] = true));
    return database.ref().update(updates);
}

// Players ask for tickets under /Live_Game/ticketRequests; serve each once
function serveRequests() {
    if (!game) return;
    Object.entries(game.ticketRequests || {}).forEach(([requestId, request]) => {
        if (served.has(requestId)) return;
        const player = game.players?.[request.playerId];
        const requestRef = gameRef().child("ticketRequests/" + requestId);
        const have = Object.keys(player?.ticketIds || {}).length;
        const count = Math.min(Math.max(1, Number(request.count) || 1), MAX_TICKETS - have);
        if (!player?.name || count <= 0) {
            requestRef.remove().catch(fail);
            return;
        }
        const give = Math.min(count, spareCount());
        if (give <= 0) return;      // no spares yet: retried on the next change
        served.add(requestId);
        const rest = count - give;
        assignTickets(request.playerId, give, player.offline ? "offline" : "online")
            .then(() => {
                if (!rest) return requestRef.remove();
                // the rest of a partly served request waits as a new request, for spares to come
                const next = gameRef().child("ticketRequests").push().key;
                return gameRef().update({
                    [`ticketRequests/${requestId}`]: null,
                    [`ticketRequests/${next}`]: { playerId: request.playerId, count: rest, requestedAt: request.requestedAt || serverTime() }
                });
            })
            .catch((e) => { served.delete(requestId); fail(e); });
    });
}

function addTicket(playerId) {
    const player = playerList().find((p) => p.id === playerId);
    if (!player) return;
    if (player.tickets.length >= MAX_TICKETS) return alert(`${player.name} already has ${MAX_TICKETS} tickets.`);
    if (!spareCount()) return alert("No spare tickets left. Generate more on the start screen.");
    assignTickets(playerId, 1, player.offline ? "offline" : "online").catch(fail);
}

// A different ticket in place of this one. The old one goes to "used". Offline tickets cannot be refreshed.
function replaceTicket(playerId, ticketId) {
    const old = assignedPool()[ticketId];
    if (!old) return;
    if (old.type === "offline") return alert("Offline tickets cannot be refreshed.");
    const [fresh] = planTickets(playerId, 1, old.type);
    if (!fresh) return alert("No spare tickets left to swap in.");
    const updates = {
        ...retireWrites([ticketId]),
        ...ticketWrites([fresh]),
        [`Live_Game/players/${playerId}/ticketIds/${ticketId}`]: null,
        [`Live_Game/players/${playerId}/ticketIds/${fresh.id}`]: true
    };
    database.ref().update(updates).catch(fail);
}

// Takes the ticket out of the player's inventory; it goes to "used"
function deleteTicket(playerId, ticketId) {
    database.ref().update({
        ...retireWrites([ticketId]),
        [`Live_Game/players/${playerId}/ticketIds/${ticketId}`]: null
    }).catch(fail);
}

// Hands out the spare tickets with these codes, in the order they were typed
function planByCodes(playerId, codes, type) {
    const called = new Set(calledSongs());
    const free = freeSpares();
    const plan = [];
    const missing = [];
    codes.forEach((code) => {
        const hit = free.find(([id, t]) => t.code === code && !plan.some((p) => p.id === id));
        if (!hit) return missing.push(code);
        const [id, t] = hit;
        claimed.add(id);
        const marks = {};
        t.cells.forEach((n) => { if (n >= 0 && called.has(n)) marks[n] = true; });
        plan.push({ id, data: { code: t.code, cells: t.cells, type, marks, assignedAt: serverTime() } });
    });
    return { plan, missing };
}

// Players added by the admin: no phone, faceless picture, an offline ticket straight away
function addOfflinePlayer(name, count, codes) {
    const playerId = gameRef().child("players").push().key;
    let plan;
    if (codes && codes.length) {
        const found = planByCodes(playerId, codes, "offline");
        if (found.missing.length) {
            found.plan.forEach(({ id }) => claimed.delete(id));
            return Promise.reject(new Error(`Not spare tickets: ${found.missing.join(", ")}`));
        }
        plan = found.plan;
    } else {
        plan = planTickets(playerId, count, "offline");
    }
    if (plan.length < count) {
        plan.forEach(({ id }) => claimed.delete(id));
        return Promise.reject(new Error(`Only ${plan.length} spare ticket${plan.length === 1 ? "" : "s"} left.`));
    }
    const updates = ticketWrites(plan);
    const ticketIds = {};
    plan.forEach(({ id }) => (ticketIds[id] = true));
    updates[`Live_Game/players/${playerId}`] = {
        name, photo: FACELESS, joinedAt: serverTime(), ticketIds, offline: true, noDevice: true
    };
    return database.ref().update(updates).then(() => plan.map((p) => p.data.code));
}

// "Play Offline": the player's tickets become offline and the admin prints them
function setPlayOffline(playerId, on) {
    const player = playerList().find((p) => p.id === playerId);
    if (!player) return;
    const updates = { [`Live_Game/players/${playerId}/offline`]: on ? true : null };
    player.tickets.forEach((t) => (updates[`Tickets/assigned/${t.id}/type`] = on ? "offline" : "online"));
    database.ref().update(updates).catch(fail);
}

// Removing a player discards their tickets into "used"
function removePlayer(playerId) {
    const player = game.players?.[playerId];
    const ids = Object.keys(player?.ticketIds || {});
    database.ref().update({
        ...retireWrites(ids),
        [`Live_Game/players/${playerId}`]: null
    }).catch(fail);
}

// Ending a game sends every ticket still in play to "used"
function endGame(question) {
    if (!confirm(question)) return;
    const updates = { ...retireWrites(Object.keys(assignedPool())), "Live_Game": null };
    database.ref().update(updates).then(() => location.reload()).catch(fail);
}

function playerList() {
    return Object.entries((game && game.players) || {})
        .filter(([, p]) => p && p.name)
        .map(([id, p]) => ({
            id,
            name: p.name,
            photo: p.photo || "",
            joinedAt: p.joinedAt || 0,
            aided: !!p.aided,
            offline: !!p.offline,
            noDevice: !!p.noDevice,
            tickets: Object.keys(p.ticketIds || {})
                .filter((tid) => assignedPool()[tid] && assignedPool()[tid].cells)
                .map((tid) => ({ id: tid, ...assignedPool()[tid] }))
        }))
        .sort((a, b) => a.joinedAt - b.joinedAt);
}

// Generates the number of spare tickets asked for, then downloads all of them as JSON
function generateTickets(n) {
    // Read the pool fresh: the live listener only runs once a game is being watched
    return ticketsRef().child("unassigned").once("value").then((snap) => {
        const current = Object.entries(snap.val() || {}).filter(([, t]) => t && t.cells);
        const updates = {};
        let kept;
        if (n < current.length) {
            const order = shuffled(current);
            kept = order.slice(0, n);
            order.slice(n).forEach(([id]) => (updates[`Tickets/unassigned/${id}`] = null));
        } else {
            kept = current.slice();
            for (let i = current.length; i < n; i++) {
                const id = ticketsRef().child("unassigned").push().key;
                const data = { code: newTicketCode(), cells: makeTicket(songs.length), createdAt: serverTime() };
                updates[`Tickets/unassigned/${id}`] = data;
                kept.push([id, data]);
            }
        }
        const exported = kept.map(([id, t]) => ({ id, code: t.code, cells: t.cells }));
        return database.ref().update(updates).then(() => exported);
    });
}

function downloadJson(tickets) {
    const payload = {
        createdAt: new Date().toISOString(),
        count: tickets.length,
        tickets
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `unassigned-tickets-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/* ---------- drawing the admin UI ---------- */

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function button(text, className, action) {
    const node = el("button", "btn " + className, text);
    node.type = "button";
    node.onclick = action;
    return node;
}

function avatar(player) {
    if (/^(data:image\/|https:\/\/)/.test(player.photo)) {
        const img = el("img", "avatar");
        img.src = player.photo;
        img.alt = "";
        return img;
    }
    return el("span", "avatar", player.name.charAt(0).toUpperCase());
}

// Plain black and white. Version 10 (57 x 57 modules) instead of the smallest code, so the
// same square holds many more, finer squares. The 6-digit code fits easily.
const QR_VERSION = 10;
function drawQr(container, text, margin) {
    if (container.dataset.text === text) return;
    const qr = qrcode(QR_VERSION, "M");
    qr.addData(text);
    qr.make();
    container.innerHTML = qr.createSvgTag({ cellSize: 4, margin: margin ?? 8, scalable: true });
    container.dataset.text = text;
}

// A prize as one tile: the whole tile lights up when it is chosen. The description is the hover tooltip.
function prizeTile(prize, detail, onPick) {
    const on = !!(game.prizes && game.prizes[prize.id]);
    const tile = el("button", "prize-tile" + (on ? " on" : ""));
    tile.type = "button";
    tile.title = prize.hint;
    tile.setAttribute("aria-pressed", on);
    tile.append(el("span", "pt-name", prize.name));
    if (detail) tile.append(el("span", "pt-detail", detail));
    tile.onclick = onPick || (() => gameRef().child("prizes/" + prize.id).set(on ? null : true).catch(fail));
    return tile;
}

// one player: name, ticket codes under it, and the row actions
function playerRow(player) {
    const row = el("div", "player");
    const n = player.tickets.length;
    const text = el("span", "who");
    const chips = el("span", "chips");
    player.tickets.forEach((t) => {
        const chip = button(t.code, ticketDisabled(t) ? "chip out" : "chip", (e) => {
            e.stopPropagation();
            openTickets(player.id, t.id);
        });
        chip.title = t.type === "offline" ? "Offline ticket: show it" : "Show this ticket";
        chips.append(chip);
    });
    if (!n) chips.append(el("small", "", "Receiving ticket…"));
    text.append(el("b", "", player.name), chips);

    const aid = button(player.aided ? "Aided ✓" : "Aid", player.aided ? "primary small" : "ghost small",
        () => gameRef().child("players/" + player.id + "/aided").set(!player.aided ? true : null).catch(fail));
    aid.title = player.aided ? "Stop showing colour codes to this player" : "Let this player see the colour codes";

    const offline = button(player.offline ? "Offline ✓" : "Play Offline", player.offline ? "primary small" : "ghost small",
        () => setPlayOffline(player.id, !player.offline));
    offline.disabled = player.noDevice;
    offline.title = player.noDevice ? "Added offline: no phone" : "Their ticket is printed and handed over";

    const add = button("+ Ticket", "ghost small", () => addTicket(player.id));
    add.disabled = n >= MAX_TICKETS;
    add.title = n >= MAX_TICKETS ? `Maximum ${MAX_TICKETS} tickets` : "Add a ticket";
    const remove = button("✕", "ghost small", () => {
        if (confirm(`Remove ${player.name}? Their tickets go to used.`)) removePlayer(player.id);
    });
    remove.title = "Remove player";
    const acts = el("span", "acts");
    acts.append(aid, offline, add, remove);
    row.append(avatar(player), text, acts);

    // a click on the row itself opens all of the player's tickets
    row.tabIndex = 0;
    row.title = "Show all tickets";
    row.onclick = (e) => { if (!e.target.closest("button")) openTickets(player.id, null); };
    row.onkeydown = (e) => { if (e.key === "Enter" && e.target === row) openTickets(player.id, null); };
    return row;
}

function fill(id, nodes, emptyText) {
    const box = $(id);
    const top = box.scrollTop;
    box.replaceChildren(...(nodes.length ? nodes : [el("p", "muted", emptyText)]));
    box.scrollTop = top;
}

function render() {
    if (!game || !game.code) return;
    drawOpenTicket();

    const players = playerList();
    $("lobby-spare").textContent = spareCount();     // shown in the lobby and in-game
    const chosen = PRIZES.filter((p) => game.prizes && game.prizes[p.id]);
    $("lobby-name").textContent = gameName(game);

    if (game.status === "lobby") {
        drawQr($("lobby-qr"), game.code);
        $("lobby-code").textContent = game.code;
        $("lobby-player-count").textContent = players.length;
        $("lobby-prize-count").textContent = chosen.length;
        fill("lobby-prizes", PRIZES.map((prize) => prizeTile(prize)));
        fill("lobby-players", players.map(playerRow), "No one yet. Ask everyone to scan the code.");
        return;
    }

    drawQr($("game-qr"), game.code);
    $("game-code").textContent = game.code;
    if (!$("qr-overlay").hidden) drawQr($("qr-big"), game.code, 4);

    const tickets = players.flatMap((p) =>
        p.tickets.map((t) => ({ cells: t.cells, label: `${p.name} (${t.code})` })));
    const called = calledSongs();

    $("stat-name").textContent = gameName(game);
    $("stat-code").textContent = game.code;
    $("stat-players").textContent = players.length;
    $("stat-tickets").textContent = tickets.length;
    $("stat-spare").textContent = spareCount();
    $("stat-played").textContent = `${called.length} / ${songs.length}`;

    fill("admin-players", players.map(playerRow), "No players yet.");

    drawPrizes(players);
    checkNotices();
    drawLog();

    fill("admin-history",
        called.map((i, k) => {
            const li = el("li", "", songs[i] ? songs[i].name : "?");
            li.dataset.n = k + 1;      // counts up from the first song; the newest is at the top
            return li;
        }).reverse(),
        "Nothing played yet.");
}

/* ---------- prizes, decisions, the log and unread logs ---------- */

// the log is unread from the moment it grows until the admin leaves the log page
let readCount = null;    // how many log entries the admin has seen; set when the game loads
const logEntries = () => Object.values((game && game.log) || {});
const isUnread = (e) => e.kind !== "could";
const unreadCount = () => (readCount === null ? 0 : logEntries().slice(readCount).filter(isUnread).length);

// the song playing now, shown at the start of a log line
function songPrefix() {
    if (!rigidSongOrder || rigidCurrentSongIndex < 0) return "";
    const song = songs[rigidSongOrder[rigidCurrentSongIndex]];
    return song ? `${rigidCurrentSongIndex + 1}. ${song.name}: ` : "";
}

function prizeName(id) {
    const prize = PRIZES.find((p) => p.id === id);
    return prize ? prize.name : id;
}

// a ticket is out of the running once it has claimed any prize but Laddu
function ticketDisabled(ticket) {
    const claimed = Object.entries(ticket.won || {}).filter(([, w]) => w && w.outcome === "claimed").map(([id]) => id);
    return claimed.length > 0 && !(claimed.length === 1 && claimed[0] === "laddu");
}

// a prize can be claimed only while it is pending, and a disabled ticket cannot claim it unless it is Laddu
function canClaim(ticket, prizeId) {
    const w = ticket.won && ticket.won[prizeId];
    if (!w || w.outcome !== "pending") return false;
    return !ticketDisabled(ticket);
}

// one label per claimed ticket, so the same player can appear more than once
function claimedFor(players, prizeId) {
    return players.flatMap((p) => p.tickets
        .filter((t) => t.won && t.won[prizeId] && t.won[prizeId].outcome === "claimed")
        .map((t) => `${p.name} (${t.code})`));
}

function pendingFor(players, prizeId) {
    return players.flatMap((p) => p.tickets
        .filter((t) => t.won && t.won[prizeId] && t.won[prizeId].outcome === "pending")
        .map((t) => ({ player: p, ticket: t })));
}

// every log line is saved with the call it happened at
function logWrites(updates, lines) {
    lines.forEach(({ text, kind }) => {
        const key = gameRef().child("log").push().key;
        updates[`Live_Game/log/${key}`] = { text, kind, at: serverTime() };
    });
}

// Runs on every roll and records any prize this roll completes.
function checkCompletions() {
    if (!game || !game.players) return;
    const updates = {};
    const lines = [];

    const called = new Set(rigidSongOrder.slice(0, rigidCurrentSongIndex + 1));
    // a prize given at an earlier number is gone for good; claims are only possible at the number it was completed
    const prizeGiven = new Set();
    playerList().forEach((p) => p.tickets.forEach((t) => Object.entries(t.won || {}).forEach(([id, w]) => {
        if (w && w.outcome === "claimed") prizeGiven.add(id);
    })));
    const enabled = PRIZES.filter((p) => game.prizes && game.prizes[p.id]);
    // Full Houses are offered one at a time, in order: only the first one nobody has claimed yet
    const nextFull = enabled.find((p) => p.id.startsWith("full") && !prizeGiven.has(p.id));
    const open = enabled.filter((p) => !p.id.startsWith("full") || p === nextFull);

    playerList().forEach((player) => player.tickets.forEach((t) => {
        open.forEach((prize) => {
            if (t.won && t.won[prize.id]) return;
            if (!prize.won(t.cells, called)) return;
            const blocked = prizeGiven.has(prize.id) || ticketDisabled(t);
            updates[`Tickets/assigned/${t.id}/won/${prize.id}`] = {
                call: rigidCurrentSongIndex + 1,
                outcome: blocked ? "blocked" : "pending"
            };
            lines.push({
                text: `${songPrefix()}${player.name} ${blocked ? "could have won" : "completed"} ${prize.name} on Ticket #${t.code}`,
                kind: blocked ? "could" : "completed"
            });
        });
    }));
    if (!lines.length) return;
    logWrites(updates, lines);
    database.ref().update(updates).catch(fail);
}

// Writes each notice once: no playable tickets left, and every prize given out.
// Notices are logged in bright yellow and count as unread, so Roll Next waits until they are seen.
function checkNotices() {
    if (!game || !game.players) return;
    const players = playerList();
    const tickets = players.flatMap((p) => p.tickets);
    const seen = (kind) => logEntries().some((e) => e.kind === kind);
    const lines = [];
    if (tickets.length && tickets.every((t) => ticketDisabled(t)) && !seen("notice-tickets")) {
        lines.push({ text: "All tickets have won a prize. No playable tickets left.", kind: "notice-tickets" });
    }
    const enabled = PRIZES.filter((p) => game.prizes && game.prizes[p.id]);
    if (enabled.length && enabled.every((p) => claimedFor(players, p.id).length) && !seen("notice-prizes")) {
        lines.push({ text: "All prizes have been distributed.", kind: "notice-prizes" });
    }
    if (!lines.length) return;
    const updates = {};
    logWrites(updates, lines);
    database.ref().update(updates).catch(fail);
}

// Claimed, Missed or Ignored. Each decision is final for that player, ticket and prize.
function decide(ticketId, prizeId, outcome) {
    const ticket = assignedPool()[ticketId];
    const w = ticket && ticket.won && ticket.won[prizeId];
    if (!w || w.outcome !== "pending") return;
    const player = playerList().find((p) => p.tickets.some((t) => t.id === ticketId));
    const name = player ? player.name : "Player";
    const prize = PRIZES.find((p) => p.id === prizeId);
    if (outcome === "claimed" && !canClaim(ticket, prizeId)) {
        return alert(`${name} can no longer claim ${prize.name}.`);
    }
    const updates = { [`Tickets/assigned/${ticketId}/won/${prizeId}/outcome`]: outcome };
    const lines = [{ text: `${songPrefix()}${name} ${outcome} ${prize.name} on Ticket #${ticket.code}`, kind: outcome }];
    if (outcome === "claimed") {
        const after = { ...(ticket.won || {}), [prizeId]: { ...w, outcome } };
        if (ticketDisabled({ won: after })) {
            lines.push({ text: `${songPrefix()}${name} cannot win with Ticket #${ticket.code} anymore`, kind: "info" });
            // pending prizes on this ticket at this call can no longer be claimed
            Object.entries(after).forEach(([id, x]) => {
                if (!x || x.outcome !== "pending") return;
                updates[`Tickets/assigned/${ticketId}/won/${id}/outcome`] = "blocked";
                lines.push({ text: `${songPrefix()}${name} could have won ${prizeName(id)} on Ticket #${ticket.code}`, kind: "could" });
            });
        } else {
            lines.push({ text: `${songPrefix()}${name} can continue to play with all their tickets`, kind: "info" });
        }
    }
    logWrites(updates, lines);
    database.ref().update(updates).catch(fail);
}

// the three choices under an open prize; nothing is shown when nobody is waiting
function decisionList(players, prize) {
    const pending = pendingFor(players, prize.id);
    if (!pending.length) return null;
    const box = el("div", "prize-options");
    pending.forEach(({ player, ticket }) => {
        const row = el("div", "option-row");
        row.append(el("b", "", `${player.name} · ${ticket.code}`));
        const ok = canClaim(ticket, prize.id);
        [["claimed", "Claimed", "primary"], ["missed", "Missed", "ghost"], ["ignored", "Ignored", "ghost"]]
            .forEach(([outcome, label, style]) => {
                const b = button(label, `${style} small`, () => decide(ticket.id, prize.id, outcome));
                if (outcome === "claimed" && !ok) {
                    b.disabled = true;
                    b.title = "This ticket already claimed another prize";
                }
                row.append(b);
            });
        box.append(row);
    });
    return box;
}

function drawPrizes(players) {
    fill("admin-prizes", PRIZES.map((prize) => {
        const on = !!(game.prizes && game.prizes[prize.id]);
        if (!on) return prizeTile(prize, "");          // off: tap to turn it on
        const winners = claimedFor(players, prize.id);
        const waiting = pendingFor(players, prize.id).length;
        const detail = winners.length ? `🏆 ${winners.join(", ")}`
            : waiting ? `${waiting} to decide` : "Not won yet";
        const open = openPrizeId === prize.id;
        const tile = prizeTile(prize, detail, () => {
            openPrizeId = open ? null : prize.id;
            render();
        });
        if (winners.length) tile.classList.add("won");
        if (waiting) tile.classList.add("pending");
        const wrap = el("div", "prize-wrap" + (open ? " open" : ""));
        wrap.append(tile);
        const options = open ? decisionList(players, prize) : null;
        if (options) wrap.append(options);
        return wrap;
    }), "");
}

// the log in order, with a divider above the first unread line
function drawLog() {
    const entries = logEntries();
    const seen = readCount === null ? entries.length : Math.min(readCount, entries.length);
    const items = [];
    entries.forEach((e, i) => {
        if (i === seen && seen < entries.length) items.push(el("li", "log-divider", "------ Unread ------"));
        items.push(el("li", "log-" + (e.kind || "info"), e.text));
    });
    fill("admin-log", items, "Nothing logged yet.");
    drawUnread();
}

// undecided prizes: completions still waiting for Claimed, Missed or Ignored
const undecidedCount = () => Object.values(assignedPool()).reduce((sum, t) =>
    sum + Object.values(t.won || {}).filter((w) => w && w.outcome === "pending").length, 0);

// roll is held while logs are unread or any prize is undecided
const rollBlocked = () => unreadCount() > 0 || undecidedCount() > 0;

// unread logs: a pill on the game page, and both roll buttons wait for the gate above
function drawUnread() {
    const n = unreadCount();
    const pill = $("new-logs");
    pill.hidden = !n || onPageTwo;
    pill.textContent = n === 1 ? "New Log" : "New Logs";
    const allCalled = !!game && (game.rigidCurrentSongIndex ?? -1) + 1 >= songs.length;
    const stop = allCalled || rollBlocked();
    $("admin-next").disabled = stop;
    $("roll-next-track").disabled = stop;
}

// the logs count as read once the admin leaves the log page
function markLogsRead() {
    readCount = logEntries().length;
    drawLog();
}

// open = the log card is showing and the prize card is folded away
function setLogOpen(open) {
    $("prize-outer").classList.toggle("collapsed", open);
    $("prize-toggle").setAttribute("aria-expanded", String(!open));
    $("prize-toggle").setAttribute("aria-label", open ? "Show prizes" : "Show log");
}

// put the first unread line in the middle of the log card
function scrollToUnread() {
    const box = $("log-scroll");
    const divider = box.querySelector(".log-divider");
    box.scrollTop = divider ? divider.offsetTop - box.clientHeight / 2 : box.scrollHeight;
}

/* ---------- ticket dialog ---------- */

// Opens one player's tickets: all of them, or only the one that was clicked
function openTickets(playerId, ticketId) {
    openView = { playerId, ticketId };
    drawOpenTicket();
    if (openView && !$("ticket-dialog").open) $("ticket-dialog").showModal();
}

// Redrawn on every change, so marks and tickets stay live while the dialog is open
function drawOpenTicket() {
    if (!openView) return;
    const player = playerList().find((p) => p.id === openView.playerId);
    if (!player) {
        openView = null;
        if ($("ticket-dialog").open) $("ticket-dialog").close();
        return;
    }
    let shown = openView.ticketId ? player.tickets.filter((t) => t.id === openView.ticketId) : player.tickets;
    if (openView.ticketId && !shown.length) {        // that ticket was binned or refreshed
        openView.ticketId = null;
        shown = player.tickets;
    }
    $("ticket-owner").textContent = `${player.name} · ${openView.ticketId ? shown[0].code : "all tickets"}`;
    const called = new Set(calledSongs());
    fill("ticket-list", shown.map((t) => ticketBox(player, t, called)), "No tickets.");
}

function ticketBox(player, t, called) {
    const marks = t.marks || {};
    let correct = 0, wrong = 0, missed = 0;
    const box = el("div", "ticket-box");

    const head = el("div", "ticket-head");
    const stat = el("span", "", "");
    const actions = el("div", "row");
    if (t.type === "offline") {
        actions.append(el("span", "tag", "offline"));
    } else {
        const refresh = button("↻ Refresh", "ghost small", () => {
            if (confirm(`Give ${player.name} a different ticket instead of ${t.code}?`)) replaceTicket(player.id, t.id);
        });
        refresh.title = "Assign a different ticket";
        actions.append(refresh);
    }
    const bin = button("🗑 Delete", "ghost small", () => {
        if (confirm(`Delete ticket ${t.code} from ${player.name}? It goes to used.`)) deleteTicket(player.id, t.id);
    });
    bin.title = "Remove this ticket from their inventory";
    actions.append(bin);
    head.append(el("b", "", t.code), stat, actions);

    const grid = el("div", "ticket");
    const offline = t.type === "offline";
    t.cells.forEach((n) => {
        if (n < 0) return grid.append(el("div", "blank", t.code));
        const isMarked = !!marks[n], isCalled = called.has(n);
        let cls = "";
        if (offline) {
            // a printed ticket: we cannot see what was marked, so every called song is just light green
            if (isCalled) cls = "called";
        } else if (isMarked && isCalled) { cls = "correct"; correct++; }
        else if (isMarked) { cls = "wrong"; wrong++; }
        else if (isCalled) { cls = "missed"; missed++; }
        grid.append(el("div", cls, songs[n] ? songs[n].name : "?"));
    });
    if (!offline) stat.textContent = `${correct} correct · ${wrong} wrong · ${missed} missed`;
    box.append(head, grid);
    return box;
}

/* ---------- add an offline player ---------- */

function openAddDialog() {
    $("add-name").value = "";
    $("add-manual").value = "";
    document.querySelector('input[name="add-count"][value="1"]').checked = true;
    $("add-ask").hidden = false;
    $("add-done").hidden = true;
    $("add-dialog").showModal();
    $("add-name").focus();
}

function submitAdd() {
    const name = $("add-name").value.trim();
    if (!name) return alert("Enter the player's name.");
    if (name.length > MAX_PLAYER_NAME) return alert(`The name can be at most ${MAX_PLAYER_NAME} characters.`);
    const picked = document.querySelector('input[name="add-count"]:checked');
    const typed = $("add-manual").value.split(/[\s,]+/).map((c) => c.trim().toUpperCase()).filter(Boolean);
    if (typed.length > MAX_TICKETS) return alert(`At most ${MAX_TICKETS} tickets for one player.`);
    const count = typed.length || Math.min(MAX_TICKETS, Math.max(1, Number(picked && picked.value) || 1));
    $("add-submit").disabled = true;
    addOfflinePlayer(name, count, typed).then((codes) => {
        $("add-ask").hidden = true;
        $("add-done").hidden = false;
        $("add-done-text").textContent =
            `${name} is in the game with ${codes.length} offline ticket${codes.length > 1 ? "s" : ""}. Ticket codes:`;
        $("add-codes").replaceChildren(...codes.map((c) => el("span", "code-chip big", c)));
    }).catch(fail).finally(() => ($("add-submit").disabled = false));
}

/* ---------- QR code: click to enlarge, click again to make smaller ---------- */

// Pre-game: the prize column folds away and the QR grows into its place
$("lobby-qr").onclick = () => $("lobby-view").classList.toggle("qr-expanded");

// In-game: full-screen overlay
function openQrOverlay() {
    if (!game) return;
    drawQr($("qr-big"), game.code, 4);
    $("qr-big-code").textContent = game.code;
    $("qr-overlay").hidden = false;
}
function closeQrOverlay() {
    $("qr-overlay").hidden = true;
}
$("qr-card").onclick = openQrOverlay;
$("qr-big").onclick = closeQrOverlay;
$("qr-overlay").onclick = (e) => { if (e.target.id === "qr-overlay") closeQrOverlay(); };

/* ---------- two pages, one screen ---------- */

function showPage(two) {
    if (!two && onPageTwo && unreadCount()) markLogsRead();   // leaving the logs: they count as read
    if (two && unreadCount()) setLogOpen(true);                // new logs: open them, fold the prizes
    onPageTwo = two;
    $("admin-page").inert = !two;
    $("song-container").inert = two;
    drawUnread();
    if (two) setTimeout(scrollToUnread, 480);   // after the card has finished opening
    window.scrollTo({ top: two ? $("admin-page").offsetTop : 0, behavior: "smooth" });
}

/* ---------- sizing ---------- */

function pageTop(node) {
    let y = 0;
    for (; node; node = node.offsetParent) y += node.offsetTop;
    return y;
}

// The QR takes whatever height is left in the right column. Only if the column
// still does not fit (small screens) is it scaled down as a whole.
function fitSidebar() {
    const side = $("song-container");
    const card = $("qr-card");
    if (!side.offsetHeight || !$("animation-container").hidden) return;

    const chrome = card.offsetHeight - $("game-qr").offsetHeight;
    const room = window.innerHeight - pageTop(card) - chrome - 56;   // leaves room for the arrow
    $("game-qr").style.width = $("game-qr").style.height =
        Math.round(Math.max(110, Math.min(230, room))) + "px";

    const scale = Math.min(1,
        (window.innerHeight - side.offsetTop - 4) / side.offsetHeight,
        (document.documentElement.clientWidth - side.offsetLeft - 4) / side.offsetWidth);
    side.style.transformOrigin = "top left";
    side.style.transform = scale < 1 ? `scale(${scale})` : "";
}

// The card keeps its normal width and the title shrinks to fit inside it,
// wrapping only if it is very long.
fitSongName = function () {
    const title = $("current-song-name");
    const card = title.parentElement;
    if (!card.clientWidth) return;

    title.style.display = "none";     // measure the card without the title
    const style = getComputedStyle(card);
    const width = card.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    title.style.display = "";

    Object.assign(title.style, {
        width: width + "px", margin: "0 auto", whiteSpace: "nowrap",
        overflowWrap: "normal", wordBreak: "normal", lineHeight: "1.05"
    });
    let size = 36;
    title.style.fontSize = size + "px";
    while (title.scrollWidth > title.clientWidth && size > 20) {
        title.style.fontSize = --size + "px";
    }
    if (title.scrollWidth > title.clientWidth) {
        title.style.whiteSpace = "normal";
        title.style.overflowWrap = "anywhere";
        size = 28;
        title.style.fontSize = size + "px";
        const tooBig = () => title.offsetHeight > size * 2.2;   // two lines at most
        while (tooBig() && size > 14) title.style.fontSize = --size + "px";
    }
};

/* ---------- wiring ---------- */

$("create-game-button").onclick = createNewGame;
$("generate-tickets-button").onclick = () => {
    const n = Math.floor(Number($("ticket-count").value));
    if (!(n >= 1 && n <= MAX_GENERATE)) return alert(`Enter a number of tickets from 1 to ${MAX_GENERATE}.`);
    $("generate-tickets-button").disabled = true;
    generateTickets(n)
        .then((tickets) => { downloadJson(tickets); })
        .catch(fail)
        .finally(() => ($("generate-tickets-button").disabled = false));
};
$("load-game-button").onclick = watchGame;
$("discard-game-button").onclick = () => endGame("Discard the live game? Players will be lost and their tickets go to used.");
$("start-game-button").onclick = startGame;
$("cancel-game-button").onclick = () => endGame("Cancel this game?");
$("could-toggle").onchange = (e) => $("admin-log").classList.toggle("hide-could", !e.target.checked);
$("lobby-add-player").onclick = openAddDialog;
$("add-player-button").onclick = openAddDialog;
$("add-submit").onclick = submitAdd;
$("add-cancel").onclick = () => $("add-dialog").close();
$("add-close").onclick = () => $("add-dialog").close();
$("admin-next").onclick = () => { showPage(false); playNextSong(); };
$("admin-play").onclick = togglePlayPause;
$("anim-toggle").onchange = (e) => (animsDisabled = !e.target.checked);
$("ticket-dialog").addEventListener("close", () => (openView = null));
$("scroll-down").onclick = () => showPage(true);
$("scroll-up").onclick = () => showPage(false);
$("prize-toggle").onclick = () => setLogOpen(!$("prize-outer").classList.contains("collapsed"));
$("new-logs").onclick = () => showPage(true);

// One mouse-wheel notch moves between the two pages
let wheelLockUntil = 0;
window.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaY) < 4) return;
    if ($("in-game-elts").hidden) return;
    if ($("ticket-dialog").open || $("add-dialog").open || !$("qr-overlay").hidden || !$("countdown").hidden) return;
    const now = Date.now();
    if (now < wheelLockUntil) return;
    wheelLockUntil = now + 700;
    showPage(e.deltaY > 0);
}, { passive: true });

history.scrollRestoration = "manual";
window.addEventListener("resize", () => {
    fitSidebar();
    window.scrollTo(0, onPageTwo ? $("admin-page").offsetTop : 0);
});
window.addEventListener("load", () => {
    const observer = new ResizeObserver(() => requestAnimationFrame(fitSidebar));
    observer.observe($("song-container"));
    // the title can only be measured once the card is visible (e.g. after flashing)
    new ResizeObserver(() => requestAnimationFrame(fitSongName)).observe($("song-container-main"));
});
