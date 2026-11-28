# Cambio Scoreboard: design

## Brief
- **Subject:** a scoreboard and money trail for Cambio, a card game a group of friends plays for small stakes (INR).
- **Audience:** the 3 to 8 people at the table, on their phones, mid-game, often at night, one hand holding cards.
- **Job:** enter a round in seconds, see who is up and down at a glance, settle up without arguments.
- **Constraints:** an existing React + Vite PWA. All features stay. Mobile first (390 px). Works offline. CSP allows only self-hosted fonts.
- **Theatre:** this is a tool used every few minutes, not a showcase. No loader, no WebGL, no smooth scroll. Craft goes into type, the board and state changes.

## Concepts

| | Idea | Anchor | Signature | O / F / Fe / P |
|---|---|---|---|---|
| A. Name | *Cambio* is the word on every money-exchange counter (*casa de cambio*). The game screen is an exchange-rate board: each player is a listed "currency", their balance is the rate, and the numbers roll like split-flap digits when a round lands. | the game's name, and the fact that the app's whole job is money changing hands | balances roll digit by digit to their new value; new rows flip down like a flap | 4 / 5 / 5 / 2 |
| B. Material | Every game is a hand of face-down cards; rounds are cards played onto the felt. | the game is played with cards | rounds flip face-up when added | 3 / 4 / 4 / 4 |
| C. Formal | The app is the paper score sheet the table used to keep: one ruled column per player, totals in pencil. | how people scored before the app | the tally line draws itself under each round | 3 / 4 / 4 / 3 |

**Pick A.** It's built on the name and on what the app actually does (money changing hands), and it costs little: CSS transforms only. From B we take the felt: the ground is card-table green. From C we take the ruled hairlines inside the board.

## Concept card
```
Idea:        Cambio is an exchange counter: every game is a rate board of your friends.
Metaphor:    the casa de cambio rate board: dark panel, condensed caps, amber digits that roll.
Signature:   balances roll digit by digit to their new value (odometer columns, CSS translate),
             and board rows flip down like flaps when they first appear.
Emotion:     the hum of a counter at night: quick, exact, a little theatrical when money moves.
Motion verb: flip and roll, like a rate board (rotateX flaps, vertical digit rolls).
Screenshot:  the game board: player names in tall condensed caps, amounts in amber flap digits.
```

## System

### Palette
| Role | Hex | Source |
|---|---|---|
| felt (ground) | `#0D3528` | card-table baize |
| felt-deep | `#082419` | felt in shadow; sticky header |
| board | `#0B1410` | the rate board panel |
| stock (cards, sheets) | `#F3EFE4` | playing-card stock |
| ink | `#15201B` | text on stock |
| muted | `#5A6660` | secondary text on stock (AA 5.6:1) |
| on-felt muted | `#A9BFB4` | secondary text on felt (AA 7.6:1) |
| line | `rgba(21,32,27,.12)` | hairlines on stock |
| lamp (accent) | `#F4B740` | the board's amber digits, primary action |
| gain | `#16744A` on stock, `#7FE0AE` on board | |
| loss | `#C1352A` on stock (card red), `#FF8A7A` on board | |

One committed theme for day and night, as the felt reads well in both.

### Type
- **Board** = Big Shoulders Display 500 to 900 (self-hosted): wordmark, headings, every amount. Condensed industrial caps, like the lettering on exchange boards. Tabular numbers.
- **Text** = Host Grotesk 400 to 700 (self-hosted): UI, labels, body.
- Scale: wordmark `clamp(3.25rem, 2rem + 6vw, 5rem)` at -0.02em, leading 0.85. Board amounts 1.75rem. Body 16 px / 1.45. UI meta 13 px.

### Grid and rhythm
- Single column, max 640 px, 16 px gutters (20 px from 400 px up). Content aligns to the gutter; the board panel bleeds to the column edge.
- Sections alternate between felt (lists sit on the green) and stock (sheets and cards), never two identical stacks in a row.

### Shape
- One radius rule: 14 px for surfaces, 999 px for chips and pills, 6 px for board flaps.

### Motion language
- Ease: `cubic-bezier(0.2, 0.8, 0.2, 1)` (out), and `cubic-bezier(0.7, 0, 0.2, 1)` (in-out) for view changes.
- Digit roll: 0.7 s per column, staggered 30 ms from the right.
- Flap in: rotateX(-80deg) to 0, 0.45 s, stagger 40 ms, from the top edge.
- View change: View Transitions API, the old view folds up and the new one flaps down, 0.38 s.
- Sheets (modals) rise from the bottom, 0.32 s.
- Press: scale 0.97. Primary buttons roll their label on hover (letter roll). Cards lift 2 px on hover.
- Reduced motion: no rolls, flips or view animation. Values jump. Every state stays visible.
- **Idle:** still at rest, on purpose. It's a tool on a table; motion means "money just moved". The life comes from the rolls, flaps and press feedback.

### Composition
```
HOME                              GAME
+------------------------------+  +------------------------------+
| CAMBIO              [import][o]| | <-  Game name         share  |
| big wordmark, felt            |  | +--------------------------+ |
| your night: +₹420 (lamp)      |  | | RATE BOARD (board panel) | |
| [games|players|stats] marker  |  | | ANITA ......... +₹1,240  | |
| search .......... [unsettled] |  | | RAHUL .........   −₹380  | |
| [ticket card]                 |  | +--------------------------+ |
| [ticket card]                 |  | [rounds|settle|stats|players]|
|          ( + new game )       |  | round slips on stock         |
+------------------------------+  |          ( + round )         |
                                  +------------------------------+
```

### Genericness test
- A generic model would make a white card list with a green header (the old UI). Changed: the felt ground, the rate board and the condensed board type.
- A generic model would use Inter and a gradient FAB. Changed: Big Shoulders + Host Grotesk; the FAB is an amber lamp with a label roll.
