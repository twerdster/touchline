# Sight · coaching words and a semantic camera

Sight is a small supervised experiment trained from scratch. It predicts **one of seven soccer skills** from a simulated view, six body signals and a short coaching instruction. The teacher is the geometry rule in [episodes.mjs](episodes.mjs). It supplies training labels and evaluation answers only.

## What the robot sees

[Sight](sight.js) projects simulator objects onto a 14 × 10 grid with four separate channels. They depict the ball, opponent, target posts and field markings. The virtual camera sits 0.73 m above the pelvis, follows the robot’s heading and looks down toward the grass. This camera is separate from the rendered visor feed. A target outside the field of view disappears. Overlapping masks can still show an occluded target.

The network also receives heading relative to the attacking direction, pelvis height, two local velocity components and yaw rate. It has no numeric ball, goal or opponent coordinates. The word encoder splits short phrases into 20 binary vocabulary entries. It ignores punctuation, capitalization, word order and words it has never seen. The four coaching presets are balanced, press, defend and shoot.

One hidden layer of 36 tanh units scores intercept, screen, press, shoot left or right, and carry left or right. Both players share weights. The model has no temporal memory. The shared [skill decoder](policy.js) and underlying control stack still use exact world state for foot placement, steering and physical execution. This is a semantic-image and text classifier. Raw video, a pretrained vision-language model and end-to-end motor learning are outside this experiment.

## Current model

The 1.7 visual coach continued from the first export for 8,500 more updates of 96 synthetic examples. On the same 6,000 held-out items the new actor agreed with the teacher on 79.68%, up from 75.55%. Removing words gave 59.38% and removing image channels gave 36.07%. These are classification scores. See [current measurements](sight-evaluation.json) and [follow-up recipe](README.md#follow-up-training-in-170).

## Evaluation in 1.5.0

One CPU run trained on 278,400 randomized scenes with equal numbers of examples for the four coaching intents. Camera pitch, field of view, player orientation, side, positions and velocity varied. Evaluation used a separate random seed and 1,500 new scenes, each scored under all four presets. Results measure agreement with the teacher across 6,000 labeled cases.

| Input | Accuracy |
| --- | ---: |
| Image, body signals and preset | 75.55% |
| New combinations of familiar words | 70.82% |
| Words removed | 56.72% |
| Image removed | 38.75% |
| Always predict the most common skill | 27.20% |
| Uniform random expectation | 14.29% |

The ablations zero the specified input at evaluation time while retaining body features. In 1,557 comparisons where a command changed the teacher’s answer relative to balanced play, Sight got both answers right in 848 cases (54.46%). The new phrases were “play balanced”, “press challenge”, “defend goal” and “shoot finish”. These are recombinations from the training vocabulary. Neither these results nor a high teacher agreement rate establish general language comprehension, real camera performance or more goals. Measure match strength separately.

## Reproduction

Run from the repository root with Node.js supporting JSON import attributes. Pick a new output directory.

```sh
node browser/league/train-sight.mjs /tmp/touchline-sight-run
node --test browser/league/sight.test.mjs
```

The trainer writes settings to `config.json`, progress to `status.json` and `metrics.jsonl`, weights to `checkpoint.json`, and the complete confusion matrix and ablations to `eval.json`. It writes `model.json` after checks pass. It leaves the checked-in [sight.json](sight.json) unchanged. The original 1.5 weight file was 179,551 bytes and compressed to about 64.5 kB with gzip. The default schedule is 2,900 batches of 96 examples. The trainer stops adding batches after 130 seconds to leave time for evaluation. Check the last update before comparing runs.
