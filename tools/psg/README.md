# PSG sleep-stage bench

Trains and scores the sleep-stage model of `src/lib/analytics/sleep.ts` (`stageEpochs`, weights in `sleep-model.ts`)
against laboratory polysomnography. Inputs: 1 Hz heart rate and 1 Hz gravity (movement). The dataset has no R-R
intervals, so the model does not use heart rate variability.

Dataset: PhysioNet "Motion and heart rate from a wrist-worn wearable and labeled sleep from
polysomnography" (sleep-accel 1.0.0), Walch et al., Sleep 2019. License ODC-By 1.0 (attribution required).
https://physionet.org/content/sleep-accel/1.0.0/. Data is not stored in the repo.

```sh
tools/psg/download.sh tools/psg/data                  # ~2.4 GB, gitignored
mkdir -p tools/psg/pre && bun tools/psg/prep.ts tools/psg/data tools/psg/pre
bun tools/psg/features.ts tools/psg/pre tools/psg/features.json
python3 tools/psg/train.py tools/psg/features.json --out src/lib/analytics/sleep-model.ts --folds tools/psg/folds
bun tools/psg/eval.ts tools/psg/pre tools/psg/folds   # the app's whole pipeline, each person unseen
```

`train.py` needs Python 3 and numpy. `features.ts` runs the app's own detection and features, so a change to them
means training again.

The dataset has nights only, from an Apple Watch. Short sleeps cut out of them stand in for naps, and copies with more
accelerometer noise and gain stand in for other sensors.

Results of `eval.ts`, 31 nights, recorded 2026-12-18. Current model: each person unseen, mean of 5 random starts.

| | Previous (fitted on these nights too) | Current |
| --- | --- | --- |
| κ (95 % interval over people) | 0.44 (0.36–0.51) | 0.51 (0.46–0.56) |
| Agreement | 64 % | 70 % |
| Deep sleep: found, true | 19 %, 14 % | 14 %, 14 % |
| Deep sleep: precision, recall | 52 %, 72 % | 63 %, 63 % |
| Deep minutes, average error per night | 35 | 26 |
| REM minutes, average error per night | 31 | 30 |
| Minutes asleep, average error per night | 34 | 18 |

On the same nights κ rises by 0.07 (95 % interval 0.02–0.14). Part of it is a night the previous version did not detect;
without that night the gain is 0.05 (0.01–0.08).

The features and settings were chosen while looking at these same nights, so the scores are somewhat optimistic.
There is no real nap to score: the naps cut out of the nights say how many are found, not how well they are staged.

Simulated nights are no substitute. 48 nights written from textbook sleep cycles gave a model that scored κ 0.79 on
other simulated nights and 0.14 on the real ones. Added to the laboratory nights, they lowered κ to 0.41.
