# Aurora Mail Runner

[![make.fun · best-flight-game-20261220-1200](https://make.fun/badge/best-flight-game-20261220-1200.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![rank](https://make.fun/badge/best-flight-game-20261220-1200/yuyun56/aurora-mail-runner/rank.svg)](https://make.fun/bounty/best-flight-game-20261220-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![reward](https://make.fun/badge/best-flight-game-20261220-1200/yuyun56/aurora-mail-runner/reward.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)

The last post flight of the night. You pilot a cream-and-red mail plane down
a snowy mountain valley under the aurora borealis: thread the glowing
delivery rings strung over the frozen river, drop parachute parcels onto the
lit ice pads beside three waiting villages, then land slow and gentle on the
final ice runway before the clock runs out.

![Threading a delivery ring under the aurora](screenshots/1-ring.jpg)

## How to play

Open `game/index.html` in a desktop browser (or serve `game/` with any static
server). No network, no build step, no libraries — pure Canvas2D with
procedural WebAudio sound.

| Input | Action |
|---|---|
| Mouse, or ← → ↑ ↓ / A D | Steer (bank, climb, dive) |
| W / S (or Shift / Ctrl) | Throttle up / down |
| Space or click | Drop a parcel — lead the pad, it drifts forward |
| P or Esc | Pause |
| R | Restart |
| M | Mute |

## The flight

- **11 delivery rings** hang over the valley. Thread one for +200, centre it
  for a perfect +350.
- **3 villages** wait for post. A parcel on the pad scores up to +600 by
  accuracy; you carry 4 parcels, so one miss is forgivable.
- **Crosswind gusts**, stall buffet at low speed, ridge scrapes that damage
  the hull, and a 2:50 clock keep the run honest.
- **Landing** needs the ice runway, under ~112 kt and a gentle descent —
  arrive hot and you will scrape, bounce or worse. Hull, time and spare
  parcels convert to bonus points.

The cockpit HUD is fully lit: compass tape with digital heading, altitude and
speed tapes, altimeter, artificial horizon, airspeed and throttle gauges,
vertical-speed readout, objective marker with range, score, clock, parcels
and hull.

## Screenshots

| | |
|---|---|
| ![Title](screenshots/2-title.jpg) | ![Parcel drop over Lake Hut Post](screenshots/3-drop.jpg) |
| ![Final approach to the ice runway](screenshots/4-runway.jpg) | |

## Layout

- `game/index.html` + `game/src/main.js` — the whole game (terrain, aurora,
  plane, HUD, physics), drawn from code.
- `game/src/audio.js` — synthesised engine, wind, chimes and thuds.
- `main.ts` — the make.fun hand-in program: copies `game/` and
  `screenshots/` to `/output` (or `$MAKEFUN_OUTPUT_DIR`) and writes
  `dossier.json` via `vendor/makefun-game.ts`.
- `screenshots/` — real renders of the game (staged with `?shot=ring|title|drop|runway`).

## License

MIT — see [LICENSE](LICENSE).
