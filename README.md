# Life Rush

> A competitive life simulator for the browser. Twelve weeks, never enough hours, one coastal city, three rivals. Work, study, eat, sleep, buy a used fridge, and pay the rent, because it is due either way.

**Made for [Vibe Jam Dezembro 2026](https://vibejam.dev).**

**Play:** [https://playliferush.com](https://playliferush.com)

## Screenshots

![Walking to the university, studying and ending the week](media/jogo.gif)

| City map | Inside a venue | Scoreboard |
|---|---|---|
| ![City map](media/desktop-mapa.png) | ![University menu](media/desktop-local.png) | ![Scoreboard](media/desktop-placar.png) |

## The pitch

You start each week with a limited amount of time (the game never shows the exact hours, only a bar that runs out) and a short list of needs. Every trip across town costs time, every shift costs stress, and every skipped meal costs health. You play against three bots, each with its own strategy:

- **Bot Grana** chases money.
- **Bot Zen** protects its happiness and health.
- **Bot Estudo** invests in education.

After 12 weeks the game scores Money, Education, Happiness and Health, subtracts a penalty for final Stress, and adds a bonus if you completed your **secret goal**, which is revealed to you in week 4. Rent comes due whether you are ready or not.

## How to play

1. Each week opens with a random event (and the weather). Pick how to handle it: many events offer real choices, some with a gamble.
2. Click or tap a place on the map (or press **Tab** and **Enter**) to walk there. Long trips offer a choice of **on foot**, **bus** (single fare or a 3-week pass bought at the Terminal) or **car** (bought at the used-car dealer). Choosing a mode never charges you until you confirm. Rain slows you down, but only when walking.
3. At each place, spend time on its actions: work a job, study, shop for groceries, rest, hang out, buy furniture, move up to the penthouse.
4. Press **Encerrar semana** (End week, shortened to "Encerrar" on phones) to finish your turn. The bots play, the week closes, and a summary appears.
5. After week 12 you see the final result and can start a new game (**Novo jogo**).

There are 20 places, 5 jobs, 29 weekly events, and an apartment that starts run-down (a mattress, no fridge) and improves with what you buy.

### Controls

| Action | Mouse / touch | Keyboard |
|---|---|---|
| Walk to a place | Click / tap the place | Tab to a place, Enter |
| List every place (city view) | **Destinos** button | Tab, Enter |
| Reopen the current place menu | **Local** button | Tab, Enter |
| Open the scoreboard | **Placar** button | Tab, Enter |
| End your turn | **Encerrar semana** button | Tab, Enter or Space |
| Sound on / off | **Som** button (on by default) | Tab, Enter or Space |

Handy URL options: `?seed=N` replays the same match; `?view=null` opens the text-only view; `?view=a` and `?view=c` open the two experimental prototype views (watercolor SVG, and 3D with React Three Fiber).

## Features

- Solo match against 3 bots, 12 weeks, deterministic and replayable with a seed.
- Hot-seat for 2 to 4 humans on one device, with a pass-the-device screen that hides the next player's money, goal and events (nothing from them is in the DOM until they confirm).
- Pre-rendered coastal city with an animated pawn, 20 visitable places and routes along the sidewalks.
- Furniture store and apartment progression (used fridge, simple bed, luxury bed, penthouse move), with three sleep levels.
- Transport: walk, bus (fare or 3-week pass) and car.
- Secret goals, a public scoreboard, and weekly summaries.
- Local save and resume for the solo match (stored on your device, no account, no network).
- Optional account (email and password) with XP, levels and achievements. The game stays fully playable as a guest.
- Small synthesized sound effects (Web Audio, no audio files).
- A balancing simulator that plays hundreds of bot-only matches to check that no profile wins too often.
- Keyboard and touch support, responsive from a 375 px phone to desktop.

## Tech stack

- **TypeScript** (strict), **React 19**, **Vite 7**
- **GSAP** for the two prototype views; **three.js** with **@react-three/fiber** for the 3D prototype view
- **Vitest**, **Testing Library** and **jsdom** for tests; **ESLint** with **typescript-eslint**
- Fonts: Fredoka and Nunito (via Fontsource)

The game rules live in a pure, deterministic TypeScript module (`rules/`) with a portable PRNG. It has no dependency on React, the DOM or the renderer, which is what lets the same engine drive the player, the bots, the tests and the balance simulator. All numbers (prices, hours, events, jobs) live in `content/*.json`.

```
rules/     pure game engine (state, step, bots, scoring, save format)
content/   data: balance, catalog, city, events, jobs, map, town, venues
viewkit/   view-model helpers shared by the views (routes, travel, walk, scene, sound, save)
views/     React views (town, hot-seat, flow, text-only, prototypes a and c)
src/       app entry, styles and art assets
tests/     unit, integration, UI and simulation tests
server/    optional account API (Node + Postgres): sign-up, sessions, XP and achievements
```

## Run it locally

You need Node.js 20.19+ (20.x) or 22.12+.

```sh
npm ci
npm run dev       # then open the address Vite prints
```

Other scripts:

```sh
npm run build     # type-check the rules and the app, then build with Vite
npm run lint      # ESLint
npm test          # Vitest
npm run sim       # balance report (SIM_GAMES=300 npm run sim for more matches)
```

> The lockfile was generated with npm 11. `npm ci` works on npm 10 and 11; `npm install` on npm 10.9.9 fails on this project.

## Tests

`npm test` runs the whole suite: rules, bots, scoring, save and resume, hot-seat privacy, UI flows with Testing Library, and the simulation checks. The account API has its own suite (`cd server && npm ci && npm test`, which needs a Postgres database in `TEST_DATABASE_URL`).

## Built with AI agents

Life Rush was built during the jam season with a team of AI coding agents, and I stayed the person who decides what goes in.

- **How the work was organised:** each task was a branch and a draft pull request, opened by an agent, reviewed, and approved by me before merging. Development happens in a separate repository; this public repository is a clean snapshot of it.

## Vibe Jam Dezembro 2026

Life Rush is my entry for the Vibe Jam Dezembro 2026 season (registrations from 1 December 2026, submissions close 21 December 2026 at 23:59 America/Sao_Paulo). The game was built during the season; development started on 1 December 2026.

## Status and known gaps

- The numbers (prices, scoring weights, event effects) are provisional and are being balanced with the simulator.
- The in-game text is in Brazilian Portuguese.
- Optional accounts (email and password), XP and achievements are live. Sign-in with Google, a selectable match length (12 to 60 weeks) and live online matches with friends are in development.

## Credits and licenses

- Code: [MIT](LICENSE).
- Art: The art in `src/assets/` and `public/` was created by me with AI image tools and is also released under the MIT license.
- Fonts: Fredoka and Nunito, SIL Open Font License 1.1 (via Fontsource).
- Libraries: React, Vite, three.js and @react-three/fiber are MIT licensed. GSAP is free to use under the GSAP standard license.
- Sound: all effects are synthesized in the browser; there are no audio files.
- Inspiration: the genre owes a lot to classic life sims. No names, art, text or icons were copied from other games.
