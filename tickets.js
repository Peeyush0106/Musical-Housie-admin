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

function makeTicket(songCount) {
    const total = Math.min(songCount, 90);
    if (total < 27) throw new Error("At least 27 songs are needed to make tickets.");
    const pools = Array.from({ length: 9 }, (_, c) => {
        const from = Math.floor((c * total) / 9);
        const to = Math.floor(((c + 1) * total) / 9);
        return Array.from({ length: to - from }, (_, i) => from + i);
    });

    // every column gets 1 to 3 songs, 15 in all
    const counts = Array(9).fill(1);
    let extra = 6;
    while (extra > 0) {
        const c = Math.floor(Math.random() * 9);
        if (counts[c] < 3) { counts[c]++; extra--; }
    }

    // place them so that each row holds exactly 5 (fullest columns first,
    // always into the emptiest rows)
    const cells = Array(27).fill(-1);
    const space = [5, 5, 5];
    shuffled([...Array(9).keys()])
        .sort((a, b) => counts[b] - counts[a])
        .forEach((c) => {
            const rows = shuffled([0, 1, 2])
                .sort((a, b) => space[b] - space[a])
                .slice(0, counts[c])
                .sort();
            const picks = shuffled(pools[c]).slice(0, counts[c]).sort((a, b) => a - b);
            rows.forEach((r, i) => {
                cells[r * 9 + c] = picks[i];
                space[r]--;
            });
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
    { id: "early5", name: "Early Five", hint: "Any 5 songs", won: atLeast(allSongs, 5) },
    { id: "laddu", name: "Laddu", hint: "Central song of the 2nd line", won: complete((t) => [laddu(t)]) },
    { id: "corners", name: "Corners", hint: "Ends of the top and bottom rows", won: complete(corners) },
    { id: "star", name: "Star", hint: "4 corners and the laddu", won: complete((t) => [...corners(t), laddu(t)]) },
    { id: "king", name: "King's Corner", hint: "First song of every row", won: complete((t) => [0, 1, 2].map((r) => rowSongs(t, r)[0])) },
    { id: "queen", name: "Queen's Corner", hint: "Last song of every row", won: complete((t) => [0, 1, 2].map((r) => rowSongs(t, r)[4])) },
    { id: "line1", name: "1st Line", hint: "Whole top row", won: complete((t) => rowSongs(t, 0)) },
    { id: "line2", name: "2nd Line", hint: "Whole middle row", won: complete((t) => rowSongs(t, 1)) },
    { id: "line3", name: "3rd Line", hint: "Whole bottom row", won: complete((t) => rowSongs(t, 2)) },
    { id: "breakfast", name: "Breakfast", hint: "All songs in columns 1–3", won: complete((t) => colsSongs(t, 0, 2)) },
    { id: "lunch", name: "Lunch", hint: "All songs in columns 4–6", won: complete((t) => colsSongs(t, 3, 5)) },
    { id: "dinner", name: "Dinner", hint: "All songs in columns 7–9", won: complete((t) => colsSongs(t, 6, 8)) },
    { id: "full", name: "Full House", hint: "All 15 songs", won: complete(allSongs) },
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
