# Touchline policy lab

[Play a league challenger](https://twerdster.github.io/touchline/?v=26&scene=moon&seed=2027&boosters=on&red=league&blue=classic) · [Try the visual coach](https://twerdster.github.io/touchline/?v=26&scene=park&seed=99&red=sight&blue=classic&coach=shoot) · [Full-match results](https://twerdster.github.io/touchline/league/index.html?v=26) · [Download all games](https://github.com/twerdster/touchline/releases/download/v1.5.0/Touchline-Matches.csv)

Open **Match settings → Policy lab** to choose Red and Blue independently. The lab runs on the device. Selecting a coach makes four instructions available. Swap sides to change kickoff assignments. **Original 1.4** and **Start new match** return both players to the 1.4 controller. A shared URL preserves the lineup. Streaming from a Python host uses its own controller.

## Follow-up training in 1.7.0

[Interactive guide](https://twerdster.github.io/touchline/guide/index.html?v=28&teams=2) · [Candidate weights and measurements](https://github.com/twerdster/touchline/releases/download/v1.7.0/Touchline-Policies.zip)

The two **AI Policy** menus change the lead players. **Auto** routes by gravity. **Original** is a rules planner. Neither is a trainable actor. The other nine received separate follow-up experiments. The tracker, learned recovery and booster coefficients were held fixed. Turn and touch searches tune shared planning parameters, independently of the nine networks.

### How to repeat a continuation

Use a separate checkout at tag v1.6.0 with the browser dependencies installed. Copy the current `browser/league/{train,episodes,compare,train-sight,promote}.mjs` into that checkout. This keeps the exact earlier body controller for all the short tactical comparisons. Set `out` to a fresh directory. Keep the original schedule lengths of 96 tactical and 320 motor updates. The commands below stop at the recorded final batches without changing learning rates. The 720 s and 600 s time limits still apply and may cut a run short on slower machines. Check the completed batch count before comparing results.

```sh
out="$(mktemp -d)"
for id in duel sparse league memory lunar vision coach
do
  case "$id" in
    duel) batch=56 ;; sparse) batch=62 ;; league) batch=53 ;; memory) batch=54 ;;
    lunar) batch=72 ;; vision) batch=55 ;; coach) batch=58 ;;
  esac
  STOP_AFTER="$batch" START_MODELS=browser/league/models.json node browser/league/train.mjs "$id" "$out/$id" 96 720
done
node browser/league/compare.mjs "$out" prior
node browser/league/compare.mjs "$out" policy
node browser/league/promote.mjs "$out" browser/league/models.json "$out"
START_SIGHT=browser/league/sight.json node browser/league/train-sight.mjs "$out/sight"
```

The seven PPO actors start with the prior actor parameters, fresh optimizer statistics, an independent seed and a reduced learning rate. Two of each six starts move the ball across the approaching runner. The shaped rewards add braking, low tilt and a ball within another step. Goals only keeps the score reward alone. Each policy plays 12 new positions in both colors against Original. This isolates the tactical decision from the release changes in locomotion. The small screening set selects weights and cannot establish a tournament ranking.

[Selection](promote.mjs) rejects more falls and worse goal difference. The decision score gives four points per net goal, subtracts two for a fall and adds 0.20 per metre of forward ball progress (clipped at ±5 m per trial), 0.09 per repeat touch and 0.035 per slower contact. A new touch requires a different player or more than 140 ms since contact. A repeat is the same player again within 1.6 s. A slow contact leaves horizontal speed below 2.8 m/s. The candidate needs over 0.1 more total points. On equal goal difference, it also needs at least as many goals, no fewer repeats and an improvement in slow or repeat contacts. [Comparison code](compare.mjs) writes every trial. The weights ZIP includes rejected candidates for inspection. Only accepted changes go into the live game.

For Joint control, run from the current project using the 1.6 actor as `START_MOTOR`. The native test uses 12 paired finishing drills. Visual coach uses teacher agreement on 6,000 held-out examples. These measures have different units and neither measures full-match win rate.

```sh
git show v1.6.0:browser/league/motor.json > "$out/prior-motor.json"
START_MOTOR="$out/prior-motor.json" python -m league.motor.train --out "$out/motor" --updates 320 --stop-after 153 --seconds 600
node browser/control/fit-turn.mjs park "$out/park" fast
node browser/control/fit-turn.mjs moon "$out/moon" mixed
node browser/control/fit-touch.mjs "$out/touch"
node browser/control/fit-touch.mjs "$out/follow" follow
```

For exact controller experiments, start with the 1.6.0 solver and copy in the turn scripts, turn controller, gain file and gait changes. For the carry tests also copy the touch scripts, play controller and touch parameters, and initialize both turn arrays to [3, 0.13, 0.7, 0.11, 0.075] with the full-stop gate disabled as in the search. The final turn controller keeps the previous full-stop brake and blends the fitted foot, pelvis and torso references during cuts. `BASELINE=1 node browser/control/turn-drills.mjs` runs the earlier brake for comparison. No program writes a foot pose into the physics state.

## Passing in 1.7.0

[Try the Park opening](https://twerdster.github.io/touchline/?v=28&scene=park&teams=2&seed=704) or [try the lunar opening](https://twerdster.github.io/touchline/?v=28&scene=moon&teams=3&seed=704&boosters=on). Pick a lead player with either AI Policy menu. All players use the same two frozen ONNX controllers for tracking and recovery. The historical tables below describe their original evaluation builds.

The new trainable component is an eight-coefficient logistic classifier, including its intercept. A deterministic simulator rolls a ball with uncertain speed and direction past two or three bounded runners with reaction delays. [Features](pass.js) describe the lane, receiving area, arrival error, time, pressure, remaining speed and range. The new teacher includes wider directional errors and slower contacts, emphasizing short routes. Training used 160,000 simulated passes over 80 epochs. On 24,000 new examples, accuracy rose from 74.78% to 79.98% and Brier score fell from 0.1631 to 0.1462. Brier score measures the squared difference between the probability and the outcome. The majority baseline was 67.63%. This tests a simplified model. Real receptions require a separate physical match.

To reproduce the fit locally with Node, use a fresh directory. The script writes epoch metrics, periodic checkpoints, the held-out evaluation and the final [coefficients](pass-model.json).

```sh
run="$(mktemp -d)"
node browser/league/train-pass.mjs "$run"
cmp "$run/pass-model.json" browser/league/pass-model.json
```

[Squad](../control/squad.js) picks the nearest available chaser with hysteresis and chooses width or cover for the others. It scores forward destinations using the learned probability plus hand-authored pressure and alignment terms. [Kick search](../flight/kicks.js) tests different joint commands in a copied MuJoCo world. The full pass chain cannot be described as end-to-end reinforcement learning. The passing fit changes only lane scoring. Joint control and the two visual policies were updated separately.

The match CSV counts directed departures and completions. A planned swing that misses the ball is excluded. To count a departure, the boot must deliver a substantial impact in the swing window, add speed toward its receiver and put the ball on a plausible line. The next independent player impact must be the intended teammate within 3.2 seconds after at least 0.75 m of travel. An interception, a later touch by the passer, a placement or a restart breaks the chain. A completion is a touch, with no guarantee of retaining possession. Formation 704 was chosen using short physical trials to show the behavior, so these results are demonstrations rather than an unbiased win-rate estimate.

The two [match tables](https://github.com/twerdster/touchline/releases/tag/v1.7.0) compare six three-minute games per version. Run `node browser/control/team-match.mjs 2 park 704` and repeat with 3, and with moon seeds 704 and 2620 for both sizes. Use the ordinary model with no furniture and the mobile planner. The 1.7 team controller completed 19 of 43 directed passes versus 9 of 26 previously. Completions launched after 3 s grew from 5 to 14. Goals increased from 12 to 16. Falls increased from 20 to 32, with 30 completed stands. The team planner and the lead policies both changed, so the difference cannot be attributed to a single model.

## Auto in 1.5.1

[Play on the Moon](https://twerdster.github.io/touchline/?v=26&scene=moon&boosters=on) · [Play in the park](https://twerdster.github.io/touchline/?v=26&scene=park) · [Training times](../public/league/networks.csv) · [Shared models](../public/league/base.csv) · [Opening tests](../public/league/openings.csv) · [Browser timings](../public/league/runtime.csv)

[The lineup resolver](lineup.js) is shared by the UI and worker. The on-device UI requests Auto for both players on a fresh visit. The worker selects the two actors from actual gravity at kickoff and during field edits. A named pick stays fixed. The two robots always have independent histories. The Python host and tests that call the solver without a lineup retain their existing planner.

| Gravity | Red | Blue | Opening | Observed score | Goals in seconds | Falls |
| --- | --- | --- | --- | --- | --- | --- |
| Earth | Coach | Limited sight | Open field 99 | 4–1 | 16.745, 38.15, 48.395, 100.025, 137.305 | 0 |
| Moon with boosters | Lunar | Lunar | Quick exchange 2620 | 1–3 | 6.075, 11.91, 49.39, 105.92 | 0 |
| Moon without boosters | Lunar | Lunar | Quick exchange 2620 | 0–2 | 114.045, 159.745 | 3 |

We selected these starts for early chances, both teams attacking, few falls and little time stuck near the boards. The comparison covered 14 Park games and 12 lunar games on six existing lunar formations, then 24 short lunar openings with new seeds 2601–2624. Four openings produced a goal within 20 seconds. Each of those was played for three minutes with and without boosters. Only 2620 was added to the menu. Each new sequence uses the existing NumPy kickoff generator in [export_scene.py](../export_scene.py). Only the starting positions change. The match has no scripted goal or playback.

The CSV separates 34 selection games and 24 short screens from six verification games. The first two stages used the 1.5.0 worker with fixed picks. The screens and their follow-up games used an expanded formation file. The final games used Auto with the release worker, under both mobile and desktop planning budgets. Goals, timings and ball contacts matched their selected fixtures. These are deliberately selected examples. They do not estimate an average scoring rate. A seed determines the opening sequence and manual changes can produce different results.

To verify shipped automatic games with Chrome, run the following commands in the checkout root with a new output directory. For desktop planning use `MOBILE=0`. The CLI checks the requested pair against both the resolver and the worker replies.

```sh
out="$(mktemp -d)"
AUTO=1 SIDES=red POLICIES=coach OPPONENT=vision SEEDS=99 VENUES=park node browser/check-league-matches.mjs "$out/park"
AUTO=1 SIDES=red POLICIES=lunar OPPONENT=lunar SEEDS=2620 VENUES=moon,free node browser/check-league-matches.mjs "$out/moon"
node browser/check-realtime.mjs "$out/realtime.json"
```

## Original training cost and live browser speed

All nine training processes ran on the M3 Max CPU with overlapping schedules. The first started 437 seconds before the last finished. The [actor table](../public/league/networks.csv) distinguishes elapsed time through the final update, time before final evaluation and total elapsed time. These include setup, imitation and preliminary checks where applicable. They exclude the subsequent full-match comparisons. The counts omit critics, optimizer state and fixed output scales. FP32 equivalent bytes are four times the parameter count. The deployed actors share a JavaScript worker with other code. Its compressed payload is 350,656 bytes. [Frozen ONNX counts](../public/league/base.csv) distinguish learned dense weights and biases from extra constants in the graph. The original training times of these two upstream models are unknown.

We timed two instances of each policy, both Original players and the two automatic matchups in a visible, running WebGL scene at 1×. Chrome on an M3 Max used a 390 × 844 touch viewport with a 3× pixel ratio. Safari ran on a physical iPhone 12 with a 390 × 663 viewport at 3×. Each browser ran its own simulations. The Mac used fresh tabs, three seconds of warmup and ten seconds of measurement. The phone used a local instrumented page, a 2.2 second warmup after play started and eight seconds per measurement. The phone repeated Joint control twice, alternating with the automatic Park pair. Every sample checked which actors were actually called. Instrumentation stays outside the published game.

In [runtime.csv](../public/league/runtime.csv), worker and displayed rates are simulated seconds per wall second, measured from engine packets and the on-screen progress bar. WebGL FPS counts frame submissions to the visible pitch, before the compositor. The Mac clock ran at 0.990–1.004× and the phone defaults at 0.990–0.997×. The eight non-motor challengers in mirrored phone play ranged from 0.962× to 1.000×. The three Joint control pairs reached 0.783×, 0.692× and 0.755× even while drawing close to 60 FPS. This measures the complete matchup, including the cost of the physical situations it creates. It does not isolate inference or establish thermal performance over a full match.

## What each player learns

These small experiments were trained locally from random initial network weights. The pretrained body tracker and get-up actor stay fixed. They do not require a training server during play. The first seven actors used exactly 36 PPO updates apiece, totaling 1,512 short physical games, 79,025 player decisions and 1,360,180 MuJoCo steps. The other two runs tested joint control and visual skill selection separately.

| URL value | Menu name | Training difference |
| --- | --- | --- |
| `duel` | Self-play | Both players sample the current policy independently. Goals, field progress, relative access to the ball and balance supply feedback. |
| `sparse` | Goals only | After imitation the only rewards are +3 for scoring and −3 for conceding. Two of every six games use a recent frozen opponent. The drill mix favors short finishes. |
| `league` | League | Each update has one game against Original, four against a pool of earlier checkpoints, and one against itself. Learner side alternates. |
| `memory` | Opponent memory | A recurrent hidden layer carries the history of observations during a play. Backpropagation covers the short sequence. |
| `lunar` | Lunar specialist | All training is in low gravity. One third of the starts disable boosters and each active jet tick carries a small cost. |
| `vision` | Limited sight | The skill network receives quantized detections inside a viewing cone, short dead reckoning and visibility flags. A geometry teacher with full state labels visited situations. |
| `coach` | Coach | The state includes a preset command. Both the teacher labels and an auxiliary reward encourage the chosen tactic. |
| `motor` | Joint control | A [separate native PPO run](../../league/motor/README.md) learned bounded corrections for all 29 target angles. It keeps the existing tactical planner. |
| `sight` | Visual coach | A [supervised network](SIGHT.md) learned from 278,400 synthetic examples. It reads semantic image planes, body signals and coaching words. |

## What happens between decisions

The game rotates Blue’s view of the pitch by 180° so every network attacks toward positive X. The [selection code](selection.js) gives the two players separate histories and resets them after a restart, placement or gravity edit. Each tactical policy scores seven choices every eight control ticks (160 ms). Choices include intercepting, screening, pressing, shooting to either side and carrying to either side. Both sides read the same pre-step physics state.

The [decoder](policy.js) changes run direction, pace, target and touch type. The original system still supplies some steering, separation, board escapes, dynamic strike search, emergency saves and recovery. The scoreboard roles describe the original planner’s assignment. These are hybrid policies. Neither visual experiment removes privileged state from the underlying motion system. Visual coach uses a small simulated semantic camera and a short vocabulary. It does not process rendered visor footage or use a pretrained language model.

The motor experiment runs after shot selection. It does not change hypothetical rollouts. The game still uses a 50 Hz control loop over 200 Hz physics. No network changes the score, writes a new pose or moves the ball directly. Use `?red=classic&blue=classic` to pin the original planner.

## Research and differences in scope

- [DeepMind’s bipedal 1v1 study](https://arxiv.org/abs/2304.13653) motivated combining existing movement abilities with competition and recovery. Here the football policy can reuse a frozen tracker and a separate recovery controller.
- [From Motor Control to Team Play](https://arxiv.org/abs/2105.12196) motivated the hierarchy, imitation stage and opponent pool. The league uses historical snapshots in 1v1. There is no multi-robot team coordination or automated population hyperparameter search.
- [Skild’s self-play report](https://www.skild.ai/blogs/physical-self-play) motivated the sparse-reward arm. Our pilot starts with imitation and prepared attacking situations. Its short runs and hand-designed skills cannot establish that movement or tactics emerged from goals alone.
- [MIT Joga](https://joga.csail.mit.edu/) motivated limited observations and active camera research. We model a cone and simplified masks in simulation. The project has no hardware calibration or learned neck control.
- [SoccerBot](https://arxiv.org/abs/2611.06564) motivated using existing motion knowledge for natural transitions. Touchline keeps its existing MotionBricks references and BONES-SEED tracker.
- [WholeBodyVLA](https://arxiv.org/abs/2512.11047) motivated testing language and visual inputs together. Our classifier outputs skills in a seven-choice vocabulary. It is a small supervised baseline for that idea.

These are independent implementations. No third-party soccer weights or training datasets were imported. See the [credits](../public/licenses/index.html) for the existing components and their separate terms.

## Reproduce the original 1.5 experiments

Use Node.js 23 or a compatible newer version. From the repository root, install the browser dependencies and use the checked-in distribution as the source of physics assets. Run each case in a fresh directory. The example runs sequentially.

```sh
(cd browser && npm ci)
out="$(mktemp -d)"
for id in duel sparse league memory lunar vision coach
do
  node browser/league/train.mjs "$id" "$out/$id" 36 340
done
node browser/league/export.mjs "$out"
node --test browser/league/*.test.mjs
node browser/build.mjs
```

The second limit is wall seconds per training run. The first limit reached at an update boundary ends training, followed by final evaluation. A slower machine can complete fewer updates. The exporter replaces the seven checked-in actors and training records after validating every checkpoint. Run it in a separate checkout to preserve a release. See [visual instructions](SIGHT.md) and [joint control](../../league/motor/README.md) for their separate training and verification commands.

[Training scenarios](episodes.mjs) use 9,216 labeled configurations per tactical actor for imitation. PPO then samples short plays with randomized approach lanes, ball positions and velocity. A goal, a fall or the drill horizon ends a training play. Training uses the real browser engine, tracker and contacts through [the Node harness](sim.mjs). It deliberately starts near the action to produce useful signals on a laptop. The deployed game always retains the three-minute match clock and normal recovery. [The optimizer](optimize.mjs) uses a categorical clipped PPO objective with a linear value baseline, generalized advantage estimation and Adam. Except for Goals only, the actor retains a task-dependent imitation loss on visited states. The limited-sight policy has an especially strong teacher loss. `training.json` includes counts and eight diagnostic plays before and after PPO per policy. Each entry in a drill array contains goals for, goals against, total falls, impacts and elapsed control ticks.

## 1.5.0 results against Original 1.4

| Challenger | Wins | Draws | Losses | Goals for | Against | Falls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Coach | 3 | 0 | 1 | 8 | 4 | 1 |
| Limited sight | 3 | 0 | 1 | 6 | 3 | 1 |
| Lunar specialist | 2 | 2 | 0 | 8 | 5 | 0 |
| Visual coach | 2 | 1 | 1 | 7 | 2 | 2 |
| Joint control | 2 | 1 | 1 | 7 | 5 | 2 |
| Opponent memory | 2 | 1 | 1 | 5 | 3 | 4 |
| League | 2 | 0 | 2 | 3 | 3 | 2 |
| Self-play | 1 | 2 | 1 | 4 | 4 | 2 |
| Goals only | 0 | 1 | 3 | 2 | 6 | 3 |

The challengers won 17, drew eight and lost 11. They scored 50 goals and conceded 35. Both coaches received the balanced preset. The lunar specialist had two wins on the Moon and two draws in the park. In a separate matched motor drill, mean loaded-foot speed increased from 1.76 to 2.19 cm/s with Joint control. Joint control remains a manual option. These matches compare whole controllers. They cannot separate the effects of imitation, reward terms, action decoding and PPO.

## Compare full games

```sh
JOBS=4 node browser/check-league-matches.mjs "$out/paired"
node browser/league/report.mjs "$out/paired"
node browser/build.mjs
```

Set `CHROME_BIN` if the default macOS Chrome path is unavailable. The harness uses the production worker with the mobile planning budget. It supplies new kickoff sequences under two held-out IDs, 25019 for Park and 25781 for Moon. A supplied formation is verified against the first physics frame. The public menu has its own set of regular starts. Match links do not reproduce the evaluation fixtures.

The same command can resume a partially completed directory after the same binaries are verified. The report requires 36 complete games and checks the exact SHA-256 of each input. For each challenger, one opening per venue is played twice with Red and Blue swapped. Goal counts and wins can disagree. Four games per policy do not establish a general ranking. See [individual games](../public/league/games.csv), [totals](../public/league/summary.csv) and [worker hashes](../public/league/manifest.json).

Set `HOST_ORIGIN` to the served site, `OFFLINE_PATH` to the extracted Touchline.html file and `CHECKS_DIR` to a scratch folder. Run `node browser/check-auto.mjs`, `node browser/check-league.mjs` and `node browser/check-league-results.mjs` for mobile-sized Chrome comparisons of both versions.
