var currentSongData = {};
var songHistory = [];
var gameLoaded = false;
var songOrder;
var animsDisabled = false;

const DEFAULT_PRIZES = { line1: true, line2: true, line3: true, full: true };
const $ = (id) => document.getElementById(id);
const gameRef = () => database.ref("Live_Game");

let game = null;          // latest copy of /Live_Game
let listening = false;
let onPageTwo = false;
const ticketPending = new Set();

/* ---------- called by cloudFunctions.js ---------- */

function promptNewGame() {
    if (listening) return;
    showSetup("new-view", "Set up a new game");
}

function promptLoadGame(data) {
    if (listening) return;
    if (!data.rigidSongOrder) {
        gameRef().remove().then(promptNewGame).catch(fail);
        return;
    }
    game = data;
    const started = data.status !== "lobby";
    $("resume-text").textContent = started
        ? `${(data.rigidCurrentSongIndex ?? -1) + 1} songs played so far.`
        : "It has not been started yet.";
    $("load-game-button").textContent = started ? "Resume game" : "Resume setup";
    showSetup("resume-view", "Welcome back");
}

function showSetup(view, status) {
    ["resume-view", "new-view", "lobby-view"].forEach((id) => ($(id).hidden = id !== view));
    $("setup-status").textContent = status;
}

/* ---------- create, resume, start, end ---------- */

function fullUrl(text) {
    const url = text.trim();
    return /^https?:\/\//i.test(url) ? url : "http://" + url;
}

function joinUrl() {
    const url = new URL(fullUrl(game.playerUrl));
    url.searchParams.set("code", game.code);
    return url.href;
}

function newCode() {
    return String(Math.floor(100000 + Math.random() * 900000));
}

function fail(error) {
    console.error(error);
    alert(error.message || "Something went wrong.");
}

function createNewGame() {
    const playerUrl = $("player-url").value.trim();
    try {
        new URL(fullUrl(playerUrl));
    } catch (e) {
        alert("Enter a valid player website address.");
        return;
    }
    $("create-game-button").disabled = true;
    songOrder = chooseSongOrder();
    gameRef().set({
        code: newCode(),
        playerUrl,
        status: "lobby",
        createdAt: firebase.database.ServerValue.TIMESTAMP,
        prizes: DEFAULT_PRIZES,
        rigidSongOrder: songOrder,
        rigidCurrentSongIndex: -1
    }).then(watchGame).catch(fail).finally(() => ($("create-game-button").disabled = false));
}

