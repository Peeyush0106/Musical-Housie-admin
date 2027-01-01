// Universal song catalogue and game state are loaded separately.
let catalogueLoaded = false;
let connectionListenerAttached = false;

// /Songs is missing: upload the list bundled in songs.js (read before it is replaced below)
function seedSongsFromFile() {
    const bundled = songs.map((song, index) => ({
        name: song.name,
        ref: song.ref,
        index: Number.isInteger(song.index) ? song.index : index
    }));
    if (!bundled.length) throw new Error("songs.js has no songs to upload.");
    return database.ref("Songs").set(bundled).then(() => {
        console.log(`Uploaded ${bundled.length} songs from songs.js to /Songs.`);
    });
}

function loadSongCatalogue() {
    return database.ref("Songs").once("value").then((snapshot) => {
        if (!snapshot.exists()) {
            return seedSongsFromFile().then(() => database.ref("Songs").once("value"));
        }
        const value = snapshot.val();
        const loadedSongs = Array.isArray(value)
            ? value
            : Object.keys(value).sort((a, b) => Number(a) - Number(b)).map((key) => value[key]);

        if (!loadedSongs.length) throw new Error("The /Songs catalogue could not be read.");

        songs = loadedSongs.slice(0, 60).map((song, index) => ({
            name: song.name,
            ref: song.ref,
            index: Number.isInteger(song.index) ? song.index : index,
            done: false
        }));
        catalogueLoaded = true;
        return songs;
    });
}

function loadActiveGame() {
    database.ref("Live_Game/").once("value").then((data) => {
        const gameData = data.val();
        if (data.exists()) {
            promptLoadGame(gameData);
        } else {
            promptNewGame();
        }
    }).catch((error) => {
        console.error("Could not load Live_Game:", error);
        alert("Could not load the game. Check your connection and Firebase permissions.");
    });
}

function checkConnection() {
    if (connectionListenerAttached) return;
    connectionListenerAttached = true;
    firebase.database().ref(".info/connected").on("value", (snap) => {
        if (snap.val() !== true || gameLoaded) return;
        if (!catalogueLoaded) {
            loadSongCatalogue().then(loadActiveGame).catch((error) => {
                console.error(error);
                alert(error.message || "Could not load the song catalogue.");
            });
        } else {
            loadActiveGame();
        }
    });
}

checkConnection();
setInterval(updateAudioProgress, 100);

function updateAudioProgress() {
    const audioPlayer = document.getElementById('current-song');
    const playPauseButton = document.querySelector('button[onclick="togglePlayPause()"]');
    if (audioPlayer && playPauseButton) {
        if (audioPlayer.paused) {
            playPauseButton.innerText = "▶";
            playPauseButton.setAttribute('aria-label', 'Play');
            playPauseButton.setAttribute('title', 'Play');
        } else {
            playPauseButton.innerText = "| |";
            playPauseButton.setAttribute('aria-label', 'Pause');
            playPauseButton.setAttribute('title', 'Pause');
        }
    }

    const progressBar = document.getElementById('audio-progress-bar');
    const progressContainer = document.getElementById('audio-progress-container');
    const totalElt = document.getElementById('audio-time-total');
    const elapsedElt = document.getElementById('audio-time-elapsed');

    if (audioPlayer && progressBar && progressContainer) {
        if (audioPlayer.duration && isFinite(audioPlayer.duration)) {
            const progressPercent = (audioPlayer.currentTime / audioPlayer.duration) * 100;
            progressBar.style.width = progressPercent + '%';
            progressBar.setAttribute('aria-valuenow', Math.round(progressPercent));
            const playhead = document.getElementById('audio-playhead');
            if (playhead) playhead.style.left = progressPercent + '%';

            const total = Math.max(0, Math.floor(audioPlayer.duration));
            const elapsed = Math.max(0, Math.floor(audioPlayer.currentTime));
            const formattedTotal = Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
            const formattedElapsed = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0');
            if (totalElt) totalElt.innerText = formattedTotal;
            if (elapsedElt) elapsedElt.innerText = formattedElapsed;
            progressContainer.setAttribute('aria-valuemin', '0');
            progressContainer.setAttribute('aria-valuemax', total);
            progressContainer.setAttribute('aria-valuenow', elapsed);
            progressContainer.setAttribute('aria-valuetext', formattedElapsed + ' elapsed of ' + formattedTotal);
        } else {
            progressBar.style.width = '0%';
            if (totalElt) totalElt.innerText = '-:--';
            if (elapsedElt) elapsedElt.innerText = '0:00';
            progressContainer.setAttribute('aria-valuemax', '0');
            progressContainer.setAttribute('aria-valuenow', '0');
            progressContainer.setAttribute('aria-valuetext', '');
        }
    }
}
