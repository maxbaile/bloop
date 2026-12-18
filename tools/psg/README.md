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

The dataset has nights only. Short sleeps cut out of them stand in for naps, with their own share calibration.

Results, whole pipeline, 31 nights, recorded 2026-12-18:

| Model | κ | Agreement | Deep: found / true | Deep precision / recall |
| --- | --- | --- | --- | --- |
| Previous (fitted on these nights too) | 0.427 | 62 % | 18 % / 14 % | 52 % / 70 % |
| Current (each person unseen) | 0.485 | 67 % | 13 % / 14 % | 63 % / 60 % |

Simulated nights are no substitute. 48 nights written from textbook sleep cycles gave a model that scored κ 0.79 on
other simulated nights and 0.14 on the real ones. Added to the laboratory nights, they lowered κ to 0.41.
