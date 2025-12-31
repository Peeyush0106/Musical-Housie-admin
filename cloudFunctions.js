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
    // Confirm the play/pause button state matches the audio player state
    const audioPlayer = document.getElementById('current-song');
    const playPauseButton = document.querySelector('button[onclick="togglePlayPause()"]');
    if (audioPlayer.paused) {
        playPauseButton.innerText = "Play";
    } else {
        playPauseButton.innerText = "Pause";
    }
}
