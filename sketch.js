var songOrder;
var gameLoaded = false;
var animsDisabled = false;

const MAX_TICKETS = 3;
const MAX_GAME_NAME = 30;
const MAX_PLAYER_NAME = 24;
const DEFAULT_PRIZES = { line1: true, line2: true, line3: true, full: true };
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

let game = null;               // /Live_Game
let pool = {};                 // /Tickets: every ticket ever made, kept for good
let listening = false;
let onPageTwo = false;
let openView = null;           // { playerId, ticketId | null } for the ticket dialog
const claimed = new Set();     // tickets handed out, before the pool catches up
const served = new Set();      // ticket requests already being handled
const codesInUse = new Set();  // ticket codes, so no two tickets share one

const gameName = (g) => (g && g.name) || "Musical Housie";

/* ---------- called by cloudFunctions.js ---------- */

function promptNewGame() {
    if (listening) return;
    showSetup("new-view", "Set up a new game");
}

// A game still in the lobby goes straight to setup; only a started game asks to resume
function promptLoadGame(data) {
    if (listening) return;
    game = data;
    if (data.status === "lobby") return watchGame();
    $("resume-text").textContent =
        `${gameName(data)} is live, with ${(data.rigidCurrentSongIndex ?? -1) + 1} songs played so far.`;
    showSetup("resume-view", "Welcome back");
}

function showSetup(view, status) {
    ["resume-view", "new-view", "lobby-view"].forEach((id) => ($(id).hidden = id !== view));
    $("setup-status").textContent = status;
}

function fail(error) {
    console.error(error);
    alert(error.message || "Something went wrong.");
}

function newCode() {
    return String(Math.floor(100000 + Math.random() * 900000));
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
        codesInUse.clear();
        Object.values(pool).forEach((t) => t && t.code && codesInUse.add(t.code));
        serveRequests();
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

function loadGame(data) {
    gameLoaded = true;
    updateSongList(data);      // also shows the playing screen
    updateRecentList();
    render();
    fitSongName();
    fitSidebar();
}

// Starting clears every pre-game mark, so players begin the game with a clean ticket
function startGame() {
    const count = Object.keys(game.players || {}).length;
    if (!count && !confirm("Nobody has joined yet. Start anyway?")) return;
    const updates = { "Live_Game/status": "started" };
    playerList().forEach((p) => p.tickets.forEach((t) => (updates[`Tickets/${t.id}/marks`] = null)));
    database.ref().update(updates).catch(fail);
}

function endGame(question) {
    if (!confirm(question)) return;
    gameRef().remove().then(() => location.reload()).catch(fail);
}

function calledSongs() {
    return (game.rigidSongOrder || []).slice(0, (game.rigidCurrentSongIndex ?? -1) + 1);
}

/* ---------- tickets ---------- */

// Two capital letters then two digits, e.g. KQ37. Unique across all tickets.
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

// Plans `count` tickets for a player: spare tickets from the pool first, a new one
// otherwise. Songs already called are pre-marked, so a mid-game ticket starts with them.
function planTickets(playerId, count) {
    const called = new Set(calledSongs());
    const free = Object.entries(pool).filter(([id, t]) => t && t.assigned === false && !t.voided && !claimed.has(id));
    const out = [];
    for (let i = 0; i < count; i++) {
        let id, t;
        if (free.length) {
            [id, t] = free.shift();
        } else {
            id = ticketsRef().push().key;
            t = { code: newTicketCode(), cells: makeTicket(songs.length) };
        }
        claimed.add(id);
        const marks = {};
        t.cells.forEach((n) => { if (n >= 0 && called.has(n)) marks[n] = true; });
        out.push({ id, data: { code: t.code, cells: t.cells, assigned: playerId, marks, createdAt: serverTime() } });
    }
    return out;
}

function assignTickets(playerId, count) {
    const updates = {};
    planTickets(playerId, count).forEach(({ id, data }) => {
        updates[`Tickets/${id}`] = data;
        updates[`Live_Game/players/${playerId}/ticketIds/${id}`] = true;
    });
    return database.ref().update(updates);
}

// Players ask for tickets under /Live_Game/ticketRequests; serve each once
function serveRequests() {
    if (!game) return;
    Object.entries(game.ticketRequests || {}).forEach(([requestId, request]) => {
        if (served.has(requestId)) return;
        served.add(requestId);
        const player = game.players?.[request.playerId];
        const requestRef = gameRef().child("ticketRequests/" + requestId);
        const have = Object.keys(player?.ticketIds || {}).length;
        const count = Math.min(Math.max(1, Number(request.count) || 1), MAX_TICKETS - have);
        if (!player?.name || count <= 0) {
            requestRef.remove().catch(fail);
            return;
        }
        assignTickets(request.playerId, count)
            .then(() => requestRef.remove())
            .catch((e) => { served.delete(requestId); fail(e); });
    });
}

function addTicket(playerId) {
    const player = playerList().find((p) => p.id === playerId);
    if (!player) return;
    if (player.tickets.length >= MAX_TICKETS) return alert(`${player.name} already has ${MAX_TICKETS} tickets.`);
    assignTickets(playerId, 1).catch(fail);
}

// Gives a different ticket in place of this one. The old one is voided, never reused.
function replaceTicket(playerId, ticketId) {
    const [fresh] = planTickets(playerId, 1);
    const updates = {
        [`Tickets/${ticketId}/voided`]: true,
        [`Live_Game/players/${playerId}/ticketIds/${ticketId}`]: null,
        [`Tickets/${fresh.id}`]: fresh.data,
        [`Live_Game/players/${playerId}/ticketIds/${fresh.id}`]: true
    };
    return database.ref().update(updates).catch(fail);
}

// Takes the ticket out of the player's inventory. It stays in /Tickets forever.
function deleteTicket(playerId, ticketId) {
    database.ref().update({
        [`Tickets/${ticketId}/voided`]: true,
        [`Live_Game/players/${playerId}/ticketIds/${ticketId}`]: null
    }).catch(fail);
}

// Players added by the admin: no phone needed, faceless picture, tickets straight away
function addPlayerManually(name, count) {
    const playerId = gameRef().child("players").push().key;
    const plan = planTickets(playerId, count);
    const updates = {};
    const ticketIds = {};
    plan.forEach(({ id, data }) => {
        updates[`Tickets/${id}`] = data;
        ticketIds[id] = true;
    });
    updates[`Live_Game/players/${playerId}`] = { name, photo: FACELESS, joinedAt: serverTime(), ticketIds };
    return database.ref().update(updates).then(() => plan.map((p) => p.data.code));
}

// Aided players see the colour codes for missed and wrong songs; unaided players see green only
function setAid(playerId, on) {
    gameRef().child("players/" + playerId + "/aided").set(on ? true : null).catch(fail);
}

function removePlayer(playerId) {
    // the player goes; their tickets stay in /Tickets for good
    gameRef().child("players/" + playerId).remove().catch(fail);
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
            tickets: Object.keys(p.ticketIds || {})
                .filter((tid) => pool[tid] && pool[tid].cells && !pool[tid].voided)
                .map((tid) => ({ id: tid, ...pool[tid] }))
        }))
        .sort((a, b) => a.joinedAt - b.joinedAt);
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

