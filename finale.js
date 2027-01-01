// The closing show: every prize winner one by one, then the Full House podium.
const FINALE_MS = 35000;   // length of the winner-by-winner part
const FINALE_SONG = 0;     // which song plays behind the show (0 = the first one)

const FINALE_CSS = `
#fx { position: fixed; inset: 0; z-index: 5000; overflow-y: auto; scrollbar-width: none; text-align: center; color: #fff;
      font-family: system-ui, "Segoe UI", Arial, sans-serif; background: radial-gradient(circle at 50% 30%, #3a1b9e, #0b0a3a 50%, #010332); }
#fx::-webkit-scrollbar { display: none; }
#confetti-canvas { position: fixed; inset: 0; }
.fx-page { height: 100vh; display: flex; flex-direction: column; overflow: hidden; padding-top: 3vh; }
.fx-title { flex: none; height: 17vh; margin: 0; line-height: 17vh; white-space: nowrap; font-size: min(12vh, 6.5vw); font-weight: 900;
            color: #ffd54a; text-shadow: 0 0 40px #d414d4; }
.fx-people { display: flex; flex-wrap: wrap; justify-content: center; align-content: center; }
.fx-page > .fx-people { flex: 1; min-height: 0; padding: 0 3vw 3vh; }
.fx-p { width: calc(var(--s) * 1.5); height: calc(var(--s) * 1.6); display: flex; flex-direction: column; align-items: center;
        animation: fx-pop .8s cubic-bezier(.2, 1.4, .4, 1) both; }
#fx .fx-p .avatar { flex: none; width: var(--s); height: var(--s); border: max(2px, calc(var(--s) * .025)) solid #fff; border-radius: 50%;
                    box-sizing: border-box; object-fit: cover; font-size: calc(var(--s) * .45); box-shadow: 0 0 calc(var(--s) * .25) #ff00ff; }
.fx-p b, .fx-p span.fx-code { max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; line-height: 1.25; }
.fx-p b { margin-top: calc(var(--s) * .08); font-size: calc(var(--s) * .2); }
.fx-p span.fx-code { font-size: calc(var(--s) * .12); color: #c9cdf0; }
.fx-podium { flex: 1; min-height: 0; display: flex; align-items: flex-end; justify-content: center; gap: 1vw;
             width: min(1400px, 96vw); margin: 0 auto; }
.fx-step { flex: 1; min-width: 0; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; }
.fx-step .fx-people { align-content: flex-end; padding-bottom: 1vh; }
.fx-block { flex: none; display: grid; place-items: center; border-radius: 16px 16px 0 0; font-size: 8vh; font-weight: 900; color: #1b1000; }
.fx-1 .fx-block { height: 30vh; background: linear-gradient(#ffd54a, #ff9f1a); }
.fx-2 .fx-block { height: 21vh; background: linear-gradient(#eef1f8, #9aa3b8); }
.fx-3 .fx-block { height: 13vh; color: #fff; background: linear-gradient(#8a4b22, #4a230d); }
.fx-end { padding: 6vh 0 8vh; }
@keyframes fx-pop { from { opacity: 0; transform: scale(.3); } to { opacity: 1; transform: none; } }
`;

// biggest avatar size at which n players fit inside a width x height area
function fitSize(n, width, height, max) {
    let s = max;
    while (s > 12 && Math.floor(width / (s * 1.5)) * Math.floor(height / (s * 1.6)) < n) s -= 2;
    return s;
}

// all the players who claimed this prize, each with the winning ticket codes
const finaleWinners = (prizeId) => playerList().map((player) => ({
    player,
    codes: player.tickets.filter((t) => t.won && t.won[prizeId] && t.won[prizeId].outcome === "claimed").map((t) => t.code)
})).filter((w) => w.codes.length);

function finalePeople(winners, size) {
    const box = el("div", "fx-people");
    box.style.setProperty("--s", size + "px");
    box.append(...winners.map(({ player, codes }) => {
        const p = el("div", "fx-p");
        p.append(avatar(player), el("b", "", player.name), el("span", "fx-code", codes.join(", ")));
        return p;
    }));
    return box;
}

function finaleSlide(prize) {
    const winners = finaleWinners(prize.id);
    const size = fitSize(winners.length, window.innerWidth * .92, window.innerHeight * .74, window.innerHeight * .38);
    const page = el("div", "fx-page");
    page.append(el("h1", "fx-title", prize.name), finalePeople(winners, size));
    $("fx").replaceChildren(page);
}

function finalePodium() {
    const page = el("div", "fx-page");
    const podium = el("div", "fx-podium");
    const stepWidth = Math.min(1400, window.innerWidth * .96) / 3 - window.innerWidth * .01;
    const blocks = { 1: .30, 2: .21, 3: .13 };
    [2, 1, 3].forEach((place) => {   // left to right: 2nd, 1st, 3rd
        const winners = finaleWinners("full" + place);
        // room above the block: the screen minus title, padding and the block itself
        const room = window.innerHeight * (.78 - blocks[place]);
        const step = el("div", "fx-step fx-" + place);
        step.append(winners.length
            ? finalePeople(winners, fitSize(winners.length, stepWidth, room, window.innerHeight * .22))
            : el("p", "", "Not won"), el("div", "fx-block", String(place)));
        podium.append(step);
    });
    page.append(el("h1", "fx-title", "Full House Champions"), podium);

    const end = el("div", "fx-end");
    const finish = button("Finish game", "primary big", () => {
        finish.disabled = true;
        const updates = { ...retireWrites(Object.keys(assignedPool())), "Live_Game": null };
        database.ref().update(updates).then(() => location.reload())
            .catch((e) => { finish.disabled = false; fail(e); });
    });
    end.append(finish);
    $("fx").replaceChildren(page, end);
    $("fx").scrollTop = 0;
}

function startFinale() {
    if (!confirm("Complete the game and show the winners?")) return;
    document.head.appendChild(el("style", "", FINALE_CSS));
    const overlay = el("div", "adm");
    overlay.id = "fx";
    document.body.appendChild(overlay);
    $("current-song").pause();
    const music = new Audio(songs[FINALE_SONG].ref);
    music.loop = true;
    music.play().catch((e) => console.error("Finale music did not play:", e));
    startConfetti();   // never stopped: it runs until the page reloads

    // other prizes first, then Full House 3, 2 and 1
    const order = [
        ...PRIZES.filter((p) => !p.id.startsWith("full")),
        ...["full3", "full2", "full1"].map((id) => PRIZES.find((p) => p.id === id))
    ];
    const slides = order.filter((p) => finaleWinners(p.id).length);
    const each = FINALE_MS / Math.max(1, slides.length);
    let i = 0;
    const next = () => {
        if (i >= slides.length) return finalePodium();
        finaleSlide(slides[i++]);
        setTimeout(next, each);
    };
    next();
}

$("end-game-button").onclick = startFinale;
