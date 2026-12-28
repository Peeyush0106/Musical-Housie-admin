checkConnection();
setInterval(checkConnection, 1000);

function checkConnection() {
    var connectedRef = firebase.database().ref(".info/connected");
    connectedRef.on("value", function (snap) {
        if (snap.val() === true) {
            if (!gameLoaded) {

                database.ref("Live_Game/").once("value").then(function (data) {
                    var GameData = data.val();
                    console.log(GameData);
                    if (data.exists()) {
                        console.log("Game thread exists. Loading game data.");
                        promptLoadGame(GameData);
                    } else {
                        promptNewGame();
                    }
                });
            }
        } else {
            console.log("Disconnected from Firebase Realtime Database.");
        }
    });
}

setInterval(updateAudioProgress, 10);

function updateAudioProgress() {
    const audioPlayer = document.getElementById('current-song');
    const playPauseButton = document.querySelector('button[onclick="togglePlayPause()"]');
    if (audioPlayer) {
        if (audioPlayer.paused) {
            playPauseButton && (playPauseButton.innerText = "▶" /* Play symbol */);
            playPauseButton.setAttribute('aria-label', 'Pause');
            playPauseButton.setAttribute('title', 'Pause');
        } else {
            playPauseButton && (playPauseButton.innerText = "| |" /* Pause symbol */);
            playPauseButton.setAttribute('aria-label', 'Play');
            playPauseButton.setAttribute('title', 'Play');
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

            // move playhead: align with left offset (8px) and the width of progressBar
            const playhead = document.getElementById('audio-playhead');
            if (playhead) {
                // progressPercent is relative to full width; because progressBar left starts at 8px, keep left percentage based on full width
                playhead.style.left = progressPercent + '%';
            }

            // update total time
            const total = Math.max(0, Math.floor(audioPlayer.duration));
            const tm = Math.floor(total / 60);
            const ts = total % 60;
            const formattedTotal = tm + ':' + (ts < 10 ? '0' + ts : ts);
            if (totalElt) totalElt.innerText = formattedTotal;

            // update elapsed time
            const elapsed = Math.max(0, Math.floor(audioPlayer.currentTime));
            const em = Math.floor(elapsed / 60);
            const es = elapsed % 60;
            const formattedElapsed = em + ':' + (es < 10 ? '0' + es : es);
            if (elapsedElt) elapsedElt.innerText = formattedElapsed;

            // update ARIA on container
            progressContainer.setAttribute('aria-valuemin', '0');
            progressContainer.setAttribute('aria-valuemax', Math.floor(audioPlayer.duration));
            progressContainer.setAttribute('aria-valuenow', Math.floor(audioPlayer.currentTime));
            progressContainer.setAttribute('aria-valuetext', formattedElapsed + ' elapsed of ' + formattedTotal);
        } else {
            // unknown duration
            progressBar.style.width = '0%';
            if (totalElt) totalElt.innerText = '-:--';
            if (elapsedElt) elapsedElt.innerText = '0:00';
            progressContainer.setAttribute('aria-valuemax', '0');
            progressContainer.setAttribute('aria-valuenow', '0');
            progressContainer.setAttribute('aria-valuetext', '');
        }
    }
}