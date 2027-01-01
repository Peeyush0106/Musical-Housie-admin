var rigidSongOrder, rigidCurrentSongIndex;

// Song grid size: 6 columns wide x 10 rows high = 60 songs
const GRID_COLUMNS = 6;
const GRID_ROWS = 10;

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
}

function updateSongList(GameData) {
	if (GameData) {
		rigidSongOrder = GameData.rigidSongOrder;
		rigidCurrentSongIndex = GameData.rigidCurrentSongIndex;
		// Catalogue comes from /Songs, independently of this game.
		songOrder = rigidSongOrder.slice(rigidCurrentSongIndex + 1);
		songHistory = rigidSongOrder.slice(0, rigidCurrentSongIndex + 1);
		songs.forEach((song) => {
			song.done = false;
		});
		songHistory.forEach((songIndex) => {
			if (songs[songIndex]) songs[songIndex].done = true;
		});
		console.log("GameData loaded:", GameData);
		console.log("songOrder:", songOrder);
		while (songHistory.length > 3) {
			songHistory.shift();
		}
		// Guard against invalid saved index (e.g. -1 or out-of-range)
		if (
			typeof rigidCurrentSongIndex === "number" &&
			rigidCurrentSongIndex >= 0 &&
			Array.isArray(rigidSongOrder) &&
			rigidSongOrder[rigidCurrentSongIndex] !== undefined
		) {
			const playIndex = rigidSongOrder[rigidCurrentSongIndex];
			if (Array.isArray(songs) && songs[playIndex]) {
				playSong(playIndex);
			}
		}
	}

	renderSongGrid();
	document.getElementById("in-game-elts").hidden = false;
	document.getElementById("pre-game-elts").hidden = true;
	fitSongGrid();
}

// Songs fill the grid top to bottom, then left to right
function renderSongGrid() {
	const grid = document.getElementById("song-list-div");
	grid.style.gridTemplateColumns = `repeat(${GRID_COLUMNS}, minmax(0, 1fr))`;
	grid.style.gridTemplateRows = `repeat(${Math.ceil(songs.length / GRID_COLUMNS)}, minmax(0, 1fr))`;
	grid.innerHTML = "";

	songs.slice(0, GRID_COLUMNS * GRID_ROWS).forEach((song, i) => {
		const cell = document.createElement("div");
		cell.className = song.done ? "song-list-item done" : "song-list-item";
		cell.songIndex = i;
		cell.title = song.name;

		const label = document.createElement("span");
		label.textContent = song.name;
		cell.appendChild(label);
		const col = Math.ceil(((i + 1) * GRID_COLUMNS) / songs.length) - 1;
		cell.style.gridColumn = col + 1;
		cell.style.gridRow = i - Math.floor((col * songs.length) / GRID_COLUMNS) + 1;
		grid.appendChild(cell);
	});
}

// Make the grid fill the screen height, then find the largest font size
// at which every song name fits inside its cell.
function fitSongGrid() {
	const grid = document.getElementById("song-list-div");
	// nothing to measure while hidden (e.g. during the new song animation)
	if (!grid || !grid.clientWidth) return;

	const top = grid.getBoundingClientRect().top + window.scrollY;
	grid.style.height = Math.max(300, window.innerHeight - top - 8) + "px";

	const cells = Array.from(grid.children);
	const allFit = () =>
		cells.every((cell) => {
			const label = cell.firstChild;
			return (
				label.scrollWidth <= label.clientWidth &&
				label.offsetHeight <= cell.clientHeight - 4
			);
		});

	let low = 6;
	let high = 80;
	while (low < high) {
		const mid = Math.ceil((low + high) / 2);
		grid.style.fontSize = mid + "px";
		if (allFit()) low = mid;
		else high = mid - 1;
	}
	grid.style.fontSize = low + "px";
}

// Refit whenever the grid is shown again or its width changes
window.addEventListener("load", function () {
	new ResizeObserver(fitSongGrid).observe(
		document.getElementById("song-list-div"),
	);
});
window.addEventListener("resize", fitSongGrid);

function playNextSong() {
	if (rollBlocked()) return;   // read the new logs before rolling on
	if (songOrder.length > 0) {
		rigidCurrentSongIndex++;
		const selectedSongIndex = songOrder.shift();
		const selectedSong = songs[selectedSongIndex];
		currentSongData = selectedSong;
		selectedSong.done = true;
		const currentSongNameElt = document.getElementById("current-song-name");
		currentSongNameElt.innerText = selectedSong.name
			? selectedSong.name
			: "None";
		// adjust font size to fit the title (no ellipsis)
		try {
			fitSongName();
		} catch (e) {
			/* ignore if not yet defined */
		}

		database.ref("Live_Game/").update({
			rigidCurrentSongIndex: rigidCurrentSongIndex,
		});

		updateSongList();
		songHistory.push(selectedSongIndex);
		if (songHistory.length > 3) {
			songHistory.shift();
		}
		updateRecentList();

		checkCompletions();
		playSong(selectedSongIndex);
	} else {
		alert("The game has ended!");
	}
}

