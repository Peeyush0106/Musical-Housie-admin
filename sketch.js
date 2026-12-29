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
        giveFirstTickets();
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
            tickets: Object.values(p.tickets || {}).map((t) => t.cells).filter(Boolean)
        }))
        // skip leftovers without a name (e.g. a player removed mid-write)
        .filter((p) => game.players[p.id].name)
        .sort((a, b) => a.joinedAt - b.joinedAt);
}

// The player app only registers the player; the admin app hands out tickets
function giveFirstTickets() {
    playerList().forEach((p) => {
        if (p.tickets.length || ticketPending.has(p.id)) return;
        ticketPending.add(p.id);
        const ref = gameRef().child(`players/${p.id}/tickets`);
        const ticket = { cells: makeTicket(songs.length) };
        ref.transaction((current) => (current ? undefined : { first: ticket }))
            .catch(fail)
            .finally(() => ticketPending.delete(p.id));
    });
}

function addTicket(playerId) {
    gameRef().child(`players/${playerId}/tickets`).push({ cells: makeTicket(songs.length) }).catch(fail);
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

function playerRow(player, controls) {
    const row = el("div", "player");
    const text = el("span", "who");
    const n = player.tickets.length;
    text.append(el("b", "", player.name), el("small", "", n ? `${n} ticket${n > 1 ? "s" : ""}` : "Getting a ticket…"));
    row.append(avatar(player), text);
    if (controls) {
        row.append(
            button("View", "ghost small", () => showTickets(player.id)),
            button("+ Ticket", "ghost small", () => addTicket(player.id)),
            button("✕", "ghost small", () => {
                if (confirm(`Remove ${player.name}?`)) gameRef().child("players/" + player.id).remove();
            })
        );
        row.lastChild.title = "Remove player";
    }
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
        fill("lobby-players", players.map((p) => playerRow(p, true)), "No one yet. Ask everyone to scan the code.");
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

    fill("admin-players", players.map((p) => playerRow(p, true)), "No players yet.");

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

function showTickets(playerId) {
    const player = playerList().find((p) => p.id === playerId);
    if (!player) return;
    const called = new Set(calledSongs());
    $("ticket-owner").textContent = player.name;
    fill("ticket-list", player.tickets.map((cells) => {
        const grid = el("div", "ticket");
        cells.forEach((n) => grid.append(
            el("div", n < 0 ? "blank" : called.has(n) ? "hit" : "", n < 0 ? "" : songs[n]?.name || "?")));
        return grid;
    }), "No ticket yet.");
    $("ticket-dialog").showModal();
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
