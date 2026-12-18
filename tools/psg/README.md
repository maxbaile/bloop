# PSG sleep-stage bench

Fits and scores the sleep-stage HMM in `src/lib/analytics/sleep.ts` (`MODEL`, `stageEpochs`) against
polysomnography labels. Features: 1 Hz heart rate and 1 Hz gravity (movement) only. The dataset has no
R-R intervals, so the model ignores them.

Dataset: PhysioNet "Motion and heart rate from a wrist-worn wearable and labeled sleep from
polysomnography" (sleep-accel 1.0.0), Walch et al., Sleep 2019. License ODC-By 1.0 (attribution required).
https://physionet.org/content/sleep-accel/1.0.0/. Data is not stored in the repo.

```sh
tools/psg/download.sh tools/psg/data                  # ~2.4 GB, gitignored
mkdir -p tools/psg/pre && bun tools/psg/prep.ts tools/psg/data tools/psg/pre
bun tools/psg/proto.ts tools/psg/pre                  # leave-one-subject-out fit; DUMP=1 prints constants
bun tools/psg/eval.ts tools/psg/pre                   # scores the real detectSleep pipeline
```

Results recorded 2026-12-08:

- previous rule set: kappa 0.14, 52 % agreement, deep recall 3 %
- shipped model, leave-one-out: kappa 0.377, 61 % agreement, deep recall 47 %, REM recall 55 %
- full pipeline (`eval.ts`), in-sample: kappa 0.354

Results recorded 2026-12-18 (full pipeline, `eval.ts`):

- softmax + HMM model: kappa 0.427, 62.3 % agreement, deep precision 52 %
- with the sleep-onset correction (`DEEP_ONSET`): kappa 0.439, 63.5 % agreement, deep precision 57 %
