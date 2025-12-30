function newSongAnimation() {
    if (animsDisabled) return;
    const header = document.getElementById('header');
    const currentSongElt = document.getElementById('song-container-main');
    const gameInfo = document.getElementById('info');
    const recentSongsElt = document.getElementById('recent-container');
    const songListElt = document.getElementById('song-list-div');
    const animationContainer = document.getElementById('animation-container');
    const songName = document.getElementById('animation-song-name');

    header.hidden = true;
    currentSongElt.hidden = true;
    gameInfo.hidden = true;
    recentSongsElt.hidden = true;
    songListElt.hidden = true;

    songName.innerText = currentSongData.name;
    animationContainer.hidden = false;

    var flashColor1 = "red";
    var flashColor2 = "blue";
    var animTime = 1000;
    var flashDelay = 150;

    // flash(1, flashColor1, flashColor2, animTime, flashDelay, 0.1);
    flash(2, flashColor1, flashColor2, animTime, flashDelay, 0.4, 0.05);
    // flash(3, flashColor1, flashColor2, animTime, 200, 50);

    /*
    
        Flash Params: (option, flashColor1, flashColor2, animTime) ----> Common (4)
        After these, choose one of the following options:
        
        option #1 (+2): flashDelay (milliseconds), transitionTime (seconds)
        ----> Total 6 params

        option #2 (+3): flashDelay (milliseconds), startTrans (seconds), endTrans (seconds)
        ----> Total 7 params

        option #3 (+3): startDelay (milliseconds), endDelay (milliseconds), transitionTime (seconds)
        ----> Total 7 params

    */

    setTimeout(() => {
        document.body.style.backgroundColor = '#010332';
    }, animTime);

    setTimeout(() => {
        document.body.style.backgroundColor = '#010332';
        header.hidden = false;
        currentSongElt.hidden = false;
        gameInfo.hidden = false;
        recentSongsElt.hidden = false;
        songListElt.hidden = false;
        animationContainer.hidden = true;
    }, animTime + 1500);
}

function flash(option, flashColor1, flashColor2, animTime, para1, para2, para3) {
    if (option === 1) {
        const flashDelay = para1;  // milliseconds
        const transitionTime = para2; // seconds
        document.body.style.transition = `${transitionTime}s`;

        for (var i = 0; i < animTime / flashDelay; i++) {
            if (i % 2 == 0) {
                setTimeout(() => {
                    document.body.style.backgroundColor = flashColor1;
                }, i * flashDelay);
            }
            else {
                setTimeout(() => {
                    document.body.style.backgroundColor = flashColor2;
                }, i * flashDelay);
            }
        }
    } else if (option === 2) {
        const flashDelay = para1;  // milliseconds
        const startTrans = para2; // seconds
        const endTrans = para3;   // seconds
        const steps = animTime / flashDelay;

        for (let i = 0; i < steps; i++) {
            const transitionTime =
                startTrans -
                (i / (steps - 1)) * (startTrans - endTrans);

            setTimeout(() => {
                document.body.style.transition = `${transitionTime}s`;
                document.body.style.backgroundColor =
                    i % 2 === 0 ? flashColor1 : flashColor2;
            }, i * flashDelay);
        }
    } else if (option === 3) {
        var startDelay = para1;  // milliseconds
        var endDelay = para2;    // milliseconds
        var decay = 1 - ((startDelay - endDelay) / animTime);

        const transitionTime = para3; // seconds
        document.body.style.transition = `${transitionTime}s`;

        let currentDelay = startDelay;
        let elapsedTime = 0;
        let i = 0;

        while (elapsedTime < animTime) {
            console.log("Elapsed Time:", elapsedTime, "\nCurrent Delay:", currentDelay);
            let index = i; // 🔒 freeze the value

            setTimeout(() => {
                document.body.style.backgroundColor =
                    index % 2 === 0 ? flashColor1 : flashColor2;
            }, elapsedTime);

            elapsedTime += currentDelay;
            currentDelay = Math.max(endDelay, currentDelay * decay);
            i++;
        }
    }
}