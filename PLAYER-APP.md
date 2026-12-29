# What the player app needs to do

Same Firebase project. The admin app creates `/Live_Game`; the player app only adds players.

```
Songs/<i>                     { name, ref }
Live_Game/
  code                        "482913" (6 digits, string)
  status                      "lobby" | "started"
  rigidSongOrder              [song indices]
  rigidCurrentSongIndex       -1 before the first song
  prizes/<id>                 true   (ids are listed in tickets.js)
  players/<playerId>/
    name                      string
    photo                     "data:image/jpeg;base64,..."
    joinedAt                  server timestamp
    tickets/<ticketId>/cells  27 numbers: 3 rows x 9 columns, -1 = blank, else a song index
```

1. Read the code from `?code=` in the QR link, or let the player type it. Compare it with `Live_Game/code`.
2. Ask for a name and a selfie. Use `<input type="file" accept="image/*" capture="user">`. A live camera preview (`getUserMedia`) does not work on a plain `http://192.168...` address.
3. Shrink the selfie to about 160 x 160 JPEG before saving it.
4. `push()` to `Live_Game/players` with `name`, `photo`, `joinedAt`. Keep the returned key in `localStorage` so a refresh does not register the player twice.
5. Listen to `players/<key>/tickets` and draw what appears. The admin page creates the tickets, so it must be open.
6. If `Live_Game` or the player record disappears, the game ended or the player was removed.