function drawQr(container, text) {
    if (container.dataset.text === text) return;
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    container.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
    container.dataset.text = text;
}

function prizeToggle(prize) {
    const label = el("label", "prize");
    const box = el("input");
    box.type = "checkbox";
    box.checked = !!(game.prizes && game.prizes[prize.id]);
    box.onchange = () => gameRef().child("prizes/" + prize.id).set(box.checked || null).catch(fail);
    const text = el("span");
    text.append(el("b", "", prize.name), el("small", "", prize.hint));
    label.append(box, text);
    return label;
}

// one player: name, ticket buttons under it, and the row actions
function playerRow(player) {
    const row = el("div", "player");
    const n = player.tickets.length;
    const text = el("span", "who");
    const chips = el("span", "chips");
    player.tickets.forEach((t) => {
        const chip = button(t.code, "chip", (e) => {
            e.stopPropagation();
            openTickets(player.id, t.id);
        });
        chip.title = "Show this ticket";
        chips.append(chip);
    });
    if (!n) chips.append(el("small", "", "Receiving ticket…"));
    text.append(el("b", "", player.name), chips);
    const aid = button(player.aided ? "Aided ✓" : "Aid", player.aided ? "primary small" : "ghost small", () => setAid(player.id, !player.aided));
    aid.title = player.aided ? "Stop showing colour codes to this player" : "Let this player see the colour codes";
    const add = button("+ Ticket", "ghost small", () => addTicket(player.id));
    add.disabled = n >= MAX_TICKETS;
    add.title = n >= MAX_TICKETS ? `Maximum ${MAX_TICKETS} tickets` : "Add a ticket";
    const remove = button("✕", "ghost small", () => {
        if (confirm(`Remove ${player.name}? Their tickets are kept.`)) removePlayer(player.id);
    });
    remove.title = "Remove player";
    row.append(avatar(player), text, aid, add, remove);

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
    const chosen = PRIZES.filter((p) => game.prizes && game.prizes[p.id]);
    $("lobby-name").textContent = gameName(game);

    if (game.status === "lobby") {
        drawQr($("lobby-qr"), game.code);
        $("lobby-code").textContent = game.code;
        $("lobby-player-count").textContent = players.length;
        $("lobby-prize-count").textContent = chosen.length;
        fill("lobby-prizes", PRIZES.map(prizeToggle));
        fill("lobby-players", players.map(playerRow), "No one yet. Ask everyone to scan the code.");
        return;
    }

    drawQr($("game-qr"), game.code);
    $("game-code").textContent = game.code;
    if ($("qr-overlay").hidden === false) drawQr($("qr-big"), game.code);

    const tickets = players.flatMap((p) =>
        p.tickets.map((t) => ({ cells: t.cells, label: `${p.name} (${t.code})` })));
    const called = calledSongs();

    $("stat-name").textContent = gameName(game);
    $("stat-code").textContent = game.code;
    $("stat-players").textContent = players.length;
    $("stat-tickets").textContent = tickets.length;
    $("stat-played").textContent = `${called.length} / ${songs.length}`;

    fill("admin-players", players.map(playerRow), "No players yet.");

    fill("admin-prizes", PRIZES.map((prize) => {
        const box = el("div", "prize-row");
        box.append(prizeToggle(prize));
        if (chosen.includes(prize)) {
            const result = findWinners(prize, tickets, called);
            box.append(el("p", result ? "winner" : "muted",
                result
                    ? `🏆 ${result.winners.map((w) => w.label).join(", ")} — song ${result.call}`
                    : "Not won yet"));
        }
        return box;
    }));

    fill("admin-history",
        called.slice().reverse().map((i) => el("li", "", songs[i] ? songs[i].name : "?")),
        "Nothing played yet.");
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
    const refresh = button("↻ Refresh", "ghost small", () => {
        if (confirm(`Give ${player.name} a different ticket instead of ${t.code}?`)) replaceTicket(player.id, t.id);
    });
    refresh.title = "Assign a different ticket";
    const bin = button("🗑 Delete", "ghost small", () => {
        if (confirm(`Delete ticket ${t.code} from ${player.name}?`)) deleteTicket(player.id, t.id);
    });
    bin.title = "Remove this ticket from their inventory";
    actions.append(refresh, bin);
    head.append(el("b", "", t.code), stat, actions);

    const grid = el("div", "ticket");
    t.cells.forEach((n) => {
        if (n < 0) return grid.append(el("div", "blank", t.code));
        const isMarked = !!marks[n], isCalled = called.has(n);
        let cls = "";
        if (isMarked && isCalled) { cls = "correct"; correct++; }
        else if (isMarked) { cls = "wrong"; wrong++; }
        else if (isCalled) { cls = "missed"; missed++; }
        grid.append(el("div", cls, songs[n] ? songs[n].name : "?"));
    });
    stat.textContent = `${correct} correct · ${wrong} wrong · ${missed} missed`;
    box.append(head, grid);
    return box;
}

