var currentSongData = {};
var songHistory = [];
var gameLoaded = false;
var songOrder;
var animsDisabled = false;
var activePlayers = ["Alice", "Bob", "Charlie"];
var _playersOutsideClickHandler = null;

function togglePlayersList() {
    const list = document.getElementById('players-list');
    const toggle = document.getElementById('players-toggle');
    if (!list) return;
    if (list.hasAttribute('hidden')) {
        populatePlayersList();
        // Match width of both toggle and list to the recent-container above, capped to viewport
        const recent = document.getElementById('recent-container');
        if (recent) {
            const recW = recent.offsetWidth;
            const maxAllowed = Math.max(120, window.innerWidth - 24);
            const finalW = Math.min(recW, maxAllowed);
            list.style.width = finalW + 'px';
            if (toggle) toggle.style.width = finalW + 'px';
        } else {
            list.style.width = '';
            if (toggle) toggle.style.width = '';
        }
        // show
        list.removeAttribute('hidden');
        if (toggle) {
            toggle.setAttribute('aria-expanded', 'true');
            toggle.classList.add('open');
        }
        // attach outside click handler (deferred to avoid immediate trigger)
        _playersOutsideClickHandler = function (ev) {
            const dd = document.getElementById('players-dropdown');
            if (!dd) return;
            if (!dd.contains(ev.target)) {
                list.setAttribute('hidden', '');
                if (toggle) {
                    toggle.setAttribute('aria-expanded', 'false');
                    toggle.classList.remove('open');
                }
                document.removeEventListener('click', _playersOutsideClickHandler);
                _playersOutsideClickHandler = null;
            }
        };
        setTimeout(() => document.addEventListener('click', _playersOutsideClickHandler));
    } else {
        list.setAttribute('hidden', '');
        if (toggle) {
            toggle.setAttribute('aria-expanded', 'false');
            toggle.classList.remove('open');
        }
        if (_playersOutsideClickHandler) {
            document.removeEventListener('click', _playersOutsideClickHandler);
            _playersOutsideClickHandler = null;
        }
        // clear inline width styles so layout can adapt later
        list.style.width = '';
        if (toggle) toggle.style.width = '';
    }
}

function populatePlayersList() {
    const list = document.getElementById('players-list');
    if (!list) return;
    list.innerHTML = '';
    if (!activePlayers || activePlayers.length === 0) {
        const li = document.createElement('li');
        li.textContent = 'No players';
        li.className = 'song-list-item';
        list.appendChild(li);
        return;
    }
    activePlayers.forEach((p) => {
        const li = document.createElement('li');
        li.textContent = p;
        li.className = 'song-list-item';
        list.appendChild(li);
    });
}

function promptNewGame() {
    const createGameButton = document.getElementById('create-game-button');
    createGameButton.hidden = false;
    createGameButton.onclick = function () {
        createNewGame();
    }
}

function promptLoadGame(GameData) {
    const loadGameButton = document.getElementById('load-game-button');
    loadGameButton.hidden = false;
    loadGameButton.onclick = function () {
        loadGame(GameData);
    }
    loadGameButton.click();
}

function createNewGame() {
    createGameButton = document.getElementById('create-game-button');
    createGameButton.hidden = true;
    songOrder = chooseSongOrder();
    database.ref("Live_Game/").set({
        rigidSongOrder: songOrder,
        rigidCurrentSongIndex: -1,
        songs: songs
    }).then(() => {
        location.reload();
    });
}
function loadGame(GameData) {
    updateSongList(GameData);
    updateRecentList(GameData);
    gameLoaded = true;
}