function playSong(index) {
	const selectedSong = songs[index];
	const songSource = selectedSong.ref;
	const currentSongNameElt = document.getElementById("current-song-name");
	currentSongData = selectedSong;
	currentSongNameElt.innerText = selectedSong.name
		? selectedSong.name
		: "None";
	// adjust font size to fit the title (no ellipsis)
	try {
		fitSongName();
	} catch (e) {
		/* ignore if not yet defined */
	}
	playAudio(songSource);
	newSongAnimation();
}

// Adjust the song title font size to avoid ellipsis. Tries to fit on one line by shrinking,
// then allows wrapping if it still doesn't fit, with reasonable min/max sizes.
let _fitSongNameTimeout;
function fitSongName() {
	const el = document.getElementById("current-song-name");
	if (!el) return;

	// reset to single-line measurement
	el.style.whiteSpace = "nowrap";
	el.style.overflow = "visible";

	const maxSize = 36;
	const minSize = 12;
	let size = maxSize;
	el.style.fontSize = size + "px";

	// shrink until it fits on one line or reach min
	while (el.scrollWidth > el.clientWidth && size > minSize) {
		size -= 1;
		el.style.fontSize = size + "px";
	}

	// if still doesn't fit single line, allow wrapping and pick a size based on length
	if (el.scrollWidth > el.clientWidth) {
		el.style.whiteSpace = "normal";
		const len = Math.max(1, el.innerText.length);
		// heuristic: base size on character count
		const computed = Math.max(
			minSize,
			Math.min(maxSize, Math.floor(900 / len)),
		);
		el.style.fontSize = computed + "px";
		el.style.lineHeight = "1.05";
		el.style.wordBreak = "break-word";
	}
}

// debounce on resize
window.addEventListener("resize", function () {
	clearTimeout(_fitSongNameTimeout);
	_fitSongNameTimeout = setTimeout(fitSongName, 120);
});

function updateRecentList() {
	const recentListElt = document.getElementById("recent-songs");
	if (!recentListElt) return;
	for (let i = songHistory.length - 1; i >= 0; i--) {
		const songIndex = songHistory[i];
		const songName = songs[songIndex].name;
		console.log(songHistory, i);
		var li = document.getElementById(
			"recent-song-" + (songHistory.length - i),
		);
		li.innerText = songName;
	}
}

function playAudio(songSource) {
	const audioPlayer = document.getElementById("current-song");
	audioPlayer.src = songSource;
	audioPlayer.load();
	togglePlayPause();
}

function togglePlayPause() {
	const audioPlayer = document.getElementById("current-song");
	const playPauseButton = document.querySelector(
		'button[onclick="togglePlayPause()"]',
	);
	if (!playPauseButton) return;

	if (audioPlayer.paused) {
		audioPlayer.play();
	} else {
		audioPlayer.pause();
	}
}

// Seek the audio based on click/touch position inside the progress container
function seekAudio(event) {
	const container = document.getElementById("audio-progress-container");
	const audioPlayer = document.getElementById("current-song");
	if (!container || !audioPlayer) return;

	let clientX = 0;
	if (
		event.type === "touchstart" ||
		event.type === "touchend" ||
		event.type === "touchmove"
	) {
		clientX = event.touches[0].clientX;
	} else {
		clientX = event.clientX;
	}

	const rect = container.getBoundingClientRect();
	const clickX = clientX - rect.left;
	const percent = Math.max(0, Math.min(1, clickX / rect.width));

	if (audioPlayer.duration && isFinite(audioPlayer.duration)) {
		audioPlayer.currentTime = percent * audioPlayer.duration;
	}
}

// format seconds to M:SS
function formatTime(sec) {
	sec = Math.max(0, Math.floor(sec || 0));
	const m = Math.floor(sec / 60);
	const s = sec % 60;
	return m + ":" + (s < 10 ? "0" + s : s);
}