// Follow /Live_Game for the rest of the session
function watchGame() {
    if (listening) return;
    listening = true;
    gameRef().on("value", (snapshot) => {
        if (!snapshot.exists()) {
            location.reload();
            return;
        }
        game = snapshot.val();
        // games created by the old version have no code yet
        if (!game.code) {
            gameRef().update({ code: newCode(), playerUrl: $("player-url").value, status: "started" });
            return;
        }
        serveTicketRequests();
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

function startGame() {
    const count = Object.keys(game.players || {}).length;
    if (!count && !confirm("Nobody has joined yet. Start anyway?")) return;
    gameRef().update({ status: "started" }).catch(fail);
}

function endGame(question) {
    if (!confirm(question)) return;
    gameRef().remove().then(() => location.reload()).catch(fail);
}

/* ---------- players and tickets ---------- */

function playerList() {
    return Object.entries((game && game.players) || {})
        .map(([id, p]) => ({
            id,
            name: p.name || "Unnamed",
            photo: p.photo || "",
            joinedAt: p.joinedAt || 0,
            tickets: Object.keys(p.ticketIds || {})
                .map((tid) => game.tickets?.[tid]?.cells)
                .filter(Boolean)
        }))
        // skip leftovers without a name (e.g. a player removed mid-write)
        .filter((p) => game.players[p.id].name)
        .sort((a, b) => a.joinedAt - b.joinedAt);
}

// Players ask for a ticket under /ticketRequests/<ticketId>; serve each one
function serveTicketRequests() {
    Object.entries(game.ticketRequests || {}).forEach(([ticketId, request]) => {
        if (ticketPending.has(ticketId)) return;
        const playerId = request && request.playerId;
        const player = game.players?.[playerId];
        const requestRef = gameRef().child("ticketRequests/" + ticketId);
        if (!player?.name || !player.ticketIds?.[ticketId]) {
            requestRef.remove().catch(fail);
            return;
        }
        ticketPending.add(ticketId);
        const ticket = {
            playerId,
            cells: makeTicket(songs.length),
            createdAt: firebase.database.ServerValue.TIMESTAMP
        };
        // never overwrite a ticket that already exists
        gameRef().child("tickets/" + ticketId)
            .transaction((current) => (current ? undefined : ticket))
            .then(() => requestRef.remove())
            .catch(fail)
            .finally(() => ticketPending.delete(ticketId));
    });
}

function addTicket(playerId) {
    const ticketId = gameRef().child("tickets").push().key;
    gameRef().update({
        [`tickets/${ticketId}`]: {
            playerId,
            cells: makeTicket(songs.length),
            createdAt: firebase.database.ServerValue.TIMESTAMP
        },
        [`players/${playerId}/ticketIds/${ticketId}`]: true
    }).catch(fail);
}

function removePlayer(playerId) {
    const player = game.players?.[playerId];
    if (!player) return;
    const changes = { [`players/${playerId}`]: null };
    Object.keys(player.ticketIds || {}).forEach((ticketId) => {
        changes[`tickets/${ticketId}`] = null;
        changes[`ticketRequests/${ticketId}`] = null;
    });
    gameRef().update(changes).catch(fail);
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

function calledSongs() {
    return (game.rigidSongOrder || []).slice(0, (game.rigidCurrentSongIndex ?? -1) + 1);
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

function playerRow(player) {
    const row = el("div", "player");
    const n = player.tickets.length;
    const text = el("span", "who");
    text.append(
        el("b", "", player.name),
        el("small", n ? "ready" : "", n ? `Ready · ${n} ticket${n > 1 ? "s" : ""}` : "Receiving ticket…")
    );
    const remove = button("✕", "ghost small", () => {
        if (confirm(`Remove ${player.name}?`)) removePlayer(player.id);
    });
    remove.title = "Remove player";
    row.append(avatar(player), text, button("+ Ticket", "ghost small", () => addTicket(player.id)), remove);

    // clicking anywhere else on the row opens the live ticket
    row.tabIndex = 0;
    row.title = "Show ticket";
    row.onclick = (e) => { if (!e.target.closest("button")) showTickets(player.id); };
    row.onkeydown = (e) => { if (e.key === "Enter" && e.target === row) showTickets(player.id); };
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
    const link = joinUrl();
    const chosen = PRIZES.filter((p) => game.prizes && game.prizes[p.id]);

    if (game.status === "lobby") {
        drawQr($("lobby-qr"), link);
        $("lobby-code").textContent = game.code;
        $("lobby-link").textContent = link;
        $("lobby-player-count").textContent = players.length;
        $("lobby-prize-count").textContent = chosen.length;
        fill("lobby-prizes", PRIZES.map(prizeToggle));
        fill("lobby-players", players.map((p) => playerRow(p)), "No one yet. Ask everyone to scan the code.");
        return;
    }

    drawQr($("game-qr"), link);
    $("game-code").textContent = game.code;

    const tickets = players.flatMap((p) =>
        p.tickets.map((cells, i) => ({ cells, label: p.tickets.length > 1 ? `${p.name} (ticket ${i + 1})` : p.name })));
    const called = calledSongs();

    $("stat-code").textContent = game.code;
    $("stat-players").textContent = players.length;
    $("stat-tickets").textContent = tickets.length;
    $("stat-played").textContent = `${called.length} / ${songs.length}`;
    if (document.activeElement !== $("admin-url")) $("admin-url").value = game.playerUrl;

    fill("admin-players", players.map((p) => playerRow(p)), "No players yet.");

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

let openTicketPlayer = null;

function showTickets(playerId) {
    openTicketPlayer = playerId;
    drawOpenTicket();
    if (openTicketPlayer && !$("ticket-dialog").open) $("ticket-dialog").showModal();
}

// redrawn on every change, so the open ticket stays live
function drawOpenTicket() {
    if (!openTicketPlayer) return;
    const player = playerList().find((p) => p.id === openTicketPlayer);
    if (!player) {
        openTicketPlayer = null;
        $("ticket-dialog").close();
        return;
    }
    const called = new Set(calledSongs());
    $("ticket-owner").textContent = player.name;
    fill("ticket-list", player.tickets.map((cells) => {
        const box = el("div");
        const songsOnTicket = cells.filter((n) => n >= 0);
        const hits = songsOnTicket.filter((n) => called.has(n)).length;
        const grid = el("div", "ticket");
        cells.forEach((n) => grid.append(
            el("div", n < 0 ? "blank" : called.has(n) ? "hit" : "", n < 0 ? "" : songs[n]?.name || "?")));
        box.append(el("p", "muted", `${hits} of ${songsOnTicket.length} songs played`), grid);
        return box;
    }), "Receiving ticket…");
}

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

// Replaces the version in songFunctions.js: the card keeps its normal width
// and the title shrinks to fit inside it, wrapping only if it is very long.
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
    if (!confirm("Discard the live game? Players and tickets will be lost.")) return;
    gameRef().remove().then(() => location.reload()).catch(fail);
};
$("start-game-button").onclick = startGame;
$("cancel-game-button").onclick = () => endGame("Cancel this game?");
$("end-game-button").onclick = () => endGame("End the game for everyone? This cannot be undone.");
$("ticket-all-button").onclick = () => playerList().forEach((p) => addTicket(p.id));
$("admin-next").onclick = () => { showPage(false); playNextSong(); };
$("admin-play").onclick = togglePlayPause;
$("anim-toggle").onchange = (e) => (animsDisabled = !e.target.checked);
$("url-save").onclick = () => {
    const playerUrl = $("admin-url").value.trim();
    try {
        new URL(fullUrl(playerUrl));
    } catch (e) {
        alert("Enter a valid player website address.");
        return;
    }
    gameRef().update({ playerUrl }).catch(fail);
};
$("ticket-dialog").addEventListener("close", () => (openTicketPlayer = null));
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
