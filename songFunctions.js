var rigidSongOrder, rigidCurrentSongIndex;

function chooseSongOrder() {
    var songOrder = [];

    const numbers = Array.from({ length: songs.length }, (_, i) => i);
    while (numbers.length > 0) {
        const randomIndex = Math.floor(Math.random() * numbers.length);
        songOrder.push(numbers.splice(randomIndex, 1)[0]);
    }
    rigidSongOrder = songOrder;
    rigidCurrentSongIndex = -1;
    console.log(songOrder);
    return songOrder;
    // x = 0;
    // while (x < songs.length) {
    //     songOrder.push(x);
    //     x++;
    // }
}

function updateSongList(GameData) {
    if (GameData) {
        rigidSongOrder = GameData.rigidSongOrder;
        rigidCurrentSongIndex = GameData.rigidCurrentSongIndex;
        songs = GameData.songs;
        songOrder = rigidSongOrder.slice(rigidCurrentSongIndex + 1);
        songHistory = rigidSongOrder.slice(0, rigidCurrentSongIndex + 1);
        while (songHistory.length > 3) {
            songHistory.shift();
        }
        playSong(rigidSongOrder[rigidCurrentSongIndex]);
    }

    var maxSongsPerList = songs.length / 4;

    for (var n = 1; n < 5; n++) {
        const songList = document.getElementById('song-list-' + n);
        songList.innerHTML = "";

        var startingIndex = maxSongsPerList * (n - 1);
        var nextIndex = startingIndex + maxSongsPerList;

        for (var i = startingIndex; i < nextIndex; i++) {
            var song = songs[i];

            const songElt = document.createElement("li");
            songElt.innerText = song.name.length < 33 ? song.name : song.name.slice(0, 30) + '...';
            songElt.className = "song-list-item";
            songElt.songIndex = i;

            if (song.done) {
                songElt.style.backgroundColor = "#58f644ff";
                songElt.style.color = "#ff0000ff";
                // songElt.style.backgroundColor = "#109210ff";
                // songElt.style.color = "yellow";
            }

            songList.appendChild(songElt);
        }
    }
    document.getElementById('in-game-elts').hidden = false;
    document.getElementById('pre-game-elts').hidden = true;
}

function playNextSong() {
    if (songOrder.length > 0) {
        rigidCurrentSongIndex++;
        const selectedSongIndex = songOrder.shift();
        const selectedSong = songs[selectedSongIndex];
        currentSongData = selectedSong;
        selectedSong.done = true;
        const currentSongNameElt = document.getElementById('current-song-name');
        currentSongNameElt.innerText = selectedSong.name ? selectedSong.name : "None";

        database.ref("Live_Game/").update({
            rigidCurrentSongIndex: rigidCurrentSongIndex,
            songs: songs
        });

        updateSongList();
        songHistory.push(selectedSongIndex);
        if (songHistory.length > 3) {
            songHistory.shift();
        }
        updateRecentList();

        playSong(selectedSongIndex);
    } else {
        alert('The game has ended!');
    }
}

function playSong(index) {
    const selectedSong = songs[index];
    const songSource = selectedSong.ref;
    const currentSongNameElt = document.getElementById('current-song-name');
    currentSongData = selectedSong;
    currentSongNameElt.innerText = selectedSong.name ? selectedSong.name : "None";
    playAudio(songSource);
    newSongAnimation();
}

function updateRecentList() {
    const recentListElt = document.getElementById('recent-songs');
    if (!recentListElt) return;
    for (let i = songHistory.length - 1; i >= 0; i--) {
        const songIndex = songHistory[i];
        const songName = songs[songIndex].name;
        console.log(songHistory, i);
        var li = document.getElementById("recent-song-" + (songHistory.length - i));
        li.innerText = songName;
    }
}

function playAudio(songSource) {
    const audioPlayer = document.getElementById('current-song');
    audioPlayer.src = songSource;
    audioPlayer.load();
    togglePlayPause();
}

function togglePlayPause() {
    const audioPlayer = document.getElementById('current-song');
    const playPauseButton = document.querySelector('button[onclick="togglePlayPause()"]');
    if (audioPlayer.paused) {
        audioPlayer.play();
        playPauseButton.innerText = "Pause";
    } else {
        audioPlayer.pause();
        playPauseButton.innerText = "Play";
    }
}