// Initialize pointer and keyboard interactions for the progress slider
function initAudioControls() {
	const container = document.getElementById("audio-progress-container");
	const progressBar = document.getElementById("audio-progress-bar");
	const playhead = document.getElementById("audio-playhead");
	const tooltip = document.getElementById("audio-tooltip");
	const audioPlayer = document.getElementById("current-song");
	if (!container || !progressBar || !playhead || !tooltip) return;

	let isSeeking = false;

	function pctFromEvent(e) {
		const rect = container.getBoundingClientRect();
		let clientX = e.clientX;
		if (e.touches && e.touches[0]) clientX = e.touches[0].clientX;
		const clickX = clientX - rect.left;
		return Math.max(0, Math.min(1, clickX / rect.width));
	}

	function updateVisuals(pct) {
		const p = Math.max(0, Math.min(1, pct));
		progressBar.style.width = p * 100 + "%";
		playhead.style.left = p * 100 + "%";
	}

	function updateTooltip(e, pct) {
		const rect = container.getBoundingClientRect();
		let clientX = e.clientX;
		if (e.touches && e.touches[0]) clientX = e.touches[0].clientX;
		const x = Math.max(rect.left, Math.min(rect.right, clientX));
		const left = x - rect.left;
		tooltip.style.left = left + "px";
		if (
			audioPlayer &&
			audioPlayer.duration &&
			isFinite(audioPlayer.duration)
		) {
			const t = Math.round(pct * audioPlayer.duration);
			tooltip.innerText = formatTime(t);
		} else {
			tooltip.innerText = "-:--";
		}
		tooltip.classList.add("visible");
		tooltip.setAttribute("aria-hidden", "false");
	}

	container.addEventListener("pointerdown", (e) => {
		container.setPointerCapture && container.setPointerCapture(e.pointerId);
		isSeeking = true;
		container.classList.add("dragging", "seeking");
		const pct = pctFromEvent(e);
		if (
			audioPlayer &&
			audioPlayer.duration &&
			isFinite(audioPlayer.duration)
		) {
			audioPlayer.currentTime = pct * audioPlayer.duration;
		}
		updateVisuals(pct);
		updateTooltip(e, pct);
	});

	container.addEventListener("pointermove", (e) => {
		const pct = pctFromEvent(e);
		if (isSeeking) {
			if (
				audioPlayer &&
				audioPlayer.duration &&
				isFinite(audioPlayer.duration)
			) {
				audioPlayer.currentTime = pct * audioPlayer.duration;
			}
			updateVisuals(pct);
			updateTooltip(e, pct);
		} else {
			// hover preview
			updateTooltip(e, pct);
		}
	});

	container.addEventListener("pointerleave", (e) => {
		if (!isSeeking) {
			tooltip.classList.remove("visible");
			tooltip.setAttribute("aria-hidden", "true");
		}
	});

	container.addEventListener("pointerup", (e) => {
		container.classList.remove("dragging", "seeking");
		try {
			container.releasePointerCapture &&
				container.releasePointerCapture(e.pointerId);
		} catch (err) {}
		isSeeking = false;
		tooltip.classList.remove("visible");
		tooltip.setAttribute("aria-hidden", "true");
	});

	container.addEventListener("keydown", function (e) {
		if (!audioPlayer) return;
		const step = 5; // seconds
		if (e.key === "ArrowLeft") {
			audioPlayer.currentTime = Math.max(
				0,
				audioPlayer.currentTime - step,
			);
			container.classList.add("seeking");
			setTimeout(() => container.classList.remove("seeking"), 220);
			e.preventDefault();
		} else if (e.key === "ArrowRight") {
			audioPlayer.currentTime = Math.min(
				audioPlayer.duration || audioPlayer.currentTime + step,
				audioPlayer.currentTime + step,
			);
			container.classList.add("seeking");
			setTimeout(() => container.classList.remove("seeking"), 220);
			e.preventDefault();
		} else if (e.key === "Home") {
			audioPlayer.currentTime = 0;
			e.preventDefault();
		} else if (e.key === "End") {
			if (audioPlayer.duration && isFinite(audioPlayer.duration))
				audioPlayer.currentTime = audioPlayer.duration;
			e.preventDefault();
		} else if (e.key === " " || e.key === "Spacebar") {
			togglePlayPause();
			e.preventDefault();
		}
	});

	// Keep visuals in sync with time updates when not actively dragging
	if (audioPlayer) {
		audioPlayer.addEventListener("timeupdate", function () {
			if (
				!isSeeking &&
				audioPlayer.duration &&
				isFinite(audioPlayer.duration)
			) {
				const p = audioPlayer.currentTime / audioPlayer.duration;
				updateVisuals(p);
			}
		});
	}
}

window.addEventListener("load", initAudioControls);
