// Ticket generation and prize rules.
// A ticket is a flat array of 27 numbers (3 rows x 9 columns). -1 = blank,
// anything else is a song index. Column c draws from the same songs as
// column c of the big grid.

function shuffled(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

// Each third of the ticket (3 columns x 3 rows) holds exactly 5 songs, and each row holds 5 too.
// Every 3x3 pattern with 5 songs, worked out once.
const THIRD_PATTERNS = (() => {
    const out = [];
    for (let m = 0; m < 512; m++) {
        const bit = (i) => (m >> i) & 1;
        let n = 0;
        for (let i = 0; i < 9; i++) n += bit(i);
        if (n === 5) out.push([0, 1, 2, 3, 4, 5, 6, 7, 8].map(bit));
    }
    return out;
})();

function makeTicket(songCount) {
    const total = Math.min(songCount, 90);
    if (total < 27) throw new Error("At least 27 songs are needed to make tickets.");
    const pools = Array.from({ length: 9 }, (_, c) => {
        const from = Math.floor((c * total) / 9);
        const to = Math.floor(((c + 1) * total) / 9);
        return Array.from({ length: to - from }, (_, i) => from + i);
    });

    // pick a pattern for each third until every row holds exactly 5 songs
    let thirds = null;
    for (let tries = 0; tries < 100000 && !thirds; tries++) {
        const picks = [0, 1, 2].map(() => THIRD_PATTERNS[Math.floor(Math.random() * THIRD_PATTERNS.length)]);
        const rowTotals = [0, 1, 2].map((r) =>
            picks.reduce((sum, p) => sum + p[r * 3] + p[r * 3 + 1] + p[r * 3 + 2], 0));
        if (rowTotals.every((t) => t === 5)) thirds = picks;
    }
    if (!thirds) throw new Error("Could not lay out a ticket.");

    const cells = Array(27).fill(-1);
    thirds.forEach((pattern, g) => {
        for (let c = 0; c < 3; c++) {
            const col = g * 3 + c;
            const rows = [0, 1, 2].filter((r) => pattern[r * 3 + c]);
            const picks = shuffled(pools[col]).slice(0, rows.length).sort((a, b) => a - b);
            rows.forEach((r, i) => (cells[r * 9 + col] = picks[i]));
        }
    });
    return cells;
}

const rowSongs = (t, r) => t.slice(r * 9, r * 9 + 9).filter((n) => n >= 0);
const colsSongs = (t, from, to) => t.filter((n, i) => n >= 0 && i % 9 >= from && i % 9 <= to);
const corners = (t) => [0, 2].flatMap((r) => [rowSongs(t, r)[0], rowSongs(t, r)[4]]);
const laddu = (t) => rowSongs(t, 1)[2];
const allSongs = (t) => t.filter((n) => n >= 0);
const complete = (need) => (t, called) => need(t).every((n) => called.has(n));
const atLeast = (need, howMany) => (t, called) => need(t).filter((n) => called.has(n)).length >= howMany;

const PRIZES = [
    { id: "early5", name: "Early 5", hint: "Any 5 songs", won: atLeast(allSongs, 5) },
    { id: "laddu", name: "Laddu", hint: "Central song of the 2nd line", won: complete((t) => [laddu(t)]) },
    { id: "corners", name: "Corners", hint: "Ends of the top and bottom rows", won: complete(corners) },
    { id: "star", name: "Star", hint: "4 corners and the laddu", won: complete((t) => [...corners(t), laddu(t)]) },
    { id: "line1", name: "1st Line", hint: "Whole top row", won: complete((t) => rowSongs(t, 0)) },
    { id: "line2", name: "2nd Line", hint: "Whole middle row", won: complete((t) => rowSongs(t, 1)) },
    { id: "line3", name: "3rd Line", hint: "Whole bottom row", won: complete((t) => rowSongs(t, 2)) },
    { id: "breakfast", name: "King's town", hint: "All songs in columns 1–3", won: complete((t) => colsSongs(t, 0, 2)) },
    { id: "lunch", name: "Beech ka Bandar", hint: "All songs in columns 4–6", won: complete((t) => colsSongs(t, 3, 5)) },
    { id: "dinner", name: "Queen's town", hint: "All songs in columns 7–9", won: complete((t) => colsSongs(t, 6, 8)) },
    { id: "full1", name: "Full House 1", hint: "All 15 songs", won: complete(allSongs) },
    { id: "full2", name: "Full House 2", hint: "All 15 songs", won: complete(allSongs) },
    { id: "full3", name: "Full House 3", hint: "All 15 songs", won: complete(allSongs) },
];

// First call at which any ticket completes the pattern, and who holds it.
function findWinners(prize, tickets, calledOrder) {
    const called = new Set();
    for (let i = 0; i < calledOrder.length; i++) {
        called.add(calledOrder[i]);
        const winners = tickets.filter((t) => prize.won(t.cells, called));
        if (winners.length) return { call: i + 1, winners };
    }
    return null;
}