/* ---------- add a player ---------- */

function openAddDialog() {
    $("add-name").value = "";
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
    const count = Math.min(MAX_TICKETS, Math.max(1, Number(picked && picked.value) || 1));
    $("add-submit").disabled = true;
    addPlayerManually(name, count).then((codes) => {
        $("add-ask").hidden = true;
        $("add-done").hidden = false;
        $("add-done-text").textContent =
            `${name} is in the game with ${codes.length} ticket${codes.length > 1 ? "s" : ""}. Ticket codes:`;
        $("add-codes").replaceChildren(...codes.map((c) => el("span", "code-chip big", c)));
    }).catch(fail).finally(() => ($("add-submit").disabled = false));
}

/* ---------- QR code: enlarge and minimise ---------- */

// Pre-game: the prize column folds away and the QR grows into its place
$("lobby-qr").onclick = () => $("lobby-view").classList.add("qr-expanded");
$("qr-min").onclick = () => $("lobby-view").classList.remove("qr-expanded");

// In-game: full-screen overlay
function openQrOverlay() {
    if (!game) return;
    drawQr($("qr-big"), game.code);
    $("qr-big-code").textContent = game.code;
    $("qr-overlay").hidden = false;
}
$("qr-card").onclick = openQrOverlay;
$("qr-big-close").onclick = () => ($("qr-overlay").hidden = true);
$("qr-overlay").onclick = (e) => { if (e.target.id === "qr-overlay") $("qr-overlay").hidden = true; };

/* ---------- two pages, one screen ---------- */

function showPage(two) {
    onPageTwo = two;
    $("admin-page").inert = !two;
    $("song-container").inert = two;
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
$("load-game-button").onclick = watchGame;
$("discard-game-button").onclick = () => {
    if (!confirm("Discard the live game? Players will be lost. Their tickets stay in the database.")) return;
    gameRef().remove().then(() => location.reload()).catch(fail);
};
$("start-game-button").onclick = startGame;
$("cancel-game-button").onclick = () => endGame("Cancel this game?");
$("end-game-button").onclick = () => endGame("End the game for everyone? This cannot be undone.");
$("ticket-all-button").onclick = () => {
    playerList().filter((p) => p.tickets.length < MAX_TICKETS).forEach((p) => addTicket(p.id));
};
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
